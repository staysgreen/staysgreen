import fs from "node:fs/promises";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
// Playwright is optional: install it at the repo root before regenerating,
// or point PLAYWRIGHT_MODULE at an existing installation.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright");

const here = new URL(".", import.meta.url);
const mark = await fs.readFile(new URL("../logo-mark.svg", here), "utf8");
const inner = mark.replace(/<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");

const sizes = [16, 24, 32, 48, 64, 180, 512];
const browser = await chromium.launch({ args: ["--no-sandbox"] });
const page = await browser.newPage({ deviceScaleFactor: 1 });

for (const s of sizes) {
  await page.setViewportSize({ width: s, height: s });
  const html = `<!doctype html><html><body style="margin:0;background:transparent">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="${s}" height="${s}">${inner}</svg>
</body></html>`;
  await page.setContent(html, { waitUntil: "load" });
  await page.waitForTimeout(30);
  const name = s === 180 ? "apple-touch-icon.png" : s === 512 ? "icon-512.png" : `favicon-${s}.png`;
  await page.screenshot({
    path: new URL(name, here).pathname,
    omitBackground: true,
    clip: { x: 0, y: 0, width: s, height: s },
  });
}
await browser.close();

// favicon.ico with PNG payloads (16, 32, 48)
const icoSizes = [16, 32, 48];
const pngs = [];
for (const s of icoSizes) pngs.push({ s, buf: await fs.readFile(new URL(`favicon-${s}.png`, here)) });
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(pngs.length, 4);
let offset = 6 + 16 * pngs.length;
const entries = pngs.map(({ s, buf }) => {
  const e = Buffer.alloc(16);
  e.writeUInt8(s === 256 ? 0 : s, 0);
  e.writeUInt8(s === 256 ? 0 : s, 1);
  e.writeUInt8(0, 2);
  e.writeUInt8(0, 3);
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(buf.length, 8);
  e.writeUInt32LE(offset, 12);
  offset += buf.length;
  return e;
});
await fs.writeFile(new URL("favicon.ico", here), Buffer.concat([header, ...entries, ...pngs.map((p) => p.buf)]));
console.log("favicons written:", sizes.join(", "), "+ favicon.ico");
