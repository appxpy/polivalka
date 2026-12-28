package postgres

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
)

// Readers see either all inputs or the completed buckets. No table locks,
// controller row locks or individual sample round trips are needed.
var fold = aggregateSQL(
	"DELETE FROM sensor_readings WHERE at >= $1 AND at < $2 RETURNING *",
	"INSERT INTO sensor_readings(at,soil,temperature,humidity,step_s,totals,counts)",
) + ", s, n::smallint[] FROM buckets ORDER BY bucket"

func compact(ctx context.Context, tx pgx.Tx, cutoff int64, from, to int) (bool, error) {
	var first *int64
	width := int64(to) * 1000
	limit := cutoff / width * width
	if err := tx.QueryRow(ctx, `SELECT min(at) FROM sensor_readings WHERE step_s=$1 AND at<$2`, from, limit).Scan(&first); err != nil || first == nil {
		return false, err
	}
	// Keep catch-up transactions small, even after a long shutdown. Include a
	// legacy minute sharing the first ten-second slot of a firmware transition.
	start := *first / width * width
	stop := min(limit, start+120*width)
	_, err := tx.Exec(ctx, fold, start, stop, width)
	return stop < limit, err
}

func (c Controller) MaintainReadings(ctx context.Context, now time.Time) (bool, error) {
	var more bool
	now = now.UTC()
	err := pgx.BeginFunc(ctx, c.DB, func(tx pgx.Tx) error {
		var acquired bool
		if err := tx.QueryRow(ctx, "SELECT pg_try_advisory_xact_lock(702015,1)").Scan(&acquired); err != nil || !acquired {
			return err
		}
		// Finish older raw batches before promoting minutes to two-minute buckets.
		tag, err := tx.Exec(ctx, `DELETE FROM sensor_readings WHERE at IN
    (SELECT at FROM sensor_readings WHERE at < $1 ORDER BY at LIMIT 1024)`, now.Add(-365*24*time.Hour).UnixMilli())
		if err != nil {
			return err
		}
		raw, err := compact(ctx, tx, now.Add(-7*24*time.Hour).UnixMilli(), 10, 60)
		if err != nil {
			return err
		}
		more = raw || tag.RowsAffected() == 1024
		if raw {
			return nil
		}
		minutes, err := compact(ctx, tx, now.Add(-30*24*time.Hour).UnixMilli(), 60, 120)
		more = more || minutes
		return err
	})
	return more, err
}

func (c Controller) RunRetention(ctx context.Context) {
	timer := time.NewTimer(time.Second)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-timer.C:
			job, cancel := context.WithTimeout(ctx, 3*time.Second)
			more, err := c.MaintainReadings(job, now)
			cancel()
			delay := time.Minute
			if err != nil && ctx.Err() == nil {
				slog.Error("sensor retention deferred", "error", err)
			} else if more {
				delay = time.Second
			}
			timer.Reset(delay)
		}
	}
}
