import { webkit, devices } from "playwright";
import assert from "node:assert/strict";
import { initial } from "../shared/initial.ts";
const browser = await webkit.launch();
try {
  {
    const page = await browser.newPage(devices["iPhone 15 Pro"]);
    page.setDefaultTimeout(6500);
    await page.goto(
      new URL("/sensors#demo", process.env.BASE_URL || "http://127.0.0.1:4173")
        .href,
    );
    await page.locator(".sn-air .sn-plot").waitFor();
    await page.evaluate(() => document.fonts.ready);
    const aboveDock = await page.evaluate(() => {
      const dock = document
        .querySelector(".pv-header nav")
        .getBoundingClientRect();
      const time = document
        .querySelector(".sn-ticks span:last-child")
        .getBoundingClientRect();
      return time.bottom < dock.top;
    });
    assert(aboveDock, "Shared timeline should fit above the phone dock");
    await page.locator(".sn-temp .sn-plot").tap();
    assert.equal(await page.locator(".sn-cross").count(), 3);
    assert.equal(await page.locator(".sn-tag").count(), 1);
    await page.getByRole("button", { name: "К последним" }).tap();
    assert.equal(await page.locator(".sn-cross").count(), 0);
    await page.close();
  }
  for (const mode of ["saved", "retry", "expired"]) {
    const page = await browser.newPage(devices["iPhone 15 Pro"]);
    page.setDefaultTimeout(5500);
    await page.addInitScript(() => {
      window.loginSeen = false;
      window.chartBounds = { overflow: 0, peak: 0 };
      function sample() {
        for (const bar of document.querySelectorAll(".pv-bars i")) {
          const plot = bar.parentElement.getBoundingClientRect();
          const rect = bar.getBoundingClientRect();
          const bounds = window.chartBounds;
          bounds.overflow = Math.max(
            bounds.overflow,
            plot.top - rect.top,
            rect.bottom - plot.bottom,
          );
          bounds.peak = Math.max(bounds.peak, rect.height);
        }
        requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
      new MutationObserver(() => {
        if (document.querySelector(".login")) window.loginSeen = true;
      }).observe(document, { childList: true, subtree: true });
    });
    let reads = 0,
      logins = 0;
    const { promise, resolve } = Promise.withResolvers();
    await page.route("**/api/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/login") {
        assert.equal(mode, "expired");
        logins++;
        return route.fulfill({ status: 204 });
      }
      assert.equal(path, "/api/state");
      assert.equal(route.request().method(), "GET");
      if (++reads === 1) {
        await promise;
        if (mode === "retry")
          return route.fulfill({ status: 503, json: { error: "offline" } });
        if (mode === "expired") return route.fulfill({ status: 401 });
      }
      return route.fulfill({
        json: {
          ...initial(),
          online: true,
          lastSeen: Date.now(),
          history: [{ at: Date.now(), channel: 0, ml: 150, text: "Полив" }],
          channels: [
            { id: 0, name: "A", available: true, openUs: 1500, closedUs: 1920 },
          ],
        },
      });
    });
    await page.goto(process.env.BASE_URL || "http://127.0.0.1:4173");
    await page.locator(".boot:visible").waitFor();
    assert.equal(await page.locator(".login").count(), 0);
    assert.equal(
      (await page.locator(".boot:visible img").boundingBox()).width,
      60,
    );
    resolve();
    if (mode === "retry") await page.getByText(/Пробуем снова/).waitFor();
    if (mode === "expired") {
      await page.locator(".login input").fill("mock");
      await page.getByRole("button", { name: "Войти" }).click();
    }
    await page.locator(".pv-status").waitFor();
    await page.waitForTimeout(500);
    const bounds = await page.evaluate(() => window.chartBounds);
    assert.ok(bounds.peak > 0, "expected a non-empty watering history");
    assert.ok(
      bounds.overflow < 1,
      "chart escaped its plot by " + bounds.overflow + "px",
    );
    assert.equal(
      await page.evaluate(() => window.loginSeen),
      mode === "expired",
    );
    assert.equal(await page.locator(".boot:visible").count(), 0);
    assert.equal(logins, mode === "expired" ? 1 : 0);
    assert.equal(reads, mode === "saved" ? 1 : 2);
    console.log("WebKit startup OK", mode);
    await page.close();
  }
} finally {
  await browser.close();
}
