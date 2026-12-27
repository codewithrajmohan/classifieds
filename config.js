import path from 'node:path';

const root = import.meta.dirname;
const env = process.env;

export const config = {
  siteName: env.SITE_NAME || 'Haves & Wants',
  currency: env.CURRENCY || '$',
  port: Number(env.PORT) || 3000,
  dataDir: path.resolve(root, env.DATA_DIR || 'data'),
  // Set to 1 when running behind one reverse proxy (nginx, Render, Fly...),
  // so client IPs and HTTPS are detected correctly.
  trustProxy: Number(env.TRUST_PROXY) || 0,
  // Used in emailed links. Must be the public address, e.g. https://example.com
  siteUrl: (env.SITE_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${Number(env.PORT) || 3000}`).replace(/\/+$/, ''),
  // e.g. smtps://user:password@smtp.example.com:465 (percent-encode special characters)
  smtpUrl: env.SMTP_URL || '',
  mailFrom: env.MAIL_FROM || '',
  // Header your host puts the visitor's real IP in, if it isn't the usual X-Forwarded-For.
  // Only set this if the host overwrites whatever visitors send in that header.
  clientIpHeader: (env.CLIENT_IP_HEADER || '').toLowerCase(),
  pageSize: 24,
  maxPhotos: 6,
  maxPhotoBytes: 12 * 1024 * 1024,
  sessionDays: 30,
};

/** Settings problems that would break account emails on a live site. */
export function mailProblems() {
  if (!env.SMTP_URL) return env.NODE_ENV === 'production' ? ['SMTP_URL is not set, so account emails cannot be sent.'] : [];
  return [
    !env.MAIL_FROM && 'MAIL_FROM is not set. Use an address your mail service lets you send from.',
    !/^https?:\/\/[^/]+$/.test(config.siteUrl) || !(env.SITE_URL || env.RENDER_EXTERNAL_URL) ? 'SITE_URL must be your public address, such as https://example.com' : '',
  ].filter(Boolean);
}

export const CATEGORIES = [
  ['vehicles', 'Vehicles', 'car'],
  ['property', 'Property & rooms', 'house'],
  ['electronics', 'Electronics', 'smartphone'],
  ['home', 'Home & furniture', 'sofa'],
  ['fashion', 'Fashion', 'shirt'],
  ['kids', 'Baby & kids', 'baby'],
  ['sports', 'Sports & outdoors', 'dumbbell'],
  ['books', 'Books & hobbies', 'book-open'],
  ['pets', 'Pet supplies', 'paw-print'],
  ['services', 'Services', 'wrench'],
  ['jobs', 'Jobs', 'briefcase'],
  ['other', 'Everything else', 'package'],
].map(([id, name, icon]) => ({ id, name, icon }));

export const categoryById = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));
export const CONDITIONS = ['New', 'Like new', 'Good', 'Fair', 'For parts'];
