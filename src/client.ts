import type { Command } from "../shared/api";
import type { PanelState } from "./link";

export class Expired extends Error {}
export async function session(action: "login" | "logout", key?: string) {
  const r = await fetch("/api/" + action, {
    method: "POST",
    headers: key ? { Authorization: "Bearer " + key } : {},
    signal: AbortSignal.timeout(8000),
  });
  if (r.status !== 204)
    throw Error(r.status === 401 ? "Неверный ключ" : "Нет связи с сервером");
}
async function request(c?: Command, signal?: AbortSignal) {
  const r = await fetch(c ? "/api/commands" : "/api/state", {
    method: c ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
    },
    body: c ? JSON.stringify(c) : undefined,
    cache: "no-store",
    signal: signal ?? AbortSignal.timeout(5000),
  });
  if (r.status === 401) throw new Expired();
  if (!r.headers.get("content-type")?.includes("application/json"))
    throw Error("API недоступен. Для локального просмотра открой демо.");

  if (!r.ok) {
    const data = (await r.json()) as { error?: string };
    throw Error(data.error || "Ошибка связи");
  }
  return r;
}

export async function readState(signal?: AbortSignal): Promise<PanelState> {
  const response = await request(undefined, signal);
  const data = (await response.json()) as PanelState;
  const serverTime = Number(response.headers.get("X-Server-Time"));
  const receivedAt = Date.now();
  return {
    ...data,
    receivedAt,
    clockOffset: serverTime > 0 ? serverTime - receivedAt : 0,
  };
}

// Confirmation comes from the next snapshot with the matching command ID.
export async function postCommand(command: Command) {
  await request(command);
}
