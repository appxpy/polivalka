import { webkit, devices } from "playwright";
import assert from "node:assert/strict";
import { initial } from "../shared/initial.ts";
const browser = await webkit.launch();
try {
  const page = await browser.newPage(devices["iPhone 15 Pro"]);
  page.setDefaultTimeout(6500);
  let reads = 0,
    healthy = false;
  await page.route("**/api/**", async (route) => {
    assert.equal(route.request().method(), "GET");
    reads++;
    if (reads === 2) return;
    if (reads > 2 && !healthy)
      return route.fulfill({ status: 503, json: { error: "offline" } });
    const now = Date.now() - 15000;
    await route.fulfill({
      headers: { "X-Server-Time": String(now) },
      json: {
        ...initial(),
        online: true,
        lastSeen: now,
        channels: [
          { id: 0, name: "A", available: true, openUs: 1500, closedUs: 1920 },
        ],
      },
    });
  });
  await page.goto(process.env.BASE_URL || "http://127.0.0.1:5192");
  const status = page.locator(".pv-status");
  await status.filter({ hasText: "На связи" }).waitFor();
  await status.filter({ hasText: "Задержка сайта" }).waitFor();
  assert.ok(reads >= 3);
  const hide = (hidden) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, "hidden", {
        value: hidden,
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await hide(true);
  const before = reads;
  await page.waitForTimeout(2050);
  assert.equal(reads, before);
  healthy = true;
  await hide(false);
  await status.filter({ hasText: "На связи" }).waitFor({ timeout: 1200 });
  await page.waitForTimeout(2000);
  assert.equal(reads, before + 2);
  console.log("WebKit: skew, stalled fetch, retry, hide and resume passed");
} finally {
  await browser.close();
}
