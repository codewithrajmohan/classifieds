import crypto from 'node:crypto';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import { config } from './config.js';
import { get, run } from './db.js';

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'sid';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

const dummyHash = await hashPassword(crypto.randomBytes(16).toString('hex'));

// Always does the same work, so response time doesn't reveal whether an email is registered.
export async function verifyPassword(password, stored) {
  const [salt, key] = (stored || dummyHash).split(':');
  const actual = await scrypt(password, Buffer.from(salt, 'hex'), 64);
  return crypto.timingSafeEqual(actual, Buffer.from(key, 'hex')) && Boolean(stored);
}

const cookieOptions = (req) => ({ httpOnly: true, sameSite: 'lax', secure: req.secure, path: '/' });

function readToken(req) {
  const match = /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '');
  return match?.[1];
}

export function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const maxAge = config.sessionDays * 86400_000;
  run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
  run('INSERT INTO sessions VALUES (?, ?, ?)', sha(token), userId, Date.now() + maxAge);
  res.cookie(COOKIE, token, { ...cookieOptions(req), maxAge });
}

export function endSession(req, res) {
  const token = readToken(req);
  if (token) run('DELETE FROM sessions WHERE token_hash = ?', sha(token));
  res.clearCookie(COOKIE, cookieOptions(req));
}

export function loadUser(req, res, next) {
  const token = readToken(req);
  req.user = token
    ? get(
        `SELECT u.id, u.name, u.email, u.is_admin, u.verified_at,
           (SELECT COUNT(*) FROM messages m JOIN conversations c ON c.id = m.conversation_id
            WHERE m.read_at IS NULL AND m.sender_id != u.id AND u.id IN (c.starter_id, c.owner_id)) AS unread
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`,
        sha(token),
        Date.now(),
      )
    : undefined;
  next();
}

export function requireUser(req, res, next) {
  if (req.user) return next();
  // After a form POST there is no page to return to, so send them to the page they came from.
  let back = req.originalUrl;
  if (req.method !== 'GET') {
    try {
      const ref = new URL(req.get('referer'));
      back = ref.pathname + ref.search;
    } catch {
      back = '/';
    }
  }
  res.redirect(`/login?next=${encodeURIComponent(back)}`);
}

/** Use after requireUser. */
export const requireVerified = (req, res, next) => (req.user.verified_at ? next() : res.redirect(303, '/confirm-email'));

export function requireAdmin(req, res, next) {
  if (req.user?.is_admin) return next();
  next(Object.assign(new Error('Not found'), { status: 404 }));
}

// Only allow redirects to paths on this site.
export const safeNext = (value) =>
  typeof value === 'string' && /^\/(?![/\\])[^\s\\]*$/.test(value) ? value : '/';

// Blocks other websites from submitting forms on a signed-in user's behalf.
export function sameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin) {
    let host;
    try {
      host = new URL(origin).host;
    } catch {}
    if (host === req.get('host')) return next();
  } else if (['same-origin', undefined].includes(req.get('sec-fetch-site'))) {
    return next();
  }
  next(Object.assign(new Error('This form was submitted from another site.'), { status: 403 }));
}

export function clientIp(req) {
  const value = config.clientIpHeader && req.get(config.clientIpHeader)?.trim();
  return value && isIP(value) ? value : req.ip;
}

export function rateLimit(max, minutes) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [key, h] of hits) if (h.reset < now) hits.delete(key);
  }, 60_000).unref();
  return (req, res, next) => {
    const key = req.user ? `u${req.user.id}` : clientIp(req);
    let h = hits.get(key);
    if (!h || h.reset < Date.now()) hits.set(key, (h = { n: 0, reset: Date.now() + minutes * 60_000 }));
    if (++h.n <= max) return next();
    next(Object.assign(new Error('Too many attempts. Please wait a few minutes and try again.'), { status: 429 }));
  };
}
