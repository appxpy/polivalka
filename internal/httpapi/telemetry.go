package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"runtime"
	"runtime/metrics"
	"strings"
	"sync/atomic"
	"time"
)

type observationStore interface {
	Telemetry(context.Context) (json.RawMessage, error)
}

type counters struct {
	requests, rejected, failures, elapsedUS           atomic.Int64
	connections, frames, invalid, dbErrors, ackErrors atomic.Int64
}

type observedWriter struct {
	http.ResponseWriter
	status int
}

func (w *observedWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *observedWriter) WriteHeader(code int) {
	if w.status == 0 && code >= 200 {
		w.status = code
	}
	w.ResponseWriter.WriteHeader(code)
}

func (c *counters) observe(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		out := &observedWriter{ResponseWriter: w}
		next.ServeHTTP(out, r)
		c.requests.Add(1)
		c.elapsedUS.Add(time.Since(start).Microseconds())
		if out.status >= 500 {
			c.failures.Add(1)
		} else if out.status >= 400 {
			c.rejected.Add(1)
		}
	})
}

// Only on the host-local :8081 listener, outside the proxy's /polivalka/web
// prefix. A dedicated read-only secret is required even on the Docker network.
func (d *device) telemetry(hash string) http.Handler {
	started := time.Now()
	store, ok := d.store.(observationStore)
	if !ok || len(hash) != 64 {
		return http.NotFoundHandler()
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token, bearer := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		sum := sha256.Sum256([]byte(token))
		if r.Method != "GET" || !bearer || len(token) < 32 || !equal(hex.EncodeToString(sum[:]), hash) {
			http.NotFound(w, r)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 1800*time.Millisecond)
		defer cancel()
		t := time.Now()
		db, err := store.Telemetry(ctx)
		ms := float64(time.Since(t).Microseconds()) / 1000
		if err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		mem := []metrics.Sample{{Name: "/memory/classes/heap/objects:bytes"}, {Name: "/gc/cycles/total:gc-cycles"}}
		metrics.Read(mem)
		c := &d.stats
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"db": db, "dbMs": ms, "socket": d.online.Load(), "pings": d.pings.recent(time.Now().UnixMilli()),
			"uptime": time.Since(started).Seconds(), "heap": mem[0].Value.Uint64(), "gc": mem[1].Value.Uint64(),
			"goroutines": runtime.NumGoroutine(), "requests": c.requests.Load(), "http4xx": c.rejected.Load(),
			"http5xx": c.failures.Load(), "httpSeconds": float64(c.elapsedUS.Load()) / 1e6,
			"connections": c.connections.Load(), "frames": c.frames.Load(), "invalid": c.invalid.Load(),
			"dbErrors": c.dbErrors.Load(), "ackErrors": c.ackErrors.Load(),
		})
	})
}
