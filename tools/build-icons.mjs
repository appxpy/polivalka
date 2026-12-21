// Build opaque platform icons directly from the mark etched on the enclosures.
// Run with node tools/build-icons.mjs and librsvg's rsvg-convert on the PATH.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const mark = readFileSync("public/mark.svg", "utf8")
  .match(/<path [^>]*\/>/g)
  .join("");
for (const [file, size, width] of [
  ["apple-touch-icon", 180, 72],
  ["icons/app-192", 192, 72],
  ["icons/app-512", 512, 72],
  ["icons/maskable-512", 512, 65],
]) {
  const input = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
 <defs><linearGradient id="graphite" x2=".18" y2="1"><stop stop-color="#323530"/><stop offset="1" stop-color="#151614"/></linearGradient></defs>
 <rect width="100" height="100" fill="url(#graphite)"/>
 <g transform="translate(50 50) scale(${width / 24}) translate(-12 -5)">${mark}</g></svg>`;
  execFileSync(
    "rsvg-convert",
    [
      "--width",
      String(size),
      "--height",
      String(size),
      "--output",
      "public/" + file + ".png",
    ],
    { input },
  );
}
