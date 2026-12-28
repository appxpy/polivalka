import { useEffect, useState } from "react";
import { demoReadings, mergeHistory, minute, type History } from "./readings";

export function useReadings(
  demo: boolean,
  minutes: number,
  end: number | null,
) {
  const key = [demo, minutes, end].join("/");
  const [snapshot, set] = useState<{ key: string; data: History }>();
  const [failed, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let disposed = false,
      timer: number,
      request: AbortController | undefined;
    let saved: History | undefined;
    fail(false);
    async function load() {
      clearTimeout(timer);
      if (disposed || document.hidden) return;
      request?.abort();
      const controller = (request = new AbortController());
      let next = 15000;
      try {
        // Refetch the entire possible device backlog. Older points are immutable.
        const size =
          saved && Date.now() - saved.now < minute * 10
            ? Math.min(minutes, 380)
            : minutes;
        let data: History;
        if (demo) data = demoReadings(size, end);
        else {
          const url =
            "/api/readings?minutes=" +
            size +
            (end === null ? "" : "&end=" + end);
          const res = await fetch(url, {
            cache: "no-store",
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(12000),
            ]),
          });
          if (!res.ok) throw Error();
          data = await res.json();
        }
        if (disposed || controller.signal.aborted) return;
        saved =
          saved && size < minutes
            ? mergeHistory(saved, data, minutes, size)
            : data;
        set({ key, data: saved });
        fail(false);
        if (end !== null) return;
        const latest = saved.readings.at(-1);
        if (latest && data.now - latest.at < minute)
          next = minute - (data.now % minute) + 3500;
      } catch {
        if (disposed || controller.signal.aborted) return;
        fail(true);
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
    retry: () => retry((a) => a + 1),
  };
}
