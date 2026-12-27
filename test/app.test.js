import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'classifieds-'));
process.env.DATA_DIR = dir;
const { app } = await import('../server.js');
const { db, get, run } = await import('../db.js');
const { mailer } = await import('../mail.js');
const outbox = [];
mailer.deliver = async (m) => outbox.push(m);
const lastToken = () => /token=([a-f0-9]{64})/.exec(outbox.at(-1).text)[1];
let server, base;
before(() => new Promise((ok) => { server = app.listen(0, () => { base = `http://localhost:${server.address().port}`; ok(); }); }));
after(() => { server.close(); server.closeAllConnections(); db.close(); fs.rmSync(dir, { recursive: true }); });

function client() {
  let cookie = '';
  const go = async (url, opts = {}) => {
    const res = await fetch(base + url, { redirect: 'manual', ...opts, headers: { cookie, ...opts.headers } });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, to: res.headers.get('location'), type: res.headers.get('content-type'), text: await res.text() };
  };
  return {
    get: (url) => go(url),
    post: (url, data = {}, headers) => go(url, { method: 'POST', body: new URLSearchParams(data), headers }),
    form(url, data, files = []) {
      const body = new FormData();
      for (const [k, v] of Object.entries(data)) body.append(k, v);
      for (const f of files) body.append('photos', new Blob([f]), 'x.jpg');
      return go(url, { method: 'POST', body });
    },
  };
}
const signUp = async (name) => {
  const c = client();
  const r = await c.post('/register', { name, email: `${name}@example.com`, password: 'password1' });
  assert.equal(r.to, '/confirm-email');
  run('UPDATE users SET verified_at = 1 WHERE name = ?', name);
  return c;
};
const item = { type: 'sell', title: 'Red mountain bike', description: 'Barely used, stored indoors.', category: 'sports', price: '150.50', location: 'North' };

let ann, ben, cat, bike;

test('accounts: sign up, log out, log in, wrong password, duplicate email', async () => {
  [ann, ben, cat] = [await signUp('ann'), await signUp('ben'), await signUp('cat')];
  assert.equal((await client().post('/register', { name: 'ann2', email: 'ANN@example.com', password: 'password1' })).status, 400);
  assert.equal((await client().post('/login', { email: 'ann@example.com', password: 'nope' })).status, 400);
  assert.equal((await client().post('/login', { email: 'nobody@example.com', password: 'nope' })).status, 400);
  const c = client();
  assert.equal((await c.post('/login?next=//evil.example', { email: 'ann@example.com', password: 'password1' })).to, '/');
  assert.equal((await c.get('/my-posts')).status, 200);
  await c.post('/logout');
  assert.match((await c.get('/my-posts')).to, /^\/login/);
});

test('posting needs an account and valid details', async () => {
  assert.match((await client().form('/post', item)).to, /^\/login/);
  const bad = await ann.form('/post', { ...item, price: 'lots', title: '' });
  assert.equal(bad.status, 400);
  assert.match(bad.text, /Enter a number/);
  bike = (await ann.form('/post', item)).to;
  assert.match(bike, /^\/posts\/\d+$/);
  assert.match((await client().get(bike)).text, /\$150\.50/);
});

test('photos are re-encoded without metadata, and non-images are refused', async () => {
  const jpg = await sharp({ create: { width: 60, height: 40, channels: 3, background: 'red' } })
    .withExif({ IFD0: { Copyright: 'secret' } }).jpeg().toBuffer();
  const url = (await ann.form('/post', { ...item, title: 'Lamp', category: 'home' }, [jpg])).to;
  const src = /\/uploads\/[\w-]+\.webp/.exec((await ann.get(url)).text)[0];
  const out = Buffer.from(await (await fetch(base + src)).arrayBuffer());
  const meta = await sharp(out).metadata();
  assert.equal(meta.format, 'webp');
  assert.equal(meta.exif, undefined);

  const photoId = get('SELECT id FROM photos').id;
  await ann.form(`${url}/edit`, { ...item, title: 'Lamp', category: 'home', remove: photoId });
  assert.equal((await fetch(base + src)).status, 404);

  const refused = await ann.form('/post', { ...item, title: 'Not a photo' }, ['<script>alert(1)</script>']);
  assert.equal(refused.status, 400);
  assert.match(refused.text, /readable photo/);
  assert.equal((await ann.form('/post', item, Array(7).fill(jpg))).status, 400);
});

test('a want is matched with sale posts, both ways', async () => {
  const want = (await ben.form('/post', { ...item, type: 'want', title: 'Looking for mountain bikes', price: '' })).to;
  const wantPage = (await ben.get(want)).text;
  assert.match(wantPage, /Open budget/);
  assert.match(wantPage, new RegExp(`href="${bike}"`));
  assert.match((await ann.get(bike)).text, new RegExp(`href="${want}"`));
});

test('search and filters', async () => {
  const has = async (q) => (await client().get(`/?${q}`)).text.includes('Red mountain bike');
  assert.equal(await has('q=mountain+red'), true);
  assert.equal(await has('q=%25'), false);
  assert.equal(await has('type=want'), false);
  assert.equal(await has('category=sports&max=200&min=100&location=nor'), true);
  assert.equal(await has('max=100'), false);
  assert.equal((await client().get('/?q=a&q=b&category=constructor&sort=toString&page=-4')).status, 200);
});

test('only the owner can edit, close or delete', async () => {
  assert.equal((await ben.form(`${bike}/edit`, { ...item, title: 'Hacked' })).status, 403);
  assert.equal((await ben.post(`${bike}/status`, { status: 'closed' })).status, 403);
  assert.equal((await ben.post(`${bike}/delete`)).status, 403);
  assert.match((await ann.get(bike)).text, /Red mountain bike/);
});

test('messages are private to the two people', async () => {
  const thread = (await ben.post(`${bike}/contact`, { body: 'Is it available?' })).to;
  assert.match(thread, /^\/messages\/\d+$/);
  assert.match((await ann.get('/')).text, /1 unread/);
  assert.match((await ann.get(thread)).text, /Is it available\?/);
  assert.doesNotMatch((await ann.get('/')).text, /1 unread/);
  assert.equal((await ann.post(thread, { body: 'Yes' })).status, 303);
  assert.equal((await cat.get(thread)).status, 404);
  assert.equal((await cat.post(thread, { body: 'hi' })).status, 404);
  assert.equal((await ann.post(`${bike}/contact`, { body: 'me' })).status, 400);
});

test('user text is escaped and cross-site posts are blocked', async () => {
  const url = (await ann.form('/post', { ...item, title: '<img src=x onerror=1>', category: 'other' })).to;
  assert.doesNotMatch((await ann.get(url)).text, /<img src=x/);
  assert.equal((await ann.post(`${url}/delete`, {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await ann.get(url)).status, 200);
});

test('saving, reporting and admin removal', async () => {
  await cat.post(`${bike}/save`);
  assert.match((await cat.get('/saved')).text, /Red mountain bike/);
  await cat.post(`${bike}/report`, { reason: 'Looks stolen' });
  assert.equal((await cat.get('/admin')).status, 404);
  run(`UPDATE users SET is_admin = 1 WHERE name = 'cat'`);
  assert.match((await cat.get('/admin')).text, /Looks stolen/);
  assert.equal((await cat.post(`${bike}/delete`)).to, '/admin');
  assert.equal((await ann.get(bike)).status, 404);
  assert.doesNotMatch((await cat.get('/admin')).text, /Looks stolen/);
  assert.match((await ben.get('/messages')).text, /Red mountain bike/);
});

test('email must be confirmed before posting or messaging', async () => {
  const c = client();
  await c.post('/register', { name: 'dee', email: 'typo@example.com', password: 'password1' });
  assert.equal(outbox.at(-1).to, 'typo@example.com');
  const typoToken = lastToken();
  assert.equal((await c.get('/post')).to, '/confirm-email');
  assert.equal((await c.form('/post', item)).to, '/confirm-email');
  const want = `/posts/${get(`SELECT id FROM posts WHERE type = 'want'`).id}`;
  assert.equal((await c.post(`${want}/contact`, { body: 'hi' })).to, '/confirm-email');

  assert.equal((await c.post('/confirm-email/send', { email: 'typo@example.com' })).status, 400, 'resend cooldown');
  assert.equal((await c.post('/confirm-email/send', { email: 'ann@example.com' })).status, 400, 'address in use');
  assert.equal((await c.post('/confirm-email/send', { email: 'dee@example.com' })).status, 200);
  assert.equal(outbox.at(-1).to, 'dee@example.com');
  assert.equal((await c.post('/confirm-email', { token: typoToken })).status, 400, 'old address link is dead');

  const token = lastToken();
  await client().get(`/confirm-email?token=${token}`);
  assert.equal((await c.get('/post')).to, '/confirm-email', 'opening the link alone does not confirm');
  assert.equal((await client().post('/reset-password', { token, password: 'password9' })).status, 400, 'wrong kind of link');
  assert.equal((await client().post('/confirm-email', { token })).status, 200);
  assert.equal((await client().post('/confirm-email', { token })).status, 400, 'single use');
  assert.equal((await c.get('/post')).status, 200);
});

test('password reset', async () => {
  const sent = outbox.length;
  const unknown = await client().post('/forgot-password', { email: 'nobody@example.com' });
  assert.equal(outbox.length, sent);
  const known = await client().post('/forgot-password', { email: 'ben@example.com' });
  assert.equal(unknown.text.replace('nobody@', 'ben@'), known.text);
  assert.equal(outbox.length, sent + 1);
  assert.match(outbox.at(-1).text, /http:\/\/localhost:3000\/reset-password/);
  await client().post('/forgot-password', { email: 'ben@example.com' });
  assert.equal(outbox.length, sent + 1, 'cooldown');

  const token = lastToken();
  const c = client();
  assert.match((await c.get(`/reset-password?token=${token}`)).text, /Choose a new password/);
  assert.equal((await c.post('/reset-password', { token, password: 'short' })).status, 400);
  assert.equal((await c.post('/reset-password', { token, password: 'brand new pass' })).to, '/');
  assert.equal((await c.get('/my-posts')).status, 200);
  assert.match((await ben.get('/my-posts')).to, /^\/login/, 'old sessions end');
  assert.equal((await client().post('/reset-password', { token, password: 'another pass' })).status, 400, 'single use');
  assert.equal((await client().post('/login', { email: 'ben@example.com', password: 'password1' })).status, 400);
  assert.equal((await client().post('/login', { email: 'ben@example.com', password: 'brand new pass' })).status, 303);

  await client().post('/forgot-password', { email: 'ann@example.com' });
  run('UPDATE email_tokens SET expires_at = 1');
  assert.equal((await client().post('/reset-password', { token: lastToken(), password: 'password9' })).status, 400, 'expired');
});

test('health check and admin backup', async () => {
  assert.equal((await client().get('/healthz')).text, 'ok');
  assert.equal((await ann.post('/admin/backup', { password: 'password1' })).status, 404);
  assert.equal((await cat.post('/admin/backup', { password: 'wrong' })).status, 400);
  const { backupName, writeBackup } = await import('../backup.js');
  assert.match(backupName(), /^classifieds-[\d-]+\.tar\.gz$/);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-'));
  await writeBackup(fs.createWriteStream(path.join(out, 'b.tar.gz')));
  execFileSync('tar', ['-xzf', path.join(out, 'b.tar.gz'), '-C', out]);
  const copy = new DatabaseSync(path.join(out, 'app.db'));
  assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM users').get().n, get('SELECT COUNT(*) AS n FROM users').n);
  assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
  copy.close();
  assert.ok(fs.existsSync(path.join(out, 'uploads')));
  fs.rmSync(out, { recursive: true });
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('backup-')), []);
});
