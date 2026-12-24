# GhostWeb backend

**Go + PostgreSQL** backend for <https://ghostweb-adv1.vercel.app/>, maintained in
the `backend/` directory of the GhostWeb repository. **No Docker, Redis, Node
runtime, or paid AI service required** to run the backend.

Includes a private admin dashboard, free-sample intake API, draft versions and scorecards, durable email jobs, and a project-local Windows PostgreSQL installation.

## Start on this Windows machine

Go 1.27.4+ is required for current standard-library security fixes. The existing Go 1.27.1 launcher automatically downloads the pinned patched toolchain when commands run in this project (normal `GOTOOLCHAIN=auto` behavior); the global Go installation is unchanged. From PowerShell:

```powershell
cd C:\Users\ADIDU\ghostweb\backend
powershell -ExecutionPolicy Bypass -File scripts\setup-local.ps1
powershell -ExecutionPolicy Bypass -File scripts\create-admin.ps1
powershell -ExecutionPolicy Bypass -File scripts\start-local.ps1
```

- Dashboard: <http://127.0.0.1:8080/admin/>
- Readiness: <http://127.0.0.1:8080/readyz>
- PostgreSQL: `127.0.0.1:55432` (loopback only)
- Secrets: `.env` and `.local/bootstrap-password` (ignored by Git, restricted to the current Windows user)
- Data: `.local/pgdata`; logs: `.local/*.log`

This directory contains source only: the original standalone workspace's `.env`,
`.local/` database, credentials, and compiled binaries were deliberately not
copied. The original `C:\Users\ADIDU\ghostweb-backend` directory is unchanged.
For a fresh installation, use `create-admin.ps1` to choose credentials, or
`create-local-owner.ps1` to generate a random development-only account. Do not
commit or share generated credentials.

The setup script downloads official PostgreSQL 17.12 binaries, creates a non-superuser application role/database, downloads pinned Go dependencies, builds the API, and applies embedded versioned migrations. It does **not** install a global service, change PATH, install WSL, or install Docker. Keep `.local/pgdata`: deleting it destroys your local database.

If PowerShell blocks scripts, the commands above bypass policy only for that process; do not change your system-wide execution policy.

```powershell
# Real PostgreSQL integration tests and static checks
powershell -ExecutionPolicy Bypass -File scripts\test-local.ps1
# Verify a local backup/restore into a separate, temporary database
powershell -ExecutionPolicy Bypass -File scripts\verify-backup.ps1
# Stop processes started for this project
powershell -ExecutionPolicy Bypass -File scripts\stop-local.ps1
```

`start-local.ps1` launches the backend as a background process, not as an automatically restarting Windows service. Use `bin\ghostweb.exe serve` in a terminal for foreground execution and graceful Ctrl+C shutdown.

## Existing / hosted PostgreSQL instead

Skip `setup-local.ps1`. Copy `.env.example` to `.env`, set `DATABASE_URL`, then:

```powershell
go mod download
go build -o bin\ghostweb.exe ./cmd/ghostweb
.\bin\ghostweb.exe migrate
powershell -ExecutionPolicy Bypass -File scripts\create-admin.ps1
.\bin\ghostweb.exe serve
```

## Connect the website

The frontend lives in the repository root (`../`), and its Vercel build publishes
only `dist/`. When a public HTTPS backend is ready, copy `web/ghostweb-form.js`
into the frontend source and add it to the static-file copy list in
`../scripts/build-writing.mjs`. Do not edit generated `dist/` files directly.
Add this **after the existing inline script** near the end of `../index.html`:

```html
<script src="/ghostweb-form.js" data-api="https://api.your-domain.com" defer></script>
```

For a local frontend, use `data-api="http://127.0.0.1:8080"` and add its exact origin to `ALLOWED_ORIGINS`. An HTTPS Vercel site cannot use an HTTP/localhost backend for real visitors: deploy the API with public HTTPS first. The integration script replaces the existing button's fake-success listener. Including the backend source in this repository does not connect the frontend form.

## Email (optional)

Set **all three** `RESEND_API_KEY`, `MAIL_FROM` (a verified sender), and `STUDIO_EMAIL`, then restart. New requests queue one studio notification. With no email configuration, requests still save normally and jobs remain pending; the dashboard is the source of truth. No customer autoresponder or marketing sequence is sent. A mock email provider is used in tests; no real email is sent by the test suite.

## Documentation

- [System map, findings, implementation and limitations](docs/SYSTEM-MAP.md)
- [API reference and examples](docs/API.md)
- [Deployment, backup, security and operations](docs/OPERATIONS.md)
- [Actual local verification results](docs/VERIFICATION.md)
- [OpenAPI contract](docs/openapi.yaml)

**Not hosted or connected yet:** the static frontend remains on Vercel with its
existing build settings. Deploy the Go service separately with `backend` as its
root directory, configure a production database and HTTPS, then connect the
frontend form. Email credentials are optional; submissions save without email.
