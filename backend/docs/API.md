# API reference

Base URL locally: `http://127.0.0.1:8080`. JSON requests use `Content-Type: application/json`. Errors are `{ "error": { "code": "...", "message": "..." } }`. Unknown input properties are rejected. Every response includes `X-Request-ID`; correlate with server logs. No public read endpoint reveals customer submissions.

## Public endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/healthz` | Process is alive |
| GET | `/readyz` | Database is reachable |
| GET | `/v1/services` | Exact allowed service choices |
| POST | `/v1/sample-requests` | Save a sample request and notification job |
| POST | `/v1/admin/login` | Exchange admin credentials for expiring bearer token |
| GET | `/admin/` | Admin app shell; all its data APIs require authentication |

### Submit a free-sample request

```bash
curl http://127.0.0.1:8080/v1/sample-requests \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: aabbccdd-1234-4234-8234-123456789012' \
  -d '{"name":"Ada Lovelace","email":"ada@example.com","services":["Blogs","Technical docs"],"writing_sample":"Here is something I wrote.","website":""}'
```

The UUID above is an example: **generate a new random UUID for each new logical request**, and reuse it only when retrying the same payload. Validation normalizes name whitespace/email casing and sorts services before calculating the payload hash. A duplicate POST still counts toward the submission rate limit.

```json
{
  "id": "<request-uuid>",
  "created_at": "2026-11-24T10:00:00Z",
  "message": "Your request has been saved. The studio will follow up by email."
}
```

201 for a new record; 200 for an identical replay; 409 if the key is reused with a different normalized payload. UUIDs are identifiers, not client read-access tokens.

| Input | Constraint |
|---|---|
| `name` | 2–100 Unicode characters after trimming |
| `email` | Plain email address, max 254 bytes; display-name syntax rejected |
| `services` | 1–7 unique values from `LinkedIn`, `Blogs`, `Articles`, `Newsletters`, `SEO pages`, `Technical docs`, `Not sure yet` |
| `writing_sample` | Optional string, max 20,000 Unicode characters |
| `website` | Optional honeypot; leave empty |

Body limit: 512 KiB. Submission limit: 5 requests per IP per hour. Login limit: 10 attempts per IP per 15 minutes. Limits are shared across processes through PostgreSQL. HTTP 429 includes `Retry-After` (a conservative full-window wait). Successful API submission means database storage, **not** proof that email has been delivered.

### Admin sign-in

```bash
curl http://127.0.0.1:8080/v1/admin/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","password":"YOUR-PRIVATE-PASSWORD"}'
```

Returns `{ "access_token": "...", "token_type": "Bearer", "expires_at": "..." }`. All following endpoints require `Authorization: Bearer <access_token>`. Never put this token into the public Vercel form, a URL, logs or committed code. Sessions expire after `SESSION_HOURS` (default 12); there is no refresh token or public admin registration.

## Authenticated endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/v1/admin/me` | Current admin id/email |
| POST | `/v1/admin/logout` | Revoke current token (204) |
| GET | `/v1/admin/requests` | List newest requests; optional `status` filter |
| GET | `/v1/admin/requests/{id}` | Full request with writing sample/notes |
| PATCH | `/v1/admin/requests/{id}` | Change status and/or internal notes with optimistic locking |
| DELETE | `/v1/admin/requests/{id}` | Permanently delete request, drafts and jobs (204) |
| GET | `/v1/admin/requests/{id}/drafts` | Newest draft versions first |
| POST | `/v1/admin/requests/{id}/drafts` | Create immutable next version (201) |
| GET | `/v1/admin/audit-events` | Admin mutation history |
| GET | `/v1/admin/jobs` | Notification state/attempts/errors |
| POST | `/v1/admin/jobs/{id}/retry` | Reset a failed job to pending (204); other states return 409 |

List endpoints accept `limit` (1–100, default 25), `offset` (0–1,000,000, default 0) and return `{ "items": [], "limit": 25, "offset": 0 }`. Offset pagination is intentionally simple and can move under concurrent insertions; use cursor pagination if traffic requires stable large-dataset navigation.

### Edit a request

Read the request first; echo the exact current `updated_at`:

```json
{
  "status": "in_progress",
  "internal_notes": "Initial conversation completed; sample in progress.",
  "updated_at": "2026-11-24T10:00:00.123456Z"
}
```

At least one of `status` / `internal_notes` is required. Notes max 20,000 characters. Returns the full updated request. A stale timestamp or missing request returns 409; reload before trying again. Allowed statuses: `new`, `contacted`, `in_progress`, `delivered`, `closed`.

### Save a draft / scorecard

```json
{
  "title": "A sample in the client's voice",
  "content": "The finished draft goes here.",
  "scorecard": {
    "seo": 90,
    "readability": 88,
    "user_friendliness": 92,
    "aeo": 85,
    "keyword_coverage": 80,
    "originality": null,
    "methodology": "Manual heading/meta/keyword review. No plagiarism provider assessment was performed."
  }
}
```

Title 1–200 characters; content 1–100,000; methodology 1–5,000. Each score is optional/null or a number 0–100. Scores are not automatically generated. Save again to create a new version, never overwrite a prior one. Response includes draft id, request id, version, supplied scorecard and timestamp. An uncertain network retry of draft creation can create another version; refresh the list before resubmitting. Only public intake has an idempotency contract.

## Error statuses

400 invalid JSON/UUID/pagination; 401 invalid or expired admin session; 403 blocked browser origin; 404 missing record; 409 concurrent edit/idempotency conflict; 413 body too large; 415 wrong content type; 422 invalid form fields; 429 rate limit; 500 internal error; 503 database not ready.
