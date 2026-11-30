import { createPrivateKey, createSign } from 'node:crypto';

const apiOrigin = 'https://api.github.com';
const apiVersion = '2026-03-10';

export class GithubAppError extends Error {
  constructor(status, message = 'GitHub App request failed.') {
    super(message);
    this.name = 'GithubAppError';
    this.status = status;
  }
}

export function githubAppReady(env = process.env) {
  if (!/^\d+$/.test(env.GITHUB_APP_ID || '')
    || !/^[A-Za-z0-9-]+$/.test(env.GITHUB_APP_SLUG || '')
    || !env.GITHUB_APP_PRIVATE_KEY
    || !(env.OAUTH_COOKIE_SECRET && env.OAUTH_COOKIE_SECRET.length >= 32)) return false;
  try {
    const privateKey = createPrivateKey((env.GITHUB_APP_PRIVATE_KEY || '').replace(/\\n/g, '\n'));
    return privateKey.asymmetricKeyType === 'rsa';
  } catch {
    return false;
  }
}

export function githubAppInstallationUrl(state, env = process.env) {
  if (!githubAppReady(env)) throw new Error('GitHub App is not configured.');
  const url = new URL(`https://github.com/apps/${env.GITHUB_APP_SLUG}/installations/new`);
  url.searchParams.set('state', state);
  return url.toString();
}

function createAppJwt(env = process.env, now = Date.now()) {
  if (!githubAppReady(env)) throw new Error('GitHub App is not configured.');
  const privateKey = env.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, '\n');
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const issuedAt = Math.floor(now / 1000) - 60;
  const payload = Buffer.from(JSON.stringify({
    iat: issuedAt,
    exp: issuedAt + 9 * 60,
    iss: env.GITHUB_APP_ID,
  })).toString('base64url');
  const input = `${header}.${payload}`;
  const signer = createSign('RSA-SHA256');
  signer.update(input);
  signer.end();
  return `${input}.${signer.sign(privateKey).toString('base64url')}`;
}

export async function githubAppFetch(path, {
  token,
  app = false,
  method = 'GET',
  body,
} = {}) {
  const url = new URL(path, apiOrigin);
  if (url.origin !== apiOrigin) throw new Error('GitHub App requests must use the GitHub API host.');
  if (!app && !token) throw new Error('A GitHub App access token is required.');
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': apiVersion,
    Authorization: `Bearer ${app ? createAppJwt() : token}`,
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(url, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10000),
  });
}

async function readJson(response) {
  if (!response.ok) throw new GithubAppError(response.status);
  let data;
  try {
    data = await response.json();
  } catch {
    throw new GithubAppError(502, 'GitHub returned an invalid response.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new GithubAppError(502, 'GitHub returned an invalid response.');
  }
  return data;
}

export async function getGithubInstallation(installationId) {
  const response = await githubAppFetch(`/app/installations/${encodeURIComponent(installationId)}`, { app: true });
  const installation = await readJson(response);
  if (installation.suspended_at) throw new GithubAppError(403, 'The GitHub App installation is suspended.');
  if (installation.repository_selection !== 'selected') {
    throw new GithubAppError(403, 'The GitHub App installation must be limited to selected repositories.');
  }
  if (installation.permissions?.contents !== 'read') {
    throw new GithubAppError(403, 'The GitHub App must have Contents read-only permission.');
  }
  if (installation.account?.type !== 'User') {
    throw new GithubAppError(403, 'Connect a personal GitHub account installation.');
  }
  return installation;
}

export async function createGithubInstallationToken(installationId, repositoryIds = []) {
  if (repositoryIds.length > 500) throw new GithubAppError(400, 'Select no more than 500 repositories.');
  const body = { permissions: { contents: 'read' } };
  if (repositoryIds.length) {
    const numericIds = repositoryIds.map(id => Number(id));
    if (numericIds.some(id => !Number.isSafeInteger(id) || id < 1)) {
      throw new GithubAppError(400, 'A selected GitHub repository ID is invalid.');
    }
    body.repository_ids = numericIds;
  }
  const response = await githubAppFetch(`/app/installations/${encodeURIComponent(installationId)}/access_tokens`, {
    app: true,
    method: 'POST',
    body,
  });
  const tokenData = await readJson(response);
  if (typeof tokenData.token !== 'string' || tokenData.permissions?.contents !== 'read') {
    throw new GithubAppError(502, 'GitHub did not issue a read-only repository token.');
  }
  const expiration = Date.parse(tokenData.expires_at);
  if (!Number.isFinite(expiration) || expiration <= Date.now()) {
    throw new GithubAppError(502, 'GitHub returned an invalid installation-token expiration.');
  }
  if (repositoryIds.length) {
    if (!Array.isArray(tokenData.repositories)) {
      throw new GithubAppError(502, 'GitHub did not return the token repository restrictions.');
    }
    const grantedIds = new Set(tokenData.repositories.map(repository => String(repository.id)));
    if (repositoryIds.some(id => !grantedIds.has(id))) {
      throw new GithubAppError(403, 'GitHub did not restrict the token to the selected repositories.');
    }
  }
  return tokenData.token;
}

export async function listGithubInstallationRepositories(token) {
  const repositories = [];
  let page = 1;
  let totalCount = null;
  while (totalCount === null || repositories.length < totalCount) {
    if (page > 100) throw new GithubAppError(502, 'GitHub returned too many repository pages.');
    const response = await githubAppFetch(`/installation/repositories?per_page=100&page=${page}`, { token });
    const data = await readJson(response);
    if (!Array.isArray(data.repositories) || !Number.isInteger(data.total_count) || data.total_count < 0) {
      throw new GithubAppError(502, 'GitHub returned an invalid repository list.');
    }
    if (totalCount === null) totalCount = data.total_count;
    repositories.push(...data.repositories);
    if (repositories.length > totalCount || (data.repositories.length === 0 && repositories.length < totalCount)) {
      throw new GithubAppError(502, 'GitHub returned an incomplete repository list.');
    }
    page += 1;
  }
  return repositories;
}
