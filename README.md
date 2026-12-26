# Top G Fog and Brew

Digital ordering and customer engagement system: customer and staff mobile apps, an owner web dashboard, and a central backend API.

Development is backend first. The mobile apps and dashboard will be added after the UI templates are chosen.

## Repository layout

| Folder | Contents |
| --- | --- |
| `backend/` | Node.js, Express 5, MySQL API (`/api/v1`) |
| `frontend/` | Web app, served by the API at `/` |
| `frontend-react/` | React source of the ordering screen; `npm run build` writes `frontend/js/react/ordering.js` |
| `docker-compose.yml` | Local MySQL 8.4 for development and tests |

## Backend: local setup

Requires Node.js 22 or later and Docker.

```bash
docker compose up -d            # MySQL on localhost:3306, creates ctrl_brew and ctrl_brew_test
cd backend
cp .env.example .env            # set DB_PASSWORD=ctrl_brew for the Docker database
npm install
npm run migrate:latest          # creates the tables
npm run dev                     # API: http://localhost:3000/api/v1/health, web app: http://localhost:3000
npm test                        # migrates and tests the ctrl_brew_test database
```

Every response is either `{ "data": ... }` or `{ "error": { "code", "message", "details"?, "requestId" } }`.

## Web app

Open http://localhost:3000 while `npm run dev` runs. The theme lives in `frontend/css/tokens.css`: the sage palette and the Inter font. Other files use only those tokens, and a test checks that. Customers, staff and the owner each get their own screens; see the [web app guide](backend/docs/web-app.md).

## Documentation

| Document | Contents |
| --- | --- |
| [backend/docs/api.md](backend/docs/api.md) | Every endpoint (145) by area, with who may call it |
| [backend/docs/openapi.json](backend/docs/openapi.json) | Full OpenAPI description with request and response shapes |
| [backend/docs/erd.md](backend/docs/erd.md) | Entity relationship diagram of all 40 tables |
| [backend/docs/database.md](backend/docs/database.md) | What each of the 33 migrations adds, conventions, rollback steps |
| [backend/docs/web-app.md](backend/docs/web-app.md) | Running the web app, who sees what, things to know |
| [backend/docs/backup.md](backend/docs/backup.md) | Backup, verify and restore |
| [backend/docs/runbook.md](backend/docs/runbook.md) | Production setup, deploy, monitoring, common problems |

## Rules the system follows

Money is whole centavos. Times are stored in UTC and business rules use Asia/Manila. Orders, payments, refunds and points are never edited after the fact; changes are new rows, and staff and owner actions are written to the audit log.

## Useful commands (in `backend/`)

| Command | Purpose |
| --- | --- |
| `npm run create-owner` | Create the first owner account |
| `npm run migrate:latest` / `migrate:status` / `migrate:rollback` | Database migrations |
| `npm run backup` / `backup:verify` / `restore` | Backups (see backup.md) |
| `npm test` | 499 tests against a real MySQL |
