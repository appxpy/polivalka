package watering

import (
	"context"
	"encoding/json"
	"time"
)

const (
	CommandTTL   = 12 * time.Second
	OfflineAfter = time.Minute
	Retention    = 31 * 24 * time.Hour
)

type State struct {
	Snapshot, Result, Pending json.RawMessage
	LastSeen                  int64
	Online                    bool
}

type Uptime struct {
	Now   int64
	Since *int64
	Gaps  [][2]*int64
}

type Reading struct {
	At                    int64
	Soil                  []*int16
	Temperature, Humidity *float64
	StepSeconds           int
}

type History struct {
	Since    *int64
	Readings []Reading
}

// Store calls check while holding the same lock used to exchange device data.
type Store interface {
	Read(context.Context) (State, error)
	Readings(context.Context, int64, int64, int) (History, error)
	Uptime(context.Context) (Uptime, error)
	Enqueue(context.Context, Command, json.RawMessage, func(Snapshot, int64) string) (string, error)
	Exchange(context.Context, json.RawMessage) (json.RawMessage, error)
}

type Service struct {
	Store     Store
	Connected func() bool
}

func (s Service) online(seen int64) bool {
	return s.Connected() && time.Since(time.UnixMilli(seen)) < 10*time.Second
}

func (s Service) State(ctx context.Context) (State, error) {
	state, err := s.Store.Read(ctx)
	state.Online = s.online(state.LastSeen)
	return state, err
}

func (s Service) Submit(ctx context.Context, cmd Command, body json.RawMessage) (string, error) {
	return s.Store.Enqueue(ctx, cmd, body, func(snapshot Snapshot, seen int64) string {
		if !s.online(seen) {
			return "Контроллер вне сети"
		}
		return snapshot.Refusal(cmd)
	})
}
