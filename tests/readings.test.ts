import { test } from "node:test";
import assert from "node:assert/strict";
import {
  minute,
  series,
  reduceSeries,
  readingsCsv,
  mergeHistory,
  type Reading,
} from "../src/readings";

const row = (m: number, v: number | null): Reading => ({
  at: m * minute,
  soil: [v, null, null, null, null],
  temperature: 24.32,
  humidity: 30,
});
test("chart breaks on nulls and skipped minutes and retains 0 ADC", () => {
  const data = [row(1, 0), row(2, null), row(3, 100), row(4, 50), row(7, 4095)];
  const result = series(data, (r) => r.soil[0]);
  assert.equal(result.avg, (100 + 50 + 4095) / 4);
  assert.deepEqual(
    reduceSeries(result.points, minute, minute * 6).map((run) =>
      run.map((p) => p.value),
    ),
    [[0], [100, 50], [4095]],
  );
  assert.equal(
    readingsCsv(data).split("\r\n")[2],
    "1970-01-01T00:02:00.000Z,,,,,,24.32,30",
  );
});
test("month view preserves the extrema and endpoints of a dense interval", () => {
  const points = [45, 20, 2, 80, 54, 35, 34].map((value, i) => ({
    value,
    at: i * minute,
  }));
  assert.deepEqual(
    reduceSeries(points, 0, minute * 1000, 1)[0].map((p) => p.value),
    [45, 2, 80, 34],
  );
});
test("live refresh backfills late arrivals, prunes stale samples, avoids duplicates", () => {
  const history = {
    now: 5 * minute,
    since: minute,
    readings: [row(1, 0), row(2, 2), row(3, 3), row(5, 5)],
  };
  const fresh = {
    now: 6 * minute,
    since: minute,
    readings: [row(4, 4), row(5, 5), row(6, 6)],
  };
  assert.deepEqual(
    mergeHistory(history, fresh, 5, 3).readings.map((r) => r.at / minute),
    [2, 3, 4, 5, 6],
  );
});
