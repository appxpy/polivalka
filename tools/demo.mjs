import { chromium } from "playwright";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const frames = await mkdtemp(join(tmpdir(), "polivalka-"));
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN,
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    colorScheme: "light",
    viewport: { width: 1320, height: 780 },
  });
  await page.route("**/api/**", (route) => route.abort());
  await page.goto("http://127.0.0.1:5197/#demo");
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click({ timeout: 5000 });
  await page.waitForSelector("h1");
  await page.evaluate(() => document.fonts.ready);
  let i = 0;
  async function capture(n) {
    for (let j = 0; j < n; j++) {
      const t = Date.now();
      await page.screenshot({
        path: join(frames, String(i++).padStart(3, "0") + ".png"),
      });
      await page.waitForTimeout(Math.max(0, 83 - (Date.now() - t)));
    }
  }
  await capture(20);
  await page.locator(".pv-sign").hover();
  await capture(10);
  await click("B · Монстера");
  await capture(16);
  await page.getByLabel("Тема оформления").selectOption("dark");
  await page.mouse.move(270, 480);
  await capture(14);
  await click("Расписание");
  await capture(18);
  await click("Система");
  await page.waitForTimeout(900);
  await capture(10);
  await page.mouse.move(780, 420);
  await page.mouse.down();
  for (let j = 1; j <= 24; j++) {
    await page.mouse.move(780 - 125 * (1 - Math.cos((Math.PI * j) / 24)), 420);
    await capture(1);
  }
  await page.mouse.up();
  await capture(8);
  execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-y",
    "-framerate",
    "12",
    "-i",
    join(frames, "%03d.png"),
    "-vf",
    "scale=920:-2:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle",
    "-loop",
    "0",
    "docs/overview.gif",
  ]);
} finally {
  await browser.close();
  await rm(frames, { recursive: true, force: true });
}
