# Production runbook

For the person who deploys and looks after the backend. Commands run in `backend/`.

## 1. Before the first deploy

| Item | What to do |
| --- | --- |
| Node and MySQL | Node 22 or later, MySQL 8.4. Create a database and a user that can only use it. |
| `.env` | Copy `.env.example`; never commit it. Set `NODE_ENV=production`. |
| Database | `DB_SSL=true`. The server refuses to start in production with `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true`. |
| Secrets | `JWT_ACCESS_SECRET`: a new random value (`node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`). Never reuse the development value. |
| Email | `EMAIL_TRANSPORT=log` is refused in production. Set `EMAIL_TRANSPORT=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` and `EMAIL_FROM` from your email service's SMTP page (any provider works). The sender address must be one the provider has verified for your domain. If a send fails, the customer sees "We could not send the email right now" (502 `EMAIL_UNAVAILABLE`) and the details are in the log. |
| Proxy | Behind one reverse proxy or load balancer set `TRUST_PROXY=1`, otherwise rate limits see only the proxy's address. Serve only over HTTPS. |
| CORS | `CORS_ORIGINS` lists only the owner dashboard's real address. |
| Backups | `BACKUP_ENCRYPTION_KEY` is required (see [backup.md](backup.md)). Keep the key off the server. |
| Payments | `XENDIT_SECRET_KEY`, `XENDIT_WEBHOOK_TOKEN`, `PAYMENT_SUCCESS_URL`, `PAYMENT_FAILURE_URL`. Use test keys until the real sandbox test passes. Point Xendit's webhook at `/api/v1/payments/webhooks/xendit` with the same token. |
| Push | `PUSH_WORKER_ENABLED=true` on exactly one running copy (see section 5). `EXPO_ACCESS_TOKEN` only if enhanced push security is on. |

## 2. Deploy and update

```bash
npm ci --omit=dev
npm run backup          # take a backup before changing the schema
npm run migrate:latest
npm start               # keep it running with a process manager (systemd, pm2, or a container restart policy)
```

Check `GET /api/v1/health`: 200 means the API and MySQL answer; 503 means the database is down.
Migrations that have run in production are never edited; write a new one. `migrate:rollback` drops data, so only with a fresh backup in hand.

## 3. First owner

`npm run create-owner` asks for name, email and a password of at least 12 characters. Then, as the owner, set the real values: operating hours (`PUT /settings/hours`), holidays and special hours (`PUT /settings/special-days/{date}`), shop coordinates (`PUT /settings/location`), categories, products, rewards. Nothing is seeded with real shop data.

## 4. Roles

- **Owner**: everything, including settings, catalog, refunds, promotions, customers, reviews, content, analytics and the audit log.
- **Staff**: the order queue, cash verification, reward QR scanning, viewing settings, and marking products sold out.
- **Customer**: their own account, orders, points, rewards, reviews and notifications.

There is no public sign-up for staff. The owner creates staff accounts with `POST /owner/staff` (password of at least 12 characters, handed over in person), and can list them, deactivate and reactivate them, and set a new password (`/owner/staff`). Deactivating or resetting a password ends the staff member's sessions at once.

## 5. Background jobs (inside the server process)

| Job | Runs | Flag |
| --- | --- | --- |
| Push sender and receipt check | sender every 5 seconds, receipts every 5 minutes (looks at pushes sent about 15 minutes ago) | `PUSH_WORKER_ENABLED` |
| Scheduled announcements | every 30 seconds | `PUSH_WORKER_ENABLED` |
| Daily backup | from `BACKUP_HOUR` Manila time | `BACKUP_ENABLED` |

The push and announcement jobs lock rows so two copies do not send twice, but run one copy of the server until you have a reason to run more. Rate-limit counters are kept in memory per copy, so with several copies the limits are per copy. The login delay (10 wrong passwords per email in 15 minutes locks that email for 15 minutes) is kept in MySQL and is shared.

## 6. Monitoring

- Uptime monitor on `/api/v1/health`.
- Every response carries `X-Request-Id`; the same id appears in the JSON logs (pino) and in the error body, so a customer's error can be found in the log.
- Owner `GET /owner/audit-logs?action=backup.failed` shows failed backups. There is no automatic alert yet; check it daily until one is added.
- Logs never contain passwords, tokens or codes.

## 7. Backups and restore

Photos uploaded by the owner live in `UPLOADS_DIR` (default `uploads/`); copy that folder with the database backups, because a database restore does not bring the photos back. See [backup.md](backup.md). Run the restore drill once on the production host before opening to customers, and keep a copy of the backups on another machine.

## 8. Common problems

| Symptom | Likely cause and fix |
| --- | --- |
| Server exits at start naming a setting | The production checks above; read the message. |
| Everyone gets 429 | `TRUST_PROXY` not set behind a proxy. |
| A customer gets `LOGIN_TEMPORARILY_LOCKED` | 10 wrong passwords; it lifts after 15 minutes (`retryAfterSeconds` in the error). |
| Online payment stays unpaid | Webhook not reaching the server or token mismatch; the order's payment can be checked against Xendit. Cash can be verified by staff meanwhile. |
| No push on a phone | Customer switched the category off, no push token registered, or the worker is off. The in-app notification is kept either way. |
| A migration fails halfway | Restore from the backup taken before deploy, fix the migration, redeploy. |

## 9. Known gaps to close before launch

Real Xendit sandbox and Expo tests, card payments, SMS (change mobile), off-machine backup copy and failure alert, separate database users so audit rows cannot be edited, holidays and special closures.
