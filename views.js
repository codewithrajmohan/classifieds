import fs from 'node:fs';
import path from 'node:path';
import { CATEGORIES, CONDITIONS, categoryById, config } from './config.js';

class Raw {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const render = (v) =>
  v == null || v === false || v === true ? '' : Array.isArray(v) ? v.map(render).join('') : v instanceof Raw ? v.s : esc(v);
/** Template tag that escapes every interpolated value unless it is itself html`...`. */
export const html = (parts, ...vals) => new Raw(parts.reduce((out, p, i) => out + render(vals[i - 1]) + p));

const icons = {};
for (const f of fs.readdirSync(path.join(import.meta.dirname, 'public/icons')).filter((f) => f.endsWith('.svg')))
  icons[f.slice(0, -4)] = new Raw(
    fs.readFileSync(path.join(import.meta.dirname, 'public/icons', f), 'utf8')
      .replace(/<!--.*?-->\s*/s, '')
      .replace('<svg', '<svg aria-hidden="true"'),
  );
const icon = (name) => icons[name];

const number = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
const amount = (cents) =>
  config.currency + (cents % 100 ? (cents / 100).toLocaleString('en', { minimumFractionDigits: 2 }) : number.format(cents / 100));
export function priceLabel(p) {
  if (p.type === 'want') return p.price_cents == null ? 'Open budget' : `Up to ${amount(p.price_cents)}`;
  return p.price_cents === 0 ? 'Free' : amount(p.price_cents);
}
const plural = (n, one, many = `${one}s`) => `${number.format(n)} ${n === 1 ? one : many}`;
export function ago(ms) {
  const min = Math.floor((Date.now() - ms) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 1440) return `${plural(Math.floor(min / 60), 'hour')} ago`;
  if (min < 43200) return `${plural(Math.floor(min / 1440), 'day')} ago`;
  return new Date(ms).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' });
}
const typeName = { sell: 'For sale', want: 'Wanted' };
const closedName = { sell: 'Sold', want: 'Found' };
const tag = (p) =>
  p.status === 'closed'
    ? html`<span class="tag closed">${closedName[p.type]}</span>`
    : html`<span class="tag ${p.type}">${typeName[p.type]}</span>`;

export function layout({ user, title, body, path: here = '', q = '' }) {
  const nav = (href, label, extra) =>
    html`<a href="${href}" ${here === href && html`aria-current="page"`}>${label}${extra}</a>`;
  return `<!doctype html>${html`<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title ? `${title} – ${config.siteName}` : `${config.siteName}: buy, sell and ask for what you need`}</title>
<link rel="icon" href="/favicon.svg">
<link rel="stylesheet" href="/style.css">
<script src="/app.js" defer></script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap">
  <a class="logo" href="/">${config.siteName}</a>
  <form class="find" action="/" role="search">
    <input type="search" name="q" value="${q}" placeholder="Search items and wants" aria-label="Search items and wants" maxlength="100">
    <button aria-label="Search">${icon('search')}</button>
  </form>
  <nav aria-label="Account">
    ${user
      ? html`${nav('/messages', 'Messages', user.unread > 0 && html` <b class="count" aria-label="${user.unread} unread">${user.unread}</b>`)}
        ${nav('/saved', 'Saved')}${nav('/my-posts', 'My posts')}
        ${user.is_admin ? nav('/admin', 'Admin') : ''}
        <form method="post" action="/logout"><button class="link">Log out</button></form>`
      : html`${nav('/login', 'Log in')}${nav('/register', 'Sign up')}`}
    <a class="btn small" href="/post">${icon('plus')}Post</a>
  </nav>
</div></header>
${user && !user.verified_at && here !== '/confirm-email' && here !== '/confirm-email/send' && html`<div class="notice"><div class="wrap">Confirm your email to post and send messages. <a href="/confirm-email">Confirm email</a></div></div>`}
<main id="main" class="wrap">${body}</main>
<footer><div class="wrap">Meet in a public place, check the item before you pay, and never share one-time passwords.</div></footer>
</body></html>`}`;
}

const card = (p) => html`<li><a class="card ${p.type} ${p.status}" href="/posts/${p.id}">
  ${p.photo
    ? html`<img src="/uploads/${p.photo}" alt="" loading="lazy">`
    : p.type === 'sell' && html`<span class="blank">${icon(categoryById[p.category].icon)}</span>`}
  <span class="card-body">
    ${tag(p)}
    <span class="card-title">${p.title}</span>
    ${p.type === 'want' && !p.photo && html`<span class="card-text">${p.description}</span>`}
    <strong class="price">${priceLabel(p)}</strong>
    <span class="meta">${p.location} · ${ago(p.created_at)}</span>
  </span></a></li>`;
const grid = (posts) => html`<ul class="grid">${posts.map(card)}</ul>`;

export function browse({ filters: f, result, user }) {
  const link = (change) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...f, page: 1, ...change }))
      if (v && !(k === 'sort' && v === 'new') && !(k === 'page' && v === 1)) q.set(k, v);
    const s = q.toString();
    return s ? `/?${s}` : '/';
  };
  const filtered = f.q || f.type || f.category || f.location || f.min || f.max;
  const cat = categoryById[f.category];
  const heading = f.q ? `Results for “${f.q}”` : cat ? cat.name : f.type ? { sell: 'For sale', want: 'Wanted' }[f.type] : 'Latest posts';
  return html`
  ${!filtered && f.page === 1 && html`<h1 class="sr">${config.siteName}</h1>
  <section class="sides">
    <a class="side sell" href="/post?type=sell"><h2>I have something to sell</h2>
      <p>Add photos and a price. Buyers who already asked for it show up as matches.</p><span class="btn">Post an item</span></a>
    <a class="side want" href="/post?type=want"><h2>I’m looking for something</h2>
      <p>Say what you need and your budget. Sellers who have it can message you.</p><span class="btn">Post a want</span></a>
  </section>`}
  <nav class="cats" aria-label="Categories">
    ${CATEGORIES.map((c) => html`<a href="${link({ category: f.category === c.id ? '' : c.id })}" ${f.category === c.id && html`aria-current="true"`}>${icon(c.icon)}${c.name}</a>`)}
  </nav>
  <div class="results-head">
    ${filtered ? html`<h1>${heading}</h1>` : html`<h2>${heading}</h2>`}
    <div class="tabs" role="group" aria-label="Post type">
      ${[['', 'All'], ['sell', 'For sale'], ['want', 'Wanted']].map(([t, label]) => html`<a href="${link({ type: t })}" ${f.type === t && html`aria-current="true"`}>${label}</a>`)}
    </div>
  </div>
  <form class="filters" action="/">
    ${['q', 'type', 'category'].map((k) => f[k] && html`<input type="hidden" name="${k}" value="${f[k]}">`)}
    <label>Location <input name="location" value="${f.location}" placeholder="Any area" maxlength="80"></label>
    <label>Min ${config.currency} <input class="num" name="min" value="${f.min}" inputmode="decimal"></label>
    <label>Max ${config.currency} <input class="num" name="max" value="${f.max}" inputmode="decimal"></label>
    <label>Sort <select name="sort">${[['new', 'Newest'], ['low', 'Price: low to high'], ['high', 'Price: high to low']].map(([v, l]) => html`<option value="${v}" ${f.sort === v && 'selected'}>${l}</option>`)}</select></label>
    <button class="btn quiet small">Apply</button>
    ${filtered && html`<a href="/">Clear all</a>`}
    <span class="meta total">${plural(result.total, 'post')}</span>
  </form>
  ${result.posts.length
    ? grid(result.posts)
    : html`<div class="empty"><h2>${filtered ? 'Nothing here yet' : 'The board is empty'}</h2>
        <p>${filtered ? 'Post what you need and let sellers come to you.' : 'Be the first to post.'}</p>
        <a class="btn want" href="/post?type=want${f.q ? `&title=${encodeURIComponent(f.q)}` : ''}">Post a want</a></div>`}
  ${result.pages > 1 && html`<nav class="pages" aria-label="Pages">
    ${f.page > 1 && html`<a class="btn quiet" href="${link({ page: f.page - 1 })}">Previous</a>`}
    <span>Page ${f.page} of ${result.pages}</span>
    ${f.page < result.pages && html`<a class="btn quiet" href="${link({ page: f.page + 1 })}">Next</a>`}</nav>`}`;
}

export function postPage({ post: p, photos, matches, user, saved, conversationId, reported }) {
  const own = user?.id === p.user_id;
  const c = categoryById[p.category];
  const wantIt = p.type === 'sell';
  return html`<article class="post ${p.type}">
  <div class="post-main">
    ${photos.length > 0 && html`<div class="gallery">
      <a class="hero" href="/uploads/${photos[0].file}" target="_blank"><img id="hero" src="/uploads/${photos[0].file}" alt="Photo of ${p.title}"></a>
      ${photos.length > 1 && html`<div class="thumbs">${photos.map((ph, i) => html`<a href="/uploads/${ph.file}" target="_blank" ${i === 0 && html`aria-current="true"`}><img src="/uploads/${ph.file}" alt="Photo ${i + 1}"></a>`)}</div>`}
    </div>`}
    <div class="post-head">${tag(p)}<h1>${p.title}</h1></div>
    <p class="description">${p.description}</p>
    <dl class="facts">
      <div><dt>Category</dt><dd><a href="/?category=${c.id}">${c.name}</a></dd></div>
      ${p.condition && html`<div><dt>${wantIt ? 'Condition' : 'Minimum condition'}</dt><dd>${p.condition}</dd></div>`}
      <div><dt>Location</dt><dd>${p.location}</dd></div>
      <div><dt>Posted</dt><dd>${ago(p.created_at)}</dd></div>
    </dl>
  </div>
  <aside>
    <div class="panel">
      <p class="big-price">${priceLabel(p)}</p>
      ${p.negotiable && p.price_cents ? html`<p class="meta">Open to offers</p>` : ''}
      <p>${wantIt ? 'Sold by' : 'Wanted by'} <a href="/users/${p.user_id}">${p.user_name}</a><br>
        <span class="meta">Member since ${new Date(p.user_since).toLocaleDateString('en', { month: 'long', year: 'numeric' })}</span></p>
      ${own
        ? ownerActions(p)
        : p.status === 'closed'
          ? html`<p>This post is closed.</p>${conversationId && html`<a class="btn quiet" href="/messages/${conversationId}">Open conversation</a>`}`
          : html`${conversationId
              ? html`<a class="btn" href="/messages/${conversationId}">Continue conversation</a>`
              : user && !user.verified_at
                ? html`<a class="btn" href="/confirm-email">Confirm your email to message</a>`
              : user
                ? html`<form method="post" action="/posts/${p.id}/contact" class="stack">
                    <label for="msg">Message ${p.user_name}</label>
                    <textarea id="msg" name="body" rows="3" maxlength="2000" required>${wantIt ? 'Hi, is this still available?' : 'Hi, I have one of these. Are you still looking?'}</textarea>
                    <button class="btn">Send message</button></form>`
                : html`<a class="btn" href="/login?next=/posts/${p.id}">Log in to message</a>`}
            <form method="post" action="/posts/${p.id}/save"><button class="btn quiet ${saved && 'on'}">${icon('heart')}${saved ? 'Saved' : 'Save post'}</button></form>`}
    </div>
    ${!own && (reported
      ? html`<p class="meta">You reported this post. Thank you.</p>`
      : html`<details class="report"><summary>Report this post</summary>
        <form method="post" action="/posts/${p.id}/report" class="stack">
          <label for="reason">What’s wrong with it?</label>
          <textarea id="reason" name="reason" rows="2" maxlength="500" required></textarea>
          <button class="btn quiet small">Send report</button></form></details>`)}
    ${!own && user?.is_admin ? html`<form method="post" action="/posts/${p.id}/delete" data-confirm="Remove this post for everyone?"><button class="btn danger small">Remove as admin</button></form>` : ''}
  </aside>
  </article>
  ${p.status === 'active' && (matches.length > 0 || own) && html`<section class="matches">
    <h2>${wantIt ? 'People looking for this' : 'For sale now that may fit'}</h2>
    ${matches.length ? grid(matches) : html`<p class="meta">No matches yet. New ones will appear here as people post.</p>`}</section>`}`;
}

const ownerActions = (p) => html`<div class="stack">
  <a class="btn quiet" href="/posts/${p.id}/edit">Edit</a>
  <form method="post" action="/posts/${p.id}/status"><input type="hidden" name="status" value="${p.status === 'active' ? 'closed' : 'active'}">
    <button class="btn quiet">${p.status === 'active' ? `Mark as ${closedName[p.type].toLowerCase()}` : 'Post again'}</button></form>
  <form method="post" action="/posts/${p.id}/delete" data-confirm="Delete this post? This can’t be undone."><button class="btn danger">Delete</button></form></div>`;

const field = (name, label, control, errors, hint) => html`<div class="field">
  <label for="${name}">${label}</label>${hint && html`<span class="hint" id="${name}-hint">${hint}</span>`}${control}
  ${errors[name] && html`<span class="error" id="${name}-error">${errors[name]}</span>`}</div>`;
const invalid = (errors, name) => errors[name] && html`aria-invalid="true" aria-describedby="${name}-error"`;

export function postForm({ values: v, errors = {}, id, photos = [] }) {
  return html`<form class="form post-form" method="post" action="${id ? `/posts/${id}/edit` : '/post'}" enctype="multipart/form-data">
  <h1>${id ? 'Edit post' : 'New post'}</h1>
  ${errors.form && html`<p class="error box" role="alert">${errors.form}</p>`}
  ${Object.keys(errors).some((k) => k !== 'form') && html`<p class="error box" role="alert">Some details need fixing. ${!errors.photos && 'If you added photos, please choose them again.'}</p>`}
  <fieldset class="type"><legend>What kind of post is this?</legend>
    <label class="sell"><input type="radio" name="type" value="sell" ${v.type !== 'want' && 'checked'}><span><b>For sale</b>I have something to sell or give away</span></label>
    <label class="want"><input type="radio" name="type" value="want" ${v.type === 'want' && 'checked'}><span><b>Wanted</b>I’m looking to buy something</span></label>
  </fieldset>
  ${field('title', 'Title', html`<input id="title" name="title" value="${v.title}" required minlength="3" maxlength="100" ${invalid(errors, 'title')}>`, errors, 'Name the item. Matching uses the words in your title.')}
  ${field('category', 'Category', html`<select id="category" name="category" required ${invalid(errors, 'category')}><option value="">Choose one</option>${CATEGORIES.map((c) => html`<option value="${c.id}" ${v.category === c.id && 'selected'}>${c.name}</option>`)}</select>`, errors)}
  ${field('description', 'Description', html`<textarea id="description" name="description" rows="6" required minlength="10" maxlength="5000" ${invalid(errors, 'description')}>${v.description}</textarea>`, errors)}
  <div class="pair">
    ${field('price', html`<span class="if-sell">Price (${config.currency})</span><span class="if-want">Highest budget (${config.currency})</span>`, html`<input id="price" name="price" value="${v.price}" inputmode="decimal" ${invalid(errors, 'price')}>`, errors, html`<span class="if-sell">Enter 0 if it’s free</span><span class="if-want">Leave blank if you’re open</span>`)}
    ${field('condition', html`<span class="if-sell">Condition</span><span class="if-want">Minimum condition</span>`, html`<select id="condition" name="condition"><option value="">Not specified</option>${CONDITIONS.map((c) => html`<option ${v.condition === c && 'selected'}>${c}</option>`)}</select>`, errors, 'Optional')}
  </div>
  <label class="check"><input type="checkbox" name="negotiable" value="1" ${v.negotiable ? 'checked' : ''}> Open to offers</label>
  ${field('location', 'Location', html`<input id="location" name="location" value="${v.location}" required maxlength="80" ${invalid(errors, 'location')}>`, errors, 'An area or neighbourhood, not your full address')}
  ${photos.length > 0 && html`<fieldset class="existing"><legend>Current photos</legend>${photos.map((p, i) => html`<label><img src="/uploads/${p.file}" alt="Photo ${i + 1}"><span><input type="checkbox" name="remove" value="${p.id}"> Remove</span></label>`)}</fieldset>`}
  ${field('photos', photos.length ? 'Add photos' : 'Photos', html`<input id="photos" type="file" name="photos" accept="image/jpeg,image/png,image/webp" multiple data-max="${config.maxPhotos}" ${invalid(errors, 'photos')}><div id="previews" class="thumbs"></div>`, errors, `Up to ${config.maxPhotos}. Location data is removed from photos.`)}
  <button class="btn">${id ? 'Save changes' : 'Publish post'}</button></form>`;
}

export function authForm({ mode, values = {}, error, next }) {
  const signup = mode === 'register';
  const n = next && next !== '/' ? `?next=${encodeURIComponent(next)}` : '';
  return html`<form class="form narrow" method="post" action="/${mode}${n}">
  <h1>${signup ? 'Create your account' : 'Log in'}</h1>
  ${signup && html`<p>One account for both buying and selling.</p>`}
  ${error && html`<p class="error box" role="alert">${error}</p>`}
  ${signup && field('name', 'Display name', html`<input id="name" name="name" value="${values.name}" required minlength="2" maxlength="40" autocomplete="nickname">`, {}, 'Shown on your posts')}
  ${field('email', 'Email', html`<input id="email" type="email" name="email" value="${values.email}" required maxlength="200" autocomplete="email">`, {}, signup && 'Never shown to other people')}
  ${field('password', 'Password', html`<input id="password" type="password" name="password" required ${signup && html`minlength="8"`} maxlength="200" autocomplete="${signup ? 'new-password' : 'current-password'}">`, {}, signup && 'At least 8 characters')}
  <button class="btn">${signup ? 'Create account' : 'Log in'}</button>
  ${!signup && html`<p><a href="/forgot-password">Forgot your password?</a></p>`}
  <p>${signup ? html`Already have an account? <a href="/login${n}">Log in</a>` : html`New here? <a href="/register${n}">Create an account</a>`}</p></form>`;
}

const emailInput = (value) => html`<input id="email" type="email" name="email" value="${value}" required maxlength="200" autocomplete="email">`;

export const confirmPending = ({ user, error, email, sent }) => html`<form class="form narrow" method="post" action="/confirm-email/send">
  <h1>Confirm your email</h1>
  <p>${sent ? 'We sent a new link to' : 'We sent a link to'} <strong class="addr">${user.email}</strong>. Open it to start posting and messaging. If you can’t find it, check your spam folder.</p>
  ${error && html`<p class="error box" role="alert">${error}</p>`}
  ${field('email', 'Email', emailInput(email ?? user.email), {}, 'Wrong address? Correct it here')}
  <button class="btn quiet">Send a new link</button></form>`;

export const confirmLink = ({ token, account, user }) =>
  account
    ? html`<form class="form narrow" method="post" action="/confirm-email"><h1>Confirm your email</h1>
      <p>Is <strong class="addr">${account.email}</strong> your address?</p>
      <input type="hidden" name="token" value="${token}"><button class="btn">Confirm email</button></form>`
    : user?.verified_at
      ? confirmDone({ user })
      : html`<div class="form narrow"><h1>This link has expired</h1><p>It may have been used already, or replaced by a newer one.</p>
        <a class="btn" href="${user ? '/confirm-email' : '/login?next=/confirm-email'}">${user ? 'Get a new link' : 'Log in to continue'}</a></div>`;

export const confirmDone = ({ user }) => html`<div class="form narrow"><h1>Your email is confirmed</h1>
  <p>You can now post and send messages.</p>
  ${user ? html`<a class="btn" href="/post">Create a post</a><a href="/">Browse posts</a>` : html`<a class="btn" href="/login">Log in</a>`}</div>`;

export const forgotPassword = ({ sentTo }) =>
  sentTo
    ? html`<div class="form narrow"><h1>Check your email</h1>
      <p>If <strong class="addr">${sentTo}</strong> has an account, a link to choose a new password is on its way. It works for 1 hour.</p>
      <p>Nothing after a few minutes? Check your spam folder or <a href="/forgot-password">try again</a>.</p></div>`
    : html`<form class="form narrow" method="post" action="/forgot-password"><h1>Forgot your password?</h1>
      <p>Enter your email and we’ll send you a link to choose a new one.</p>
      ${field('email', 'Email', emailInput(''), {})}<button class="btn">Send link</button><p><a href="/login">Back to log in</a></p></form>`;

export const resetPassword = ({ token, account, error }) =>
  account
    ? html`<form class="form narrow" method="post" action="/reset-password"><h1>Choose a new password</h1>
      <p>For <strong class="addr">${account.email}</strong>. This logs you out on all other devices.</p>
      ${error && html`<p class="error box" role="alert">${error}</p>`}
      <input type="hidden" name="token" value="${token}">
      ${field('password', 'New password', html`<input id="password" type="password" name="password" required minlength="8" maxlength="200" autocomplete="new-password">`, {}, 'At least 8 characters')}
      <button class="btn">Save password</button></form>`
    : html`<div class="form narrow"><h1>This link has expired</h1><p>Reset links work once, for 1 hour.</p><a class="btn" href="/forgot-password">Get a new link</a></div>`;

export const listPage = ({ title, sub, posts, empty }) => html`<div class="results-head"><h1>${title}</h1></div>
  ${sub && html`<p class="meta">${sub}</p>`}
  ${posts.length ? grid(posts) : html`<div class="empty"><p>${empty}</p><a class="btn quiet" href="/">Browse posts</a></div>`}`;

export const myPosts = ({ posts }) => html`<div class="results-head"><h1>My posts</h1></div>
  ${posts.length
    ? html`<ul class="rows">${posts.map((p) => html`<li>
      <div><a class="row-title" href="/posts/${p.id}">${p.title}</a><div class="meta">${tag(p)} ${priceLabel(p)} · ${ago(p.created_at)}</div></div>
      ${p.matches > 0 && html`<a class="match-link" href="/posts/${p.id}">${plural(p.matches, 'match', 'matches')}</a>`}
      <a class="btn quiet small" href="/posts/${p.id}/edit">Edit</a>
      <form method="post" action="/posts/${p.id}/status"><input type="hidden" name="status" value="${p.status === 'active' ? 'closed' : 'active'}"><button class="btn quiet small">${p.status === 'active' ? `Mark as ${closedName[p.type].toLowerCase()}` : 'Post again'}</button></form></li>`)}</ul>`
    : html`<div class="empty"><p>You haven’t posted anything yet.</p><a class="btn" href="/post">Create a post</a></div>`}`;

export const inbox = ({ conversations }) => html`<div class="results-head"><h1>Messages</h1></div>
  ${conversations.length
    ? html`<ul class="rows">${conversations.map((c) => html`<li class="${c.unread > 0 && 'unread'}"><a class="conv" href="/messages/${c.id}">
      <span class="row-title">${c.other_name} ${c.unread > 0 && html`<b class="count">${c.unread}</b>`}</span>
      <span>${c.title}</span><span class="meta last">${c.last_body}</span></a><span class="meta">${ago(c.updated_at)}</span></li>`)}</ul>`
    : html`<div class="empty"><p>No messages yet. Open a post and write to the person behind it.</p><a class="btn quiet" href="/">Browse posts</a></div>`}`;

export const thread = ({ conversation: c, messages, user }) => html`<section class="thread">
  <p><a href="/messages">All messages</a></p>
  <h1>${c.other_name}</h1>
  <p>${c.post_status === 'removed' ? html`${c.title} <span class="meta">(post removed)</span>` : html`About <a href="/posts/${c.post_id}">${c.title}</a>`}</p>
  <ol class="bubbles">${messages.map((m) => html`<li class="${m.sender_id === user.id ? 'mine' : 'theirs'}"><span class="sr">${m.sender_id === user.id ? 'You' : c.other_name}:</span><p>${m.body}</p><span class="meta">${ago(m.created_at)}</span></li>`)}</ol>
  <form method="post" action="/messages/${c.id}" class="reply" id="reply"><label class="sr" for="body">Reply</label>
    <textarea id="body" name="body" rows="2" maxlength="2000" required placeholder="Write a reply"></textarea><button class="btn">Send</button></form></section>`;

export const admin = ({ reports, ip, error }) => html`<div class="results-head"><h1>Admin</h1></div>
  <h2 class="sub">Reports</h2>
  ${reports.length
    ? html`<ul class="rows">${reports.map((r) => html`<li><div><a class="row-title" href="/posts/${r.post_id}">${r.title}</a>
      <p>${r.reason}</p><span class="meta">Reported by ${r.reporter}, ${ago(r.created_at)}. Posted by ${r.owner}.</span></div>
      <form method="post" action="/admin/reports/${r.id}/dismiss"><button class="btn quiet small">Dismiss</button></form>
      <form method="post" action="/posts/${r.post_id}/delete" data-confirm="Remove this post for everyone?"><button class="btn danger small">Remove post</button></form></li>`)}</ul>`
    : html`<div class="empty"><p>No open reports.</p></div>`}
  <h2 class="sub">Backup</h2>
  <form class="panel backup" method="post" action="/admin/backup" data-stay>
    <p>Downloads all accounts, posts, messages and photos. Keep the file somewhere private.</p>
    ${error && html`<p class="error box" role="alert">${error}</p>`}
    ${field('password', 'Your password', html`<input id="password" type="password" name="password" required autocomplete="current-password">`, {})}
    <button class="btn quiet">Download backup</button></form>
  <p class="meta">The site sees your IP address as ${ip}. If that’s wrong, see “Make yourself admin” in DEPLOY.md.</p>`;

export const errorPage = ({ status, message }) => html`<div class="empty"><h1>${status === 404 ? 'Page not found' : 'That didn’t work'}</h1>
  <p>${status === 404 ? 'It may have been removed, or the link is wrong.' : message}</p><a class="btn quiet" href="/">Browse posts</a></div>`;
