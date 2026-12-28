import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || undefined,
});
try {
  const cold = await browser.newPage({ colorScheme: "dark" });
  const photo = Promise.withResolvers();
  await cold.route("**/ficus-card.webp", async (route) => {
    await photo.promise;
    await route.continue();
  });
  await cold.goto(
    new URL("/#demo", process.env.BASE_URL || "http://127.0.0.1:4173").href,
    { waitUntil: "domcontentloaded" },
  );
  await cold.locator("[data-entrance=loading] .pv-plant-name").waitFor({
    state: "attached",
  });
  assert(await cold.locator(".boot").isVisible());
  assert.equal(
    await cold
      .locator(".pv-plant-name")
      .evaluate((name) => name.getAnimations().length),
    0,
  );
  await cold.evaluate(() => {
    window.lensStates = new Set();
    function sample() {
      const lens = document.querySelector(
        "[data-entrance=ready] .pv-legend .pv-lens",
      );
      if (lens)
        window.lensStates.add(
          [lens.dataset.render, getComputedStyle(lens).opacity].join(":"),
        );
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  photo.resolve();
  await cold.locator("[data-entrance=ready] .pv-plant-name").waitFor();
  assert.equal(
    await cold
      .locator(".pv-legend")
      .evaluate(
        (legend) =>
          legend
            .getAnimations({ subtree: true })
            .filter((animation) => animation instanceof CSSAnimation).length,
      ),
    0,
  );
  await cold.locator(".pv-plant-name").evaluate(async (name) => {
    await Promise.all(name.getAnimations().map((a) => a.finished));
    await new Promise(requestAnimationFrame);
  });
  // The lens must not switch from native blur to GLSL when the title settles.
  assert.equal(await cold.evaluate(() => window.lensStates.size), 1);
  await cold.close();

  for (const width of [320, 390, 1320]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      reducedMotion: "reduce",
    });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => {
      if (r.url().includes("/api/")) errors.push("Demo attempted API request");
    });
    if (width === 320) {
      await page.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...options) {
          return type === "webgl2"
            ? null
            : getContext.call(this, type, ...options);
        };
      });
    }
    await page.goto(
      new URL("/#demo", process.env.BASE_URL || "http://127.0.0.1:4173").href,
    );
    const button = (name) => page.getByRole("button", { name, exact: true });
    await page.locator(".pv-brand").waitFor();
    const picker = page.getByRole("group", { name: "Тема оформления" });
    const theme = () => page.locator("html").getAttribute("data-theme");
    await button("Тёмная").click();
    await page.reload();
    assert.equal(await picker.getAttribute("data-mode"), "dark");
    assert.equal(await theme(), "dark");
    if (width === 320)
      assert.equal(await page.locator(".pv-lens[data-render]").count(), 0);
    if (width === 1320) {
      const hasGPU = await page.evaluate(
        () => !!document.createElement("canvas").getContext("webgl2"),
      );
      if (hasGPU) {
        const lens = page.locator(".pv-legend .pv-lens[data-render=glsl]");
        await lens.waitFor();
        assert.ok(
          await lens.evaluate((canvas) => {
            const gl = canvas.getContext("webgl2");
            return gl && !gl.isContextLost() && gl.getError() === gl.NO_ERROR;
          }),
        );
      }
    }
    await page.emulateMedia({ colorScheme: "light" });
    assert.equal(await theme(), "dark");
    await button("Как в системе").click();
    assert.equal(await theme(), "light");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.locator('html[data-theme="dark"]').waitFor();
    await button("Светлая").click();
    assert.equal(await theme(), "light");
    assert.equal(await page.locator(".pv-plant-name span").count(), 0);
    if (width === 1320) {
      // Change OS preference with the UI mounted, then interrupt the timeline.
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.waitForFunction(
        () => document.querySelector(".pv-plant-name")?.getAnimations().length,
      );
      await button("B · Монстера").click();
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.waitForFunction(
        () =>
          document.querySelector(".pv-plant-name")?.getAnimations().length ===
          0,
      );
      assert.equal(
        await page.locator(".pv-plant-name").textContent(),
        "Монстера",
      );
      await button("A · Фикус").click();
    }
    await button("B · Монстера").click();
    await page
      .getByRole("heading", { name: /Монстера/ })
      .first()
      .waitFor();
    await button("A · Фикус").click();
    for (const name of ["Мята", "Роза"]) {
      await button("Добавить растение").click();
      const slot = page.getByRole("combobox", { name: "Свободный канал" });
      await slot.click();
      await page.getByRole("listbox").waitFor();
      await slot.press("Escape");
      await page.getByRole("listbox").waitFor({ state: "hidden" });
      await page.getByPlaceholder("Например, Фикус").fill(name);
      await button("Добавить").click();
      await page.locator("h1").filter({ hasText: name }).waitFor();
    }
    assert.equal(await button("Добавить растение").count(), 0);
    await button("Полить").click();
    await button("Начать полив").click();
    await button("Стоп и пауза").click();
    await button("Снять паузу").first().click();
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    async function visit(name) {
      await button(name).click();
    }
    await visit("Датчики");
    const soil = page.locator(".sn-soil[data-channel='0']");
    await soil.getByText("Грунт · Фикус").waitFor();
    assert.equal(await page.locator(".sn-soil").count(), 5);
    assert.equal(await page.locator(".sn-soil .sn-curve").count(), 3);
    assert.equal(await page.locator(".sn-soil .sn-missing").count(), 2);
    assert.equal(await page.locator(".sn-summary tbody tr").count(), 7);
    assert.equal(
      await page.getByRole("combobox", { name: "Растение" }).count(),
      0,
    );
    await button("30 дн").click();
    const plot = soil.getByRole("slider");
    await plot.press("ArrowLeft");
    assert.equal(await page.locator(".sn-cross").count(), 5);
    await plot.press("Escape");
    assert.equal(await page.locator(".sn-cross").count(), 0);
    await plot.press("End");
    assert.equal(await page.locator(".sn-dot").count(), 5);
    await soil.locator(".sn-label").click();
    assert.equal(await page.locator(".sn-dot, .sn-tag, .sn-cross").count(), 0);
    await button("Раньше").click();
    await page.locator(".sn-status").filter({ hasText: "Архив" }).waitFor();
    assert.equal(await plot.getAttribute("aria-valuemax"), "43199");
    await plot.press("Home");
    assert.match(await plot.getAttribute("aria-valuetext"), /Нет данных/);
    await button("К последним").click();
    await button("1 ч").click();
    const bounds = await plot.boundingBox();
    await page.mouse.move(bounds.x + bounds.width * 0.75, bounds.y + 15);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width * 0.25, bounds.y + 15, {
      steps: 5,
    });
    assert.equal(await page.locator(".sn-brush").count(), 5);
    await page.mouse.up();
    await button("Вернуть период").waitFor();
    assert(Number(await plot.getAttribute("aria-valuemax")) < 59);
    await button("Вернуть период").click();
    assert.equal(await plot.getAttribute("aria-valuemax"), "59");
    await page.locator(".sn-log summary").click();
    assert.equal(await page.locator(".sn-log tbody tr").count(), 10);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.equal(await page.locator(".sn-log th").count(), 8);
    await page.locator(".sn-log th").filter({ hasText: "E · Роза" }).waitFor();
    await visit("Расписание");
    await button("Добавить полив").click();
    const modal = page.getByRole("dialog");
    await modal.locator('input[type="time"]').fill("12:34");
    await button("100 мл").click();
    assert.equal(await button("100 мл").getAttribute("aria-pressed"), "true");
    await button("Сохранить").click();
    const toggle = page.getByRole("switch", { name: "Полив 12:34" });
    await toggle.click();
    assert.equal(await toggle.getAttribute("aria-checked"), "false");
    await button("Удалить полив").click();
    await button("Удалить").click();
    await toggle.waitFor({ state: "detached" });

    await visit("Настройки");
    await button("Ввести импульсы").click();
    await modal.getByLabel("Закрытие, мкс").fill("1500");
    await button("Сохранить").click();
    await modal.getByRole("alert").waitFor();
    await button("Скрыть ошибку").click();
    assert.equal(await modal.getByRole("alert").count(), 0);
    assert.equal(await modal.getByLabel("Закрытие, мкс").inputValue(), "1500");
    await page.keyboard.press("Escape");
    await button("Настроить положения").click();
    await button("Начать настройку").click();
    await button("Закрыть · 1920").click();
    await page.getByRole("combobox", { name: "Шаг регулировки" }).click();
    await page.getByRole("option", { name: "20 мкс" }).click();
    await button("Уменьшить импульс").click();
    assert.equal(
      await button("Закрыть · 1900").getAttribute("aria-pressed"),
      "true",
    );
    await button("Отмена").click();
    await page.getByText("1500 / 1920 мкс", { exact: false }).waitFor();
    await page.getByRole("heading", { name: "Логи" }).waitFor();
    assert(
      await page
        .getByRole("heading", { name: "Логи" })
        .evaluate(
          (h) =>
            h.clientHeight < parseFloat(getComputedStyle(h).lineHeight) * 1.5,
        ),
    );
    const logs = page.getByRole("combobox", { name: "Канал журнала" });
    await logs.click();
    await logs.press("ArrowDown");
    await logs.press("Enter");
    assert.equal(await logs.textContent(), "Канал A");
    await visit("Система");
    await button("Показания").click();
    assert.equal(await page.locator(".pv-drive:visible").count(), 5);
    await page.keyboard.press("Escape");
    assert.match(page.url(), /system#demo$/);
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.deepEqual(errors, []);
    console.log(
      width,
      "px · plants, watering, schedules, valve drafts and 3D OK",
    );
    await page.close();
  }
} finally {
  await browser.close();
}
