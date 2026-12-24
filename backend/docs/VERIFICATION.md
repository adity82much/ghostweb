# Local verification record

> Historical record from the original standalone workspace. These results and
> local process/database details do not describe a fresh clone of `backend/` or
> a hosted deployment. Local secrets, data, and binaries were not imported.

Date: 2026-11-24. Working directory: `C:\Users\ADIDU\ghostweb-backend`.

## Completed checks

| Check | Result |
|---|---|
| Go toolchain | Project pinned to Go 1.27.4; downloaded automatically without replacing global Go 1.27.1 |
| Dependency installation | pgx v5.13.0, x/crypto v0.59.0 and pinned transitive modules downloaded; `go.sum` generated |
| Windows backend compilation | Passed |
| Linux amd64 cross-compilation | Passed; deployment binary under ignored `bin/` |
| Unit and real-PostgreSQL integration tests | Passed with `scripts/test-local.ps1`; database tests ran against PostgreSQL 17.12 in isolated schemas (not skipped) |
| `go vet ./...` | Passed |
| Go vulnerability scan after toolchain patch | `No vulnerabilities found.` |
| Form integration tests (`node --test web/ghostweb-form.test.cjs`) | 4 passed: committed success, duplicate-click prevention, retry key reuse, changed-payload key refresh, server errors and local validation |
| Dashboard JavaScript syntax | Passed |
| PowerShell setup/start/stop/test scripts | Parsed successfully |
| OpenAPI schema validation | Passed with `github.com/getkin/kin-openapi/cmd/validate` |
| Native PostgreSQL installation | PostgreSQL 17.12, loopback `127.0.0.1:55432`, SCRAM authentication, non-superuser/non-CREATEDB application role |
| Migration and database initialization | Passed; `001_initial.sql` applied; repeated migration tested |
| Live HTTP smoke check | Passed: `/readyz`, admin HTML/CSP, same-origin login, public intake, duplicate-safe retry, private read, draft creation, deletion, logout |
| Local backup/restore | Passed: `pg_dump -Fc`, restore into a randomly named separate database, verify admin/migration rows, remove temporary database and dump |
| Final vulnerability rescan | `No vulnerabilities found.` |

The first scan identified 12 reachable standard-library vulnerabilities in the pre-existing Go 1.27.1 installation. Pinning and rebuilding with Go 1.27.4 removed the reported findings. This is a point-in-time vulnerability scan, not a security certification.

## Current local state

- Backend is running at `http://127.0.0.1:8080`; dashboard at `/admin/`.
- PostgreSQL is running at `127.0.0.1:55432`, not exposed on the LAN.
- One generated local-only owner account exists. Its private login is in ignored, ACL-restricted `.local/owner-credentials.json`; password was not printed in chat or logs.
- Synthetic smoke-test request, drafts and notification job were deleted. Final database inspection showed **1 admin, 0 requests, 0 drafts, 0 notification jobs**. Mutation audit events and rate-limit metadata from the smoke test may remain.
- Go package coverage from the real database run: API **74.4%**, config **87.2%**, worker **69.4%**. The migration code is exercised through integration helpers, but a per-package coverage invocation reports it separately as 0%; no claim of complete coverage is made.
- Both Windows and Linux-amd64 backend binaries are built in ignored `bin/`.
- Native processes are not registered as automatic Windows services; they stop on reboot and can be restarted with `scripts/start-local.ps1`.

Integration checks covered request persistence/replay/conflict, validation, login/logout/session expiry, private reads, workflow updates and stale-write rejection, draft versioning, audit queries, deletion cascades, rate-limit enforcement/expiry/trusted-proxy behavior, transactional notification jobs, email retry backoff and expired lease recovery. Notification tests used a local mock provider.

## Not verified / not performed

- No live Vercel frontend modification or deployment.
- No real customer submission or live email delivery.
- No production DNS, TLS proxy, hosted database or backup restore drill.
- No full browser automation, load test, penetration test or race-detector run.
- No external SEO, search ranking or plagiarism assessment.

The mocked form/notification tests do not substitute for a browser test of the owner's final deployed frontend or verification of the real email provider.
