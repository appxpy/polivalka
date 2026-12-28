package httpapi

import (
	"context"
	"fmt"
	"io/fs"
	"net/http"
	"strings"
	"time"

	"github.com/appxpy/polivalka/internal/api"
	"github.com/appxpy/polivalka/internal/watering"
)

const origin = "https://polivalka.appxpy.com"

type Keys struct {
	Device, Panel, JWT, Origin    string
	MCPTokenSHA256, MonitorSHA256 string
}

type Routes struct {
	Panel, Web http.Handler
	Close      func()
}

func New(store watering.Store, sessions Sessions, keys Keys, dist fs.FS) (Routes, error) {
	files, err := loadAssets(dist)
	if err != nil {
		return Routes{}, err
	}
	d := &device{token: keys.Device, store: store}
	h := handler{keys: keys, pings: &d.pings, service: watering.Service{Store: store, Connected: d.online.Load}, sessions: sessions}
	mcpEndpoint, err := h.mcpEndpoint()
	if err != nil {
		return Routes{}, err
	}
	web, err := api.NewServer(h, h)
	if err != nil {
		return Routes{}, err
	}
	telemetry := d.telemetry(keys.MonitorSHA256)
	observed := d.stats.observe(web)
	h.private = true
	panel, err := api.NewServer(h, h)
	if err != nil {
		return Routes{}, err
	}
	return Routes{
		Close: func() { d.replace(nil) },
		Panel: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if health(w, r) {
				return
			}
			if r.URL.Path == "/polivalka/device" {
				d.ServeHTTP(w, r)
				return
			}
			switch r.URL.Path {
			case "/polivalka/state", "/polivalka/uptime", "/polivalka/readings", "/polivalka/commands":
				r.Header.Del("Cookie")
				r.Header.Set("Content-Type", "application/json")
				serveAPI(panel, w, r, "/api"+strings.TrimPrefix(r.URL.Path, "/polivalka"))
			default:
				http.NotFound(w, r)
			}
		}),
		Web: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if health(w, r) {
				return
			}
			if r.URL.Path == "/internal/telemetry" {
				telemetry.ServeHTTP(w, r)
				return
			}
			name, ok := strings.CutPrefix(r.URL.Path, "/polivalka/web")
			if !ok || !strings.HasPrefix(name, "/") || !equal(r.Header.Get("X-Polivalka-Origin"), keys.Origin) {
				http.NotFound(w, r)
				return
			}
			if name == "/mcp" {
				mcpEndpoint.ServeHTTP(w, r)
				return
			}
			if !strings.HasPrefix(name, "/api/") {
				files.serve(w, r, name)
				return
			}
			from := r.Header.Get("Origin")
			auth := r.Header.Get("Authorization")
			if from != "" && from != origin || r.Method == "POST" && from == "" && (auth == "" || name == "/api/login") {
				w.WriteHeader(403)
				return
			}
			if name == "/api/sync" {
				http.NotFound(w, r)
				return
			}
			if auth != "" {
				r.Header.Del("Cookie")
			}
			serveAPI(observed, w, r, name)
		}),
	}, nil
}

func health(w http.ResponseWriter, r *http.Request) bool {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	if r.URL.Path != "/healthz" {
		return false
	}
	w.Write([]byte("ok"))
	return true
}

func serveAPI(server http.Handler, w http.ResponseWriter, r *http.Request, name string) {
	w.Header().Set("X-Server-Time", fmt.Sprint(time.Now().UnixMilli()))
	if r.ContentLength > 65536 {
		w.WriteHeader(413)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 65536)
	ctx, cancel := context.WithTimeout(r.Context(), 4500*time.Millisecond)
	defer cancel()
	r.URL.Path = name
	r.URL.RawPath = ""
	server.ServeHTTP(w, r.WithContext(ctx))
}
