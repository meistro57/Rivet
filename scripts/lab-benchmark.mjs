#!/usr/bin/env node
// filename: scripts/lab-benchmark.mjs
// Runs the Graphics Lab's own benchmark for every scene in headless Chromium and
// saves before-and-after pictures from the same camera, seed and clock.
//
// Needs Playwright (not a dependency of Rivet), like scripts/two-browser.mjs:
//   NODE_PATH=/path/to/node_modules node scripts/lab-benchmark.mjs --out docs/evidence/v0.10.0
// Headless runs use a software renderer. Compare its numbers with each other,
// never with a real graphics chip; for that, press Benchmark in /lab/.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { LAB_SHOTS } from "../js/cinematic-core.js";

const { chromium } = createRequire(import.meta.url)("playwright");
const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const option = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const OUT = resolve(option("out", "lab-results"));
const FRAMES = Number(option("frames", "12"));
const [WIDTH, HEIGHT] = option("size", "1280x720").split("x").map(Number);
mkdirSync(OUT, { recursive: true });

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const web = createServer((req, res) => {
  const file = resolve(ROOT, `.${decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/\/$/, "/index.html")}`);
  try {
    if (!file.startsWith(ROOT + sep)) throw new Error("outside");
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => web.listen(0, "127.0.0.1", r));
const url = (query) => `http://localhost:${web.address().port}/lab/?still=1&ratio=1&${query}`;

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const runs = [];
let failed = false;
for (const shot of LAB_SHOTS)
  for (const [view, tier] of [["classic", "high"], ["cinematic", "high"], ["cinematic", "medium"], ["cinematic", "low"]]) {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url(`shot=${shot.id}&view=${view}&tier=${tier}&t=${shot.storm ? 31.06 : 4}`));
    await page.waitForFunction(() => window.__LAB?.ready, null, { timeout: 240_000 });
    if (tier === "high") await page.screenshot({ path: join(OUT, `${shot.id}-${view}.jpg`), type: "jpeg", quality: 84 });
    if (view === "cinematic") {
      const report = await page.evaluate((n) => window.__LAB.benchmark(n), FRAMES);
      runs.push(report);
      const [classic, cinematic] = report.results;
      console.log(`${shot.id.padEnd(7)} ${tier.padEnd(7)} classic ${classic.median} ms, cinematic ${cinematic.median} ms, ${cinematic.calls} draws, ${cinematic.particles} particles, ${cinematic.bufferMB} MB`);
    }
    if (errors.length) {
      failed = true;
      console.error(shot.id, view, errors.join(" | "));
    }
    await page.close();
  }
await browser.close();
web.close();
writeFileSync(join(OUT, "benchmark.json"), `${JSON.stringify({ note: "Software renderer in headless Chromium. Relative cost only; not real graphics chip speed.", node: process.version, runs }, null, 2)}\n`);
process.exit(failed ? 1 : 0);
