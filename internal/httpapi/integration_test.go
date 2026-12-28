package httpapi

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/appxpy/polivalka/internal/postgres"
	"github.com/coder/websocket"
	"github.com/jackc/pgx/v5/pgxpool"
)

func database(t *testing.T) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set TEST_DATABASE_URL to a disposable PostgreSQL database")
	}
	ctx := t.Context()
	db, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	if !strings.HasSuffix(db.Config().ConnConfig.Database, "_test") {
		t.Fatal("use a disposable database ending in _test")
	}
	sql := func(q string) {
		if _, err := db.Exec(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	sql(`DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='polivalka_web') THEN CREATE ROLE polivalka_web; END IF; END $$`)
	for _, file := range []string{"schema.sql", "web.sql"} {
		ddl, err := os.ReadFile("../../server/" + file)
		if err != nil {
			t.Fatal(err)
		}
		sql(string(ddl))
	}
	sql("TRUNCATE sensor_readings,controller,commands,events,outages,panel.sessions,panel.owner; INSERT INTO controller(id) VALUES(1)")
	return db
}

const snapshot = `{"device":{"phase":"idle","activeChannel":null,"mode":null,"pump":false,"paused":false,"empty":false,"manualEmpty":false,"sensor":false,"clock":true,"utcOffset":180,"queued":0,"msPerMl":60,"remainingMs":null,"measuredMs":null,"servos":[{"lastUs":null,"pwm":null}]},"rules":[],"channels":[{"id":0,"available":true,"name":"Фикус","openUs":1500,"closedUs":1920}],"history":[{"at":123,"channel":0,"text":"Тест"}]}`

func TestPanelAndDevice(t *testing.T) {
	db := database(t)
	ctx, cancel := context.WithTimeout(t.Context(), 25*time.Second)
	defer cancel()
	keys := Keys{Device: "dev", Panel: "panel", Origin: "origin", JWT: strings.Repeat("j", 32)}
	token := strings.Repeat("a", 32)
	hash := sha256.Sum256([]byte(token))
	if _, err := db.Exec(ctx, "INSERT INTO panel.owner(key_hash) VALUES($1)", hash[:]); err != nil {
		t.Fatal(err)
	}
	routes, err := New(postgres.Controller{DB: db}, postgres.Sessions{DB: db}, keys, fstest.MapFS{"index.html": {Data: []byte("SPA")}})
	if err != nil {
		t.Fatal(err)
	}
	defer routes.Close()
	panel := httptest.NewServer(routes.Panel)
	defer panel.Close()
	web := httptest.NewServer(routes.Web)
	defer web.Close()

	call := func(path, auth, from, body string, status int) (string, http.Header) {
		t.Helper()
		base := panel.URL + "/polivalka/"
		if strings.HasPrefix(path, "web/") {
			base = web.URL + "/polivalka/"
		}
		method := "GET"
		if body != "" || path == "web/api/login" || path == "web/api/logout" {
			method = "POST"
		}
		r, err := http.NewRequestWithContext(ctx, method, base+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		r.Header.Set("Content-Type", "application/json")
		if from != "missing" {
			r.Header.Set("X-Polivalka-Origin", keys.Origin)
		}
		if from != "" {
			r.Header.Set("Origin", from)
		}
		if strings.HasPrefix(auth, cookieName+"=") {
			r.Header.Set("Cookie", auth)
		} else if auth != "" {
			r.Header.Set("Authorization", "Bearer "+auth)
		}
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		data, err := io.ReadAll(res.Body)
		if err != nil || res.StatusCode != status {
			t.Fatalf("%s got %d, expected %d, %s (%v)", path, res.StatusCode, status, data, err)
		}
		return string(data), res.Header
	}
	call("web/", "", "missing", "", 404)
	call("web/system", "", "", "", 200)
	call("web/api/state", "", "", "", 401)
	call("web/api/readings?minutes=60", "", "", "", 401)
	call("web/api/state", keys.Panel, "", "", 401)
	call("state", token, "", "", 401)
	call("web/api/login", token+"x", origin, "", 401)
	_, header := call("web/api/login", token, origin, "", 204)
	set := header.Get("Set-Cookie")
	for _, flag := range []string{"HttpOnly", "Secure", "SameSite=Strict", "Max-Age=7776000"} {
		if !strings.Contains(set, flag) {
			t.Fatal("missing cookie flag", flag)
		}
	}
	cookie, _, _ := strings.Cut(set, ";")
	call("web/api/state", cookie+"x", "", "", 401)
	call("web/api/commands", cookie, "https://other.example", "{}", 403)
	state, _ := call("web/api/state", cookie, "", "", 200)
	if !strings.Contains(state, `"lastSeen":null`) || !strings.Contains(state, `"rules":[]`) {
		t.Fatal(state)
	}
	uptime, _ := call("web/api/uptime", cookie, "", "", 200)
	if !strings.Contains(uptime, `"since":null`) || !strings.Contains(uptime, `"gaps":[]`) {
		t.Fatal(uptime)
	}
	empty, _ := call("web/api/readings?minutes=60", cookie, "", "", 200)
	if !strings.Contains(empty, `"readings":[]`) || !strings.Contains(empty, `"since":null`) {
		t.Fatal(empty)
	}
	call("web/api/readings?minutes=44641", cookie, "", "", 400)
	call("web/api/logout", cookie, origin, "", 204)
	call("web/api/state", cookie, "", "", 401)
	call("commands", keys.Panel, "", `{"id":"bad","channel":0,"type":"timed","value":301}`, 400)
	call("commands", keys.Panel, "", `{"id":"bad","channel":0,"type":"stop","value":1}`, 400)

	const timed = `{"id":"water","channel":0,"type":"timed","value":2}`
	call("commands", keys.Panel, "", timed, 409)
	dial := func() *websocket.Conn {
		c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(panel.URL, "http")+"/polivalka/device", nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.CloseNow() })
		return c
	}
	ws := dial()
	exchange := func(body string) string {
		t.Helper()
		if err := ws.Write(ctx, websocket.MessageText, []byte(body)); err != nil {
			t.Fatal(err)
		}
		_, msg, err := ws.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return string(msg)
	}
	if exchange(keys.Device) != "ready" {
		t.Fatal("handshake")
	}
	sync := func(snap, result, want string) {
		t.Helper()
		body := fmt.Sprintf(`{"snapshot":%s%s}`, snap, result)
		var reply struct{ Command *struct{ ID string } }
		raw := exchange(body)
		if err := json.Unmarshal([]byte(raw), &reply); err != nil {
			t.Fatal(err)
		}
		if want == "" && reply.Command != nil || want != "" && (reply.Command == nil || reply.Command.ID != want) {
			t.Fatalf("expected %q received %s", want, raw)
		}
	}
	withPing := func(ms int) string {
		return strings.Replace(snapshot, `"device":{`, fmt.Sprintf(`"device":{"pingMs":%d,`, ms), 1)
	}
	sync(withPing(999), "", "")
	sync(withPing(21), "", "")
	pingState, _ := call("web/api/state", token, "", "", 200)
	var probe struct {
		PingHistory []struct {
			At int64
			Ms int
		}
	}
	if err := json.Unmarshal([]byte(pingState), &probe); err != nil || len(probe.PingHistory) != 1 || probe.PingHistory[0].Ms != 21 || probe.PingHistory[0].At <= 0 {
		t.Fatal("expected only the confirmed exchange on this connection", pingState, err)
	}
	installing := strings.Replace(snapshot, `"device":{`, `"device":{"firmwareVersion":"1.0.0","otaTarget":"1.0.1",`, 1)
	sync(installing, "", "")
	otaState, _ := call("web/api/state", token, "", "", 200)
	if !strings.Contains(otaState, `"firmwareVersion":"1.0.0"`) || !strings.Contains(otaState, `"otaTarget":"1.0.1"`) {
		t.Fatal(otaState)
	}
	call("web/api/commands", token, origin, timed, 409)
	sync(snapshot, "", "")
	minute := time.Now().UnixMilli()/60000*60000 - 60000
	sendSample := func(at int64, adc int, weather string) {
		raw := fmt.Sprintf(`{"snapshot":%s,"reading":{"at":%d,"soil":[%d,null,null,null,null],%s}}`, snapshot, at, adc, weather)
		var ack struct {
			Sensors       bool
			SampleSeconds int
			RecordedAt    int64
		}
		msg := exchange(raw)
		if err := json.Unmarshal([]byte(msg), &ack); err != nil || !ack.Sensors || ack.SampleSeconds != 10 || ack.RecordedAt != at {
			t.Fatal(msg, err)
		}
	}
	const air = `"temperature":25.37,"humidity":32.04`
	sendSample(minute, 2256, air)
	sendSample(minute, 2555, air)
	sendSample(minute-120000, 2412, `"temperature":null,"humidity":null`)
	samples, _ := call("web/api/readings?minutes=60", token, "", "", 200)
	if !strings.Contains(samples, `"soil":[2256,null,null,null,null]`) || strings.Contains(samples, "[2555") ||
		!strings.Contains(samples, `"temperature":null`) || !strings.Contains(samples, `"humidity":32.04`) ||
		strings.Index(samples, "[2412") >= strings.Index(samples, "[2256") || !strings.Contains(samples, "[2412") ||
		strings.Count(samples, `"at":`) != 2 {
		t.Fatal(samples)
	}
	page, _ := call(fmt.Sprintf("readings?minutes=1&end=%d", minute-120000), keys.Panel, "", "", 200)
	if !strings.Contains(page, "[2412") || strings.Contains(page, "[2256") {
		t.Fatal(page)
	}
	for _, offset := range []int64{10000, 50000, 50000} {
		sendSample(minute+offset, 2400, `"stepSeconds":10,"temperature":null,"humidity":null`)
	}
	raw, _ := call(fmt.Sprintf("readings?minutes=1&step=10&end=%d", minute), keys.Panel, "", "", 200)
	if strings.Count(raw, `"at":`) != 3 || strings.Count(raw, `"stepSeconds":10`) != 2 {
		t.Fatal(raw)
	}
	merged, _ := call(fmt.Sprintf("readings?minutes=1&step=60&end=%d", minute), keys.Panel, "", "", 200)
	if strings.Count(merged, `"at":`) != 1 || !strings.Contains(merged, `[2352,null`) || !strings.Contains(merged, `"temperature":25.37`) {
		t.Fatal(merged)
	}
	call("web/api/commands", token, origin, timed, 202)
	call("commands", keys.Panel, "", timed, 409)
	sync(snapshot, "", "water")
	ws = dial()
	if exchange(keys.Device) != "ready" {
		t.Fatal("reconnect")
	}
	sync(snapshot, "", "")
	sync(snapshot, `,"result":{"id":"water","ok":true,"message":"ok"}`, "")
	state, _ = call("state", keys.Panel, "", "", 200)
	if !strings.Contains(state, `"online":true`) || !strings.Contains(state, `"id":"water"`) || strings.Count(state, "Тест") != 1 {
		t.Fatal(state)
	}
	call("commands", keys.Panel, "", timed, 409)
	call("commands", keys.Panel, "", strings.Replace(timed, "water", "again", 1), 202)
	call("commands", keys.Panel, "", `{"id":"halt","channel":0,"type":"stop"}`, 202)
	measuring := strings.NewReplacer(`"idle"`, `"pumping"`, `"mode":null`, `"mode":"measure"`, `"activeChannel":null`, `"activeChannel":0`, `"pump":false`, `"pump":true`).Replace(snapshot)
	sync(measuring, "", "halt")
	call("commands", keys.Panel, "", `{"id":"measure","channel":0,"type":"measureStop"}`, 409)
	sync(snapshot, "", "")
	if _, err := db.Exec(ctx, `UPDATE commands SET expires=0;UPDATE controller SET seen=seen-70000`); err != nil {
		t.Fatal(err)
	}
	call("commands", keys.Panel, "", strings.Replace(timed, "water", "stale", 1), 409)
	uptime, _ = call("uptime", keys.Panel, "", "", 200)
	if !strings.Contains(uptime, ",null]") {
		t.Fatal(uptime)
	}
	sync(snapshot, "", "")
	uptime, _ = call("uptime", keys.Panel, "", "", 200)
	if !strings.Contains(uptime, `"gaps":[[`) || strings.Contains(uptime, ",null]") {
		t.Fatal(uptime)
	}
	call("commands", keys.Panel, "", strings.Replace(timed, "water", "expired", 1), 202)
	if _, err := db.Exec(ctx, "UPDATE commands SET expires=0"); err != nil {
		t.Fatal(err)
	}
	sync(snapshot, "", "")
	if _, _, err := ws.Read(ctx); err == nil || ctx.Err() != nil {
		t.Fatalf("idle socket not closed by server, %v", err)
	}
	call("commands", keys.Panel, "", strings.Replace(timed, "water", "offline", 1), 409)
}

func TestSensorRetention(t *testing.T) {
	db := database(t)
	ctx := t.Context()
	store := postgres.Controller{DB: db}
	base := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	timestamp := base.UnixMilli()
	_, err := db.Exec(ctx, `INSERT INTO sensor_readings(at,soil,temperature,humidity,step_s) VALUES
 ($1::bigint,ARRAY[0,NULL,80,90,60],20,40,10),
 ($1::bigint+10000,ARRAY[60,NULL,80,90,60],NULL,NULL,10),
 ($1::bigint+60000,ARRAY[300,NULL,80,90,60],24,50,10),
 ($1::bigint+240000,ARRAY[777,NULL,80,90,60],21,55,60)`, timestamp)
	if err != nil {
		t.Fatal(err)
	}
	check := func(age time.Duration, n, step, value int) {
		t.Helper()
		for i := 0; i < 3; i++ {
			more, err := store.MaintainReadings(ctx, base.Add(age))
			if err != nil {
				t.Fatal(err)
			}
			if i > 0 && !more {
				break
			}
		}
		h, err := store.Readings(ctx, timestamp, timestamp+600000, 10)
		if err != nil || len(h.Readings) != n {
			t.Fatalf("age %v: %v rows %v", age, len(h.Readings), err)
		}
		if n == 0 {
			return
		}
		r := h.Readings[0]
		if r.StepSeconds != step || r.At != timestamp || int(*r.Soil[0]) != value || r.Soil[1] != nil {
			t.Fatalf("age %v row %+v ADC %d", age, r, *r.Soil[0])
		}
		if step == 120 && (*r.Temperature != 22 || *r.Humidity != 45) {
			t.Fatal("missing samples must not bias averages")
		}
	}
	const day = 24 * time.Hour
	check(7*day, 4, 10, 0)
	check(7*day+time.Minute, 3, 60, 30)
	check(30*day, 3, 60, 30)
	check(30*day+2*time.Minute, 2, 120, 120)
	check(365*day, 2, 120, 120)
	check(365*day+6*time.Minute, 0, 0, 0)
}
