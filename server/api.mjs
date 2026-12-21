import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import pg from "pg";
import { WebSocketServer } from "ws";
import { z } from "zod";
import {
  commandSchema,
  snapshotSchema,
  resultSchema,
  commandError,
} from "../shared/api.ts";
import { initial } from "../shared/initial.ts";
const { PANEL_KEY, DEVICE_TOKEN } = process.env;
if (
  !PANEL_KEY ||
  !DEVICE_TOKEN ||
  Math.min(PANEL_KEY.length, DEVICE_TOKEN.length) < 32 ||
  PANEL_KEY === DEVICE_TOKEN
)
  throw Error("Invalid keys");
const equal = (s, key) => {
  const a = Buffer.from(s || ""),
    b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
};
const pool = new pg.Pool({
  max: 5,
  statement_timeout: 2000,
  connectionTimeoutMillis: 2000,
});
pool.on("error", () => console.error("Database connection lost"));
const packet = z.strictObject({
  snapshot: snapshotSchema,
  result: resultSchema.optional(),
});
const offlineAfter = 60_000;
const keepMs = 31 * 86400_000;
let active;
async function locked(fn) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const row = (
      await c.query("SELECT * FROM controller WHERE id=1 FOR UPDATE")
    ).rows[0];
    const out = await fn(c, row, Date.now());
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
async function sync(ws, { snapshot, result }) {
  return locked(async (c, row, now) => {
    if (ws !== active) throw Error("Old socket");
    let ack = row.result;
    if (
      result &&
      (
        await c.query(
          "UPDATE commands SET done=true WHERE id=$1 AND delivered AND NOT done",
          [result.id],
        )
      ).rowCount
    )
      ack = result;
    const { history, ...state } = snapshot;
    const missed = Number(row.seen) + offlineAfter;
    if (row.monitored_since && now > missed) {
      await c.query(
        "INSERT INTO outages(started,ended) VALUES ($1,$2) ON CONFLICT DO NOTHING",
        [missed, now],
      );
      await c.query("DELETE FROM outages WHERE ended <= $1", [now - keepMs]);
    }
    await c.query(
      "UPDATE controller SET seen=$1,snapshot=$2,result=$3,monitored_since=COALESCE(monitored_since,$1) WHERE id=1",
      [now, state, ack],
    );
    if (history.length)
      await c.query(
        "INSERT INTO events SELECT value FROM jsonb_array_elements($1::jsonb) ON CONFLICT DO NOTHING",
        [JSON.stringify(history.slice(-32))],
      );
    const take = await c.query(
      "UPDATE commands SET delivered=true WHERE NOT delivered AND NOT done AND expires>$1 RETURNING body",
      [now],
    );
    return { command: take.rows[0]?.body ?? null };
  });
}
const online = (row) =>
  active?.readyState === 1 && Date.now() - Number(row.seen) < 10000;
async function state() {
  const {
    rows: [r],
  } = await pool.query(
    `SELECT *, (SELECT body FROM commands WHERE NOT done AND expires>$1) pending,
 (SELECT jsonb_agg(body ORDER BY (body->>'at')::bigint DESC) FROM (SELECT body FROM events ORDER BY (body->>'at')::bigint DESC LIMIT 256) e) history FROM controller WHERE id=1`,
    [Date.now()],
  );
  if (!r.snapshot) return initial();
  return {
    ...r.snapshot,
    online: online(r),
    lastSeen: Number(r.seen),
    pending: r.pending,
    result: r.result,
    history: r.history || [],
  };
}
async function uptime() {
  // One consistent read, including the gap currently in progress.
  const {
    rows: [r],
  } = await pool.query(
    `SELECT monitored_since,seen,
      (SELECT json_agg(json_build_array(started,ended) ORDER BY started)
       FROM outages WHERE ended > $1) AS gaps FROM controller WHERE id=1`,
    [Date.now() - keepMs],
  );
  const now = Date.now();
  const gaps = r.gaps ?? [];
  const start = Number(r.seen) + offlineAfter;
  if (r.monitored_since && start < now) gaps.push([start, null]);
  return {
    now,
    since: r.monitored_since ? Number(r.monitored_since) : null,
    gaps,
  };
}
async function enqueue(cmd) {
  return locked(async (c, r, now) => {
    if (!online(r)) return "Контроллер вне сети";
    const reason = commandError(cmd, r.snapshot);
    if (reason) return reason;
    if (
      (await c.query("SELECT id FROM commands WHERE id=$1", [cmd.id])).rowCount
    )
      return "Команда уже отправлена";
    await c.query(
      "UPDATE commands SET done=true WHERE NOT done AND expires<=$1",
      [now],
    );
    if (["stop", "measureStop"].includes(cmd.type))
      await c.query(
        "UPDATE commands SET done=true WHERE NOT done AND ($1='stop' OR body->>'type'<>'stop')",
        [cmd.type],
      );
    if (
      !(
        await c.query(
          "INSERT INTO commands(id,body,expires) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
          [cmd.id, cmd, now + 12000],
        )
      ).rowCount
    )
      return "Контроллер занят";
  });
}
const server = http.createServer(async (req, res) => {
  const send = (code, data) => {
    res.writeHead(code, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(data));
  };
  try {
    if (!equal(req.headers.authorization, "Bearer " + PANEL_KEY))
      return send(401, { error: "Unauthorized" });
    if (req.url === "/polivalka/uptime" && req.method === "GET")
      return send(200, await uptime());
    if (req.url === "/polivalka/state" && req.method === "GET")
      return send(200, await state());
    if (req.url !== "/polivalka/commands" || req.method !== "POST")
      return send(404, {});
    let raw = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 65536) return send(413, {});
    }
    const parsed = commandSchema.safeParse(JSON.parse(raw));
    if (!parsed.success)
      return send(400, { error: "Проверь параметры команды" });
    const error = await enqueue(parsed.data);
    if (error) return send(409, { error });
    send(202, { id: parsed.data.id });
  } catch (e) {
    send(e instanceof SyntaxError ? 400 : 503, { error: "Ошибка запроса" });
  }
});
const wss = new WebSocketServer({
  server,
  path: "/polivalka/device",
  maxPayload: 16384,
  perMessageDeflate: false,
});
wss.on("connection", (ws) => {
  let authorized = false,
    busy = false;
  ws.on("error", () => ws.terminate());
  const timer = setTimeout(() => ws.terminate(), 6000);
  ws.on("close", () => {
    clearTimeout(timer);
    if (active === ws) active = undefined;
  });
  ws.on("message", async (raw, binary) => {
    if (binary || busy) return ws.terminate();
    if (!authorized) {
      if (!equal(raw, DEVICE_TOKEN)) return ws.terminate();
      authorized = true;
      active?.terminate();
      active = ws;
      timer.refresh();
      return ws.send("ready");
    }
    busy = true;
    try {
      const reply = await sync(ws, packet.parse(JSON.parse(raw)));
      timer.refresh();
      ws.send(JSON.stringify(reply));
    } catch (e) {
      console.error("Device packet rejected", e.name);
      ws.terminate();
    } finally {
      busy = false;
    }
  });
});
server.listen(8080);
