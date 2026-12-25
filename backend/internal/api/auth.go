package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/mail"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

func validEmail(v string) bool {
	a, err := mail.ParseAddress(v)
	return err == nil && a.Address == v && len(v) <= 254 && strings.Contains(v, ".")
}

func validateAdminCredentials(email, password string) (string, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	if !validEmail(email) {
		return "", fmt.Errorf("invalid email")
	}
	if len(password) < 14 || len(password) > 72 {
		return "", fmt.Errorf("admin password must be 14..72 bytes (ASCII letters, numbers and symbols each count as one byte)")
	}
	return email, nil
}

func CreateAdmin(ctx context.Context, db *pgxpool.Pool, email, password string) error {
	email, err := validateAdminCredentials(email, password)
	if err != nil {
		return err
	}
	b, err := bcrypt.GenerateFromPassword([]byte(password), 12)
	if err != nil {
		return err
	}
	_, err = db.Exec(ctx, `INSERT INTO admins(email,password_hash) VALUES($1,$2)`, email, string(b))
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.ConstraintName == "admins_email_key" {
		return fmt.Errorf("admin already exists; use reset-admin-password to change its password, and remove create-admin from the server start command")
	}
	return err
}

// ResetAdminPassword is a private CLI operation, never a public HTTP endpoint.
// It preserves the account and its work, revokes its sessions on a change, and
// can safely be repeated with the same password without logging the user out.
func ResetAdminPassword(ctx context.Context, db *pgxpool.Pool, email, password string) (bool, error) {
	email, err := validateAdminCredentials(email, password)
	if err != nil {
		return false, err
	}
	tx, err := db.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)
	var id, currentHash string
	err = tx.QueryRow(ctx, `SELECT id,password_hash FROM admins WHERE email=$1 FOR UPDATE`, email).Scan(&id, &currentHash)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, fmt.Errorf("admin account not found; check GHOSTWEB_ADMIN_EMAIL (no account was created)")
	}
	if err != nil {
		return false, err
	}
	if bcrypt.CompareHashAndPassword([]byte(currentHash), []byte(password)) == nil {
		return false, nil
	}
	b, err := bcrypt.GenerateFromPassword([]byte(password), 12)
	if err != nil {
		return false, err
	}
	if _, err = tx.Exec(ctx, `UPDATE admins SET password_hash=$1 WHERE id=$2`, string(b), id); err != nil {
		return false, err
	}
	if _, err = tx.Exec(ctx, `DELETE FROM sessions WHERE admin_id=$1`, id); err != nil {
		return false, err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO audit_events(admin_id,action) VALUES($1,'admin.password_reset')`, id); err != nil {
		return false, err
	}
	if err = tx.Commit(ctx); err != nil {
		return false, err
	}
	return true, nil
}

// A fixed, valid bcrypt hash ensures unknown accounts pay the same password-check cost.
var dummyHash, _ = bcrypt.GenerateFromPassword([]byte("not-a-real-account-password"), 12)

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	if !s.rateLimit(w, r, "login", 10, 15*time.Minute) {
		return
	}
	var in struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if !decode(w, r, &in) {
		return
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		s.fail(w, err)
		return
	}
	defer tx.Rollback(r.Context())
	var id, passwordHash string
	// A reset takes an exclusive row lock, so a login using the old password
	// cannot create a session after that reset has revoked existing sessions.
	err = tx.QueryRow(r.Context(), `SELECT id,password_hash FROM admins WHERE email=$1 FOR SHARE`, strings.ToLower(strings.TrimSpace(in.Email))).Scan(&id, &passwordHash)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		s.fail(w, err)
		return
	}
	check := []byte(passwordHash)
	if err != nil {
		check = dummyHash
	}
	match := bcrypt.CompareHashAndPassword(check, []byte(in.Password))
	if err != nil || match != nil {
		problem(w, 401, "credentials", "invalid email or password")
		return
	}
	value := token(32)
	expires := time.Now().UTC().Add(time.Duration(s.Config.SessionHours) * time.Hour)
	if _, err = tx.Exec(r.Context(), `INSERT INTO sessions(token_hash,admin_id,expires_at) VALUES($1,$2,$3)`, hash(value), id, expires); err != nil {
		s.fail(w, err)
		return
	}
	if err = tx.Commit(r.Context()); err != nil {
		s.fail(w, err)
		return
	}
	respond(w, 200, map[string]any{"access_token": value, "token_type": "Bearer", "expires_at": expires})
}

func (s *Server) auth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		value, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok || len(value) != 64 {
			problem(w, 401, "unauthorized", "valid bearer token required")
			return
		}
		var id string
		err := s.DB.QueryRow(r.Context(), `SELECT admin_id FROM sessions WHERE token_hash=$1 AND expires_at>now()`, hash(value)).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			problem(w, 401, "unauthorized", "session expired or invalid")
			return
		}
		if err != nil {
			s.fail(w, err)
			return
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), adminKey, id)))
	})
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	_, err := s.DB.Exec(r.Context(), `DELETE FROM sessions WHERE token_hash=$1`, hash(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")))
	if err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(204)
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	var email string
	if err := s.DB.QueryRow(r.Context(), `SELECT email FROM admins WHERE id=$1`, adminID(r)).Scan(&email); err != nil {
		s.fail(w, err)
		return
	}
	respond(w, 200, map[string]string{"id": adminID(r), "email": email})
}
