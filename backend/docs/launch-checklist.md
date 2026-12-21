# Launch checklist

Go through this once, top to bottom, the first time you put the shop online. The server serves both the web app and the API from one address, so you need only one host and one domain. Details of every setting are in [runbook.md](runbook.md).

## 1. Pick a host

- **A small VPS** (any provider with Ubuntu 22.04 or 24.04, 1 GB RAM or more) is the simplest. It has a fixed public IP, which Brevo needs for its authorized IP list.
- A managed platform (Railway, Render, Fly.io) also works. You then need a managed MySQL 8 database, a persistent disk for `uploads/` and `backups/`, and a way to find the platform's outgoing IP for Brevo. These platforms often change that IP, so a VPS is easier for email.
- Decide the domain, for example `order.yourshop.ph`, and point its DNS **A record** at the server's IP.

## 2. Prepare the server (VPS)

1. Install Node 22, MySQL 8.4 (or use a managed database) and Caddy (or nginx) for HTTPS.
2. Create the database and a user that can only use it. Do not use `root`.
3. Create an app user, clone the repository, and run `npm ci --omit=dev` inside `backend/`.
4. Open only ports 22, 80 and 443 in the firewall. MySQL must not be open to the internet.

## 3. Settings (`backend/.env`, never committed)

| Setting | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `PORT` | `3000` (Caddy forwards to it) |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | your database; `DB_SSL=true` if the database is on another machine |
| `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` | remove it (the server refuses to start with it in production) |
| `JWT_ACCESS_SECRET` | a new random value, never the development one |
| `TRUST_PROXY` | `1` |
| `EMAIL_TRANSPORT` | `smtp`, with the Brevo `SMTP_*` settings and a verified `EMAIL_FROM` |
| `PAYMENT_SUCCESS_URL`, `PAYMENT_FAILURE_URL` | `https://your-domain/#/orders` |
| `XENDIT_SECRET_KEY`, `XENDIT_WEBHOOK_TOKEN` | **test** keys first, live keys only after step 6 |
| `BACKUP_ENCRYPTION_KEY` | 64 hex characters; keep a copy somewhere other than this server |
| `UPLOADS_DIR`, `BACKUP_DIR` | folders the app user can write, on a disk you back up |

## 4. HTTPS and running the app

Caddy example (`/etc/caddy/Caddyfile`). It gets and renews the certificate itself:

```
order.yourshop.ph {
    reverse_proxy 127.0.0.1:3000
}
```

Run the app under a process manager so it restarts after a crash or reboot. A minimal systemd unit:

```
[Unit]
Description=CTRL BREW
After=network.target mysql.service

[Service]
WorkingDirectory=/home/app/CTRL_BREW/backend
ExecStart=/usr/bin/node src/server.js
Restart=always
User=app
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

Then:

```
npm run migrate:latest
npm run create-owner
sudo systemctl enable --now ctrl-brew
```

Check `https://your-domain/api/v1/health` returns 200.

## 5. Email (Brevo)

- Add the server's public IP under **Security → Authorized IP addresses**.
- Verify the sending **domain** (SPF and DKIM records) so mail does not go to spam. A Gmail address works only for testing.
- Register a test customer and confirm the code arrives.

## 6. Payments (Xendit)

- In the Xendit dashboard, add the webhook `https://your-domain/api/v1/payments/webhooks/xendit` with the same verification token as `XENDIT_WEBHOOK_TOKEN`. A real domain fixes the "private or local IP" refusal you got from free tunnels.
- Pay a small GCash and Maya order in **test** mode and confirm the order turns Paid without opening the Orders page.
- Only then switch to the live keys, restart, and pay one real small order.

## 7. Set up the shop (as owner)

Opening hours, special days, shop location, categories, products with photos, rewards and promotions, staff accounts, FAQs. Nothing is pre-filled.

## 8. Backups

- Confirm a backup appears in `BACKUP_DIR` after `BACKUP_HOUR` (3 AM Manila by default).
- Copy `backups/` and `uploads/` to another machine or storage daily.
- Run the restore drill once, as described in [backup.md](backup.md).

## 9. Smoke test before opening

1. Register a customer on a phone, verify the email, order a drink with options, pay by cash.
2. As staff: confirm, prepare, mark ready, complete. Check the customer's order page and notification update.
3. Earn points, redeem a reward, scan the QR code as staff.
4. Online payment (small real amount), refund it from Business → Refunds.
5. Close the shop in Hours and confirm customers see "closed".
6. Sign out and back in on desktop and phone.

## 10. After launch

- Uptime monitor on `/api/v1/health`.
- Check `GET /owner/audit-logs?action=backup.failed` daily until an automatic alert exists.
- Tell staff to sign out from shared devices.
- Keep a written rollback plan: stop the app, restore the last backup, redeploy the previous version.

Known gaps listed in [runbook.md](runbook.md) section 9 still apply (push test needs the mobile app, separate database users for the audit log, an off-machine backup alert).
