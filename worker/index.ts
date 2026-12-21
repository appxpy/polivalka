import { authorize } from "./auth";
import {
  commandError,
  commandSchema,
  snapshotSchema,
  resultSchema,
  type Snapshot,
  type Command,
  type State,
} from "../shared/api";
import { initial } from "../shared/initial";
import { z } from "zod";
interface Env {
  DB: D1Database;
  PANEL_KEY?: string;
  JWT_SECRET: string;
  OWNER_TOKEN: string;
  DEVICE_TOKEN: string;
}
type Row = { seen: number; snapshot: string; result: string | null };
const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "cache-control": "no-store",
      "X-Server-Time": String(Date.now()),
    },
  });
const fail = (error: string, status = 409) => json({ error }, status);
const sync = z.strictObject({
  snapshot: snapshotSchema,
  result: resultSchema.optional(),
});
const parse = (s: string | null | undefined) => (s ? JSON.parse(s) : null);
export default {
  async fetch(req: Request, env: Env) {
    const route = new URL(req.url).pathname;
    const device = route === "/api/sync";
    const response = await authorize(req, env);
    if (response) return response;
    // Production uses a single command queue. Never retry writes or fall
    // back to D1 when the controller service is unreachable.
    if (env.PANEL_KEY !== undefined) {
      if (device) return fail("Используй WebSocket", 410);
      const read =
        (route === "/api/state" || route === "/api/uptime") &&
        req.method === "GET";
      const write = route === "/api/commands" && req.method === "POST";
      if (!read && !write) return fail("Нет такого метода", 404);
      if (env.PANEL_KEY.length < 32) return fail("Ошибка конфигурации", 503);
      if (
        write &&
        !req.headers.get("content-type")?.includes("application/json")
      )
        return fail("Нужен JSON", 400);
      const body = write ? await req.text() : undefined;
      if (body && body.length > 65536)
        return fail("Слишком большой запрос", 400);
      try {
        const upstream = await fetch(
          "https://tg.appxpy.com/polivalka/" +
            (read ? route.slice(5) : "commands"),
          {
            method: req.method,
            redirect: "manual",
            body,
            headers: {
              Authorization: "Bearer " + env.PANEL_KEY,
              "Content-Type": "application/json",
            },
            signal: AbortSignal.timeout(5000),
          },
        );
        if (
          upstream.headers.get("content-type")?.includes("application/json") &&
          [200, 202, 400, 409, 413].includes(upstream.status)
        )
          return json(await upstream.json(), upstream.status);
      } catch {}
      return fail("Сервер контроллера недоступен", 503);
    }
    const db = env.DB,
      now = Date.now();
    const q = (sql: string, ...args: any[]) => db.prepare(sql).bind(...args);
    if (route === "/api/state" && req.method === "GET") {
      const [a, b, h] = await db.batch<{ body: string }>([
        db.prepare("SELECT * FROM controller WHERE id=1"),
        q("SELECT body FROM commands WHERE done=0 AND expires>?", now),
        db.prepare("SELECT body FROM events ORDER BY at DESC LIMIT 256"),
      ]);
      const row = a.results[0] as unknown as Row | undefined;
      if (!row) return json(initial());
      const state: State = {
        ...parse(row.snapshot),
        online: now - row.seen < 10000,
        lastSeen: row.seen,
        pending: parse(b.results[0]?.body as string),
        result: parse(row.result),
        history: h.results.map((x) => parse(x.body as string)),
      };
      return json(state);
    }
    if (
      req.method !== "POST" ||
      !(req.headers.get("content-type") || "").includes("application/json")
    )
      return fail("Нужен JSON", 400);
    const raw = await req.text();
    if (raw.length > 65536) return fail("Слишком большой запрос", 400);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return fail("Проверь JSON", 400);
    }
    if (device) {
      const data = sync.safeParse(body);
      if (!data.success) return fail("Проверь снимок устройства", 400);
      const { snapshot, result } = data.data;
      const ops = [
        q(
          "INSERT INTO controller(id,seen,snapshot) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET seen=excluded.seen,snapshot=excluded.snapshot WHERE controller.seen<=excluded.seen",
          now,
          JSON.stringify({ ...snapshot, history: [] }),
        ),
      ];
      if (result) {
        ops.push(
          q(
            "UPDATE controller SET result=? WHERE id=1 AND EXISTS(SELECT 1 FROM commands WHERE id=? AND delivered=1 AND done=0)",
            JSON.stringify(result),
            result.id,
          ),
          q("UPDATE commands SET done=1 WHERE id=? AND delivered=1", result.id),
        );
      }
      for (const event of snapshot.history.slice(-32))
        ops.push(
          q(
            "INSERT OR IGNORE INTO events(at,channel,body) VALUES(?,?,?)",
            event.at,
            event.channel,
            JSON.stringify(event),
          ),
        );
      // Hand out an action once only, even if its acknowledgement gets lost.
      ops.push(
        q(
          "UPDATE commands SET delivered=1 WHERE delivered=0 AND done=0 AND expires>? RETURNING body",
          now,
        ),
      );
      const rows = await db.batch<{ body: string }>(ops);
      return json({ command: parse(rows.at(-1)?.results[0]?.body as string) });
    }
    if (route !== "/api/commands") return fail("Нет такого метода", 404);
    const data = commandSchema.safeParse(body);
    if (!data.success) return fail("Проверь параметры команды", 400);
    const c: Command = data.data;
    const row = await db
      .prepare("SELECT * FROM controller WHERE id=1")
      .first<Row>();
    if (!row || now - row.seen >= 10000) return fail("Контроллер вне сети");
    const snap: Snapshot = parse(row.snapshot);
    const reason = commandError(c, snap);
    if (reason) return fail(reason);
    const priority = c.type === "stop" || c.type === "measureStop";
    const ops = [
      q("UPDATE commands SET done=1 WHERE done=0 AND expires<=?", now),
    ];
    if (priority)
      ops.push(
        q(
          "UPDATE commands SET done=1 WHERE done=0 AND NOT EXISTS(SELECT 1 FROM commands WHERE id=?) AND (?='stop' OR json_extract(body,'$.type')<>'stop')",
          c.id,
          c.type,
        ),
      );
    ops.push(
      q(
        "INSERT OR IGNORE INTO commands(id,body,expires) SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM controller WHERE id=1 AND seen>?)",
        c.id,
        JSON.stringify(c),
        now + 12000,
        now - 10000,
      ),
    );
    const result = await db.batch<{ body: string }>(ops);
    return result.at(-1)?.meta.changes === 1
      ? json({ id: c.id }, 202)
      : fail("Команда уже отправлена или контроллер занят");
  },
};
