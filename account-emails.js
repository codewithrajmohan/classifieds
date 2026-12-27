import crypto from 'node:crypto';
import { get, run } from './db.js';
import { mailer, resetEmail, verifyEmail } from './mail.js';

const KINDS = {
  verify: { lifetime: 3 * 86400_000, compose: verifyEmail },
  reset: { lifetime: 3600_000, compose: resetEmail },
};
const COOLDOWN = 60_000;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

/**
 * Creates a single-use link and emails it. Sending happens in the background so
 * response time doesn't reveal whether an account exists.
 * Returns false if one was sent to this account within the last minute.
 */
export function sendLink(kind, user) {
  const now = Date.now();
  run('DELETE FROM email_tokens WHERE expires_at < ?', now);
  if (get('SELECT 1 FROM email_tokens WHERE user_id = ? AND kind = ? AND created_at > ?', user.id, kind, now - COOLDOWN)) return false;
  const token = crypto.randomBytes(32).toString('hex');
  const hash = sha(token);
  run('DELETE FROM email_tokens WHERE user_id = ? AND kind = ?', user.id, kind);
  run('INSERT INTO email_tokens (token_hash, user_id, kind, created_at, expires_at) VALUES (?,?,?,?,?)', hash, user.id, kind, now, now + KINDS[kind].lifetime);
  Promise.resolve()
    .then(() => mailer.deliver(KINDS[kind].compose(user.email, token)))
    .catch((err) => {
      console.error(`Could not send ${kind} email:`, err.message);
      run('DELETE FROM email_tokens WHERE token_hash = ?', hash); // allow an immediate retry
    });
  return true;
}

export const findLink = (kind, token) =>
  typeof token === 'string'
    ? get(
        `SELECT u.id, u.email FROM email_tokens t JOIN users u ON u.id = t.user_id
         WHERE t.token_hash = ? AND t.kind = ? AND t.expires_at > ?`,
        sha(token), kind, Date.now(),
      )
    : undefined;

/** Returns the account if this call used up the link; a second use gets undefined. */
export function useLink(kind, token) {
  const user = findLink(kind, token);
  return user && run('DELETE FROM email_tokens WHERE token_hash = ?', sha(token)).changes ? user : undefined;
}

export const dropLinks = (userId) => run('DELETE FROM email_tokens WHERE user_id = ?', userId);
