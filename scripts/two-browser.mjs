#!/usr/bin/env node
// filename: scripts/two-browser.mjs
// Plays Rivet with two real browsers joined over WebRTC and checks what each
// one sees. Everything runs on this machine: the real auth and world service
// with a mock Discord, a tiny matchmaking relay, and fake microphones that
// beep. It never contacts the live town, and config.js is read, not changed.
//
// Needs Node 20+, plus Playwright (with Chromium) and ws from npm. Neither is a
// dependency of Rivet, so install them anywhere and point NODE_PATH at them:
//   NODE_PATH=/path/to/node_modules node scripts/two-browser.mjs --out evidence

import { createHash, createPrivateKey } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestContext } from "../server/test/helpers.js";
import { createAgentSession, generatePlayerKey } from "../js/discord-auth.js";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const { WebSocketServer } = require("ws");

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const arg = process.argv.indexOf("--out");
const OUT = arg > 0 ? resolve(process.argv[arg + 1]) : null;
if (OUT) mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const configHash = () => createHash("sha256").update(readFileSync(join(ROOT, "config.js"))).digest("hex");
const liveConfigBefore = configHash();

const results = [];
function check(name, pass, detail = "") {
  results.push({ name, pass: Boolean(pass), detail: String(detail) });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail === "" ? "" : `  [${detail}]`}`);
}

// ---------- Local services ----------

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const web = createServer((req, res) => {
  const file = resolve(ROOT, `.${decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/\/$/, "/index.html")}`);
  try {
    if (!file.startsWith(ROOT + sep)) throw new Error("outside");
    const body = readFileSync(file);
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => web.listen(0, "127.0.0.1", r));
const ORIGIN = `http://localhost:${web.address().port}`;

// Just enough of a Nostr relay to introduce two browsers.
const relay = new WebSocketServer({ port: 0, host: "127.0.0.1" });
await new Promise((r) => relay.on("listening", r));
const subs = new Map();
const wants = (f, e) => (!f.kinds || f.kinds.includes(e.kind)) && (!f.since || e.created_at >= f.since) && Object.entries(f).every(([k, v]) => k[0] !== "#" || e.tags.some((t) => t[0] === k.slice(1) && v.includes(t[1])));
relay.on("connection", (socket) => {
  const mine = new Map();
  subs.set(socket, mine);
  socket.on("close", () => subs.delete(socket));
  socket.on("message", (raw) => {
    const [type, a, ...rest] = JSON.parse(raw);
    if (type === "REQ") {
      mine.set(a, rest);
      socket.send(JSON.stringify(["EOSE", a]));
    } else if (type === "CLOSE") mine.delete(a);
    else if (type === "EVENT") {
      socket.send(JSON.stringify(["OK", a.id, true, ""]));
      for (const [s, all] of subs) for (const [id, filters] of all) if (filters.some((f) => wants(f, a))) s.send(JSON.stringify(["EVENT", id, a]));
    }
  });
});

let clockOffset = 0;
const dir = mkdtempSync(join(tmpdir(), "rivet-e2e-"));
const ctx = await createTestContext(
  { ALLOWED_RETURN_URLS: `${ORIGIN}/`, DEPLOYMENT_PROFILE: "test", WORLD_STATE_ENABLED: "true", WORLD_STATE_FILE: join(dir, "world.json"), WORLD_MINING_ENABLED: "true", WORLD_MINING_STRIKE_COOLDOWN_MS: "500", WORLD_BLAST_PIT_ENABLED: "true", WORLD_BLAST_PIT_COOLDOWN_MS: "1000", AGENTS_ENABLED: "true", AGENTS_FILE: join(dir, "agents.json"), RATE_LIMIT_MAX: "1000" },
  { clock: () => Date.now() + clockOffset },
);

async function login(code) {
  const key = await generatePlayerKey();
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(key.secret, "base64url")]);
  const client = { publicKeyRaw: key.publicKey, privateKey: createPrivateKey({ key: der, format: "der", type: "pkcs8" }) };
  const start = await ctx.startOAuth({ playerPublicKey: key.publicKey, returnUrl: `${ORIGIN}/` });
  const cb = await ctx.callback({ state: start.state, cookie: start.cookie, code });
  const { data } = await ctx.exchange(ctx.parseFragment(cb.location).fragment.get("rivet_auth"), client, { origin: ORIGIN });
  return { discord: { secret: key.secret, publicKey: key.publicKey, refreshToken: data.refreshToken, resident: data.resident } };
}

const issuerKey = JSON.stringify(await (await ctx.authFetch("/auth/keys")).json()).match(/"([\w-]{43})"/)[1];
const agentAuth = {
  AUTH_BASE_URL: ctx.authServer.url,
  ISSUER: ctx.config.issuer,
  AUDIENCE: ctx.config.audience,
  ISSUER_KEY_ID: ctx.config.signingKeyId,
  ISSUER_PUBLIC_KEY: issuerKey,
  RETURN_URL: `${ORIGIN}/`,
};
const agentSecret = ctx.service.agents.create({
  id: "grommet",
  displayName: "Grommet",
  capabilities: ["look", "self", "map", "walk_to", "stop", "wave", "say", "jump", "interact"],
}).secret;

async function agentLogin() {
  const key = await generatePlayerKey();
  const session = await createAgentSession({
    auth: agentAuth,
    agentId: "grommet",
    agentSecret,
    secret: key.secret,
    publicKey: key.publicKey,
  });
  return {
    discord: {
      secret: key.secret,
      publicKey: key.publicKey,
      refreshToken: session.refreshToken,
      resident: session.resident,
    },
  };
}
const testConfig = `export default ${JSON.stringify({
  ENVIRONMENT: "test", TOWN_NAME: "Rivet E2E", FOUNDER: "", APP_ID: "rivet-e2e", MAX_GENERATIONS: 6, INVITE_DAYS: 14, MAX_PLAYERS: 16, TURN_SERVERS: [],
  RELAYS: [`ws://127.0.0.1:${relay.address().port}`], WORLD: { ENABLED: true }, FEATURES: { CAVERN: true, RACES: true, VOICE: true, MINING: true, CINEMATIC: true, VORTEX_LAB: true, BLAST_PIT: true }, WORKS: { ENABLED: false }, HIVE_LIBRARY: { ENABLED: false, MEDIA_ORIGINS: [] },
  DISCORD_AUTH: { ENABLED: true, AUTH_BASE_URL: ctx.authServer.url, ISSUER: ctx.config.issuer, AUDIENCE: ctx.config.audience, ISSUER_KEY_ID: ctx.config.signingKeyId, ISSUER_PUBLIC_KEY: issuerKey, RETURN_URL: `${ORIGIN}/` },
})};`;
const hook = `
window.E2E = { get avatar() { return avatar; }, player, puzzle, race, voice, others, save, board, sound, hatchAvailable, handleNearbyInteraction, showPanel, renderer, takeHeart,
  get net() { return net; }, get worldState() { return worldState; }, get agent() { return agentController; }, get world() { return world; }, worldClient, leaveCavern, finishRace, nearbyPrompt, calmEffects,
  get mineView() { return mineView; }, setRenderer, applyQuality, scene, vortex, vortexView, pitField, pitView, pitTimeline, get aim() { return aim; }, openDesk, closeDesk, get deskOpen() { return deskOpen; }, get cine() { return cine; }, get cineGuard() { return cineGuard; }, get discordSession() { return discordSession; }, get shake() { return shake; }, mineSpots: { VEINS: (await import("./mine-core.js")).VEINS, SEALS } };`;

const errors = [];
async function open(name, saved, { phone = false, clock = false, world = true } = {}) {
  const browser = await chromium.launch({
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--disable-features=WebRtcHideLocalIpsWithMdns"],
  });
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 960, height: 540 }, hasTouch: phone, isMobile: phone });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  await page.route("**/config.js", (r) => r.fulfill({ body: world ? testConfig : testConfig.replace('"WORLD":{"ENABLED":true}', '"WORLD":{"ENABLED":false}'), contentType: "text/javascript" }));
  await page.route("**/js/main.js", (r) => r.fulfill({ body: readFileSync(join(ROOT, "js/main.js"), "utf8") + hook, contentType: "text/javascript" }));
  if (clock) await page.clock.install();
  await page.addInitScript((data) => {
    if (!localStorage.getItem("rivet:/")) localStorage.setItem("rivet:/", data);
    window.micRequests = 0;
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c) => (window.micRequests++, real(c));
  }, JSON.stringify(saved));
  await page.goto(`${ORIGIN}/`);
  await page.getByRole("button", { name: "Enter the town" }).click({ timeout: 60_000 });
  await page.waitForFunction(() => window.E2E && !document.getElementById("hud").hidden, null, { timeout: 60_000 });
  await page.evaluate(() => E2E.renderer.setPixelRatio(0.4));
  return { name, browser, page };
}

const at = (p, x, y, z, yaw = Math.PI) => p.page.evaluate(([x, y, z, yaw]) => E2E.player.teleport(x, y, z, yaw), [x, y, z, yaw]);
const under = (p, x, z, yaw) => at(p, 3.4 + x, -39.8, -34.2 + z, yaw);
const use = (p) => p.page.evaluate(() => E2E.handleNearbyInteraction());
const shot = (p, name) => OUT && p.page.screenshot({ path: join(OUT, `${name}.png`) });
const until = async (fn, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await fn()) return true;
  return false;
};

/** Loudest sample heard from the other player, after the distance fade. */
const heard = (p, ms = 1800) => p.page.evaluate(async (ms) => {
  const peer = [...E2E.voice.peers.values()][0];
  if (!peer?.audio) return 0;
  const ctx = E2E.sound.audioContext();
  const meter = ctx.createAnalyser();
  peer.audio.gain.connect(meter);
  const buf = new Float32Array(meter.fftSize);
  let max = 0;
  for (const end = performance.now() + ms; performance.now() < end; await new Promise((r) => setTimeout(r, 15))) {
    meter.getFloatTimeDomainData(buf);
    for (const v of buf) max = Math.max(max, Math.abs(v));
  }
  return max;
}, ms);
/** Audio packets that actually left this browser in `ms`. */
const packetsSent = (p, ms = 2000) => p.page.evaluate(async (ms) => {
  const count = async () => {
    let n = 0;
    for (const { connection } of Object.values(E2E.net.room.getPeers())) for (const s of (await connection.getStats()).values()) if (s.type === "outbound-rtp" && s.kind === "audio") n += s.packetsSent;
    return n;
  };
  const before = await count();
  await new Promise((r) => setTimeout(r, ms));
  return (await count()) - before;
}, ms);

let a, b, sleeper, agentBrowser, mineGrommet;
try {
  // ---------- Together in town ----------
  [a, b] = [await open("Alice", await login("allowed-code")), await open("Bob", await login("bob-code"), { phone: true })];
  const met = await until(async () => (await a.page.evaluate(() => E2E.others.size)) === 1 && (await b.page.evaluate(() => E2E.others.size)) === 1, 60_000);
  check("Two browsers sign in through the auth service and meet over WebRTC", met);
  if (!met) throw new Error("the browsers never met");
  check("The test deployment shows its TEST badge", await a.page.isVisible("#environment"), await a.page.innerText("#environment"));
  check("The world service is reachable from the game", await until(() => a.page.evaluate(() => E2E.worldState?.ok === true)));

  // ---------- Classic and Cinematic in the same town ----------
  const classicTown = await a.page.evaluate(() => E2E.scene.children.filter((o) => o.isMesh).map((o) => o.material.uuid).join());
  for (const p of [a, b]) await at(p, p === a ? -1.2 : 1.2, 0.2, 21, Math.PI);
  await sleep(800);
  await shot(a, "classic-desktop");
  const cineOn = (p) => p.page.evaluate(() => {
    E2E.setRenderer("cinematic");
    if (E2E.cineGuard) E2E.cineGuard.gaveUp = true; // software rendering is slow; the step-down rules have their own tests
    return Boolean(E2E.cine);
  });
  check("Cinematic starts on a phone, touch screen and all", await cineOn(b), await b.page.evaluate(() => JSON.stringify(E2E.cine?.info())));
  await sleep(2500);
  check("One Cinematic and one Classic player share the town and see each other", (await a.page.evaluate(() => !E2E.cine && [...E2E.others.values()][0]?.avatar.root.visible)) && (await b.page.evaluate(() => E2E.cine && [...E2E.others.values()][0]?.avatar.root.visible)));
  await shot(b, "cinematic-phone");
  const where = await a.page.evaluate(() => ({ x: E2E.player.pos.x, z: E2E.player.pos.z, yaw: E2E.player.cam.yaw, jti: E2E.discordSession.payload.jti, peers: E2E.others.size }));
  let switched = true;
  for (let i = 0; i < 4; i++) {
    switched &&= await cineOn(a);
    await sleep(700);
    if (i === 3) {
      await sleep(1500);
      await shot(a, "cinematic-desktop");
    }
    await a.page.evaluate(() => E2E.setRenderer("classic"));
    await sleep(300);
  }
  const after = await a.page.evaluate(() => ({ x: E2E.player.pos.x, z: E2E.player.pos.z, yaw: E2E.player.cam.yaw, jti: E2E.discordSession.payload.jti, peers: E2E.others.size }));
  check("Switching back and forth keeps your place, your sign-in and your company", switched && JSON.stringify(after) === JSON.stringify(where));
  check("Classic comes back exactly as it was, with nothing left behind", (await a.page.evaluate(() => E2E.scene.children.filter((o) => o.isMesh).map((o) => o.material.uuid).join())) === classicTown && (await a.page.evaluate(() => !E2E.scene.environment && !E2E.scene.getObjectByName("cinematic-weather") && E2E.renderer.info.autoReset)));
  await cineOn(a);
  await sleep(500);
  const survived = await a.page.evaluate(async () => {
    const lose = E2E.renderer.getContext().getExtension("WEBGL_lose_context");
    lose.loseContext();
    await new Promise((r) => setTimeout(r, 500));
    const fellBack = !E2E.cine;
    lose.restoreContext();
    await new Promise((r) => setTimeout(r, 1500));
    return { fellBack, told: document.getElementById("toasts").textContent.includes("Classic"), peers: E2E.others.size, calls: E2E.renderer.info.render.calls };
  });
  check("Losing the graphics chip drops to Classic, says so and keeps you in town", survived.fellBack && survived.told && survived.peers === 1 && survived.calls > 10, JSON.stringify(survived));
  // Break one drawing step, one resize and one change of detail, as a flaky graphics chip might.
  const lights = () => a.page.evaluate(() => JSON.stringify([E2E.scene.fog.near, E2E.scene.fog.far, E2E.renderer.toneMapping, E2E.renderer.autoClear, E2E.renderer.info.autoReset, Boolean(E2E.scene.environment), E2E.scene.children.filter((o) => o.isMesh).map((o) => o.material.uuid)]));
  const wholeTown = await lights();
  const broke = {};
  for (const [name, breakIt] of [
    ["drawing", () => { const { render } = E2E.renderer; let n = 0; E2E.renderer.render = function (...args) { if (++n === 4) { E2E.renderer.render = render; throw new Error("injected"); } return render.apply(this, args); }; }],
    ["resizing", () => { const { resize } = E2E.cine; E2E.cine.resize = () => { E2E.cine.resize = resize; throw new Error("injected"); }; dispatchEvent(new Event("resize")); }],
    ["changing detail", () => { E2E.cine.setTier = () => { throw new Error("injected"); }; E2E.applyQuality("low"); }],
  ]) {
    await cineOn(a);
    await sleep(400);
    await a.page.evaluate(() => document.getElementById("toasts").replaceChildren());
    await a.page.evaluate(`(${breakIt})()`);
    await sleep(700);
    const told = await a.page.evaluate(() => !E2E.cine && document.getElementById("toasts").textContent.includes("on Classic now"));
    broke[name] = told && (await lights()) === wholeTown && (await a.page.evaluate(() => E2E.others.size)) === 1;
    if (name === "changing detail") await a.page.evaluate(() => { E2E.applyQuality("auto"); E2E.renderer.setPixelRatio(0.4); });
  }
  check("A failure while drawing, resizing or changing detail lands on an untouched Classic", Object.values(broke).every(Boolean), JSON.stringify(broke));
  check("The choice is saved on this browser", (await b.page.evaluate(() => JSON.parse(localStorage.getItem("rivet:/")).renderer)) === "cinematic");
  await a.page.evaluate(() => { E2E.setRenderer("classic"); document.getElementById("toasts").replaceChildren(); });

  // ---------- Ohm's Vortex Lab ----------
  const labStand = [-78.6 + 8 * Math.SQRT1_2, -78.6 + 8 * Math.SQRT1_2];
  const controls = (p) => p.page.evaluate(() => ({ ...E2E.vortex.controls, mine: E2E.vortex.mine, free: E2E.vortex.free }));
  await at(a, 0, 0.2, 21);
  await at(b, labStand[0] - 0.8, 1, labStand[1] + 0.8, Math.PI * 1.25);
  await sleep(700);
  await a.page.evaluate(() => {
    const c = { on: true, dir: 1, swirl: 10, lift: 10, wobble: 10, dust: 10, mist: 10, fuel: 10, lit: true, tint: 0 };
    E2E.net.broadcast(E2E.net.lab, { k: "set", rev: 1, held: E2E.net.self, left: 9000, controls: c });
  });
  await sleep(600);
  check("Working the lab's levers from the town square does nothing", (await controls(b)).on === false);
  await at(a, labStand[0] + 0.8, 1, labStand[1] - 0.8, Math.PI * 1.25);
  await sleep(1200);
  check("The console offers itself when you walk up", /work the controls/.test(await a.page.evaluate(() => E2E.nearbyPrompt())));
  await a.page.keyboard.press("e");
  await a.page.waitForSelector("#vortex:not([hidden])");
  check("Ignite stays shut until the vortex is running and there's fuel", (await a.page.isDisabled("#vortex .fire")) && (await a.page.isEnabled("#vortex .run")));
  await a.page.click("#vortex .run");
  await a.page.focus("#vortex-swirl");
  await a.page.keyboard.press("End");
  await a.page.focus("#vortex-fuel");
  for (let i = 0; i < 8; i++) await a.page.keyboard.press("ArrowRight");
  await a.page.click("#vortex .fire");
  check("Levers worked by keyboard on one screen reach the other", await until(async () => { const c = await controls(b); return c.on && c.lit && c.swirl === 10 && c.fuel === 8; }, 8000), JSON.stringify(await controls(b)));
  await b.page.click("#prompt");
  await b.page.waitForSelector("#vortex:not([hidden])");
  check("The second person sees who has the controls, and can't move the levers", await until(async () => /has the controls/.test(await b.page.innerText("#vortex .vortex-status")) && (await b.page.isDisabled("#vortex-swirl")) && (await b.page.isEnabled("#vortex .stop")), 5000), await b.page.innerText("#vortex .vortex-status"));
  await sleep(2500);
  const inReach = (p) => p.page.evaluate(() => {
    const r = document.querySelector("#vortex .stop").getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest(".stop") !== null;
  });
  check("Emergency stop is in view on desktop and phone without scrolling", (await inReach(a)) && (await inReach(b)));
  await shot(b, "vortex-phone");
  await shot(a, "vortex-desktop");
  await b.page.tap("#vortex .stop");
  check("Their emergency stop shuts it down for both", await until(async () => !(await controls(a)).on && !(await controls(b)).on, 5000));
  await a.page.keyboard.press("Escape");
  await b.page.getByRole("button", { name: "Step away" }).tap();
  check("Stepping away gives back the usual view and controls", await until(() => a.page.evaluate(() => !E2E.deskOpen && document.getElementById("vortex").hidden && !document.getElementById("hud").classList.contains("at-desk")), 3000));
  await sleep(3200);
  await b.page.evaluate(() => { E2E.openDesk(); });
  await until(async () => (await controls(b)).mine, 6000);
  await b.page.tap("#vortex .run");
  await until(async () => (await controls(a)).on, 5000);
  const running = (await controls(a)).on;
  await b.page.evaluate(() => { const id = [...E2E.net.players.keys()][0]; E2E.net.block(id, 3000); E2E.net.drop(id, true, "expired"); });
  await a.page.evaluate(() => { const id = [...E2E.net.players.keys()][0]; if (id) E2E.net.drop(id, true, "expired"); });
  check("If the person at the levers drops out of town, the lab shuts itself down", running && (await until(async () => !(await controls(a)).on, 6000)));
  await b.page.evaluate(() => E2E.closeDesk());
  check("And they find each other again", await until(async () => (await a.page.evaluate(() => E2E.others.size)) === 1 && (await b.page.evaluate(() => E2E.others.size)) === 1, 60_000));

  // ---------- The Blast Pit ----------
  const pitStand = [-71, 71];
  const hole = (p) => p.page.evaluate(() => ({ print: E2E.pitField.fingerprint(), blasts: E2E.pitField.count, turn: E2E.pitTimeline.turn, depth: E2E.pitField.stats().depth }));
  const sameHole = async (blasts) => {
    const [x, y] = [await hole(a), await hole(b)];
    return x.print === y.print && x.blasts === blasts && y.blasts === blasts;
  };
  await at(a, pitStand[0] + 0.7, 1, pitStand[1] + 0.3, -Math.PI / 4);
  await at(b, pitStand[0] - 0.4, 1, pitStand[1] - 0.6, -Math.PI / 4);
  check("The platform offers the dynamite when you walk up", await until(async () => /throw dynamite/.test((await a.page.evaluate(() => E2E.nearbyPrompt())) ?? ""), 5000));
  const untouched = await hole(a);
  await a.page.keyboard.press("e");
  await a.page.waitForSelector("#pit:not([hidden])");
  await until(() => a.page.isEnabled("#pit .fire"), 4000);
  await sleep(2500);
  await a.page.mouse.click(420, 190);
  const clicked = await a.page.evaluate(() => ({ ...E2E.aim }));
  await a.page.keyboard.press("ArrowRight");
  const nudged = await a.page.evaluate(() => ({ ...E2E.aim }));
  check("A click in the pit picks the spot, and the arrow keys move it", (clicked.x !== 0 || clicked.z !== 0) && nudged.x < clicked.x && nudged.z < clicked.z, JSON.stringify([clicked, nudged]));
  await a.page.focus("#pit .fire");
  await a.page.keyboard.press("Space");
  check("The other player sees the fuse burning before it goes off", await until(() => b.page.evaluate(() => E2E.pitTimeline.live(Date.now()).length === 1 && E2E.pitView.bundles[0].g.visible), 4000));
  check("Then both have exactly the same bigger hole", (await until(() => sameHole(1), 9000)) && (await hole(a)).print !== untouched.print, JSON.stringify([await hole(a), await hole(b)]));
  await b.page.tap("#prompt");
  await b.page.waitForSelector("#pit:not([hidden])");
  await sleep(2500);
  await b.page.touchscreen.tap(170, 300);
  const tapped = await b.page.evaluate(() => ({ ...E2E.aim }));
  check("A tap picks the spot on a phone, with the whole desk on screen", (tapped.x !== 0 || tapped.z !== 0) && (await b.page.evaluate(() => [...document.querySelectorAll("#pit button")].every((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && r.height >= 38; }))), JSON.stringify(tapped));
  await Promise.all([a.page.click("#pit .fire"), b.page.tap("#pit .fire")]);
  check("Throwing at the same moment digs both, the same on both screens", await until(() => sameHole(3), 12_000), JSON.stringify([await hole(a), await hole(b)]));
  for (let i = 0; i < 9; i++) {
    await a.page.evaluate((i) => E2E.worldClient.pitAct({ act: "throw", x: [-20, 25, 5, -45, 40, 0, 15, -15, 30][i], z: [10, 25, -30, -20, 35, 5, 0, 30, 20][i] }), i);
    await sleep(1150);
  }
  await a.page.evaluate(() => E2E.worldClient.refreshState());
  await sleep(1700);
  await shot(a, "pit-desktop");
  await shot(b, "pit-phone");
  check("A dozen blasts later they still agree", await until(() => sameHole(12), 12_000), JSON.stringify([await hole(a), await hole(b)]));
  const refused = await a.page.evaluate(async () => {
    const out = [];
    for (const bad of [{ act: "throw", x: 98, z: 98 }, { act: "throw", x: 0, z: 0, power: 9 }, { act: "refill", x: 1 }]) out.push(await E2E.worldClient.pitAct(bad).then(() => "allowed", (e) => e.code));
    return out;
  });
  check("The service refuses a throw outside the fence, and anything it wasn't asked for", refused.join() === "outside_pit,invalid_payload,invalid_payload", refused.join());
  await b.page.reload();
  await b.page.getByRole("button", { name: "Enter the town" }).click({ timeout: 60_000 });
  await b.page.waitForFunction(() => window.E2E && !document.getElementById("hud").hidden, null, { timeout: 60_000 });
  await b.page.evaluate(() => E2E.renderer.setPixelRatio(0.4));
  check("Coming back after a reload, the hole is just as you left it", await until(() => sameHole(12), 20_000), JSON.stringify([await hole(a), await hole(b)]));
  check("And they meet again", await until(async () => (await a.page.evaluate(() => E2E.others.size)) === 1 && (await b.page.evaluate(() => E2E.others.size)) === 1, 60_000));
  await cineOn(b);
  await a.page.keyboard.press("Escape");
  check("Stepping away hands the screen back", await until(() => a.page.evaluate(() => !E2E.deskOpen && document.getElementById("pit").hidden && !document.getElementById("hud").classList.contains("at-desk")), 3000));
  // Down through the gate on foot, with the real keys.
  const gateWay = [-81.2 + Math.cos(0.36) * 15, 81.2 + Math.sin(0.36) * 15];
  await at(a, gateWay[0], 0.4, gateWay[1], Math.atan2(-81.2 - gateWay[0], 81.2 - gateWay[1]));
  await a.page.evaluate(() => document.activeElement?.blur?.());
  await a.page.keyboard.down("w");
  const downThere = await until(() => a.page.evaluate(() => E2E.player.pos.y < -2.5), 25_000);
  await a.page.keyboard.up("w");
  const feetNow = await a.page.evaluate(() => ({ y: E2E.player.pos.y, ground: E2E.world.physics.ground(E2E.player.pos.x, E2E.player.pos.z, E2E.player.pos.y) }));
  check("You can walk down through the gate and stand in the hole", downThere && Math.abs(feetNow.y - feetNow.ground) < 0.1, JSON.stringify(feetNow));
  check("And the other player sees you down there", await until(() => b.page.evaluate(() => [...E2E.others.values()][0]?.pos?.y < -2), 6000));
  await sleep(600);
  await shot(a, "pit-inside");
  // Refill, from the phone, while Alice is still at the bottom.
  await at(b, pitStand[0], 1, pitStand[1], -Math.PI / 4);
  await sleep(21_000); // Alice threw last, so the lever waits for her
  await b.page.evaluate(() => E2E.handleNearbyInteraction());
  await b.page.waitForSelector("#pit:not([hidden])");
  await until(() => b.page.isEnabled("#pit .refill"), 8000);
  await b.page.tap("#pit .refill");
  const askedFirst = (await hole(b)).blasts === 12 && /everyone/.test(await b.page.innerText("#pit .refill"));
  await b.page.tap("#pit .refill");
  check("Refilling asks twice, then fills it for everyone", askedFirst && (await until(() => sameHole(0), 9000)) && (await hole(a)).print === untouched.print, JSON.stringify([await hole(a), await hole(b)]));
  check("Whoever was at the bottom is standing on top, not buried", await until(() => a.page.evaluate(() => E2E.player.pos.y > -1.6 && Math.abs(E2E.player.pos.y - E2E.world.physics.ground(E2E.player.pos.x, E2E.player.pos.z, E2E.player.pos.y)) < 0.1), 3000));
  ctx.service.world.pitRules.enabled = false;
  await b.page.evaluate(() => E2E.worldClient.refreshState());
  check("With the service's switch off, the desk says so and won't throw", await until(async () => /pit is shut/.test(await b.page.innerText("#pit .pit-status")) && (await b.page.getAttribute("#pit .fire", "aria-disabled")) === "true", 8000), await b.page.innerText("#pit .pit-status"));
  ctx.service.world.pitRules.enabled = true;
  await b.page.evaluate(() => E2E.closeDesk());

  // ---------- Cavern and scenario director ----------
  check("The hatch stays hidden until the scenario director triggers it", !(await a.page.evaluate(() => E2E.hatchAvailable())));
  ctx.service.world.adminDirectorTrigger({ seed: "e2e" });
  check("After the trigger, both players can see the hatch", await until(async () => (await a.page.evaluate(() => E2E.hatchAvailable())) && (await b.page.evaluate(() => E2E.hatchAvailable()))));
  for (const p of [a, b]) await at(p, 2.2, 0.4, -33.4);
  await sleep(500);
  await a.page.keyboard.press("e");
  await b.page.click("#prompt");
  check("Desktop (E) and phone (tap) both climb down", await until(async () => (await a.page.evaluate(() => E2E.player.pos.y)) < -30 && (await b.page.evaluate(() => E2E.player.pos.y)) < -30));
  check("The world service records both discoveries", await until(async () => Object.keys(ctx.service.world.store.snapshot().scenario.discovered).length === 2));

  await under(b, 0, 0);
  await sleep(1500);
  check("Cinematic draws the cavern too, with no sky or rain down there", await b.page.evaluate(() => E2E.cine && E2E.cine.mood.falling === "dust" && E2E.cine.stats.calls > 5));
  await shot(b, "cinematic-cavern-phone");
  await b.page.evaluate(() => E2E.setRenderer("classic"));
  await sleep(300);
  await b.page.evaluate(() => {
    const first = E2E.puzzle.answer[0];
    E2E.net.broadcast(E2E.net.cave, { ...E2E.puzzle.message("strike", first), rev: 5, progress: [first] });
    E2E.net.broadcast(E2E.net.cave, { k: "heart", day: E2E.puzzle.day });
  });
  await sleep(600);
  check("A forged crystal strike from across the cavern is ignored", (await a.page.evaluate(() => E2E.puzzle.progress.length)) === 0);

  const answer = await a.page.evaluate(() => E2E.puzzle.answer);
  const spots = [[-6.5, -20], [6.5, -20], [6.5, -30.5], [-6.5, -30.5]];
  let inStep = true;
  for (let i = 0; i < 5; i++) {
    const p = i % 2 ? b : a;
    await under(p, spots[answer[i]][0], spots[answer[i]][1] + 1.4);
    await sleep(450);
    await use(p);
    inStep &&= await until(async () => (await a.page.evaluate(() => E2E.puzzle.progress.length)) === i + 1 && (await b.page.evaluate(() => E2E.puzzle.progress.length)) === i + 1, 4000);
    if (i === 2) await shot(a, "cavern-hall-desktop");
  }
  check("Taking turns on the crystals keeps both browsers in step and opens the vault", inStep && (await b.page.evaluate(() => E2E.puzzle.open)));

  // ---------- Reward ----------
  await under(b, 0, -51);
  await sleep(700);
  await use(b);
  const hearts = () => b.page.evaluate(() => JSON.parse(localStorage.getItem("rivet:/")).hearts);
  check("The Heart Rivet is awarded once", (await hearts()) === 1);
  await b.page.evaluate(() => E2E.takeHeart());
  check("Asking again the same day gives nothing", (await hearts()) === 1);
  await b.page.evaluate(() => { E2E.save.heartDay = undefined; E2E.save.hearts = 0; E2E.takeHeart(); });
  check("A second tab with stale memory gives nothing", (await hearts()) === 1);
  check("The other player is told about it once", (await a.page.evaluate(() => [...document.querySelectorAll("#log li")].filter((n) => n.textContent.includes("Heart Rivet")).length)) === 1);

  await under(a, -29.3, -18);
  await sleep(500);
  await use(a);
  await under(a, 32.4, -35.8);
  await sleep(500);
  await use(a);
  check("Reading both chalk marks completes the director's scenario and posts one notice", await until(async () => { const s = ctx.service.world.store.snapshot(); return s.scenario.status === "completed" && s.notices.length === 1; }));
  await until(() => a.page.evaluate(() => E2E.worldState.scenario.status === "completed"));
  await under(a, -2.4, -0.6);
  await sleep(600);
  await use(a);
  check("The town record opens and shows the completed scenario", await until(async () => (await a.page.innerText("#kiosk")).includes("Residents have mapped the hidden cavern"), 5000));
  await shot(a, "town-record");
  await a.page.keyboard.press("Escape");

  // ---------- The Diggings ----------
  const mine = () => ctx.service.world.store.snapshot().mine;
  const spots49 = await a.page.evaluate(() => E2E.mineSpots);
  const goVein = async (p, id) => { const v = spots49.VEINS.find((x) => x.id === id); await under(p, v.drop.x, v.drop.z, Math.atan2(v.x - v.drop.x, v.z - v.drop.z)); };
  const prompt = (p) => p.page.evaluate(() => E2E.nearbyPrompt());
  const bag = (p) => p.page.evaluate(() => E2E.worldState.mine.you);
  const cost = async (p) => { await sleep(900); return p.page.evaluate(() => { const { calls, triangles } = E2E.renderer.info.render; return { calls, triangles }; }); };
  await under(a, 0, -14, Math.PI);
  const hall = await cost(a);
  await under(a, -2, -2.2, Math.PI / 2 - 0.12);
  await cost(a);
  await a.page.evaluate(() => document.getElementById("toasts").replaceChildren());
  await shot(a, "mine-entrance-desktop");
  await under(a, 14.5, 2.5, Math.PI / 2 - 0.2);
  const dig = await cost(a);
  await shot(a, "mine-diggings-desktop");
  check("Looking across the Diggings costs no more than twice the crystal hall", dig.calls <= hall.calls * 2 && dig.triangles <= hall.triangles * 2, `hall ${hall.calls} draws, ${hall.triangles} triangles; Diggings ${dig.calls} draws, ${dig.triangles} triangles`);

  // Grommet stays connected and patrols the town while the two humans mine.
  mineGrommet = await open("Grommet", await agentLogin());
  const grommetJoined = await until(async () => {
    const seen = await a.page.evaluate(() => [...E2E.others.values()].some((o) => o.kind === "agent" && o.name === "Grommet [AI]"));
    const self = await mineGrommet.page.evaluate(() => window.rivetAgent?.status());
    return seen && self?.label === "Grommet [AI]";
  }, 60_000);
  check("Grommet [AI] is connected and visible before the cooperative mining run", grommetJoined);
  check("The pit's gate is shut to Grommet and open to people", (await mineGrommet.page.evaluate(() => E2E.world.physics.solidAt(-81.2 + Math.cos(0.36) * 12.42, 1.5, 81.2 + Math.sin(0.36) * 12.42))) && !(await a.page.evaluate(() => E2E.world.physics.solidAt(-81.2 + Math.cos(0.36) * 12.42, 1.5, 81.2 + Math.sin(0.36) * 12.42))));
  await mineGrommet.page.evaluate(() => {
    window.rivetAgent.setPatrol(true);
    const start = { x: E2E.player.pos.x, z: E2E.player.pos.z };
    window.__roam = { max: 0, samples: 0 };
    window.__roamTimer = setInterval(() => {
      const p = E2E.player.pos;
      window.__roam.max = Math.max(window.__roam.max, Math.hypot(p.x - start.x, p.z - start.z));
      window.__roam.samples += 1;
    }, 100);
  });
  await goVein(a, "coal-1");
  await goVein(b, "coal-1");
  await sleep(700);
  check("Both players are offered the same vein, and the bag button shows", /coal vein \(0\/3\)/.test(await prompt(a)) && (await a.page.isVisible("#mine-bag")) && (await b.page.isVisible("#mine-bag")), await prompt(a));
  await a.page.keyboard.press("e");
  const swung = await until(() => b.page.evaluate(() => [...E2E.others.values()].find((o) => o.kind !== "agent")?.avatar.pick?.visible === true), 3000);
  check("The other player sees the pickaxe swing", swung);
  await until(async () => (await bag(a)).seq === 1);
  check("The crack shows up for the other player too", await until(async () => /1\/3/.test(await prompt(b)), 9000), await prompt(b));
  await shot(a, "mine-vein-desktop");
  await b.page.click("#prompt");
  await until(async () => (await bag(b)).seq === 1);
  await until(async () => /2\/3/.test(await prompt(a)), 9000);
  await sleep(700); // let Alice's 500 ms swing cooldown elapse before the last swing
  await a.page.keyboard.press("e");
  check("Breaking it together leaves each of them their own pile", await until(async () => (await bag(a)).drops.length === 1 && (await bag(b)).drops.length === 1, 9000), JSON.stringify([(await bag(a)).drops[0]?.amount, (await bag(b)).drops[0]?.amount]));
  await until(async () => /pick up/.test(await prompt(b)), 4000);
  await shot(b, "mine-loot-phone");
  await b.page.click("#prompt");
  await a.page.keyboard.press("e");
  check("Each picks up their own", await until(async () => (await bag(a)).bag.coal === 3 && (await bag(b)).bag.coal === 2));
  check("A pressed-again pick-up finds nothing more", !/pick up/.test(await prompt(a)) && Object.values(mine().miners).reduce((n, m) => n + m.bag.coal, 0) === 5);

  // Stock Alice up, so the run doesn't take all day, then trade at the stall.
  ctx.service.world.store.update((d) => { for (const m of Object.values(d.mine.miners)) if (m.bag.coal === 3) Object.assign(m.bag, { copper: 9, iron: 5 }); });
  await a.page.evaluate(() => E2E.worldClient.refreshState());
  await under(a, 22.2, 5.6, 0.7);
  await until(async () => /supply stall/.test(await prompt(a)), 4000);
  await a.page.keyboard.press("e");
  await a.page.getByRole("button", { name: "Trade 4 copper + 2 iron" }).click();
  check("The stall trades ore for one stick of dynamite", await until(async () => (await bag(a)).tokens === 1 && (await bag(a)).bag.copper === 5), await a.page.innerText("#mine-bag"));
  await shot(a, "mine-stall-desktop");
  await a.page.keyboard.press("Escape");
  await b.page.click("#mine-bag");
  check("The phone's bag button opens the bag", /Coal\s+2/.test(await b.page.innerText("#kiosk")));
  await shot(b, "mine-bag-phone");
  await b.page.getByRole("button", { name: "Close Your bag" }).click();

  const s = spots49.SEALS[0];
  const yawIn = Math.atan2(s.dx, s.dz);
  await under(a, s.x - s.dx * 1.6, s.z - s.dz * 1.6, yawIn);
  await under(b, s.x - s.dx * 7, s.z - s.dz * 7, yawIn);
  await b.page.evaluate(() => { E2E.save.reducedFlash = true; E2E.maxShake = 0; E2E.flashed = false; setInterval(() => { E2E.maxShake = Math.max(E2E.maxShake, E2E.shake); E2E.flashed ||= E2E.mineView.flash.visible; }, 15); });
  await a.page.evaluate(() => { E2E.maxShake = 0; E2E.flashed = false; setInterval(() => { E2E.maxShake = Math.max(E2E.maxShake, E2E.shake); E2E.flashed ||= E2E.mineView.flash.visible; }, 15); });
  await until(async () => /light the dynamite/.test(await prompt(a)), 4000);
  await a.page.keyboard.press("e");
  const warned = await until(async () => (await a.page.isVisible("#fuse")) && (await b.page.isVisible("#fuse")), 5000);
  check("Both get the countdown and the warning ring", warned, await b.page.innerText("#fuse-warning").catch(() => ""));
  await shot(a, "mine-fuse-desktop");
  await shot(b, "mine-fuse-phone");
  const opened = (p) => p.page.evaluate((id) => E2E.mineView.seals.find((x) => x.def.id === id).wall.visible === false, s.id);
  check("The seal opens for both", await until(async () => (await opened(a)) && (await opened(b)), 12_000));
  await shot(a, "mine-blast-desktop");
  await sleep(600);
  const show = await Promise.all([a, b].map((p) => p.page.evaluate(() => [E2E.maxShake > 0, E2E.flashed])));
  check("Reduced flashes means no flash and no shake; the other player gets both", JSON.stringify(show) === "[[true,true],[false,false]]", JSON.stringify(show));
  check("One stick was used", (await bag(a)).tokens === 0 && mine().seals.crosscut.cycle === 2);
  await until(async () => /pick up 2 gold/.test(await prompt(a)) || !(await under(a, s.x, s.z, yawIn)), 4000);
  await sleep(400);
  await use(a);
  check("What was behind it can be picked up", await until(async () => (await bag(a)).bag.gold === 2, 5000));
  await goVein(a, "gold-1");
  check("The rich vein behind it can be mined", await until(async () => /gold vein/.test(await prompt(a)), 4000), await prompt(a));
  await sleep(600);
  await shot(a, "mine-gold-desktop");
  await under(a, 27, 21, 0.1);
  await sleep(900);
  await shot(a, "mine-gallery-desktop");
  check("The crystal puzzle and Heart Rivet are untouched by all this", (await a.page.evaluate(() => E2E.puzzle.open)) && (await hearts()) === 1);
  const roam = await mineGrommet.page.evaluate(() => {
    clearInterval(window.__roamTimer);
    const status = window.rivetAgent?.status?.();
    return { ...window.__roam, connected: Boolean(status), paused: status?.paused === true, state: status?.state };
  });
  const grommetStillHere = await a.page.evaluate(() => [...E2E.others.values()].some((o) => o.kind === "agent" && o.name === "Grommet [AI]"));
  const grommetPresence = ctx.service.presence.list().some((resident) => resident.kind === "agent" && resident.displayName === "Grommet");
  check("Grommet remains connected and walking around town while two humans mine cooperatively", grommetStillHere && grommetPresence && roam.connected && !roam.paused && roam.max > 0.5, `walked ${roam.max.toFixed(2)}m over ${roam.samples} samples, state ${roam.state}`);
  await mineGrommet.page.evaluate(() => { window.rivetAgent?.disconnect?.().catch?.(() => {}); }).catch(() => {});
  await until(() => a.page.evaluate(() => ![...E2E.others.values()].some((o) => o.kind === "agent")), 15_000);
  await mineGrommet.browser.close();
  mineGrommet = null;
  await b.page.evaluate(() => { E2E.save.reducedFlash = false; });

  // ---------- Microphone ----------
  check("Nothing has asked for a microphone so far", (await a.page.evaluate(() => micRequests)) + (await b.page.evaluate(() => micRequests)) === 0);
  for (const p of [a, b]) {
    await under(p, 0, 0);
    await p.page.evaluate(() => E2E.showPanel("you"));
    await p.page.getByRole("button", { name: "Join voice" }).click();
    await p.page.waitForFunction(() => E2E.voice.on, null, { timeout: 20_000 });
    await p.page.evaluate(() => document.querySelector("#panel .top button").click());
  }
  check("Joining voice asks exactly once each", (await a.page.evaluate(() => micRequests)) === 1 && (await b.page.evaluate(() => micRequests)) === 1);
  await until(() => b.page.evaluate(() => Boolean([...E2E.voice.peers.values()][0]?.audio)));
  await sleep(1500);
  const quiet = [await packetsSent(a), await heard(b)];
  check("In voice but not talking: no audio packets leave, nothing is heard", quiet[0] === 0 && quiet[1] === 0, `packets ${quiet[0]}, level ${quiet[1]}`);
  await a.page.keyboard.down("v");
  await sleep(700);
  const loud = [await packetsSent(a), await heard(b, 2200)];
  check("Holding V: packets flow and the other player hears it", loud[0] > 40 && loud[1] > 0.05, `packets ${loud[0]}, level ${loud[1].toFixed(3)}`);
  check("The other player sees who is talking", await b.page.evaluate(() => Boolean([...E2E.others.values()][0].avatar.talkMark)));
  await a.page.keyboard.up("v");
  await sleep(500);
  const released = [await packetsSent(a), await heard(b)];
  check("Letting go of V: packets stop and it goes silent", released[0] === 0 && released[1] < 0.001, `packets ${released[0]}, level ${released[1].toFixed(4)}`);
  await a.page.keyboard.down("v");
  await sleep(300);
  await a.page.evaluate(() => dispatchEvent(new Event("blur")));
  await sleep(500);
  check("Losing window focus while holding V also stops it", (await packetsSent(a)) === 0 && !(await a.page.evaluate(() => E2E.voice.talking)));
  await a.page.keyboard.up("v");
  await under(b, 0, -36);
  await sleep(700);
  await a.page.keyboard.down("v");
  await sleep(500);
  const far = await heard(b);
  check("36 metres away: silent", far < 0.001, far.toFixed(4));
  await under(b, 0, 0);
  await sleep(700);
  const beforeDrop = await heard(b);
  // Put Bob out the way an expired or revoked credential does, and hold the door for 6 s.
  await a.page.evaluate(() => {
    const id = [...E2E.net.players.keys()][0];
    E2E.net.block(id, 6000);
    E2E.net.drop(id, true, "expired");
  });
  await sleep(700);
  const stillOut = (await a.page.evaluate(() => E2E.others.size)) === 0;
  const cut = await a.page.evaluate(() => Object.values(E2E.net.room.getPeers()).flatMap((p) => p.connection.getSenders()).filter((s) => s.track?.kind === "audio").length);
  check("Someone put out of town stops receiving the microphone, though still connected", stillOut && beforeDrop > 0.05 && cut === 0, `level before ${beforeDrop.toFixed(3)}, audio senders after ${cut}`);
  await a.page.keyboard.up("v");
  check("They find each other again without a reload", await until(async () => (await a.page.evaluate(() => E2E.others.size)) === 1 && (await b.page.evaluate(() => E2E.others.size)) === 1, 60_000));
  for (const p of [a, b]) await p.page.evaluate(() => E2E.voice.leave());
  check("Leaving voice releases the microphone", await a.page.evaluate(() => E2E.voice.mic === null));

  // ---------- Races ----------
  for (const p of [a, b]) await at(p, 5, 0.2, 30, Math.PI / 2);
  await sleep(1200);
  await b.page.evaluate(() => E2E.net.broadcast(E2E.net.race, { k: "finish", course: "square-dash", ms: 30000 }));
  await sleep(500);
  check("A finish with no run behind it is only ever listed as unseen", (await a.page.evaluate(() => E2E.board.top("square-dash").find((r) => r.key !== "me")?.seen)) === false);
  await a.page.keyboard.press("e");
  check("Everyone on the start pad goes together", await until(async () => (await b.page.evaluate(() => E2E.race.phase)) === "countdown", 3000));
  await shot(b, "race-phone");
  await a.page.waitForFunction(() => E2E.race.phase === "running", null, { timeout: 15_000 });
  await b.page.click("#race-quit");
  // Headless rendering is too slow to sprint in, so walk the course by the clock at 7 m/s.
  await a.page.evaluate(() => {
    let last = performance.now();
    const timer = setInterval(() => {
      const t = E2E.race.target;
      if (!t) return clearInterval(timer);
      const now = performance.now();
      const step = Math.min(0.5, (now - last) / 1000) * 7;
      last = now;
      const p = E2E.player.pos;
      const d = Math.hypot(t.x - p.x, t.z - p.z) || 1;
      p.x += ((t.x - p.x) / d) * Math.min(step, d);
      p.z += ((t.z - p.z) / d) * Math.min(step, d);
    }, 30);
  });
  await a.page.waitForFunction(() => E2E.race.phase === "idle", null, { timeout: 90_000 });
  await sleep(700);
  const row = await b.page.evaluate(() => E2E.board.top("square-dash").find((r) => r.key !== "me"));
  check("A real run is confirmed by the other browser, which watched it", row?.seen === true, `${row?.name} ${row?.ms} ms`);
  check("The runner's best is saved", (await a.page.evaluate(() => E2E.save.races["square-dash"])) === row?.ms);


  // ---------- Grommet's First Walk (verified AI resident) ----------
  check("Human browsers have no agent action API", await a.page.evaluate(() => typeof window.rivetAgent === "undefined"));
  agentBrowser = await open("Grommet", await agentLogin(), { world: false }); // the hatch is simply there without the scenario director
  check("Grommet appears to a human browser with an [AI] label", await until(async () => {
    const seen = await a.page.evaluate(() => [...E2E.others.values()].map((o) => ({ name: o.name, kind: o.kind })));
    const self = await agentBrowser.page.evaluate(() => window.rivetAgent?.status());
    return self?.label === "Grommet [AI]" && seen.some((o) => o.kind === "agent" && o.name === "Grommet [AI]");
  }, 60_000));
  const bodies = await a.page.evaluate(() => [...E2E.others.values()].map((o) => ({ kind: o.kind, bee: Boolean(o.avatar.wings) })));
  check("Grommet has his bee body, on his own screen and everyone else's, and people don't", bodies.length === 2 && bodies.every((o) => o.bee === (o.kind === "agent")) && (await agentBrowser.page.evaluate(() => Boolean(E2E.avatar.wings))) && !(await a.page.evaluate(() => Boolean(E2E.avatar.wings))), JSON.stringify(bodies));
  check("Grommet's server presence is kind agent from the hive source", await until(async () =>
    ctx.service.presence.list().some((resident) => resident.kind === "agent" && resident.displayName === "Grommet" && resident.source === "hive"),
  20_000));
  check("An agent session does not start automatic world-service actions", await agentBrowser.page.evaluate(() => E2E.worldState === null));

  await agentBrowser.page.evaluate(() => window.rivetAgent.execute({ action: "stop" }));
  const beforeWalk = await agentBrowser.page.evaluate(() => window.rivetAgent.execute({ action: "self" }).self.position);
  const walk = await agentBrowser.page.evaluate(() => window.rivetAgent.execute({ action: "walk_to", landmark: "town-square" }));
  let moved = 0;
  const movedEnough = await until(async () => {
    const self = await agentBrowser.page.evaluate(() => window.rivetAgent.execute({ action: "self" }).self);
    moved = Math.max(moved, Math.hypot(self.position.x - beforeWalk.x, self.position.z - beforeWalk.z));
    return moved > 0.2;
  }, 15_000);
  const arrived = await until(async () => {
    const self = await agentBrowser.page.evaluate(() => window.rivetAgent.execute({ action: "self" }).self);
    return self.goal === null && Math.hypot(self.position.x, self.position.z - 20) <= 1.5;
  }, 60_000);
  check("Grommet walks to the town square via real player movement", walk.ok && movedEnough && arrived, `walk=${walk.ok} moved=${moved.toFixed(2)} arrived=${arrived}`);

  const collision = await agentBrowser.page.evaluate(() => {
    const result = E2E.agent.execute({ action: "walk_to", landmark: "north-street" });
    const pts = E2E.agent.path ?? [];
    const throughFountain = pts.some((point) => Math.abs(point.x) < 4.2 && Math.abs(point.z) < 4.2);
    const safe = pts.every((point) => {
      const y = E2E.world.physics.ground(point.x, point.z, 0.25);
      const probe = { x: point.x, y, z: point.z };
      return Number.isFinite(y) && !E2E.world.physics.collide(probe, 0.3, 1.7);
    });
    E2E.agent.execute({ action: "stop" });
    return { ok: result.ok, points: pts.length, throughFountain, safe };
  });
  check("Grommet's collision-aware path avoids the fountain and solid geometry", collision.ok && collision.points >= 2 && !collision.throughFountain && collision.safe, JSON.stringify(collision));

  await agentBrowser.page.evaluate(() => window.rivetAgent.execute({ action: "wave" }));
  check("Grommet's wave is visible to the human browser", await until(async () =>
    (await a.page.evaluate(() => [...E2E.others.values()].find((o) => o.kind === "agent")?.emote)) === 1,
  6000));

  const act = (input) => agentBrowser.page.evaluate((i) => window.rivetAgent.execute(i), input);
  const seenGrommet = () => a.page.evaluate(() => { const o = [...E2E.others.values()].find((x) => x.kind === "agent"); return o && { y: o.pos.y, air: o.target?.air, bee: Boolean(o.avatar.wings) }; });
  await sleep(2700); // let the wave finish
  await a.page.evaluate(() => { window.hop = { air: false, high: 0 }; window.hopTimer = setInterval(() => { const o = [...E2E.others.values()].find((x) => x.kind === "agent"); if (o?.target) { hop.air ||= o.target.air; hop.high = Math.max(hop.high, o.target.y); } }, 10); });
  const floor = (await seenGrommet()).y;
  let hopped = { ok: false };
  await until(async () => (hopped = await act({ action: "jump" })).ok, 30_000); // refused until the wave is over
  await sleep(3000);
  const hop = await a.page.evaluate(() => { clearInterval(hopTimer); return hop; });
  check("Grommet's one hop is seen by people nearby, bee body and all", hopped.ok && hop.air && hop.high - floor > 0.15 && hop.high - floor < 1.6 && (await seenGrommet()).bee, `rose ${(hop.high - floor).toFixed(2)} m`);
  check("The hatch is out of reach from across town", (await act({ action: "interact" })).error === "no_target");
  await at(agentBrowser, 2.2, 0.4, -33.4);
  await sleep(400);
  const down = await act({ action: "interact", target: "hatch" });
  check("Climbing down answers truthfully, at once", down.ok && down.region === "cavern" && down.position.y < -30, JSON.stringify(down));
  check("People up in town see him go", await until(async () => (await seenGrommet())?.y < -30, 5000));
  check("Down there he still can't work the mine, the crystals or the vault", (await agentBrowser.page.evaluate(() => { const before = E2E.puzzle.progress.length; E2E.net.broadcast(E2E.net.cave, E2E.puzzle.message("strike", 0)); return before; })) === 0 && (await act({ action: "strike" })).ok === false && (await a.page.evaluate(() => E2E.others.size)) >= 1);
  const up = await act({ action: "interact", target: "ladder" });
  check("And the ladder brings him back", up.ok && up.region === "surface" && up.position.y > -1, JSON.stringify(up));

  const disabledSay = await agentBrowser.page.evaluate(() => window.rivetAgent.execute({ action: "say", text: "Hello" }));
  check("Grommet's say is disabled until explicitly enabled", disabledSay.error === "say_disabled");
  await agentBrowser.page.evaluate(() => window.rivetAgent.setSayEnabled(true));
  const said = await agentBrowser.page.evaluate(() => window.rivetAgent.execute({ action: "say", text: "Hello from Grommet" }));
  check("Grommet's enabled public say reaches the human browser", said.ok && await until(async () =>
    a.page.evaluate(() => [...document.querySelectorAll("#log li")].some((node) => node.textContent.includes("Grommet [AI]") && node.textContent.includes("Hello from Grommet"))),
  10_000));
  const fastSay = await agentBrowser.page.evaluate(() => window.rivetAgent.execute({ action: "say", text: "Too fast" }));
  check("Grommet's repeated say is rate-limited", fastSay.error === "rate_limited");

  await agentBrowser.page.evaluate(() => window.rivetAgent.pause(true));
  const pausedAction = await agentBrowser.page.evaluate(() => window.rivetAgent.execute({ action: "walk_to", landmark: "grommet-grooves" }));
  check("A paused operator agent refuses movement actions", pausedAction.error === "agent_paused");
  await agentBrowser.page.evaluate(() => window.rivetAgent.pause(false));

  await agentBrowser.page.evaluate(() => { window.rivetAgent.disconnect().catch(() => {}); }).catch(() => {});
  check("Grommet leaves the town cleanly on disconnect", await until(async () => {
    const hasAgent = await a.page.evaluate(() => [...E2E.others.values()].some((o) => o.kind === "agent"));
    const left = await a.page.evaluate(() => [...document.querySelectorAll("#log li")].some((node) => node.textContent.includes("Grommet [AI] left town")));
    return !hasAgent && left;
  }, 15_000));
  await agentBrowser.browser.close();
  agentBrowser = null;

  agentBrowser = await open("Grommet", await agentLogin());
  check("Grommet reconnects with a fresh credential and appears again", await until(async () =>
    a.page.evaluate(() => [...E2E.others.values()].some((o) => o.kind === "agent" && o.name === "Grommet [AI]")),
  60_000));
  await agentBrowser.page.evaluate(() => { window.rivetAgent.disconnect().catch(() => {}); }).catch(() => {});
  await sleep(500);

  // ---------- The Graphics Lab ----------
  const lab = await a.browser.newPage({ viewport: { width: 480, height: 300 } });
  lab.on("pageerror", (e) => errors.push(`Lab: ${e.message}`));
  await lab.goto(`${ORIGIN}/lab/?still=1&view=classic&warm=Infinity&ratio=1e999&t=-Infinity`);
  const hostile = await lab.waitForFunction(() => window.__LAB?.ready, null, { timeout: 90_000 }).then(() => lab.evaluate(() => ({ ...window.__LAB.options, width: document.getElementById("view").width })), () => null);
  check("A hostile lab address loads normally instead of hanging the tab", hostile?.warm === 12 && hostile.t === 0 && hostile.width <= 480 * 1.5, JSON.stringify(hostile));
  const clash = await lab.evaluate(async () => {
    const runs = await Promise.allSettled([__LAB.benchmark(2), __LAB.benchmark(2), __LAB.benchmark(Infinity)]);
    const after = await __LAB.benchmark(1).then(() => true, () => false);
    // Now have one fail half-way.
    const gl = document.getElementById("view").getContext("webgl2");
    const { readPixels } = gl;
    gl.readPixels = () => { throw new Error("injected"); };
    const failed = await __LAB.benchmark(1).then(() => false, () => true);
    gl.readPixels = readPixels;
    const again = await __LAB.benchmark(1).then(() => true, () => false);
    return { runs: runs.map((r) => r.status), after, failed, again, disabled: document.getElementById("bench").disabled };
  });
  check("Benchmarks never overlap, and one that fails leaves the lab ready for the next", JSON.stringify(clash.runs) === '["fulfilled","rejected","rejected"]' && clash.after && clash.failed && clash.again && !clash.disabled, JSON.stringify(clash));
  await lab.close();

  // ---------- Sleep ----------
  ctx.mock.registerUser({ code: "third-code", userId: "100000000000000003", username: "cy", globalName: "Cy", refreshToken: "discord-refresh-3" });
  sleeper = await open("Sleeper", await login("third-code"), { clock: true });
  await sleep(3000);
  clockOffset += 600_000;
  await sleeper.page.clock.fastForward(600_000);
  await sleep(9000);
  check("Ten minutes asleep doesn't sign you out", !(await sleeper.page.evaluate(() => document.getElementById("hud").hidden)));

  check("No page errors in any browser", errors.length === 0, errors.join(" | "));
} catch (error) {
  check("The run completed", false, error.stack);
} finally {
  check("config.js is untouched", configHash() === liveConfigBefore);
  for (const p of [a, b, sleeper, agentBrowser, mineGrommet]) await p?.browser.close();
  await ctx.close();
  relay.close();
  for (const s of relay.clients) s.terminate();
  web.closeAllConnections();
  web.close();
  rmSync(dir, { recursive: true, force: true });
}
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed} of ${results.length} checks passed`);
if (OUT) writeFileSync(join(OUT, "two-browser.json"), `${JSON.stringify({ node: process.version, results }, null, 2)}\n`);
process.exit(failed ? 1 : 0);
