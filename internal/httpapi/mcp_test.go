package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/appxpy/polivalka/internal/postgres"
	"github.com/coder/websocket"
	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func TestMCPAuth(t *testing.T) {
	const path = "/polivalka/web/mcp"
	token := strings.Repeat("test", 10)
	conf := Keys{Origin: "ingress", MCPTokenSHA256: fmt.Sprintf("%x", sha256.Sum256([]byte(token)))}
	site := fstest.MapFS{"index.html": {Data: []byte("SPA")}}
	for _, digest := range []string{"invalid", conf.MCPTokenSHA256} {
		if _, err := New(nil, nil, Keys{Device: token, MCPTokenSHA256: digest}, site); err == nil {
			t.Fatal("accepted invalid MCP configuration")
		}
	}
	for _, test := range []struct {
		key, credential, from, ingress string
		want                           int
	}{
		{"", token, "", "ingress", 404},
		{conf.MCPTokenSHA256, token, "", "", 404},
		{conf.MCPTokenSHA256, "", "", "ingress", 401},
		{conf.MCPTokenSHA256, strings.Repeat("f", 40), "", "ingress", 401},
		{conf.MCPTokenSHA256, token, "https://other.example", "ingress", 403},
		{conf.MCPTokenSHA256, token, origin, "ingress", 405},
	} {
		keys := conf
		keys.MCPTokenSHA256 = test.key
		routes, err := New(nil, nil, keys, site)
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest("GET", path, nil)
		r.Header.Set("Accept", "text/event-stream")
		r.Header.Set("Cookie", cookieName+"="+token)
		if test.from != "" {
			r.Header.Set("Origin", test.from)
		}
		if test.credential != "" {
			r.Header.Set("Authorization", "Bearer "+test.credential)
		}
		r.Header.Set("X-Polivalka-Origin", test.ingress)
		w := httptest.NewRecorder()
		routes.Web.ServeHTTP(w, r)
		routes.Close()
		if w.Code != test.want {
			t.Fatalf("expected %d got %d", test.want, w.Code)
		}
	}
}

func TestMCPHTTP(t *testing.T) {
	db := database(t)
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	token := uuid.NewString()
	keys := Keys{Device: "esp", Origin: "ingress", MCPTokenSHA256: fmt.Sprintf("%x", sha256.Sum256([]byte(token)))}
	routes, err := New(postgres.Controller{DB: db}, nil, keys, fstest.MapFS{"index.html": {Data: []byte("SPA")}})
	if err != nil {
		t.Fatal(err)
	}
	defer routes.Close()
	app := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Header.Set("Authorization", "Bearer "+token)
		r.Header.Set("X-Polivalka-Origin", keys.Origin)
		r.URL.Path = "/polivalka/web" + r.URL.Path
		routes.Web.ServeHTTP(w, r)
	}))
	defer app.Close()
	client := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1.0.0"}, nil)
	session, err := client.Connect(ctx, &mcp.StreamableClientTransport{Endpoint: app.URL + "/mcp", DisableStandaloneSSE: true}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	catalog, err := session.ListTools(ctx, nil)
	if err != nil || len(catalog.Tools) != 8 {
		t.Fatal(err, catalog)
	}
	for _, tool := range catalog.Tools {
		if tool.Annotations == nil || tool.Annotations.ReadOnlyHint != strings.HasPrefix(tool.Name, "get_") {
			t.Fatal(tool.Name)
		}
	}
	call := func(name string, in mcpOutput, fail bool) string {
		t.Helper()
		res, err := session.CallTool(ctx, &mcp.CallToolParams{Name: name, Arguments: in})
		if err != nil {
			t.Fatal(name, err)
		}
		if len(res.Content) == 0 || res.IsError != fail {
			t.Fatalf("%s unexpected result %+v", name, res)
		}
		msg := res.Content[0].(*mcp.TextContent).Text
		if !fail && (res.StructuredContent == nil || !json.Valid([]byte(msg))) {
			t.Fatalf("missing structured output: %s", msg)
		}
		return msg
	}
	if out := call("get_sensors", mcpOutput{}, false); !strings.Contains(out, `"at":null`) {
		t.Fatal(out)
	}
	panel := httptest.NewServer(routes.Panel)
	defer panel.Close()
	ws, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(panel.URL, "http")+"/polivalka/device", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.CloseNow()
	exchange := func(body string) string {
		t.Helper()
		if err := ws.Write(ctx, websocket.MessageText, []byte(body)); err != nil {
			t.Fatal(err)
		}
		_, reply, err := ws.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return string(reply)
	}
	exchange(keys.Device)
	snap := strings.Replace(snapshot, `"channels":[`, `"channels":[{"id":1,"name":"Бонсай","available":false,"openUs":1500,"closedUs":1920},`, 1)
	ts := time.Now().UnixMilli() / 10000 * 10000
	exchange(fmt.Sprintf(`{"snapshot":%s,"reading":{"at":%d,"soil":[2000,1820,null,null,null],"temperature":21,"humidity":44,"stepSeconds":10}}`, snap, ts))
	for _, tc := range []struct {
		name string
		in   mcpOutput
		want string
	}{
		{"get_status", mcpOutput{}, `"online":true`},
		{"get_sensors", mcpOutput{}, `"soilADC":1820`},
		{"get_sensor_history", mcpOutput{"minutes": 10}, `[2000,1820,null,null,null]`},
		{"get_sensor_history", mcpOutput{"minutes": 44640}, `"bucketSeconds":21600`},
		{"get_events", mcpOutput{"channel": "A"}, "Тест"},
		{"get_uptime", mcpOutput{"days": 1}, `"outages":0`},
	} {
		if out := call(tc.name, tc.in, false); !strings.Contains(out, tc.want) {
			t.Fatal(tc.name, out)
		}
	}
	call("get_sensor_history", mcpOutput{"minutes": 44641}, true)
	call("water_plant", mcpOutput{"commandId": "invalid", "channel": "A", "ml": 10}, true)
	call("water_plant", mcpOutput{"commandId": uuid.NewString(), "channel": "A", "ml": 0}, true)
	call("water_plant", mcpOutput{"commandId": uuid.NewString(), "channel": "B", "ml": 10}, true)
	call("water_plant", mcpOutput{"commandId": uuid.NewString(), "channel": "A", "ml": 501}, true)
	if !strings.Contains(exchange(`{"snapshot":`+snap+`}`), `"command":null`) {
		t.Fatal("invalid command enqueued")
	}
	for _, tc := range []struct{ name, kind string }{{"water_plant", "water"}, {"stop_and_pause", "stop"}, {"resume", "resume"}} {
		id := uuid.NewString()
		args := mcpOutput{"commandId": id}
		if tc.kind == "water" {
			args["channel"] = "A"
			args["ml"] = 55
		}
		if out := call(tc.name, args, false); !strings.Contains(out, id) {
			t.Fatal(tc.name, out)
		}
		reply := exchange(`{"snapshot":` + snap + `}`)
		if !strings.Contains(reply, id) || !strings.Contains(reply, `"type":"`+tc.kind+`"`) {
			t.Fatal(reply)
		}
		next := exchange(fmt.Sprintf(`{"snapshot":%s,"result":{"id":"%s","ok":true,"message":"OK"}}`, snap, id))
		if !strings.Contains(next, `"command":null`) {
			t.Fatal(next)
		}
		call(tc.name, args, true)
	}
}
