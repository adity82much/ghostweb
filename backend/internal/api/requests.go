package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

var Services = []string{"LinkedIn", "Blogs", "Articles", "Newsletters", "SEO pages", "Technical docs", "Not sure yet"}
var statuses = map[string]bool{"new": true, "contacted": true, "in_progress": true, "delivered": true, "closed": true}

type SampleInput struct {
	Name          string   `json:"name"`
	Email         string   `json:"email"`
	Services      []string `json:"services"`
	WritingSample string   `json:"writing_sample"`
	Website       string   `json:"website"` // Honeypot; legitimate clients leave it empty.
}

func (in *SampleInput) Validate() error {
	if strings.Contains(in.Name+in.Email+in.WritingSample, "\x00") {
		return fmt.Errorf("text must not contain null characters")
	}
	in.Name = strings.TrimSpace(in.Name)
	in.Email = strings.ToLower(strings.TrimSpace(in.Email))
	in.WritingSample = strings.TrimSpace(in.WritingSample)
	if n := utf8.RuneCountInString(in.Name); n < 2 || n > 100 {
		return fmt.Errorf("name must be 2..100 characters")
	}
	if !validEmail(in.Email) {
		return fmt.Errorf("valid email is required")
	}
	if utf8.RuneCountInString(in.WritingSample) > 20000 {
		return fmt.Errorf("writing_sample must be at most 20000 characters")
	}
	if len(in.Services) < 1 || len(in.Services) > len(Services) {
		return fmt.Errorf("select one or more services")
	}
	seen := map[string]bool{}
	for _, v := range in.Services {
		found := false
		for _, s := range Services {
			if s == v {
				found = true
				break
			}
		}
		if !found || seen[v] {
			return fmt.Errorf("invalid or duplicate service")
		}
		seen[v] = true
	}
	sort.Strings(in.Services)
	return nil
}

type SampleRequest struct {
	ID            string    `json:"id"`
	Name          string    `json:"name"`
	Email         string    `json:"email"`
	Services      []string  `json:"services"`
	WritingSample string    `json:"writing_sample"`
	Status        string    `json:"status"`
	InternalNotes string    `json:"internal_notes"`
	CreatedAt     time.Time `json:"created_at"`
	UpdatedAt     time.Time `json:"updated_at"`
}

const requestColumns = `id,name,email,services,writing_sample,status,internal_notes,created_at,updated_at`

func scanRequest(row pgx.Row) (SampleRequest, error) {
	var v SampleRequest
	err := row.Scan(&v.ID, &v.Name, &v.Email, &v.Services, &v.WritingSample, &v.Status, &v.InternalNotes, &v.CreatedAt, &v.UpdatedAt)
	return v, err
}

func (s *Server) createRequest(w http.ResponseWriter, r *http.Request) {
	if !s.rateLimit(w, r, "sample", 5, time.Hour) {
		return
	}
	var in SampleInput
	if !decode(w, r, &in) {
		return
	}
	if in.Website != "" {
		problem(w, 422, "validation", "submission rejected")
		return
	}
	if err := in.Validate(); err != nil {
		problem(w, 422, "validation", err.Error())
		return
	}
	key := r.Header.Get("Idempotency-Key")
	if !validUUID(key) {
		problem(w, 400, "idempotency_key", "Idempotency-Key must be a UUID")
		return
	}
	b, _ := json.Marshal(in)
	payloadHash := hash(string(b))
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		s.fail(w, err)
		return
	}
	defer tx.Rollback(r.Context())
	var id string
	var created time.Time
	err = tx.QueryRow(r.Context(), `INSERT INTO sample_requests(name,email,services,writing_sample,idempotency_key,payload_hash) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id,created_at`, in.Name, in.Email, in.Services, in.WritingSample, key, payloadHash).Scan(&id, &created)
	status := http.StatusCreated
	if errors.Is(err, pgx.ErrNoRows) {
		var previousHash string
		err = tx.QueryRow(r.Context(), `SELECT id,created_at,payload_hash FROM sample_requests WHERE idempotency_key=$1`, key).Scan(&id, &created, &previousHash)
		if err == nil && previousHash != payloadHash {
			problem(w, 409, "idempotency_conflict", "key already used with a different payload")
			return
		}
		status = http.StatusOK
	}
	if err != nil {
		s.fail(w, err)
		return
	}
	if status == http.StatusCreated {
		if _, err = tx.Exec(r.Context(), `INSERT INTO notification_jobs(request_id) VALUES($1)`, id); err != nil {
			s.fail(w, err)
			return
		}
	}
	if err = tx.Commit(r.Context()); err != nil {
		s.fail(w, err)
		return
	}
	respond(w, status, map[string]any{"id": id, "created_at": created, "message": "Your request has been saved. The studio will follow up by email."})
}

func pagination(w http.ResponseWriter, r *http.Request) (int, int, bool) {
	limit, offset := 25, 0
	var err error
	if v := r.URL.Query().Get("limit"); v != "" {
		limit, err = strconv.Atoi(v)
		if err != nil {
			problem(w, 400, "pagination", "invalid limit")
			return 0, 0, false
		}
	}
	if v := r.URL.Query().Get("offset"); v != "" {
		offset, err = strconv.Atoi(v)
		if err != nil {
			problem(w, 400, "pagination", "invalid offset")
			return 0, 0, false
		}
	}
	if limit < 1 || limit > 100 || offset < 0 || offset > 1000000 {
		problem(w, 400, "pagination", "limit must be 1..100 and offset 0..1000000")
		return 0, 0, false
	}
	return limit, offset, true
}

func (s *Server) listRequests(w http.ResponseWriter, r *http.Request) {
	limit, offset, ok := pagination(w, r)
	if !ok {
		return
	}
	status := r.URL.Query().Get("status")
	if status != "" && !statuses[status] {
		problem(w, 400, "status", "invalid status filter")
		return
	}
	rows, err := s.DB.Query(r.Context(), `SELECT `+requestColumns+` FROM sample_requests WHERE ($1='' OR status=$1) ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3`, status, limit, offset)
	if err != nil {
		s.fail(w, err)
		return
	}
	defer rows.Close()
	items := []SampleRequest{}
	for rows.Next() {
		v, err := scanRequest(rows)
		if err != nil {
			s.fail(w, err)
			return
		}
		items = append(items, v)
	}
	if err = rows.Err(); err != nil {
		s.fail(w, err)
		return
	}
	respond(w, 200, map[string]any{"items": items, "limit": limit, "offset": offset})
}

func (s *Server) getRequest(w http.ResponseWriter, r *http.Request) {
	id, ok := requestID(w, r)
	if !ok {
		return
	}
	v, err := scanRequest(s.DB.QueryRow(r.Context(), `SELECT `+requestColumns+` FROM sample_requests WHERE id=$1`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		problem(w, 404, "not_found", "request not found")
		return
	}
	if err != nil {
		s.fail(w, err)
		return
	}
	respond(w, 200, v)
}

func (s *Server) updateRequest(w http.ResponseWriter, r *http.Request) {
	id, ok := requestID(w, r)
	if !ok {
		return
	}
	var in struct {
		Status    *string   `json:"status"`
		Notes     *string   `json:"internal_notes"`
		UpdatedAt time.Time `json:"updated_at"`
	}
	if !decode(w, r, &in) {
		return
	}
	if (in.Status == nil && in.Notes == nil) || in.UpdatedAt.IsZero() || (in.Status != nil && !statuses[*in.Status]) || (in.Notes != nil && (utf8.RuneCountInString(*in.Notes) > 20000 || strings.Contains(*in.Notes, "\x00"))) {
		problem(w, 422, "validation", "provide status or notes, and the current updated_at for concurrency protection")
		return
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		s.fail(w, err)
		return
	}
	defer tx.Rollback(r.Context())
	v, err := scanRequest(tx.QueryRow(r.Context(), `UPDATE sample_requests SET status=COALESCE($2,status),internal_notes=COALESCE($3,internal_notes),updated_at=clock_timestamp() WHERE id=$1 AND updated_at=$4 RETURNING `+requestColumns, id, in.Status, in.Notes, in.UpdatedAt))
	if errors.Is(err, pgx.ErrNoRows) {
		problem(w, 409, "conflict", "request changed or does not exist; reload before editing")
		return
	}
	if err != nil {
		s.fail(w, err)
		return
	}
	if _, err = tx.Exec(r.Context(), `INSERT INTO audit_events(admin_id,action,request_id) VALUES($1,'request.updated',$2)`, adminID(r), id); err != nil {
		s.fail(w, err)
		return
	}
	if err = tx.Commit(r.Context()); err != nil {
		s.fail(w, err)
		return
	}
	respond(w, 200, v)
}

func (s *Server) deleteRequest(w http.ResponseWriter, r *http.Request) {
	id, ok := requestID(w, r)
	if !ok {
		return
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		s.fail(w, err)
		return
	}
	defer tx.Rollback(r.Context())
	tag, err := tx.Exec(r.Context(), `DELETE FROM sample_requests WHERE id=$1`, id)
	if err != nil {
		s.fail(w, err)
		return
	}
	if tag.RowsAffected() == 0 {
		problem(w, 404, "not_found", "request not found")
		return
	}
	// Do not retain a deleted person's identifier or content in the audit log.
	if _, err = tx.Exec(r.Context(), `INSERT INTO audit_events(admin_id,action) VALUES($1,'request.deleted')`, adminID(r)); err != nil {
		s.fail(w, err)
		return
	}
	if err = tx.Commit(r.Context()); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(204)
}
