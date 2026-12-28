package postgres

import (
	"context"
	"fmt"
	"strings"

	"github.com/appxpy/polivalka/internal/watering"
	"github.com/jackc/pgx/v5"
)

// One weight per probe: a dropped SHT41 frame must not dilute a soil sample
// and two incomplete minutes need not represent the same number of readings.
// Only constant column names are interpolated. All timestamps are parameters.
func aggregateSQL(source, output string) string {
	var sums, weights, soil []string
	for i, col := range []string{"soil[1]", "soil[2]", "soil[3]", "soil[4]", "soil[5]", "temperature", "humidity"} {
		sums = append(sums, fmt.Sprintf("sum(coalesce(totals[%d],%s::float8,0))", i+1, col))
		weights = append(weights, fmt.Sprintf("sum(coalesce(counts[%d],(%s IS NOT NULL)::int))", i+1, col))
		if i < 5 {
			soil = append(soil, fmt.Sprintf("round(s[%d]/nullif(n[%d],0))::smallint", i+1, i+1))
		}
	}
	return "WITH samples AS (" + source + "), buckets AS (" +
		"SELECT $1::bigint + ((at-$1)/$3::bigint)*$3 AS bucket, ARRAY[" + strings.Join(sums, ",") + "] AS s, ARRAY[" + strings.Join(weights, ",") + "] AS n, max(step_s) AS native_step FROM samples GROUP BY 1) " +
		output + " SELECT bucket, ARRAY[" + strings.Join(soil, ",") + "], s[6]/nullif(n[6],0), s[7]/nullif(n[7],0), greatest(native_step,$3/1000)"
}

var grouped = aggregateSQL("SELECT * FROM sensor_readings WHERE at >= $1 AND at < $2", "") + " FROM buckets ORDER BY bucket"

func (c Controller) Readings(ctx context.Context, start, until int64, step int) (watering.History, error) {
	var h watering.History
	err := c.DB.QueryRow(ctx, "SELECT min(at) FROM sensor_readings").Scan(&h.Since)
	if err != nil || h.Since == nil || *h.Since >= until {
		return h, err
	}
	var rows pgx.Rows
	if step == 10 {
		rows, err = c.DB.Query(ctx, `SELECT at,soil,temperature,humidity,step_s FROM sensor_readings
    WHERE at >= $1 AND at < $2 ORDER BY at`, start, until)
	} else {
		rows, err = c.DB.Query(ctx, grouped, start, until, int64(step)*1000)
	}
	if err != nil {
		return h, err
	}
	h.Readings, err = pgx.CollectRows(rows, pgx.RowToStructByPos[watering.Reading])
	return h, err
}
