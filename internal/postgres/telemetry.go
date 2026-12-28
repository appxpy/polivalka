package postgres

import (
	"context"
	"encoding/json"
)

// Telemetry reads one consistent snapshot. Keep identifiers, event text,
// owner sessions, command payloads and names out of the monitoring plane.
func (c Controller) Telemetry(ctx context.Context) (json.RawMessage, error) {
	const query = `
	WITH readings AS (
	  SELECT at,soil,temperature,humidity,step_s,
	         round(extract(epoch from received_at)*1000)::bigint-at AS delay_ms
	  FROM sensor_readings ORDER BY at DESC LIMIT 24
	), doses AS (
	  SELECT (body->>'at')::bigint AS at, (body->>'channel')::int AS channel,
	         (body->>'ml')::int AS ml
	  FROM events WHERE body ? 'ml' ORDER BY (body->>'at')::bigint DESC LIMIT 64
	)
	SELECT jsonb_build_object(
	  'seen',seen, 'device',snapshot->'device',
	  'channels',(SELECT jsonb_agg(ch-'name') FROM jsonb_array_elements(snapshot->'channels') ch),
	  'schedules',jsonb_array_length(snapshot->'rules'),
	  'readings',(SELECT jsonb_agg(r ORDER BY at) FROM readings r),
	  'doses',(SELECT jsonb_agg(d ORDER BY at) FROM doses d),
	  'waiting',(SELECT count(*) FROM commands WHERE NOT done AND expires>extract(epoch from now())*1000),
	  'expired',(SELECT count(*) FROM commands WHERE NOT done AND expires<=extract(epoch from now())*1000),
	  'dbBytes',pg_database_size(current_database()),
	  'soilBytes',pg_total_relation_size('sensor_readings'),
	  'connections',db.numbackends, 'commits',db.xact_commit, 'rollbacks',db.xact_rollback,
	  'deadlocks',db.deadlocks, 'cacheHits',db.blks_hit,'diskReads',db.blks_read,
	  'outages24h',(SELECT count(*) FROM outages WHERE ended > extract(epoch from now()-interval '1 day')*1000),
	  'monitoredSince',monitored_since
	) FROM controller JOIN pg_stat_database db ON db.datname=current_database() WHERE id=1`
	var data json.RawMessage
	err := c.DB.QueryRow(ctx, query).Scan(&data)
	return data, err
}
