#!/usr/bin/env node
// filename: scripts/benchmark.mjs
// Runs the fixed-camera browser benchmark through headless Chrome and writes
// JSON results. Requires google-chrome/chromium; no npm packages or build step.

import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFile, writeFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BENCH_SCENES, BENCH_PEERS, DEVICE_PROFILES } from "../bench/scenes.js";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const chrome = process.env.CHROME_BIN || "google-chrome";
const args = process.argv.slice(2);

function option(name, fallback = null) {
  const i = args.indexOf(`--${name}`);
  if (i >= 0 && args[i + 1]) return args[i + 1];
  const pref = `--${name}=`;
  const hit = args.find((a) => a.startsWith(pref));
  return hit ? hit.slice(pref.length) : fallback;
}
function flag(name) {
  return args.includes(`--${name}`);
}

const suite = option("suite", "core");
const out = resolve(option("out", join(root, "bench-results.json")));
const samples = Number(option("samples", "8"));
const width = Number(option("width", "1280"));
const height = Number(option("height", "720"));

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1");
    const path = normalize(decodeURIComponent(url.pathname)).replace(/^\/+/, "");
    if (path.split("/").some((part) => part === ".." || part.startsWith("."))) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    const file = resolve(root, path);
    if (!file.startsWith(root)) throw new Error("bad path");
    const info = await stat(file);
    if (!info.isFile()) throw new Error("not a file");
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404);
    res.end("not found");
  }
});
await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
const port = server.address().port;

function runChrome(query) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(
      chrome,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        "--enable-webgl",
        "--ignore-gpu-blocklist",
        `--window-size=${width},${height}`,
        "--hide-scrollbars",
        "--virtual-time-budget=30000",
        "--dump-dom",
        `http://127.0.0.1:${port}/bench/index.html?${query}`,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(`chrome exited ${code}: ${stderr.slice(-400)}`));
      const match = stdout.match(/<pre id="result">([\s\S]*?)<\/pre>/);
      if (!match) return reject(new Error(`benchmark result missing: ${stderr.slice(-400)}`));
      const text = match[1]
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, "&");
      try {
        resolveRun(JSON.parse(text));
      } catch (error) {
        reject(new Error(`bad benchmark JSON: ${error.message}: ${text.slice(0, 200)}`));
      }
    });
  });
}

const scenarios = [];
if (suite === "core") {
  for (const scene of BENCH_SCENES) {
    for (const peers of BENCH_PEERS) {
      scenarios.push({
        scene: scene.id,
        peers,
        ratio: 1,
        shadow: 2048,
        shadows: 1,
      });
    }
  }
} else if (suite === "devices") {
  const scene = option("scene", "square");
  const peers = Number(option("peers", "16"));
  for (const device of Object.values(DEVICE_PROFILES)) {
    scenarios.push({
      scene,
      peers,
      device: device.id,
      ratio: device.pixelRatio,
      shadow: device.shadowMapSize,
      shadows: 1,
    });
  }
} else if (suite === "single") {
  scenarios.push({
    scene: option("scene", "square"),
    peers: Number(option("peers", "16")),
    ratio: Number(option("ratio", "1")),
    shadow: Number(option("shadow", "2048")),
    shadows: flag("no-shadows") ? 0 : 1,
  });
} else {
  throw new Error(`unknown suite: ${suite}`);
}

const results = [];
for (const scenario of scenarios) {
  const search = new URLSearchParams({
    scene: scenario.scene,
    peers: String(scenario.peers),
    ratio: String(scenario.ratio),
    shadow: String(scenario.shadow),
    shadows: String(scenario.shadows),
    samples: String(samples),
  });
  if (scenario.device) search.set("device", scenario.device);
  process.stderr.write(`benchmark ${search.toString()}\n`);
  const result = await runChrome(search.toString());
  results.push(result);
}

server.close();
const payload = {
  suite,
  generatedBy: "scripts/benchmark.mjs",
  chrome,
  samples,
  results,
};
await writeFile(out, JSON.stringify(payload, null, 2) + "\n");
console.log(JSON.stringify(payload, null, 2));
