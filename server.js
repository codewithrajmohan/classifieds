import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';
import multer from 'multer';
import * as auth from './auth.js';
import { backupName, writeBackup } from './backup.js';
import { dropLinks, findLink, sendLink, useLink } from './account-emails.js';
import { CATEGORIES, config, mailProblems } from './config.js';
import { all, db, get, run, transaction, uploadDir } from './db.js';
import * as posts from './posts.js';
import * as views from './views.js';

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);
app.set('query parser', 'simple');

const fail = (status, message) => Object.assign(new Error(message), { status });
const page = (req, res, title, body, extra) =>
  res.send(views.layout({ user: req.user, title, body, path: req.path, ...extra }));
const str = (v) => (typeof v === 'string' ? v.trim() : '');

app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
  });
  next();
});
app.get('/healthz', (req, res) => {
  get('SELECT 1');
  res.set('Cache-Control', 'no-store').send('ok');
});
app.use('/uploads', express.static(uploadDir, { immutable: true, maxAge: '365d', index: false }));
app.use(express.static(path.join(import.meta.dirname, 'public'), { index: false, maxAge: '1h' }));
app.use((req, res, next) => (res.set('Cache-Control', 'private, no-cache'), next()));
app.use(auth.sameOrigin, express.urlencoded({ extended: false, limit: '50kb' }), auth.loadUser);

const { requireUser, requireVerified, requireAdmin, rateLimit } = auth;

// ---- Browse -------------------------------------------------------------
app.get('/', (req, res) => {
  const filters = posts.parseFilters(req.query);
  const title = filters.q || CATEGORIES.find((c) => c.id === filters.category)?.name;
  page(req, res, title, views.browse({ filters, result: posts.searchPosts(filters), user: req.user }), { q: filters.q });
});

// ---- Accounts -----------------------------------------------------------
for (const mode of ['login', 'register'])
  app.get(`/${mode}`, (req, res) => {
    const next = auth.safeNext(req.query.next);
    if (req.user) return res.redirect(next);
    page(req, res, mode === 'login' ? 'Log in' : 'Sign up', views.authForm({ mode, next }));
  });

const isEmail = (s) => s.length <= 200 && /^[^\s@<>,;:"()]+@[^\s@<>,;:"()]+\.[^\s@<>,;:"()]+$/.test(s);

app.post('/register', rateLimit(20, 60), async (req, res) => {
  const next = auth.safeNext(req.query.next);
  const values = { name: str(req.body?.name), email: str(req.body?.email).toLowerCase() };
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  let error;
  if (values.name.length < 2 || values.name.length > 40) error = 'Use a display name of 2 to 40 characters.';
  else if (!isEmail(values.email)) error = 'Enter a valid email address.';
  else if (password.length < 8 || password.length > 200) error = 'Use a password of at least 8 characters.';
  if (!error) {
    const hash = await auth.hashPassword(password);
    const added = run(
      'INSERT INTO users (name, email, password, created_at) VALUES (?,?,?,?) ON CONFLICT (email) DO NOTHING',
      values.name, values.email, hash, Date.now(),
    );
    if (added.changes) {
      const id = Number(added.lastInsertRowid);
      auth.startSession(req, res, id);
      sendLink('verify', { id, email: values.email });
      return res.redirect(303, '/confirm-email');
    }
    error = 'That email already has an account. Try logging in.';
  }
  res.status(400);
  page(req, res, 'Sign up', views.authForm({ mode: 'register', values, error, next }));
});

app.post('/login', rateLimit(15, 15), async (req, res) => {
  const next = auth.safeNext(req.query.next);
  const email = str(req.body?.email);
  const user = get('SELECT id, password FROM users WHERE email = ?', email);
  if (await auth.verifyPassword(String(req.body?.password ?? '').slice(0, 200), user?.password)) {
    auth.startSession(req, res, user.id);
    return res.redirect(303, next);
  }
  res.status(400);
  page(req, res, 'Log in', views.authForm({ mode: 'login', values: { email }, error: 'Email or password is incorrect.', next }));
});

app.post('/logout', (req, res) => {
  auth.endSession(req, res);
  res.redirect(303, '/');
});

// Emailed links open a page with a button instead of acting straight away,
// because mail scanners open links and would use them up.
app.get('/confirm-email', (req, res) => {
  const { token } = req.query;
  if (token !== undefined) return page(req, res, 'Confirm email', views.confirmLink({ token, account: findLink('verify', token), user: req.user }));
  requireUser(req, res, () => (req.user.verified_at ? res.redirect('/') : page(req, res, 'Confirm your email', views.confirmPending({ user: req.user }))));
});
app.post('/confirm-email', (req, res) => {
  const account = useLink('verify', req.body?.token);
  if (!account) {
    res.status(400);
    return page(req, res, 'Confirm email', views.confirmLink({ user: req.user }));
  }
  run('UPDATE users SET verified_at = ? WHERE id = ?', Date.now(), account.id);
  if (req.user?.id === account.id) req.user.verified_at = Date.now();
  page(req, res, 'Email confirmed', views.confirmDone({ user: req.user }));
});
// Resends the link, optionally to a corrected address.
app.post('/confirm-email/send', requireUser, rateLimit(10, 60), (req, res) => {
  const { user } = req;
  if (user.verified_at) return res.redirect(303, '/');
  const email = str(req.body?.email).toLowerCase();
  let error;
  if (!isEmail(email)) error = 'Enter a valid email address.';
  else if (email !== user.email.toLowerCase()) {
    if (get('SELECT 1 FROM users WHERE email = ?', email)) error = 'That email already has an account.';
    else {
      run('UPDATE users SET email = ? WHERE id = ?', email, user.id);
      dropLinks(user.id); // links sent to the old address must not confirm the new one
      user.email = email;
    }
  }
  if (!error && !sendLink('verify', user)) error = 'We just sent one. Please wait a minute before asking again.';
  if (error) res.status(400);
  page(req, res, 'Confirm your email', views.confirmPending({ user, error, email, sent: !error }));
});

app.get('/forgot-password', (req, res) => page(req, res, 'Forgot password', views.forgotPassword({})));
app.post('/forgot-password', rateLimit(8, 15), (req, res) => {
  const email = str(req.body?.email);
  const user = get('SELECT id, email FROM users WHERE email = ?', email);
  if (user) sendLink('reset', user);
  // The same answer either way, so this can't be used to look up who has an account.
  page(req, res, 'Check your email', views.forgotPassword({ sentTo: email }));
});

app.get('/reset-password', (req, res) => {
  const { token } = req.query;
  page(req, res, 'New password', views.resetPassword({ token, account: findLink('reset', token) }));
});
app.post('/reset-password', rateLimit(20, 15), async (req, res) => {
  const { token, password } = req.body ?? {};
  const account = findLink('reset', token);
  const badPassword = typeof password !== 'string' || password.length < 8 || password.length > 200;
  const hash = account && !badPassword && (await auth.hashPassword(password));
  if (!hash || !useLink('reset', token)) {
    res.status(400);
    return page(req, res, 'New password', views.resetPassword({ token, account: hash ? undefined : account, error: 'Use a password of at least 8 characters.' }));
  }
  // Opening the emailed link also proves they own the address.
  transaction(() => {
    run('UPDATE users SET password = ?, verified_at = COALESCE(verified_at, ?) WHERE id = ?', hash, Date.now(), account.id);
    run('DELETE FROM sessions WHERE user_id = ?', account.id);
    dropLinks(account.id);
  });
  auth.startSession(req, res, account.id);
  res.redirect(303, '/');
});

app.get('/users/:id', (req, res) => {
  const user = /^\d{1,15}$/.test(req.params.id) && get('SELECT id, name, created_at FROM users WHERE id = ?', Number(req.params.id));
  if (!user) throw fail(404);
  page(req, res, user.name, views.listPage({
    title: user.name, sub: `Joined ${views.ago(user.created_at)}`, posts: posts.activePostsByUser(user.id), empty: 'No active posts right now.',
  }));
});

// ---- Creating and editing posts -----------------------------------------
const receive = multer({
  storage: multer.memoryStorage(),
  limits: { files: config.maxPhotos, fileSize: config.maxPhotoBytes, fields: 40, fieldSize: 40_000 },
}).array('photos', config.maxPhotos);

/** Parses the form; photo problems are reported beside the form instead of on an error page. */
const upload = (req, res, next) =>
  receive(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') req.photoError = `Each photo can be up to ${config.maxPhotoBytes / 1024 / 1024} MB.`;
      else if (['LIMIT_FILE_COUNT', 'LIMIT_UNEXPECTED_FILE'].includes(err.code)) req.photoError = `Add up to ${config.maxPhotos} photos.`;
      else return next(fail(400, 'The form could not be read. Please try again.'));
      return next();
    }
    next(err);
  });

async function readPostForm(req, keptPhotos = 0) {
  const form = posts.parsePost(req.body ?? {});
  let photos = [];
  if (req.photoError) form.errors.photos = req.photoError;
  else if (keptPhotos + (req.files?.length ?? 0) > config.maxPhotos) form.errors.photos = `A post can have up to ${config.maxPhotos} photos.`;
  else if (!Object.keys(form.errors).length)
    try {
      photos = await posts.processPhotos(req.files ?? []);
    } catch {
      form.errors.photos = 'One of those files isn’t a readable photo. Use JPG, PNG or WebP.';
    }
  return { ...form, photos, ok: !Object.keys(form.errors).length };
}

app.get('/post', requireUser, requireVerified, (req, res) => {
  const last = get('SELECT location FROM posts WHERE user_id = ? ORDER BY id DESC LIMIT 1', req.user.id);
  const values = { type: req.query.type === 'want' ? 'want' : 'sell', title: str(req.query.title).slice(0, 100), location: last?.location };
  page(req, res, 'New post', views.postForm({ values }));
});

app.post('/post', requireUser, requireVerified, rateLimit(30, 60), upload, async (req, res) => {
  const form = await readPostForm(req);
  if (!form.ok) {
    res.status(400);
    return page(req, res, 'New post', views.postForm({ ...form, photos: [] }));
  }
  const id = posts.savePost(req.user.id, form);
  await posts.storePhotos(id, form.photos);
  res.redirect(303, `/posts/${id}`);
});

const findPost = (req, res, next) => {
  req.post = posts.getPost(req.params.id);
  next(req.post ? undefined : fail(404));
};
const ownPost = (req, res, next) => next(req.post.user_id === req.user.id ? undefined : fail(403, 'Only the person who posted this can change it.'));

app.get('/posts/:id', findPost, (req, res) => {
  const { post, user } = req;
  page(req, res, post.title, views.postPage({
    post,
    user,
    photos: posts.photosOf(post.id),
    matches: post.status === 'active' ? posts.findMatches(post) : [],
    saved: user && !!get('SELECT 1 FROM saves WHERE user_id = ? AND post_id = ?', user.id, post.id),
    reported: user && !!get('SELECT 1 FROM reports WHERE user_id = ? AND post_id = ?', user.id, post.id),
    conversationId: user && get('SELECT id FROM conversations WHERE post_id = ? AND starter_id = ?', post.id, user.id)?.id,
  }));
});

app.get('/posts/:id/edit', requireUser, findPost, ownPost, (req, res) => {
  const p = req.post;
  const values = { ...p, price: p.price_cents == null ? '' : String(p.price_cents / 100) };
  page(req, res, 'Edit post', views.postForm({ values, id: p.id, photos: posts.photosOf(p.id) }));
});

app.post('/posts/:id/edit', requireUser, findPost, ownPost, rateLimit(60, 60), upload, async (req, res) => {
  const { post } = req;
  const current = posts.photosOf(post.id);
  const chosen = new Set([req.body?.remove].flat().map(Number));
  const removed = current.filter((p) => chosen.has(p.id));
  const form = await readPostForm(req, current.length - removed.length);
  if (!form.ok) {
    res.status(400);
    return page(req, res, 'Edit post', views.postForm({ ...form, id: post.id, photos: current }));
  }
  posts.savePost(req.user.id, form, post.id);
  await posts.deletePhotos(removed);
  await posts.storePhotos(post.id, form.photos);
  res.redirect(303, `/posts/${post.id}`);
});

app.post('/posts/:id/status', requireUser, findPost, ownPost, (req, res) => {
  const status = req.body?.status === 'closed' ? 'closed' : 'active';
  run('UPDATE posts SET status = ?, updated_at = ? WHERE id = ?', status, Date.now(), req.post.id);
  res.redirect(303, '/my-posts');
});

app.post('/posts/:id/delete', requireUser, findPost, async (req, res) => {
  const own = req.post.user_id === req.user.id;
  if (!own && !req.user.is_admin) throw fail(403, 'Only the person who posted this can delete it.');
  await posts.removePost(req.post.id);
  res.redirect(303, own ? '/my-posts' : '/admin');
});

app.get('/my-posts', requireUser, (req, res) => {
  const mine = posts.postsByUser(req.user.id);
  for (const p of mine) p.matches = p.status === 'active' ? posts.findMatches(p).length : 0;
  page(req, res, 'My posts', views.myPosts({ posts: mine }));
});

// ---- Saving and reporting -----------------------------------------------
app.post('/posts/:id/save', requireUser, findPost, (req, res) => {
  const { changes } = run('DELETE FROM saves WHERE user_id = ? AND post_id = ?', req.user.id, req.post.id);
  if (!changes) run('INSERT INTO saves VALUES (?, ?, ?)', req.user.id, req.post.id, Date.now());
  res.redirect(303, `/posts/${req.post.id}`);
});

app.get('/saved', requireUser, (req, res) =>
  page(req, res, 'Saved', views.listPage({ title: 'Saved posts', posts: posts.savedPosts(req.user.id), empty: 'Posts you save will be kept here.' })));

app.post('/posts/:id/report', requireUser, rateLimit(20, 60), findPost, (req, res) => {
  const reason = str(req.body?.reason).slice(0, 500);
  if (!reason) throw fail(400, 'Please say what’s wrong with the post.');
  run('INSERT INTO reports (post_id, user_id, reason, created_at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING', req.post.id, req.user.id, reason, Date.now());
  res.redirect(303, `/posts/${req.post.id}`);
});

const adminPage = (req, res) => {
  const reports = all(
    `SELECT r.*, p.title, o.name AS owner, u.name AS reporter FROM reports r JOIN posts p ON p.id = r.post_id
     JOIN users o ON o.id = p.user_id JOIN users u ON u.id = r.user_id WHERE r.resolved = 0 ORDER BY r.created_at LIMIT 200`,
  );
  page(req, res, 'Admin', views.admin({ reports, ip: auth.clientIp(req), error: req.backupError }));
};
app.get('/admin', requireAdmin, adminPage);
// Asks for the password again, since the file holds everyone's private data.
app.post('/admin/backup', requireAdmin, rateLimit(10, 15), async (req, res) => {
  const { password } = get('SELECT password FROM users WHERE id = ?', req.user.id);
  if (!(await auth.verifyPassword(String(req.body?.password ?? '').slice(0, 200), password))) {
    req.backupError = 'That password is incorrect.';
    return adminPage(req, res.status(400));
  }
  res.attachment(backupName()).type('application/gzip');
  try {
    await writeBackup(res);
  } catch (err) {
    console.error('Backup failed:', err.message);
    if (res.headersSent) return res.destroy(); // shows up as a failed download
    res.removeHeader('Content-Disposition');
    throw err;
  }
});
app.post('/admin/reports/:id/dismiss', requireAdmin, (req, res) => {
  run('UPDATE reports SET resolved = 1 WHERE id = ?', Number(req.params.id) || 0);
  res.redirect(303, '/admin');
});

// ---- Messages -----------------------------------------------------------
const messageLimit = rateLimit(100, 60);
function readMessage(req) {
  const body = str(req.body?.body);
  if (!body || body.length > 2000) throw fail(400, 'Messages need between 1 and 2,000 characters.');
  return body;
}
function addMessage(conversationId, senderId, body) {
  const now = Date.now();
  run('INSERT INTO messages (conversation_id, sender_id, body, created_at) VALUES (?,?,?,?)', conversationId, senderId, body, now);
  run('UPDATE conversations SET updated_at = ? WHERE id = ?', now, conversationId);
}

app.post('/posts/:id/contact', requireUser, requireVerified, messageLimit, findPost, (req, res) => {
  const { post, user } = req;
  if (post.user_id === user.id) throw fail(400, 'This is your own post.');
  if (post.status !== 'active') throw fail(400, 'This post is closed.');
  const body = readMessage(req);
  const id = transaction(() => {
    run('INSERT INTO conversations (post_id, starter_id, owner_id, updated_at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING', post.id, user.id, post.user_id, Date.now());
    const c = get('SELECT id FROM conversations WHERE post_id = ? AND starter_id = ?', post.id, user.id);
    addMessage(c.id, user.id, body);
    return c.id;
  });
  res.redirect(303, `/messages/${id}`);
});

const CONVERSATION = `SELECT c.*, p.title, p.status AS post_status, u.name AS other_name
  FROM conversations c JOIN posts p ON p.id = c.post_id
  JOIN users u ON u.id = CASE WHEN c.starter_id = ?1 THEN c.owner_id ELSE c.starter_id END
  WHERE ?1 IN (c.starter_id, c.owner_id)`;

app.get('/messages', requireUser, (req, res) => {
  const conversations = all(`${CONVERSATION} ORDER BY c.updated_at DESC LIMIT 200`, req.user.id);
  for (const c of conversations) {
    c.last_body = get('SELECT body FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1', c.id)?.body;
    c.unread = get('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND sender_id != ? AND read_at IS NULL', c.id, req.user.id).n;
  }
  page(req, res, 'Messages', views.inbox({ conversations }));
});

const findConversation = (req, res, next) => {
  req.conversation = get(`${CONVERSATION} AND c.id = ?2`, req.user.id, Number(req.params.id) || 0);
  next(req.conversation ? undefined : fail(404));
};

app.get('/messages/:id', requireUser, findConversation, (req, res) => {
  const { conversation, user } = req;
  const { changes } = run('UPDATE messages SET read_at = ? WHERE conversation_id = ? AND sender_id != ? AND read_at IS NULL', Date.now(), conversation.id, user.id);
  user.unread -= Number(changes);
  const messages = all('SELECT * FROM (SELECT * FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 200) ORDER BY id', conversation.id);
  page(req, res, conversation.other_name, views.thread({ conversation, messages, user }));
});

app.post('/messages/:id', requireUser, messageLimit, findConversation, (req, res) => {
  addMessage(req.conversation.id, req.user.id, readMessage(req));
  res.redirect(303, `/messages/${req.conversation.id}#reply`);
});

// ---- Errors -------------------------------------------------------------
app.use((req, res, next) => next(fail(404)));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error(err);
  res.status(status);
  page(req, res, 'Error', views.errorPage({ status, message: status === 500 ? 'Something went wrong on our side. Please try again.' : err.message }));
});

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const problems = mailProblems();
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  const server = app.listen(config.port, (err) => {
    if (err) throw err;
    console.log(`${config.siteName} is running at http://localhost:${config.port}`);
  });
  // Let requests in progress finish when the host stops or replaces this copy.
  const stop = () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 8000).unref();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
