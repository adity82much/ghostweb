package api

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"ghostweb/internal/config"
)

func TestSampleValidation(t *testing.T) {
	tests := []struct {
		name  string
		input SampleInput
		want  bool
	}{
		{"valid", SampleInput{Name: "Ada Lovelace", Email: "ada@example.com", Services: []string{"Blogs"}}, true},
		{"unicode", SampleInput{Name: "李明", Email: "ada@example.com", Services: []string{"Technical docs"}}, true},
		{"short name", SampleInput{Name: "A", Email: "ada@example.com", Services: []string{"Blogs"}}, false},
		{"bad email", SampleInput{Name: "Ada", Email: "Ada <ada@example.com>", Services: []string{"Blogs"}}, false},
		{"unknown service", SampleInput{Name: "Ada", Email: "ada@example.com", Services: []string{"unknown"}}, false},
		{"no service", SampleInput{Name: "Ada", Email: "ada@example.com"}, false},
		{"duplicate", SampleInput{Name: "Ada", Email: "ada@example.com", Services: []string{"Blogs", "Blogs"}}, false},
		{"large sample", SampleInput{Name: "Ada", Email: "ada@example.com", Services: []string{"Blogs"}, WritingSample: strings.Repeat("x", 20001)}, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := tt.input.Validate()
			if (err == nil) != tt.want {
				t.Fatalf("valid=%v, err=%v", tt.want, err)
			}
		})
	}
}

func TestUUID(t *testing.T) {
	for _, v := range []string{"", "not-a-uuid", "zzzzzzzz-1234-1234-1234-123456789012"} {
		if validUUID(v) {
			t.Errorf("accepted %q", v)
		}
	}
	if !validUUID("aabbccdd-1234-1234-1234-123456789012") {
		t.Fatal("valid uuid rejected")
	}
}

func TestScorecard(t *testing.T) {
	n := 101.0
	if (Scorecard{SEO: &n, Methodology: "Manual review"}).valid() {
		t.Fatal("accepted out-of-range score")
	}
	if (Scorecard{}).valid() {
		t.Fatal("methodology required")
	}
	if !(Scorecard{Methodology: "Not assessed"}).valid() {
		t.Fatal("null scores should be allowed")
	}
}

func TestMiddleware(t *testing.T) {
	s := &Server{Config: config.Config{Origins: []string{"https://ghostweb-adv1.vercel.app"}}, Log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	h := s.Handler()
	for _, tt := range []struct {
		method, path, origin string
		code                 int
	}{
		{"GET", "/healthz", "", 200}, {"GET", "/healthz", "https://evil.example", 403}, {"OPTIONS", "/v1/sample-requests", "https://ghostweb-adv1.vercel.app", 204}, {"GET", "/v1/services", "", 200}, {"GET", "/v1/admin/requests", "", 401},
		{"GET", "/healthz", "http://example.com", 200}, {"GET", "/admin/", "", 200},
	} {
		r := httptest.NewRequest(tt.method, tt.path, nil)
		r.Header.Set("Origin", tt.origin)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tt.code {
			t.Fatalf("%s: %d %s", tt.path, w.Code, w.Body.String())
		}
		if w.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Fatal("missing security header")
		}
	}
}

func TestStrictJSON(t *testing.T) {
	for _, tt := range []struct {
		body, ct string
		code     int
	}{
		{`{"unknown":true}`, "application/json", 400}, {`{} {}`, "application/json", 400}, {`{`, "application/json", 400}, {`{}`, "text/plain", 415}, {strings.Repeat(" ", 513<<10), "application/json", 413},
	} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(tt.body))
		r.Header.Set("Content-Type", tt.ct)
		var v struct{}
		if decode(w, r, &v) || w.Code != tt.code {
			t.Fatalf("got %d expected %d", w.Code, tt.code)
		}
	}
}

func TestBearerSchemeRequired(t *testing.T) {
	s := &Server{Log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	r := httptest.NewRequest("GET", "/v1/admin/me", nil)
	r.Header.Set("Authorization", strings.Repeat("a", 64))
	w := httptest.NewRecorder()
	s.Handler().ServeHTTP(w, r)
	if w.Code != 401 {
		t.Fatalf("raw token without Bearer scheme accepted: %d", w.Code)
	}
}
