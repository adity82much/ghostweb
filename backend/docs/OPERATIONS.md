# Deployment and operations

## Repository layout

Run backend commands from `backend/`, not the repository root. For a hosted Go
service connected to this repository, set its root directory to `backend`.
The frontend remains a separate Vercel deployment built from the repository root
with `dist/` as its output directory. Merging source does not provision hosting,
copy local database records, or connect the public form.

## Configuration

The service reads `.env` in its working directory when present. Existing environment variables take precedence. Do not commit `.env`, `.local/`, passwords or database dumps.

| Variable | Meaning |
|---|---|
| `APP_ENV` | `development` locally, `production` on hosted deployment |
| `HTTP_ADDR` | Default `127.0.0.1:8080`; bind an external interface only behind platform/firewall controls |
| `DATABASE_URL` | pgx PostgreSQL URL; production requires `sslmode=verify-full` or `verify-ca` (prefer full) |
| `ALLOWED_ORIGINS` | Comma-separated exact cross-origin browser origins, no trailing slash, path or wildcard; HTTPS only in production. Same-origin admin requests are allowed automatically. |
| `SESSION_HOURS` | 1–168, default 12 |
| `TRUST_PROXY` | Default false; true only behind a trusted proxy that overwrites X-Forwarded-For |
| `RESEND_API_KEY`, `MAIL_FROM`, `STUDIO_EMAIL` | All set together to enable studio notifications, or all empty |
| `GHOSTWEB_ADMIN_EMAIL`, `GHOSTWEB_ADMIN_PASSWORD` | Short-lived inputs for `create-admin` or `reset-admin-password`; ignored by `serve`, and never kept in `.env` |
| `TEST_DATABASE_URL` | Tests only; account needs CREATE SCHEMA on a development/test database |

Native PostgreSQL binary source: [EDB binary downloads](https://www.enterprisedb.com/download-postgresql-binaries). Installed series: 17.12. Keep it patched; the local setup is a development convenience, not a managed production database.

### Recover admin access without recreating the account

Use `reset-admin-password`, not `create-admin`, for an existing email. Changing
hosting environment variables alone does not change the password stored in
PostgreSQL. The reset is transactional, preserves account IDs and customer work,
revokes the affected account's existing sessions when its password changes, and
records `admin.password_reset` in the audit log. A retry with the same password
does not invalidate sessions again. An unknown email is an error, not a new
account. There is deliberately no public reset endpoint.

Prefer running `scripts/reset-admin-password.ps1` locally: it prompts for the
hosted Neon URL and credentials without displaying or persisting them. This does
not require a Render shell or a service restart. Use a privileged administrative
database role, and remove any temporary hosting credentials after recovery.
Do not embed any admin setup/reset command in the permanent start command.

## Production without Docker

Use a VM or a hosting platform that supports a **long-running Go process**, with PostgreSQL on a private network or a TLS-verified managed service. The notification worker relies on a persistent process; do not place this binary into a request-only Vercel function and expect background polling to keep running. The existing static frontend can remain on Vercel.

1. Provision a PostgreSQL database and a migration user; restrict database network access.
2. Build with `go build -trimpath -o ghostweb ./cmd/ghostweb` on the target OS, or cross-compile:

   ```powershell
   $env:GOOS='linux'; $env:GOARCH='amd64'; $env:CGO_ENABLED='0'
   go build -trimpath -o bin/ghostweb-linux-amd64 ./cmd/ghostweb
   Remove-Item Env:GOOS,Env:GOARCH,Env:CGO_ENABLED
   ```

3. Configure production variables through the host's secret manager or `/etc/ghostweb.env` with restricted permissions.
4. Run `ghostweb migrate` using a schema-owning migration role before starting the server. Migrations are transactional and repeat-safe; no destructive reset or automatic down-migration exists.
5. Create the first admin using the CLI and short-lived environment variables. There is no default public password. Use a password manager and unique credentials.
6. Run the binary as an unprivileged user. `deploy/ghostweb.service` is a Linux systemd template, not an already-installed service. Create its user and directories with your normal deployment tooling.
7. Provision DNS/certificates and configure an HTTPS proxy. See `deploy/nginx.conf.example`. Enable `TRUST_PROXY=true` only when the API port cannot be reached directly and the proxy overwrites X-Forwarded-For. Otherwise keep false. A CDN or second proxy requires a separately verified trusted-IP configuration.
8. Add the real frontend origin(s) to the exact allowlist, remove unused development origins, and deploy the form script to the frontend with the real public API origin.
9. Configure email, validate sender ownership and test with the studio's real address. Review old pending jobs before enabling email to avoid surprising delayed alerts.
10. Enable uptime monitoring, secure backups and a retention/privacy process before accepting real customer data.

### Separate migration and runtime roles

Locally the non-superuser application role owns its own database. For production, use a separate migrator and a runtime user without schema-creation privileges. After migrations, grant runtime only:

```sql
GRANT CONNECT ON DATABASE ghostweb TO ghostweb_runtime;
GRANT USAGE ON SCHEMA public TO ghostweb_runtime;
GRANT SELECT ON schema_migrations TO ghostweb_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  admins, sessions, sample_requests, drafts, audit_events,
  notification_jobs, rate_limits TO ghostweb_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ghostweb_runtime;
```

Run `create-admin` with the migrator/administrative role, then serve with the runtime credentials. Future migrations may need explicit additional grants. Further tighten `admins`/`audit_events` permissions to suit your operating model. Do not give test schema-creation rights to your production runtime user.

## Backup and restore

For production, enable your managed provider's encrypted automated backups and point-in-time recovery; verify restore regularly. For native local development:

```powershell
cd C:\Users\ADIDU\ghostweb\backend
$pg = '.\.local\postgres17\pgsql\bin'
# Read the URI from your private .env without printing it.
$uri = (Get-Content .env | Where-Object { $_ -match '^DATABASE_URL=' }).Substring(13)
# Keep dumps outside the repository and protect their ACLs / encrypt them.
. .\scripts\pg-tools.ps1
Set-LocalPgEnvironment $uri
& "$pg\pg_dump.exe" -Fc -f 'C:\secure-backups\ghostweb.dump'
Clear-LocalPgEnvironment
```

Create the backup directory first with permissions limited to its owner. Use an encrypted disk/off-host destination. Restore to a **new empty test database**, never over live data without an approved recovery plan:

```powershell
Set-LocalPgEnvironment $uri
$env:PGDATABASE = 'ghostweb_restore' # Create this separate empty database first.
& "$pg\pg_restore.exe" -d $env:PGDATABASE --no-owner --no-privileges --exit-on-error 'C:\secure-backups\ghostweb.dump'
Clear-LocalPgEnvironment
```

`pg_dump` includes customer samples, password hashes and active session hashes. Protect it as sensitive data. Backup retention and deletion are separate from live-record deletion; document their timeline in the privacy policy. Choose retention according to your obligations rather than an invented compliance guarantee.

## Monitoring and failure behavior

- `/healthz`: process liveness. `/readyz`: PostgreSQL connectivity.
- JSON stdout/stderr logs include request id, path, method, duration and worker errors. No metrics exporter is included; add platform metrics if needed.
- The admin dashboard's notification jobs panel is the simplest queue monitor. Alert on terminal failures or prolonged pending jobs in production.
- Unconfigured email: intake remains available; jobs are retained pending.
- Database unavailable: readiness fails; submissions do not display a success confirmation.
- Email provider failure: job retries after approximately 2, 4, 8 and 16 minutes; the fifth ordinary failure becomes terminal. Retry through the authenticated API/dashboard once the cause is fixed.
- A crashed worker's lease expires after two minutes and another process can recover the job. Provider idempotency reduces duplicate emails within the provider's deduplication window; at-least-once delivery can still duplicate after that window.
- Expired rate counters/sessions are cleaned hourly while the server runs. Request records are not automatically purged: use the explicit deletion endpoint and a chosen retention policy.
- Stop API before replacing a Windows executable, rebuild, then restart. `stop-local.ps1` force-stops only a PID whose executable path matches this project's binary; use foreground Ctrl+C for graceful local shutdown. PostgreSQL is stopped with `pg_ctl -m fast`.

## Testing and release checks

`scripts/test-local.ps1` supplies the local database URL, runs real database tests in random schemas, and drops only those test-created schemas. Tests cover migrations, intake/replay/conflict, login/session revocation, validation, status concurrency, draft versioning, deletion cascades, audit queries, rate-limit expiry and notification retry/lease recovery. Notification tests use an in-process mock provider, not the live network.

```powershell
go test ./...        # DB integration tests skip without TEST_DATABASE_URL
go vet ./...
go run golang.org/x/vuln/cmd/govulncheck@latest ./...
```

Race tests require an appropriate C toolchain on Windows. Use a Linux CI environment for `go test -race ./...` with a test database; do not claim a race check ran unless it actually did. The public browser workflow must still be checked after deployment: this environment does not supply a live browser integration or the frontend source.

## Launch checklist

- [ ] Confirm domain ownership and correct the existing canonical/schema domain if needed.
- [ ] Deploy PostgreSQL with verified TLS, restricted access, backups and restore drill.
- [ ] Deploy the API binary with least privilege, restart supervision and HTTPS.
- [ ] Create unique admin credentials; no test/demo accounts on production.
- [ ] Set exact frontend CORS origin and correct trusted proxy behavior.
- [ ] Publish privacy/data-use notice and retention/contact process near the intake form.
- [ ] Configure and verify transactional email; inspect pending backlog.
- [ ] Copy form integration into actual frontend source and deploy it.
- [ ] Verify a real submission appears in the dashboard, sends a studio alert, retries safely, and rejects unauthorized reads.
- [ ] Confirm scorecard assessment methods with studio staff; never present unassessed originality as verified.
- [ ] Test alerting and recovery; keep Go/PostgreSQL/dependencies patched.
