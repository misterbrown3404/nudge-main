import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
export const randomToken = () => randomBytes(32).toString('base64url');
export const digest = value => createHash('sha256').update(value).digest('hex');
export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `scrypt:${salt}:${hash.toString('hex')}`;
}
export async function verifyPassword(password, stored) {
  const [, salt, expected] = (stored || '').split(':');
  const actual = await scrypt(password, salt || 'nudge-dummy-salt', 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return Boolean(expected && expected.length === 128 && timingSafeEqual(actual, Buffer.from(expected, 'hex')));
}
export function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map(part => part.trim().split('=')).filter(part => part.length === 2));
}
export function sameOrigin(request, origin) {
  const normalize = value => {
    try { return new URL(value).origin; } catch { return null; }
  };
  const requestOrigin = normalize(request.get('origin'));
  const allowedOrigins = (Array.isArray(origin) ? origin : [origin]).map(normalize).filter(Boolean);
  return Boolean(requestOrigin && allowedOrigins.includes(requestOrigin))
    && request.get('sec-fetch-site') !== 'cross-site';
}
export function validateProfile(body) {
  if (!body || typeof body !== 'object') return 'Enter your profile details.';
  if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 80) return 'Enter a name of up to 80 characters.';
  if (!Array.isArray(body.interests) || !body.interests.length || body.interests.length > 3 || new Set(body.interests).size !== body.interests.length || body.interests.some(value => !['coding', 'gym', 'learning'].includes(value))) return 'Choose at least one goal category.';
  if (typeof body.goalTitle !== 'string' || body.goalTitle.trim().length < 3 || body.goalTitle.trim().length > 180) return 'Describe your first goal in 3–180 characters.';
  if (typeof body.bio !== 'string' || body.bio.length > 280) return 'Keep your bio within 280 characters.';
  try { if (typeof body.timezone !== 'string' || body.timezone.length > 80) throw Error(); new Intl.DateTimeFormat('en', { timeZone: body.timezone }); }
  catch { return 'Choose a valid timezone.'; }
  return null;
}
