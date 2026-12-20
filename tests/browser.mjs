import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || undefined,
});
try {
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
    await page.goto(
      (process.env.BASE_URL || "http://127.0.0.1:5188") + "/#demo",
    );
    const button = (name) => page.getByRole("button", { name, exact: true });
    await button("B · Монстера").click();
    await page
      .getByRole("heading", { name: /Монстера/ })
      .first()
      .waitFor();
    await button("A · Фикус").click();
    for (const name of ["Мята", "Роза"]) {
      await button("Добавить растение").click();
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
      if (width < 761) await button("Меню").click();
      await button(name).click();
    }
    await visit("Настройки");
    await page.getByRole("heading", { name: "Логи" }).waitFor();
    assert(
      await page
        .getByRole("heading", { name: "Логи" })
        .evaluate(
          (h) =>
            h.clientHeight < parseFloat(getComputedStyle(h).lineHeight) * 1.5,
        ),
    );
    await page.getByLabel("Канал журнала").selectOption("0");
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
    console.log(width, "px · selection, add D/E, cap, run, stop and resume OK");
    await page.close();
  }
} finally {
  await browser.close();
}
