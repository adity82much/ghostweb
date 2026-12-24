package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"ghostweb/internal/config"
	"ghostweb/internal/testdb"
)

func TestPostgresLifecycle(t *testing.T) {
	db := testdb.Open(t)
	if err := CreateAdmin(context.Background(), db, "admin@example.com", "a-long-testing-password-123"); err != nil {
		t.Fatal(err)
	}
	s := &Server{DB: db, Config: config.Config{Origins: []string{"https://ghostweb-adv1.vercel.app"}, SessionHours: 12}, Log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	h := s.Handler()
	bearer := ""
	call := func(method, path, body, key string, want int) map[string]any {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.RemoteAddr = "198.51.100.1:1234"
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Idempotency-Key", key)
		if bearer != "" {
			r.Header.Set("Authorization", "Bearer "+bearer)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s %s: got %d want %d: %s", method, path, w.Code, want, w.Body.String())
		}
		v := map[string]any{}
		if w.Body.Len() > 0 {
			if err := json.Unmarshal(w.Body.Bytes(), &v); err != nil {
				t.Fatal(err)
			}
		}
		return v
	}
	call("GET", "/readyz", "", "", 200)
	call("GET", "/v1/admin/requests", "", "", 401)
	call("POST", "/v1/admin/login", `{"email":"missing@example.com","password":"bad"}`, "", 401)
	login := call("POST", "/v1/admin/login", `{"email":"admin@example.com","password":"a-long-testing-password-123"}`, "", 200)
	bearer = login["access_token"].(string)
	call("GET", "/v1/admin/me", "", "", 200)
	payload := `{"name":"Ada Lovelace","email":"ada@example.com","services":["Blogs"],"writing_sample":"A real writing sample."}`
	key := "aabbccdd-1234-4234-8234-123456789012"
	created := call("POST", "/v1/sample-requests", payload, key, 201)
	id := created["id"].(string)
	replayed := call("POST", "/v1/sample-requests", payload, key, 200)
	if replayed["id"] != id {
		t.Fatal("idempotency returned another request")
	}
	call("POST", "/v1/sample-requests", strings.Replace(payload, "Ada Lovelace", "Someone Else", 1), key, 409)
	call("POST", "/v1/sample-requests", payload, "", 400)
	call("POST", "/v1/sample-requests", `{"name":"A","email":"bad","services":[]}`, key, 422)
	v := call("GET", "/v1/admin/requests/"+id, "", "", 200)
	updated := call("PATCH", "/v1/admin/requests/"+id, fmt.Sprintf(`{"status":"contacted","internal_notes":"Call scheduled","updated_at":%q}`, v["updated_at"]), "", 200)
	if updated["status"] != "contacted" {
		t.Fatal("status not saved")
	}
	call("PATCH", "/v1/admin/requests/"+id, fmt.Sprintf(`{"status":"closed","updated_at":%q}`, v["updated_at"]), "", 409)
	call("GET", "/v1/admin/requests?status=contacted&limit=10", "", "", 200)
	call("GET", "/v1/admin/requests?limit=-1", "", "", 400)
	call("GET", "/v1/admin/requests?status=unknown", "", "", 400)
	call("GET", "/v1/admin/requests/not-a-uuid", "", "", 400)
	call("GET", "/v1/admin/requests/00000000-0000-0000-0000-000000000000", "", "", 404)
	draft := `{"title":"First sample","content":"A finished piece.","scorecard":{"seo":90,"originality":null,"methodology":"Manual structure review; plagiarism not assessed."}}`
	d1 := call("POST", "/v1/admin/requests/"+id+"/drafts", draft, "", 201)
	d2 := call("POST", "/v1/admin/requests/"+id+"/drafts", draft, "", 201)
	if d1["version"] != float64(1) || d2["version"] != float64(2) {
		t.Fatal("draft versioning broken")
	}
	call("GET", "/v1/admin/requests/"+id+"/drafts", "", "", 200)
	call("POST", "/v1/admin/requests/"+id+"/drafts", `{"title":"x","content":"y","scorecard":{"seo":101,"methodology":"manual"}}`, "", 422)
	jobs := call("GET", "/v1/admin/jobs", "", "", 200)["items"].([]any)
	if len(jobs) != 1 {
		t.Fatal("transactional outbox duplicated or missing")
	}
	jobID := jobs[0].(map[string]any)["id"].(string)
	call("POST", "/v1/admin/jobs/"+jobID+"/retry", "", "", 409)
	if _, err := db.Exec(context.Background(), `UPDATE notification_jobs SET state='failed' WHERE id=$1`, jobID); err != nil {
		t.Fatal(err)
	}
	call("POST", "/v1/admin/jobs/"+jobID+"/retry", "", "", 204)
	call("GET", "/v1/admin/audit-events", "", "", 200)
	// The sixth public request from the same address is limited in PostgreSQL.
	call("POST", "/v1/sample-requests", payload, "00000000-0000-4000-8000-000000000000", 429)
	call("DELETE", "/v1/admin/requests/"+id, "", "", 204)
	call("GET", "/v1/admin/requests/"+id, "", "", 404)
	var drafts, jobsLeft int
	if err := db.QueryRow(context.Background(), `SELECT (SELECT count(*) FROM drafts),(SELECT count(*) FROM notification_jobs)`).Scan(&drafts, &jobsLeft); err != nil {
		t.Fatal(err)
	}
	if drafts != 0 || jobsLeft != 0 {
		t.Fatal("privacy deletion did not cascade")
	}
	call("POST", "/v1/admin/logout", "", "", 204)
	call("GET", "/v1/admin/me", "", "", 401)
	expiring := call("POST", "/v1/admin/login", `{"email":"admin@example.com","password":"a-long-testing-password-123"}`, "", 200)
	bearer = expiring["access_token"].(string)
	if _, err := db.Exec(context.Background(), `UPDATE sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1`, hash(bearer)); err != nil {
		t.Fatal(err)
	}
	call("GET", "/v1/admin/me", "", "", 401)
}

func TestPostgresRateLimitExpiry(t *testing.T) {
	db := testdb.Open(t)
	s := &Server{DB: db, Log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	r := httptest.NewRequest(http.MethodPost, "/", nil)
	r.RemoteAddr = "203.0.113.5:100"
	for i := 0; i < 2; i++ {
		w := httptest.NewRecorder()
		if !s.rateLimit(w, r, "test", 2, time.Minute) {
			t.Fatal("premature limit")
		}
	}
	w := httptest.NewRecorder()
	if s.rateLimit(w, r, "test", 2, time.Minute) || w.Code != 429 {
		t.Fatal("missing limit")
	}
	if _, err := db.Exec(context.Background(), `UPDATE rate_limits SET expires_at=now()-interval '1 second'`); err != nil {
		t.Fatal(err)
	}
	if !s.rateLimit(httptest.NewRecorder(), r, "test", 2, time.Minute) {
		t.Fatal("expired limit not reset")
	}
}

func TestPostgresTrustedProxy(t *testing.T) {
	db := testdb.Open(t)
	s := &Server{DB: db, Log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	r := httptest.NewRequest(http.MethodPost, "/", nil)
	r.RemoteAddr = "203.0.113.10:1234"
	r.Header.Set("X-Forwarded-For", "198.51.100.20")
	if !s.rateLimit(httptest.NewRecorder(), r, "proxy", 1, time.Minute) {
		t.Fatal("first request limited")
	}
	r.Header.Set("X-Forwarded-For", "198.51.100.21")
	if s.rateLimit(httptest.NewRecorder(), r, "proxy", 1, time.Minute) {
		t.Fatal("untrusted header bypassed IP limit")
	}
	s.Config.TrustProxy = true
	if !s.rateLimit(httptest.NewRecorder(), r, "proxy", 1, time.Minute) {
		t.Fatal("trusted client IP not used")
	}
}
