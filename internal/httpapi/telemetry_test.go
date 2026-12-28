package httpapi

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/appxpy/polivalka/internal/postgres"
)

func TestTelemetry(t *testing.T) {
	db := database(t)
	token := strings.Repeat("t", 64)
	keys := Keys{Origin: "ingress", MonitorSHA256: fmt.Sprintf("%x", sha256.Sum256([]byte(token)))}
	store := postgres.Controller{DB: db}
	if _, err := store.Exchange(t.Context(), json.RawMessage(`{"snapshot":`+snapshot+`,"reading":{"at":10000,"soil":[2211,null,null,null,null],"stepSeconds":10}}`)); err != nil {
		t.Fatal(err)
	}
	routes, err := New(store, nil, keys, fstest.MapFS{"index.html": {Data: []byte("SPA")}})
	if err != nil {
		t.Fatal(err)
	}
	defer routes.Close()
	for _, tc := range []struct {
		handler           http.Handler
		method, path, key string
		status            int
	}{
		{routes.Web, "GET", "/internal/telemetry", "", 404},
		{routes.Web, "GET", "/internal/telemetry", "wrong", 404},
		{routes.Panel, "GET", "/internal/telemetry", token, 404},
		{routes.Web, "POST", "/internal/telemetry", token, 404},
		{routes.Web, "GET", "/internal/telemetry", token, 200},
	} {
		r := httptest.NewRequest(tc.method, tc.path, nil)
		r.Header.Set("Authorization", "Bearer "+tc.key)
		w := httptest.NewRecorder()
		tc.handler.ServeHTTP(w, r)
		if w.Code != tc.status {
			t.Fatalf("%s %d", tc.path, w.Code)
		}
		if w.Code == 200 {
			s := w.Body.String()
			if !json.Valid(w.Body.Bytes()) || !strings.Contains(s, "2211") || strings.Contains(s, "Фикус") || strings.Contains(s, "Тест") || strings.Contains(s, token) {
				t.Fatal("unexpected telemetry output")
			}
		}
	}
}
