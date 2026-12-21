import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || undefined,
});
try {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(4000);
  const t = Date.now();
  await page.clock.install({ time: new Date(t) });
  await page.clock.pauseAt(new Date(t + 1000));
  let seen = t + 1000,
    online = false;
  await page.route("**/api/**", (route) => {
    assert.equal(route.request().method(), "GET");
    return route.fulfill({
      json: {
        online,
        lastSeen: seen,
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
        channels: [
          { id: 0, name: "A", available: true, openUs: 1500, closedUs: 1920 },
        ],
        rules: [],
        pending: null,
        result: null,
        history: [],
      },
    });
  });
  await page.goto(process.env.BASE_URL || "http://127.0.0.1:4173");
  const water = page.getByRole("button", { name: "Полить", exact: true });
  await water.waitFor();
  for (const [ms, enabled, label] of [
    [40000, true, "Переподключение"],
    [59999, true, "Переподключение"],
    [60000, false, "Нет связи"],
    [64000, true, "На связи"],
  ]) {
    if (ms === 64000) {
      online = true;
      seen = t + 1 + ms;
    }
    await page.clock.fastForward(
      ms - ((await page.evaluate(() => Date.now())) - t - 1000),
    );
    await page.locator(".pv-status").filter({ hasText: label }).waitFor();
    assert.equal(await water.isEnabled(), enabled);
    console.log(ms, label, enabled);
  }
} finally {
  await browser.close();
}
