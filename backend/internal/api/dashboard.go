package api

import (
	"embed"
	"io/fs"
	"net/http"
)

//go:embed assets/*
var dashboardFiles embed.FS

func dashboard() http.Handler {
	files, err := fs.Sub(dashboardFiles, "assets")
	if err != nil {
		panic(err)
	}
	h := http.StripPrefix("/admin/", http.FileServer(http.FS(files)))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
		h.ServeHTTP(w, r)
	})
}
