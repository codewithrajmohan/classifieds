import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { CONDITIONS, categoryById, config } from './config.js';
import { all, get, run, transaction, uploadDir } from './db.js';

const CARD = `p.*, u.name AS user_name,
  (SELECT file FROM photos WHERE post_id = p.id ORDER BY id LIMIT 1) AS photo`;
const FROM = 'FROM posts p JOIN users u ON u.id = p.user_id';

const text = (v) => (typeof v === 'string' ? v.trim() : '');

/** "1,250.50" -> 125050; '' -> null; anything invalid -> undefined */
export function parsePrice(value) {
  const s = text(value).replace(/[,\s]/g, '');
  if (!s) return null;
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return undefined;
  return Math.round(Number(s) * 100);
}

export function parsePost(body) {
  const type = body.type === 'want' ? 'want' : 'sell';
  const price = parsePrice(body.price);
  const values = {
    type,
    title: text(body.title),
    description: text(body.description).replace(/\r\n/g, '\n'),
    category: text(body.category),
    price: text(body.price),
    negotiable: body.negotiable ? 1 : 0,
    condition: CONDITIONS.includes(body.condition) ? body.condition : '',
    location: text(body.location),
  };
  const errors = {};
  if (values.title.length < 3 || values.title.length > 100) errors.title = 'Use between 3 and 100 characters.';
  if (values.description.length < 10 || values.description.length > 5000)
    errors.description = 'Write at least 10 characters (up to 5,000).';
  if (!categoryById[values.category]) errors.category = 'Choose a category.';
  if (values.location.length < 2 || values.location.length > 80) errors.location = 'Add an area or neighbourhood.';
  if (price === undefined) errors.price = 'Enter a number, such as 45 or 45.50.';
  else if (price === null && type === 'sell') errors.price = 'Enter a price, or 0 if it is free.';
  return { values, price, errors };
}

export function savePost(userId, { values: v, price }, id) {
  const now = Date.now();
  if (id) {
    run(
      `UPDATE posts SET type=?, title=?, description=?, category=?, price_cents=?, negotiable=?,
         condition=?, location=?, updated_at=? WHERE id=?`,
      v.type, v.title, v.description, v.category, price, v.negotiable, v.condition || null, v.location, now, id,
    );
    return id;
  }
  return Number(
    run(
      `INSERT INTO posts (user_id, type, title, description, category, price_cents, negotiable, condition, location, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      userId, v.type, v.title, v.description, v.category, price, v.negotiable, v.condition || null, v.location, now, now,
    ).lastInsertRowid,
  );
}

/**
 * Re-encodes each upload. This rejects files that aren't images and strips
 * metadata, including the GPS position phones embed in photos.
 */
export async function processPhotos(files) {
  return Promise.all(
    files.map((f) =>
      sharp(f.buffer, { limitInputPixels: 60_000_000 })
        .rotate()
        .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer(),
    ),
  );
}

export async function storePhotos(postId, buffers) {
  for (const buffer of buffers) {
    const file = `${crypto.randomUUID()}.webp`;
    await fs.writeFile(path.join(uploadDir, file), buffer);
    run('INSERT INTO photos (post_id, file) VALUES (?, ?)', postId, file);
  }
}

export async function deletePhotos(photos) {
  for (const p of photos) {
    run('DELETE FROM photos WHERE id = ?', p.id);
    await fs.rm(path.join(uploadDir, p.file), { force: true });
  }
}

export const photosOf = (postId) => all('SELECT * FROM photos WHERE post_id = ? ORDER BY id', postId);

export const getPost = (id) =>
  /^\d{1,15}$/.test(id)
    ? get(`SELECT ${CARD}, u.created_at AS user_since ${FROM} WHERE p.id = ? AND p.status != 'removed'`, Number(id))
    : undefined;

/** Hidden rather than deleted, so existing conversations about the post stay readable. */
export async function removePost(id) {
  transaction(() => {
    run(`UPDATE posts SET status = 'removed', updated_at = ? WHERE id = ?`, Date.now(), id);
    run('UPDATE reports SET resolved = 1 WHERE post_id = ?', id);
    run('DELETE FROM saves WHERE post_id = ?', id);
  });
  await deletePhotos(photosOf(id));
}

const SORTS = {
  new: 'p.created_at DESC, p.id DESC',
  low: 'p.price_cents IS NULL, p.price_cents ASC, p.id DESC',
  high: 'p.price_cents IS NULL, p.price_cents DESC, p.id DESC',
};

export function parseFilters(q) {
  return {
    q: text(q.q).slice(0, 100),
    type: ['sell', 'want'].includes(q.type) ? q.type : '',
    category: categoryById[text(q.category)] ? q.category : '',
    location: text(q.location).slice(0, 80),
    min: parsePrice(q.min) == null ? '' : text(q.min),
    max: parsePrice(q.max) == null ? '' : text(q.max),
    sort: Object.hasOwn(SORTS, text(q.sort)) ? q.sort : 'new',
    page: Math.min(Math.max(parseInt(q.page, 10) || 1, 1), 10_000),
  };
}

const like = (s) => `%${s.replace(/[\\%_]/g, '\\$&')}%`;

export function searchPosts(f) {
  const where = [`p.status = 'active'`];
  const args = [];
  const add = (sql, ...a) => (where.push(sql), args.push(...a));
  if (f.type) add('p.type = ?', f.type);
  if (f.category) add('p.category = ?', f.category);
  if (f.location) add(`p.location LIKE ? ESCAPE '\\'`, like(f.location));
  if (f.min) add('p.price_cents >= ?', parsePrice(f.min));
  if (f.max) add('p.price_cents <= ?', parsePrice(f.max));
  for (const word of f.q.split(/\s+/).filter(Boolean).slice(0, 8))
    add(`(p.title LIKE ? ESCAPE '\\' OR p.description LIKE ? ESCAPE '\\')`, like(word), like(word));
  const cond = where.join(' AND ');
  const { n } = get(`SELECT COUNT(*) AS n FROM posts p WHERE ${cond}`, ...args);
  const posts = all(
    `SELECT ${CARD} ${FROM} WHERE ${cond} ORDER BY ${SORTS[f.sort]} LIMIT ? OFFSET ?`,
    ...args, config.pageSize, (f.page - 1) * config.pageSize,
  );
  return { posts, total: n, pages: Math.max(1, Math.ceil(n / config.pageSize)) };
}

export const postsByUser = (userId) =>
  all(`SELECT ${CARD} ${FROM} WHERE p.user_id = ? AND p.status != 'removed' ORDER BY p.status, p.created_at DESC`, userId);

export const activePostsByUser = (userId) =>
  all(`SELECT ${CARD} ${FROM} WHERE p.user_id = ? AND p.status = 'active' ORDER BY p.created_at DESC LIMIT 60`, userId);

export const savedPosts = (userId) =>
  all(
    `SELECT ${CARD} ${FROM} JOIN saves s ON s.post_id = p.id AND s.user_id = ?
     WHERE p.status != 'removed' ORDER BY s.created_at DESC LIMIT 100`,
    userId,
  );

const STOP = new Set(
  `a an and any are as at be bought buy can cheap condition display for free from good great have i in is it like
   looking me my need new of old on one or sale sell selling size some someone that the to used very want
   wanted wanting with within year years`.split(/\s+/),
);
export const keywords = (s) =>
  new Set(
    (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
      .filter((w) => w.length > 1 && !STOP.has(w))
      .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)),
  );

/**
 * Pairs a sale post with wanted posts and vice versa: same category, at least one
 * shared title word, ranked by overlap, then by whether the price fits the budget.
 */
export function findMatches(post, limit = 4) {
  const mine = keywords(post.title);
  if (!mine.size) return [];
  const candidates = all(
    `SELECT ${CARD} ${FROM} WHERE p.status = 'active' AND p.type = ? AND p.category = ? AND p.user_id != ?
     ORDER BY p.created_at DESC LIMIT 500`,
    post.type === 'sell' ? 'want' : 'sell', post.category, post.user_id,
  );
  return candidates
    .map((c) => {
      const theirs = keywords(c.title);
      const shared = [...mine].filter((w) => theirs.has(w)).length;
      const [sale, want] = post.type === 'sell' ? [post, c] : [c, post];
      const fits = want.price_cents == null || sale.price_cents <= want.price_cents;
      return { c, shared, score: shared * 2 + (fits ? 1 : 0) };
    })
    .filter((m) => m.shared > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((m) => m.c);
}
