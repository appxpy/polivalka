import { useEffect, useState } from "react";
import {
  chartStep,
  demoReadings,
  loadHistory,
  mergeHistory,
  minute,
  readingsCsv,
  type History,
} from "./readings";

async function page(
  minutes: number,
  end: number | null,
  step: number,
  signal: AbortSignal,
): Promise<History> {
  const query = new URLSearchParams({
    minutes: String(minutes),
    step: String(step),
  });
  if (end !== null) query.set("end", String(end));
  const res = await fetch("/api/readings?" + query, {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  });
  if (!res.ok) throw Error("History unavailable");
  return res.json();
}

// Keep CSV at storage resolution. Convert pages to bytes as they arrive instead
// of keeping a year of parsed objects and their concatenated strings in memory.
export async function exportHistory(
  start: number,
  right: number,
  data: History,
  demo: boolean,
  signal: AbortSignal,
) {
  const parts: BlobPart[] = [];
  const write = (rows: History["readings"]) => {
    if (!rows.length) return;
    const csv = readingsCsv(rows);
    parts.push(new Blob([parts.length ? csv.slice(csv.indexOf("\r\n")) : csv]));
  };
  if (
    demo ||
    data.step === 10 ||
    (right - start < 1440 * minute && data.step === 60)
  )
    write(data.readings);
  else {
    let from = Math.max(
      start,
      Math.floor((data.since ?? start) / minute) * minute,
    );
    // Include an extra day at native resolution while compaction catches up.
    const recent = Math.floor(data.now / minute) * minute - 8 * 1440 * minute;
    while (from <= right) {
      const older = from < recent;
      const last = Math.min(
        right,
        older
          ? Math.min(recent - minute, from + 44639 * minute)
          : from + 1439 * minute,
      );
      const chunk = await page(
        (last - from) / minute + 1,
        last,
        older ? 60 : 10,
        signal,
      );
      write(chunk.readings);
      from = last + minute;
    }
  }
  if (!parts.length) throw Error("No readings");
  return new Blob(parts, { type: "text/csv;charset=utf-8" });
}

export function useReadings(
  demo: boolean,
  minutes: number,
  end: number | null,
) {
  const key = [demo, minutes, end].join("/");
  const [snapshot, set] = useState<{ key: string; data: History }>();
  const [failed, fail] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let disposed = false,
      timer: number,
      request: AbortController | undefined;
    let saved: History | undefined;
    let lastBackfill = 0;
    const step = demo ? 60 : chartStep(minutes, end);
    fail(false);
    async function load() {
      clearTimeout(timer);
      if (disposed || document.hidden) return;
      request?.abort();
      const controller = (request = new AbortController());
      let next = 10000;
      try {
        // Fetch just the changing tail at 10 s. Reconcile the whole device
        // buffer once per minute, including after waking from a suspended tab.
        const backfill = Date.now() - lastBackfill >= minute;
        const size =
          saved && step <= 60 && Date.now() - saved.now < minute * 10
            ? Math.min(minutes, backfill ? 380 : 3)
            : minutes;
        const data = await loadHistory(
          size,
          end,
          (count, until) =>
            demo
              ? Promise.resolve(demoReadings(count, until))
              : page(count, until, step, controller.signal),
          step,
        );
        if (disposed || controller.signal.aborted) return;
        if (backfill) lastBackfill = Date.now();
        saved =
          saved && size < minutes
            ? mergeHistory(saved, data, minutes, size)
            : data;
        // Old devices only submit one sample per minute. Do not fabricate
        // five gaps per legacy minute before the firmware upgrade.
        saved.step =
          step === 10 && !saved.readings.some((r) => r.stepSeconds === 10)
            ? 60
            : step;
        set({ key, data: saved });
        fail(false);
        if (end !== null) return;
        const cadence = Math.min(saved.step * 1000, 5 * minute);
        next = cadence - (saved.now % cadence) + 2500;
      } catch {
        if (disposed || controller.signal.aborted) return;
        fail(true);
      } finally {
        if (!disposed && !controller.signal.aborted) setRefreshing(false);
      }
      timer = window.setTimeout(load, next);
    }
    load();
    const wake = () => {
      if (end === null || !saved) load();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      disposed = true;
      clearTimeout(timer);
      request?.abort();
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [key, demo, minutes, end, attempt]);
  return {
    data: snapshot?.key === key ? snapshot.data : null,
    failed,
    refreshing,
    retry: () => {
      setRefreshing(true);
      retry((a) => a + 1);
    },
  };
}
