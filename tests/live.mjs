// Read-only smoke test. Never send /commands or impersonate the controller.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
const origin = "https://polivalka.appxpy.com";
const key = readFileSync(
  homedir() + "/.config/polivalka/owner-key.txt",
  "utf8",
).trim();
const state = async (cookie = "") =>
  fetch(origin + "/api/state", {
    headers: { cookie },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
assert.equal((await state()).status, 401);
const login = await fetch(origin + "/api/login", {
  method: "POST",
  headers: { origin, Authorization: "Bearer " + key },
  redirect: "error",
});
assert.equal(login.status, 204);
const cookie = login.headers.get("set-cookie").split(";")[0];
try {
  let first = null;
  const deadline = Date.now() + 22000;
  let ticks = 0;
  while (Date.now() < deadline) {
    const response = await state(cookie);
    assert.equal(response.status, 200);
    const s = await response.json();
    if (s.online && s.lastSeen && s.lastSeen !== first) {
      first = s.lastSeen;
      console.log(
        "heartbeat",
        new Date(s.lastSeen).toISOString(),
        "phase",
        s.device.phase,
        "pump",
        s.device.pump,
        "pingMs",
        s.device.pingMs,
      );
      if (++ticks === 3) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1100));
  }
  assert.equal(ticks, 3, "Expected three distinct live ESP32 snapshots");
} finally {
  const logout = await fetch(origin + "/api/logout", {
    method: "POST",
    headers: { origin, cookie },
    redirect: "error",
  });
  assert.equal(logout.status, 204);
  assert.equal((await state(cookie)).status, 401);
}
