package httpapi

import (
	"context"
	"github.com/appxpy/polivalka/internal/api"
	"time"
)

func (h handler) GetReadings(ctx context.Context, p api.GetReadingsParams) (api.GetReadingsRes, error) {
	now := time.Now().UnixMilli()
	end := min(now, p.End.Or(now)) / 60000 * 60000
	history, err := h.service.Store.Readings(ctx, end-int64(p.Minutes-1)*60000, end)
	if err != nil {
		return nil, err
	}
	out := &api.GetReadingsOK{Now: now, Since: nullable(history.Since), Readings: make([]api.Reading, len(history.Readings))}
	for i, r := range history.Readings {
		v := &out.Readings[i]
		v.At = r.At
		v.Soil = make([]api.NilInt, len(r.Soil))
		for j, x := range r.Soil {
			v.Soil[j].Null = x == nil
			if x != nil {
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
