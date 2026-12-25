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
only `dist/`. The builder copies `web/ghostweb-form.js` into
`dist/ghostweb-form.js`; there is no second source copy to maintain.
`../index.html` loads it after the site's other scripts:

```html
<script src="/ghostweb-form.js" data-api="https://ghostweb-i0vj.onrender.com" defer></script>
```

For a local backend, use `data-api="http://127.0.0.1:8080"` and add the frontend's
exact origin to `ALLOWED_ORIGINS`. An HTTPS Vercel site cannot use an
HTTP/localhost backend for real visitors.
The old fake-success listener has been removed. The button remains disabled if
the client script fails to load. The script wakes `/readyz` before submitting
customer data, allows for cold starts, and shows success only with a saved
reference from `/v1/sample-requests`. Failed/uncertain saves can be retried on
the same page using the same idempotency key. Keep the page open until confirmed.
Saved requests appear immediately after commit; click **Refresh** in the admin
dashboard to load new ones.

## Reset an existing admin password

Changing `GHOSTWEB_ADMIN_PASSWORD` in a hosting dashboard does **not** update an
existing account. `create-admin` creates an account once; it is not a reset command
and must not stay in the normal server start command.

On this Windows PC, run this helper from PowerShell:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\ADIDU\ghostweb\backend\scripts\reset-admin-password.ps1
```

It asks privately for the Neon connection URL used by Render, the existing
admin email, and a new 14-72-byte password. It runs the current source against
that hosted database, verifies TLS, and restores process environment variables
afterward. It does not write secrets to files or command history, delete the
account, or change Render's settings. Go must be installed.

The private CLI command is `ghostweb reset-admin-password`, using short-lived
`DATABASE_URL`, `GHOSTWEB_ADMIN_EMAIL`, and `GHOSTWEB_ADMIN_PASSWORD` environment
variables. It updates only the named existing account, hashes the password,
revokes that account's previous sessions on a change, and records an audit event.
Repeating the same reset is a no-op and does not revoke newly created sessions.
No unauthenticated password-reset HTTP endpoint is exposed.

Keep Render's normal start command:

```sh
./app migrate && exec ./app serve
```

The build command is `go build -trimpath -o app ./cmd/ghostweb`, with root
directory `backend`. Remove temporary `GHOSTWEB_ADMIN_*` variables from Render
after account setup; the server does not need them.

## Email (optional)

Set **all three** `RESEND_API_KEY`, `MAIL_FROM` (a verified sender), and `STUDIO_EMAIL`, then restart. New requests queue one studio notification. With no email configuration, requests still save normally and jobs remain pending; the dashboard is the source of truth. No customer autoresponder or marketing sequence is sent. A mock email provider is used in tests; no real email is sent by the test suite.

## Documentation

- [System map, findings, implementation and limitations](docs/SYSTEM-MAP.md)
- [API reference and examples](docs/API.md)
- [Deployment, backup, security and operations](docs/OPERATIONS.md)
- [Actual local verification results](docs/VERIFICATION.md)
- [OpenAPI contract](docs/openapi.yaml)

**Deployment status:** the Go backend is hosted at
<https://ghostweb-i0vj.onrender.com>, with its admin dashboard at `/admin/`.
The static frontend remains on Vercel with its existing build settings, and its
public form targets this backend. Email credentials are optional; the API saves
submissions without email.
