package api

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"ghostweb/internal/config"
	"ghostweb/internal/testdb"
	"golang.org/x/crypto/bcrypt"
)

func TestAdminCredentialValidation(t *testing.T) {
	for _, tt := range []struct {
		name, email, password string
		want                  bool
	}{
		{"normalized email", " ADMIN@example.com ", "A-long-password-123", true},
		{"minimum", "admin@example.com", strings.Repeat("x", 14), true},
		{"maximum", "admin@example.com", strings.Repeat("x", 72), true},
		{"ten characters", "admin@example.com", "Abc12345@X", false},
		{"too long", "admin@example.com", strings.Repeat("x", 73), false},
		{"unicode exceeds byte limit", "admin@example.com", strings.Repeat("界", 25), false},
		{"invalid email", "not-an-email", "A-long-password-123", false},
	} {
		t.Run(tt.name, func(t *testing.T) {
			email, err := validateAdminCredentials(tt.email, tt.password)
			if (err == nil) != tt.want {
				t.Fatalf("valid=%v, error=%v", tt.want, err)
			}
			if tt.want && email != "admin@example.com" {
				t.Fatalf("email was not normalized: %q", email)
			}
			if !tt.want {
				if _, err := ResetAdminPassword(context.Background(), nil, tt.email, tt.password); err == nil {
					t.Fatal("reset should reject invalid input before using the database")
				}
			}
		})
	}
}

func TestHealthReportsDeploymentRevision(t *testing.T) {
	const revision = "1234567890abcdef1234567890abcdef12345678"
	s := &Server{Revision: revision, Log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	var body map[string]string
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if w.Code != http.StatusOK || body["status"] != "ok" || body["revision"] != revision {
		t.Fatalf("health response did not identify the deployed code: %s", w.Body.String())
	}
}

func TestPostgresAdminPasswordReset(t *testing.T) {
	db := testdb.Open(t)
	ctx := context.Background()
	const email = "admin@example.com"
	const oldPassword = "Original-testing-password-123"
	const newPassword = "Replacement-testing-password-456"
	if err := CreateAdmin(ctx, db, email, oldPassword); err != nil {
		t.Fatal(err)
	}
	if err := CreateAdmin(ctx, db, email, oldPassword); err == nil || !strings.Contains(err.Error(), "reset-admin-password") {
		t.Fatal("duplicate account creation should explain how to reset the existing account")
	}
	if err := CreateAdmin(ctx, db, "other@example.com", oldPassword); err != nil {
		t.Fatal(err)
	}
	s := &Server{DB: db, Config: config.Config{SessionHours: 12}, Log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	h := s.Handler()
	login := func(account, password string, want int) string {
		t.Helper()
		body, err := json.Marshal(map[string]string{"email": account, "password": password})
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest(http.MethodPost, "/v1/admin/login", strings.NewReader(string(body)))
		r.RemoteAddr = "198.51.100.45:1234"
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("login: got %d want %d: %s", w.Code, want, w.Body.String())
		}
		var result struct {
			Token string `json:"access_token"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result.Token
	}
	checkSession := func(value string, want int) {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/v1/admin/me", nil)
		r.Header.Set("Authorization", "Bearer "+value)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("session: got %d want %d", w.Code, want)
		}
	}
	oldSession := login(email, oldPassword, http.StatusOK)
	otherSession := login("other@example.com", oldPassword, http.StatusOK)
	checkSession(oldSession, http.StatusOK)

	changed, err := ResetAdminPassword(ctx, db, " ADMIN@example.com ", newPassword)
	if err != nil || !changed {
		t.Fatalf("reset: changed=%v error=%v", changed, err)
	}
	checkSession(oldSession, http.StatusUnauthorized)
	checkSession(otherSession, http.StatusOK)
	login(email, oldPassword, http.StatusUnauthorized)
	newSession := login(email, newPassword, http.StatusOK)
	checkSession(newSession, http.StatusOK)

	// A retry must not invalidate sessions created after the first reset.
	changed, err = ResetAdminPassword(ctx, db, email, newPassword)
	if err != nil || changed {
		t.Fatalf("repeat reset: changed=%v error=%v", changed, err)
	}
	checkSession(newSession, http.StatusOK)
	changed, err = ResetAdminPassword(ctx, db, "missing@example.com", newPassword)
	if err == nil || changed {
		t.Fatal("reset must not silently create a missing admin")
	}
	if changed, err = ResetAdminPassword(ctx, db, email, "too-short"); err == nil || changed {
		t.Fatal("invalid reset must fail without modifying the existing password")
	}
	checkSession(newSession, http.StatusOK)

	var adminCount, auditCount int
	if err = db.QueryRow(ctx, `SELECT (SELECT count(*) FROM admins),(SELECT count(*) FROM audit_events WHERE action='admin.password_reset')`).Scan(&adminCount, &auditCount); err != nil {
		t.Fatal(err)
	}
	if adminCount != 2 || auditCount != 1 {
		t.Fatalf("unexpected changes: admins=%d reset events=%d", adminCount, auditCount)
	}
	var stored string
	if err = db.QueryRow(ctx, `SELECT password_hash FROM admins WHERE email=$1`, email).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored == newPassword || bcrypt.CompareHashAndPassword([]byte(stored), []byte(newPassword)) != nil {
		t.Fatal("new password must be stored as a valid bcrypt hash")
	}
}
