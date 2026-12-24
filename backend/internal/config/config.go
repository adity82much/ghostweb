package config

import (
	"bufio"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	Env, Addr, DatabaseURL           string
	Origins                          []string
	SessionHours                     int
	TrustProxy                       bool
	ResendKey, MailFrom, StudioEmail string
}

// LoadEnv never overrides variables supplied by the deployment environment.
func LoadEnv(path string) error {
	f, err := os.Open(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	defer f.Close()
	s := bufio.NewScanner(f)
	for s.Scan() {
		line := strings.TrimSpace(s.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			return fmt.Errorf("invalid env line")
		}
		k, v = strings.TrimSpace(k), strings.Trim(strings.TrimSpace(v), "\"'")
		if _, exists := os.LookupEnv(k); !exists {
			if err := os.Setenv(k, v); err != nil {
				return err
			}
		}
	}
	return s.Err()
}

func Load() (Config, error) {
	c := Config{Env: get("APP_ENV", "development"), Addr: get("HTTP_ADDR", "127.0.0.1:8080"), DatabaseURL: os.Getenv("DATABASE_URL"), Origins: strings.Split(get("ALLOWED_ORIGINS", "http://localhost:5173"), ","), ResendKey: os.Getenv("RESEND_API_KEY"), MailFrom: os.Getenv("MAIL_FROM"), StudioEmail: os.Getenv("STUDIO_EMAIL")}
	var err error
	c.SessionHours, err = strconv.Atoi(get("SESSION_HOURS", "12"))
	if err != nil || c.SessionHours < 1 || c.SessionHours > 168 {
		return c, fmt.Errorf("SESSION_HOURS must be 1..168")
	}
	c.TrustProxy, err = strconv.ParseBool(get("TRUST_PROXY", "false"))
	if err != nil {
		return c, err
	}
	if c.DatabaseURL == "" {
		return c, fmt.Errorf("DATABASE_URL is required")
	}
	for i, origin := range c.Origins {
		origin = strings.TrimSpace(origin)
		u, err := url.Parse(origin)
		if err != nil || u.Host == "" || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Path != "" || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" {
			return c, fmt.Errorf("invalid allowed origin")
		}
		if c.Env == "production" && u.Scheme != "https" {
			return c, fmt.Errorf("production origins must use HTTPS")
		}
		c.Origins[i] = origin
	}
	if c.Env == "production" {
		u, err := url.Parse(c.DatabaseURL)
		if err != nil || (u.Query().Get("sslmode") != "verify-full" && u.Query().Get("sslmode") != "verify-ca") {
			return c, fmt.Errorf("production DATABASE_URL must verify database TLS (sslmode=verify-full recommended)")
		}
	}
	if (c.ResendKey != "" || c.MailFrom != "" || c.StudioEmail != "") && (c.ResendKey == "" || c.MailFrom == "" || c.StudioEmail == "") {
		return c, fmt.Errorf("set all three email variables or none")
	}
	return c, nil
}

func get(k, fallback string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return fallback
}
