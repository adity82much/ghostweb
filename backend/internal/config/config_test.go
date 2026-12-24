package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLoad(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://user:password@localhost/db?sslmode=disable")
	t.Setenv("APP_ENV", "development")
	t.Setenv("ALLOWED_ORIGINS", "http://localhost:5173")
	t.Setenv("SESSION_HOURS", "12")
	t.Setenv("TRUST_PROXY", "false")
	t.Setenv("RESEND_API_KEY", "")
	t.Setenv("MAIL_FROM", "")
	t.Setenv("STUDIO_EMAIL", "")
	if _, err := Load(); err != nil {
		t.Fatal(err)
	}
	t.Setenv("SESSION_HOURS", "999")
	if _, err := Load(); err == nil {
		t.Fatal("accepted excessive session duration")
	}
	t.Setenv("SESSION_HOURS", "12")
	t.Setenv("APP_ENV", "production")
	if _, err := Load(); err == nil {
		t.Fatal("production should reject HTTP origin")
	}
	t.Setenv("ALLOWED_ORIGINS", "https://ghostweb-adv1.vercel.app")
	if _, err := Load(); err == nil {
		t.Fatal("production should reject unverified DB TLS")
	}
	t.Setenv("DATABASE_URL", "postgres://user:password@localhost/db?sslmode=verify-full")
	if _, err := Load(); err != nil {
		t.Fatal(err)
	}
	t.Setenv("RESEND_API_KEY", "partial")
	if _, err := Load(); err == nil {
		t.Fatal("accepted partial email config")
	}
}

func TestEnvFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "env")
	t.Setenv("EXISTING", "keep")
	if err := os.WriteFile(path, []byte("# comment\nEXISTING=replace\nGHOSTWEB_ENV_FILE_TEST='loaded'\n"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Unsetenv("GHOSTWEB_ENV_FILE_TEST") })
	if err := LoadEnv(path); err != nil {
		t.Fatal(err)
	}
	if os.Getenv("EXISTING") != "keep" || os.Getenv("GHOSTWEB_ENV_FILE_TEST") != "loaded" {
		t.Fatal("env precedence failed")
	}
	if err := LoadEnv(filepath.Join(dir, "missing")); err != nil {
		t.Fatal(err)
	}
}
