// Package httpapi adapts the generated panel API and device socket to watering.
package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/appxpy/polivalka/internal/api"
	"github.com/appxpy/polivalka/internal/watering"
	"github.com/ogen-go/ogen/ogenerrors"
)

type handler struct {
	service  watering.Service
	pings    *pingWindow
	sessions Sessions
	keys     Keys
	private  bool
}

func (h handler) GetState(ctx context.Context) (api.GetStateRes, error) {
	return h.state(ctx)
}

func (h handler) state(ctx context.Context) (*api.State, error) {
	s, err := h.service.State(ctx)
	if err != nil {
		return nil, err
	}
	var out api.State
	if s.Snapshot == nil {
		out.Device.Phase = "idle"
		out.Device.UtcOffset = 180
		out.Device.ActiveChannel.Null = true
		out.Device.Mode.Null = true
		out.Device.MsPerMl.Null = true
		out.Device.RemainingMs.Null = true
		out.Device.MeasuredMs.Null = true
		out.LastSeen.Null = true
		out.Pending.Null = true
		out.Result.Null = true
		return &out, nil
	}
	var snap api.Snapshot
	if err := json.Unmarshal(s.Snapshot, &snap); err != nil {
		return nil, err
	}
	out.Device, out.Channels, out.Rules, out.History = snap.Device, snap.Channels, snap.Rules, snap.History
	out.Online = s.Online
	out.PingHistory = h.pings.recent(time.Now().UnixMilli())
	out.LastSeen = api.NewNilInt64(s.LastSeen)
	out.Pending.Null = s.Pending == nil
	out.Result.Null = s.Result == nil
	if s.Pending != nil {
		if err := json.Unmarshal(s.Pending, &out.Pending); err != nil {
			return nil, err
		}
	}
	if s.Result != nil {
		if err := json.Unmarshal(s.Result, &out.Result); err != nil {
			return nil, err
		}
	}
	return &out, nil
}

func nullable(v *int64) api.NilInt64 {
	if v == nil {
		return api.NilInt64{Null: true}
	}
	return api.NewNilInt64(*v)
}

func (h handler) GetUptime(ctx context.Context) (api.GetUptimeRes, error) {
	u, err := h.service.Store.Uptime(ctx)
	if err != nil {
		return nil, err
	}
	out := &api.GetUptimeOK{Now: u.Now, Since: nullable(u.Since)}
	for _, g := range u.Gaps {
		out.Gaps = append(out.Gaps, []api.NilInt64{nullable(g[0]), nullable(g[1])})
	}
	return out, nil
}

func (h handler) SubmitCommand(ctx context.Context, req api.Command) (api.SubmitCommandRes, error) {
	body, err := req.MarshalJSON()
	if err != nil {
		return nil, err
	}
	var cmd watering.Command
	if err := json.Unmarshal(body, &cmd); err != nil {
		return nil, err
	}
	if !cmd.ValidPayload() {
		return &api.SubmitCommandBadRequest{StatusCode: 400, Response: api.Error{Error: "Проверь параметры команды"}}, nil
	}
	reason, err := h.service.Submit(ctx, cmd, body)
	if err != nil {
		return nil, err
	}
	if reason != "" {
		return &api.SubmitCommandConflict{StatusCode: 409, Response: api.Error{Error: reason}}, nil
	}
	return &api.SubmitCommandAccepted{ID: api.ID(cmd.ID)}, nil
}

// The sync schema describes the WebSocket frames. HTTP sync is never mounted.
func (handler) HandleDeviceKey(context.Context, api.OperationName, api.DeviceKey) (context.Context, error) {
	return nil, unauthorized
}
func (handler) SyncDevice(context.Context, *api.SyncDeviceReq) (api.SyncDeviceRes, error) {
	return nil, unauthorized
}

func (handler) NewError(_ context.Context, err error) *api.ErrorStatusCode {
	if errors.Is(err, unauthorized) || errors.Is(err, ogenerrors.ErrSecurityRequirementIsNotSatisfied) {
		return &api.ErrorStatusCode{StatusCode: 401, Response: api.Error{Error: "Проверь ключ доступа"}}
	}
	slog.Error("panel operation failed", "kind", fmt.Sprintf("%T", err))
	return &api.ErrorStatusCode{StatusCode: 503, Response: api.Error{Error: "Сервер контроллера недоступен"}}
}
