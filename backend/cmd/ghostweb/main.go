package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"ghostweb/internal/api"
	"ghostweb/internal/config"
	"ghostweb/internal/database"
	"ghostweb/internal/worker"
)

func main() {
	if err := run(); err != nil {
		slog.Error("startup failed", "error", err)
		os.Exit(1)
	}
}

func run() error {
	if err := config.LoadEnv(".env"); err != nil {
		return err
	}
	c, err := config.Load()
	if err != nil {
		return err
	}
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	openCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	db, err := database.Open(openCtx, c.DatabaseURL)
	if err != nil {
		return err
	}
	defer db.Close()
	command := "serve"
	if len(os.Args) > 1 {
		command = os.Args[1]
	}
	switch command {
	case "migrate":
		if err = database.Migrate(ctx, db); err != nil {
			return err
		}
		log.Info("migrations applied")
		return nil
	case "create-admin", "reset-admin-password":
		password := os.Getenv("GHOSTWEB_ADMIN_PASSWORD")
		if password == "" {
			return fmt.Errorf("set GHOSTWEB_ADMIN_PASSWORD (14..72 bytes) and GHOSTWEB_ADMIN_EMAIL")
		}
		if command == "reset-admin-password" {
			changed, err := api.ResetAdminPassword(ctx, db, os.Getenv("GHOSTWEB_ADMIN_EMAIL"), password)
			if err != nil {
				return err
			}
			if changed {
				log.Info("admin password reset; previous sessions revoked")
			} else {
				log.Info("admin password already matches; no changes made")
			}
			return nil
		}
		if err = api.CreateAdmin(ctx, db, os.Getenv("GHOSTWEB_ADMIN_EMAIL"), password); err != nil {
			return err
		}
		log.Info("admin created")
		return nil
	case "serve":
	default:
		return fmt.Errorf("usage: ghostweb [serve|migrate|create-admin|reset-admin-password]")
	}
	// Migrations are explicit so the runtime DB role need not own the schema.
	var migrated bool
	if err = db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version='001_initial.sql')`).Scan(&migrated); err != nil || !migrated {
		return fmt.Errorf("run ghostweb migrate before serve")
	}
	s := &api.Server{DB: db, Config: c, Log: log, Revision: os.Getenv("RENDER_GIT_COMMIT")}
	httpServer := &http.Server{Addr: c.Addr, Handler: s.Handler(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 20 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 32 << 10}
	w := &worker.Worker{DB: db, Config: c, Log: log}
	workerDone := make(chan struct{})
	go func() { defer close(workerDone); w.Run(ctx) }()
	errCh := make(chan error, 1)
	go func() { log.Info("api listening", "address", c.Addr); errCh <- httpServer.ListenAndServe() }()
	select {
	case <-ctx.Done():
	case err = <-errCh:
		if !errors.Is(err, http.ErrServerClosed) {
			stop()
			<-workerDone
			return err
		}
	}
	stop()
	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer shutdownCancel()
	err = httpServer.Shutdown(shutdownCtx)
	<-workerDone
	return err
}
