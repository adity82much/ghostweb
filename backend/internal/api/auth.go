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
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

func validEmail(v string) bool {
	a, err := mail.ParseAddress(v)
	return err == nil && a.Address == v && len(v) <= 254 && strings.Contains(v, ".")
}

func CreateAdmin(ctx context.Context, db *pgxpool.Pool, email, password string) error {
	email = strings.ToLower(strings.TrimSpace(email))
	if !validEmail(email) {
		return fmt.Errorf("invalid email")
	}
	if len(password) < 14 || len(password) > 72 {
		return fmt.Errorf("admin password must be 14..72 bytes")
	}
	b, err := bcrypt.GenerateFromPassword([]byte(password), 12)
	if err != nil {
		return err
	}
	_, err = db.Exec(ctx, `INSERT INTO admins(email,password_hash) VALUES($1,$2)`, email, string(b))
	return err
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
	var id, passwordHash string
	err := s.DB.QueryRow(r.Context(), `SELECT id,password_hash FROM admins WHERE email=$1`, strings.ToLower(strings.TrimSpace(in.Email))).Scan(&id, &passwordHash)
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
	if _, err = s.DB.Exec(r.Context(), `INSERT INTO sessions(token_hash,admin_id,expires_at) VALUES($1,$2,$3)`, hash(value), id, expires); err != nil {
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
