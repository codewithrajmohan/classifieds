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
| `SITE_URL` | `http://localhost:PORT` | Public address, used in emailed links, e.g. `https://example.com` |
| `SMTP_URL` | none | Mail service login, e.g. `smtps://user:password@smtp.example.com:465`. Percent-encode special characters in the password. |
| `MAIL_FROM` | none | Sender your mail service allows, e.g. `Haves & Wants <hello@example.com>` |
| `CLIENT_IP_HEADER` | none | Header with the visitor's real IP, if the host doesn't use a single-proxy `X-Forwarded-For`. Only for headers the host always overwrites. |

`SMTP_URL`, `SITE_URL` and `MAIL_FROM` are all needed on a live site. Without `SMTP_URL`, emails are printed in the terminal instead of sent; with `NODE_ENV=production` the app refuses to start without it. Keep `SMTP_URL` secret and out of git.

Categories are listed in `config.js`.

## Admin

```bash
npm run admin -- make-admin someone@example.com
npm run admin -- set-password someone@example.com 'a new password'
```

Admins get an **Admin** page to handle reports, remove posts and download backups.

## Deploying

See [DEPLOY.md](DEPLOY.md) for step-by-step setup, admin access and backups.

People must confirm their email before posting or messaging.

Not included: email alerts for new messages, and payments.

## Code

`server.js` routes · `posts.js` search, matching, photos · `auth.js` sessions and security checks · `account-emails.js` single-use links · `mail.js` email text and sending · `views.js` HTML · `db.js` schema · `npm test` runs the tests
