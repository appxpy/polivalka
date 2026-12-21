import assert from "node:assert/strict";
import { once } from "node:events";
const base = "http://127.0.0.1:8080/polivalka/";
const ws = new WebSocket(base.replace("http:", "ws:") + "device");
const call = (cmd) =>
  fetch(base + (cmd ? "commands" : "state"), {
    method: cmd ? "POST" : "GET",
    headers: { Authorization: "Bearer " + process.env.PANEL_KEY },
    body: cmd ? JSON.stringify(cmd) : undefined,
  });
async function exchange(data) {
  const response = once(ws, "message", { signal: AbortSignal.timeout(3000) });
  ws.send(data);
  return (await response)[0].data;
}
await once(ws, "open");
try {
  assert.equal(await exchange(process.env.DEVICE_TOKEN), "ready");
  const uptime = async () =>
    (
      await fetch(base + "uptime", {
        headers: { Authorization: "Bearer " + process.env.PANEL_KEY },
      })
    ).json();
  assert.equal((await fetch(base + "uptime")).status, 401);
  assert.equal((await uptime()).since, null);
  const snapshot = {
    device: {
      phase: "idle",
      activeChannel: null,
      mode: null,
      pump: false,
      paused: false,
      empty: false,
      manualEmpty: false,
      sensor: false,
      clock: true,
      utcOffset: 180,
      queued: 0,
      msPerMl: null,
      remainingMs: null,
      measuredMs: null,
    },
    rules: [],
    channels: [
      { id: 0, available: true, name: "A", openUs: 1500, closedUs: 1920 },
    ],
    history: [],
  };
  const sync = async (result) =>
    JSON.parse(await exchange(JSON.stringify({ snapshot, result }))).command;
  assert.equal(await sync(), null);
  const baseline = await uptime();
  assert.ok(baseline.since > 0);
  assert.deepEqual(baseline.gaps, []);
  assert.equal((await fetch(base + "state")).status, 401);
  const cmd = { type: "timed", channel: 0, value: 2, id: "test1" };
  assert.equal((await call(cmd)).status, 202);
  assert.equal((await call(cmd)).status, 409);
  assert.deepEqual(await sync(), cmd);
  assert.equal(await sync(), null);
  assert.equal(await sync({ id: cmd.id, ok: true, message: "ok" }), null);
  assert.equal((await (await call()).json()).result.id, cmd.id);
  assert.equal((await call(cmd)).status, 409);
  assert.equal((await call({ ...cmd, id: "test2" })).status, 202);
  const stop = { type: "stop", channel: 0, id: "test3" };
  assert.equal((await call(stop)).status, 202);
  assert.deepEqual(await sync(), stop);
  console.log(
    "Isolated DB: authentication, delivery once, ack, deduplication, stop priority OK",
  );
} finally {
  ws.close();
}
