package worker

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"ghostweb/internal/config"
	"ghostweb/internal/testdb"
)

func TestNotificationOutbox(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	var requestID string
	err := db.QueryRow(ctx, `INSERT INTO sample_requests(name,email,services,idempotency_key,payload_hash) VALUES('Ada','ada@example.com',ARRAY['Blogs'],gen_random_uuid(),'test') RETURNING id`).Scan(&requestID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(ctx, `INSERT INTO notification_jobs(request_id) VALUES($1)`, requestID); err != nil {
		t.Fatal(err)
	}
	status := http.StatusServiceUnavailable
	calls := 0
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.Header.Get("Idempotency-Key") == "" {
			t.Error("missing provider idempotency key")
		}
		if r.Header.Get("Authorization") != "Bearer test-key" {
			t.Error("missing provider auth")
		}
		w.WriteHeader(status)
	}))
	defer provider.Close()
	w := &Worker{DB: db, Config: config.Config{ResendKey: "test-key", MailFrom: "studio@example.com", StudioEmail: "team@example.com"}, Log: slog.New(slog.NewTextHandler(io.Discard, nil)), Endpoint: provider.URL}
	if err = w.ProcessOne(ctx); err != nil {
		t.Fatal(err)
	}
	var state string
	var attempts int
	if err = db.QueryRow(ctx, `SELECT state,attempts FROM notification_jobs`).Scan(&state, &attempts); err != nil {
		t.Fatal(err)
	}
	if state != "pending" || attempts != 1 {
		t.Fatal("failed send not scheduled for retry")
	}
	if err = w.ProcessOne(ctx); err != nil {
		t.Fatal(err)
	}
	if calls != 1 {
		t.Fatal("worker ignored backoff")
	}
	// Recover a job whose worker died after claiming it.
	if _, err = db.Exec(ctx, `UPDATE notification_jobs SET state='processing',locked_until=now()-interval '1 second'`); err != nil {
		t.Fatal(err)
	}
	status = http.StatusOK
	if err = w.ProcessOne(ctx); err != nil {
		t.Fatal(err)
	}
	if err = db.QueryRow(ctx, `SELECT state,attempts FROM notification_jobs`).Scan(&state, &attempts); err != nil {
		t.Fatal(err)
	}
	if state != "sent" || attempts != 2 {
		t.Fatal("expired lease not recovered")
	}
	if err = w.ProcessOne(ctx); err != nil {
		t.Fatal(err)
	}
	if calls != 2 {
		t.Fatal("sent job reprocessed")
	}
	status = http.StatusBadRequest
	if _, err = db.Exec(ctx, `UPDATE notification_jobs SET state='pending',attempts=4,available_at=now()`); err != nil {
		t.Fatal(err)
	}
	if err = w.ProcessOne(ctx); err != nil {
		t.Fatal(err)
	}
	if err = db.QueryRow(ctx, `SELECT state FROM notification_jobs`).Scan(&state); err != nil {
		t.Fatal(err)
	}
	if state != "failed" {
		t.Fatal("retry limit not enforced")
	}
}
