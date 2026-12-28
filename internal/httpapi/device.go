package httpapi

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/appxpy/polivalka/internal/api"
	"github.com/appxpy/polivalka/internal/watering"
	"github.com/coder/websocket"
)

const heartbeatTimeout = 6 * time.Second

type device struct {
	token    string
	store    watering.Store
	mu       sync.Mutex
	active   *websocket.Conn
	online   atomic.Bool
	pings    pingWindow
	previous int64
	stats    counters
}

func (d *device) replace(next *websocket.Conn) {
	d.mu.Lock()
	old := d.active
	d.online.Store(false)
	d.active = next
	d.previous = 0
	d.mu.Unlock()
	if old != nil {
		old.CloseNow()
	}
}

func (d *device) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ws, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer ws.CloseNow()
	ws.SetReadLimit(16384)
	ctx, cancel := context.WithTimeout(r.Context(), heartbeatTimeout)
	defer cancel()
	kind, key, err := ws.Read(ctx)
	if err != nil || kind != websocket.MessageText || !equal(string(key), d.token) {
		return
	}
	d.stats.connections.Add(1)
	d.replace(ws)
	defer func() {
		d.mu.Lock()
		defer d.mu.Unlock()
		if d.active == ws {
			d.online.Store(false)
			d.active = nil
		}
	}()
	if err := ws.Write(ctx, websocket.MessageText, []byte("ready")); err != nil {
		return
	}
	cancel()
	for d.exchange(r.Context(), ws) {
	}
}

func (d *device) exchange(parent context.Context, ws *websocket.Conn) bool {
	ctx, cancel := context.WithTimeout(parent, heartbeatTimeout)
	defer cancel()
	kind, body, err := ws.Read(ctx)
	if err != nil || kind != websocket.MessageText {
		return false
	}
	received := time.Now().UnixMilli()
	var packet api.SyncDeviceReq
	if !utf8.Valid(body) || json.Unmarshal(body, &packet) != nil || packet.Validate() != nil || !validSnapshot(packet.Snapshot) {
		d.stats.invalid.Add(1)
		slog.Warn("device packet rejected")
		return false
	}
	// A bad device clock must not block a stop command or poison the timeline.
	var recordedAt int64
	if reading, ok := packet.Reading.Get(); ok {
		now := time.Now().UnixMilli()
		step := reading.StepSeconds.Or(60)
		if (step != 10 && step != 60) || reading.At%(int64(step)*1000) != 0 || reading.At > now+60000 || reading.At < now-24*60*60000 {
			packet.Reading.Reset()
		} else {
			recordedAt = reading.At
		}
	}
	// Only persist the validated representation, including the final value
	// of each field. Never forward the original untrusted JSON to PostgreSQL.
	data, err := packet.MarshalJSON()
	if err != nil {
		return false
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.active != ws {
		return false
	}
	cmd, err := d.store.Exchange(ctx, data)
	if err != nil {
		d.stats.dbErrors.Add(1)
		slog.Error("device exchange failed")
		return false
	}
	d.stats.frames.Add(1)
	if ack, ok := packet.Result.Get(); ok && !ack.Ok {
		d.stats.ackErrors.Add(1)
	}
	// The ESP sends the previous round-trip time. The first packet on
	// a new connection may still carry the last value from before an outage.
	if ms, ok := packet.Snapshot.Device.PingMs.Get(); ok && d.previous != 0 {
		d.pings.record(d.previous, ms)
	}
	d.previous = received
	d.online.Store(true)
	reply, err := json.Marshal(struct {
		Command       json.RawMessage `json:"command"`
		Sensors       bool            `json:"sensors"`
		Firmware      bool            `json:"firmware"`
		SampleSeconds int             `json:"sampleSeconds"`
		RecordedAt    int64           `json:"recordedAt,omitempty"`
	}{cmd, true, true, 10, recordedAt})
	return err == nil && ws.Write(ctx, websocket.MessageText, reply) == nil
}

func validSnapshot(s api.Snapshot) bool {
	if s.Device.OtaTarget.IsSet() && (!s.Device.FirmwareVersion.IsSet() ||
		s.Device.Phase != "idle" || s.Device.Pump || s.Device.Queued != 0) {
		return false
	}
	var channels [5]bool
	for _, ch := range s.Channels {
		if channels[ch.ID] || !watering.ValidName(ch.Name) {
			return false
		}
		channels[ch.ID] = true
	}
	var rules [17]bool
	for _, r := range s.Rules {
		if rules[r.ID] {
			return false
		}
		rules[r.ID] = true
	}
	return true
}
