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
    await page.getByRole("button", { name: "1 ч", exact: true }).tap();
    const plot = page.locator(".sn-temp .sn-plot");
    const markers = page.locator(".sn-dot, .sn-cross, .sn-tag");
    assert.equal(await markers.count(), 0);
    await plot.tap();
    assert.equal(await page.locator(".sn-dot").count(), 5);
    assert.equal(await page.locator(".sn-cross").count(), 5);
    assert.equal(await page.locator(".sn-tag").count(), 1);
    await page.locator(".sn-plant .sn-status").tap();
    assert.equal(await markers.count(), 0);
    await plot.tap();
    await page.getByRole("button", { name: "К последним" }).tap();
    assert.equal(await markers.count(), 0);
    const range = page.getByRole("button", { name: /Выбрать период/ });
    const calendar = page.getByRole("dialog", { name: "Выбор периода" });
    await range.tap();
    const from = calendar.getByLabel("Начало"),
      to = calendar.getByLabel("Конец");
    const yesterday = new Date(Date.now() - 48 * 3600000)
      .toISOString()
      .slice(0, 10);
    await from.fill(yesterday + "T11:20");
    await to.fill(yesterday + "T10:20");
    const apply = calendar.getByRole("button", { name: "Применить" });
    await apply.tap();
    await calendar.getByRole("alert").waitFor();
    await to.fill(yesterday + "T11:52");
    await apply.tap();
    assert.equal(await plot.getAttribute("aria-valuemax"), "32");
    const archive = page.url();
    await page.reload();
    assert.equal(await plot.getAttribute("aria-valuemax"), "32");
    assert.equal(await page.url(), archive);
    assert.match(await range.textContent(), /11:20–11:52/);
    await range.tap();
    await calendar.getByRole("button", { name: "За последние" }).tap();
    await calendar.getByLabel("Длительность").fill("45");
    await calendar.getByRole("button", { name: "Минуты" }).tap();
    await apply.tap();
    assert.equal(await plot.getAttribute("aria-valuemax"), "44");
    assert.match(page.url(), /from=now-45m&to=now#demo$/);
    await page.reload();
    assert.equal(await plot.getAttribute("aria-valuemax"), "44");
    await page.close();
  }
  {
    const page = await browser.newPage(devices["iPhone 15 Pro"]);
    page.setDefaultTimeout(6500);
    const minute = 60000;
    const now = Math.floor(Date.now() / minute) * minute;
    const readings = [30, 29, 2, 1, 0].map((ago) => ({
      at: now - ago * minute,
      soil: [ago === 1 ? null : 2200, null, null, null, null],
      temperature: 21,
      humidity: 40,
    }));
    await page.route("**/api/state", (route) =>
      route.fulfill({
        json: {
          ...initial(),
          channels: [
            {
              id: 0,
              name: "Фикус",
              available: true,
              openUs: 1500,
              closedUs: 1920,
            },
          ],
        },
      }),
    );
    await page.route("**/api/readings?*", (route) =>
      route.fulfill({
        json: {
          now: now + 30000,
          since: readings[0].at,
          readings,
        },
      }),
    );
    await page.goto(
      new URL("/sensors", process.env.BASE_URL || "http://127.0.0.1:4173").href,
    );
    const plot = page.locator(".sn-soil .sn-plot");
    assert.equal(await plot.getAttribute("aria-valuemax"), "1439");
    assert.equal(await page.locator(".sn-gaps").count(), 3);
    const gap = plot.locator(".sn-gaps");
    const extent = await gap.evaluate((path) => path.getBBox().width);
    assert(extent > 998 && extent < 1000);
    const firstX = await plot
      .locator("path[stroke]")
      .evaluate((line) => line.getPointAtLength(0).x);
    assert(Math.abs(firstX - (1000 * (1439 - 30)) / 1439) < 0.01);
    await plot.tap();
    assert.equal(await page.locator(".sn-dot").count(), 0);
    assert.match(await plot.getAttribute("aria-valuetext"), /Нет данных/);
    await plot.press("End");
    assert.equal(await page.locator(".sn-dot").count(), 3);
    await plot.press("ArrowLeft");
    assert.equal(await plot.locator(".sn-dot").count(), 0);
    assert.equal(await page.locator(".sn-dot").count(), 2);
    await page.locator(".sn-soil .sn-label").tap();
    assert.equal(await page.locator(".sn-cross, .sn-dot, .sn-tag").count(), 0);
    assert.equal(
      await page.locator(".sn-soil .sn-value").textContent(),
      "2200АЦП",
    );
    readings.push(
      ...[10, 20, 30].map((s) => ({
        ...readings.at(-1),
        at: now + s * 1000,
        stepSeconds: 10,
        soil: [2300 + s, null, null, null, null],
      })),
    );
    const refresh = page.getByRole("button", { name: "Обновить показания" });
    const refetched = page.waitForResponse((resp) =>
      resp.url().includes("readings?minutes=1440&step=10"),
    );
    await refresh.tap();
    await refetched;
    await page.locator('.sn-soil .sn-plot[aria-valuemax="8637"]').waitFor();
    await plot.press("End");
    assert.match(await plot.getAttribute("aria-valuetext"), /:30 · 2330/);
    await plot.press("ArrowLeft");
    assert.match(await plot.getAttribute("aria-valuetext"), /:20 · 2320/);
    await plot.press("ArrowLeft");
    await plot.press("ArrowLeft");
    await plot.press("ArrowLeft");
    assert.match(await plot.getAttribute("aria-valuetext"), /Нет данных/);
    await plot.press("ArrowRight");
    assert.match(await plot.getAttribute("aria-valuetext"), /:00 · 2200/);
    await page.close();
  }
  // The valve interlock must not hide a configured probe or change link status.
  {
    const page = await browser.newPage(devices["iPhone 15 Pro"]);
    page.setDefaultTimeout(6000);
    const now = Math.floor(Date.now() / 10000) * 10000;
    const state = initial();
    state.channels = [
      { id: 1, name: "Бонсай", available: false, openUs: 1500, closedUs: 1920 },
      { id: 0, name: "Фикус", available: true, openUs: 1500, closedUs: 1920 },
      { id: 4, name: "Мята", available: false, openUs: 1500, closedUs: 1920 },
    ];
    const commands = [];
    await page.route("**/api/**", (route) => {
      if (route.request().method() !== "GET") {
        commands.push(route.request().url());
        return route.abort();
      }
      if (route.request().url().endsWith("/api/uptime")) {
        return route.fulfill({ json: { now, since: now, gaps: [] } });
      }
      return route.fulfill({
        json: route.request().url().includes("/api/state")
          ? { ...state, online: true, lastSeen: Date.now() }
          : {
              now,
              since: now,
              step: 10,
              readings: [
                {
                  at: now,
                  stepSeconds: 10,
                  soil: [2013, 1874, null, null, 1650],
                  temperature: 22,
                  humidity: 41,
                },
              ],
            },
      });
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    await page.goto(process.env.BASE_URL || "http://127.0.0.1:4173");
    await button("B · Бонсай").tap();
    await page.locator(".pv-status").filter({ hasText: "На связи" }).waitFor();
    await page.locator(".sn-preview").filter({ hasText: "1874" }).waitFor();
    assert.equal(await button("Полить").count(), 0);
    await button("Все датчики").tap();
    await page.locator(".sn-soil .sn-value").first().waitFor();
    assert.deepEqual(
      await page.locator(".sn-soil .sn-value").allTextContents(),
      ["2013АЦП", "1874АЦП", "1650АЦП"],
    );
    await button("Расписание").tap();
    assert.equal(await button("Добавить полив").count(), 0);
    await button("Настройки").tap();
    assert.equal(await button("Настроить положения").count(), 0);
    await button("Обзор").tap();
    await button("A · Фикус").tap();
    assert.equal(await button("Полить").isEnabled(), true);
    assert.deepEqual(commands, []);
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
