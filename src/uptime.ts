export type UptimeData = {
  now: number;
  since: number | null;
  gaps: [number, number | null][];
};
export const dayMs = 86400000;
export function calendar(data: UptimeData, offset: number) {
  const shift = offset * 60000;
  const today = Math.floor((data.now + shift) / dayMs) * dayMs - shift;
  const days = Array.from({ length: 30 }, (_, i) => {
    const start = today - (29 - i) * dayMs;
    const from = Math.max(start, data.since ?? data.now);
    const to = Math.min(start + dayMs, data.now);
    const observed = Math.max(0, to - from);
    return {
      start,
      from,
      to,
      observed,
      down: 0,
      intervals: [] as { start: number; end: number; ongoing: boolean }[],
    };
  });
  const gaps = data.gaps.filter(
    ([a, b]) =>
      a < data.now &&
      (b ?? data.now) > Math.max(days[0].start, data.since ?? data.now),
  );
  for (const [a, b] of gaps) {
    const first = Math.max(0, Math.floor((a - days[0].start) / dayMs));
    for (
      let i = first;
      i < days.length && days[i].start < (b ?? data.now);
      i++
    ) {
      const d = days[i],
        start = Math.max(d.from, a),
        end = Math.min(d.to, b ?? data.now);
      if (start >= end) continue;
      d.down += end - start;
      d.intervals.push({ start, end, ongoing: b === null && end === data.now });
    }
  }
  return {
    days,
    observed: days.reduce((a, d) => a + d.observed, 0),
    down: days.reduce((a, d) => a + d.down, 0),
    count: gaps.length,
  };
}
