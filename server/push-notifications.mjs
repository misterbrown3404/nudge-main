import { createHash, randomUUID } from 'node:crypto';
import webpush from 'web-push';

const endpointHash = endpoint => createHash('sha256').update(endpoint).digest('hex');

function validVapidKeys(publicKey, privateKey) {
  if (!/^[A-Za-z0-9_-]+$/.test(publicKey) || !/^[A-Za-z0-9_-]+$/.test(privateKey)) return false;
  const publicBytes = Buffer.from(publicKey, 'base64url');
  const privateBytes = Buffer.from(privateKey, 'base64url');
  return publicBytes.length === 65 && publicBytes[0] === 4 && privateBytes.length === 32;
}

export function webPushConfiguration(env = process.env) {
  const publicKey = env.WEB_PUSH_PUBLIC_KEY?.trim() || '';
  const privateKey = env.WEB_PUSH_PRIVATE_KEY?.trim() || '';
  const subject = env.WEB_PUSH_SUBJECT?.trim() || '';
  const validSubject = /^mailto:[^\s@]+@[^\s@]+$/.test(subject)
    || /^https:\/\/(?!localhost(?:[:/]|$)|127\.0\.0\.1|\[::1\])[^\s]+$/.test(subject);
  const enabled = Boolean(validVapidKeys(publicKey, privateKey) && validSubject);
  return { enabled, publicKey: enabled ? publicKey : '' };
}

export function validatePushEndpoint(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  let url;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return false;
  const hostname = url.hostname.toLowerCase();
  return hostname === 'fcm.googleapis.com'
    || hostname.endsWith('.fcm.googleapis.com')
    || hostname === 'updates.push.services.mozilla.com'
    || hostname.endsWith('.push.apple.com')
    || hostname.endsWith('.notify.windows.com');
}

export function createWebPushSender(env = process.env, library = webpush) {
  const config = webPushConfiguration(env);
  if (config.enabled) library.setVapidDetails(env.WEB_PUSH_SUBJECT.trim(), config.publicKey, env.WEB_PUSH_PRIVATE_KEY.trim());
  return {
    ...config,
    async send(subscription, payload) {
      if (!config.enabled) throw new Error('push_not_configured');
      return library.sendNotification(subscription, JSON.stringify(payload), { TTL: 3600, urgency: 'normal' });
    },
  };
}

export async function registerPushSubscription(executor, userId, subscription) {
  if (!subscription || !validatePushEndpoint(subscription.endpoint)
    || typeof subscription.keys?.p256dh !== 'string' || subscription.keys.p256dh.length < 40 || subscription.keys.p256dh.length > 128
    || typeof subscription.keys?.auth !== 'string' || subscription.keys.auth.length < 16 || subscription.keys.auth.length > 64) {
    return { ok: false };
  }
  const digest = endpointHash(subscription.endpoint);
  await executor.execute(
    `INSERT INTO nudge_push_subscriptions (id, user_id, endpoint_hash, endpoint, p256dh, auth)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), endpoint = VALUES(endpoint), p256dh = VALUES(p256dh), auth = VALUES(auth)`,
    [randomUUID(), userId, digest, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth],
  );
  return { ok: true };
}

export async function removePushSubscription(executor, userId, endpoint) {
  if (!validatePushEndpoint(endpoint)) return false;
  await executor.execute('DELETE FROM nudge_push_subscriptions WHERE user_id = ? AND endpoint_hash = ?', [userId, endpointHash(endpoint)]);
  return true;
}

export async function sendPushTest(executor, sender, userId, endpoint) {
  if (!sender?.enabled) return { ok: false, code: 'push_not_configured' };
  if (!validatePushEndpoint(endpoint)) return { ok: false, code: 'invalid_endpoint' };
  const digest = endpointHash(endpoint);
  const [rows] = await executor.execute(
    'SELECT endpoint, p256dh, auth FROM nudge_push_subscriptions WHERE user_id = ? AND endpoint_hash = ? AND endpoint = ? LIMIT 1',
    [userId, digest, endpoint],
  );
  const subscription = rows[0];
  if (!subscription) return { ok: false, code: 'subscription_not_found' };
  try {
    await sender.send({ endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }, {
      title: 'Nudge notification test',
      body: 'Push notifications are set up on this device.',
      url: '/dashboard/',
      tag: 'nudge-push-test',
    });
    return { ok: true };
  } catch (error) {
    const expired = Number(error?.statusCode) === 404 || Number(error?.statusCode) === 410;
    if (expired) await executor.execute('DELETE FROM nudge_push_subscriptions WHERE user_id = ? AND endpoint_hash = ?', [userId, digest]);
    return { ok: false, code: expired ? 'subscription_expired' : 'provider_unavailable' };
  }
}

export async function queueDueReviewerReminders(executor, userId) {
  const [rows] = await executor.execute(
    `SELECT c.id, c.reviewer_id, c.reviewer_assigned_at
     FROM nudge_check_ins c
     WHERE c.reviewer_id = ? AND c.reviewer_reminded_at IS NOT NULL
       AND c.reviewer_assigned_at <= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 24 HOUR)
       AND c.state IN ('submitted','correction_requested') AND c.dispute_status <> 'open'
       AND EXISTS (SELECT 1 FROM nudge_push_subscriptions ps WHERE ps.user_id = c.reviewer_id)`,
    [userId],
  );
  for (const row of rows) {
    await executor.execute(
      `INSERT IGNORE INTO nudge_notification_outbox
       (id, operation_key, check_in_id, recipient_user_id, reviewer_assigned_at, available_at)
       VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
      [randomUUID(), reviewerReminderOperationKey(row.id, row.reviewer_id, row.reviewer_assigned_at), row.id, row.reviewer_id, row.reviewer_assigned_at],
    );
  }
  return rows.length;
}

export async function dispatchReviewerReminderOutbox(executor, sender, { now = new Date(), batchSize = 20 } = {}) {
  if (!sender?.enabled) return { sent: 0, skipped: 0, failed: 0 };
  const safeBatchSize = Number.isSafeInteger(batchSize) && batchSize > 0
    ? Math.min(batchSize, 100)
    : 20;
  const conn = await executor.getConnection();
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  let exhausted = 0;
  let events = [];
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute(
      `SELECT id FROM nudge_notification_outbox
       WHERE (status = 'pending' AND available_at <= ?)
          OR (status = 'processing' AND locked_until <= ?)
       ORDER BY created_at, id LIMIT ${safeBatchSize} FOR UPDATE`,
      [now, now],
    );
    events = rows;
    for (const event of events) {
      await conn.execute(
        `UPDATE nudge_notification_outbox SET status = 'processing', locked_until = DATE_ADD(?, INTERVAL 2 MINUTE)
         WHERE id = ?`,
        [now, event.id],
      );
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally { conn.release(); }

  for (const event of events) {
    const conn = await executor.getConnection();
    let authorized = false;
    let subscriptions = [];
    try {
      await conn.beginTransaction();
      const [rows] = await conn.execute(
        `SELECT o.id, o.check_in_id, o.recipient_user_id, o.reviewer_assigned_at
         FROM nudge_notification_outbox o
         JOIN nudge_check_ins c ON c.id = o.check_in_id
         JOIN nudge_users u ON u.id = o.recipient_user_id AND u.account_status = 'active'
         JOIN nudge_goal_members gm ON gm.goal_id = c.goal_id AND gm.user_id = o.recipient_user_id AND gm.role = 'reviewer'
         WHERE o.id = ? AND o.status = 'processing'
           AND c.reviewer_id = o.recipient_user_id
           AND c.reviewer_assigned_at = o.reviewer_assigned_at
           AND c.state IN ('submitted','correction_requested') AND c.dispute_status <> 'open'
         FOR UPDATE`,
        [event.id],
      );
      if (rows[0]) {
        authorized = true;
        [subscriptions] = await conn.execute(
          'SELECT endpoint, p256dh, auth FROM nudge_push_subscriptions WHERE user_id = ? ORDER BY created_at DESC',
          [rows[0].recipient_user_id],
        );
      }
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally { conn.release(); }

    if (!authorized || subscriptions.length === 0) {
      await executor.execute(
        `UPDATE nudge_notification_outbox SET status = 'cancelled', locked_until = NULL, last_error_code = ? WHERE id = ? AND status = 'processing'`,
        [authorized ? 'no_active_subscription' : 'authorization_changed', event.id],
      );
      skipped += 1;
      continue;
    }

    try {
      const payload = {
        title: 'A Nudge check-in is ready for review',
        body: 'Open Nudge to review a pending check-in. Its evidence stays private.',
        url: '/dashboard/',
        tag: `nudge-review-${event.id}`,
      };
      const results = await Promise.allSettled(subscriptions.map(subscription => sender.send({
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      }, payload)));
      const rejected = results.map((result, index) => ({ result, subscription: subscriptions[index] })).filter(item => item.result.status === 'rejected');
      const expired = rejected.filter(item => Number(item.result.reason?.statusCode) === 404 || Number(item.result.reason?.statusCode) === 410);
      for (const item of expired) await executor.execute('DELETE FROM nudge_push_subscriptions WHERE endpoint_hash = ?', [endpointHash(item.subscription.endpoint)]);
      const retryableFailure = rejected.some(item => !expired.includes(item));
      const delivered = results.some(result => result.status === 'fulfilled');
      if (!delivered) {
        if (!retryableFailure) {
          await executor.execute(`UPDATE nudge_notification_outbox SET status = 'cancelled', locked_until = NULL, last_error_code = 'subscriptions_expired' WHERE id = ? AND status = 'processing'`, [event.id]);
          skipped += 1;
          continue;
        }
      }
      if (retryableFailure) {
        await executor.execute(
          `UPDATE nudge_notification_outbox
           SET status = IF(attempts >= 4, 'failed', 'pending'),
               attempts = attempts + 1,
               available_at = DATE_ADD(?, INTERVAL LEAST(POW(2, attempts), 60) MINUTE),
               locked_until = NULL, last_error_code = 'provider_unavailable'
           WHERE id = ? AND status = 'processing'`,
          [now, event.id],
        );
        failed += 1;
        const [state] = await executor.execute('SELECT status FROM nudge_notification_outbox WHERE id = ?', [event.id]);
        if (state[0]?.status === 'failed') exhausted += 1;
        continue;
      }
      await executor.execute(
        `UPDATE nudge_notification_outbox SET status = 'sent', sent_at = ?, locked_until = NULL, last_error_code = NULL WHERE id = ? AND status = 'processing'`,
        [now, event.id],
      );
      sent += 1;
    } catch (error) {
      const code = Number(error?.statusCode) === 404 || Number(error?.statusCode) === 410 ? 'subscription_expired' : 'provider_unavailable';
      if (code === 'subscription_expired') await executor.execute('DELETE FROM nudge_push_subscriptions WHERE endpoint_hash = ?', [endpointHash(subscriptions[0].endpoint)]);
      await executor.execute(
        `UPDATE nudge_notification_outbox
         SET status = IF(attempts >= 4, 'failed', 'pending'),
             attempts = attempts + 1,
             available_at = DATE_ADD(?, INTERVAL LEAST(POW(2, attempts), 60) MINUTE),
             locked_until = NULL, last_error_code = ?
         WHERE id = ? AND status = 'processing'`,
        [now, code, event.id],
      );
      failed += 1;
      const [state] = await executor.execute('SELECT status FROM nudge_notification_outbox WHERE id = ?', [event.id]);
      if (state[0]?.status === 'failed') exhausted += 1;
    }
  }
  return { sent, skipped, failed, exhausted };
}

export function reviewerReminderOperationKey(checkInId, reviewerId, assignedAt) {
  return createHash('sha256').update(`${checkInId}:${reviewerId}:${new Date(assignedAt).toISOString()}`).digest('hex');
}
