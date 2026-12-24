package worker

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"time"

	"ghostweb/internal/config"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Worker struct {
	DB       *pgxpool.Pool
	Config   config.Config
	Log      *slog.Logger
	Client   *http.Client
	Endpoint string
}

func (w *Worker) Run(ctx context.Context) {
	if w.Config.ResendKey == "" {
		w.Log.Info("email disabled; notification jobs will remain pending")
	}
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	cleanup := time.NewTicker(time.Hour)
	defer cleanup.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if w.Config.ResendKey != "" {
				if err := w.ProcessOne(ctx); err != nil {
					w.Log.Error("notification worker", "error", err)
				}
			}
		case <-cleanup.C:
			if _, err := w.DB.Exec(ctx, `DELETE FROM sessions WHERE expires_at<now(); DELETE FROM rate_limits WHERE expires_at<now()`); err != nil {
				w.Log.Error("cleanup failed", "error", err)
			}
		}
	}
}

// A PostgreSQL outbox, committed with the request, avoids lost notifications.
// Row locking and leases allow multiple API instances without Redis.
func (w *Worker) ProcessOne(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	var id, request string
	var attempt int
	err := w.DB.QueryRow(ctx, `WITH candidate AS (
	 SELECT id FROM notification_jobs WHERE (state='pending' AND available_at<=now()) OR (state='processing' AND locked_until<now())
	 ORDER BY available_at FOR UPDATE SKIP LOCKED LIMIT 1
	) UPDATE notification_jobs j SET state='processing',locked_until=now()+interval '2 minutes',attempts=attempts+1
	FROM candidate c WHERE j.id=c.id RETURNING j.id,j.request_id,j.attempts`).Scan(&id, &request, &attempt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	var name, email string
	var services []string
	err = w.DB.QueryRow(ctx, `SELECT name,email,services FROM sample_requests WHERE id=$1`, request).Scan(&name, &email, &services)
	if err == nil {
		err = w.send(ctx, id, request, name, email, services)
	}
	if err == nil {
		_, err = w.DB.Exec(ctx, `UPDATE notification_jobs SET state='sent',locked_until=NULL,last_error='' WHERE id=$1 AND attempts=$2`, id, attempt)
		return err
	}
	state := "pending"
	if attempt >= 5 {
		state = "failed"
	}
	delay := time.Duration(1<<min(attempt, 10)) * time.Minute
	// Store only a safe error category, never provider response bodies or credentials.
	_, dbErr := w.DB.Exec(ctx, `UPDATE notification_jobs SET state=$2,locked_until=NULL,available_at=now()+$3::integer*interval '1 second',last_error='notification delivery failed; inspect server logs' WHERE id=$1 AND attempts=$4`, id, state, int(delay.Seconds()), attempt)
	w.Log.Error("email delivery failed", "job_id", id, "attempt", attempt, "error", err)
	return dbErr
}

func (w *Worker) send(ctx context.Context, id, request, name, email string, services []string) error {
	payload := map[string]any{"from": w.Config.MailFrom, "to": []string{w.Config.StudioEmail}, "subject": "GhostWeb: new free-sample request", "text": fmt.Sprintf("New request: %s\nName: %s\nEmail: %s\nServices: %v\n\nRead the writing sample in the authenticated admin API. No automatic customer follow-up is sent.", request, name, email, services)}
	b, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	endpoint := w.Endpoint
	if endpoint == "" {
		endpoint = "https://api.resend.com/emails"
	}
	r, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(b))
	if err != nil {
		return err
	}
	r.Header.Set("Authorization", "Bearer "+w.Config.ResendKey)
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Idempotency-Key", "ghostweb-request-"+id)
	client := w.Client
	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}
	resp, err := client.Do(r)
	if err != nil {
		return fmt.Errorf("email provider transport failure")
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("email provider returned HTTP %d", resp.StatusCode)
	}
	return nil
}
