CREATE TABLE admins (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
    token_hash text PRIMARY KEY,
    admin_id uuid NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE sample_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 100),
    email text NOT NULL CHECK (char_length(email) <= 254),
    services text[] NOT NULL,
    writing_sample text NOT NULL DEFAULT '' CHECK (char_length(writing_sample) <= 20000),
    status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','in_progress','delivered','closed')),
    internal_notes text NOT NULL DEFAULT '',
    idempotency_key uuid NOT NULL UNIQUE,
    payload_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX requests_status_created ON sample_requests(status,created_at DESC);
CREATE INDEX requests_created ON sample_requests(created_at DESC);
CREATE TABLE drafts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id uuid NOT NULL REFERENCES sample_requests(id) ON DELETE CASCADE,
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
    content text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 100000),
    version integer NOT NULL,
    scorecard jsonb NOT NULL DEFAULT '{}',
    created_by uuid NOT NULL REFERENCES admins(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(request_id,version)
);
CREATE TABLE audit_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    admin_id uuid REFERENCES admins(id) ON DELETE SET NULL,
    action text NOT NULL,
    request_id uuid REFERENCES sample_requests(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE notification_jobs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id uuid NOT NULL REFERENCES sample_requests(id) ON DELETE CASCADE,
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','processing','sent','failed')),
    attempts integer NOT NULL DEFAULT 0,
    available_at timestamptz NOT NULL DEFAULT now(),
    locked_until timestamptz,
    last_error text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(request_id)
);
CREATE INDEX jobs_pending ON notification_jobs(state,available_at);
CREATE TABLE rate_limits (
    key text PRIMARY KEY,
    hits integer NOT NULL,
    expires_at timestamptz NOT NULL
);
CREATE INDEX rate_limits_expiry ON rate_limits(expires_at);
