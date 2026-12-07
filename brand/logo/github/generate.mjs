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

// GitHub crops avatars to a circle; keep the mark inside the inscribed circle.
const svg = (bg, ink, acc) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="512" height="512">
  <rect width="96" height="96" fill="${bg}"/>
  <g transform="translate(48 48) scale(0.66) translate(-48 -48)">
    ${inner.replaceAll("#0B0F0E", ink).replaceAll("#16A34A", acc)}
  </g>
</svg>`;

const inkTile = svg("#0B0F0E", "#F4F6F4", "#4ADE80");
const paperTile = svg("#FAFAF7", "#0B0F0E", "#16A34A");

const browser = await chromium.launch({ args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 });

for (const [name, markup] of [["gh-org-ink.png", inkTile], ["gh-org-paper.png", paperTile]]) {
  await page.setContent(`<!doctype html><body style="margin:0">${markup}</body>`, { waitUntil: "load" });
  await page.waitForTimeout(40);
  await page.screenshot({ path: new URL(name, here).pathname, clip: { x: 0, y: 0, width: 512, height: 512 } });
}

// preview: circular crops on GitHub light (#ffffff) and dark (#0d1117)
const b64 = (s) => Buffer.from(s).toString("base64");
const img = (src, size) => `<img src="data:image/svg+xml;base64,${b64(src)}" width="${size}" height="${size}" style="border-radius:50%;display:block">`;
const cell = (label, src) => `
  <div class="col">
    <div class="lab">${label}</div>
    ${[232, 96, 64, 32].map((s) => `<div class="row"><div class="lite">${img(src, s)}</div><div class="dark">${img(src, s)}</div></div>`).join("")}
  </div>`;

const preview = `<!doctype html><html><head><meta charset="utf-8"><style>
  @page{size:A4 landscape;margin:0}
  body{margin:0;background:#FAFAF7;font-family:Inter,Helvetica,Arial,sans-serif;color:#0B0F0E}
  .wrap{padding:14mm 16mm}
  header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:1px solid #E3E3DA;padding-bottom:4mm;margin-bottom:6mm}
  h1{font-size:24px;letter-spacing:-.03em;margin:0 0 2mm}
  .sub{font-size:11px;color:#6B716D;margin:0;max-width:150mm;line-height:1.5}
  .meta{font-family:ui-monospace,monospace;font-size:8.5px;letter-spacing:.12em;text-transform:uppercase;color:#8A908C;text-align:right;line-height:1.9}
  .cols{display:grid;grid-template-columns:1fr 1fr;gap:10mm}
  .col{display:flex;flex-direction:column;gap:4mm;align-items:flex-start}
  .lab{font-size:9px;letter-spacing:.14em;text-transform:uppercase;color:#6B716D}
  .row{display:flex;gap:4mm;align-items:center}
  .lite,.dark{border-radius:3mm;padding:4mm;display:flex;align-items:center;justify-content:center}
  .lite{background:#fff;border:1px solid #E3E3DA}
  .dark{background:#0d1117}
  footer{margin-top:6mm;font-family:ui-monospace,monospace;font-size:8px;letter-spacing:.1em;text-transform:uppercase;color:#8A908C;display:flex;justify-content:space-between}
</style></head><body><div class="wrap">
<header>
  <div><h1>GitHub organization avatar</h1>
  <p class="sub">GitHub masks avatars to a circle and shows them on white or #0d1117. The mark is inset to the inscribed circle so nothing is clipped. Rows: 232 / 96 / 64 / 32px.</p></div>
  <div class="meta">StaysGreen · Brand System<br>Avatar · December 2026</div>
</header>
<div class="cols">${cell("Ink tile", inkTile)}${cell("Paper tile", paperTile)}</div>
<footer><span>gh-org-ink.png · gh-org-paper.png (512×512)</span><span>staysgreen.com</span></footer>
</div></body></html>`;

const f = new URL("preview.html", here);
await fs.writeFile(f, preview);
const p2 = await browser.newPage({ viewport: { width: 1400, height: 950 }, deviceScaleFactor: 2 });
await p2.goto(pathToFileURL(f.pathname).href, { waitUntil: "load" });
await p2.evaluate(() => document.fonts.ready);
await p2.waitForTimeout(120);
await p2.screenshot({ path: new URL("preview.png", here).pathname, fullPage: true });

// the two production files: SVG sources too
await fs.writeFile(new URL("gh-org-ink.svg", here), inkTile);
await fs.writeFile(new URL("gh-org-paper.svg", here), paperTile);

await browser.close();
console.log("github avatar files written");
