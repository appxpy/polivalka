import { test } from "node:test";
import assert from "node:assert/strict";
import {
  minute,
  fixedRange,
  parseMinute,
  localMinute,
  loadHistory,
  chartStep,
  rangeFromUrl,
  rangeUrl,
  missingRanges,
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
test("fixed and rolling periods survive reload, preserve demo and reject bad parameters", () => {
  const url = new URL("https://example.org/sensors?extra=kept#demo");
  for (const range of [
    { minutes: 2, end: null },
    { minutes: 90, end: null },
    { minutes: 360, end: null },
    { minutes: 43200, end: null },
    { minutes: 634, end: Date.UTC(2024, 11, 5) },
  ]) {
    const link = rangeUrl(url, range);
    assert.equal(link.hash, "#demo");
    assert.equal(link.searchParams.get("extra"), "kept");
    assert.deepEqual(rangeFromUrl(link), range);
  }
  for (const query of [
    "from=25&to=0",
    "from=now-0h&to=now",
    "from=now-1m&to=now",
    "from=0&to=999999999999999",
    "from=x&to=y",
  ])
    assert.deepEqual(rangeFromUrl(new URL("?" + query, url)), {
      minutes: 1440,
      end: null,
    });
});
test("calendar uses controller time, leap days, and inclusive endpoints", () => {
  const at = Date.UTC(2024, 1, 29, 20, 59);
  assert.equal(localMinute(at, 180), "2024-02-29T23:59");
  assert.equal(parseMinute("2024-02-29T23:59", 180), at);
  assert.equal(parseMinute(localMinute(at, -210), -210), at);
  assert.ok(Number.isNaN(parseMinute("2025-02-29T00:00", 180)));
  assert.deepEqual(fixedRange(at, parseMinute("2024-03-01T00:01", 180)), {
    minutes: 3,
    end: at + 2 * minute,
  });
});
test("year history aligns pages, stops at first data, limits returned points", async () => {
  const size = 365 * 1440 - 17,
    right = 1000000 * minute;
  const start = right - (size - 1) * minute;
  const step = chartStep(size, null);
  const calls: number[] = [];
  const data = await loadHistory(
    size,
    null,
    async (n, until) => {
      const last = until ?? right;
      assert(n <= 44640);
      const from = last - (n - 1) * minute;
      assert.equal((from - start) % (step * 1000), 0);
      if (calls.length) assert.equal(last + minute, calls.at(-1));
      calls.push(from);
      return { now: right, since: start, readings: [row(from / minute, 1)] };
    },
    step,
  );
  assert.equal(data.readings[0].at, start);
  assert.equal(calls.length, 12);
  assert.equal(step, 3600);
  let requests = 0;
  await loadHistory(
    size,
    right,
    async () => {
      requests++;
      return { now: right, since: right - minute, readings: [] };
    },
    step,
  );
  assert.equal(requests, 1);
});
test("legacy minutes and ten-second samples retain their own coverage", () => {
  const rows = [
    row(0, 100),
    ...[60, 70, 90].map((sec) => ({
      ...row(0, 0),
      at: sec * 1000,
      stepSeconds: 10,
    })),
  ];
  const runs = reduceSeries(series(rows, (r) => r.soil[0]).points, 0, 90000);
  assert.deepEqual(missingRanges(runs, 0, 90000, 10000), [[75000, 85000]]);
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
test("empty time stays on the scale before, within and after each sensor's readings", () => {
  const rows = [
    row(5, 0),
    row(6, null),
    row(7, 101),
    row(8, 105),
    row(11, 109),
  ];
  const start = 2 * minute,
    span = 12 * minute;
  function gaps(read: (r: Reading) => number | null) {
    const runs = reduceSeries(series(rows, read).points, start, span, 1);
    return missingRanges(runs, start, span).map(([a, b]) => [
      a / minute,
      b / minute,
    ]);
  }
  assert.deepEqual(
    gaps((r) => r.soil[0]),
    [
      [2, 4.5],
      [5.5, 6.5],
      [8.5, 10.5],
      [11.5, 14],
    ],
  );
  assert.deepEqual(
    gaps((r) => r.humidity),
    [
      [2, 4.5],
      [8.5, 10.5],
      [11.5, 14],
    ],
  );
  assert.deepEqual(
    gaps((r) => r.soil[1]),
    [[2, 14]],
  );
  const full = series(rows.slice(0, 4), (r) => r.temperature);
  assert.deepEqual(
    missingRanges(
      reduceSeries(full.points, 5 * minute, 3 * minute),
      5 * minute,
      3 * minute,
    ),
    [],
  );
});
test("an hourly average covers the final 59 minutes without a phantom gap", () => {
  const hour = 60 * minute;
  const runs = [
    [
      { at: 0, value: 1, width: hour },
      { at: hour, value: 2, width: hour },
    ],
  ];
  assert.deepEqual(missingRanges(runs, 0, 119 * minute, hour), []);
  assert.deepEqual(missingRanges(runs, 0, 120 * minute, hour), [
    [90 * minute, 120 * minute],
  ]);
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
