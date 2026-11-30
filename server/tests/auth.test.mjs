// Set test environment BEFORE any application module imports.
// The app reads APP_ORIGIN at import time for CSRF checks.
import { createServer } from 'node:http';

// Reserve a port first so we can set APP_ORIGIN.
const tmp = createServer();
await new Promise(resolve => tmp.listen(0, '127.0.0.1', resolve));
const port = tmp.address().port;
tmp.close();
await new Promise(resolve => tmp.on('close', resolve));

const base = `http://127.0.0.1:${port}`;
process.env.APP_ORIGIN = base;

// Now import application modules — they will capture the correct origin.
const { describe, it, before, after } = await import('node:test');
const assert = (await import('node:assert/strict')).default;
const sharp = (await import('sharp')).default;
const { createApp, processReviewerResponsePolicy } = await import('../app.mjs');
const { dispatchReviewerReminderOutbox, queueDueReviewerReminders, registerPushSubscription, reviewerReminderOperationKey } = await import('../push-notifications.mjs');
const { grantAdminAccess } = await import('../admin.mjs');
const { createGithubInstallationToken, getGithubInstallation } = await import('../github-app.mjs');
const { db } = await import('../db.mjs');
const { createHash } = await import('node:crypto');
const { digest, hashPassword, randomToken } = await import('../security.mjs');
const { addLocalCalendarDays, localDateFor } = await import('../schedule.mjs');
const { randomUUID, generateKeyPairSync, createVerify } = await import('node:crypto');

/** @typedef {{ status: number, headers: Headers, body: any, cookies: Record<string, string> }} Res */

let server;

/**
 * @param {string} path
 * @param {{ method?: string, body?: any, rawBody?: Buffer, formData?: FormData, cookie?: string, contentType?: string }} [options]
 * @returns {Promise<Res>}
 */
async function req(path, { method = 'GET', body, rawBody, formData, cookie, contentType } = {}) {
  const headers = { origin: base };
  if (cookie) headers.cookie = cookie;
  if (contentType) headers['content-type'] = contentType;
  else if (body) headers['content-type'] = 'application/json';

  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    body: formData || rawBody || (body ? JSON.stringify(body) : undefined),
    redirect: 'manual',
  });

  const isBinary = (response.headers.get('content-type') || '').startsWith('image/');
  let json;
  if (isBinary) {
    json = Buffer.from(await response.arrayBuffer());
  } else {
    const text = await response.text();
    try { json = JSON.parse(text); } catch { json = text; }
  }
  const cookies = {};
  for (const header of response.headers.getSetCookie?.() || []) {
    const [pair] = header.split(';');
    const [key, ...rest] = pair.split('=');
    cookies[key.trim()] = rest.join('=');
  }
  return { status: response.status, headers: response.headers, body: json, cookies };
}

function sessionCookie(res) {
  const name = Object.keys(res.cookies).find(k => k.includes('nudge_session'));
  return name ? `${name}=${res.cookies[name]}` : '';
}

function evidenceForm(note, operationKey, images = []) {
  const form = new FormData();
  form.set('note', note);
  form.set('operationKey', operationKey);
  for (const image of images) {
    form.append('evidence', new Blob([image.data], { type: image.type }), image.name);
  }
  return form;
}

before(async () => {
  await db.execute('DELETE FROM nudge_user_blocks');
  await db.execute('DELETE FROM nudge_admin_audit_events');
  await db.execute('DELETE FROM nudge_github_commit_events');
  await db.execute('DELETE FROM nudge_github_repository_selections');
  await db.execute('DELETE FROM nudge_integration_connections');
  await db.execute('DELETE FROM nudge_check_in_disputes');
  await db.execute('DELETE FROM nudge_check_in_evidence');
  await db.execute('DELETE FROM nudge_check_in_reviews');
  await db.execute('DELETE FROM nudge_check_in_submissions');
  await db.execute('DELETE FROM nudge_check_ins');
  await db.execute('DELETE FROM nudge_goal_occurrences');
  await db.execute('DELETE FROM nudge_goal_schedules');
  await db.execute('DELETE FROM nudge_goal_invitations');
  await db.execute('DELETE FROM nudge_goal_members');
  await db.execute('DELETE FROM nudge_goals');
  await db.execute('DELETE FROM nudge_sessions');
  await db.execute('DELETE FROM nudge_auth_limits');
  await db.execute('DELETE FROM nudge_users');

  const app = createApp();
  await new Promise(resolve => {
    server = app.listen(port, '127.0.0.1', resolve);
  });
});

after(async () => {
  await db.execute('DELETE FROM nudge_user_blocks');
  await db.execute('DELETE FROM nudge_admin_audit_events');
  await db.execute('DELETE FROM nudge_github_commit_events');
  await db.execute('DELETE FROM nudge_github_repository_selections');
  await db.execute('DELETE FROM nudge_integration_connections');
  await db.execute('DELETE FROM nudge_check_in_disputes');
  await db.execute('DELETE FROM nudge_check_in_evidence');
  await db.execute('DELETE FROM nudge_check_in_reviews');
  await db.execute('DELETE FROM nudge_check_in_submissions');
  await db.execute('DELETE FROM nudge_check_ins');
  await db.execute('DELETE FROM nudge_goal_occurrences');
  await db.execute('DELETE FROM nudge_goal_schedules');
  await db.execute('DELETE FROM nudge_goal_invitations');
  await db.execute('DELETE FROM nudge_goal_members');
  await db.execute('DELETE FROM nudge_goals');
  await db.execute('DELETE FROM nudge_sessions');
  await db.execute('DELETE FROM nudge_auth_limits');
  await db.execute('DELETE FROM nudge_users');
  if (server) await new Promise(resolve => server.close(resolve));
  await db.end();
});

describe('auth config', () => {
  it('reports available methods', async () => {
    const res = await req('/api/auth/config');
    assert.equal(res.status, 200);
    assert.equal(res.body.google, false, 'Google should be unavailable without credentials');
    assert.equal(res.body.recovery, false);
  });

  it('lets signed-in members block and unblock another active member idempotently', async () => {
    const ownerId = randomUUID(), targetId = randomUUID();
    const encoded = await hashPassword('long-enough-password-12');
    await db.execute('INSERT INTO nudge_users (id,email,name,password_hash) VALUES (?, ?, \'Blocker\', ?), (?, ?, \'Target\', ?)', [ownerId, 'blocker@example.com', encoded, targetId, 'target@example.com', encoded]);
    const login = await req('/api/auth/login', { method: 'POST', body: { email: 'blocker@example.com', password: 'long-enough-password-12' } });
    const cookie = sessionCookie(login);
    assert.ok(cookie);

    assert.equal((await req(`/api/users/blocks/${targetId}`, { method: 'POST' })).status, 401);
    assert.equal((await req(`/api/users/blocks/${targetId}`, { method: 'POST', cookie, body: {} })).status, 200);
    assert.equal((await req(`/api/users/blocks/${targetId}`, { method: 'POST', cookie, body: {} })).status, 200);
    const [stored] = await db.execute('SELECT blocker_user_id, blocked_user_id FROM nudge_user_blocks WHERE blocker_user_id = ? AND blocked_user_id = ?', [ownerId, targetId]);
    assert.equal(stored.length, 1, 'repeated block requests must not duplicate state');
    assert.equal((await req(`/api/users/blocks/${ownerId}`, { method: 'POST', cookie, body: {} })).status, 400);
    assert.equal((await req('/api/users/blocks/not-a-user', { method: 'POST', cookie, body: {} })).status, 400);
    assert.equal((await req(`/api/users/blocks/${targetId}`, { method: 'DELETE', cookie })).status, 200);

    const targetLogin = await req('/api/auth/login', { method: 'POST', body: { email: 'target@example.com', password: 'long-enough-password-12' } });
    const targetCookie = sessionCookie(targetLogin);
    assert.equal(targetLogin.status, 200, JSON.stringify(targetLogin.body));
    assert.ok(targetCookie, 'target login must create a session');
    const goalId = randomUUID(), milestoneId = randomUUID(), checkInId = randomUUID(), shareId = randomUUID();
    const shareToken = randomToken();
    await db.execute('INSERT INTO nudge_goals (id, owner_id, title, category, timezone) VALUES (?, ?, ?, ?, ?)', [goalId, ownerId, 'Public share block test', 'coding', 'Africa/Lagos']);
    await db.execute('INSERT INTO nudge_goal_milestones (id, goal_id, title, position, created_by) VALUES (?, ?, ?, 1, ?)', [milestoneId, goalId, 'Reviewed milestone', ownerId]);
    await db.execute("INSERT INTO nudge_check_ins (id, goal_id, milestone_id, user_id, note, state, operation_key) VALUES (?, ?, ?, ?, 'Private notes must never be shared.', 'confirmed', ?)", [checkInId, goalId, milestoneId, ownerId, 'b'.repeat(64)]);
    await db.execute('INSERT INTO nudge_milestone_shares (id, milestone_id, goal_id, token_hash, created_by) VALUES (?, ?, ?, ?, ?)', [shareId, milestoneId, goalId, digest(shareToken), ownerId]);
    const anonymousShare = await req(`/api/public/milestones/${shareToken}`);
    assert.equal(anonymousShare.status, 200);
    assert.equal(anonymousShare.headers.get('cache-control'), 'no-store');
    assert.equal(anonymousShare.body.sharerId, undefined, 'anonymous visitors must not receive the sharer identity');
    assert.equal(anonymousShare.body.milestone.note, undefined, 'the public projection must exclude private check-in notes');
    const signedInShare = await req(`/api/public/milestones/${shareToken}`, { cookie: targetCookie });
    assert.equal(signedInShare.body.sharerId, ownerId, JSON.stringify(signedInShare.body));
    assert.equal((await req(`/api/users/blocks/${ownerId}`, { method: 'POST', cookie: targetCookie, body: {} })).status, 200);
    const blockedShare = await req(`/api/public/milestones/${shareToken}`, { cookie: targetCookie });
    assert.equal(blockedShare.status, 200);
    assert.equal(blockedShare.body.blocked, true);
    assert.equal((await req(`/api/users/blocks/${ownerId}`, { method: 'DELETE', cookie: targetCookie })).status, 200);
    assert.equal((await req(`/api/users/blocks/${targetId}`, { method: 'POST', cookie, body: {} })).status, 200);
    assert.equal((await req(`/api/public/milestones/${shareToken}`, { cookie: targetCookie })).status, 404, 'a mutual block must hide the share');

    assert.equal((await req(`/api/users/blocks/${targetId}`, { method: 'DELETE', cookie })).status, 200);
    assert.equal((await req(`/api/users/blocks/${targetId}`, { method: 'DELETE', cookie })).status, 200);
    const [removed] = await db.execute('SELECT blocker_user_id FROM nudge_user_blocks WHERE blocker_user_id = ? AND blocked_user_id = ?', [ownerId, targetId]);
    assert.equal(removed.length, 0, 'unblocking is idempotent');
  });

  describe('GitHub App integration', () => {
    it('requires a selected read-only installation and binds activity to a member goal repository', async () => {
      const publicConfig = await req('/api/integrations/github/config');
      assert.equal(publicConfig.status, 200);
      assert.deepEqual(Object.keys(publicConfig.body).sort(), ['available', 'mode', 'provider']);
      await req('/api/auth/register', { method: 'POST', body: { name: 'GitHub User', email: 'github-user@example.com', password: 'long-enough-password-12' } });
      const login = await req('/api/auth/login', { method: 'POST', body: { email: 'github-user@example.com', password: 'long-enough-password-12' } });
      const cookie = sessionCookie(login);
      assert.ok(cookie);

      const envKeys = ['GITHUB_APP_ID', 'GITHUB_APP_SLUG', 'GITHUB_APP_PRIVATE_KEY', 'OAUTH_COOKIE_SECRET'];
      const previousEnv = new Map(envKeys.map(key => [key, process.env[key]]));
      try {
        for (const key of envKeys) delete process.env[key];
        const unavailable = await req('/api/integrations/github/config', { cookie });
        assert.equal(unavailable.body.available, false);
        const unavailableConnect = await req('/api/integrations/github/connect', { method: 'POST', cookie });
        assert.equal(unavailableConnect.status, 503);

        const { privateKey, publicKey } = generateKeyPairSync('rsa', {
          modulusLength: 2048,
          privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
          publicKeyEncoding: { type: 'spki', format: 'pem' },
        });
        process.env.GITHUB_APP_ID = '123456';
        process.env.GITHUB_APP_SLUG = 'nudge-test-app';
        process.env.OAUTH_COOKIE_SECRET = 'test-oauth-cookie-secret-with-at-least-32-characters';
        process.env.GITHUB_APP_PRIVATE_KEY = 'not a private key';
        const malformedConfig = await req('/api/integrations/github/config', { cookie });
        assert.equal(malformedConfig.body.available, false);
        process.env.GITHUB_APP_PRIVATE_KEY = privateKey;
        const config = await req('/api/integrations/github/config', { cookie });
        assert.equal(config.body.available, true);
        const unsafeReturn = await req('/api/integrations/github/connect', {
          method: 'POST',
          cookie,
          body: { returnTo: 'https://example.com/redirect' },
        });
        assert.equal(unsafeReturn.status, 400);
        const defaultReturn = await req('/api/integrations/github/connect', { method: 'POST', cookie });
        assert.equal(defaultReturn.status, 200);
        assert.equal(new URL(defaultReturn.body.authorizationUrl).origin, 'https://github.com');
        const connect = await req('/api/integrations/github/connect', {
          method: 'POST',
          cookie,
          body: { returnTo: '/dashboard/?createGoal=1' },
        });
        assert.equal(connect.status, 200);
        const installUrl = new URL(connect.body.authorizationUrl);
        assert.equal(installUrl.origin, 'https://github.com');
        assert.equal(installUrl.pathname, '/apps/nudge-test-app/installations/new');
        const state = installUrl.searchParams.get('state');
        assert.ok(state);
        const githubCookieName = Object.keys(connect.cookies).find(name => name.includes('nudge_github'));
        assert.ok(githubCookieName);

        const repoFixtures = [
          { id: 101, full_name: 'github-user/private-project', private: true },
          { id: 202, full_name: 'github-user/public-project', private: false },
        ];
        const jsonResponse = (data, status = 200) => Promise.resolve(new Response(JSON.stringify(data), {
          status,
          headers: { 'content-type': 'application/json' },
        }));
        const originalFetch = globalThis.fetch;
        try {
          let installationOverride = null;
          let tokenExpiryOverride = null;
          let tokenContentsPermission = 'read';
          let tokenRepositoryIds = null;
          globalThis.fetch = (input, options = {}) => {
            const target = new URL(input);
            if (target.origin === base) return originalFetch(input, options);
            assert.equal(target.origin, 'https://api.github.com');
            const authorization = options.headers?.Authorization || '';
            const method = options.method || 'GET';
            if (authorization.startsWith('Bearer ') && authorization.slice('Bearer '.length).split('.').length === 3) {
              const appJwt = authorization.slice('Bearer '.length);
              const [header, payload, signature] = appJwt.split('.');
              const verifier = createVerify('RSA-SHA256');
              verifier.update(`${header}.${payload}`);
              verifier.end();
              assert.equal(verifier.verify(publicKey, Buffer.from(signature, 'base64url')), true);
              assert.equal(JSON.parse(Buffer.from(payload, 'base64url').toString()).iss, '123456');
            }
            if (method === 'GET' && target.pathname === '/app/installations/456') {
              return jsonResponse(installationOverride || {
                id: 456,
                account: { id: 789, login: 'github-user', type: 'User' },
                repository_selection: 'selected',
                permissions: { contents: 'read' },
                suspended_at: null,
              });
            }
            if (method === 'POST' && target.pathname === '/app/installations/456/access_tokens') {
              const body = JSON.parse(options.body);
              assert.deepEqual(body.permissions, { contents: 'read' });
              const repositoryIds = body.repository_ids || [];
              if (repositoryIds.length) assert.deepEqual(repositoryIds, [101]);
              const grantedIds = tokenRepositoryIds ?? repositoryIds;
              return jsonResponse({
                token: repositoryIds.length ? 'repo-limited-token' : 'installation-list-token',
                expires_at: tokenExpiryOverride || new Date(Date.now() + 60 * 60 * 1000).toISOString(),
                permissions: { contents: tokenContentsPermission },
                repositories: grantedIds.map(id => repoFixtures.find(repository => repository.id === id)),
              });
            }
            if (method === 'GET' && target.pathname === '/installation/repositories') {
              assert.equal(authorization, 'Bearer installation-list-token');
              return jsonResponse({ total_count: repoFixtures.length, repositories: repoFixtures });
            }
            if (method === 'GET' && target.pathname === '/repos/github-user/private-project/commits') {
              assert.equal(authorization, 'Bearer repo-limited-token');
              return jsonResponse([
                {
                  sha: 'a'.repeat(40),
                  commit: { committer: { date: '2026-11-28T10:00:00Z' }, message: 'A real activity signal' },
                  author: { login: 'github-user' },
                  html_url: 'https://github.com/github-user/private-project/commit/example',
                },
                {
                  sha: 'b'.repeat(40),
                  commit: { committer: { date: '2026-11-28T11:00:00Z' }, message: 'Another account' },
                  author: { login: 'someone-else' },
                  html_url: 'https://github.com/github-user/private-project/commit/other',
                },
              ]);
            }
            throw new Error(`Unexpected GitHub API request: ${method} ${target.pathname}`);
          };

          const callback = await req(`/api/integrations/github/callback?${new URLSearchParams({
            installation_id: '456',
            setup_action: 'install',
            state,
          })}`, {
            cookie: `${cookie}; ${githubCookieName}=${connect.cookies[githubCookieName]}`,
          });
          assert.match(callback.headers.get('location') || '', /\/dashboard\/\?createGoal=1&github=connected/);

          const connection = await req('/api/integrations/github', { cookie });
          assert.equal(connection.body.connection.status, 'connected');
          assert.equal(connection.body.connection.login, 'github-user');

          const available = await req('/api/integrations/github/repositories', { cookie });
          assert.equal(available.status, 200);
          assert.deepEqual(available.body.repositories.map(repository => [repository.id, repository.private, repository.selected]), [
            ['101', true, false],
            ['202', false, false],
          ]);

          const invalidSelection = await req('/api/integrations/github/repositories', {
            method: 'PUT',
            cookie,
            body: { repositoryIds: ['999'] },
          });
          assert.equal(invalidSelection.status, 400);
          const saved = await req('/api/integrations/github/repositories', {
            method: 'PUT',
            cookie,
            body: { repositoryIds: ['101'] },
          });
          assert.equal(saved.status, 200);
          const selected = await req('/api/integrations/github/repositories', { cookie });
          assert.equal(selected.body.repositories[0].selected, true);

          const today = localDateFor(new Date(), 'UTC');
          const goalResponse = await req('/api/goals', {
            method: 'POST',
            cookie,
            body: {
              title: 'Ship a private project feature',
              category: 'coding',
              description: 'One goal-bound repository.',
              verificationMethod: 'github_activity',
              githubRepositoryId: '101',
              schedule: { weekdays: [1], dueTime: '20:00', timezone: 'UTC', startDate: today, endDate: today },
            },
          });
          assert.equal(goalResponse.status, 201);
          const goalId = goalResponse.body.goal.id;
          assert.equal(goalResponse.body.goal.verification_method, 'github_activity');
          assert.equal(goalResponse.body.goal.github_repository_name, 'github-user/private-project');
          const [goalSource] = await db.execute(
            `SELECT verification_method, github_installation_id, github_repository_id, github_repository_name
             FROM nudge_goal_members WHERE goal_id=? AND user_id=?`,
            [goalId, (await db.execute("SELECT id FROM nudge_users WHERE email='github-user@example.com'"))[0][0].id],
          );
          assert.deepEqual(goalSource[0], {
            verification_method: 'github_activity',
            github_installation_id: '456',
            github_repository_id: '101',
            github_repository_name: 'github-user/private-project',
          });

          const unsupportedGoalSource = await req('/api/goals', {
            method: 'POST',
            cookie,
            body: {
              title: 'Track an unavailable project',
              category: 'coding',
              verificationMethod: 'github_activity',
              githubRepositoryId: '999',
              schedule: { weekdays: [1], dueTime: '20:00', timezone: 'UTC', startDate: today, endDate: today },
            },
          });
          assert.equal(unsupportedGoalSource.status, 400);
          const nonCodingGithub = await req('/api/goals', {
            method: 'POST',
            cookie,
            body: {
              title: 'Workout with GitHub',
              category: 'gym',
              verificationMethod: 'github_activity',
              githubRepositoryId: '101',
              schedule: { weekdays: [1], dueTime: '20:00', timezone: 'UTC', startDate: today, endDate: today },
            },
          });
          assert.equal(nonCodingGithub.status, 400);

          const unconfiguredGoal = await req('/api/goals', {
            method: 'POST',
            cookie,
            body: {
              title: 'Keep a friend-reviewed coding habit',
              category: 'coding',
              schedule: { weekdays: [1], dueTime: '20:00', timezone: 'UTC', startDate: today, endDate: today },
            },
          });
          assert.equal(unconfiguredGoal.status, 201);
          assert.equal(unconfiguredGoal.body.goal.verification_method, 'friend_review');
          const noSourceReconcile = await req(`/api/goals/${unconfiguredGoal.body.goal.id}/github/reconcile`, {
            method: 'POST',
            cookie,
            body: { since: '2026-11-01T00:00:00Z', until: '2026-11-29T00:00:00Z' },
          });
          assert.equal(noSourceReconcile.status, 409);

          const activity = {
            since: '2026-11-01T00:00:00Z',
            until: '2026-11-29T00:00:00Z',
          };
          const reconciled = await req(`/api/goals/${goalId}/github/reconcile`, { method: 'POST', cookie, body: { ...activity, repositoryId: '202' } });
          assert.equal(reconciled.status, 200);
          assert.equal(reconciled.body.repository, 'github-user/private-project');
          assert.equal(reconciled.body.qualifyingCommits, 1);
          assert.equal(reconciled.body.verifiedAchievement, false);
          const repeated = await req(`/api/goals/${goalId}/github/reconcile`, { method: 'POST', cookie, body: activity });
          assert.equal(repeated.body.qualifyingCommits, 1);
          const [storedTokens] = await db.execute(
            `SELECT encrypted_access_token FROM nudge_integration_connections
             WHERE provider='github' AND provider_login='github-user'`,
          );
          assert.equal(storedTokens[0].encrypted_access_token, null);

          await assert.rejects(
            () => createGithubInstallationToken('456', Array.from({ length: 501 }, (_, index) => String(index + 1))),
            error => error.status === 400,
          );
          tokenExpiryOverride = new Date(Date.now() - 60 * 1000).toISOString();
          await assert.rejects(() => createGithubInstallationToken('456', ['101']), error => error.status === 502);
          tokenExpiryOverride = null;
          tokenContentsPermission = 'write';
          await assert.rejects(() => createGithubInstallationToken('456', ['101']), error => error.status === 502);
          tokenContentsPermission = 'read';
          tokenRepositoryIds = [];
          await assert.rejects(() => createGithubInstallationToken('456', ['101']), error => error.status === 403);
          tokenRepositoryIds = null;

          installationOverride = {
            id: 456,
            account: { id: 789, login: 'github-user', type: 'User' },
            repository_selection: 'all',
            permissions: { contents: 'read' },
            suspended_at: null,
          };
          await assert.rejects(() => getGithubInstallation('456'), error => error.status === 403);
          installationOverride = {
            id: 456,
            account: { id: 789, login: 'github-user', type: 'User' },
            repository_selection: 'selected',
            permissions: { contents: 'write' },
            suspended_at: null,
          };
          await assert.rejects(() => getGithubInstallation('456'), error => error.status === 403);
          installationOverride = {
            id: 456,
            account: { id: 789, login: 'github-user', type: 'Organization' },
            repository_selection: 'selected',
            permissions: { contents: 'read' },
            suspended_at: null,
          };
          await assert.rejects(() => getGithubInstallation('456'), error => error.status === 403);

          const disconnected = await req('/api/integrations/github', { method: 'DELETE', cookie });
          assert.equal(disconnected.status, 200);
          const noLongerConnected = await req('/api/integrations/github', { cookie });
          assert.equal(noLongerConnected.body.connection.status, 'revoked');
          const [remainingSelections] = await db.execute(
            'SELECT COUNT(*) AS count FROM nudge_github_repository_selections WHERE repository_id=?',
            ['101'],
          );
          assert.equal(Number(remainingSelections[0].count), 0);
        } finally {
          globalThis.fetch = originalFetch;
        }
      } finally {
        for (const [key, value] of previousEnv) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });
  });
});

describe('registration', () => {
  it('rejects missing fields', async () => {
    const res = await req('/api/auth/register', { method: 'POST', body: {} });
    assert.equal(res.status, 400);
  });

  it('rejects short password', async () => {
    const res = await req('/api/auth/register', { method: 'POST', body: { name: 'Test', email: 'short@example.com', password: '123' } });
    assert.equal(res.status, 400);
  });

  it('creates account and returns session', async () => {
    const res = await req('/api/auth/register', { method: 'POST', body: { name: 'Alice', email: 'alice@example.com', password: 'long-enough-password-12' } });
    assert.equal(res.status, 201);
    assert.equal(res.body.next, '/onboarding/');
    assert.ok(sessionCookie(res), 'Should set a session cookie');
  });

  it('rejects duplicate email', async () => {
    const res = await req('/api/auth/register', { method: 'POST', body: { name: 'Alice Two', email: 'alice@example.com', password: 'long-enough-password-12' } });
    assert.equal(res.status, 409);
  });
});

describe('login', () => {
  it('only honors the allowlisted coding-goal return path after onboarding is complete', async () => {
    await db.execute("UPDATE nudge_users SET onboarding_complete=TRUE WHERE email='alice@example.com'");
    try {
      const goalSetup = await req('/api/auth/login', {
        method: 'POST',
        body: { email: 'alice@example.com', password: 'long-enough-password-12', next: '/dashboard/?createGoal=1' },
      });
      assert.equal(goalSetup.body.next, '/dashboard/?createGoal=1');
      const unsafe = await req('/api/auth/login', {
        method: 'POST',
        body: { email: 'alice@example.com', password: 'long-enough-password-12', next: 'https://example.com' },
      });
      assert.equal(unsafe.body.next, '/dashboard/');
    } finally {
      await db.execute("UPDATE nudge_users SET onboarding_complete=FALSE WHERE email='alice@example.com'");
    }
  });

  it('rejects wrong password', async () => {
    const res = await req('/api/auth/login', { method: 'POST', body: { email: 'alice@example.com', password: 'wrong-wrong-wrong-wrong' } });
    assert.equal(res.status, 401);
  });

  it('rejects non-existent user', async () => {
    const res = await req('/api/auth/login', { method: 'POST', body: { email: 'nobody@example.com', password: 'long-enough-password-12' } });
    assert.equal(res.status, 401);
  });

  it('succeeds with correct credentials and directs to onboarding', async () => {
    const res = await req('/api/auth/login', { method: 'POST', body: { email: 'alice@example.com', password: 'long-enough-password-12' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.next, '/onboarding/');
    assert.ok(sessionCookie(res));
  });
});

describe('session and profile', () => {
  let cookie;

  it('login to get a session', async () => {
    const res = await req('/api/auth/login', { method: 'POST', body: { email: 'alice@example.com', password: 'long-enough-password-12' } });
    cookie = sessionCookie(res);
    assert.ok(cookie);
  });

  it('GET /api/auth/me returns current user', async () => {
    const res = await req('/api/auth/me', { cookie });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.name, 'Alice');
    assert.equal(res.body.user.email, 'alice@example.com');
    assert.equal(res.body.user.onboardingComplete, false);
  });

  it('PATCH /api/profile requires authentication and saves basic profile settings', async () => {
    const body = { name: 'Alice Profile', bio: 'Showing up with small steps.', timezone: 'Africa/Lagos' };
    assert.equal((await req('/api/profile', { method: 'PATCH', body })).status, 401);
    const saved = await req('/api/profile', { method: 'PATCH', cookie, body });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body, { ok: true });
    const current = await req('/api/auth/me', { cookie });
    assert.equal(current.body.user.name, body.name);
    assert.equal(current.body.user.bio, body.bio);
    assert.equal(current.body.user.timezone, body.timezone);
  });

  it('PATCH /api/profile rejects invalid name, bio, and timezone', async () => {
    assert.equal((await req('/api/profile', { method: 'PATCH', cookie, body: { name: ' ', bio: '', timezone: 'Africa/Lagos' } })).status, 400);
    assert.equal((await req('/api/profile', { method: 'PATCH', cookie, body: { name: 'Alice', bio: 'x'.repeat(281), timezone: 'Africa/Lagos' } })).status, 400);
    assert.equal((await req('/api/profile', { method: 'PATCH', cookie, body: { name: 'Alice', bio: '', timezone: 'Not/A/Zone' } })).status, 400);
  });

  it('rejects unauthenticated /api/auth/me', async () => {
    const res = await req('/api/auth/me');
    assert.equal(res.status, 401);
  });

  it('PUT /api/profile saves onboarding data', async () => {
    const res = await req('/api/profile', { method: 'PUT', cookie, body: { name: 'Alice Updated', interests: ['coding', 'gym'], goalTitle: 'Ship my side project', bio: 'Builder from Lagos.', timezone: 'Africa/Lagos' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.next, '/dashboard/');
  });

  it('profile is now onboarding-complete', async () => {
    const res = await req('/api/auth/me', { cookie });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.name, 'Alice Updated');
    assert.equal(res.body.user.onboardingComplete, true);
    assert.deepEqual(res.body.user.interests, ['coding', 'gym']);
    assert.equal(res.body.user.goalTitle, 'Ship my side project');
  });

  it('login after onboarding directs to /dashboard/', async () => {
    const res = await req('/api/auth/login', { method: 'POST', body: { email: 'alice@example.com', password: 'long-enough-password-12' } });
    assert.equal(res.body.next, '/dashboard/');
  });

  it('PUT /api/profile rejects invalid interests', async () => {
    const res = await req('/api/profile', { method: 'PUT', cookie, body: { name: 'Alice', interests: ['flying'], goalTitle: 'Test goal text', bio: '', timezone: 'Africa/Lagos' } });
    assert.equal(res.status, 400);
  });

  it('PUT /api/profile rejects empty goal', async () => {
    const res = await req('/api/profile', { method: 'PUT', cookie, body: { name: 'Alice', interests: ['coding'], goalTitle: 'ab', bio: '', timezone: 'Africa/Lagos' } });
    assert.equal(res.status, 400);
  });

  it('PUT /api/profile rejects invalid timezone', async () => {
    const res = await req('/api/profile', { method: 'PUT', cookie, body: { name: 'Alice', interests: ['coding'], goalTitle: 'Valid goal title', bio: '', timezone: 'Not/A/Zone' } });
    assert.equal(res.status, 400);
  });
});

describe('avatar upload and removal', () => {
  let cookie;

  it('requires authentication for avatar routes', async () => {
    const getRes = await req('/api/profile/avatar');
    assert.equal(getRes.status, 401);
    const putRes = await req('/api/profile/avatar', { method: 'PUT', rawBody: Buffer.from('not-an-image'), contentType: 'image/png' });
    assert.equal(putRes.status, 401);
  });

  it('rejects malformed image data and stores re-encoded webp', async () => {
    const login = await req('/api/auth/login', { method: 'POST', body: { email: 'alice@example.com', password: 'long-enough-password-12' } });
    cookie = sessionCookie(login);

    const missing = await req('/api/profile/avatar', { cookie });
    assert.equal(missing.status, 404);

    const bad = await req('/api/profile/avatar', { method: 'PUT', cookie, rawBody: Buffer.from('not-an-image'), contentType: 'image/png' });
    assert.equal(bad.status, 400);

    const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: 194, g: 245, b: 120 } } }).png().toBuffer();
    const putRes = await req('/api/profile/avatar', { method: 'PUT', cookie, rawBody: png, contentType: 'image/png' });
    assert.equal(putRes.status, 200);

    const meRes = await req('/api/auth/me', { cookie });
    assert.equal(meRes.body.user.hasAvatar, true);

    const getRes = await req('/api/profile/avatar', { cookie });
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get('content-type'), 'image/webp');
    assert.ok(Buffer.isBuffer(getRes.body) && getRes.body.length > 0);

    const delRes = await req('/api/profile/avatar', { method: 'DELETE', cookie });
    assert.equal(delRes.status, 200);

    const afterDelete = await req('/api/profile/avatar', { cookie });
    assert.equal(afterDelete.status, 404);
  });
});

describe('accountability goal journey', () => {
  let aliceCookie;
  let bobCookie;
  let carolCookie;
  let outsiderCookie;
  let participantCookie;
  let goalId;
  let checkInId;
  let evidenceId;
  let acceptanceToken;

  it('creates separate identities', async () => {
    const aliceLogin = await req('/api/auth/login', { method: 'POST', body: { email: 'alice@example.com', password: 'long-enough-password-12' } });
    aliceCookie = sessionCookie(aliceLogin);
    const bob = await req('/api/auth/register', { method: 'POST', body: { name: 'Bob', email: 'bob@example.com', password: 'long-enough-password-12' } });
    bobCookie = sessionCookie(bob);
    const carol = await req('/api/auth/register', { method: 'POST', body: { name: 'Carol', email: 'carol@example.com', password: 'long-enough-password-12' } });
    carolCookie = sessionCookie(carol);
    const outsider = await req('/api/auth/register', { method: 'POST', body: { name: 'Outsider', email: 'outsider@example.com', password: 'long-enough-password-12' } });
    outsiderCookie = sessionCookie(outsider);
    const participantHash = await hashPassword('long-enough-password-12');
    await db.execute('INSERT INTO nudge_users (id, email, name, password_hash) VALUES (?, ?, ?, ?)', [randomUUID(), 'participant@example.com', 'Participant', participantHash]);
    const participant = await req('/api/auth/login', { method: 'POST', body: { email: 'participant@example.com', password: 'long-enough-password-12' } });
    participantCookie = sessionCookie(participant);
    assert.ok(aliceCookie);
    assert.ok(bobCookie);
    assert.ok(carolCookie);
    assert.ok(outsiderCookie);
    assert.ok(participantCookie);
  });

  it('creates an owner goal and rejects invalid rules', async () => {
    const scheduleStart = localDateFor(new Date(), 'Africa/Lagos');
    const scheduleEnd = addLocalCalendarDays(scheduleStart, 30);
    const pastScheduleStart = addLocalCalendarDays(scheduleStart, -1);
    const invalid = await req('/api/goals', { method: 'POST', cookie: aliceCookie, body: { title: 'ok', category: 'flying', timezone: 'Africa/Lagos' } });
    assert.equal(invalid.status, 400);
    const invalidSchedule = await req('/api/goals', { method: 'POST', cookie: aliceCookie, body: {
      title: 'Ship my first side project',
      category: 'coding',
      schedule: { weekdays: [], dueTime: '20:00', timezone: 'Africa/Lagos' },
    } });
    assert.equal(invalidSchedule.status, 400);
    const pastStart = await req('/api/goals', { method: 'POST', cookie: aliceCookie, body: {
      title: 'Start in the past',
      category: 'coding',
      schedule: { weekdays: [1], dueTime: '20:00', timezone: 'Africa/Lagos', startDate: pastScheduleStart, endDate: scheduleStart },
    } });
    assert.equal(pastStart.status, 400);
    const created = await req('/api/goals', { method: 'POST', cookie: aliceCookie, body: {
      title: 'Ship my first side project',
      category: 'coding',
      description: 'Build one small feature each day.',
      milestones: ['Build the smallest useful feature', 'Ask a friend to review it', 'Share the completed result'],
      schedule: { weekdays: [0, 1, 2, 3, 4, 5, 6], dueTime: '20:00', timezone: 'Africa/Lagos', startDate: scheduleStart, endDate: scheduleEnd },
    } });
    assert.equal(created.status, 201);
    goalId = created.body.goal.id;
    assert.equal(created.body.goal.confirmed, 0);
    assert.deepEqual(created.body.goal.schedule.weekdays, [0, 1, 2, 3, 4, 5, 6]);
    assert.equal(created.body.goal.schedule.dueTime, '20:00');
    assert.equal(created.body.goal.schedule.timezone, 'Africa/Lagos');
    assert.equal(created.body.goal.schedule.startDate, scheduleStart);
    assert.equal(created.body.goal.schedule.endDate, scheduleEnd);
    assert.ok(created.body.goal.todaySchedule.occurrenceId);
    assert.equal(created.body.goal.leaderboardOptIn, false, 'leaderboard participation starts disabled');
    assert.deepEqual(created.body.goal.milestones.map(item => item.title), ['Build the smallest useful feature', 'Ask a friend to review it', 'Share the completed result']);

    const listed = await req('/api/goals', { cookie: aliceCookie });
    assert.deepEqual(listed.body.goals[0].schedule.weekdays, [0, 1, 2, 3, 4, 5, 6]);
    const [before] = await db.execute(
      `SELECT COUNT(*) AS occurrence_count FROM nudge_goal_occurrences
       WHERE schedule_id = (SELECT id FROM nudge_goal_schedules WHERE goal_id = ?)`,
      [goalId],
    );
    const detail = await req(`/api/goals/${goalId}`, { cookie: aliceCookie });
    assert.equal(detail.body.goal.todaySchedule.occurrenceId, created.body.goal.todaySchedule.occurrenceId);
    assert.equal(Number(before[0].occurrence_count), 14);
    const [after] = await db.execute(
      `SELECT COUNT(*) AS occurrence_count FROM nudge_goal_occurrences
       WHERE schedule_id = (SELECT id FROM nudge_goal_schedules WHERE goal_id = ?)`,
      [goalId],
    );
    assert.equal(Number(after[0].occurrence_count), Number(before[0].occurrence_count));
  });

  it('requires a signed-in account to generate a goal plan and handles unconfigured AI gracefully', async () => {
    const previousKey = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const body = { goal: 'Learn TypeScript', category: 'coding', firstAction: 'Read one short lesson' };
      const signedOut = await req('/api/plans/generate', { method: 'POST', body });
      assert.equal(signedOut.status, 401);
      const unavailable = await req('/api/plans/generate', { method: 'POST', cookie: aliceCookie, body });
      assert.equal(unavailable.status, 503);
      assert.match(unavailable.body.error, /You can still create your goal/);
    } finally {
      if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = previousKey;
    }
  });

  it('limits each account to five provider attempts in 24 hours', async () => {
    const previousKey = process.env.OPENAI_API_KEY;
    const originalFetch = globalThis.fetch;
    process.env.OPENAI_API_KEY = 'test-provider-key';
    globalThis.fetch = async (input, init) => {
      if (String(input).startsWith('https://api.openai.com/')) {
        return { ok: true, json: async () => ({ output: [{ content: [{ type: 'output_text', text: JSON.stringify({ milestones: ['Start with one step', 'Practice and record it', 'Review and share progress'] }) }] }] }) };
      }
      return originalFetch(input, init);
    };
    try {
      const body = { goal: 'Learn TypeScript', category: 'coding', firstAction: 'Read one lesson' };
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const response = await req('/api/plans/generate', { method: 'POST', cookie: aliceCookie, body });
        assert.equal(response.status, 200);
      }
      const limited = await req('/api/plans/generate', { method: 'POST', cookie: aliceCookie, body });
      assert.equal(limited.status, 429);
      assert.match(limited.body.error, /today’s AI plan limit/);
    } finally {
      globalThis.fetch = originalFetch;
      if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = previousKey;
      const me = await req('/api/auth/me', { cookie: aliceCookie });
      await db.execute('DELETE FROM nudge_ai_plan_generations WHERE user_id = ?', [me.body.user.id]);
    }
  });

  it('adds a schedule to a legacy goal and creates a versioned active update', async () => {
    const scheduleStart = localDateFor(new Date(), 'Africa/Lagos');
    const scheduleEnd = addLocalCalendarDays(scheduleStart, 30);
    await db.execute('DELETE FROM nudge_goal_schedules WHERE goal_id = ?', [goalId]);
    const saved = await req(`/api/goals/${goalId}/schedule`, { method: 'PUT', cookie: aliceCookie, body: {
      schedule: { weekdays: [0, 1, 2, 3, 4, 5, 6], dueTime: '18:00', timezone: 'Africa/Lagos', startDate: scheduleStart, endDate: scheduleEnd },
    } });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.goal.schedule.dueTime, '18:00');
    assert.equal(saved.body.goal.schedule.endDate, scheduleEnd);
    assert.ok(saved.body.goal.todaySchedule.occurrenceId);

    const replacementStart = addLocalCalendarDays(scheduleStart, 1);
    const replacement = await req(`/api/goals/${goalId}/schedule`, { method: 'PUT', cookie: aliceCookie, body: {
      schedule: { weekdays: [1, 3, 5], dueTime: '19:00', timezone: 'Africa/Lagos', startDate: replacementStart, endDate: scheduleEnd },
    } });
    assert.equal(replacement.status, 200);
    assert.equal(replacement.body.goal.schedule.dueTime, '18:00');
    assert.deepEqual(replacement.body.goal.schedule.weekdays, [0, 1, 2, 3, 4, 5, 6]);
    assert.equal(replacement.body.goal.schedule.startDate, scheduleStart);
    assert.equal(replacement.body.goal.scheduleVersions[0].dueTime, '19:00');
    assert.deepEqual(replacement.body.goal.scheduleVersions[0].weekdays, [1, 3, 5]);
    assert.equal(replacement.body.goal.scheduleVersions[0].startDate, replacementStart);
  });

  it('denies private goal access to an unrelated user', async () => {
    const res = await req(`/api/goals/${goalId}`, { cookie: outsiderCookie });
    assert.equal(res.status, 404);
    const schedule = await req(`/api/goals/${goalId}/schedule`, { method: 'PUT', cookie: outsiderCookie, body: {
      schedule: { weekdays: [1], dueTime: '20:00', timezone: 'Africa/Lagos' },
    } });
    assert.equal(schedule.status, 404);
  });

  it('invites Bob and lets him accept as reviewer', async () => {
    const invite = await req(`/api/goals/${goalId}/invitations`, { method: 'POST', cookie: aliceCookie, body: { email: 'bob@example.com' } });
    assert.equal(invite.status, 201);
    acceptanceToken = invite.body.invitation.acceptanceLink.split('token=').pop();
    assert.ok(acceptanceToken);
    const accept = await req(`/api/invitations/${acceptanceToken}/accept`, { method: 'POST', cookie: bobCookie });
    assert.equal(accept.status, 200);
    assert.equal(accept.body.role, 'reviewer');
    assert.equal(invite.body.invitation.role, 'reviewer');
  });

  it('invites and accepts a participant without granting reviewer access, with private opt-in scoped per member', async () => {
    const invalidRole = await req(`/api/goals/${goalId}/invitations`, { method: 'POST', cookie: aliceCookie, body: { email: 'participant@example.com', role: 'owner' } });
    assert.equal(invalidRole.status, 400);
    const nonOwnerInvite = await req(`/api/goals/${goalId}/invitations`, { method: 'POST', cookie: bobCookie, body: { email: 'participant@example.com', role: 'participant' } });
    assert.equal(nonOwnerInvite.status, 404);

    const invitation = await req(`/api/goals/${goalId}/invitations`, { method: 'POST', cookie: aliceCookie, body: { email: 'participant@example.com', role: 'participant' } });
    assert.equal(invitation.status, 201);
    assert.equal(invitation.body.invitation.role, 'participant');
    assert.equal((await req(`/api/goals/${goalId}/invitations`, { method: 'POST', cookie: aliceCookie, body: { email: 'participant@example.com', role: 'reviewer' } })).status, 409);
    const token = invitation.body.invitation.acceptanceLink.split('token=').pop();
    assert.equal((await req(`/api/invitations/${token}/accept`, { method: 'POST', cookie: outsiderCookie })).status, 403);
    const accepted = await req(`/api/invitations/${token}/accept`, { method: 'POST', cookie: participantCookie });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.role, 'participant');
    assert.equal((await req(`/api/invitations/${token}/accept`, { method: 'POST', cookie: participantCookie })).status, 404);

    const [member] = await db.execute('SELECT role, leaderboard_opt_in FROM nudge_goal_members WHERE goal_id = ? AND user_id = (SELECT id FROM nudge_users WHERE email = ?)', [goalId, 'participant@example.com']);
    assert.equal(member[0].role, 'participant');
    assert.equal(Boolean(member[0].leaderboard_opt_in), false);
    const participantGoals = await req('/api/goals', { cookie: participantCookie });
    assert.equal(Number(participantGoals.body.goals.find(goal => goal.id === goalId).member_count), 3);
    const detail = await req(`/api/goals/${goalId}`, { cookie: participantCookie });
    assert.equal(detail.status, 200);
    assert.equal(detail.body.goal.leaderboardOptIn, false);
    assert.equal(detail.body.goal.checkIns.length, 0, 'participant view must not expose another member’s private check-ins');
    assert.deepEqual(detail.body.goal.members.map(({ role, confirmed }) => [role, Number(confirmed)]), [['owner', 0], ['reviewer', 0], ['participant', 0]]);
    assert.equal(JSON.stringify(detail.body.goal.members).includes('evidence'), false, 'squad progress only includes confirmed counts, never evidence');

    assert.equal((await req(`/api/goals/${goalId}/leaderboard-opt-in`, { method: 'PUT', cookie: participantCookie, body: { optIn: 'true' } })).status, 400);
    const optedIn = await req(`/api/goals/${goalId}/leaderboard-opt-in`, { method: 'PUT', cookie: participantCookie, body: { optIn: true } });
    assert.equal(optedIn.status, 200);
    assert.equal(optedIn.body.leaderboardOptIn, true);
    assert.equal((await req(`/api/goals/${goalId}`, { cookie: participantCookie })).body.goal.leaderboardOptIn, true);
    assert.equal((await req(`/api/goals/${goalId}/leaderboard-opt-in`, { method: 'PUT', cookie: participantCookie, body: { optIn: false } })).body.leaderboardOptIn, false);
    assert.equal((await req(`/api/goals/${goalId}/leaderboard-opt-in`, { method: 'PUT', cookie: bobCookie, body: { optIn: true } })).status, 404, 'reviewers cannot join the leaderboard');
    assert.equal((await req(`/api/goals/${goalId}/leaderboard-opt-in`, { method: 'PUT', cookie: outsiderCookie, body: { optIn: true } })).status, 404, 'outsiders cannot change membership preferences');
    assert.equal((await req('/api/review-inbox', { cookie: participantCookie })).body.checkIns.length, 0, 'participants are not reviewers');

    const ownerOptIn = await req(`/api/goals/${goalId}/leaderboard-opt-in`, { method: 'PUT', cookie: aliceCookie, body: { optIn: true } });
    assert.equal(ownerOptIn.status, 200);
    const ownerDetail = await req(`/api/goals/${goalId}`, { cookie: aliceCookie });
    assert.equal(ownerDetail.body.goal.leaderboardOptIn, true);
    assert.equal(ownerDetail.body.goal.invitations.find(item => item.id === invitation.body.invitation.id).role, 'participant');
    assert.equal(ownerDetail.body.goal.confirmed, 0, 'opt-in does not alter confirmed progress');

    const unavailable = await req(`/api/goals/${goalId}/leaderboard`, { cookie: aliceCookie });
    assert.equal(unavailable.status, 200);
    assert.equal(unavailable.body.leaderboard.available, false);
    assert.deepEqual(unavailable.body.leaderboard.entries, [], 'one opt-in must not expose a partial ranking');
    assert.equal((await req(`/api/goals/${goalId}/leaderboard`, { cookie: bobCookie })).status, 404, 'reviewers cannot read the leaderboard');
    assert.equal((await req(`/api/goals/${goalId}/leaderboard`, { cookie: outsiderCookie })).status, 404, 'non-members cannot read the leaderboard');
    assert.equal((await req(`/api/goals/${goalId}/leaderboard`)).status, 401);

    const participantConsent = await req(`/api/goals/${goalId}/leaderboard-opt-in`, { method: 'PUT', cookie: participantCookie, body: { optIn: true } });
    assert.equal(participantConsent.status, 200);
    const localToday = localDateFor(new Date(), 'Africa/Lagos');
    const [aliceUsers] = await db.execute('SELECT id, name FROM nudge_users WHERE email = ?', ['alice@example.com']);
    const [ownerSchedules] = await db.execute(
      `SELECT id FROM nudge_goal_schedules WHERE goal_id = ? AND user_id = ?
       AND effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?)
       ORDER BY effective_from DESC, version DESC LIMIT 1`,
      [goalId, aliceUsers[0].id, localToday, localToday],
    );
    assert.ok(ownerSchedules[0]?.id);
    const [participantUsers] = await db.execute('SELECT id FROM nudge_users WHERE email = ?', ['participant@example.com']);
    const participantScheduleId = randomUUID();
    await db.execute(
      `INSERT INTO nudge_goal_schedules (id, goal_id, user_id, weekday_mask, due_time, timezone, effective_from)
       VALUES (?, ?, ?, 127, '20:00:00', 'Africa/Lagos', ?)`,
      [participantScheduleId, goalId, participantUsers[0].id, addLocalCalendarDays(localToday, -30)],
    );
    const offsets = [7, 10, 14, 17, 21, 24, 25];
    const states = {
      owner: { 7: 'confirmed', 10: 'correction_requested', 17: 'submitted', 21: 'confirmed', 24: 'open_dispute' },
      participant: { 7: 'confirmed', 10: 'confirmed', 14: 'correction_requested', 21: 'submitted' },
    };
    const testOccurrenceIds = [];
    try {
    for (const [userId, scheduleId, key] of [
      [aliceUsers[0].id, ownerSchedules[0].id, 'owner'],
      [participantUsers[0].id, participantScheduleId, 'participant'],
    ]) {
      for (const [index, offset] of offsets.entries()) {
        const occurrenceId = randomUUID();
        testOccurrenceIds.push(occurrenceId);
        const occurrenceDate = addLocalCalendarDays(localToday, -offset);
        const exemption = key === 'owner' && offset === 14 ? 'freeze' : 'none';
        await db.execute(
          `INSERT INTO nudge_goal_occurrences (id, schedule_id, goal_id, user_id, local_date, due_at_utc, timezone, exemption_state)
           VALUES (?, ?, ?, ?, ?, ?, 'Africa/Lagos', ?)`,
          [occurrenceId, scheduleId, goalId, userId, occurrenceDate, `${occurrenceDate} 20:00:00`, exemption],
        );
        const state = states[key][offset];
        if (!state) continue;
        const checkInState = state === 'open_dispute' ? 'confirmed' : state;
        const disputeStatus = state === 'open_dispute' ? 'open' : 'none';
        await db.execute(
          `INSERT INTO nudge_check_ins (id, goal_id, occurrence_id, user_id, note, state, dispute_status, operation_key)
           VALUES (?, ?, ?, ?, 'Private evidence must not appear in leaderboard results.', ?, ?, ?)`,
          [randomUUID(), goalId, occurrenceId, userId, checkInState, disputeStatus, `${key}${String(index).padStart(2, '0')}`.padEnd(64, 'x')],
        );
      }
    }
    const standings = await req(`/api/goals/${goalId}/leaderboard`, { cookie: aliceCookie });
    assert.equal(standings.status, 200);
    assert.equal(standings.body.leaderboard.available, true);
    assert.deepEqual(standings.body.leaderboard.entries.map(entry => [entry.name, entry.scorePercent, entry.rank]), [
      [aliceUsers[0].name, 50, 1], ['Participant', 33.33, 2],
    ]);
    assert.equal(JSON.stringify(standings.body).includes('Private evidence'), false);
    assert.equal(Object.hasOwn(standings.body.leaderboard.entries[0], 'email'), false);
    } finally {
      if (testOccurrenceIds.length) {
        const placeholders = testOccurrenceIds.map(() => '?').join(', ');
        await db.execute(`DELETE FROM nudge_check_ins WHERE occurrence_id IN (${placeholders})`, testOccurrenceIds);
        await db.execute(`DELETE FROM nudge_goal_occurrences WHERE id IN (${placeholders})`, testOccurrenceIds);
      }
      await db.execute('DELETE FROM nudge_goal_schedules WHERE id = ?', [participantScheduleId]);
    }
  });

  it('rejects unsupported, malformed, oversized, and excessive image uploads', async () => {
    const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: { r: 194, g: 245, b: 120 } } }).png().toBuffer();
    const unsupported = await req(`/api/goals/${goalId}/check-ins`, {
      method: 'POST',
      cookie: aliceCookie,
      formData: evidenceForm('A valid note for evidence.', 'b'.repeat(43), [{ data: Buffer.from('<svg/>'), type: 'image/svg+xml', name: 'proof.svg' }]),
    });
    assert.equal(unsupported.status, 400);

    const malformed = await req(`/api/goals/${goalId}/check-ins`, {
      method: 'POST',
      cookie: aliceCookie,
      formData: evidenceForm('A valid note for evidence.', 'c'.repeat(43), [{ data: Buffer.from('not an image'), type: 'image/png', name: 'broken.png' }]),
    });
    assert.equal(malformed.status, 400);

    const oversizedPixels = await sharp({ create: { width: 4100, height: 4100, channels: 3, background: { r: 194, g: 245, b: 120 } } }).png().toBuffer();
    const decompressionLimit = await req(`/api/goals/${goalId}/check-ins`, {
      method: 'POST',
      cookie: aliceCookie,
      formData: evidenceForm('A valid note for evidence.', 'h'.repeat(43), [{ data: oversizedPixels, type: 'image/png', name: 'large-dimensions.png' }]),
    });
    assert.equal(decompressionLimit.status, 400);

    const tooMany = await req(`/api/goals/${goalId}/check-ins`, {
      method: 'POST',
      cookie: aliceCookie,
      formData: evidenceForm('A valid note for evidence.', 'd'.repeat(43), Array.from({ length: 4 }, (_, index) => ({ data: png, type: 'image/png', name: `proof-${index}.png` }))),
    });
    assert.equal(tooMany.status, 400);

    const tooLarge = await req(`/api/goals/${goalId}/check-ins`, {
      method: 'POST',
      cookie: aliceCookie,
      formData: evidenceForm('A valid note for evidence.', 'e'.repeat(43), [{ data: Buffer.alloc(10 * 1024 * 1024 + 1), type: 'image/png', name: 'large.png' }]),
    });
    assert.equal(tooLarge.status, 400);
  });

  it('Alice submits private image evidence once and a replay is acknowledged without duplication', async () => {
    const png = await sharp({ create: { width: 80, height: 60, channels: 3, background: { r: 194, g: 245, b: 120 } } }).png().toBuffer();
    const operationKey = 'a'.repeat(43);
    const submission = evidenceForm('Implemented a saved draft and added an automated test.', operationKey, [{ data: png, type: 'image/png', name: 'proof.png' }]);
    const submitted = await req(`/api/goals/${goalId}/check-ins`, { method: 'POST', cookie: aliceCookie, formData: submission });
    assert.equal(submitted.status, 201);
    checkInId = submitted.body.checkIn.id;
    assert.ok(submitted.body.checkIn.occurrence_id);
    const replay = await req(`/api/goals/${goalId}/check-ins`, { method: 'POST', cookie: aliceCookie, formData: submission });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.duplicate, true);
    const [submissionCounts] = await db.execute(
      'SELECT COUNT(*) AS submissions, (SELECT COUNT(*) FROM nudge_check_in_evidence WHERE check_in_id = ?) AS images FROM nudge_check_in_submissions WHERE check_in_id = ?',
      [checkInId, checkInId],
    );
    assert.equal(Number(submissionCounts[0].submissions), 1);
    assert.equal(Number(submissionCounts[0].images), 1);

    const prematureCorrection = await req(`/api/check-ins/${checkInId}/resubmissions`, {
      method: 'POST',
      cookie: aliceCookie,
      formData: evidenceForm('This resubmission is not allowed yet.', 'i'.repeat(43)),
    });
    assert.equal(prematureCorrection.status, 409);
  });

  it('only the submitter and assigned reviewer can read private evidence', async () => {
    const [outsiderRows] = await db.execute('SELECT id FROM nudge_users WHERE email = ?', ['outsider@example.com']);
    await db.execute('INSERT INTO nudge_goal_members (goal_id, user_id, role) VALUES (?, ?, ?)', [goalId, outsiderRows[0].id, 'participant']);
    const outsiderInbox = await req('/api/review-inbox', { cookie: outsiderCookie });
    assert.equal(outsiderInbox.status, 200);
    assert.deepEqual(outsiderInbox.body.checkIns, []);

    const wrongReviewer = await req(`/api/check-ins/${checkInId}/review`, { method: 'POST', cookie: outsiderCookie, body: { decision: 'confirmed' } });
    assert.equal(wrongReviewer.status, 403);

    const bobInbox = await req('/api/review-inbox', { cookie: bobCookie });
    assert.equal(bobInbox.status, 200);
    assert.equal(bobInbox.body.checkIns[0].id, checkInId);
    assert.equal(bobInbox.body.checkIns[0].submissions[0].evidenceIds.length, 1);
    evidenceId = bobInbox.body.checkIns[0].submissions[0].evidenceIds[0];

    const aliceImage = await req(`/api/check-ins/${checkInId}/evidence/${evidenceId}`, { cookie: aliceCookie });
    const bobImage = await req(`/api/check-ins/${checkInId}/evidence/${evidenceId}`, { cookie: bobCookie });
    assert.equal(aliceImage.status, 200);
    assert.equal(bobImage.status, 200);
    assert.equal(aliceImage.headers.get('content-type'), 'image/webp');
    assert.equal((await sharp(aliceImage.body).metadata()).format, 'webp');

    const peerGoal = await req(`/api/goals/${goalId}`, { cookie: outsiderCookie });
    assert.equal(peerGoal.status, 200);
    assert.deepEqual(peerGoal.body.goal.checkIns, []);
    const peerImage = await req(`/api/check-ins/${checkInId}/evidence/${evidenceId}`, { cookie: outsiderCookie });
    assert.equal(peerImage.status, 404);
    const anonymousImage = await req(`/api/check-ins/${checkInId}/evidence/${evidenceId}`);
    assert.equal(anonymousImage.status, 401);
  });

  it('transfers open check-ins before removing a reviewer and revokes their evidence access', async () => {
    const carolInvite = await req(`/api/goals/${goalId}/invitations`, { method: 'POST', cookie: aliceCookie, body: { email: 'carol@example.com' } });
    assert.equal(carolInvite.status, 201);
    const carolToken = carolInvite.body.invitation.acceptanceLink.split('token=').pop();
    const carolAccept = await req(`/api/invitations/${carolToken}/accept`, { method: 'POST', cookie: carolCookie });
    assert.equal(carolAccept.status, 200);
    const [bobRows] = await db.execute('SELECT id FROM nudge_users WHERE email = ?', ['bob@example.com']);
    const [carolRows] = await db.execute('SELECT id FROM nudge_users WHERE email = ?', ['carol@example.com']);
    const [outsiderRows] = await db.execute('SELECT id FROM nudge_users WHERE email = ?', ['outsider@example.com']);
    const bobId = bobRows[0].id;
    const carolId = carolRows[0].id;
    const outsiderId = outsiderRows[0].id;

    const unauthorized = await req(`/api/goals/${goalId}/reviewers/${bobId}`, {
      method: 'DELETE', cookie: outsiderCookie, body: { replacementReviewerId: carolId },
    });
    assert.equal(unauthorized.status, 404);
    const unacceptedReplacement = await req(`/api/goals/${goalId}/reviewers/${bobId}`, {
      method: 'DELETE', cookie: aliceCookie, body: { replacementReviewerId: outsiderId },
    });
    assert.equal(unacceptedReplacement.status, 400);

    const noReplacement = await req(`/api/goals/${goalId}/reviewers/${bobId}`, { method: 'DELETE', cookie: aliceCookie });
    assert.equal(noReplacement.status, 409);

    const correction = await req(`/api/check-ins/${checkInId}/review`, {
      method: 'POST', cookie: bobCookie,
      body: { decision: 'correction_requested', reason: 'Please include the missing test output.' },
    });
    assert.equal(correction.status, 200);
    const resubmission = await req(`/api/check-ins/${checkInId}/resubmissions`, {
      method: 'POST', cookie: aliceCookie,
      formData: evidenceForm('The requested output is now included.', 'j'.repeat(43)),
    });
    assert.equal(resubmission.status, 201);
    assert.equal(resubmission.body.submissionVersion, 2);

    const removed = await req(`/api/goals/${goalId}/reviewers/${bobId}`, {
      method: 'DELETE', cookie: aliceCookie, body: { replacementReviewerId: carolId },
    });
    assert.equal(removed.status, 200);
    assert.equal(removed.body.reassignedCheckIns, 1);

    const formerReviewerGoal = await req(`/api/goals/${goalId}`, { cookie: bobCookie });
    assert.equal(formerReviewerGoal.status, 404);
    const formerReviewerImage = await req(`/api/check-ins/${checkInId}/evidence/${evidenceId}`, { cookie: bobCookie });
    assert.equal(formerReviewerImage.status, 404);
    const formerReviewerDecision = await req(`/api/check-ins/${checkInId}/review`, {
      method: 'POST', cookie: bobCookie, body: { decision: 'confirmed' },
    });
    assert.equal(formerReviewerDecision.status, 403);
    const formerInbox = await req('/api/review-inbox', { cookie: bobCookie });
    assert.deepEqual(formerInbox.body.checkIns, []);

    const replacementInbox = await req('/api/review-inbox', { cookie: carolCookie });
    assert.equal(replacementInbox.body.checkIns[0].id, checkInId);
    assert.equal(replacementInbox.body.checkIns[0].submissions[0].reviews[0].reason, 'Please include the missing test output.');
    const replacementImage = await req(`/api/check-ins/${checkInId}/evidence/${evidenceId}`, { cookie: carolCookie });
    assert.equal(replacementImage.status, 200);
    const ownerGoal = await req(`/api/goals/${goalId}`, { cookie: aliceCookie });
    assert.equal(ownerGoal.body.goal.checkIns[0].reviewer_id, carolId);
    assert.equal(ownerGoal.body.goal.checkIns[0].submissions[0].reviews[0].reviewer_name, 'Bob');
  });

  it('preserves multiple reviewer-requested correction rounds and duplicate-safe submissions', async () => {
    const firstCorrection = await req(`/api/check-ins/${checkInId}/review`, {
      method: 'POST',
      cookie: carolCookie,
      body: { decision: 'correction_requested', reason: 'Please show the completed test result.' },
    });
    assert.equal(firstCorrection.status, 200);
    assert.equal(firstCorrection.body.review.decision, 'correction_requested');

    const png = await sharp({ create: { width: 70, height: 50, channels: 3, background: { r: 120, g: 180, b: 230 } } }).png().toBuffer();
    const secondSubmission = evidenceForm('The updated test output is visible here.', 'f'.repeat(43), [{ data: png, type: 'image/png', name: 'test-output.png' }]);
    const resubmitted = await req(`/api/check-ins/${checkInId}/resubmissions`, { method: 'POST', cookie: aliceCookie, formData: secondSubmission });
    assert.equal(resubmitted.status, 201);
    assert.equal(resubmitted.body.submissionVersion, 3);
    const replay = await req(`/api/check-ins/${checkInId}/resubmissions`, { method: 'POST', cookie: aliceCookie, formData: secondSubmission });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.duplicate, true);
    const [afterReplay] = await db.execute('SELECT COUNT(*) AS count FROM nudge_check_in_submissions WHERE check_in_id = ?', [checkInId]);
    assert.equal(Number(afterReplay[0].count), 3);

    const secondCorrection = await req(`/api/check-ins/${checkInId}/review`, {
      method: 'POST',
      cookie: carolCookie,
      body: { decision: 'correction_requested', reason: 'Please clarify how you ran the test.' },
    });
    assert.equal(secondCorrection.status, 200);
    const thirdSubmission = await req(`/api/check-ins/${checkInId}/resubmissions`, {
      method: 'POST',
      cookie: aliceCookie,
      formData: evidenceForm('I ran the automated test suite and confirmed the expected result.', 'g'.repeat(43)),
    });
    assert.equal(thirdSubmission.status, 201);
    assert.equal(thirdSubmission.body.submissionVersion, 4);

    const confirmed = await req(`/api/check-ins/${checkInId}/review`, {
      method: 'POST',
      cookie: carolCookie,
      body: { decision: 'confirmed' },
    });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.review.decision, 'confirmed');

    const goal = await req(`/api/goals/${goalId}`, { cookie: aliceCookie });
    assert.equal(goal.status, 200);
    assert.equal(goal.body.goal.confirmed, 1);
    assert.equal(goal.body.goal.checkIns[0].state, 'confirmed');
    assert.equal(goal.body.goal.checkIns[0].submissions.length, 4);
    assert.equal(goal.body.goal.checkIns[0].submissions[0].reviews[0].decision, 'correction_requested');
    assert.equal(goal.body.goal.checkIns[0].submissions[0].note, 'Implemented a saved draft and added an automated test.');
    assert.equal(goal.body.goal.checkIns[0].submissions[1].reviews[0].reason, 'Please show the completed test result.');
    assert.equal(goal.body.goal.checkIns[0].submissions[2].reviews[0].reason, 'Please clarify how you ran the test.');
    assert.equal(goal.body.goal.checkIns[0].submissions[3].reviews[0].decision, 'confirmed');
    const finalReviewerInbox = await req('/api/review-inbox', { cookie: carolCookie });
    assert.deepEqual(finalReviewerInbox.body.checkIns, []);
  });

  it('holds a participant dispute and lets the assigned reviewer resolve it', async () => {
    const [bobRows] = await db.execute('SELECT id FROM nudge_users WHERE email = ?', ['bob@example.com']);
    const [carolRows] = await db.execute('SELECT id FROM nudge_users WHERE email = ?', ['carol@example.com']);
    const carolId = carolRows[0].id;
    const bobId = bobRows[0].id;
    const [before] = await db.execute(
      'SELECT c.id, c.reviewer_id FROM nudge_check_ins c WHERE c.goal_id = ? AND c.state = ? ORDER BY c.submitted_at DESC LIMIT 1',
      [goalId, 'confirmed'],
    );
    assert.ok(before[0]);
    await db.execute('UPDATE nudge_check_ins SET reviewer_id = ?, dispute_status = ? WHERE id = ?', [carolId, 'none', before[0].id]);

    const opened = await req(`/api/check-ins/${before[0].id}/disputes`, {
      method: 'POST',
      cookie: aliceCookie,
      body: { reason: 'The confirmed evidence should be reconsidered.' },
    });
    assert.equal(opened.status, 201);

    const duplicate = await req(`/api/check-ins/${before[0].id}/disputes`, {
      method: 'POST',
      cookie: aliceCookie,
      body: { reason: 'This duplicate dispute should not replace the open one.' },
    });
    assert.equal(duplicate.status, 409);

    const wrongResolver = await req(`/api/check-ins/${before[0].id}/disputes/${opened.body.dispute.id}/resolve`, {
      method: 'POST',
      cookie: bobCookie,
      body: { resolution: 'confirmed', reason: 'Bob is no longer the assigned reviewer.' },
    });
    assert.equal(wrongResolver.status, 403);

    const resolved = await req(`/api/check-ins/${before[0].id}/disputes/${opened.body.dispute.id}/resolve`, {
      method: 'POST',
      cookie: carolCookie,
      body: { resolution: 'confirmed', reason: 'The participant evidence is confirmed after review.' },
    });
    assert.equal(resolved.status, 200);
    assert.equal(resolved.body.dispute.status, 'resolved');

    const goal = await req(`/api/goals/${goalId}`, { cookie: aliceCookie });
    assert.equal(goal.status, 200);
    const disputedCheckIn = goal.body.goal.checkIns.find(checkIn => checkIn.id === before[0].id);
    assert.equal(disputedCheckIn.dispute_status, 'resolved');
    assert.equal(disputedCheckIn.disputes[0].status, 'resolved');
    assert.equal(disputedCheckIn.disputes[0].resolution, 'confirmed');
    assert.equal(disputedCheckIn.disputes[0].resolved_by_name, 'Carol');
  });

  it('allows removal without a replacement after reviews are complete', async () => {
    const [carolRows] = await db.execute('SELECT id FROM nudge_users WHERE email = ?', ['carol@example.com']);
    const removed = await req(`/api/goals/${goalId}/reviewers/${carolRows[0].id}`, { method: 'DELETE', cookie: aliceCookie });
    assert.equal(removed.status, 200);
    assert.equal(removed.body.reassignedCheckIns, 0);

    const unassigned = await req(`/api/goals/${goalId}/check-ins`, {
      method: 'POST',
      cookie: aliceCookie,
      formData: evidenceForm('A new check-in waits for a reviewer.', 'k'.repeat(43)),
    });
    assert.equal(unassigned.status, 201);
    const [checkIns] = await db.execute('SELECT reviewer_id FROM nudge_check_ins WHERE id = ?', [unassigned.body.checkIn.id]);
    assert.equal(checkIns[0].reviewer_id, null);
    const formerReviewerGoal = await req(`/api/goals/${goalId}`, { cookie: carolCookie });
    assert.equal(formerReviewerGoal.status, 404);
  });
});

describe('reviewer response policy', () => {
  it('reminds after 24 hours and reassigns unanswered review after 48 hours', async () => {
    const ownerId = randomUUID();
    const originalReviewerId = randomUUID();
    const backupReviewerId = randomUUID();
    const goalId = randomUUID();
    const checkInId = randomUUID();
    try {
      await db.execute(
        'INSERT INTO nudge_users (id, email, name) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)',
        [ownerId, 'policy-owner@example.test', 'Policy Owner', originalReviewerId, 'policy-original@example.test', 'Original Reviewer', backupReviewerId, 'policy-backup@example.test', 'Backup Reviewer'],
      );
      await db.execute(
        'INSERT INTO nudge_goals (id, owner_id, title, category, timezone) VALUES (?, ?, ?, ?, ?)',
        [goalId, ownerId, 'Reviewer policy test', 'coding', 'Africa/Lagos'],
      );
      await db.execute(
        'INSERT INTO nudge_goal_members (goal_id, user_id, role) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)',
        [goalId, ownerId, 'owner', goalId, originalReviewerId, 'reviewer', goalId, backupReviewerId, 'reviewer'],
      );
      await db.execute(
        `INSERT INTO nudge_check_ins
         (id, goal_id, user_id, reviewer_id, note, state, reviewer_assigned_at, operation_key)
         VALUES (?, ?, ?, ?, ?, 'submitted', DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 25 HOUR), ?)`,
        [checkInId, goalId, ownerId, originalReviewerId, 'Awaiting review', 'p'.repeat(64)],
      );

      const reminded = await processReviewerResponsePolicy(db);
      assert.equal(reminded.reminded, 1);
      assert.equal(reminded.reassigned, 0);
      const [afterReminder] = await db.execute('SELECT reviewer_reminded_at FROM nudge_check_ins WHERE id = ?', [checkInId]);
      assert.ok(afterReminder[0].reviewer_reminded_at);

      await db.execute(
        'UPDATE nudge_check_ins SET reviewer_assigned_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 49 HOUR) WHERE id = ?',
        [checkInId],
      );
      const reassigned = await processReviewerResponsePolicy(db);
      assert.equal(reassigned.reassigned, 1);
      const [afterReassignment] = await db.execute('SELECT reviewer_id FROM nudge_check_ins WHERE id = ?', [checkInId]);
      assert.equal(afterReassignment[0].reviewer_id, backupReviewerId);
      const [history] = await db.execute(
        'SELECT from_reviewer_id, to_reviewer_id, reason FROM nudge_check_in_assignment_history WHERE check_in_id = ?',
        [checkInId],
      );
      assert.equal(history[0].from_reviewer_id, originalReviewerId);
      assert.equal(history[0].to_reviewer_id, backupReviewerId);
      assert.equal(history[0].reason, 'reviewer_silence');
    } finally {
      await db.execute('DELETE FROM nudge_check_ins WHERE goal_id = ?', [goalId]);
      await db.execute('DELETE FROM nudge_goal_members WHERE goal_id = ?', [goalId]);
      await db.execute('DELETE FROM nudge_goals WHERE id = ?', [goalId]);
      await db.execute('DELETE FROM nudge_users WHERE id IN (?, ?, ?)', [ownerId, originalReviewerId, backupReviewerId]);
    }
  });

  it('escalates an unresolved dispute to a backup reviewer after 72 hours', async () => {
    const ownerId = randomUUID();
    const participantId = randomUUID();
    const originalReviewerId = randomUUID();
    const backupReviewerId = randomUUID();
    const goalId = randomUUID();
    const checkInId = randomUUID();
    const submissionId = randomUUID();
    const disputeId = randomUUID();
    try {
      await db.execute(
        'INSERT INTO nudge_users (id, email, name) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?), (?, ?, ?)',
        [ownerId, 'dispute-owner@example.test', 'Dispute Owner', participantId, 'dispute-participant@example.test', 'Dispute Participant', originalReviewerId, 'dispute-original@example.test', 'Original Reviewer', backupReviewerId, 'dispute-backup@example.test', 'Backup Reviewer'],
      );
      await db.execute(
        'INSERT INTO nudge_goals (id, owner_id, title, category, timezone) VALUES (?, ?, ?, ?, ?)',
        [goalId, ownerId, 'Dispute escalation test', 'coding', 'Africa/Lagos'],
      );
      await db.execute(
        'INSERT INTO nudge_goal_members (goal_id, user_id, role) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)',
        [goalId, ownerId, 'owner', goalId, originalReviewerId, 'reviewer', goalId, backupReviewerId, 'reviewer'],
      );
      await db.execute(
        `INSERT INTO nudge_check_ins
         (id, goal_id, user_id, reviewer_id, note, state, dispute_status, current_submission_version, operation_key)
         VALUES (?, ?, ?, ?, 'Disputed evidence', 'confirmed', 'open', 1, ?)`,
        [checkInId, goalId, ownerId, originalReviewerId, 'q'.repeat(64)],
      );
      await db.execute(
        `INSERT INTO nudge_check_in_submissions
         (id, check_in_id, goal_id, submission_version, note, operation_key, submitted_at)
         VALUES (?, ?, ?, 1, 'Disputed evidence', ?, UTC_TIMESTAMP(3))`,
        [submissionId, checkInId, goalId, 'r'.repeat(64)],
      );
      await db.execute(
        `INSERT INTO nudge_check_in_disputes
         (id, check_in_id, submission_version, opened_by, reason, status, created_at)
         VALUES (?, ?, 1, ?, 'Please reconsider this review.', 'open', DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 73 HOUR))`,
        [disputeId, checkInId, participantId === ownerId ? ownerId : ownerId],
      );

      const result = await processReviewerResponsePolicy(db);
      assert.equal(result.disputeEscalated, 1);
      const [check] = await db.execute('SELECT reviewer_id, dispute_status FROM nudge_check_ins WHERE id = ?', [checkInId]);
      assert.equal(check[0].reviewer_id, backupReviewerId);
      assert.equal(check[0].dispute_status, 'open');
      const [dispute] = await db.execute('SELECT escalated_at, escalated_to FROM nudge_check_in_disputes WHERE id = ?', [disputeId]);
      assert.ok(dispute[0].escalated_at);
      assert.equal(dispute[0].escalated_to, backupReviewerId);
      const [history] = await db.execute(
        'SELECT from_reviewer_id, to_reviewer_id, reason FROM nudge_check_in_assignment_history WHERE check_in_id = ?',
        [checkInId],
      );
      assert.equal(history[0].from_reviewer_id, originalReviewerId);
      assert.equal(history[0].to_reviewer_id, backupReviewerId);
      assert.equal(history[0].reason, 'dispute_escalation');
    } finally {
      await db.execute('DELETE FROM nudge_check_in_disputes WHERE check_in_id = ?', [checkInId]);
      await db.execute('DELETE FROM nudge_check_in_assignment_history WHERE check_in_id = ?', [checkInId]);
      await db.execute('DELETE FROM nudge_check_in_submissions WHERE check_in_id = ?', [checkInId]);
      await db.execute('DELETE FROM nudge_check_ins WHERE goal_id = ?', [goalId]);
      await db.execute('DELETE FROM nudge_goal_members WHERE goal_id = ?', [goalId]);
      await db.execute('DELETE FROM nudge_goals WHERE id = ?', [goalId]);
      await db.execute('DELETE FROM nudge_users WHERE id IN (?, ?, ?, ?)', [ownerId, participantId, originalReviewerId, backupReviewerId]);
    }
  });
});

describe('reviewer push reminders', () => {
  it('requires sign-in, saves a subscription to the current account, and lets that account remove it', async () => {
    const prior = { publicKey: process.env.WEB_PUSH_PUBLIC_KEY, privateKey: process.env.WEB_PUSH_PRIVATE_KEY, subject: process.env.WEB_PUSH_SUBJECT };
    process.env.WEB_PUSH_PUBLIC_KEY = 'B'.repeat(87);
    process.env.WEB_PUSH_PRIVATE_KEY = 'C'.repeat(43);
    process.env.WEB_PUSH_SUBJECT = 'https://nudge.example';
    const endpoint = 'https://fcm.googleapis.com/fcm/send/reviewer-test-device';
    const firstId = randomUUID(), secondId = randomUUID();
    const firstToken = randomToken(), secondToken = randomToken();
    try {
      assert.equal((await req('/api/notifications/push')).status, 401);
      await db.execute('INSERT INTO nudge_users (id, email, name) VALUES (?, ?, ?), (?, ?, ?)', [firstId, 'push-reviewer-a@example.test', 'Push Reviewer A', secondId, 'push-reviewer-b@example.test', 'Push Reviewer B']);
      await db.execute('INSERT INTO nudge_sessions (token_hash, user_id, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY)), (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY))', [digest(firstToken), firstId, digest(secondToken), secondId]);
      const firstCookie = `nudge_session=${firstToken}`, secondCookie = `nudge_session=${secondToken}`;
      const config = await req('/api/notifications/push', { cookie: firstCookie });
      assert.deepEqual(config.body, { enabled: true, publicKey: 'B'.repeat(87) });
      assert.equal(JSON.stringify(config.body).includes('C'.repeat(43)), false);
      assert.equal((await req('/api/notifications/push-test', { method: 'POST', body: { endpoint } })).status, 401);
      const subscription = { endpoint, keys: { p256dh: 'p'.repeat(65), auth: 'a'.repeat(22) } };
      assert.equal((await req('/api/notifications/push-subscriptions', { method: 'POST', cookie: firstCookie, body: { subscription } })).status, 201);
      assert.equal((await req('/api/notifications/push-subscriptions', { method: 'POST', cookie: firstCookie, body: { subscription } })).status, 201);
      assert.deepEqual((await req('/api/notifications/push-subscriptions/status', { method: 'POST', cookie: firstCookie, body: { endpoint } })).body, { enabled: true });
      assert.deepEqual((await req('/api/notifications/push-subscriptions/status', { method: 'POST', cookie: secondCookie, body: { endpoint } })).body, { enabled: false });
      assert.equal((await req('/api/notifications/push-test', { method: 'POST', cookie: secondCookie, body: { endpoint } })).status, 404);
      assert.equal((await req('/api/notifications/push-subscriptions', { method: 'POST', cookie: firstCookie, body: { subscription: { ...subscription, endpoint: 'https://127.0.0.1/admin' } } })).status, 400);
      assert.equal((await req('/api/notifications/push-subscriptions', { method: 'DELETE', cookie: secondCookie, body: { endpoint } })).status, 200);
      const endpointDigest = createHash('sha256').update(endpoint).digest('hex');
      const [stillOwned] = await db.execute('SELECT user_id FROM nudge_push_subscriptions WHERE endpoint_hash = ?', [endpointDigest]);
      assert.equal(stillOwned[0].user_id, (await db.execute('SELECT id FROM nudge_users WHERE email = ?', ['push-reviewer-a@example.test']))[0][0].id);
      assert.equal((await req('/api/notifications/push-subscriptions', { method: 'DELETE', cookie: firstCookie, body: { endpoint } })).status, 200);
      const [removed] = await db.execute('SELECT id FROM nudge_push_subscriptions WHERE endpoint_hash = ?', [endpointDigest]);
      assert.equal(removed.length, 0);
    } finally {
      await db.execute('DELETE FROM nudge_sessions WHERE user_id IN (?, ?)', [firstId, secondId]);
      await db.execute('DELETE FROM nudge_users WHERE id IN (?, ?)', [firstId, secondId]);
      if (prior.publicKey === undefined) delete process.env.WEB_PUSH_PUBLIC_KEY; else process.env.WEB_PUSH_PUBLIC_KEY = prior.publicKey;
      if (prior.privateKey === undefined) delete process.env.WEB_PUSH_PRIVATE_KEY; else process.env.WEB_PUSH_PRIVATE_KEY = prior.privateKey;
      if (prior.subject === undefined) delete process.env.WEB_PUSH_SUBJECT; else process.env.WEB_PUSH_SUBJECT = prior.subject;
    }
  });

  it('queues once per reviewer assignment, sends no private goal or check-in text, and reauthorizes delivery', async () => {
    const prior = { publicKey: process.env.WEB_PUSH_PUBLIC_KEY, privateKey: process.env.WEB_PUSH_PRIVATE_KEY, subject: process.env.WEB_PUSH_SUBJECT };
    process.env.WEB_PUSH_PUBLIC_KEY = 'B'.repeat(87);
    process.env.WEB_PUSH_PRIVATE_KEY = 'C'.repeat(43);
    process.env.WEB_PUSH_SUBJECT = 'https://nudge.example';
    const ownerId = randomUUID(), reviewerId = randomUUID(), goalId = randomUUID(), checkInId = randomUUID(), resolvedCheckInId = randomUUID(), retryCheckInId = randomUUID();
    const endpoint = 'https://fcm.googleapis.com/fcm/send/outbox-test-device';
    try {
      await db.execute('INSERT INTO nudge_users (id, email, name) VALUES (?, ?, ?), (?, ?, ?)', [ownerId, 'push-outbox-owner@example.test', 'Owner', reviewerId, 'push-outbox-reviewer@example.test', 'Reviewer']);
      await db.execute('INSERT INTO nudge_goals (id, owner_id, title, category, timezone) VALUES (?, ?, ?, ?, ?)', [goalId, ownerId, 'Private goal title', 'learning', 'Africa/Lagos']);
      await db.execute('INSERT INTO nudge_goal_members (goal_id, user_id, role) VALUES (?, ?, ?), (?, ?, ?)', [goalId, ownerId, 'owner', goalId, reviewerId, 'reviewer']);
      await db.execute(`INSERT INTO nudge_check_ins (id, goal_id, user_id, reviewer_id, note, state, reviewer_assigned_at, operation_key)
        VALUES (?, ?, ?, ?, 'Private evidence note', 'submitted', DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 25 HOUR), ?),
               (?, ?, ?, ?, 'Resolved while queued', 'submitted', DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 25 HOUR), ?),
               (?, ?, ?, ?, 'Retry event', 'submitted', DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 23 HOUR), ?)`, [checkInId, goalId, ownerId, reviewerId, 'o'.repeat(64), resolvedCheckInId, goalId, ownerId, reviewerId, 'r'.repeat(64), retryCheckInId, goalId, ownerId, reviewerId, 's'.repeat(64)]);
      assert.equal((await processReviewerResponsePolicy(db)).reminded, 2);
      const [noSubscriptionYet] = await db.execute('SELECT id FROM nudge_notification_outbox WHERE recipient_user_id = ?', [reviewerId]);
      assert.equal(noSubscriptionYet.length, 0);
      await registerPushSubscription(db, reviewerId, { endpoint, keys: { p256dh: 'p'.repeat(65), auth: 'a'.repeat(22) } });
      assert.equal(await queueDueReviewerReminders(db, reviewerId), 2);
      assert.equal(await queueDueReviewerReminders(db, reviewerId), 2, 'repeated subscription sync uses the same operation keys');
      assert.equal((await processReviewerResponsePolicy(db)).reminded, 0);
      await db.execute("UPDATE nudge_check_ins SET state = 'confirmed' WHERE id = ?", [resolvedCheckInId]);
      const [queued] = await db.execute('SELECT id, operation_key, status, available_at, UTC_TIMESTAMP(3) AS db_now FROM nudge_notification_outbox WHERE check_in_id = ?', [checkInId]);
      assert.equal(queued.length, 1);
      assert.equal(queued[0].status, 'pending');
      assert.ok(new Date(queued[0].available_at) <= new Date(queued[0].db_now), `Outbox was not due: ${queued[0].available_at} > ${queued[0].db_now}`);
      const [assigned] = await db.execute('SELECT reviewer_assigned_at FROM nudge_check_ins WHERE id = ?', [checkInId]);
      assert.equal(queued[0].operation_key, reviewerReminderOperationKey(checkInId, reviewerId, assigned[0].reviewer_assigned_at));
      const sentPayloads = [];
      const sender = { enabled: true, send: async (subscription, payload) => sentPayloads.push({ subscription, payload }) };
      assert.deepEqual(await dispatchReviewerReminderOutbox(db, sender), { sent: 1, skipped: 1, failed: 0, exhausted: 0 });
      assert.equal(sentPayloads.length, 1);
      assert.equal(sentPayloads[0].payload.body.includes('Private goal title'), false);
      assert.equal(sentPayloads[0].payload.body.includes('Private evidence note'), false);
      const [sent] = await db.execute('SELECT status, attempts, sent_at FROM nudge_notification_outbox WHERE id = ?', [queued[0].id]);
      assert.equal(sent[0].status, 'sent');
      assert.equal(Number(sent[0].attempts), 0);
      assert.ok(sent[0].sent_at);
      const [cancelled] = await db.execute('SELECT status FROM nudge_notification_outbox WHERE check_in_id = ?', [resolvedCheckInId]);
      assert.equal(cancelled[0].status, 'cancelled');
      assert.deepEqual(await dispatchReviewerReminderOutbox(db, sender), { sent: 0, skipped: 0, failed: 0, exhausted: 0 });
      await db.execute('UPDATE nudge_check_ins SET reviewer_assigned_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 25 HOUR) WHERE id = ?', [retryCheckInId]);
      assert.equal((await processReviewerResponsePolicy(db)).reminded, 1);
      const [retryEvent] = await db.execute('SELECT id FROM nudge_notification_outbox WHERE check_in_id = ?', [retryCheckInId]);
      const failingSender = { enabled: true, send: async () => { throw Object.assign(new Error('provider detail'), { statusCode: 503 }); } };
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        await db.execute('UPDATE nudge_notification_outbox SET available_at = UTC_TIMESTAMP(3) WHERE id = ?', [retryEvent[0].id]);
        const result = await dispatchReviewerReminderOutbox(db, failingSender);
        assert.deepEqual(result, { sent: 0, skipped: 0, failed: 1, exhausted: attempt === 5 ? 1 : 0 });
      }
      const [failedEvent] = await db.execute('SELECT status, attempts, last_error_code FROM nudge_notification_outbox WHERE id = ?', [retryEvent[0].id]);
      assert.equal(failedEvent[0].status, 'failed');
      assert.equal(Number(failedEvent[0].attempts), 5);
      assert.equal(failedEvent[0].last_error_code, 'provider_unavailable');
    } finally {
      await db.execute('DELETE FROM nudge_check_ins WHERE id IN (?, ?, ?)', [checkInId, resolvedCheckInId, retryCheckInId]);
      await db.execute('DELETE FROM nudge_goal_members WHERE goal_id = ?', [goalId]);
      await db.execute('DELETE FROM nudge_goals WHERE id = ?', [goalId]);
      await db.execute('DELETE FROM nudge_users WHERE id IN (?, ?)', [ownerId, reviewerId]);
      if (prior.publicKey === undefined) delete process.env.WEB_PUSH_PUBLIC_KEY; else process.env.WEB_PUSH_PUBLIC_KEY = prior.publicKey;
      if (prior.privateKey === undefined) delete process.env.WEB_PUSH_PRIVATE_KEY; else process.env.WEB_PUSH_PRIVATE_KEY = prior.privateKey;
      if (prior.subject === undefined) delete process.env.WEB_PUSH_SUBJECT; else process.env.WEB_PUSH_SUBJECT = prior.subject;
    }
  });
});

describe('Google OAuth preparation', () => {
  it('redirects to login with google_unavailable when credentials are absent', async () => {
    const start = await req('/api/auth/google');
    assert.equal(start.status, 302);
    assert.equal(start.headers.get('location'), `${base}/login/?authError=google_unavailable`);

    const callback = await req('/api/auth/google/callback?state=bad&code=bad');
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get('location'), `${base}/login/?authError=google_unavailable`);
  });
});

describe('logout', () => {
  it('clears session', async () => {
    const login = await req('/api/auth/login', { method: 'POST', body: { email: 'alice@example.com', password: 'long-enough-password-12' } });
    const cookie = sessionCookie(login);
    const logout = await req('/api/auth/logout', { method: 'POST', cookie });
    assert.equal(logout.status, 200);
    const me = await req('/api/auth/me', { cookie });
    assert.equal(me.status, 401);
  });
});

describe('CSRF protection', () => {
  it('rejects POST without matching origin', async () => {
    const response = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example.com' },
      body: JSON.stringify({ email: 'test@example.com', password: 'long-enough-password-12' }),
    });
    assert.equal(response.status, 403);
  });
});

describe('unknown routes', () => {
  it('returns 404 for non-existent API endpoints', async () => {
    const res = await req('/api/nonexistent');
    assert.equal(res.status, 404);
  });
});

describe('public community feed', () => {
  it('lists only opted-in confirmed shares, filters blocks, paginates, and accepts moderation reports', async () => {
    async function addMember(email, name) {
      const id = randomUUID(), token = randomToken();
      await db.execute('INSERT INTO nudge_users (id, email, name) VALUES (?, ?, ?)', [id, email, name]);
      await db.execute('INSERT INTO nudge_sessions (token_hash, user_id, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY))', [digest(token), id]);
      return { id, cookie: `nudge_session=${token}` };
    }
    const sharer = await addMember('community-member@example.test', 'Community Member');
    const viewer = await addMember('community-viewer@example.test', 'Community Viewer');
    const participant = await addMember('community-participant@example.test', 'Community Participant');
    const goalId = randomUUID();
    await db.execute('INSERT INTO nudge_goals (id, owner_id, title, category, timezone) VALUES (?, ?, ?, ?, ?)', [goalId, sharer.id, 'Community learning plan', 'learning', 'Africa/Lagos']);
    await db.execute('INSERT INTO nudge_goal_members (goal_id, user_id, role) VALUES (?, ?, ?)', [goalId, sharer.id, 'owner']);

    const records = [];
    for (const [index, title] of ['Finish chapter one', 'Complete the practice quiz', 'Write a study summary'].entries()) {
      const milestoneId = randomUUID(), checkInId = randomUUID(), shareId = randomUUID(), token = randomToken();
      await db.execute('INSERT INTO nudge_goal_milestones (id, goal_id, title, position, created_by) VALUES (?, ?, ?, ?, ?)', [milestoneId, goalId, title, index + 1, sharer.id]);
      await db.execute("INSERT INTO nudge_check_ins (id, goal_id, milestone_id, user_id, note, state, operation_key) VALUES (?, ?, ?, ?, 'Do not reveal these private notes.', 'confirmed', ?)", [checkInId, goalId, milestoneId, sharer.id, `${index + 1}`.repeat(64)]);
      await db.execute('INSERT INTO nudge_milestone_shares (id, milestone_id, goal_id, token_hash, created_by, feed_published_at) VALUES (?, ?, ?, ?, ?, IF(? = 1, UTC_TIMESTAMP(3), NULL))', [shareId, milestoneId, goalId, digest(token), sharer.id, index < 2 ? 1 : 0]);
      records.push({ milestoneId, shareId, token });
    }

    const linkOnly = await req(`/api/public/milestones/${records[2].shareId}`);
    assert.equal(linkOnly.status, 404, 'a link-only share must not resolve by feed id');
    const anonymousFirst = await req('/api/public/community?limit=1');
    assert.equal(anonymousFirst.status, 200);
    assert.equal(anonymousFirst.body.items.length, 1);
    assert.ok(anonymousFirst.body.nextCursor);
    assert.equal(anonymousFirst.body.items[0].sharerId, undefined);
    assert.equal(anonymousFirst.body.items[0].memberName, 'Community Member');
    assert.equal(anonymousFirst.body.items[0].note, undefined);
    const anonymousSecond = await req(`/api/public/community?limit=1&cursor=${encodeURIComponent(anonymousFirst.body.nextCursor)}`);
    assert.equal(anonymousSecond.body.items.length, 1);
    assert.notEqual(anonymousSecond.body.items[0].id, anonymousFirst.body.items[0].id);
    assert.equal((await req('/api/public/community?cursor=invalid')).status, 400);

    await db.execute('INSERT INTO nudge_goal_members (goal_id, user_id, role) VALUES (?, ?, ?)', [goalId, participant.id, 'participant']);
    await db.execute("INSERT INTO nudge_check_ins (id, goal_id, milestone_id, user_id, note, state, operation_key) VALUES (?, ?, ?, ?, 'Participant private notes.', 'confirmed', ?)", [randomUUID(), goalId, records[0].milestoneId, participant.id, 'p'.repeat(64)]);
    const participantLink = await req(`/api/goals/${goalId}/milestones/${records[0].milestoneId}/share`, { method: 'POST', cookie: participant.cookie, body: {} });
    assert.equal(participantLink.status, 201);
    const ownerReplacement = await req(`/api/goals/${goalId}/milestones/${records[0].milestoneId}/share`, { method: 'POST', cookie: sharer.cookie, body: {} });
    assert.equal(ownerReplacement.status, 201);
    const [parallelShares] = await db.execute('SELECT created_by, revoked_at FROM nudge_milestone_shares WHERE milestone_id = ?', [records[0].milestoneId]);
    assert.ok(parallelShares.some(share => share.created_by === participant.id && share.revoked_at === null), 'one participant cannot revoke another participant’s link');
    assert.ok(parallelShares.some(share => share.created_by === sharer.id && share.revoked_at === null));

    const status = await req(`/api/goals/${goalId}/milestones/${records[2].milestoneId}/share`, { cookie: sharer.cookie });
    assert.deepEqual(status.body.share, { id: records[2].shareId, feedPublished: false });
    const createdLink = await req(`/api/goals/${goalId}/milestones/${records[2].milestoneId}/share`, { method: 'POST', cookie: sharer.cookie, body: {} });
    assert.equal(createdLink.status, 201);
    assert.equal(createdLink.body.feedPublished, false, 'creating a public link alone must not list it in Community');
    records[2].shareId = createdLink.body.shareId;
    const createdToken = new URL(createdLink.body.url).searchParams.get('token');
    assert.equal((await req(`/api/public/milestones/${createdToken}`)).status, 200);
    assert.equal((await req(`/api/public/milestones/${records[2].shareId}`)).status, 404);
    assert.equal((await req(`/api/goals/${goalId}/milestones/${records[2].milestoneId}/community`, { method: 'POST', cookie: sharer.cookie, body: {} })).status, 200);
    const publishedShareId = records[2].shareId;
    assert.equal((await req(`/api/public/milestones/${publishedShareId}`)).status, 200, 'published share IDs can be resolved for the feed detail page');
    const publishedReplacement = await req(`/api/goals/${goalId}/milestones/${records[2].milestoneId}/share`, { method: 'POST', cookie: sharer.cookie, body: {} });
    assert.equal(publishedReplacement.status, 201);
    assert.equal(publishedReplacement.body.feedPublished, true, 'replacing the bearer link preserves the member’s explicit Community choice');
    records[2].shareId = publishedReplacement.body.shareId;
    assert.equal((await req(`/api/public/milestones/${publishedShareId}`)).status, 404);
    const viewerFeed = await req('/api/public/community', { cookie: viewer.cookie });
    assert.equal(viewerFeed.body.items.length, 3);
    assert.ok(viewerFeed.body.items.every(item => item.sharerId === sharer.id));
    assert.equal((await req('/api/users/visibility')).status, 401, 'visibility settings require a signed-in account');
    const sharerVisibility = await req('/api/users/visibility', { cookie: sharer.cookie });
    assert.equal(sharerVisibility.status, 200);
    assert.equal(sharerVisibility.headers.get('cache-control'), 'no-store');
    assert.equal(sharerVisibility.body.shares.length, 3, 'only active shares owned by this account are listed');
    assert.ok(sharerVisibility.body.shares.some(share => share.communityPublished));
    assert.ok(sharerVisibility.body.shares.every(share => !('token' in share) && !('token_hash' in share)));
    const reported = await req(`/api/public/milestones/${records[2].shareId}/report`, { method: 'POST', body: { reason: 'Please review this public community card.' } });
    assert.equal(reported.status, 201);

    assert.equal((await req(`/api/users/blocks/${sharer.id}`, { method: 'POST', cookie: viewer.cookie, body: {} })).status, 200);
    const viewerVisibility = await req('/api/users/visibility', { cookie: viewer.cookie });
    assert.deepEqual(viewerVisibility.body.blockedMembers.map(member => ({ id: member.id, name: member.name })), [{ id: sharer.id, name: 'Community Member' }]);
    const hiddenFeed = await req('/api/public/community', { cookie: viewer.cookie });
    assert.equal(hiddenFeed.body.items.length, 0);
    assert.equal((await req(`/api/users/blocks/${sharer.id}`, { method: 'DELETE', cookie: viewer.cookie })).status, 200);
    assert.equal((await req('/api/users/visibility', { cookie: viewer.cookie })).body.blockedMembers.length, 0);
    assert.equal((await req('/api/public/community', { cookie: viewer.cookie })).body.items.length, 3, 'unblocking restores feed items after a member chooses to unhide someone');
    assert.equal((await req(`/api/goals/${goalId}/milestones/${records[2].milestoneId}/community`, { method: 'DELETE', cookie: sharer.cookie })).status, 200);
    assert.equal((await req('/api/public/community', { cookie: viewer.cookie })).body.items.length, 2, 'removing a share from Community hides it while preserving its public link');
    assert.equal((await req(`/api/goals/${goalId}/milestones/${records[2].milestoneId}/share`, { cookie: viewer.cookie })).status, 404);
    assert.equal((await req(`/api/public/milestones/${records[2].shareId}`, { cookie: viewer.cookie })).status, 404);
    await db.execute('DELETE FROM nudge_user_blocks WHERE blocker_user_id IN (?, ?, ?) OR blocked_user_id IN (?, ?, ?)', [sharer.id, viewer.id, participant.id, sharer.id, viewer.id, participant.id]);
    await db.execute('DELETE FROM nudge_goals WHERE id = ?', [goalId]);
    await db.execute('DELETE FROM nudge_sessions WHERE user_id IN (?, ?, ?)', [sharer.id, viewer.id, participant.id]);
    await db.execute('DELETE FROM nudge_users WHERE id IN (?, ?, ?)', [sharer.id, viewer.id, participant.id]);
  });
});

describe('admin console access and projections', () => {
  it('denies non-admins and returns only operational fields to administrators', async () => {
    const password = 'long-enough-password-12';
    const adminRegister = await req('/api/auth/register', { method: 'POST', body: { name: 'Console Admin', email: 'console-admin@example.test', password } });
    const adminCookie = sessionCookie(adminRegister);
    const memberRegister = await req('/api/auth/register', { method: 'POST', body: { name: 'Console Member', email: 'console-member@example.test', password } });
    const memberCookie = sessionCookie(memberRegister);
    const member = await req('/api/auth/me', { cookie: memberCookie });
    const admin = await req('/api/auth/me', { cookie: adminCookie });
    assert.equal((await req('/api/admin/overview')).status, 401);
    const memberDenied = await req('/api/admin/overview', { cookie: memberCookie });
    assert.equal(memberDenied.status, 403);
    assert.equal((await req('/api/admin/users', { cookie: memberCookie })).status, 403);
    assert.equal((await req('/api/admin/goals', { cookie: memberCookie })).status, 403);

    const adminId = admin.body.user.id;
    const memberId = member.body.user.id;
    assert.deepEqual(await grantAdminAccess(db, 'Console-Admin@Example.Test'), { granted: true, accountFound: true });
    assert.deepEqual(await grantAdminAccess(db, 'console-admin@example.test'), { granted: false, accountFound: true });
    const goalId = randomUUID();
    const milestoneId = randomUUID();
    const shareId = randomUUID();
    const shareToken = 'NudgeAdminTestShareToken'.padEnd(43, 'x');
    await db.execute('INSERT INTO nudge_goals (id, owner_id, title, category, timezone) VALUES (?, ?, ?, ?, ?)', [goalId, memberId, 'Console goal sample', 'learning', 'Africa/Lagos']);
    await db.execute('INSERT INTO nudge_goal_milestones (id, goal_id, title, position, created_by) VALUES (?, ?, ?, 1, ?)', [milestoneId, goalId, 'Console milestone', adminId]);
    await db.execute('INSERT INTO nudge_milestone_shares (id, milestone_id, goal_id, token_hash, created_by) VALUES (?, ?, ?, ?, ?)', [shareId, milestoneId, goalId, digest(shareToken), adminId]);
    const reportOneId = randomUUID();
    await db.execute('INSERT INTO nudge_public_milestone_reports (id, share_id, reason) VALUES (?, ?, ?)', [reportOneId, shareId, 'Test report for admin review']);
    const [reportTwo] = await db.execute('INSERT INTO nudge_public_milestone_reports (id, share_id, reason) VALUES (?, ?, ?)', [randomUUID(), shareId, 'Second report for dismissal']);

    const overview = await req('/api/admin/overview', { cookie: adminCookie });
    assert.equal(overview.status, 200);
    assert.equal(overview.body.admin.email, 'console-admin@example.test');
    assert.ok(overview.body.counts.users >= 2);
    assert.ok(overview.body.counts.goals >= 1);
    assert.equal(Object.hasOwn(overview.body.admin, 'password_hash'), false);

    const users = await req('/api/admin/users?q=console-member', { cookie: adminCookie });
    assert.equal(users.status, 200);
    assert.equal(users.body.users.length, 1);
    assert.equal(users.body.users[0].email, 'console-member@example.test');
    assert.equal(users.body.users[0].account_status, 'active');
    assert.equal(Object.hasOwn(users.body.users[0], 'password_hash'), false);
    assert.equal(Object.hasOwn(users.body.users[0], 'avatar'), false);

    const goals = await req('/api/admin/goals?q=Console%20goal', { cookie: adminCookie });
    assert.equal(goals.status, 200);
    assert.equal(goals.body.goals.length, 1);
    assert.equal(goals.body.goals[0].title, 'Console goal sample');
    assert.equal(goals.body.goals[0].owner_email, 'console-member@example.test');

    assert.equal((await req('/api/admin/reports', { cookie: memberCookie })).status, 403);
    assert.equal((await req(`/api/admin/users/${memberId}/suspend`, { method: 'POST', cookie: memberCookie, body: { reason: 'This is a sufficiently clear test reason.' } })).status, 403);
    assert.equal((await req(`/api/admin/users/${memberId}/restore`, { method: 'POST', cookie: memberCookie, body: { reason: 'This is a sufficiently clear test reason.' } })).status, 403);
    const reports = await req('/api/admin/reports', { cookie: adminCookie });
    assert.equal(reports.status, 200);
    assert.equal(reports.body.reports.length, 2);
    assert.equal(reports.body.reports[0].milestone_title, 'Console milestone');
    assert.equal((await req(`/api/admin/reports/${reportOneId}/resolve`, { method: 'POST', cookie: memberCookie, body: { status: 'resolved', action: 'share_revoked' } })).status, 403);

    const [reportRows] = await db.execute('SELECT id FROM nudge_public_milestone_reports WHERE share_id = ? ORDER BY created_at, id', [shareId]);
    const firstResolve = await req(`/api/admin/reports/${reportRows[0].id}/resolve`, { method: 'POST', cookie: adminCookie, body: { status: 'resolved', action: 'share_revoked' } });
    assert.equal(firstResolve.status, 200);
    const [shareRows] = await db.execute('SELECT revoked_at FROM nudge_milestone_shares WHERE id = ?', [shareId]);
    assert.ok(shareRows[0].revoked_at);
    const [resolvedRows] = await db.execute('SELECT status, action, moderator_id FROM nudge_public_milestone_reports WHERE id = ?', [reportRows[0].id]);
    assert.deepEqual({ status: resolvedRows[0].status, action: resolvedRows[0].action, moderator_id: resolvedRows[0].moderator_id }, { status: 'resolved', action: 'share_revoked', moderator_id: adminId });
    const secondResolve = await req(`/api/admin/reports/${reportRows[1].id}/resolve`, { method: 'POST', cookie: adminCookie, body: { status: 'dismissed', action: 'none', note: 'No policy violation found.' } });
    assert.equal(secondResolve.status, 200);
    const [dismissedRows] = await db.execute('SELECT status, moderator_note, moderator_id FROM nudge_public_milestone_reports WHERE id = ?', [reportRows[1].id]);
    assert.deepEqual({ status: dismissedRows[0].status, note: dismissedRows[0].moderator_note, moderator_id: dismissedRows[0].moderator_id }, { status: 'dismissed', note: 'No policy violation found.', moderator_id: adminId });

    const shortReason = await req(`/api/admin/users/${memberId}/suspend`, { method: 'POST', cookie: adminCookie, body: { reason: 'Too short' } });
    assert.equal(shortReason.status, 400);
    const selfSuspend = await req(`/api/admin/users/${adminId}/suspend`, { method: 'POST', cookie: adminCookie, body: { reason: 'Protect the administrator account.' } });
    assert.equal(selfSuspend.status, 409);
    const suspend = await req(`/api/admin/users/${memberId}/suspend`, { method: 'POST', cookie: adminCookie, body: { reason: 'Repeated abuse of public milestone sharing.' } });
    assert.equal(suspend.status, 200);
    assert.equal(suspend.body.account_status, 'suspended');
    const [suspendedRows] = await db.execute('SELECT account_status, suspended_at, suspension_reason FROM nudge_users WHERE id=?', [memberId]);
    assert.deepEqual({ status: suspendedRows[0].account_status, reason: suspendedRows[0].suspension_reason }, { status: 'suspended', reason: 'Repeated abuse of public milestone sharing.' });
    const [activeSessions] = await db.execute('SELECT COUNT(*) AS total FROM nudge_sessions WHERE user_id=?', [memberId]);
    assert.equal(Number(activeSessions[0].total), 0);
    assert.equal((await req('/api/auth/me', { cookie: memberCookie })).status, 401);
    const suspendedLogin = await req('/api/auth/login', { method: 'POST', body: { email: 'console-member@example.test', password } });
    assert.equal(suspendedLogin.status, 403);
    assert.match(suspendedLogin.body.error, /suspended/i);
    const [goalStillPresent] = await db.execute('SELECT status FROM nudge_goals WHERE id=?', [goalId]);
    assert.equal(goalStillPresent[0].status, 'active');
    assert.equal((await req(`/api/admin/users/${memberId}/suspend`, { method: 'POST', cookie: adminCookie, body: { reason: 'Repeated abuse of public milestone sharing.' } })).status, 409);
    assert.equal((await req(`/api/admin/users/${adminId}/restore`, { method: 'POST', cookie: adminCookie, body: { reason: 'Restore own account test.' } })).status, 409);
    const restore = await req(`/api/admin/users/${memberId}/restore`, { method: 'POST', cookie: adminCookie, body: { reason: 'Reviewed the report and restored access.' } });
    assert.equal(restore.status, 200);
    assert.equal(restore.body.account_status, 'active');
    const restoredLogin = await req('/api/auth/login', { method: 'POST', body: { email: 'console-member@example.test', password } });
    assert.equal(restoredLogin.status, 200);
    const [restoredRows] = await db.execute('SELECT account_status, suspended_at, suspension_reason FROM nudge_users WHERE id=?', [memberId]);
    assert.deepEqual({ status: restoredRows[0].account_status, suspended_at: restoredRows[0].suspended_at, reason: restoredRows[0].suspension_reason }, { status: 'active', suspended_at: null, reason: null });

    assert.equal((await req('/api/admin/audit', { cookie: sessionCookie(restoredLogin) })).status, 403);
    const audit = await req('/api/admin/audit', { cookie: adminCookie });
    assert.equal(audit.status, 200);
    assert.equal(audit.body.events.length, 5);
    const grantAudit = audit.body.events.find(event => event.event_type === 'admin_role_granted');
    assert.ok(grantAudit);
    assert.equal(grantAudit.actor_type, 'bootstrap_operator');
    assert.equal(grantAudit.target_id, adminId);
    const resolvedAudit = audit.body.events.find(event => event.event_type === 'public_report_resolved');
    assert.ok(resolvedAudit);
    assert.equal(resolvedAudit.actor_email, 'console-admin@example.test');
    assert.equal(resolvedAudit.target_id, reportRows[0].id);
    assert.deepEqual(resolvedAudit.metadata, { action: 'share_revoked', shareRevoked: 1 });
    const dismissedAudit = audit.body.events.find(event => event.event_type === 'public_report_dismissed');
    assert.ok(dismissedAudit);
    assert.equal(dismissedAudit.target_id, reportRows[1].id);
    const suspensionAudit = audit.body.events.find(event => event.event_type === 'account_suspended');
    assert.ok(suspensionAudit);
    assert.equal(suspensionAudit.actor_email, 'console-admin@example.test');
    assert.equal(suspensionAudit.target_id, memberId);
    assert.deepEqual(suspensionAudit.metadata, { reason: 'Repeated abuse of public milestone sharing.' });
    const restorationAudit = audit.body.events.find(event => event.event_type === 'account_restored');
    assert.ok(restorationAudit);
    assert.deepEqual(restorationAudit.metadata, { reason: 'Reviewed the report and restored access.' });
  });
});
