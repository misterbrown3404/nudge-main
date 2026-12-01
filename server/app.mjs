import express from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';
import { db } from './db.mjs';
import { buildGoalLeaderboard } from './leaderboard.mjs';
import { generatePlanDraft, validatePlanDraft } from './planning.mjs';
import { createWebPushSender, dispatchReviewerReminderOutbox, queueDueReviewerReminders, registerPushSubscription, removePushSubscription, reviewerReminderOperationKey, sendPushTest, validatePushEndpoint, webPushConfiguration } from './push-notifications.mjs';
import { digest, hashPassword, verifyPassword, randomToken, parseCookies, sameOrigin, validateProfile } from './security.mjs';
import {
  createGithubInstallationToken,
  getGithubInstallation,
  githubAppFetch,
  githubAppInstallationUrl,
  githubAppReady,
  GithubAppError,
  listGithubInstallationRepositories,
} from './github-app.mjs';
import {
  createUpcomingOccurrences,
  addLocalCalendarDays,
  getTodayScheduleState,
  localDateFor,
  parseGoalSchedule,
} from './schedule.mjs';

const normalizeOrigin = value => {
  if (!value) return null;
  try { return new URL(value.includes('://') ? value : `https://${value}`).origin; } catch { return null; }
};
const configuredOrigin = process.env.APP_ORIGIN ? normalizeOrigin(process.env.APP_ORIGIN) : null;
const productionOrigin = normalizeOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL);
const deploymentOrigin = normalizeOrigin(process.env.VERCEL_URL);
const branchOrigin = normalizeOrigin(process.env.VERCEL_BRANCH_URL);
const vercelOrigin = process.env.VERCEL_ENV === 'production'
  ? productionOrigin || deploymentOrigin
  : deploymentOrigin || branchOrigin || productionOrigin;
const origin = configuredOrigin || vercelOrigin || 'http://127.0.0.1:3000';
const allowedOrigins = [...new Set([origin, configuredOrigin, productionOrigin, deploymentOrigin, branchOrigin].filter(Boolean))];
const secure = new URL(origin).protocol === 'https:';
const cookieOptions = { httpOnly: true, secure, sameSite: 'lax', path: '/' };
const sessionCookie = secure ? '__Host-nudge_session' : 'nudge_session';
const oauthCookie = secure ? '__Host-nudge_oauth' : 'nudge_oauth';
const googleReady = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.OAUTH_COOKIE_SECRET?.length >= 32);
const githubCookie = secure ? '__Host-nudge_github' : 'nudge_github';
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const cookieKey = () => new TextEncoder().encode(process.env.OAUTH_COOKIE_SECRET);
const sessionToken = req => parseCookies(req.headers.cookie)[sessionCookie];
const asPublicUser = user => ({ id: user.id, name: user.name, email: user.email, emailVerified: Boolean(user.email_verified), bio: user.bio, timezone: user.timezone, interests: JSON.parse(user.interests || '[]'), goalTitle: user.goal_title, onboardingComplete: Boolean(user.onboarding_complete), hasAvatar: Boolean(user.has_avatar) });
const evidenceFileLimit = 10 * 1024 * 1024;
const pushTestSender = createWebPushSender();

async function connectedGithubInstallation(userId) {
  const [rows] = await db.execute(
    `SELECT installation_id, provider_user_id, provider_login
     FROM nudge_integration_connections
     WHERE user_id=? AND provider='github' AND status='connected' LIMIT 1`,
    [userId],
  );
  const connection = rows[0];
  if (!connection?.installation_id) throw new GithubAppError(409, 'Install the GitHub App before accessing repositories.');
  const installation = await getGithubInstallation(connection.installation_id);
  if (String(installation.account.id) !== String(connection.provider_user_id)) {
    throw new GithubAppError(409, 'The GitHub App installation account changed. Reconnect it.');
  }
  return { connection, installation };
}

function githubApiErrorResponse(error) {
  if (error instanceof GithubAppError) {
    if (error.status === 401 || error.status === 404) {
      return { status: 409, message: 'The GitHub App installation is no longer available. Reinstall it from Nudge.' };
    }
    if (error.status === 403) return { status: 409, message: error.message };
    if (error.status === 400 || error.status === 422) return { status: 400, message: error.message };
  }
  return { status: 503, message: 'GitHub is temporarily unavailable. Try again shortly.' };
}

export async function processReviewerResponsePolicy(executor, now = new Date()) {
  const reminderCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const reassignmentCutoff = new Date(now.getTime() - 48 * 60 * 60 * 1000);
  const conn = await executor.getConnection();
  let reassigned = 0;
  let reminded = 0;
  let disputeEscalated = 0;
  try {
    await conn.beginTransaction();
    const [openCheckIns] = await conn.execute(
      `SELECT id, goal_id, user_id, reviewer_id, reviewer_assigned_at, reviewer_reminded_at
       FROM nudge_check_ins
       WHERE state IN ('submitted', 'correction_requested') AND dispute_status <> 'open' AND reviewer_id IS NOT NULL
       FOR UPDATE`,
    );
    for (const checkIn of openCheckIns) {
      const assignedAt = checkIn.reviewer_assigned_at ? new Date(checkIn.reviewer_assigned_at) : null;
      if (!assignedAt) continue;
      if (!checkIn.reviewer_reminded_at && assignedAt <= reminderCutoff) {
        await conn.execute(
          'UPDATE nudge_check_ins SET reviewer_reminded_at = UTC_TIMESTAMP(3) WHERE id = ?',
          [checkIn.id],
        );
        if (webPushConfiguration().enabled && checkIn.reviewer_id) {
          const [subscriptions] = await conn.execute('SELECT id FROM nudge_push_subscriptions WHERE user_id = ? LIMIT 1', [checkIn.reviewer_id]);
          if (subscriptions[0]) {
            await conn.execute(
              `INSERT IGNORE INTO nudge_notification_outbox
               (id, operation_key, check_in_id, recipient_user_id, reviewer_assigned_at, available_at)
               VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
              [randomUUID(), reviewerReminderOperationKey(checkIn.id, checkIn.reviewer_id, assignedAt), checkIn.id, checkIn.reviewer_id, checkIn.reviewer_assigned_at],
            );
          }
        }
        reminded += 1;
      }
      if (assignedAt > reassignmentCutoff) continue;
      const [backups] = await conn.execute(
        `SELECT user_id FROM nudge_goal_members
         WHERE goal_id = ? AND role = 'reviewer' AND user_id <> ? AND user_id <> ?
         ORDER BY joined_at, user_id LIMIT 1`,
        [checkIn.goal_id, checkIn.reviewer_id, checkIn.user_id],
      );
      if (!backups[0]) continue;
      await conn.execute(
        `UPDATE nudge_check_ins
         SET reviewer_id = ?, reviewer_assigned_at = UTC_TIMESTAMP(3), reviewer_reminded_at = NULL
         WHERE id = ?`,
        [backups[0].user_id, checkIn.id],
      );
      await conn.execute(
        `INSERT INTO nudge_check_in_assignment_history
         (id, check_in_id, from_reviewer_id, to_reviewer_id, reason, created_at)
         VALUES (?, ?, ?, ?, 'reviewer_silence', UTC_TIMESTAMP(3))`,
        [randomUUID(), checkIn.id, checkIn.reviewer_id, backups[0].user_id],
      );
      reassigned += 1;
    }
    const [openDisputes] = await conn.execute(
      `SELECT d.id AS dispute_id, d.check_in_id, d.created_at,
              c.goal_id, c.user_id, c.reviewer_id
       FROM nudge_check_in_disputes d
       JOIN nudge_check_ins c ON c.id = d.check_in_id
       WHERE d.status = 'open' AND d.escalated_at IS NULL
         AND d.created_at <= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 72 HOUR)
       FOR UPDATE`,
    );
    for (const dispute of openDisputes) {
      const [backups] = await conn.execute(
        `SELECT user_id FROM nudge_goal_members
         WHERE goal_id = ? AND role = 'reviewer' AND user_id <> ? AND user_id <> ?
         ORDER BY joined_at, user_id LIMIT 1`,
        [dispute.goal_id, dispute.reviewer_id, dispute.user_id],
      );
      if (!backups[0]) continue;
      await conn.execute(
        'UPDATE nudge_check_ins SET reviewer_id = ?, reviewer_assigned_at = UTC_TIMESTAMP(3) WHERE id = ?',
        [backups[0].user_id, dispute.check_in_id],
      );
      await conn.execute(
        `UPDATE nudge_check_in_disputes
         SET escalated_at = UTC_TIMESTAMP(3), escalated_to = ?
         WHERE id = ?`,
        [backups[0].user_id, dispute.dispute_id],
      );
      await conn.execute(
        `INSERT INTO nudge_check_in_assignment_history
         (id, check_in_id, from_reviewer_id, to_reviewer_id, reason, created_at)
         VALUES (?, ?, ?, ?, 'dispute_escalation', UTC_TIMESTAMP(3))`,
        [randomUUID(), dispute.check_in_id, dispute.reviewer_id, backups[0].user_id],
      );
      disputeEscalated += 1;
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  return { reminded, reassigned, disputeEscalated };
}
const allowedEvidenceTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

class EvidenceUploadError extends Error {}

const evidenceUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: evidenceFileLimit, files: 3, fields: 3, fieldSize: 24 * 1024, parts: 6 },
  fileFilter(req, file, callback) {
    if (!allowedEvidenceTypes.has(file.mimetype)) {
      callback(new EvidenceUploadError('Use JPEG, PNG, or WebP images for check-in evidence.'));
      return;
    }
    callback(null, true);
  },
});

function parseEvidenceUpload(req, res, next) {
  evidenceUpload.array('evidence', 3)(req, res, error => {
    if (!error) return next();
    if (error instanceof EvidenceUploadError) return res.status(400).json({ error: error.message });
    if (error instanceof multer.MulterError) {
      const message = error.code === 'LIMIT_FILE_SIZE'
        ? 'Each image must be 10 MB or smaller.'
        : error.code === 'LIMIT_UNEXPECTED_FILE' || error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_PART_COUNT'
          ? 'Attach no more than three images.'
          : 'The evidence upload could not be read.';
      return res.status(400).json({ error: message });
    }
    next(error);
  });
}

async function normalizeEvidenceFiles(files = []) {
  const normalized = [];
  for (const file of files) {
    try {
      const image = sharp(file.buffer, { limitInputPixels: 16000000, animated: false, failOn: 'warning' });
      const metadata = await image.metadata();
      if (!['jpeg', 'png', 'webp'].includes(metadata.format) || !metadata.width || !metadata.height || (metadata.pages || 1) > 1) {
        throw new EvidenceUploadError('Choose a valid, non-animated JPEG, PNG, or WebP image.');
      }
      const data = await image
        .rotate()
        .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();
      if (data.length > evidenceFileLimit) throw new EvidenceUploadError('An optimized image is still larger than 10 MB.');
      normalized.push(data);
    } catch (error) {
      if (error instanceof EvidenceUploadError) throw error;
      if (error instanceof Error) throw new EvidenceUploadError('An image could not be decoded. Choose a valid JPEG, PNG, or WebP image.');
      throw error;
    }
  }
  return normalized;
}

async function insertEvidenceFiles(executor, checkInId, submissionVersion, files) {
  for (const data of files) {
    await executor.execute(
      `INSERT INTO nudge_check_in_evidence
       (id, check_in_id, submission_version, mime_type, size_bytes, data)
       VALUES (?, ?, ?, 'image/webp', ?, ?)`,
      [randomUUID(), checkInId, submissionVersion, data.length, data],
    );
  }
}

function scheduleFromRow(row) {
  if (!row) return null;
  const weekdayMask = Number(row.weekday_mask);
  return {
    id: row.id,
    goalId: row.goal_id,
    userId: row.user_id,
    weekdayMask,
    weekdays: Array.from({ length: 7 }, (_, day) => day).filter(day => weekdayMask & (1 << day)),
    dueTime: row.due_time,
    timezone: row.timezone,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to || null,
    version: Number(row.version || 1),
    endDate: row.end_date || null,
  };
}

function publicSchedule(schedule) {
  if (!schedule) return null;
  return {
    weekdays: schedule.weekdays,
    dueTime: schedule.dueTime,
    timezone: schedule.timezone,
    startDate: schedule.effectiveFrom,
    endDate: schedule.endDate,
    effectiveTo: schedule.effectiveTo,
    version: schedule.version,
  };
}

async function ensureUpcomingOccurrences(executor, schedule, now = new Date()) {
  const occurrences = createUpcomingOccurrences(schedule, now, 14);
  if (!occurrences.length) return;
  const values = occurrences.flatMap(occurrence => [
    occurrence.id,
    occurrence.scheduleId,
    occurrence.goalId,
    occurrence.userId,
    occurrence.localDate,
    occurrence.dueAtUtc,
    occurrence.timezone,
  ]);
  const placeholders = occurrences.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
  await executor.execute(
    `INSERT IGNORE INTO nudge_goal_occurrences
     (id, schedule_id, goal_id, user_id, local_date, due_at_utc, timezone)
     VALUES ${placeholders}`,
    values,
  );
}

export function createApp(app = express()) {
  app.disable('x-powered-by');
  app.use('/api', (req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
    if (!['GET', 'HEAD'].includes(req.method) && !sameOrigin(req, allowedOrigins)) return res.status(403).json({ error: 'Request origin was not accepted. Reload and try again.' });
    next();
  });
  app.use('/api', express.json({ limit: '32kb' }));
  app.get('/api/internal/reviewer-sweep', async (req, res) => {
    const secret = process.env.CRON_SECRET;
    const expected = Buffer.from(`Bearer ${secret || ''}`);
    const received = Buffer.from(req.get('authorization') || '');
    if (!secret || secret.length < 32 || received.length !== expected.length || !timingSafeEqual(received, expected)) {
      return res.status(401).json({ error: 'Not authorized.' });
    }
    const policy = await processReviewerResponsePolicy(db);
    const delivery = await dispatchReviewerReminderOutbox(db, createWebPushSender());
    res.json({ policy, delivery });
  });

  async function limited(req, action, max = 20) {
    const bucket = digest(`${action}:${req.socket.remoteAddress}`);
    await db.execute('INSERT INTO nudge_auth_limits (bucket_hash, attempts, resets_at) VALUES (?, 1, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 15 MINUTE)) ON DUPLICATE KEY UPDATE attempts = IF(resets_at < UTC_TIMESTAMP(), 1, attempts + 1), resets_at = IF(resets_at < UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 15 MINUTE), resets_at)', [bucket]);
    const [rows] = await db.execute('SELECT attempts FROM nudge_auth_limits WHERE bucket_hash = ?', [bucket]);
    if (rows[0].attempts > max) { const error = new Error('Too many attempts. Please try again in 15 minutes.'); error.status = 429; throw error; }
  }
  async function currentUser(req) {
    const token = sessionToken(req);
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const [rows] = await db.execute('SELECT u.id, u.name, u.email, u.email_verified, u.bio, u.timezone, u.interests, u.goal_title, u.onboarding_complete, u.account_status, (u.avatar IS NOT NULL) AS has_avatar FROM nudge_users u JOIN nudge_sessions s ON s.user_id = u.id WHERE s.token_hash = ? AND s.expires_at > UTC_TIMESTAMP()', [digest(token)]);
    return rows[0] || null;
  }
  async function requireUser(req, res, next) {
    req.user = await currentUser(req);
    if (!req.user) return res.status(401).json({ error: 'Please sign in to continue.' });
    next();
  }
  async function requireAdmin(req, res, next) {
    req.user = await currentUser(req);
    if (!req.user) return res.status(401).json({ error: 'Please sign in to continue.' });
    const [admins] = await db.execute('SELECT user_id FROM nudge_admin_users WHERE user_id = ?', [req.user.id]);
    if (!admins[0]) return res.status(403).json({ error: 'Administrator access is required.' });
    next();
  }
  async function newSession(req, res, userId) {
    const token = randomToken();
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const old = sessionToken(req);
      if (old) await conn.execute('DELETE FROM nudge_sessions WHERE token_hash = ?', [digest(old)]);
      await conn.execute('INSERT INTO nudge_sessions (token_hash, user_id, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 DAY))', [digest(token), userId]);
      await conn.commit();
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
    res.cookie(sessionCookie, token, { ...cookieOptions, maxAge: 7 * 86400000 });
  }

  app.get('/api/auth/config', (req, res) => res.json({ google: googleReady(), recovery: false }));
  app.post('/api/auth/register', async (req, res) => {
    await limited(req, 'register', 10);
    const { name, email, password } = req.body || {};
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80 || typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' || password.length < 12 || password.length > 128) return res.status(400).json({ error: 'Enter your name, a valid email, and a password of 12–128 characters.' });
    const id = randomUUID();
    const encoded = await hashPassword(password);
    try { await db.execute('INSERT INTO nudge_users (id, email, name, password_hash) VALUES (?, ?, ?, ?)', [id, email.trim().toLowerCase(), name.trim(), encoded]); }
    catch (error) { if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Unable to create this account. Try logging in or use another email.' }); throw error; }
    await newSession(req, res, id);
    res.status(201).json({ next: '/onboarding/' });
  });
  app.post('/api/auth/login', async (req, res) => {
    await limited(req, 'login');
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || email.length > 254 || typeof password !== 'string' || password.length > 128) return res.status(400).json({ error: 'Enter your email and password.' });
    const [rows] = await db.execute('SELECT id, password_hash, onboarding_complete, account_status FROM nudge_users WHERE email = ?', [email.trim().toLowerCase()]);
    const user = rows[0];
    if (!(await verifyPassword(password, user?.password_hash))) return res.status(401).json({ error: 'Email or password was not recognised.' });
    if (user.account_status === 'suspended') return res.status(403).json({ error: 'This account is suspended. Contact support if you believe this is a mistake.' });
    await newSession(req, res, user.id);
    const requestedNext = req.body?.next;
    const next = user.onboarding_complete && ['/dashboard/', '/dashboard/?createGoal=1', '/admin/'].includes(requestedNext)
      ? requestedNext
      : user.onboarding_complete ? '/dashboard/' : '/onboarding/';
    res.json({ next });
  });
  app.get('/api/auth/me', requireUser, (req, res) => res.json({ user: asPublicUser(req.user) }));
  app.get('/api/notifications/push', requireUser, (req, res) => res.json(webPushConfiguration()));
  app.post('/api/notifications/push-subscriptions', requireUser, async (req, res) => {
    if (!webPushConfiguration().enabled) return res.status(503).json({ error: 'Push reminders are not configured on this server yet.' });
    const result = await registerPushSubscription(db, req.user.id, req.body?.subscription);
    if (!result.ok) return res.status(400).json({ error: 'This browser returned an invalid push subscription.' });
    await queueDueReviewerReminders(db, req.user.id);
    res.status(201).json({ ok: true });
  });
  app.post('/api/notifications/push-subscriptions/status', requireUser, async (req, res) => {
    const endpoint = req.body?.endpoint;
    if (!validatePushEndpoint(endpoint)) return res.status(400).json({ error: 'This browser returned an invalid push endpoint.' });
    const endpointDigest = createHash('sha256').update(endpoint).digest('hex');
    const [rows] = await db.execute('SELECT id FROM nudge_push_subscriptions WHERE user_id = ? AND endpoint_hash = ? LIMIT 1', [req.user.id, endpointDigest]);
    res.json({ enabled: Boolean(rows[0]) });
  });
  app.post('/api/notifications/push-test', requireUser, async (req, res) => {
    await limited(req, 'push-test', 3);
    const result = await sendPushTest(db, pushTestSender, req.user.id, req.body?.endpoint);
    if (result.ok) return res.json({ ok: true });
    const status = result.code === 'push_not_configured' ? 503
      : result.code === 'invalid_endpoint' ? 400
        : result.code === 'subscription_not_found' || result.code === 'subscription_expired' ? 404 : 502;
    const error = result.code === 'push_not_configured' ? 'Push reminders are not configured on this server yet.'
      : result.code === 'invalid_endpoint' ? 'This browser returned an invalid push endpoint.'
        : result.code === 'subscription_not_found' || result.code === 'subscription_expired' ? 'This device is no longer registered. Enable reminders again.'
          : 'The push provider could not accept this test. Try again later.';
    return res.status(status).json({ error });
  });
  app.delete('/api/notifications/push-subscriptions', requireUser, async (req, res) => {
    const removed = await removePushSubscription(db, req.user.id, req.body?.endpoint);
    if (!removed) return res.status(400).json({ error: 'This browser returned an invalid push endpoint.' });
    res.json({ ok: true });
  });
  app.post('/api/auth/logout', async (req, res) => {
    const token = sessionToken(req);
    if (token) await db.execute('DELETE FROM nudge_sessions WHERE token_hash = ?', [digest(token)]);
    res.clearCookie(sessionCookie, cookieOptions).json({ ok: true });
  });
  app.put('/api/profile', requireUser, async (req, res) => {
    const error = validateProfile(req.body);
    if (error) return res.status(400).json({ error });
    const { name, interests, goalTitle, bio, timezone } = req.body;
    await db.execute('UPDATE nudge_users SET name = ?, interests = ?, goal_title = ?, bio = ?, timezone = ?, onboarding_complete = TRUE WHERE id = ?', [name.trim(), JSON.stringify(interests), goalTitle.trim(), bio.trim(), timezone, req.user.id]);
    res.json({ next: '/dashboard/' });
  });
  app.patch('/api/profile', requireUser, async (req, res) => {
    const { name, bio, timezone } = req.body || {};
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) return res.status(400).json({ error: 'Enter a display name of up to 80 characters.' });
    if (typeof bio !== 'string' || bio.length > 280) return res.status(400).json({ error: 'Keep your bio within 280 characters.' });
    try { if (typeof timezone !== 'string' || timezone.length > 80) throw Error(); new Intl.DateTimeFormat('en', { timeZone: timezone }); }
    catch { return res.status(400).json({ error: 'Choose a valid timezone.' }); }
    await db.execute('UPDATE nudge_users SET name = ?, bio = ?, timezone = ? WHERE id = ?', [name.trim(), bio.trim(), timezone, req.user.id]);
    res.json({ ok: true });
  });
  app.put('/api/profile/avatar', requireUser, express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '2mb' }), async (req, res) => {
    await limited(req, 'avatar', 30);
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Choose a JPEG, PNG, or WebP photo under 2 MB.' });
    let output;
    try {
      const image = sharp(req.body, { limitInputPixels: 16000000, animated: false, failOn: 'warning' });
      const metadata = await image.metadata();
      if (!['jpeg', 'png', 'webp'].includes(metadata.format) || (metadata.pages || 1) > 1) throw Error();
      output = await image.rotate().resize(512, 512, { fit: 'cover', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    } catch { return res.status(400).json({ error: 'That photo could not be read. Try a JPEG, PNG, or WebP under 2 MB.' }); }
    await db.execute('UPDATE nudge_users SET avatar = ? WHERE id = ?', [output, req.user.id]);
    res.json({ ok: true });
  });
  app.delete('/api/profile/avatar', requireUser, async (req, res) => { await db.execute('UPDATE nudge_users SET avatar = NULL WHERE id = ?', [req.user.id]); res.json({ ok: true }); });
  app.get('/api/profile/avatar', requireUser, async (req, res) => {
    const [rows] = await db.execute('SELECT avatar FROM nudge_users WHERE id = ?', [req.user.id]);
    if (!rows[0]?.avatar) return res.sendStatus(404);
    res.type('image/webp').send(rows[0].avatar);
  });

  async function goalForUser(goalId, userId) {
    const [rows] = await db.execute(
      `SELECT g.*, gm.role AS user_role
       FROM nudge_goals g
       JOIN nudge_goal_members gm ON gm.goal_id = g.id
       WHERE g.id = ? AND gm.user_id = ?`,
      [goalId, userId],
    );
    return rows[0] || null;
  }

  async function scheduleForMember(goalId, userId, executor = db, now = new Date()) {
    const [timezoneRows] = await executor.execute(
      'SELECT timezone FROM nudge_goals WHERE id = ?',
      [goalId],
    );
    const timezone = timezoneRows[0]?.timezone || 'UTC';
    const localDate = localDateFor(now, timezone);
    const [rows] = await executor.execute(
      `SELECT id, goal_id, user_id, weekday_mask,
              TIME_FORMAT(due_time, '%H:%i') AS due_time,
              timezone, DATE_FORMAT(effective_from, '%Y-%m-%d') AS effective_from,
              DATE_FORMAT(effective_to, '%Y-%m-%d') AS effective_to,
              version, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
       FROM nudge_goal_schedules
       WHERE goal_id = ? AND user_id = ? AND effective_from <= ?
         AND (effective_to IS NULL OR effective_to >= ?)
       ORDER BY effective_from DESC, version DESC LIMIT 1`,
      [goalId, userId, localDate, localDate],
    );
    if (rows[0]) return scheduleFromRow(rows[0]);
    const [fallback] = await executor.execute(
      `SELECT id, goal_id, user_id, weekday_mask,
              TIME_FORMAT(due_time, '%H:%i') AS due_time,
              timezone, DATE_FORMAT(effective_from, '%Y-%m-%d') AS effective_from,
              DATE_FORMAT(effective_to, '%Y-%m-%d') AS effective_to,
              version, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
       FROM nudge_goal_schedules WHERE goal_id = ? AND user_id = ?
       ORDER BY effective_from DESC, version DESC LIMIT 1`,
      [goalId, userId],
    );
    return scheduleFromRow(fallback[0]);
  }

  async function withCheckInHistory(checkIns) {
    if (!checkIns.length) return [];
    await processReviewerResponsePolicy(db);
    const ids = checkIns.map(checkIn => checkIn.id);
    const placeholders = ids.map(() => '?').join(', ');
    const [submissions] = await db.execute(
      `SELECT check_in_id, submission_version, note, submitted_at
       FROM nudge_check_in_submissions
       WHERE check_in_id IN (${placeholders})
       ORDER BY check_in_id, submission_version`,
      ids,
    );
    const [evidence] = await db.execute(
      `SELECT id, check_in_id, submission_version
       FROM nudge_check_in_evidence
       WHERE check_in_id IN (${placeholders})
       ORDER BY created_at, id`,
      ids,
    );
    const [reviews] = await db.execute(
      `SELECT r.check_in_id, r.submission_version, r.decision, r.reason, r.reviewed_at,
              u.name AS reviewer_name
       FROM nudge_check_in_reviews r
       JOIN nudge_users u ON u.id = r.reviewer_id
       WHERE r.check_in_id IN (${placeholders})
       ORDER BY r.reviewed_at, r.id`,
      ids,
    );
    const [disputes] = await db.execute(
      `SELECT d.id, d.check_in_id, d.submission_version, d.reason, d.status, d.created_at,
              d.resolution, d.resolution_reason, d.resolved_at,
              d.escalated_at, d.escalated_to,
              opener.name AS opened_by_name, resolver.name AS resolved_by_name
       FROM nudge_check_in_disputes d
       JOIN nudge_users opener ON opener.id = d.opened_by
       LEFT JOIN nudge_users resolver ON resolver.id = d.resolver_id
       WHERE d.check_in_id IN (${placeholders})
       ORDER BY d.created_at, d.id`,
      ids,
    );
    const byCheckIn = new Map();
    const byVersion = new Map();
    for (const row of submissions) {
      const submission = {
        version: Number(row.submission_version),
        note: row.note,
        submitted_at: row.submitted_at,
        evidenceIds: [],
        reviews: [],
      };
      const key = `${row.check_in_id}:${submission.version}`;
      byVersion.set(key, submission);
      const history = byCheckIn.get(row.check_in_id) || [];
      history.push(submission);
      byCheckIn.set(row.check_in_id, history);
    }
    for (const row of evidence) {
      byVersion.get(`${row.check_in_id}:${Number(row.submission_version)}`)?.evidenceIds.push(row.id);
    }
    for (const row of reviews) {
      byVersion.get(`${row.check_in_id}:${Number(row.submission_version)}`)?.reviews.push({
        decision: row.decision,
        reason: row.reason,
        reviewed_at: row.reviewed_at,
        reviewer_name: row.reviewer_name,
      });
    }
    const disputesByCheckIn = new Map();
    for (const row of disputes) {
      const history = disputesByCheckIn.get(row.check_in_id) || [];
      history.push({
        id: row.id,
        submission_version: Number(row.submission_version),
        reason: row.reason,
        status: row.status,
        created_at: row.created_at,
        escalated_at: row.escalated_at,
        escalated_to: row.escalated_to,
        resolution: row.resolution,
        resolution_reason: row.resolution_reason,
        resolved_at: row.resolved_at,
        opened_by_name: row.opened_by_name,
        resolved_by_name: row.resolved_by_name,
      });
      disputesByCheckIn.set(row.check_in_id, history);
    }
    return checkIns.map(checkIn => ({
      ...checkIn,
      submissions: byCheckIn.get(checkIn.id) || [],
      disputes: disputesByCheckIn.get(checkIn.id) || [],
    }));
  }

  async function goalPayload(goalId, userId) {
    const [goalRows] = await db.execute(
      `SELECT g.id, g.owner_id, g.title, g.category, g.description, g.timezone, g.status, g.created_at,
              u.name AS owner_name, gm.role AS user_role, gm.verification_method, gm.github_installation_id,
              gm.github_repository_id, gm.github_repository_name, gm.leaderboard_opt_in
       FROM nudge_goals g
       JOIN nudge_users u ON u.id = g.owner_id
       JOIN nudge_goal_members gm ON gm.goal_id = g.id AND gm.user_id = ?
       WHERE g.id = ?`,
      [userId, goalId],
    );
    if (!goalRows[0]) return null;
    const [members] = await db.execute(
      `SELECT u.id, u.name, gm.role,
              (SELECT COUNT(*) FROM nudge_check_ins c
               WHERE c.goal_id = gm.goal_id AND c.user_id = gm.user_id
                 AND c.state = 'confirmed' AND c.dispute_status <> 'open') AS confirmed
       FROM nudge_goal_members gm JOIN nudge_users u ON u.id = gm.user_id
       WHERE gm.goal_id = ? ORDER BY gm.role = 'owner' DESC, u.name`,
      [goalId],
    );
    const [milestones] = await db.execute(
      `SELECT m.id, m.title, m.position, m.created_at,
              CASE WHEN c.state = 'confirmed' AND c.dispute_status <> 'open' THEN 'completed'
                   WHEN c.state = 'correction_requested' THEN 'correction_requested'
                   WHEN c.state = 'submitted' THEN 'awaiting_review'
                   ELSE 'planned' END AS status
       FROM nudge_goal_milestones m
       LEFT JOIN (
         SELECT ranked.milestone_id, ranked.state, ranked.dispute_status
         FROM (
           SELECT ci.milestone_id, ci.state, ci.dispute_status,
                  ROW_NUMBER() OVER (
                    PARTITION BY ci.milestone_id
                    ORDER BY ci.submitted_at DESC, ci.id DESC
                  ) AS latest_rank
           FROM nudge_check_ins ci
           WHERE ci.milestone_id IS NOT NULL
         ) ranked
         WHERE ranked.latest_rank = 1
       ) c ON c.milestone_id = m.id
       WHERE m.goal_id = ? ORDER BY m.position, m.created_at`,
      [goalId],
    );
    const [checkIns] = await db.execute(
      `SELECT c.id, c.goal_id, c.occurrence_id, c.user_id, u.name AS user_name, c.reviewer_id,
              c.note, c.state, c.dispute_status, c.submitted_at, c.reviewer_assigned_at, c.reviewer_reminded_at
       FROM nudge_check_ins c JOIN nudge_users u ON u.id = c.user_id
       WHERE c.goal_id = ? AND (c.user_id = ? OR c.reviewer_id = ?)
       ORDER BY c.submitted_at DESC LIMIT 100`,
      [goalId, userId, userId],
    );
    const checkInsWithHistory = await withCheckInHistory(checkIns);
    const [invitations] = await db.execute(
      `SELECT id, invited_email, role, status, expires_at, created_at
       FROM nudge_goal_invitations WHERE goal_id = ? ORDER BY created_at DESC`,
      [goalId],
    );
    const now = new Date();
    const schedule = await scheduleForMember(goalId, userId, db, now);
    const [scheduleVersions] = await db.execute(
      `SELECT id, weekday_mask, TIME_FORMAT(due_time, '%H:%i') AS due_time,
              timezone, DATE_FORMAT(effective_from, '%Y-%m-%d') AS effective_from,
              DATE_FORMAT(effective_to, '%Y-%m-%d') AS effective_to,
              version, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
       FROM nudge_goal_schedules
       WHERE goal_id = ? AND user_id = ?
       ORDER BY effective_from DESC, version DESC`,
      [goalId, userId],
    );
    const versionHistory = scheduleVersions.map(row => publicSchedule(scheduleFromRow({
      id: row.id,
      goal_id: goalId,
      user_id: userId,
      weekday_mask: row.weekday_mask,
      due_time: row.due_time,
      timezone: row.timezone,
      effective_from: row.effective_from,
      effective_to: row.effective_to,
      version: row.version,
      end_date: row.end_date,
    })));
    let todayOccurrence = null;
    if (schedule) {
      await ensureUpcomingOccurrences(db, schedule, now);
      const today = localDateFor(now, schedule.timezone);
      const [occurrences] = await db.execute(
        `SELECT id, local_date, exemption_state FROM nudge_goal_occurrences
         WHERE schedule_id = ? AND local_date = ?`,
        [schedule.id, today],
      );
      todayOccurrence = occurrences[0] || null;
    }
    const confirmed = checkIns.filter(checkIn =>
      checkIn.state === 'confirmed' && checkIn.dispute_status !== 'open',
    ).length;
    return {
      ...goalRows[0],
      ownerName: goalRows[0].owner_name,
      leaderboardOptIn: Boolean(goalRows[0].leaderboard_opt_in),
      confirmed,
      members,
      milestones,
      checkIns: checkInsWithHistory,
      invitations,
      schedule: publicSchedule(schedule),
      scheduleVersions: versionHistory,
      todaySchedule: getTodayScheduleState(schedule, todayOccurrence, checkIns, now, goalRows[0].status),
    };
  }

  app.post('/api/goals', requireUser, async (req, res) => {
    const { title, category, description = '' } = req.body || {};
    const verificationMethod = req.body?.verificationMethod ?? 'friend_review';
    const githubRepositoryId = req.body?.githubRepositoryId;
    if (typeof title !== 'string' || title.trim().length < 3 || title.trim().length > 180) return res.status(400).json({ error: 'Name the goal in 3–180 characters.' });
    if (!['coding', 'gym', 'learning'].includes(category)) return res.status(400).json({ error: 'Choose a supported goal category.' });
    if (typeof description !== 'string' || description.length > 280) return res.status(400).json({ error: 'Keep the goal description within 280 characters.' });
    if (!['friend_review', 'github_activity'].includes(verificationMethod)) return res.status(400).json({ error: 'Choose a supported proof method.' });
    if (verificationMethod === 'github_activity' && category !== 'coding') return res.status(400).json({ error: 'GitHub activity is only available for coding goals.' });
    if (verificationMethod === 'github_activity' && (typeof githubRepositoryId !== 'string' || !/^[1-9]\d{0,19}$/.test(githubRepositoryId))) {
      return res.status(400).json({ error: 'Choose a repository for this coding goal.' });
    }
    if (verificationMethod === 'friend_review' && githubRepositoryId !== undefined && githubRepositoryId !== null && githubRepositoryId !== '') {
      return res.status(400).json({ error: 'A repository can only be attached to a GitHub activity goal.' });
    }
    const planDraft = req.body?.milestones === undefined || req.body?.milestones === null
      ? null
      : validatePlanDraft({ milestones: req.body.milestones });
    if (req.body?.milestones !== undefined && req.body?.milestones !== null && !planDraft) {
      return res.status(400).json({ error: 'Use 3–8 distinct milestone names between 3 and 120 characters.' });
    }
    const parsedSchedule = parseGoalSchedule(req.body?.schedule);
    if (parsedSchedule.error) return res.status(400).json({ error: parsedSchedule.error });
    const { schedule: scheduleInput } = parsedSchedule;
    const now = new Date();
    if (scheduleInput.startDate < localDateFor(now, scheduleInput.timezone)) {
      return res.status(400).json({ error: 'Schedule start date cannot be in the past.' });
    }
    let githubSource = null;
    if (verificationMethod === 'github_activity') {
      if (!githubAppReady()) return res.status(503).json({ error: 'GitHub is not configured on this server yet.' });
      try {
        const { connection } = await connectedGithubInstallation(req.user.id);
        const token = await createGithubInstallationToken(connection.installation_id);
        const repositories = await listGithubInstallationRepositories(token);
        const repository = repositories.find(item => String(item.id) === githubRepositoryId);
        if (!repository || typeof repository.full_name !== 'string') {
          return res.status(400).json({ error: 'Choose a repository available to your GitHub App installation.' });
        }
        githubSource = {
          installationId: connection.installation_id,
          repositoryId: githubRepositoryId,
          repositoryName: repository.full_name,
          isPrivate: Boolean(repository.private),
        };
      } catch (failure) {
        const response = githubApiErrorResponse(failure);
        return res.status(response.status).json({ error: response.message });
      }
    }
    const schedule = {
      ...scheduleInput,
      id: randomUUID(),
      goalId: randomUUID(),
      userId: req.user.id,
      effectiveFrom: scheduleInput.startDate,
    };
    const { goalId: id } = schedule;

    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      if (githubSource) {
        const [connections] = await conn.execute(
          `SELECT id FROM nudge_integration_connections
           WHERE user_id=? AND provider='github' AND status='connected' AND installation_id=? FOR UPDATE`,
          [req.user.id, githubSource.installationId],
        );
        if (!connections[0]) {
          await conn.rollback();
          return res.status(409).json({ error: 'Reconnect GitHub and choose the repository again before creating this goal.' });
        }
      }
      await conn.execute(
        'INSERT INTO nudge_goals (id, owner_id, title, category, description, timezone) VALUES (?, ?, ?, ?, ?, ?)',
        [id, req.user.id, title.trim(), category, description.trim(), schedule.timezone],
      );
      await conn.execute(
        `INSERT INTO nudge_goal_members
         (goal_id, user_id, role, verification_method, github_installation_id, github_repository_id, github_repository_name)
         VALUES (?, ?, 'owner', ?, ?, ?, ?)`,
        [id, req.user.id, verificationMethod, githubSource?.installationId || null, githubSource?.repositoryId || null, githubSource?.repositoryName || null],
      );
      if (githubSource) {
        await conn.execute(
          `INSERT INTO nudge_github_repository_selections
           (id, user_id, installation_id, repository_id, full_name, is_private)
           VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE full_name=?, is_private=?`,
          [
            randomUUID(), req.user.id, githubSource.installationId, githubSource.repositoryId,
            githubSource.repositoryName, githubSource.isPrivate, githubSource.repositoryName, githubSource.isPrivate,
          ],
        );
      }
      await conn.execute(
        `INSERT INTO nudge_goal_schedules
         (id, goal_id, user_id, weekday_mask, due_time, timezone, effective_from, end_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [schedule.id, id, req.user.id, schedule.weekdayMask, schedule.dueTime, schedule.timezone, schedule.effectiveFrom, schedule.endDate],
      );
      if (planDraft) {
        for (const [index, milestoneTitle] of planDraft.milestones.entries()) {
          await conn.execute(
            'INSERT INTO nudge_goal_milestones (id, goal_id, title, position, created_by) VALUES (?, ?, ?, ?, ?)',
            [randomUUID(), id, milestoneTitle, index + 1, req.user.id],
          );
        }
      }
      await ensureUpcomingOccurrences(conn, schedule, now);
      await conn.commit();
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
    res.status(201).json({ goal: await goalPayload(id, req.user.id) });
  });

  app.post('/api/plans/generate', requireUser, async (req, res) => {
    try {
      const plan = await generatePlanDraft({
        goal: req.body?.goal,
        category: req.body?.category,
        firstAction: req.body?.firstAction,
        onRequest: async () => {
          const conn = await db.getConnection();
          try {
            await conn.beginTransaction();
            await conn.execute('SELECT id FROM nudge_users WHERE id = ? FOR UPDATE', [req.user.id]);
            const [rows] = await conn.execute(
              'SELECT COUNT(*) AS generation_count FROM nudge_ai_plan_generations WHERE user_id = ? AND created_at >= DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 24 HOUR)',
              [req.user.id],
            );
            if (Number(rows[0].generation_count) >= 5) {
              throw Object.assign(new Error('You’ve reached today’s AI plan limit. You can still create a goal and add milestones yourself.'), { status: 429 });
            }
            await conn.execute('INSERT INTO nudge_ai_plan_generations (id, user_id) VALUES (?, ?)', [randomUUID(), req.user.id]);
            await conn.commit();
          } catch (error) {
            await conn.rollback();
            throw error;
          } finally { conn.release(); }
        },
      });
      res.json({ plan });
    } catch (error) {
      res.status(error.status || 503).json({ error: error.message || 'The planning service is unavailable.' });
    }
  });

  app.put('/api/goals/:goalId/leaderboard-opt-in', requireUser, async (req, res) => {
    const goal = await goalForUser(req.params.goalId, req.user.id);
    if (!goal || !['owner', 'participant'].includes(goal.user_role)) return res.status(404).json({ error: 'Only a goal participant can change leaderboard visibility.' });
    if (typeof req.body?.optIn !== 'boolean') return res.status(400).json({ error: 'Choose whether to join this goal’s leaderboard.' });
    await db.execute(
      'UPDATE nudge_goal_members SET leaderboard_opt_in = ? WHERE goal_id = ? AND user_id = ? AND role IN (\'owner\', \'participant\')',
      [req.body.optIn, goal.id, req.user.id],
    );
    res.json({ ok: true, leaderboardOptIn: req.body.optIn });
  });

  app.post('/api/goals/:goalId/milestones', requireUser, async (req, res) => {
    const goal = await goalForUser(req.params.goalId, req.user.id);
    if (!goal || goal.user_role !== 'owner') return res.status(404).json({ error: 'Only the goal owner can add milestones.' });
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (title.length < 3 || title.length > 180) return res.status(400).json({ error: 'Milestones need a name between 3 and 180 characters.' });
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.execute('SELECT COALESCE(MAX(position), 0) + 1 AS next_position FROM nudge_goal_milestones WHERE goal_id = ? FOR UPDATE', [goal.id]);
      const milestone = { id: randomUUID(), title, position: Number(rows[0].next_position), status: 'planned', created_at: new Date().toISOString() };
      await conn.execute('INSERT INTO nudge_goal_milestones (id, goal_id, title, position, created_by) VALUES (?, ?, ?, ?, ?)', [milestone.id, goal.id, title, milestone.position, req.user.id]);
      await conn.commit();
      res.status(201).json({ milestone });
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
  });

  app.patch('/api/goals/:goalId/milestones/:milestoneId', requireUser, async (req, res) => {
    const goal = await goalForUser(req.params.goalId, req.user.id);
    if (!goal || goal.user_role !== 'owner') return res.status(404).json({ error: 'Only the goal owner can edit milestones.' });
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (title.length < 3 || title.length > 180) return res.status(400).json({ error: 'Milestones need a name between 3 and 180 characters.' });
    const [result] = await db.execute('UPDATE nudge_goal_milestones SET title = ? WHERE id = ? AND goal_id = ?', [title, req.params.milestoneId, goal.id]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Milestone not found.' });
    res.json({ ok: true, title });
  });

  app.post('/api/goals/:goalId/milestones/:milestoneId/move', requireUser, async (req, res) => {
    const goal = await goalForUser(req.params.goalId, req.user.id);
    if (!goal || goal.user_role !== 'owner') return res.status(404).json({ error: 'Only the goal owner can reorder milestones.' });
    const direction = req.body?.direction;
    if (!['up', 'down'].includes(direction)) return res.status(400).json({ error: 'Choose whether to move the milestone up or down.' });
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.execute('SELECT id, position FROM nudge_goal_milestones WHERE goal_id = ? ORDER BY position FOR UPDATE', [goal.id]);
      const index = rows.findIndex(row => row.id === req.params.milestoneId);
      const neighborIndex = direction === 'up' ? index - 1 : index + 1;
      if (index < 0) { await conn.rollback(); return res.status(404).json({ error: 'Milestone not found.' }); }
      if (neighborIndex < 0 || neighborIndex >= rows.length) { await conn.rollback(); return res.json({ ok: true }); }
      const current = rows[index], neighbor = rows[neighborIndex];
      await conn.execute('UPDATE nudge_goal_milestones SET position = 0 WHERE id = ?', [current.id]);
      await conn.execute('UPDATE nudge_goal_milestones SET position = ? WHERE id = ?', [current.position, neighbor.id]);
      await conn.execute('UPDATE nudge_goal_milestones SET position = ? WHERE id = ?', [neighbor.position, current.id]);
      await conn.commit();
      res.json({ ok: true });
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
  });

  app.delete('/api/goals/:goalId/milestones/:milestoneId', requireUser, async (req, res) => {
    const goal = await goalForUser(req.params.goalId, req.user.id);
    if (!goal || goal.user_role !== 'owner') return res.status(404).json({ error: 'Only the goal owner can remove milestones.' });
    const [linked] = await db.execute('SELECT id FROM nudge_check_ins WHERE milestone_id = ? LIMIT 1', [req.params.milestoneId]);
    if (linked[0]) return res.status(409).json({ error: 'This milestone has check-in history and can’t be removed.' });
    const [result] = await db.execute('DELETE FROM nudge_goal_milestones WHERE id = ? AND goal_id = ?', [req.params.milestoneId, goal.id]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Milestone not found.' });
    res.json({ ok: true });
  });

  app.post('/api/goals/:goalId/milestones/:milestoneId/share', requireUser, async (req, res) => {
    const goal = await goalForUser(req.params.goalId, req.user.id);
    if (!goal || !['owner', 'participant'].includes(goal.user_role)) return res.status(404).json({ error: 'Only a goal participant can share this milestone.' });
    const [milestones] = await db.execute(
      `SELECT m.id FROM nudge_goal_milestones m JOIN nudge_check_ins c ON c.milestone_id = m.id
       WHERE m.id = ? AND m.goal_id = ? AND c.user_id = ? AND c.state = 'confirmed' AND c.dispute_status <> 'open' LIMIT 1`,
      [req.params.milestoneId, goal.id, req.user.id],
    );
    if (!milestones[0]) return res.status(409).json({ error: 'Only a reviewer-confirmed milestone can be shared.' });
    const token = randomToken();
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute('SELECT id FROM nudge_goal_milestones WHERE id = ? AND goal_id = ? FOR UPDATE', [req.params.milestoneId, goal.id]);
      const [previousShares] = await conn.execute('SELECT feed_published_at FROM nudge_milestone_shares WHERE milestone_id = ? AND goal_id = ? AND created_by = ? AND revoked_at IS NULL FOR UPDATE', [req.params.milestoneId, goal.id, req.user.id]);
      const feedPublishedAt = previousShares.find(share => share.feed_published_at)?.feed_published_at || null;
      await conn.execute('UPDATE nudge_milestone_shares SET revoked_at = UTC_TIMESTAMP(3) WHERE milestone_id = ? AND goal_id = ? AND created_by = ? AND revoked_at IS NULL', [req.params.milestoneId, goal.id, req.user.id]);
      const shareId = randomUUID();
      await conn.execute('INSERT INTO nudge_milestone_shares (id, milestone_id, goal_id, token_hash, created_by, feed_published_at) VALUES (?, ?, ?, ?, ?, ?)', [shareId, req.params.milestoneId, goal.id, digest(token), req.user.id, feedPublishedAt]);
      await conn.commit();
      return res.status(201).json({ url: `${origin}/share/?token=${encodeURIComponent(token)}`, shareId, feedPublished: Boolean(feedPublishedAt) });
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
  });

  app.get('/api/goals/:goalId/milestones/:milestoneId/share', requireUser, async (req, res) => {
    const goal = await goalForUser(req.params.goalId, req.user.id);
    if (!goal || !['owner', 'participant'].includes(goal.user_role)) return res.status(404).json({ error: 'Milestone share not found.' });
    const [rows] = await db.execute(
      `SELECT id, feed_published_at FROM nudge_milestone_shares
       WHERE milestone_id = ? AND goal_id = ? AND created_by = ? AND revoked_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
      [req.params.milestoneId, goal.id, req.user.id],
    );
    res.json({ share: rows[0] ? { id: rows[0].id, feedPublished: Boolean(rows[0].feed_published_at) } : null });
  });

  app.post('/api/goals/:goalId/milestones/:milestoneId/community', requireUser, async (req, res) => {
    const goal = await goalForUser(req.params.goalId, req.user.id);
    if (!goal || !['owner', 'participant'].includes(goal.user_role)) return res.status(404).json({ error: 'Milestone share not found.' });
    const [result] = await db.execute(
      `UPDATE nudge_milestone_shares SET feed_published_at = COALESCE(feed_published_at, UTC_TIMESTAMP(3))
       WHERE milestone_id = ? AND goal_id = ? AND created_by = ? AND revoked_at IS NULL
         AND EXISTS (SELECT 1 FROM nudge_check_ins c WHERE c.milestone_id = nudge_milestone_shares.milestone_id
           AND c.goal_id = nudge_milestone_shares.goal_id AND c.user_id = nudge_milestone_shares.created_by
           AND c.state = 'confirmed' AND c.dispute_status <> 'open')`,
      [req.params.milestoneId, goal.id, req.user.id],
    );
    if (!result.affectedRows) return res.status(409).json({ error: 'Create a public milestone link before adding it to Community.' });
    res.json({ ok: true, published: true });
  });

  app.delete('/api/goals/:goalId/milestones/:milestoneId/community', requireUser, async (req, res) => {
    const goal = await goalForUser(req.params.goalId, req.user.id);
    if (!goal || !['owner', 'participant'].includes(goal.user_role)) return res.status(404).json({ error: 'Milestone share not found.' });
    await db.execute(
      `UPDATE nudge_milestone_shares SET feed_published_at = NULL
       WHERE milestone_id = ? AND goal_id = ? AND created_by = ? AND revoked_at IS NULL`,
      [req.params.milestoneId, goal.id, req.user.id],
    );
    res.json({ ok: true, published: false });
  });

  app.delete('/api/goals/:goalId/milestones/:milestoneId/share', requireUser, async (req, res) => {
    const goal = await goalForUser(req.params.goalId, req.user.id);
    if (!goal || !['owner', 'participant'].includes(goal.user_role)) return res.status(404).json({ error: 'Only a goal participant can revoke this share.' });
    await db.execute('UPDATE nudge_milestone_shares SET revoked_at = UTC_TIMESTAMP(3) WHERE milestone_id = ? AND goal_id = ? AND created_by = ? AND revoked_at IS NULL', [req.params.milestoneId, goal.id, req.user.id]);
    res.json({ ok: true });
  });

  app.post('/api/users/blocks/:userId', requireUser, async (req, res) => {
    const targetId = req.params.userId;
    if (!/^[0-9a-f-]{36}$/i.test(targetId)) return res.status(400).json({ error: 'Choose a valid member to block.' });
    if (targetId === req.user.id) return res.status(400).json({ error: 'You can’t block your own account.' });
    const [targets] = await db.execute('SELECT id FROM nudge_users WHERE id = ? AND account_status = \'active\' LIMIT 1', [targetId]);
    if (!targets[0]) return res.status(404).json({ error: 'That member is unavailable.' });
    await db.execute('INSERT IGNORE INTO nudge_user_blocks (blocker_user_id, blocked_user_id) VALUES (?, ?)', [req.user.id, targetId]);
    res.status(200).json({ ok: true, blocked: true });
  });

  app.delete('/api/users/blocks/:userId', requireUser, async (req, res) => {
    const targetId = req.params.userId;
    if (!/^[0-9a-f-]{36}$/i.test(targetId) || targetId === req.user.id) return res.status(400).json({ error: 'Choose a valid member to unblock.' });
    await db.execute('DELETE FROM nudge_user_blocks WHERE blocker_user_id = ? AND blocked_user_id = ?', [req.user.id, targetId]);
    res.json({ ok: true, blocked: false });
  });

  app.get('/api/users/visibility', requireUser, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const [shares] = await db.execute(
      `SELECT s.id, s.goal_id, s.milestone_id, s.created_at, s.feed_published_at,
              g.title AS goal_title, m.title AS milestone_title
       FROM nudge_milestone_shares s
       JOIN nudge_goals g ON g.id = s.goal_id
       JOIN nudge_goal_milestones m ON m.id = s.milestone_id AND m.goal_id = s.goal_id
       WHERE s.created_by = ? AND s.revoked_at IS NULL
       ORDER BY s.created_at DESC, s.id DESC`,
      [req.user.id],
    );
    const [blockedMembers] = await db.execute(
      `SELECT u.id, u.name, b.created_at AS blocked_at
       FROM nudge_user_blocks b
       JOIN nudge_users u ON u.id = b.blocked_user_id
       WHERE b.blocker_user_id = ? AND u.account_status = 'active'
       ORDER BY b.created_at DESC, u.name ASC`,
      [req.user.id],
    );
    res.json({
      shares: shares.map(share => ({
        id: share.id,
        goalId: share.goal_id,
        milestoneId: share.milestone_id,
        goalTitle: share.goal_title,
        milestoneTitle: share.milestone_title,
        createdAt: share.created_at,
        communityPublished: Boolean(share.feed_published_at),
      })),
      blockedMembers: blockedMembers.map(member => ({ id: member.id, name: member.name, blockedAt: member.blocked_at })),
    });
  });

  app.get('/api/public/milestones/:token', async (req, res) => {
    const reference = req.params.token;
    const isFeedReference = /^[0-9a-f-]{36}$/i.test(reference);
    if (!isFeedReference && !/^[A-Za-z0-9_-]{43}$/.test(reference)) return res.status(404).json({ error: 'This shared milestone is unavailable.' });
    res.set('Cache-Control', 'no-store');
    const viewer = await currentUser(req);
    const [rows] = await db.execute(
      `SELECT m.title AS milestone_title, g.title AS goal_title, s.created_by AS author_id
       FROM nudge_milestone_shares s
       JOIN nudge_goal_milestones m ON m.id = s.milestone_id
       JOIN nudge_goals g ON g.id = s.goal_id
       JOIN nudge_users share_user ON share_user.id = s.created_by AND share_user.account_status = 'active'
       JOIN nudge_check_ins c ON c.milestone_id = m.id AND c.user_id = s.created_by AND c.state = 'confirmed' AND c.dispute_status <> 'open'
       WHERE ${isFeedReference ? 's.id = ? AND s.feed_published_at IS NOT NULL' : 's.token_hash = ?'} AND s.revoked_at IS NULL LIMIT 1`,
      [isFeedReference ? reference : digest(reference)],
    );
    if (!rows[0]) return res.status(404).json({ error: 'This shared milestone is unavailable.' });
    const milestone = { milestone_title: rows[0].milestone_title, goal_title: rows[0].goal_title };
    if (viewer) {
      const sharerId = rows[0].author_id;
      const [blocks] = await db.execute(
        `SELECT 1 FROM nudge_user_blocks
         WHERE (blocker_user_id = ? AND blocked_user_id = ?)
            OR (blocker_user_id = ? AND blocked_user_id = ?) LIMIT 1`,
        [viewer.id, sharerId, sharerId, viewer.id],
      );
      if (blocks[0] && viewer.id !== sharerId) {
        const [ownBlock] = await db.execute('SELECT 1 FROM nudge_user_blocks WHERE blocker_user_id = ? AND blocked_user_id = ? LIMIT 1', [viewer.id, sharerId]);
        if (ownBlock[0]) return res.json({ milestone, blocked: true, sharerId });
        return res.status(404).json({ error: 'This shared milestone is unavailable.' });
      }
      return res.json({ milestone, blocked: false, sharerId: viewer.id === sharerId ? null : sharerId });
    }
    res.json({ milestone });
  });

  app.post('/api/public/milestones/:token/report', async (req, res) => {
    await limited(req, 'public-milestone-report', 5);
    const reference = req.params.token;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    const isFeedReference = /^[0-9a-f-]{36}$/i.test(reference);
    if (!isFeedReference && !/^[A-Za-z0-9_-]{43}$/.test(reference)) return res.status(404).json({ error: 'This shared milestone is unavailable.' });
    if (reason.length < 10 || reason.length > 500) return res.status(400).json({ error: 'Describe the concern in 10–500 characters.' });
    const [shares] = await db.execute(
      `SELECT id FROM nudge_milestone_shares WHERE ${isFeedReference ? 'id = ? AND feed_published_at IS NOT NULL' : 'token_hash = ?'} AND revoked_at IS NULL`,
      [isFeedReference ? reference : digest(reference)],
    );
    if (!shares[0]) return res.status(404).json({ error: 'This shared milestone is unavailable.' });
    await db.execute('INSERT INTO nudge_public_milestone_reports (id, share_id, reason) VALUES (?, ?, ?)', [randomUUID(), shares[0].id, reason]);
    res.status(201).json({ ok: true });
  });

  app.get('/api/public/community', async (req, res) => {
    const rawLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(20, Math.max(1, rawLimit)) : 12;
    let cursor = null;
    if (req.query.cursor) {
      try {
        const decoded = JSON.parse(Buffer.from(String(req.query.cursor), 'base64url').toString('utf8'));
        const publishedAt = new Date(decoded.publishedAt);
        if (!/^[0-9a-f-]{36}$/i.test(decoded.id) || !Number.isFinite(publishedAt.getTime()) || publishedAt.toISOString() !== decoded.publishedAt) throw new Error('invalid cursor');
        cursor = { publishedAt, id: decoded.id };
      } catch { return res.status(400).json({ error: 'This feed page cursor is invalid. Refresh the feed.' }); }
    }
    const viewer = await currentUser(req);
    const cursorSql = cursor ? 'AND (s.feed_published_at < ? OR (s.feed_published_at = ? AND s.id < ?))' : '';
    const blockSql = viewer ? `AND NOT EXISTS (
      SELECT 1 FROM nudge_user_blocks b
      WHERE (b.blocker_user_id = ? AND b.blocked_user_id = s.created_by)
         OR (b.blocker_user_id = s.created_by AND b.blocked_user_id = ?)
    )` : '';
    const values = [
      ...(cursor ? [cursor.publishedAt, cursor.publishedAt, cursor.id] : []),
      ...(viewer ? [viewer.id, viewer.id] : []),
    ];
    const [rows] = await db.execute(
      `SELECT s.id AS share_id, s.created_by AS sharer_id, s.feed_published_at,
              m.title AS milestone_title, g.title AS goal_title, g.category, u.name AS sharer_name
       FROM nudge_milestone_shares s
       JOIN nudge_goal_milestones m ON m.id = s.milestone_id AND m.goal_id = s.goal_id
       JOIN nudge_goals g ON g.id = s.goal_id
       JOIN nudge_users u ON u.id = s.created_by AND u.account_status = 'active'
       WHERE s.revoked_at IS NULL AND s.feed_published_at IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM nudge_check_ins c
           WHERE c.milestone_id = s.milestone_id AND c.goal_id = s.goal_id
             AND c.user_id = s.created_by AND c.state = 'confirmed' AND c.dispute_status <> 'open'
         )
         ${cursorSql}
         ${blockSql}
       ORDER BY s.feed_published_at DESC, s.id DESC LIMIT ${limit + 1}`,
      values,
    );
    const hasMore = rows.length > limit;
    const visibleRows = rows.slice(0, limit);
    const items = visibleRows.map(row => ({
      id: row.share_id,
      milestoneTitle: row.milestone_title,
      goalTitle: row.goal_title,
      category: row.category,
      memberName: row.sharer_name,
      sharedAt: row.feed_published_at,
      ...(viewer ? { sharerId: row.sharer_id } : {}),
    }));
    const last = visibleRows.at(-1);
    const nextCursor = hasMore && last ? Buffer.from(JSON.stringify({ publishedAt: new Date(last.feed_published_at).toISOString(), id: last.share_id })).toString('base64url') : null;
    res.set('Cache-Control', 'no-store');
    res.json({ items, nextCursor });
  });

  app.get('/api/admin/reports', requireAdmin, async (req, res) => {
    const [reports] = await db.execute(
      `SELECT r.id, r.reason, r.status, r.action, r.created_at, r.moderator_note,
              m.title AS milestone_title, g.title AS goal_title
       FROM nudge_public_milestone_reports r
       JOIN nudge_milestone_shares s ON s.id = r.share_id
       JOIN nudge_goal_milestones m ON m.id = s.milestone_id
       JOIN nudge_goals g ON g.id = s.goal_id
       ORDER BY FIELD(r.status,'open','resolved','dismissed'), r.created_at DESC LIMIT 200`,
    );
    res.json({ reports });
  });

  app.get('/api/admin/overview', requireAdmin, async (req, res) => {
    const [[counts]] = await db.execute(
      `SELECT
         (SELECT COUNT(*) FROM nudge_users) AS users,
         (SELECT COUNT(*) FROM nudge_goals) AS goals,
         (SELECT COUNT(*) FROM nudge_goals WHERE status = 'active') AS active_goals,
         (SELECT COUNT(*) FROM nudge_check_ins) AS check_ins,
         (SELECT COUNT(*) FROM nudge_check_ins WHERE state = 'submitted') AS pending_reviews,
         (SELECT COUNT(*) FROM nudge_milestone_shares WHERE revoked_at IS NULL) AS active_shares,
         (SELECT COUNT(*) FROM nudge_public_milestone_reports WHERE status = 'open') AS open_reports`,
    );
    res.set('Cache-Control', 'no-store');
    res.json({ admin: { id: req.user.id, name: req.user.name, email: req.user.email }, counts });
  });

  app.get('/api/admin/audit', requireAdmin, async (_req, res) => {
    const [events] = await db.execute(
      `SELECT a.id, a.actor_type, a.event_type, a.target_type, a.target_id, a.summary, a.metadata, a.created_at,
              u.name AS actor_name, u.email AS actor_email
       FROM nudge_admin_audit_events a
       LEFT JOIN nudge_users u ON u.id = a.actor_user_id
       ORDER BY a.created_at DESC, a.id DESC LIMIT 100`,
    );
    res.set('Cache-Control', 'no-store');
    res.json({ events });
  });

  app.get('/api/admin/users', requireAdmin, async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const search = `%${query.replace(/[\\%_]/g, '\\$&')}%`;
    const [users] = await db.execute(
      `SELECT u.id, u.name, u.email, u.email_verified, u.created_at, u.account_status,
              (SELECT COUNT(*) FROM nudge_goal_members gm WHERE gm.user_id = u.id) AS goal_memberships,
              EXISTS(SELECT 1 FROM nudge_admin_users au WHERE au.user_id = u.id) AS is_admin,
              (u.id = ?) AS is_self
       FROM nudge_users u
       WHERE (? = '' OR u.name LIKE ? OR u.email LIKE ?)
       ORDER BY u.created_at DESC LIMIT 100`,
      [req.user.id, query, search, search],
    );
    res.set('Cache-Control', 'no-store');
    res.json({ users });
  });

  async function changeAccountStatus(req, res, status) {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.userId)) return res.status(400).json({ error: 'Choose a valid account.' });
    if (reason.length < 10 || reason.length > 500) return res.status(400).json({ error: 'Enter a reason in 10–500 characters.' });
    if (status === 'suspended' && req.params.userId === req.user.id) return res.status(409).json({ error: 'You cannot suspend your own administrator account.' });
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [users] = await conn.execute(
        `SELECT u.id, u.account_status, EXISTS(SELECT 1 FROM nudge_admin_users au WHERE au.user_id=u.id) AS is_admin
         FROM nudge_users u WHERE u.id=? FOR UPDATE`,
        [req.params.userId],
      );
      const target = users[0];
      if (!target) { await conn.rollback(); return res.status(404).json({ error: 'Account not found.' }); }
      if (status === 'suspended' && target.is_admin) { await conn.rollback(); return res.status(409).json({ error: 'Administrator accounts cannot be suspended here.' }); }
      if (target.account_status === status) { await conn.rollback(); return res.status(409).json({ error: status === 'suspended' ? 'This account is already suspended.' : 'This account is already active.' }); }
      if (status === 'suspended') {
        await conn.execute('UPDATE nudge_users SET account_status=\'suspended\', suspended_at=UTC_TIMESTAMP(3), suspension_reason=? WHERE id=?', [reason, target.id]);
        await conn.execute('DELETE FROM nudge_sessions WHERE user_id=?', [target.id]);
      } else {
        await conn.execute('UPDATE nudge_users SET account_status=\'active\', suspended_at=NULL, suspension_reason=NULL WHERE id=?', [target.id]);
      }
      const eventType = status === 'suspended' ? 'account_suspended' : 'account_restored';
      const summary = status === 'suspended' ? 'Suspended a user account and revoked its active sessions.' : 'Restored a suspended user account.';
      await conn.execute(
        `INSERT INTO nudge_admin_audit_events
         (id, actor_user_id, actor_type, event_type, target_type, target_id, summary, metadata)
         VALUES (?, ?, 'admin', ?, 'user_account', ?, ?, JSON_OBJECT('reason', ?))`,
        [randomUUID(), req.user.id, eventType, target.id, summary, reason],
      );
      await conn.commit();
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
    res.json({ ok: true, account_status: status });
  }
  app.post('/api/admin/users/:userId/suspend', requireAdmin, (req, res) => changeAccountStatus(req, res, 'suspended'));
  app.post('/api/admin/users/:userId/restore', requireAdmin, (req, res) => changeAccountStatus(req, res, 'active'));

  app.get('/api/admin/goals', requireAdmin, async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const search = `%${query.replace(/[\\%_]/g, '\\$&')}%`;
    const [goals] = await db.execute(
      `SELECT g.id, g.title, g.category, g.status, g.created_at,
              u.name AS owner_name, u.email AS owner_email,
              (SELECT COUNT(*) FROM nudge_goal_members gm WHERE gm.goal_id = g.id) AS members,
              (SELECT COUNT(*) FROM nudge_check_ins ci WHERE ci.goal_id = g.id) AS check_ins
       FROM nudge_goals g
       JOIN nudge_users u ON u.id = g.owner_id
       WHERE (? = '' OR g.title LIKE ? OR u.name LIKE ? OR u.email LIKE ?)
       ORDER BY g.created_at DESC LIMIT 100`,
      [query, search, search, search],
    );
    res.set('Cache-Control', 'no-store');
    res.json({ goals });
  });

  app.post('/api/admin/reports/:reportId/resolve', requireAdmin, async (req, res) => {
    const status = req.body?.status;
    const action = req.body?.action;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    if (!['resolved', 'dismissed'].includes(status) || !['none', 'share_revoked'].includes(action) || note.length > 500) return res.status(400).json({ error: 'Choose a valid moderation outcome and optional note.' });
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [reports] = await conn.execute('SELECT id, share_id FROM nudge_public_milestone_reports WHERE id = ? AND status = \'open\' FOR UPDATE', [req.params.reportId]);
      if (!reports[0]) { await conn.rollback(); return res.status(404).json({ error: 'Open report not found.' }); }
      if (action === 'share_revoked') await conn.execute('UPDATE nudge_milestone_shares SET revoked_at = UTC_TIMESTAMP(3) WHERE id = ?', [reports[0].share_id]);
      await conn.execute('UPDATE nudge_public_milestone_reports SET status = ?, action = ?, moderator_id = ?, moderator_note = ?, resolved_at = UTC_TIMESTAMP(3) WHERE id = ?', [status, action, req.user.id, note, reports[0].id]);
      const eventType = status === 'dismissed' ? 'public_report_dismissed' : 'public_report_resolved';
      const summary = status === 'dismissed'
        ? 'Dismissed a public milestone report.'
        : action === 'share_revoked' ? 'Revoked a public share and resolved its report.' : 'Resolved a public milestone report.';
      await conn.execute(
        `INSERT INTO nudge_admin_audit_events
         (id, actor_user_id, actor_type, event_type, target_type, target_id, summary, metadata)
         VALUES (?, ?, 'admin', ?, 'public_milestone_report', ?, ?, JSON_OBJECT('action', ?, 'shareRevoked', ?))`,
        [randomUUID(), req.user.id, eventType, reports[0].id, summary, action, action === 'share_revoked'],
      );
      await conn.commit();
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
    res.json({ ok: true });
  });

  app.get('/api/goals', requireUser, async (req, res) => {
    const [rows] = await db.execute(
      `SELECT g.id, g.title, g.category, g.description, g.timezone, g.status, g.created_at,
              gs.weekday_mask, TIME_FORMAT(gs.due_time, '%H:%i') AS due_time,
              gs.timezone AS schedule_timezone,
              DATE_FORMAT(gs.effective_from, '%Y-%m-%d') AS schedule_effective_from,
              DATE_FORMAT(gs.end_date, '%Y-%m-%d') AS schedule_end_date,
              gm.role AS user_role, gm.verification_method, gm.github_repository_name, gm.leaderboard_opt_in,
              (SELECT COUNT(*) FROM nudge_goal_members all_members WHERE all_members.goal_id = g.id) AS member_count,
              (SELECT COUNT(*) FROM nudge_check_ins c
               WHERE c.goal_id = g.id AND c.state = 'confirmed' AND c.dispute_status <> 'open') AS confirmed
       FROM nudge_goals g
       JOIN nudge_goal_members gm ON gm.goal_id = g.id
       LEFT JOIN (
         SELECT active.goal_id, active.user_id, active.weekday_mask, active.due_time,
                active.timezone, active.effective_from, active.end_date
         FROM nudge_goal_schedules active
         JOIN (
           SELECT goal_id, user_id, MAX(effective_from) AS effective_from
           FROM nudge_goal_schedules
           WHERE effective_from <= UTC_DATE()
             AND (effective_to IS NULL OR effective_to >= UTC_DATE())
           GROUP BY goal_id, user_id
         ) latest ON latest.goal_id = active.goal_id
                 AND latest.user_id = active.user_id
                 AND latest.effective_from = active.effective_from
       ) gs ON gs.goal_id = g.id AND gs.user_id = gm.user_id
       WHERE gm.user_id = ? ORDER BY g.created_at DESC`,
      [req.user.id],
    );
    const goals = rows.map(row => {
      if (row.weekday_mask === null) return { ...row, leaderboardOptIn: Boolean(row.leaderboard_opt_in), schedule: null };
      const schedule = scheduleFromRow({
        id: undefined,
        goal_id: row.id,
        user_id: req.user.id,
        weekday_mask: row.weekday_mask,
        due_time: row.due_time,
        timezone: row.schedule_timezone,
        effective_from: row.schedule_effective_from,
        end_date: row.schedule_end_date,
      });
      return { ...row, leaderboardOptIn: Boolean(row.leaderboard_opt_in), schedule: publicSchedule(schedule) };
    });
    res.json({ goals });
  });

  app.get('/api/goals/:goalId', requireUser, async (req, res) => {
    const goal = await goalForUser(req.params.goalId, req.user.id);
    if (!goal) return res.status(404).json({ error: 'That goal could not be found.' });
    res.json({ goal: await goalPayload(goal.id, req.user.id) });
  });

  app.get('/api/goals/:goalId/leaderboard', requireUser, async (req, res) => {
    const goal = await goalForUser(req.params.goalId, req.user.id);
    if (!goal || !['owner', 'participant'].includes(goal.user_role)) return res.status(404).json({ error: 'That goal leaderboard could not be found.' });
    const [members] = await db.execute(
      `SELECT gm.user_id AS id, u.name, gm.role, gm.leaderboard_opt_in
       FROM nudge_goal_members gm JOIN nudge_users u ON u.id = gm.user_id
       WHERE gm.goal_id = ? AND gm.role IN ('owner', 'participant')`,
      [goal.id],
    );
    const [schedules] = await db.execute(
      `SELECT user_id, timezone, DATE_FORMAT(effective_from, '%Y-%m-%d') AS effective_from,
              DATE_FORMAT(effective_to, '%Y-%m-%d') AS effective_to, version
       FROM nudge_goal_schedules WHERE goal_id = ?
       ORDER BY user_id, effective_from DESC, version DESC`,
      [goal.id],
    );
    const [occurrences] = await db.execute(
      `SELECT id, user_id, DATE_FORMAT(local_date, '%Y-%m-%d') AS local_date, exemption_state
       FROM nudge_goal_occurrences
       WHERE goal_id = ? AND local_date >= DATE_SUB(UTC_DATE(), INTERVAL 35 DAY)`,
      [goal.id],
    );
    const [checkIns] = await db.execute(
      `SELECT c.id, c.occurrence_id, c.state, c.dispute_status, c.submitted_at
       FROM nudge_check_ins c JOIN nudge_goal_occurrences o ON o.id = c.occurrence_id
       WHERE c.goal_id = ? AND o.local_date >= DATE_SUB(UTC_DATE(), INTERVAL 35 DAY)
       ORDER BY c.submitted_at DESC, c.id DESC`,
      [goal.id],
    );
    res.json({ leaderboard: buildGoalLeaderboard({ members, schedules, occurrences, checkIns }) });
  });

  app.put('/api/goals/:goalId/schedule', requireUser, async (req, res) => {
    const goal = await goalForUser(req.params.goalId, req.user.id);
    if (!goal) return res.status(404).json({ error: 'That goal could not be found.' });
    if (!['owner', 'participant'].includes(goal.user_role)) return res.status(403).json({ error: 'Only a participant can set their schedule.' });
    const parsedSchedule = parseGoalSchedule(req.body?.schedule);
    if (parsedSchedule.error) return res.status(400).json({ error: parsedSchedule.error });
    const now = new Date();
    if (parsedSchedule.schedule.startDate < localDateFor(now, parsedSchedule.schedule.timezone)) {
      return res.status(400).json({ error: 'Schedule start date cannot be in the past.' });
    }
    const schedule = {
      ...parsedSchedule.schedule,
      id: randomUUID(),
      goalId: goal.id,
      userId: req.user.id,
      effectiveFrom: parsedSchedule.schedule.startDate,
    };
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [existing] = await conn.execute(
        `SELECT id, effective_from, effective_to, version
         FROM nudge_goal_schedules
         WHERE goal_id = ? AND user_id = ? FOR UPDATE`,
        [goal.id, req.user.id],
      );
      const futureVersion = existing.find(row =>
        row.effective_from > localDateFor(now, parsedSchedule.schedule.timezone) &&
        (!row.effective_to || row.effective_to >= localDateFor(now, parsedSchedule.schedule.timezone)));
      if (futureVersion) {
        await conn.rollback();
        return res.status(409).json({ error: 'A future schedule version already exists. Remove or replace future versions before adding another.' });
      }
      const effectiveFrom = parsedSchedule.schedule.startDate;
      if (existing.some(row => row.effective_from === effectiveFrom)) {
        await conn.rollback();
        return res.status(409).json({ error: 'A schedule version already starts on that date.' });
      }
      const previousVersions = existing
        .filter(row => row.effective_from <= effectiveFrom)
        .sort((left, right) => right.effective_from.localeCompare(left.effective_from));
      const latest = previousVersions[0];
      if (latest) {
        await conn.execute(
          'UPDATE nudge_goal_schedules SET effective_to = ? WHERE id = ?',
          [addLocalCalendarDays(effectiveFrom, -1), latest.id],
        );
      }
      const version = existing.reduce((maximum, row) => Math.max(maximum, Number(row.version || 1)), 0) + 1;
      await conn.execute(
        `INSERT INTO nudge_goal_schedules
         (id, goal_id, user_id, weekday_mask, due_time, timezone, effective_from, effective_to, version, end_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        [schedule.id, goal.id, req.user.id, schedule.weekdayMask, schedule.dueTime, schedule.timezone, schedule.effectiveFrom, version, schedule.endDate],
      );
      await ensureUpcomingOccurrences(conn, schedule, now);
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'This schedule version has already been applied.' });
      throw error;
    } finally { conn.release(); }
    res.json({ goal: await goalPayload(goal.id, req.user.id) });
  });

  app.post('/api/goals/:goalId/invitations', requireUser, async (req, res) => {
    const goal = await goalForUser(req.params.goalId, req.user.id);
    if (!goal || goal.user_role !== 'owner') return res.status(404).json({ error: 'Only the goal owner can invite someone to this goal.' });
    const role = req.body?.role ?? 'reviewer';
    if (!['reviewer', 'participant'].includes(role)) return res.status(400).json({ error: 'Choose whether this person will review or join the goal.' });
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (email === req.user.email.toLowerCase()) return res.status(400).json({ error: 'You can’t invite yourself.' });
    const [existing] = await db.execute('SELECT id FROM nudge_users WHERE email = ?', [email]);
    const invitedUserId = existing[0]?.id || null;
    if (invitedUserId) {
      const [memberships] = await db.execute('SELECT role FROM nudge_goal_members WHERE goal_id = ? AND user_id = ? LIMIT 1', [goal.id, invitedUserId]);
      if (memberships[0]) return res.status(409).json({ error: 'That person is already a member of this goal.' });
    }
    const [pendingInvitations] = await db.execute(
      `SELECT id FROM nudge_goal_invitations
       WHERE goal_id = ? AND invited_email = ? AND status = 'pending' AND expires_at > UTC_TIMESTAMP() LIMIT 1`,
      [goal.id, email],
    );
    if (pendingInvitations[0]) return res.status(409).json({ error: 'There is already a pending invitation for this email.' });
    const token = randomToken();
    const id = randomUUID();
    await db.execute(
      `INSERT INTO nudge_goal_invitations
       (id, goal_id, invited_email, invited_user_id, role, token_hash, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 DAY))`,
      [id, goal.id, email, invitedUserId, role, digest(token)],
    );
    res.status(201).json({ invitation: { id, email, role, status: 'pending', acceptanceLink: `/invite/?token=${encodeURIComponent(token)}` } });
  });

  app.post('/api/invitations/:token/accept', requireUser, async (req, res) => {
    if (!/^[A-Za-z0-9_-]{43}$/.test(req.params.token)) return res.status(400).json({ error: 'That invitation link is not valid.' });
    const conn = await db.getConnection();
    let invitation;
    try {
      await conn.beginTransaction();
      const [rows] = await conn.execute(
        `SELECT * FROM nudge_goal_invitations
         WHERE token_hash = ? AND status = 'pending' AND expires_at > UTC_TIMESTAMP() FOR UPDATE`,
        [digest(req.params.token)],
      );
      invitation = rows[0];
      if (!invitation) { await conn.rollback(); return res.status(404).json({ error: 'That invitation is missing, expired, or already used.' }); }
      if (invitation.invited_user_id && invitation.invited_user_id !== req.user.id) { await conn.rollback(); return res.status(403).json({ error: 'This invitation belongs to another account.' }); }
      if (invitation.invited_email !== req.user.email.toLowerCase()) { await conn.rollback(); return res.status(403).json({ error: 'Sign in with the invited email address.' }); }
      const [memberships] = await conn.execute('SELECT role FROM nudge_goal_members WHERE goal_id = ? AND user_id = ? FOR UPDATE', [invitation.goal_id, req.user.id]);
      if (memberships[0]) { await conn.rollback(); return res.status(409).json({ error: 'You are already a member of this goal.' }); }
      await conn.execute(
        'INSERT INTO nudge_goal_members (goal_id, user_id, role) VALUES (?, ?, ?)',
        [invitation.goal_id, req.user.id, invitation.role],
      );
      await conn.execute(
        `UPDATE nudge_goal_invitations SET status = 'accepted', invited_user_id = ? WHERE id = ? AND status = 'pending'`,
        [req.user.id, invitation.id],
      );
      await conn.commit();
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
    res.json({ ok: true, goalId: invitation.goal_id, role: invitation.role });
  });

  app.delete('/api/goals/:goalId/reviewers/:reviewerId', requireUser, async (req, res) => {
    const replacementValue = req.body?.replacementReviewerId;
    if (replacementValue !== undefined && replacementValue !== null && typeof replacementValue !== 'string') {
      return res.status(400).json({ error: 'Choose an accepted reviewer to receive open check-ins.' });
    }
    const replacementReviewerId = typeof replacementValue === 'string' ? replacementValue.trim() || null : null;
    if (replacementReviewerId === req.params.reviewerId) {
      return res.status(400).json({ error: 'Choose a different reviewer.' });
    }

    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [owners] = await conn.execute(
        'SELECT role FROM nudge_goal_members WHERE goal_id = ? AND user_id = ? FOR UPDATE',
        [req.params.goalId, req.user.id],
      );
      if (owners[0]?.role !== 'owner') {
        await conn.rollback();
        return res.status(404).json({ error: 'That goal or reviewer could not be found.' });
      }

      const [reviewers] = await conn.execute(
        `SELECT user_id FROM nudge_goal_members
         WHERE goal_id = ? AND role = 'reviewer' ORDER BY joined_at, user_id FOR UPDATE`,
        [req.params.goalId],
      );
      const reviewerIds = new Set(reviewers.map(reviewer => reviewer.user_id));
      if (!reviewerIds.has(req.params.reviewerId)) {
        await conn.rollback();
        return res.status(404).json({ error: 'That goal or reviewer could not be found.' });
      }
      if (replacementReviewerId && !reviewerIds.has(replacementReviewerId)) {
        await conn.rollback();
        return res.status(400).json({ error: 'The replacement must be an accepted reviewer on this goal.' });
      }

      let reassignedCheckIns = 0;
      if (replacementReviewerId) {
        const [result] = await conn.execute(
          `UPDATE nudge_check_ins SET reviewer_id = ?
           WHERE goal_id = ? AND reviewer_id = ? AND state IN ('submitted', 'correction_requested')`,
          [replacementReviewerId, req.params.goalId, req.params.reviewerId],
        );
        reassignedCheckIns = result.affectedRows;
      } else {
        const [openCheckIns] = await conn.execute(
          `SELECT id FROM nudge_check_ins
           WHERE goal_id = ? AND reviewer_id = ? AND state IN ('submitted', 'correction_requested')
           LIMIT 1 FOR UPDATE`,
          [req.params.goalId, req.params.reviewerId],
        );
        if (openCheckIns.length) {
          await conn.rollback();
          return res.status(409).json({ error: 'This reviewer has open check-ins. Choose an accepted replacement before removing them.' });
        }
      }

      await conn.execute(
        `UPDATE nudge_goal_invitations SET status = 'revoked'
         WHERE goal_id = ? AND invited_user_id = ? AND status = 'pending'`,
        [req.params.goalId, req.params.reviewerId],
      );
      const [removed] = await conn.execute(
        `DELETE FROM nudge_goal_members
         WHERE goal_id = ? AND user_id = ? AND role = 'reviewer'`,
        [req.params.goalId, req.params.reviewerId],
      );
      if (!removed.affectedRows) {
        await conn.rollback();
        return res.status(404).json({ error: 'That goal or reviewer could not be found.' });
      }
      await conn.commit();
      res.json({ ok: true, reassignedCheckIns });
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally { conn.release(); }
  });

  app.post('/api/goals/:goalId/check-ins', requireUser, async (req, res, next) => {
    await limited(req, 'check-in', 30);
    next();
  }, parseEvidenceUpload, async (req, res) => {
    const goal = await goalForUser(req.params.goalId, req.user.id);
    if (!goal) return res.status(404).json({ error: 'That goal could not be found.' });
    if (!['owner', 'participant'].includes(goal.user_role)) return res.status(403).json({ error: 'Reviewers cannot submit evidence for someone else.' });
    const milestoneId = typeof req.body?.milestoneId === 'string' && req.body.milestoneId ? req.body.milestoneId : null;
    if (milestoneId) {
      const [milestones] = await db.execute('SELECT id FROM nudge_goal_milestones WHERE id = ? AND goal_id = ?', [milestoneId, goal.id]);
      if (!milestones[0]) return res.status(400).json({ error: 'Choose a milestone from this goal.' });
    }
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    const operationKeyValue = typeof req.body?.operationKey === 'string' ? req.body.operationKey : '';
    if (note.length < 3 || note.length > 5000) return res.status(400).json({ error: 'Describe the submitted evidence in 3–5000 characters.' });
    if (!/^[A-Za-z0-9_-]{43}$/.test(operationKeyValue)) return res.status(400).json({ error: 'A valid submission key is required.' });
    const operationKey = digest(operationKeyValue);
    const [duplicate] = await db.execute(
      `SELECT c.id, c.state, c.occurrence_id
       FROM nudge_check_in_submissions s
       JOIN nudge_check_ins c ON c.id = s.check_in_id
       WHERE s.goal_id = ? AND s.operation_key = ? LIMIT 1`,
      [goal.id, operationKey],
    );
    if (duplicate[0]) return res.status(200).json({ checkIn: duplicate[0], receipt: true, duplicate: true });
    const evidence = await normalizeEvidenceFiles(req.files);

    const schedule = await scheduleForMember(goal.id, req.user.id);
    let occurrenceId = null;
    if (schedule) {
      const now = new Date();
      await ensureUpcomingOccurrences(db, schedule, now);
      const localDate = localDateFor(now, schedule.timezone);
      const [occurrences] = await db.execute(
        'SELECT id FROM nudge_goal_occurrences WHERE schedule_id = ? AND local_date = ?',
        [schedule.id, localDate],
      );
      occurrenceId = occurrences[0]?.id || null;
    }

    const id = randomUUID();
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [reviewers] = await conn.execute(
        `SELECT user_id FROM nudge_goal_members
         WHERE goal_id = ? AND role = 'reviewer' AND user_id <> ? ORDER BY joined_at, user_id FOR UPDATE`,
        [goal.id, req.user.id],
      );
      const reviewerId = reviewers[0]?.user_id || null;
      await conn.execute(
        `INSERT INTO nudge_check_ins
         (id, goal_id, milestone_id, occurrence_id, user_id, reviewer_id, note, reviewer_assigned_at, operation_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3), ?)`,
        [id, goal.id, milestoneId, occurrenceId, req.user.id, reviewerId, note, operationKey],
      );
      await conn.execute(
        `INSERT INTO nudge_check_in_submissions
         (id, check_in_id, goal_id, submission_version, note, operation_key, submitted_at)
         VALUES (?, ?, ?, 1, ?, ?, UTC_TIMESTAMP(3))`,
        [randomUUID(), id, goal.id, note, operationKey],
      );
      await insertEvidenceFiles(conn, id, 1, evidence);
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      if (error.code === 'ER_DUP_ENTRY') {
        const [existing] = await db.execute(
          `SELECT c.id, c.state, c.occurrence_id
           FROM nudge_check_in_submissions s
           JOIN nudge_check_ins c ON c.id = s.check_in_id
           WHERE s.goal_id = ? AND s.operation_key = ? LIMIT 1`,
          [goal.id, operationKey],
        );
        if (existing[0]) return res.status(200).json({ checkIn: existing[0], receipt: true, duplicate: true });
      }
      throw error;
    } finally { conn.release(); }
    res.status(201).json({ checkIn: { id, state: 'submitted', occurrence_id: occurrenceId }, receipt: true });
  });

  app.post('/api/check-ins/:checkInId/resubmissions', requireUser, async (req, res, next) => {
    await limited(req, 'check-in', 30);
    next();
  }, parseEvidenceUpload, async (req, res) => {
    const checkInId = req.params.checkInId;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
    const operationKeyValue = typeof req.body?.operationKey === 'string' ? req.body.operationKey : '';
    if (note.length < 3 || note.length > 5000) return res.status(400).json({ error: 'Describe the updated evidence in 3–5000 characters.' });
    if (!/^[A-Za-z0-9_-]{43}$/.test(operationKeyValue)) return res.status(400).json({ error: 'A valid submission key is required.' });
    const operationKey = digest(operationKeyValue);
    const [ownedRows] = await db.execute(
      `SELECT id, goal_id, state, dispute_status, occurrence_id, current_submission_version
       FROM nudge_check_ins WHERE id = ? AND user_id = ?`,
      [checkInId, req.user.id],
    );
    const ownedCheckIn = ownedRows[0];
    if (!ownedCheckIn) return res.status(404).json({ error: 'That check-in could not be found.' });
    const [duplicate] = await db.execute(
      `SELECT s.check_in_id, s.submission_version, c.id, c.state, c.occurrence_id
       FROM nudge_check_in_submissions s
       JOIN nudge_check_ins c ON c.id = s.check_in_id
       WHERE s.goal_id = ? AND s.operation_key = ? LIMIT 1`,
      [ownedCheckIn.goal_id, operationKey],
    );
    if (duplicate[0]) {
      if (duplicate[0].check_in_id !== checkInId) return res.status(409).json({ error: 'This submission key has already been used.' });
      return res.status(200).json({
        checkIn: { id: duplicate[0].id, state: duplicate[0].state, occurrence_id: duplicate[0].occurrence_id },
        receipt: true,
        duplicate: true,
        submissionVersion: Number(duplicate[0].submission_version),
      });
    }
    if (ownedCheckIn.state !== 'correction_requested') return res.status(409).json({ error: 'A reviewer must request a correction before you can resubmit.' });
    if (ownedCheckIn.dispute_status === 'open') return res.status(409).json({ error: 'This check-in has an open dispute. Wait for resolution before resubmitting.' });
    const evidence = await normalizeEvidenceFiles(req.files);
    const conn = await db.getConnection();
    let response;
    try {
      await conn.beginTransaction();
      const [lockedRows] = await conn.execute(
        `SELECT id, goal_id, user_id, state, dispute_status, occurrence_id, current_submission_version
         FROM nudge_check_ins WHERE id = ? FOR UPDATE`,
        [checkInId],
      );
      const checkIn = lockedRows[0];
      if (!checkIn || checkIn.user_id !== req.user.id) {
        await conn.rollback();
        return res.status(404).json({ error: 'That check-in could not be found.' });
      }
      if (checkIn.dispute_status === 'open') {
        await conn.rollback();
        return res.status(409).json({ error: 'This check-in has an open dispute. Wait for resolution before resubmitting.' });
      }
      const [existing] = await conn.execute(
        `SELECT check_in_id, submission_version FROM nudge_check_in_submissions
         WHERE goal_id = ? AND operation_key = ? FOR UPDATE`,
        [checkIn.goal_id, operationKey],
      );
      if (existing[0]) {
        await conn.rollback();
        if (existing[0].check_in_id !== checkInId) return res.status(409).json({ error: 'This submission key has already been used.' });
        return res.status(200).json({
          checkIn: { id: checkIn.id, state: checkIn.state, occurrence_id: checkIn.occurrence_id },
          receipt: true,
          duplicate: true,
          submissionVersion: Number(existing[0].submission_version),
        });
      }
      if (checkIn.state !== 'correction_requested') {
        await conn.rollback();
        return res.status(409).json({ error: 'A reviewer must request a correction before you can resubmit.' });
      }
      const submissionVersion = Number(checkIn.current_submission_version) + 1;
      await conn.execute(
        `INSERT INTO nudge_check_in_submissions
         (id, check_in_id, goal_id, submission_version, note, operation_key, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
        [randomUUID(), checkIn.id, checkIn.goal_id, submissionVersion, note, operationKey],
      );
      await insertEvidenceFiles(conn, checkIn.id, submissionVersion, evidence);
      await conn.execute(
        `UPDATE nudge_check_ins
         SET note = ?, state = 'submitted', current_submission_version = ?, submitted_at = UTC_TIMESTAMP(),
             reviewer_assigned_at = UTC_TIMESTAMP(3), reviewer_reminded_at = NULL, operation_key = ?
         WHERE id = ?`,
        [note, submissionVersion, operationKey, checkIn.id],
      );
      await conn.commit();
      response = { checkIn: { id: checkIn.id, state: 'submitted', occurrence_id: checkIn.occurrence_id }, receipt: true, submissionVersion };
    } catch (error) {
      await conn.rollback();
      if (error.code === 'ER_DUP_ENTRY') {
        const [existing] = await db.execute(
          `SELECT s.check_in_id, s.submission_version, c.id, c.state, c.occurrence_id
           FROM nudge_check_in_submissions s
           JOIN nudge_check_ins c ON c.id = s.check_in_id
           WHERE s.goal_id = ? AND s.operation_key = ? LIMIT 1`,
          [ownedCheckIn.goal_id, operationKey],
        );
        if (existing[0]?.check_in_id === checkInId) {
          response = {
            checkIn: { id: existing[0].id, state: existing[0].state, occurrence_id: existing[0].occurrence_id },
            receipt: true,
            duplicate: true,
            submissionVersion: Number(existing[0].submission_version),
          };
        } else if (existing[0]) {
          return res.status(409).json({ error: 'This submission key has already been used.' });
        } else {
          throw error;
        }
      } else {
        throw error;
      }
    } finally { conn.release(); }
    res.status(response.duplicate ? 200 : 201).json(response);
  });

  app.get('/api/review-inbox', requireUser, async (req, res) => {
    await processReviewerResponsePolicy(db);
    const [rows] = await db.execute(
      `SELECT c.id, c.goal_id, g.title AS goal_title, c.user_id, u.name AS user_name,
              c.note, c.state, c.dispute_status, c.submitted_at, c.reviewer_assigned_at, c.reviewer_reminded_at
       FROM nudge_check_ins c
       JOIN nudge_goals g ON g.id = c.goal_id
       JOIN nudge_users u ON u.id = c.user_id
       WHERE c.reviewer_id = ? AND (c.state = 'submitted' OR c.dispute_status = 'open')
       ORDER BY c.submitted_at`,
      [req.user.id],
    );
    res.json({ checkIns: await withCheckInHistory(rows) });
  });

  app.get('/api/check-ins/:checkInId/evidence/:evidenceId', requireUser, async (req, res) => {
    const [rows] = await db.execute(
      `SELECT e.data, e.mime_type
       FROM nudge_check_in_evidence e
       JOIN nudge_check_ins c ON c.id = e.check_in_id
       WHERE e.id = ? AND e.check_in_id = ? AND (c.user_id = ? OR c.reviewer_id = ?)
       LIMIT 1`,
      [req.params.evidenceId, req.params.checkInId, req.user.id, req.user.id],
    );
    if (!rows[0]) return res.status(404).json({ error: 'That private evidence could not be found.' });
    res.set({ 'Content-Type': rows[0].mime_type, 'Content-Disposition': 'inline' }).send(rows[0].data);
  });

  app.post('/api/check-ins/:checkInId/disputes', requireUser, async (req, res) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) return res.status(400).json({ error: 'Explain the dispute in 3–500 characters.' });
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.execute(
        'SELECT id, user_id, state, dispute_status, current_submission_version FROM nudge_check_ins WHERE id = ? FOR UPDATE',
        [req.params.checkInId],
      );
      const checkIn = rows[0];
      if (!checkIn) { await conn.rollback(); return res.status(404).json({ error: 'That check-in could not be found.' }); }
      if (checkIn.user_id !== req.user.id) { await conn.rollback(); return res.status(403).json({ error: 'Only the participant who submitted this check-in can dispute it.' }); }
      if (!['confirmed', 'correction_requested'].includes(checkIn.state)) { await conn.rollback(); return res.status(409).json({ error: 'Only a completed review can be disputed.' }); }
      if (checkIn.dispute_status === 'open') { await conn.rollback(); return res.status(409).json({ error: 'This check-in already has an open dispute.' }); }
      const [existing] = await conn.execute(
        'SELECT id, status, resolution, resolution_reason, resolver_id, resolved_at FROM nudge_check_in_disputes WHERE check_in_id = ? AND submission_version = ?',
        [checkIn.id, checkIn.current_submission_version],
      );
      if (existing[0]) {
        await conn.rollback();
        return res.status(200).json({ dispute: existing[0], duplicate: true });
      }
      const disputeId = randomUUID();
      await conn.execute(
        `INSERT INTO nudge_check_in_disputes
         (id, check_in_id, submission_version, opened_by, reason, status)
         VALUES (?, ?, ?, ?, ?, 'open')`,
        [disputeId, checkIn.id, checkIn.current_submission_version, req.user.id, reason],
      );
      await conn.execute(
        'UPDATE nudge_check_ins SET dispute_status = ? WHERE id = ?',
        ['open', checkIn.id],
      );
      await conn.commit();
      res.status(201).json({ dispute: { id: disputeId, reason, status: 'open' } });
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally { conn.release(); }
  });

  app.post('/api/check-ins/:checkInId/disputes/:disputeId/resolve', requireUser, async (req, res) => {
    const resolution = req.body?.resolution;
    const resolutionReason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!['confirmed', 'correction_requested'].includes(resolution)) return res.status(400).json({ error: 'Choose a confirmed or correction-requested outcome.' });
    if (resolutionReason.length < 3 || resolutionReason.length > 500) return res.status(400).json({ error: 'Explain the dispute resolution in 3–500 characters.' });
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [checkRows] = await conn.execute(
        'SELECT id, reviewer_id, dispute_status, state FROM nudge_check_ins WHERE id = ? FOR UPDATE',
        [req.params.checkInId],
      );
      const checkIn = checkRows[0];
      if (!checkIn) { await conn.rollback(); return res.status(404).json({ error: 'That check-in could not be found.' }); }
      if (checkIn.reviewer_id !== req.user.id) { await conn.rollback(); return res.status(403).json({ error: 'Only the currently assigned reviewer can resolve this dispute.' }); }
      const [disputeRows] = await conn.execute(
        'SELECT id, status, resolution FROM nudge_check_in_disputes WHERE id = ? AND check_in_id = ? FOR UPDATE',
        [req.params.disputeId, checkIn.id],
      );
      const dispute = disputeRows[0];
      if (!dispute) { await conn.rollback(); return res.status(404).json({ error: 'That dispute could not be found.' }); }
      if (dispute.status === 'resolved') {
        await conn.rollback();
        return res.status(200).json({ dispute: { id: dispute.id, status: 'resolved', resolution: dispute.resolution }, duplicate: true });
      }
      if (checkIn.dispute_status !== 'open') { await conn.rollback(); return res.status(409).json({ error: 'This check-in does not have an open dispute.' }); }
      await conn.execute(
        `UPDATE nudge_check_in_disputes
         SET status = 'resolved', resolution = ?, resolution_reason = ?, resolver_id = ?, resolved_at = UTC_TIMESTAMP(3)
         WHERE id = ?`,
        [resolution, resolutionReason, req.user.id, dispute.id],
      );
      await conn.execute(
        'UPDATE nudge_check_ins SET state = ?, dispute_status = ? WHERE id = ?',
        [resolution, 'resolved', checkIn.id],
      );
      await conn.commit();
      res.json({ dispute: { id: dispute.id, status: 'resolved', resolution, resolutionReason } });
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally { conn.release(); }
  });

  app.get('/api/integrations/github/config', (req, res) => {
    res.json({ available: githubAppReady(), provider: 'github', mode: 'app-installation' });
  });

  app.get('/api/integrations/github', requireUser, async (req, res) => {
    const [rows] = await db.execute(
      `SELECT status, provider_login, installation_id, last_error, connected_at, updated_at
       FROM nudge_integration_connections
       WHERE user_id = ? AND provider = 'github' LIMIT 1`,
      [req.user.id],
    );
    res.json({ connection: rows[0] ? {
      status: rows[0].status === 'connected' && !rows[0].installation_id ? 'reauthorization_required' : rows[0].status,
      login: rows[0].provider_login,
      lastError: rows[0].last_error,
      connectedAt: rows[0].connected_at,
      updatedAt: rows[0].updated_at,
    } : null });
  });

  app.post('/api/integrations/github/connect', requireUser, async (req, res) => {
    if (!githubAppReady()) return res.status(503).json({ error: 'GitHub App installation is not configured on this server.' });
    await limited(req, 'github-connect', 10);
    const returnTo = req.body?.returnTo ?? '/integrations/';
    if (!['/integrations/', '/dashboard/', '/dashboard/?createGoal=1'].includes(returnTo)) {
      return res.status(400).json({ error: 'Choose a supported page to return to after connecting GitHub.' });
    }
    const state = randomToken();
    const flow = await new SignJWT({ state, provider: 'github-app-install', returnTo })
      .setSubject(req.user.id)
      .setAudience('nudge-github-install')
      .setIssuedAt()
      .setExpirationTime('10m')
      .setProtectedHeader({ alg: 'HS256' })
      .sign(cookieKey());
    res.cookie(githubCookie, flow, { ...cookieOptions, maxAge: 600000 });
    res.json({ authorizationUrl: githubAppInstallationUrl(state) });
  });

  app.get('/api/integrations/github/callback', async (req, res) => {
    res.clearCookie(githubCookie, cookieOptions);
    if (!githubAppReady()) return res.redirect(`${origin}/integrations/?githubError=configuration`);
    let returnTo = '/integrations/';
    try {
      const cookie = parseCookies(req.headers.cookie)[githubCookie];
      const { payload } = await jwtVerify(cookie || '', cookieKey(), { algorithms: ['HS256'], audience: 'nudge-github-install' });
      if (typeof req.query.state !== 'string' || req.query.state !== payload.state) throw Error('Invalid GitHub App installation state');
      if (typeof payload.returnTo === 'string' && ['/integrations/', '/dashboard/', '/dashboard/?createGoal=1'].includes(payload.returnTo)) {
        returnTo = payload.returnTo;
      }
      if (!['install', 'update'].includes(req.query.setup_action)) throw Error('Unexpected GitHub App setup action');
      if (typeof req.query.installation_id !== 'string' || !/^[1-9]\d{0,19}$/.test(req.query.installation_id)) {
         throw Error('Invalid GitHub App installation identifier');
      }
      const connectionUser = await requireCallbackUser(req);
      if (!connectionUser || connectionUser.id !== payload.sub) return res.redirect(`${origin}/login/?next=${encodeURIComponent(returnTo)}`);
      const installation = await getGithubInstallation(req.query.installation_id);
      if (!/^[1-9]\d{0,19}$/.test(String(installation.account?.id)) || typeof installation.account?.login !== 'string') {
         throw new GithubAppError(502, 'GitHub returned an invalid installation account.');
      }
      const conn = await db.getConnection();
      try {
         await conn.beginTransaction();
         const [otherOwners] = await conn.execute(
           `SELECT user_id FROM nudge_integration_connections
            WHERE provider='github' AND installation_id=? FOR UPDATE`,
           [req.query.installation_id],
         );
         if (otherOwners.some(row => row.user_id !== connectionUser.id)) {
           await conn.rollback();
           return res.redirect(`${origin}/integrations/?githubError=installation_in_use`);
         }
         const [existing] = await conn.execute(
           `SELECT id FROM nudge_integration_connections
            WHERE user_id=? AND provider='github' LIMIT 1 FOR UPDATE`,
           [connectionUser.id],
         );
         if (existing[0]) {
           await conn.execute(
             `UPDATE nudge_integration_connections
              SET provider_user_id=?, provider_login=?, installation_id=?, encrypted_access_token=NULL,
                scope_text='', status='connected', last_error='', updated_at=CURRENT_TIMESTAMP(3)
              WHERE id=?`,
             [String(installation.account.id), installation.account.login, req.query.installation_id, existing[0].id],
           );
         } else {
           await conn.execute(
             `INSERT INTO nudge_integration_connections
              (id, user_id, provider, provider_user_id, provider_login, installation_id, status)
              VALUES (?, ?, 'github', ?, ?, ?, 'connected')`,
             [randomUUID(), connectionUser.id, String(installation.account.id), installation.account.login, req.query.installation_id],
           );
         }
         await conn.execute(
           'DELETE FROM nudge_github_repository_selections WHERE user_id=? AND installation_id<>?',
           [connectionUser.id, req.query.installation_id],
         );
         await conn.commit();
      } catch (error) {
         await conn.rollback();
         throw error;
      } finally { conn.release(); }
      res.redirect(`${origin}${returnTo}${returnTo.includes('?') ? '&' : '?'}github=connected`);
    } catch (error) {
      const reason = error instanceof GithubAppError && error.status === 403
         ? 'permissions'
         : error?.code === 'ER_DUP_ENTRY' ? 'installation_in_use' : 'connection';
      res.redirect(`${origin}${returnTo}${returnTo.includes('?') ? '&' : '?'}githubError=${reason}`);
    }
  });

  async function requireCallbackUser(req) {
    return await currentUser(req);
  }

  app.get('/api/integrations/github/repositories', requireUser, async (req, res) => {
    try {
      const { connection, installation } = await connectedGithubInstallation(req.user.id);
      const token = await createGithubInstallationToken(connection.installation_id);
      const repositories = await listGithubInstallationRepositories(token);
      const [selected] = await db.execute(
         `SELECT repository_id FROM nudge_github_repository_selections
          WHERE user_id=? AND installation_id=?`,
         [req.user.id, connection.installation_id],
      );
      const selectedIds = new Set(selected.map(row => String(row.repository_id)));
      res.json({
         account: { login: installation.account.login },
         repositories: repositories.map(repository => ({
           id: String(repository.id),
           fullName: repository.full_name,
           private: Boolean(repository.private),
           selected: selectedIds.has(String(repository.id)),
         })),
      });
    } catch (error) {
      const failure = githubApiErrorResponse(error);
      res.status(failure.status).json({ error: failure.message });
    }
  });

  app.put('/api/integrations/github/repositories', requireUser, async (req, res) => {
    const repositoryIds = req.body?.repositoryIds;
    if (!Array.isArray(repositoryIds) || repositoryIds.length > 500
      || repositoryIds.some(id => typeof id !== 'string' || !/^[1-9]\d{0,19}$/.test(id))
      || new Set(repositoryIds).size !== repositoryIds.length) {
      return res.status(400).json({ error: 'Choose up to 500 unique repositories from the installed GitHub account.' });
    }
    try {
      const { connection } = await connectedGithubInstallation(req.user.id);
      const token = await createGithubInstallationToken(connection.installation_id);
      const availableRepositories = await listGithubInstallationRepositories(token);
      const availableById = new Map(availableRepositories.map(repository => [String(repository.id), repository]));
      const chosenRepositories = repositoryIds.map(id => availableById.get(id));
      if (chosenRepositories.some(repository => !repository || typeof repository.full_name !== 'string')) {
         return res.status(400).json({ error: 'One or more selected repositories are not available to this GitHub App installation.' });
      }

      const conn = await db.getConnection();
      try {
         await conn.beginTransaction();
         const [current] = await conn.execute(
           `SELECT id FROM nudge_integration_connections
            WHERE user_id=? AND provider='github' AND status='connected' AND installation_id=? FOR UPDATE`,
           [req.user.id, connection.installation_id],
         );
         if (!current[0]) {
           await conn.rollback();
           return res.status(409).json({ error: 'Reconnect the GitHub App before saving repository choices.' });
         }
         await conn.execute(
           'DELETE FROM nudge_github_repository_selections WHERE user_id=? AND installation_id=?',
           [req.user.id, connection.installation_id],
         );
         for (const repository of chosenRepositories) {
           await conn.execute(
             `INSERT INTO nudge_github_repository_selections
              (id, user_id, installation_id, repository_id, full_name, is_private)
              VALUES (?, ?, ?, ?, ?, ?)`,
             [randomUUID(), req.user.id, connection.installation_id, String(repository.id), repository.full_name, Boolean(repository.private)],
           );
         }
         await conn.commit();
      } catch (error) {
         await conn.rollback();
         throw error;
      } finally { conn.release(); }
      res.json({ selectedRepositoryIds: repositoryIds });
    } catch (error) {
      const failure = githubApiErrorResponse(error);
      res.status(failure.status).json({ error: failure.message });
    }
  });

  app.delete('/api/integrations/github', requireUser, async (req, res) => {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute('DELETE FROM nudge_github_repository_selections WHERE user_id=?', [req.user.id]);
      await conn.execute(
         `UPDATE nudge_integration_connections
          SET status='revoked', encrypted_access_token=NULL, scope_text='', installation_id=NULL,
            provider_user_id=NULL, provider_login=NULL, updated_at=CURRENT_TIMESTAMP(3)
          WHERE user_id=? AND provider='github'`,
         [req.user.id],
      );
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally { conn.release(); }
    res.json({ ok: true });
  });

  app.post('/api/goals/:goalId/github/reconcile', requireUser, async (req, res) => {
    const since = typeof req.body?.since === 'string' ? req.body.since : '';
    const until = typeof req.body?.until === 'string' ? req.body.until : '';
    const sinceDate = new Date(since);
    const untilDate = new Date(until);
    if (!Number.isFinite(sinceDate.getTime()) || !Number.isFinite(untilDate.getTime()) || sinceDate >= untilDate) {
      return res.status(400).json({ error: 'Choose a valid activity window with an end after its start.' });
    }
    const [rows] = await db.execute(
      `SELECT gm.github_installation_id, gm.github_repository_id, gm.github_repository_name
       FROM nudge_goal_members gm
       JOIN nudge_integration_connections c
         ON c.user_id=gm.user_id AND c.provider='github' AND c.status='connected'
        AND c.installation_id=gm.github_installation_id
       WHERE gm.goal_id=? AND gm.user_id=? AND gm.verification_method='github_activity'
       LIMIT 1`,
      [req.params.goalId, req.user.id],
    );
    if (!rows[0]) return res.status(409).json({ error: 'This goal has no active GitHub repository connection for your account.' });
    try {
      const { connection, installation } = await connectedGithubInstallation(req.user.id);
      const source = rows[0];
      if (connection.installation_id !== source.github_installation_id) {
        return res.status(409).json({ error: 'Reconnect the GitHub App used by this goal before checking activity.' });
      }
      const token = await createGithubInstallationToken(connection.installation_id, [source.github_repository_id]);
      const [owner, repo] = source.github_repository_name.split('/');
      const url = new URL(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits`, 'https://api.github.com');
      url.search = new URLSearchParams({ author: installation.account.login, since: sinceDate.toISOString(), until: untilDate.toISOString(), per_page: '100' }).toString();
      const response = await githubAppFetch(url.pathname + url.search, { token });
      if (!response.ok) {
         if (response.status === 404) return res.status(404).json({ error: 'The selected repository is no longer available to the GitHub App.' });
         if (response.status === 401 || response.status === 403 || response.status === 429) {
           return res.status(503).json({ error: 'GitHub access is temporarily unavailable. The installation may need review.' });
         }
         return res.status(503).json({ error: 'GitHub activity is temporarily unavailable.' });
      }
      const commits = await response.json();
      if (!Array.isArray(commits)) return res.status(503).json({ error: 'GitHub returned an unexpected activity response.' });
      for (const commit of commits) {
         const sha = typeof commit.sha === 'string' && /^[a-f0-9]{40}$/i.test(commit.sha) ? commit.sha.toLowerCase() : null;
         const committedAt = commit.commit?.committer?.date || commit.commit?.author?.date;
         const message = typeof commit.commit?.message === 'string' ? commit.commit.message : '';
         if (!sha || !committedAt || Number.isNaN(new Date(committedAt).getTime())
           || commit.author?.login?.toLowerCase() !== installation.account.login.toLowerCase()) continue;
         await db.execute(
           `INSERT IGNORE INTO nudge_github_commit_events
            (id, user_id, repository, sha, committed_at, author_login, message_digest, html_url)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
           [randomUUID(), req.user.id, source.github_repository_name.toLowerCase(), sha, new Date(committedAt), commit.author.login, digest(message), typeof commit.html_url === 'string' ? commit.html_url : ''],
         );
      }
      const [stored] = await db.execute(
         `SELECT COUNT(*) AS count FROM nudge_github_commit_events
          WHERE user_id=? AND repository=? AND committed_at >= ? AND committed_at <= ?`,
         [req.user.id, source.github_repository_name.toLowerCase(), sinceDate, untilDate],
      );
      res.json({
         provider: 'github',
         repository: source.github_repository_name,
         since: sinceDate.toISOString(),
         until: untilDate.toISOString(),
         qualifyingCommits: Number(stored[0].count),
         verifiedAchievement: false,
      });
    } catch (error) {
      const failure = githubApiErrorResponse(error);
      res.status(failure.status).json({ error: failure.message });
    }
  });

  app.post('/api/check-ins/:checkInId/review', requireUser, async (req, res) => {
    const decision = req.body?.decision;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!['confirmed', 'correction_requested'].includes(decision)) return res.status(400).json({ error: 'Choose a valid review decision.' });
    if (decision === 'correction_requested' && (reason.length < 3 || reason.length > 500)) return res.status(400).json({ error: 'Explain what needs correcting in 3–500 characters.' });
    if (reason.length > 500) return res.status(400).json({ error: 'Keep the review reason within 500 characters.' });

    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [checkRows] = await conn.execute(
        'SELECT id, user_id, reviewer_id, state, dispute_status, current_submission_version FROM nudge_check_ins WHERE id = ? FOR UPDATE',
        [req.params.checkInId],
      );
      const checkIn = checkRows[0];
      if (!checkIn) { await conn.rollback(); return res.status(404).json({ error: 'That check-in could not be found.' }); }
      if (checkIn.reviewer_id !== req.user.id) { await conn.rollback(); return res.status(403).json({ error: 'You are not the assigned reviewer for this check-in.' }); }
      if (checkIn.reviewer_id === checkIn.user_id) { await conn.rollback(); return res.status(403).json({ error: 'You cannot review your own check-in.' }); }
      if (checkIn.dispute_status === 'open') { await conn.rollback(); return res.status(409).json({ error: 'This check-in has an open dispute. Resolve or wait for dispute resolution.' }); }
      if (checkIn.state !== 'submitted') { await conn.rollback(); return res.status(409).json({ error: 'This check-in has already received a review.' }); }
      const [existing] = await conn.execute(
        'SELECT decision, reason FROM nudge_check_in_reviews WHERE check_in_id = ? AND submission_version = ? AND reviewer_id = ?',
        [checkIn.id, checkIn.current_submission_version, req.user.id],
      );
      if (existing[0]) { await conn.rollback(); return res.status(200).json({ review: existing[0], duplicate: true }); }
      await conn.execute(
        `INSERT INTO nudge_check_in_reviews
         (id, check_in_id, submission_version, reviewer_id, decision, reason)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [randomUUID(), checkIn.id, checkIn.current_submission_version, req.user.id, decision, reason],
      );
      await conn.execute(
        'UPDATE nudge_check_ins SET state = ? WHERE id = ?',
        [decision === 'confirmed' ? 'confirmed' : 'correction_requested', checkIn.id],
      );
      await conn.commit();
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
    res.json({ review: { decision, reason } });
  });

  app.get('/api/auth/google', async (req, res) => {
    if (!googleReady()) return res.redirect(`${origin}/login/?authError=google_unavailable`);
    await limited(req, 'google', 30);
    const state = randomToken(), nonce = randomToken(), verifier = randomToken();
    const flow = await new SignJWT({ state, nonce, verifier }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('10m').setAudience('nudge-google-flow').sign(cookieKey());
    res.cookie(oauthCookie, flow, { ...cookieOptions, maxAge: 600000 });
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: `${origin}/api/auth/google/callback`, response_type: 'code', scope: 'openid email profile', state, nonce, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', prompt: 'select_account' }).toString();
    res.redirect(url.toString());
  });
  app.get('/api/auth/google/callback', async (req, res) => {
    res.clearCookie(oauthCookie, cookieOptions);
    if (!googleReady()) return res.redirect(`${origin}/login/?authError=google_unavailable`);
    try {
      const flowCookie = parseCookies(req.headers.cookie)[oauthCookie];
      const { payload: flow } = await jwtVerify(flowCookie || '', cookieKey(), { algorithms: ['HS256'], audience: 'nudge-google-flow' });
      if (typeof req.query.state !== 'string' || req.query.state !== flow.state || typeof req.query.code !== 'string' || req.query.error) throw Error('Invalid OAuth flow');
      const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: `${origin}/api/auth/google/callback`, grant_type: 'authorization_code', code: req.query.code, code_verifier: flow.verifier }), signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw Error('Token exchange failed');
      const tokens = await response.json();
      const { payload } = await jwtVerify(tokens.id_token, googleKeys, { algorithms: ['RS256'], issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: process.env.GOOGLE_CLIENT_ID });
      if (payload.nonce !== flow.nonce || payload.email_verified !== true || typeof payload.sub !== 'string' || typeof payload.email !== 'string' || payload.email.length > 254) throw Error('Invalid identity');
      const [existing] = await db.execute('SELECT id, onboarding_complete, account_status FROM nudge_users WHERE google_sub = ?', [payload.sub]);
      let user = existing[0];
      if (user?.account_status === 'suspended') return res.redirect(`${origin}/login/?authError=account_suspended`);
      if (!user) {
        // Do not silently link an email/password account by matching an email claim.
        const id = randomUUID();
        const googleName = String(payload.name || '').trim().slice(0, 80) || 'New Nudger';
        try { await db.execute('INSERT INTO nudge_users (id, email, name, google_sub, email_verified) VALUES (?, ?, ?, ?, TRUE)', [id, payload.email.toLowerCase(), googleName, payload.sub]); }
        catch (error) { if (error.code === 'ER_DUP_ENTRY') return res.redirect(`${origin}/login/?authError=account_exists`); throw error; }
        user = { id, onboarding_complete: false };
      }
      await newSession(req, res, user.id);
      res.redirect(`${origin}${user.onboarding_complete ? '/dashboard/' : '/onboarding/'}`);
    } catch { res.redirect(`${origin}/login/?authError=google_failed`); }
  });
  app.use('/api', (req, res) => res.status(404).json({ error: 'This endpoint is not available.' }));
  app.use((error, req, res, next) => {
    if (!req.path.startsWith('/api')) return next(error);
    if (error instanceof EvidenceUploadError) return res.status(400).json({ error: error.message });
    console.error('Nudge API request failed', {
      method: req.method,
      path: req.path,
      code: error.code || error.name || 'UnknownError',
    });
    const status = error.status === 413 ? 413 : error.status === 429 ? 429 : error instanceof SyntaxError ? 400 : 503;
    res.status(status).json({ error: status === 413 ? 'This file or request is too large.' : status === 429 ? error.message : status === 400 ? 'The request could not be read.' : 'Nudge could not complete that request. Please try again shortly.' });
  });
  return app;
}
