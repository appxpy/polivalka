export type Reading = {
  at: number;
  stepSeconds?: number;
  soil: (number | null)[];
  temperature: number | null;
  humidity: number | null;
};
export type History = {
  now: number;
  since: number | null;
  readings: Reading[];
  step?: number;
};
export const minute = 60000;
export const floorMinute = (ms: number) => Math.floor(ms / minute) * minute;
export type SensorRange = { minutes: number; end: number | null };

export function rangeFromUrl(url: URL, now = Date.now()): SensorRange {
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  const rolling = /^now-(\d+)([mhd])$/.exec(from);
  if (rolling && to === "now") {
    const n =
      Number(rolling[1]) *
      (rolling[2] === "d" ? 1440 : rolling[2] === "h" ? 60 : 1);
    if (n >= 2 && (n - 1) * minute <= now) return { minutes: n, end: null };
  } else if (/^\d+$/.test(from) && /^\d+$/.test(to)) {
    const start = floorMinute(Number(from)),
      end = floorMinute(Number(to));
    if (end <= now && start < end) return fixedRange(start, end);
  }
  return { minutes: 1440, end: null };
}

export function rangeUrl(url: URL, { minutes, end }: SensorRange) {
  const next = new URL(url);
  const duration =
    minutes % 1440 === 0
      ? minutes / 1440 + "d"
      : minutes % 60 === 0
        ? minutes / 60 + "h"
        : minutes + "m";
  next.searchParams.set(
    "from",
    end === null ? "now-" + duration : String(end - (minutes - 1) * minute),
  );
  next.searchParams.set("to", end === null ? "now" : String(end));
  return next;
}

// Date and time fields represent the controller's UTC offset, independent of the browser.
export function localMinute(at: number, offset: number) {
  return new Date(at + offset * minute).toISOString().slice(0, 16);
}

export function parseMinute(value: string, offset: number) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return NaN;
  const ms = Date.parse(value + ":00Z") - offset * minute;
  return Number.isFinite(ms) && localMinute(ms, offset) === value ? ms : NaN;
}

export function fixedRange(from: number, to: number): SensorRange {
  // Both endpoints are minute samples, including the last one.
  return { minutes: (to - from) / minute + 1, end: to };
}

export function chartStep(minutes: number, end: number | null) {
  const archived =
    end !== null &&
    end - (minutes - 1) * minute < Date.now() - 30 * 1440 * minute;
  if (minutes <= 1440 && !archived) return 10;
  if (minutes <= 10080 && !archived) return 60;
  if (minutes <= 20160) return 120;
  return minutes <= 90 * 1440 ? 600 : 3600;
}

// Page backwards from a single server timestamp, stopping at the earliest reading.
export async function loadHistory(
  minutes: number,
  end: number | null,
  fetchPage: (minutes: number, end: number | null) => Promise<History>,
  step = 60,
): Promise<History> {
  const limit = 31 * 1440;
  // Keep every page's buckets aligned with the selected start.
  const stride = Math.max(1, step / 60);
  const size =
    minutes <= limit
      ? minutes
      : limit - ((limit - (minutes % stride)) % stride);
  const latest = await fetchPage(size, end);
  if (minutes === size || latest.since == null) return latest;
  const right = end ?? floorMinute(latest.now);
  const start = right - (minutes - 1) * minute;
  const pages = [latest.readings];
  let before = right - size * minute;
  while (before >= start && before + minute > latest.since) {
    const count = Math.min(limit, Math.floor((before - start) / minute) + 1);
    const page = await fetchPage(count, before);
    pages.push(page.readings);
    before -= count * minute;
  }
  return { ...latest, readings: pages.reverse().flat() };
}

export const periods = [
  [60, "1 ч"],
  [360, "6 ч"],
  [1440, "24 ч"],
  [10080, "7 дн"],
  [43200, "30 дн"],
] as const;

export function mergeHistory(
  previous: History,
  update: History,
  minutes: number,
  requested: number,
): History {
  const end = floorMinute(update.now);
  const from = end - (minutes - 1) * minute;
  const replaceFrom = end - (requested - 1) * minute;
  return {
    ...update,
    readings: previous.readings
      .filter((r) => r.at >= from && r.at < replaceFrom)
      .concat(update.readings),
  };
}

type Point = { at: number; value: number; width?: number };
export function series(rows: Reading[], value: (r: Reading) => number | null) {
  let total = 0,
    min = Infinity,
    max = -Infinity;
  const points: Point[] = [];
  for (const row of rows) {
    const v = value(row);
    if (v == null) continue;
    points.push({
      at: row.at,
      value: v,
      width: (row.stepSeconds ?? 60) * 1000,
    });
    min = Math.min(min, v);
    max = Math.max(max, v);
    total += v;
  }
  return { points, min, max, avg: total / points.length };
}

// Preserve peaks, endpoints and breaks, even if a month maps to just a few hundred pixels.
export function reduceSeries(
  points: Point[],
  start: number,
  span: number,
  columns = 640,
) {
  const runs: Point[][] = [];
  let first = 0;
  while (first < points.length) {
    let end = first + 1;
    while (
      end < points.length &&
      points[end].at <= points[end - 1].at + (points[end - 1].width ?? minute)
    )
      end++;
    const run: Point[] = [];
    for (let i = first; i < end;) {
      const edge =
        start +
        ((Math.floor(((points[i].at - start) * columns) / span) + 1) * span) /
          columns;
      let lo = i,
        hi = i,
        j = i + 1;
      while (j < end && points[j].at < edge) {
        if (points[j].value < points[lo].value) lo = j;
        if (points[j].value > points[hi].value) hi = j;
        j++;
      }
      for (const index of new Set([
        i,
        Math.min(lo, hi),
        Math.max(lo, hi),
        j - 1,
      ]))
        run.push(points[index]);
      i = j;
    }
    runs.push(run);
    first = end;
  }
  return runs;
}

// Each sample owns the same half-step on either side as the chart cursor.
// Reduction keeps both endpoints of every uninterrupted run.
export function missingRanges(
  runs: Point[][],
  start: number,
  span: number,
  step = minute,
) {
  const gaps: [number, number][] = [];
  let from = start;
  for (const run of runs) {
    const to = run[0].at - step / 2;
    if (to > from) gaps.push([from, to]);
    const last = run[run.length - 1];
    const next = last.at + (last.width ?? step);
    // The final bin can start before the right edge (e.g. hourly means).
    // It covers the remaining minutes until another bin is actually due.
    from = next > start + span ? start + span : next - step / 2;
  }
  if (from < start + span) gaps.push([from, start + span]);
  return gaps;
}

export function readingsCsv(rows: Reading[]) {
  return [
    "time_utc,soil_a_adc,soil_b_adc,soil_c_adc,soil_d_adc,soil_e_adc,temperature_c,humidity_rh_pct",
    ...rows.map((r) =>
      [new Date(r.at).toISOString(), ...r.soil, r.temperature, r.humidity].join(
        ",",
      ),
    ),
  ].join("\r\n");
}

// Offline sandbox only. The same timestamp always gives the same values across zoom levels.
export function demoReadings(minutes: number, until: number | null): History {
  const now = Date.now(),
    since = floorMinute(now) - 45 * 1440 * minute;
  const readings: Reading[] = [];
  for (let i = minutes - 1; i >= 0; i--) {
    const at = (until ?? floorMinute(now)) - i * minute,
      m = at / minute;
    if (
      at < since ||
      (m % 2280 >= 650 && m % 2280 < 678 && at < now - 60 * minute)
    )
      continue;
    const sun = Math.sin((m * 2 * Math.PI) / 1440 - 1.6),
      breeze =
        Math.cos(m / 40) + Math.sin(m / 13) * 0.46 + Math.cos(m / 3) * 0.15;
    const soil = (id: number) =>
      Math.round(
        2120 +
          id * 28 +
          ((m + id * 600) % 1240) * 0.25 +
          sun * 24 +
          8 * breeze +
          4 * Math.sin(m * 1.8),
      );
    readings.push({
      at,
      soil: [soil(0), soil(1), soil(2), null, null],
      temperature: +(24 + 2.5 * sun + 0.27 * breeze).toFixed(2),
      humidity: +(45 - 6 * sun + 1.4 * breeze).toFixed(2),
    });
  }
  return { now, since, readings };
}
