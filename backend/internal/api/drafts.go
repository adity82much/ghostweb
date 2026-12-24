package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

// Scores are supplied by the studio, not invented or claimed as automated audits.
// In particular, nil originality means no external plagiarism assessment was supplied.
type Scorecard struct {
	SEO              *float64 `json:"seo"`
	Readability      *float64 `json:"readability"`
	UserFriendliness *float64 `json:"user_friendliness"`
	AEO              *float64 `json:"aeo"`
	KeywordCoverage  *float64 `json:"keyword_coverage"`
	Originality      *float64 `json:"originality"`
	Methodology      string   `json:"methodology"`
}

func (c Scorecard) valid() bool {
	if strings.Contains(c.Methodology, "\x00") {
		return false
	}
	for _, v := range []*float64{c.SEO, c.Readability, c.UserFriendliness, c.AEO, c.KeywordCoverage, c.Originality} {
		if v != nil && (*v < 0 || *v > 100) {
			return false
		}
	}
	return strings.TrimSpace(c.Methodology) != "" && utf8.RuneCountInString(c.Methodology) <= 5000
}

type Draft struct {
	ID        string    `json:"id"`
	RequestID string    `json:"request_id"`
	Title     string    `json:"title"`
	Content   string    `json:"content"`
	Version   int       `json:"version"`
	Scorecard Scorecard `json:"scorecard"`
	CreatedAt time.Time `json:"created_at"`
}

func (s *Server) createDraft(w http.ResponseWriter, r *http.Request) {
	id, ok := requestID(w, r)
	if !ok {
		return
	}
	var in struct {
		Title     string    `json:"title"`
		Content   string    `json:"content"`
		Scorecard Scorecard `json:"scorecard"`
	}
	if !decode(w, r, &in) {
		return
	}
	in.Title = strings.TrimSpace(in.Title)
	in.Content = strings.TrimSpace(in.Content)
	if in.Title == "" || utf8.RuneCountInString(in.Title) > 200 || in.Content == "" || utf8.RuneCountInString(in.Content) > 100000 || strings.Contains(in.Title+in.Content, "\x00") || !in.Scorecard.valid() {
		problem(w, 422, "validation", "title/content required; scorecard needs methodology and scores between 0 and 100 or null")
		return
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		s.fail(w, err)
		return
	}
	defer tx.Rollback(r.Context())
	var found string
	err = tx.QueryRow(r.Context(), `SELECT id FROM sample_requests WHERE id=$1 FOR UPDATE`, id).Scan(&found)
	if errors.Is(err, pgx.ErrNoRows) {
		problem(w, 404, "not_found", "request not found")
		return
	}
	if err != nil {
		s.fail(w, err)
		return
	}
	b, _ := json.Marshal(in.Scorecard)
	v := Draft{RequestID: id, Title: in.Title, Content: in.Content, Scorecard: in.Scorecard}
	err = tx.QueryRow(r.Context(), `INSERT INTO drafts(request_id,title,content,version,scorecard,created_by) SELECT $1,$2,$3,COALESCE(MAX(version),0)+1,$4,$5 FROM drafts WHERE request_id=$1 RETURNING id,version,created_at`, id, in.Title, in.Content, b, adminID(r)).Scan(&v.ID, &v.Version, &v.CreatedAt)
	if err != nil {
		s.fail(w, err)
		return
	}
	if _, err = tx.Exec(r.Context(), `INSERT INTO audit_events(admin_id,action,request_id) VALUES($1,'draft.created',$2)`, adminID(r), id); err != nil {
		s.fail(w, err)
		return
	}
	if err = tx.Commit(r.Context()); err != nil {
		s.fail(w, err)
		return
	}
	respond(w, 201, v)
}

func (s *Server) listDrafts(w http.ResponseWriter, r *http.Request) {
	id, ok := requestID(w, r)
	if !ok {
		return
	}
	limit, offset, ok := pagination(w, r)
	if !ok {
		return
	}
	var exists bool
	if err := s.DB.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM sample_requests WHERE id=$1)`, id).Scan(&exists); err != nil {
		s.fail(w, err)
		return
	}
	if !exists {
		problem(w, 404, "not_found", "request not found")
		return
	}
	rows, err := s.DB.Query(r.Context(), `SELECT id,request_id,title,content,version,scorecard,created_at FROM drafts WHERE request_id=$1 ORDER BY version DESC LIMIT $2 OFFSET $3`, id, limit, offset)
	if err != nil {
		s.fail(w, err)
		return
	}
	defer rows.Close()
	items := []Draft{}
	for rows.Next() {
		var v Draft
		var b []byte
		if err = rows.Scan(&v.ID, &v.RequestID, &v.Title, &v.Content, &v.Version, &b, &v.CreatedAt); err != nil {
			s.fail(w, err)
			return
		}
		if err = json.Unmarshal(b, &v.Scorecard); err != nil {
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

func (s *Server) auditEvents(w http.ResponseWriter, r *http.Request) {
	limit, offset, ok := pagination(w, r)
	if !ok {
		return
	}
	rows, err := s.DB.Query(r.Context(), `SELECT id,admin_id::text,action,request_id::text,created_at FROM audit_events ORDER BY id DESC LIMIT $1 OFFSET $2`, limit, offset)
	if err != nil {
		s.fail(w, err)
		return
	}
	defer rows.Close()
	items := []map[string]any{}
	for rows.Next() {
		var id int64
		var admin, request *string
		var action string
		var created time.Time
		if err = rows.Scan(&id, &admin, &action, &request, &created); err != nil {
			s.fail(w, err)
			return
		}
		items = append(items, map[string]any{"id": id, "admin_id": admin, "action": action, "request_id": request, "created_at": created})
	}
	if err = rows.Err(); err != nil {
		s.fail(w, err)
		return
	}
	respond(w, 200, map[string]any{"items": items, "limit": limit, "offset": offset})
}

func (s *Server) listJobs(w http.ResponseWriter, r *http.Request) {
	limit, offset, ok := pagination(w, r)
	if !ok {
		return
	}
	rows, err := s.DB.Query(r.Context(), `SELECT id,request_id,state,attempts,available_at,last_error FROM notification_jobs ORDER BY created_at DESC LIMIT $1 OFFSET $2`, limit, offset)
	if err != nil {
		s.fail(w, err)
		return
	}
	defer rows.Close()
	items := []map[string]any{}
	for rows.Next() {
		var id, request, state, lastError string
		var attempts int
		var available time.Time
		if err = rows.Scan(&id, &request, &state, &attempts, &available, &lastError); err != nil {
			s.fail(w, err)
			return
		}
		items = append(items, map[string]any{"id": id, "request_id": request, "state": state, "attempts": attempts, "available_at": available, "last_error": lastError})
	}
	if err = rows.Err(); err != nil {
		s.fail(w, err)
		return
	}
	respond(w, 200, map[string]any{"items": items, "limit": limit, "offset": offset})
}

func (s *Server) retryJob(w http.ResponseWriter, r *http.Request) {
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
	tag, err := tx.Exec(r.Context(), `UPDATE notification_jobs SET state='pending',attempts=0,available_at=now(),locked_until=NULL,last_error='' WHERE id=$1 AND state='failed'`, id)
	if err != nil {
		s.fail(w, err)
		return
	}
	if tag.RowsAffected() == 0 {
		problem(w, 409, "conflict", "only failed jobs can be retried")
		return
	}
	if _, err = tx.Exec(r.Context(), `INSERT INTO audit_events(admin_id,action) VALUES($1,'notification.retried')`, adminID(r)); err != nil {
		s.fail(w, err)
		return
	}
	if err = tx.Commit(r.Context()); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(204)
}
