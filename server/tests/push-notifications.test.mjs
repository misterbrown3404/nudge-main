import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  createWebPushSender,
  registerPushSubscription,
  reviewerReminderOperationKey,
  sendPushTest,
  validatePushEndpoint,
  webPushConfiguration,
} from '../push-notifications.mjs';

describe('reviewer web-push adapter', () => {
  it('exposes only the public key and requires a complete server configuration', () => {
    const publicKey = 'B'.repeat(87), privateKey = 'C'.repeat(43);
    assert.deepEqual(webPushConfiguration({ WEB_PUSH_PUBLIC_KEY: publicKey }), { enabled: false, publicKey: '' });
    assert.deepEqual(webPushConfiguration({ WEB_PUSH_PUBLIC_KEY: publicKey, WEB_PUSH_PRIVATE_KEY: privateKey, WEB_PUSH_SUBJECT: 'mailto:ops@example.com' }), { enabled: true, publicKey });
    assert.equal(webPushConfiguration({ WEB_PUSH_PUBLIC_KEY: 'public', WEB_PUSH_PRIVATE_KEY: 'private', WEB_PUSH_SUBJECT: 'https://nudge.example' }).enabled, false);
  });

  it('allows known browser push-service HTTPS endpoints and rejects arbitrary destinations', () => {
    assert.equal(validatePushEndpoint('https://fcm.googleapis.com/fcm/send/a'), true);
    assert.equal(validatePushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/a'), true);
    assert.equal(validatePushEndpoint('https://web.push.apple.com/a'), true);
    assert.equal(validatePushEndpoint('https://127.0.0.1/admin'), false);
    assert.equal(validatePushEndpoint('https://attacker.example/push'), false);
    assert.equal(validatePushEndpoint('http://fcm.googleapis.com/fcm/send/a'), false);
    assert.equal(validatePushEndpoint('https://fcm.googleapis.com:8443/fcm/send/a'), false);
  });

  it('stores only a digest index for endpoint lookup and rejects malformed key material', async () => {
    const calls = [];
    const executor = { execute: async (...args) => calls.push(args) };
    const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/device', keys: { p256dh: 'p'.repeat(65), auth: 'a'.repeat(22) } };
    assert.deepEqual(await registerPushSubscription(executor, 'member-id', subscription), { ok: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0][1][2], createHash('sha256').update(subscription.endpoint).digest('hex'));
    assert.equal(calls[0][1][3], subscription.endpoint);
    assert.deepEqual(await registerPushSubscription(executor, 'member-id', { ...subscription, endpoint: 'http://localhost/admin' }), { ok: false });
    assert.equal(calls.length, 1);
  });

  it('sends encrypted payloads through the VAPID adapter and uses stable operation keys', async () => {
    const calls = [];
    const library = {
      setVapidDetails: (...args) => calls.push(['vapid', ...args]),
      sendNotification: async (...args) => calls.push(['send', ...args]),
    };
    const publicKey = 'B'.repeat(87), privateKey = 'C'.repeat(43);
    const sender = createWebPushSender({ WEB_PUSH_PUBLIC_KEY: publicKey, WEB_PUSH_PRIVATE_KEY: privateKey, WEB_PUSH_SUBJECT: 'https://nudge.example' }, library);
    assert.equal(sender.enabled, true);
    await sender.send({ endpoint: 'https://fcm.googleapis.com/push', keys: { p256dh: 'key', auth: 'secret' } }, { title: 'Reminder' });
    assert.deepEqual(calls[0], ['vapid', 'https://nudge.example', publicKey, privateKey]);
    assert.deepEqual(calls[1], ['send', { endpoint: 'https://fcm.googleapis.com/push', keys: { p256dh: 'key', auth: 'secret' } }, '{"title":"Reminder"}', { TTL: 3600, urgency: 'normal' }]);
    const first = reviewerReminderOperationKey('check-in', 'reviewer', '2026-11-30T12:00:00.000Z');
    assert.equal(first, reviewerReminderOperationKey('check-in', 'reviewer', new Date('2026-11-30T12:00:00.000Z')));
    assert.equal(first.length, 64);
    assert.notEqual(first, reviewerReminderOperationKey('check-in', 'backup', '2026-11-30T12:00:00.000Z'));
  });

  it('sends a generic test only to the signed-in member’s registered endpoint', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/device';
    const calls = [];
    const executor = { execute: async (...args) => {
      calls.push(args);
      return [[{ endpoint, p256dh: 'device-key', auth: 'device-auth' }]];
    } };
    const sent = [];
    const sender = { enabled: true, send: async (...args) => sent.push(args) };
    assert.deepEqual(await sendPushTest(executor, sender, 'member-id', endpoint), { ok: true });
    assert.equal(calls[0][1][0], 'member-id');
    assert.deepEqual(sent[0][0], { endpoint, keys: { p256dh: 'device-key', auth: 'device-auth' } });
    assert.equal(sent[0][1].title, 'Nudge notification test');
    assert.equal(sent[0][1].body, 'Push notifications are set up on this device.');
    assert.equal('goalTitle' in sent[0][1], false);

    const outsiderSender = { enabled: true, send: async () => assert.fail('must not send to another account’s endpoint') };
    const outsider = { execute: async () => [[]] };
    assert.deepEqual(await sendPushTest(outsider, outsiderSender, 'outsider-id', endpoint), { ok: false, code: 'subscription_not_found' });
    assert.deepEqual(await sendPushTest(executor, sender, 'member-id', 'https://attacker.example/push'), { ok: false, code: 'invalid_endpoint' });
  });
});
