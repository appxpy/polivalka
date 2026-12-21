import { createContext, useEffect, useState } from "react";
import type { State } from "../shared/api";

export const linkLabel = {
  live: "На связи",
  stale: "Задержка сайта",
  delayed: "Переподключение",
  offline: "Нет связи",
};
export type Link = keyof typeof linkLabel;
export const LinkContext = createContext<Link>("offline");

type Timing = { receivedAt?: number; clockOffset?: number };
export type PanelState = State & Timing;
const staleAfter = 5000;

export function linkAt(
  s: (Pick<State, "online" | "lastSeen"> & Timing) | null,
  now: number,
): Link {
  if (s?.lastSeen == null) return "offline";
  const age = now + (s.clockOffset ?? 0) - s.lastSeen;
  if (age >= 60_000) return "offline";
  if (s.receivedAt != null && now - s.receivedAt >= staleAfter) return "stale";
  return s.online && age < 10_000 ? "live" : "delayed";
}

// Expire independently of polling, including while a request hangs or a tab sleeps.
export function useLink(s: PanelState | null) {
  const [, refresh] = useState(0);
  const now = Date.now();
  const phase = linkAt(s, now);
  const seen = s?.lastSeen == null ? null : s.lastSeen - (s.clockOffset ?? 0);
  const received = s?.receivedAt;
  useEffect(() => {
    if (seen == null || phase === "offline") return;
    const update = () => refresh((n) => n + 1);
    const deadline = Math.min(
      seen + (phase === "live" ? 10_000 : 60_000),
      phase !== "stale" && received != null ? received + staleAfter : Infinity,
    );
    const timer = setTimeout(update, Math.max(0, deadline - Date.now()));
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [seen, received, phase]);
  return phase;
}
