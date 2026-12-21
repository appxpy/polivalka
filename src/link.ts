import { createContext, useEffect, useState } from "react";
import type { State } from "../shared/api";

export const linkLabel = {
  live: "На связи",
  delayed: "Переподключение",
  offline: "Нет связи",
};
export type Link = keyof typeof linkLabel;
export const LinkContext = createContext<Link>("offline");

export function linkAt(
  s: Pick<State, "online" | "lastSeen"> | null,
  now: number,
): Link {
  if (s?.lastSeen == null || now - s.lastSeen >= 60_000) return "offline";
  return s.online && now - s.lastSeen < 10_000 ? "live" : "delayed";
}

// Expire independently of polling, including while a request hangs or a tab sleeps.
export function useLink(s: State | null) {
  const [, refresh] = useState(0);
  const now = Date.now();
  const phase = linkAt(s, now);
  const seen = s?.lastSeen;
  useEffect(() => {
    if (seen == null || phase === "offline") return;
    const update = () => refresh((n) => n + 1);
    const deadline = seen + (phase === "live" ? 10_000 : 60_000);
    const timer = setTimeout(update, Math.max(0, deadline - Date.now()));
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [seen, phase]);
  return phase;
}
