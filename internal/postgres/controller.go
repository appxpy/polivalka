// Package postgres implements the controller mailbox and panel session store.
package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/appxpy/polivalka/internal/watering"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Controller struct{ DB *pgxpool.Pool }

func (c Controller) Read(ctx context.Context) (s watering.State, err error) {
	const query = `
		WITH recent AS (
			SELECT body FROM events ORDER BY (body->>'at')::bigint DESC LIMIT 256
		), history AS (
			SELECT jsonb_agg(body ORDER BY (body->>'at')::bigint DESC) AS entries FROM recent
		)
		SELECT seen, snapshot || jsonb_build_object('history', COALESCE(entries,'[]'::jsonb)),
			result, (SELECT body FROM commands WHERE NOT done AND expires>$1)
		FROM controller CROSS JOIN history WHERE id=1`
	err = c.DB.QueryRow(ctx, query, time.Now().UnixMilli()).Scan(&s.LastSeen, &s.Snapshot, &s.Result, &s.Pending)
	return
}

func (c Controller) Uptime(ctx context.Context) (u watering.Uptime, err error) {
	var seen int64
	err = c.DB.QueryRow(ctx, `SELECT monitored_since,seen,
 (SELECT json_agg(json_build_array(started,ended) ORDER BY started)
 FROM outages WHERE ended>$1) FROM controller WHERE id=1`, time.Now().Add(-watering.Retention).UnixMilli()).Scan(&u.Since, &seen, &u.Gaps)
	u.Now = time.Now().UnixMilli()
	if start := seen + watering.OfflineAfter.Milliseconds(); u.Since != nil && start < u.Now {
		u.Gaps = append(u.Gaps, [2]*int64{&start, nil})
	}
	return
}

func (c Controller) Enqueue(ctx context.Context, cmd watering.Command, body json.RawMessage, check func(watering.Snapshot, int64) string) (reason string, err error) {
	err = pgx.BeginFunc(ctx, c.DB, func(tx pgx.Tx) error {
		var snapshot watering.Snapshot
		var seen int64
		var raw []byte
		if err := tx.QueryRow(ctx, "SELECT seen,snapshot FROM controller WHERE id=1 FOR UPDATE").Scan(&seen, &raw); err != nil {
			return err
		}
		if raw != nil {
			if err := json.Unmarshal(raw, &snapshot); err != nil {
				return err
			}
		}
		if reason = check(snapshot, seen); reason != "" {
			return nil
		}
		var duplicate bool
		if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT FROM commands WHERE id=$1)", cmd.ID).Scan(&duplicate); err != nil {
			return err
		}
		if duplicate {
			reason = "Команда уже отправлена"
			return nil
		}
		now := time.Now()
		// A duplicate stop must not cancel a newer command. A measurement
		// completion may preempt normal work but never an emergency stop.
		if _, err := tx.Exec(ctx, `UPDATE commands SET done=true WHERE NOT done AND
 (expires<=$1 OR $2='stop' OR ($2='measureStop' AND body->>'type'<>'stop'))`, now.UnixMilli(), cmd.Type); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `INSERT INTO commands(id,body,expires) VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, cmd.ID, body, now.Add(watering.CommandTTL).UnixMilli())
		if tag.RowsAffected() == 0 {
			reason = "Контроллер занят"
		}
		return err
	})
	return
}

// Exchange commits the delivery flag before the socket writes a reply. Losing
// a reply must never cause another pump cycle on a later connection.
func (c Controller) Exchange(ctx context.Context, packet json.RawMessage) (command json.RawMessage, err error) {
	err = pgx.BeginFunc(ctx, c.DB, func(tx pgx.Tx) error {
		var seen int64
		var monitored bool
		if err := tx.QueryRow(ctx, "SELECT seen,monitored_since IS NOT NULL FROM controller WHERE id=1 FOR UPDATE").Scan(&seen, &monitored); err != nil {
			return err
		}
		now := time.Now().UnixMilli()
		if missed := seen + watering.OfflineAfter.Milliseconds(); monitored && now > missed {
			if _, err := tx.Exec(ctx, `INSERT INTO outages(started,ended) VALUES ($1,$2) ON CONFLICT DO NOTHING`, missed, now); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, "DELETE FROM outages WHERE ended<=$1", now-watering.Retention.Milliseconds()); err != nil {
				return err
			}
		}
		const sync = `
			WITH incoming AS (
				SELECT $1::jsonb->'snapshot' AS snap, $1::jsonb->'result' AS ack
			), sampled AS (
				INSERT INTO sensor_readings(at,soil,temperature,humidity,step_s)
				SELECT r.at,r.soil,r.temperature,r.humidity,COALESCE(r."stepSeconds",60)
				FROM jsonb_to_record($1::jsonb->'reading')
				  AS r(at bigint,soil smallint[],temperature double precision,humidity double precision,"stepSeconds" smallint)
				WHERE r.at IS NOT NULL ON CONFLICT (at) DO NOTHING
			), accepted AS (
				UPDATE commands SET done=true FROM incoming
				WHERE id=ack->>'id' AND delivered AND NOT done RETURNING ack
			), logged AS (
				INSERT INTO events(body) SELECT value FROM incoming,
					jsonb_array_elements(snap->'history') WITH ORDINALITY
				ORDER BY ordinality DESC LIMIT 32 ON CONFLICT DO NOTHING
			)
			UPDATE controller SET seen=$2, monitored_since=COALESCE(monitored_since,$2),
				snapshot=snap-'history',result=COALESCE((SELECT ack FROM accepted),result)
			FROM incoming WHERE id=1`
		_, err := tx.Exec(ctx, sync, packet, now)
		if err != nil {
			return err
		}
		err = tx.QueryRow(ctx, `UPDATE commands SET delivered=true
 WHERE NOT delivered AND NOT done AND expires>$1 RETURNING body`, now).Scan(&command)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		return err
	})
	return
}
