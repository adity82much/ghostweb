package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"ghostweb/internal/config"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Server struct {
	DB       *pgxpool.Pool
	Config   config.Config
	Log      *slog.Logger
	Revision string
}
type contextKey string

const adminKey contextKey = "admin"

func (s *Server) Handler() http.Handler {
	m := http.NewServeMux()
	m.Handle("GET /admin/", dashboard())
	m.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		body := map[string]string{"status": "ok"}
		if s.Revision != "" {
			body["revision"] = s.Revision
		}
		respond(w, 200, body)
	})
	m.HandleFunc("GET /readyz", s.ready)
	m.HandleFunc("GET /v1/services", func(w http.ResponseWriter, r *http.Request) { respond(w, 200, map[string]any{"services": Services}) })
	m.HandleFunc("POST /v1/sample-requests", s.createRequest)
	m.HandleFunc("POST /v1/admin/login", s.login)
	m.Handle("POST /v1/admin/logout", s.auth(http.HandlerFunc(s.logout)))
	m.Handle("GET /v1/admin/me", s.auth(http.HandlerFunc(s.me)))
	m.Handle("GET /v1/admin/requests", s.auth(http.HandlerFunc(s.listRequests)))
	m.Handle("GET /v1/admin/requests/{id}", s.auth(http.HandlerFunc(s.getRequest)))
	m.Handle("PATCH /v1/admin/requests/{id}", s.auth(http.HandlerFunc(s.updateRequest)))
	m.Handle("DELETE /v1/admin/requests/{id}", s.auth(http.HandlerFunc(s.deleteRequest)))
	m.Handle("POST /v1/admin/requests/{id}/drafts", s.auth(http.HandlerFunc(s.createDraft)))
	m.Handle("GET /v1/admin/requests/{id}/drafts", s.auth(http.HandlerFunc(s.listDrafts)))
	m.Handle("GET /v1/admin/audit-events", s.auth(http.HandlerFunc(s.auditEvents)))
	m.Handle("GET /v1/admin/jobs", s.auth(http.HandlerFunc(s.listJobs)))
	m.Handle("POST /v1/admin/jobs/{id}/retry", s.auth(http.HandlerFunc(s.retryJob)))
	return s.middleware(m)
}

func (s *Server) ready(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := s.DB.Ping(ctx); err != nil {
		problem(w, 503, "unavailable", "database unavailable")
		return
	}
	respond(w, 200, map[string]string{"status": "ready"})
}

func (s *Server) middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		id := token(12)
		w.Header().Set("X-Request-ID", id)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Frame-Options", "DENY")
		defer func() {
			if v := recover(); v != nil {
				s.Log.Error("request panic", "request_id", id, "panic", v)
				problem(w, 500, "internal", "internal server error")
			}
			s.Log.Info("http", "request_id", id, "method", r.Method, "path", r.URL.Path, "duration_ms", time.Since(start).Milliseconds())
		}()
		origin := r.Header.Get("Origin")
		if origin != "" {
			w.Header().Add("Vary", "Origin")
			// The embedded dashboard is served by this API and is same-origin.
			// Other browser origins must be explicitly configured.
			allowed := origin == "https://"+r.Host || (s.Config.Env != "production" && origin == "http://"+r.Host)
			for _, o := range s.Config.Origins {
				if o == origin {
					allowed = true
					break
				}
			}
			if !allowed {
				problem(w, 403, "origin", "origin not allowed")
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, Idempotency-Key")
			w.Header().Set("Access-Control-Expose-Headers", "X-Request-ID, Retry-After")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(204)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	ct, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || ct != "application/json" {
		problem(w, 415, "content_type", "use application/json")
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, 512<<10)
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if err = d.Decode(v); err != nil {
		var large *http.MaxBytesError
		if errors.As(err, &large) {
			problem(w, 413, "body_too_large", "request too large")
		} else {
			problem(w, 400, "invalid_json", "invalid JSON or unknown fields")
		}
		return false
	}
	if err = d.Decode(new(any)); err != io.EOF {
		problem(w, 400, "invalid_json", "expected exactly one JSON object")
		return false
	}
	return true
}

func respond(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func problem(w http.ResponseWriter, status int, code, message string) {
	respond(w, status, map[string]any{"error": map[string]string{"code": code, "message": message}})
}
func token(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}
func hash(v string) string { b := sha256.Sum256([]byte(v)); return hex.EncodeToString(b[:]) }

func validUUID(v string) bool {
	if len(v) != 36 || v[8] != '-' || v[13] != '-' || v[18] != '-' || v[23] != '-' {
		return false
	}
	_, err := hex.DecodeString(strings.ReplaceAll(v, "-", ""))
	return err == nil
}

func requestID(w http.ResponseWriter, r *http.Request) (string, bool) {
	id := r.PathValue("id")
	if !validUUID(id) {
		problem(w, 400, "invalid_id", "invalid UUID")
		return "", false
	}
	return id, true
}
func adminID(r *http.Request) string { id, _ := r.Context().Value(adminKey).(string); return id }

func (s *Server) rateLimit(w http.ResponseWriter, r *http.Request, kind string, limit int, window time.Duration) bool {
	ip, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		ip = r.RemoteAddr
	}
	if s.Config.TrustProxy {
		if v := strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-For"), ",")[0]); net.ParseIP(v) != nil {
			ip = v
		}
	}
	key := kind + ":" + hash(ip)
	var hits int
	err = s.DB.QueryRow(r.Context(), `INSERT INTO rate_limits(key,hits,expires_at) VALUES($1,1,now()+$2::integer*interval '1 second')
	ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN rate_limits.expires_at<=now() THEN 1 ELSE rate_limits.hits+1 END,
	expires_at=CASE WHEN rate_limits.expires_at<=now() THEN EXCLUDED.expires_at ELSE rate_limits.expires_at END RETURNING hits`, key, int(window.Seconds())).Scan(&hits)
	if err != nil {
		s.fail(w, err)
		return false
	}
	if hits > limit {
		w.Header().Set("Retry-After", strconv.Itoa(int(window.Seconds())))
		problem(w, 429, "rate_limited", "too many requests; try again later")
		return false
	}
	return true
}

func (s *Server) fail(w http.ResponseWriter, err error) {
	s.Log.Error("database operation failed", "error", err)
	problem(w, 500, "internal", "internal server error")
}
