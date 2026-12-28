package postgres

import (
	"context"

	"github.com/appxpy/polivalka/internal/watering"
	"github.com/jackc/pgx/v5"
)

func (c Controller) Readings(ctx context.Context, start, end int64) (watering.History, error) {
	var h watering.History
	err := c.DB.QueryRow(ctx, "SELECT min(at) FROM sensor_readings").Scan(&h.Since)
	if err != nil {
		return h, err
	}
	rows, err := c.DB.Query(ctx, `SELECT at,soil,temperature,humidity FROM sensor_readings
    WHERE at BETWEEN $1 AND $2 ORDER BY at`, start, end)
	if err != nil {
		return h, err
	}
	h.Readings, err = pgx.CollectRows(rows, pgx.RowToStructByPos[watering.Reading])
	return h, err
}
