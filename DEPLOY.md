# Putting the site online

You need a domain name, and an account with an email-sending service. That service gives you an SMTP login, and DNS records (SPF and DKIM) to add at your domain.

Combine the SMTP login into one `SMTP_URL`:

- port 465: `smtps://USER:PASSWORD@HOST:465`
- port 587: `smtp://USER:PASSWORD@HOST:587?requireTLS=true`

Percent-encode special characters in the user and password (`@` becomes `%40`, `/` becomes `%2F`, `#` becomes `%23`). Treat this value as a password.

## Option A: Render (no server to look after)

This costs money: free Render services have no disk and block SMTP. Check the current price before you confirm.

1. In Render, choose **New → Blueprint** and connect this repository. It reads `render.yaml`.
2. Enter `SMTP_URL` and `MAIL_FROM` when asked, then create it.
3. When it is live, open the `onrender.com` address, sign up, and check that the email arrives.
4. Add your domain under the service's **Settings → Custom Domains**, then set `SITE_URL` to `https://yourdomain.com` under **Environment**. Until then, emailed links use the `onrender.com` address.
5. Make yourself admin (below).

Deploys cause a short interruption, because the disk can only be attached to one running copy.

## Option B: your own server

Any Linux server with Docker. Point your domain's DNS at it and open ports 80 and 443.

```bash
cp .env.example .env    # then edit .env
docker compose up -d --build
```

HTTPS certificates are automatic. To update later: `git pull`, then the second command again.

## Other hosts

Use the `Dockerfile`, mount a permanent disk at `/data`, use `/healthz` as the health check, run exactly one copy, and set `SITE_URL`, `SMTP_URL`, `MAIL_FROM` and `TRUST_PROXY=1`. Check that the plan allows outgoing SMTP; Railway, for example, only allows it on Pro and above.

## Make yourself admin

Sign up on the site first. Then run this in Render's **Shell** tab:

```bash
npm run admin -- make-admin you@example.com
```

or on your own server:

```bash
docker compose exec app npm run admin -- make-admin you@example.com
```

Open **Admin** on the site. It shows the IP address the site sees for you. Compare it with a "what is my IP" site: if they differ, everyone may be sharing one login limit, so fix `TRUST_PROXY` or `CLIENT_IP_HEADER` before launch.

## Backups

On the **Admin** page, download a backup regularly and keep it somewhere other than the host. It contains private messages, email addresses and hashed passwords, so store it securely.

On your own server you can also schedule this:

```bash
docker compose exec -T app npm run -s backup -- - > backup.tar.gz
```

To restore on your own server:

```bash
docker compose stop app
docker compose run --rm -T app npm run -s restore < backup.tar.gz
docker compose start app
```

The backup is checked first. The data it replaces is moved to a `replaced-...` folder on the same disk, not deleted. Everyone has to log in again afterwards.

These restore steps don't cover Render, where the site can't be stopped while its disk stays attached. See Render's disk documentation for its own restore options.
