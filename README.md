# Haves & Wants

A classifieds board with two kinds of posts: sellers list items **for sale**, buyers post what they **want**. Each post shows matches from the other side.

## Run it

Needs Node 22.13 or newer.

```bash
npm install
npm run seed   # optional sample posts, local use only
npm start      # http://localhost:3000
```

The sample accounts (`maya@example.com`, `daniel@example.com`, `priya@example.com`) share the password `demo1234`. Don't seed a public site.

## Settings (environment variables)

| Name | Default | Purpose |
| --- | --- | --- |
| `SITE_NAME` | Haves & Wants | Name in the header and page titles |
| `CURRENCY` | `$` | Symbol before prices |
| `PORT` | 3000 | |
| `DATA_DIR` | `data` | Holds the SQLite database and photos. Back this up. |
| `TRUST_PROXY` | 0 | Set to `1` behind one reverse proxy, so HTTPS and visitor IPs are recognised |

Categories are listed in `config.js`.

## Admin

```bash
npm run admin -- make-admin someone@example.com
npm run admin -- set-password someone@example.com 'a new password'
```

Admins get a **Reports** page where they can dismiss reports or remove posts.

## Deploying

Use a host with a persistent disk, point `DATA_DIR` at it, serve over HTTPS, and run one instance (SQLite and the rate limits are per machine). The proxy must pass on the original `Host` header.

Not included: email verification, password-reset emails, email notifications and payments.

## Code

`server.js` routes · `posts.js` search, matching, photos · `auth.js` sessions and security checks · `views.js` HTML · `db.js` schema · `npm test` runs the tests
