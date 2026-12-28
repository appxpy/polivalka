package httpapi

import (
	"context"
	"time"

	"github.com/appxpy/polivalka/internal/api"
)

// Leave connections available for WSS, commands and state even during exports.
var historySlots = make(chan struct{}, 2)

func (h handler) GetReadings(ctx context.Context, p api.GetReadingsParams) (api.GetReadingsRes, error) {
	now := time.Now().UnixMilli()
	end := min(now, p.End.Or(now)) / 60000 * 60000
	step := int(p.Step.Or(api.GetReadingsStep60))
	if p.Minutes > 1440 {
		step = max(step, 60)
	}
	out, err := h.readings(ctx, end-int64(p.Minutes-1)*60000, min(end+60000, now+1), step)
	if err != nil {
		return nil, err
	}
	out.Now = now
	return out, nil
}

func (h handler) readings(ctx context.Context, from, until int64, step int) (*api.GetReadingsOK, error) {
	select {
	case historySlots <- struct{}{}:
		defer func() { <-historySlots }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	history, err := h.service.Store.Readings(ctx, from, until, step)
	if err != nil {
		return nil, err
	}
	out := &api.GetReadingsOK{Since: nullable(history.Since), Readings: make([]api.Reading, len(history.Readings))}
	for i, r := range history.Readings {
		v := &out.Readings[i]
		v.At = r.At
		v.StepSeconds.SetTo(r.StepSeconds)
		v.Soil = make([]api.NilInt, len(r.Soil))
		for j, x := range r.Soil {
			if x == nil {
				v.Soil[j].Null = true
			} else {
				v.Soil[j].Value = int(*x)
			}
		}
		v.Temperature.Null = r.Temperature == nil
		v.Humidity.Null = r.Humidity == nil
		if r.Temperature != nil {
			v.Temperature.Value = *r.Temperature
		}
		if r.Humidity != nil {
			v.Humidity.Value = *r.Humidity
		}
	}
	return out, nil
}
