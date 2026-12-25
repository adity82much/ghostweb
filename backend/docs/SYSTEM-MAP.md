# GhostWeb — backend system map and implementation record

> This is the original backend implementation record. Source now lives in
> `backend/` alongside the frontend in this repository; historical references to
> unavailable frontend source describe the original inspection. Public backend
> hosting and form integration still require separate setup.

## 1. What the public site actually needs

Inspected <https://ghostweb-adv1.vercel.app/> on 2026-11-24, including the delivered HTML and JavaScript. This is a ghostwriting studio's marketing site, not an ecommerce store or an AI writing application.

| Site feature | Observed behavior | Backend decision |
|---|---|---|
| Free-sample request | Name, work email, seven selectable service choices, optional pasted writing sample | Validate and save in PostgreSQL; enqueue a studio notification in the same transaction |
| Submit confirmation | Existing `sendBtn` click handler only updates `sentMsg`; no fetch, storage or email | Replace that handler with a real asynchronous API integration; acknowledge only committed requests |
| Conversation → sample → decision → ongoing work | Human studio process | Admin status workflow, internal notes and versioned drafts |
| Six quality scores | Fixed example numbers on the marketing page | Store explicitly supplied assessment scores and methodology; unassessed scores are null |
| Tone/persona sliders | Local text examples | Leave client-side; no paid AI API required |
| SEO keyword/search-result preview | Local preview rendering | Leave client-side; no external search APIs required |
| Service tabs, FAQ, pricing | Static marketing content; custom pricing after scope discussion | No CMS, checkout, subscriptions or billing needed now |
| Technical docs | Offered in the request choices, despite five format tabs | Supported by intake service validation |
| Newsletter service | A writing format, not a newsletter subscription form | Do not create a subscriber list or marketing sequence |
| Canonical/structured-data domain | HTML refers to `ghostweb.studio`, deployment is on Vercel | Owner must confirm the final domain before public rollout |

The public site does not expose a client portal, payment flow, attachment upload, calendar booking integration, or real automated plagiarism checks. Those were not invented as requirements.

## 2. Infrastructure map

```mermaid
flowchart TD
    Visitor[Visitor on Vercel frontend] -->|JSON + UUID idempotency key over HTTPS| Proxy[HTTPS reverse proxy / public API domain]
    Studio[Studio admin browser] -->|Memory-only bearer session| Proxy
    Proxy --> API[Go HTTP service]
    API --> PG[(PostgreSQL)]
    API --> Dash[Embedded admin dashboard]
    API --> Worker[Notification worker in same Go process]
    Worker -->|Lease + SKIP LOCKED| Jobs[(PostgreSQL outbox)]
    Jobs --- PG
    Worker -->|Optional API key| Email[Resend transactional email]
    PG --> Backup[Encrypted off-host backup / managed PITR]
```

### Minimal production footprint

1. One long-running Go service (API, admin static assets, background worker).
2. PostgreSQL 17+; a managed instance is recommended for production.
3. HTTPS termination at a hosting platform or reverse proxy.
4. Optional transactional email provider; without it, use the dashboard to monitor requests.
5. Database backups and basic uptime/log monitoring.

**Redis is deliberately absent**, following the user's updated requirement. PostgreSQL handles expiring rate-limit counters, hashed sessions and durable notification leases. **Docker is also absent**; local development runs native Windows processes and production can use a Linux system service. No cache or distributed message broker is justified by the current site.

## 3. Data map

```mermaid
erDiagram
    ADMINS ||--o{ SESSIONS : owns
    ADMINS ||--o{ DRAFTS : creates
    ADMINS ||--o{ AUDIT_EVENTS : performs
    SAMPLE_REQUESTS ||--o{ DRAFTS : versions
    SAMPLE_REQUESTS ||--o| NOTIFICATION_JOBS : queues
    SAMPLE_REQUESTS o|--o{ AUDIT_EVENTS : references
```

| Table | Purpose |
|---|---|
| `schema_migrations` | Embedded migration version and application timestamp |
| `admins` | Normalized email and bcrypt password hash; no public registration |
| `sessions` | SHA-256 of a cryptographically random bearer token, expiry, admin FK |
| `sample_requests` | Contact details, selected services, writing sample, workflow, notes, timestamps, idempotency key/hash |
| `drafts` | Immutable content versions and JSONB scorecard; creating admin |
| `audit_events` | Admin changes without copying customer content |
| `notification_jobs` | Durable queue state, attempts, lease, next attempt and safe error category |
| `rate_limits` | Hashed client-IP key, counter and expiry |

Customer deletion cascades to drafts and queued jobs. Audit records lose the request FK on deletion; a separate `request.deleted` event retains no deleted request identifier. External email delivery and backups have their own retention policies and cannot be erased by deleting one database row.

## 4. Implemented workflow

1. The frontend submits name, email, services and writing sample with a new UUID idempotency key.
2. The API validates content type, body size, service choices, lengths and email; applies a PostgreSQL IP-based limit; rejects a filled honeypot.
3. A transaction stores the request and its notification job atomically.
4. Same key + same normalized payload returns the original request; same key + different payload returns 409. This prevents network retries from creating duplicate work, but is not a claim that a person can never request a second sample.
5. The client shows a real reference ID only after commit.
6. If email is configured, the worker claims pending jobs, sends a studio notification and marks success. Otherwise jobs stay pending without discarding requests.
7. The studio signs in to `/admin/`, reads requests, records notes, and advances `new → contacted → in_progress → delivered → closed`. These are available statuses, not an enforced one-way machine: authorized admins may correct a status.
8. The studio adds immutable draft versions and supplied scorecards. Draft delivery remains the human studio's normal email workflow. The backend does not automatically send a draft to a client.
9. Request edits require the current `updated_at`, preventing silent overwrites. Draft version allocation locks the parent row to avoid duplicate version numbers.

## 5. Security and reliability included

- Parameterized SQL, explicit input limits and unknown-field rejection.
- Exact-origin CORS allowlist, strict production HTTPS origins, no wildcard credentials.
- Bcrypt cost 12, 14–72 byte admin passwords; random 256-bit tokens stored only as hashes.
- Admin tokens held in dashboard memory, not cookies or localStorage; logout revokes server-side sessions.
- Database-backed submission/login IP limits; no raw IP persisted by the limiter.
- Idempotent submission insertion plus a transactional outbox.
- Multi-worker safe claims with `FOR UPDATE SKIP LOCKED`, expiring leases, exponential retry and terminal failure after five ordinary delivery failures.
- Resend idempotency header; delivery is at-least-once, not a promise of eternal exactly-once email (provider deduplication has a retention window).
- Paginated admin reads, authentication on every private API, transactional mutation audit events.
- Graceful server shutdown, request/DB timeouts, readiness/liveness, structured logs that do not intentionally include bodies, passwords or tokens.
- Embedded transactional migrations with advisory lock and explicit migration command.
- Local PostgreSQL listens only on `127.0.0.1`; application role is not a superuser. Production should separate migrator and runtime roles.
- Windows secrets/data directories restricted to the current account. ZIP binaries are fetched over HTTPS from EDB; EDB's download page did not publish a checksum for this archive. No independent publisher signature/checksum is claimed.

No mechanism here replaces a security review, upstream DDoS protection, a privacy policy, or an external plagiarism checker.

## 6. Code map

| Path | Responsibility |
|---|---|
| `cmd/ghostweb/main.go` | `serve`, `migrate`, `create-admin`, `reset-admin-password`; startup/shutdown |
| `internal/config/` | Environment loading, origin/TLS/config validation |
| `internal/database/` | pgx pool and embedded SQL migrations |
| `internal/api/` | REST handlers, validation, authentication, security headers, rate limiting |
| `internal/api/assets/` | Dependency-free admin dashboard embedded in binary |
| `internal/worker/` | PostgreSQL-backed studio notification worker |
| `internal/testdb/` | Isolated real-PostgreSQL test schemas |
| `web/ghostweb-form.js` | Integration with the observed public site's exact form IDs |
| `scripts/` | Native Windows installation, admin setup, start/stop and testing |
| `deploy/` | Example Linux systemd and reverse-proxy configuration |
| `docs/` | System map, API, operations and OpenAPI |

## 7. What is not deployed or configured by this project

- The Vercel site has **not** been redeployed or changed. Only the public site was available; no source repository or Vercel access was supplied.
- Public hosting, DNS and certificates require the owner's platform/domain access. The local server is deliberately not exposed to the internet.
- Real email requires a verified sender, provider key and studio destination.
- No AI writing or automated SEO/plagiarism verification service has been added. Scorecards are supplied by the studio and must be supported by its own assessment evidence.
- No paid plans, billing, CMS, client accounts, attachment storage, CRM or booking provider has been integrated because the observed site does not require them.
- Default rate limits are suitable as a starting point, not for unlimited scale. After reconnecting, old pending notifications will send unless deliberately removed by an authorized operator.
- Before launch: publish a privacy notice, choose customer-data retention, configure backups, verify email, and validate a real browser submission on the deployed frontend.

See `VERIFICATION.md` for the final local verification record, separate from the public-launch checklist in `OPERATIONS.md`.
