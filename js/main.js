// filename: js/main.js
// Ties it together: the ticket at the gate, the town, and everyone in it.

import * as T from "../vendor/three.js";
import { getRelaySockets } from "../vendor/trystero.js";
import config from "../config.js";
import { APP_VERSION, RELEASES } from "./releases.js";
import { deploymentProfile, environmentTitle, featureEnabled, testProfileConfigProblems, townSalt } from "./environment.js";
import {
  ATTRACTIONS,
  cancelWaypoint,
  createNavigationState,
  distanceToAttraction,
  getAttraction,
  openAttractions,
  parseDestinationHash,
  promptAttraction,
  selectAttraction,
  setWaypoint,
  updateWaypoint,
} from "./attractions.js";
import { fillWaypointGuidance } from "./waypoint-guidance.js";
import { createWaypointHud } from "./waypoint-hud.js";
import { drawCompactMap, includeOnMap } from "./town-map.js";
import { createTownMapView } from "./town-map-view.js";
import { KioskModal } from "./kiosk-modal.js";
import { createGrommetKioskView, createMiniPlayer } from "./grommet-kiosk.js";
import { StorefrontMusic } from "./storefront-music.js";
import { createWorksKioskView } from "./works-kiosk.js";
import { WeatherView, weatherSummary } from "./weather.js";
import { WorldClient } from "./world-client.js";
import { CAVERN_HATCH } from "./plot.js";
import {
  createCavernView,
  createTestPlotView,
  createTownHallView,
  describeWorldError,
} from "./world-kiosk.js";
import { World, terrain } from "./world.js";
import { Train } from "./train.js";
import { Player } from "./player.js";
import { Ball } from "./ball.js";
import {
  ARRIVAL,
  CHIMES,
  CavernPuzzle,
  cavernInteraction,
  mergeHeartProgress,
  cavernPhysics,
  isUnderground,
  muralText,
  plausibleCavernAct,
  toLocal,
  toWorld,
} from "./cavern-core.js";
import { CavernView } from "./cavern.js";
import { BLAST_RADIUS, CAVERN_WITH_MINE, MATERIALS, SEALS, fuseText, mineInteraction, minePrompt, sealBarriers, sealStatus } from "./mine-core.js";
import { MINE_LAMPS, MineView, mineDecor } from "./mine.js";
import { bagLine, createMineView } from "./mine-kiosk.js";
import {
  COURSES,
  GROUP_START_RADIUS,
  RaceBoard,
  RaceRun,
  RaceWitness,
  cleanBests,
  formatTime,
  getCourse,
  nearStart,
  validTime,
} from "./race-core.js";
import { RaceView } from "./race.js";
import { LAB, RENEW_MS, STAND, VIEWPOINT, VortexControl, plausibleOperator } from "./vortex-core.js";
import { VORTEX_VENUE, VortexView } from "./vortex-lab.js";
import { createVortexPanel } from "./vortex-panel.js";
import { PitView, pitVenue } from "./blast-pit.js";
import { FINDS, PIT, PIT_GATE, PIT_RING, PitField, PitTimeline, aimAlong, aimAt, aimSpot, pitCamera, pitStatus, someoneThere } from "./pit-core.js";
import { createPitPanel } from "./pit-panel.js";
import { TrailView, trailVenue } from "./whispering-trail.js";
import { trailAudioLevels } from "./trail-core.js";
import { createFoundryArea } from "./foundry.js";
import { createInteriorSystem } from "./interior-view.js";
import { GROMMET_GROOVES_INTERIOR, interiorRoomsFor, localToWorld } from "./interior-core.js";
import { createFoundryPanel } from "./asset-panel.js";
import { foundryVenue } from "./foundry-core.js";
import { THEATRE, theatreCaptionLine, theatreAudioLevels, theatreContains } from "./theatre-core.js";
import { TheatreShow, createMockChatBridgeAdapter } from "./theatre-adapter.js";
import { TheatreView, theatreVenue } from "./theatre-view.js";
import { createTheatrePanel } from "./theatre-panel.js";
import { HIVE_VENUES, hiveVenueById, hiveVenueDepartureReason, isHiveVenueSessionLive, publicHiveVenueAgent } from "./hive-venues-core.js";
import { PUBLIC_WORKS, publicWorksInteraction } from "./public-works-core.js";
import { PublicWorksView, publicWorksVenue } from "./public-works-view.js";
import { createPublicWorksPanel } from "./public-works-panel.js";
import { HiveVenueSession } from "./hive-venue-session.js";
import { createHiveVenuePanel } from "./hive-venue-panel.js";
import { HiveVenueView } from "./hive-venue-view.js";
import { ARCADE, arcadeAudioLevels, arcadeContains, arcadeMeetupSummary, arcadeZoneAt, buildArcadeCatalog, requestExternalArcadeTab } from "./arcade-core.js";
import { ArcadeView, arcadeVenue } from "./arcade-view.js";
import { createArcadePanel } from "./arcade-panel.js";
import { ProximityVoice, VOICE_FAR } from "./voice.js";
import { FootballScoring, FOOTBALL_END_LABELS, detectFootballGoal } from "./football-scoring.js";
import { Input } from "./input.js";
import { COATS, SKINS, HATS, LAMP_HAT, EMOTES, SWING, cleanLook } from "./avatar.js";
import { createAvatar } from "./avatar-models.js";
import { Net } from "./net.js";
import {
  TOKEN_CLEAR_CODES,
  attachResidentKey,
  classifyRefusal,
  credentialExpired,
  residenceFailureReason,
} from "./resident-session.js";
import { PresenceController, describePresenceStatus, presenceStatusDetail } from "./presence.js";
import { AGENT_LANDMARKS, agentDisplayName, createAgentController, findPath } from "./agent-core.js";
import {
  QUALITY_LABELS,
  QUALITY_MODES,
  cleanQuality,
  createGovernor,
  presetFor,
  stepGovernor,
} from "./quality.js";
import { CALM_MOOD, RENDERERS, RENDERER_LABELS, cleanRenderer, createGuard, easeMood, fallbackText, moodFor, startTier, stepGuard } from "./cinematic-core.js";
import { CinematicRenderer } from "./cinematic.js";
import * as sound from "./sound.js";
import { foundTown, makeInvite, readInvite, claimInvite, parsePass, checkPass, cleanName, Ledger, b64, unb64 } from "./invite.js";
import {
  AuthClientError,
  checkService,
  credentialNeedsRefresh,
  describeAuthError,
  exchangeTicket,
  fetchHiveVenue,
  generatePlayerKey,
  parseAuthHash,
  publicKeyForSecret,
  randomNonce,
  refreshSession,
  revokeSession,
  startUrl,
  validateDiscordConfig,
} from "./discord-auth.js";

const $ = (id) => document.getElementById(id);

/** Tiny DOM helper. Strings become text, never HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k in node && k !== "list") node[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

// ---------- Saved data ----------

const KEY = "rivet:" + location.pathname.replace(/index\.html$/, "");
let save = {};
try {
  save = JSON.parse(localStorage.getItem(KEY)) ?? {};
} catch {
  /* start fresh */
}
let storageWorks = true;
function persist() {
  try {
    let stored = {};
    try {
      stored = JSON.parse(localStorage.getItem(KEY)) ?? {};
    } catch {
      /* replace an unreadable save */
    }
    Object.assign(save, mergeHeartProgress(save, stored));
    localStorage.setItem(KEY, JSON.stringify(save));
  } catch {
    storageWorks = false;
  }
}
save.look = cleanLook(save.look ?? { coat: Math.floor(Math.random() * COATS.length), skin: Math.floor(Math.random() * SKINS.length), hat: Math.floor(Math.random() * 3) });
save.rivets = Array.isArray(save.rivets) ? save.rivets : [];
save.graphics = cleanQuality(save.graphics);
save.renderer = cleanRenderer(save.renderer);
save.perf = save.perf === true;
const loadedAudio = sound.configureAudio(save);
save.muted = loadedAudio.muted;
save.masterVolume = loadedAudio.masterVolume;
save.musicVolume = loadedAudio.musicVolume;
save.effectsVolume = loadedAudio.effectsVolume;
save.listenVolume = loadedAudio.musicVolume;
save.listenConsent = save.listenConsent === true;
save.sharePlayback = save.sharePlayback !== false;
save.surpriseOptOut = save.surpriseOptOut === true;
save.reducedFlash = save.reducedFlash === true;
save.races = cleanBests(save.races);
save.voiceVolume = Number.isFinite(save.voiceVolume) ? Math.min(1, Math.max(0, save.voiceVolume)) : 1;

const deployment = deploymentProfile(config);
const touch = matchMedia("(pointer: coarse)").matches || !matchMedia("(any-pointer: fine)").matches;
document.documentElement.classList.toggle("is-touch", touch);
document.title = environmentTitle(config);
$("version").textContent = `v${APP_VERSION} · Changelog`;
$("version").title = `Rivet v${APP_VERSION} — release notes`;
$("town").textContent = config.TOWN_NAME;
const envBadge = $("environment");
if (envBadge && !deployment.isLive) {
  envBadge.hidden = false;
  envBadge.textContent = deployment.label;
  envBadge.title = `${deployment.label} deployment · v${APP_VERSION}`;
}

// ---------- The scene ----------

const canvas = $("view");
let renderer;
try {
  renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
} catch {
  $("gate").replaceChildren(el("p", { className: "loading" }, "This browser can't show 3D graphics. Try turning on hardware acceleration, or another browser."));
  throw new Error("WebGL is not available");
}
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFShadowMap;
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
let qualityMode = cleanQuality(save.graphics);
let qualityPreset = presetFor(qualityMode, { devicePixelRatio, touch });
let governor = createGovernor({
  minPixelRatio: qualityPreset.minPixelRatio,
  maxPixelRatio: qualityPreset.maxPixelRatio,
  adaptive: qualityPreset.adaptive,
  initial: qualityPreset.maxPixelRatio,
});
let pixelRatio = governor.pixelRatio;

const scene = new T.Scene();
const camera = new T.PerspectiveCamera(58, 1, 0.1, 600);
let deskOpen = ""; // "vortex" or "pit" while someone works one of the desks
function resize() {
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.fov = camera.aspect < 0.8 ? 70 : 58;
  frameDesk();
  camera.updateProjectionMatrix();
  onResized();
}
/** While someone works a desk, what they're working on sits in the part of the screen the desk leaves free. */
function frameDesk() {
  if (!deskOpen) return camera.clearViewOffset();
  const tall = innerWidth <= 700 && innerHeight > innerWidth;
  if (deskOpen === "pit") return camera.setViewOffset(innerWidth, innerHeight, 0, innerHeight * (tall ? 0.14 : 0.13), innerWidth, innerHeight);
  camera.setViewOffset(innerWidth, innerHeight, tall ? 0 : Math.min(180, innerWidth * 0.2), tall ? innerHeight * 0.22 : 0, innerWidth, innerHeight);
}
// Filled in once the renderers exist; the first resize happens before that.
let onResized = () => {};
addEventListener("resize", resize);
resize();

// Signs are painted with the display font, so wait for it (but not forever).
await Promise.race([
  Promise.all([document.fonts.load('700 60px "Barlow Condensed"'), document.fonts.load("600 40px Barlow")]),
  new Promise((r) => setTimeout(r, 2500)),
]).catch(() => {});

// Optional places open before anything is built, so the town and the map agree on them.
const pitField = featureEnabled(config, "BLAST_PIT") ? new PitField(terrain) : null;
const trailVenueObj = featureEnabled(config, "TRAIL") ? trailVenue(terrain) : null;
const foundryOn = featureEnabled(config, "ASSET_FOUNDRY");
const interiorsOn = featureEnabled(config, "INTERIORS");
const theatreOn = interiorsOn && featureEnabled(config, "THEATRE");
const arcadeOn = featureEnabled(config, "ARCADE");
const hiveVenuesOn = interiorsOn && featureEnabled(config, "HIVE_VENUES");
const publicWorksOn = featureEnabled(config, "PUBLIC_WORKS");
const featureOn = (feature) =>
  featureEnabled(config, feature) &&
  (feature !== "THEATRE" || theatreOn) &&
  (feature !== "HIVE_VENUES" || hiveVenuesOn);
const VENUES = {
  "vortex-lab": VORTEX_VENUE,
  "blast-pit": pitField && pitVenue(pitField),
  "whispering-creek-trail": trailVenueObj,
  "asset-foundry": foundryOn ? foundryVenue() : null,
  [THEATRE.id]: theatreOn ? theatreVenue() : null,
  [PUBLIC_WORKS.id]: publicWorksOn ? publicWorksVenue(PUBLIC_WORKS) : null,
  [ARCADE.id]: arcadeOn ? arcadeVenue() : null,
};
const optionalPlaces = openAttractions(featureOn);
includeOnMap(optionalPlaces.flatMap((a) => [a.entrance, ...(a.mapPoints ?? [])]));

const world = new World(scene, { touch, venues: optionalPlaces.map((a) => VENUES[a.id]).filter(Boolean), interiors: interiorsOn, theatre: theatreOn, arcade: arcadeOn });
world.setQuality({ shadowMapSize: qualityPreset.shadowMapSize, snowScale: qualityPreset.snowScale });
const train = new Train(scene);
const player = new Player(world.physics, train);
const ball = new Ball(scene, world.physics, world.pitch);
const football = new FootballScoring({ peerId: randomNonce(12), pitch: world.pitch });
const race = new RaceRun();
const board = new RaceBoard();
for (const [id, ms] of Object.entries(save.races)) board.record(id, "me", "You", ms);
const raceView = new RaceView(scene);
raceView.group.visible = featureEnabled(config, "RACES");
const vortexView = featureEnabled(config, "VORTEX_LAB") ? new VortexView(scene, { touch }) : null;
const pitView = pitField ? new PitView(scene, { touch, field: pitField, material: world.mats.matte, ground: world.physics.terrain, winter: world.winter }) : null;
const trailView = trailVenueObj ? new TrailView(scene, { touch, field: trailVenueObj.field, material: world.mats.matte, ground: world.physics.terrain, winter: world.winter }) : null;
const publicWorksView = publicWorksOn
  ? new PublicWorksView(scene, {
      manifest: PUBLIC_WORKS,
      physics: world.physics,
      touch,
      onCeremony: () => publicWorksCeremony(),
    })
  : null;
world.useSurfaceLayer(); // everything so far is above ground
camera.layers.enable(1);
const foundry = foundryOn ? createFoundryArea({ scene, ground: world.physics.terrain, touch }) : null;
foundry?.setLayer(world.surfaceLayer);
const activeInteriorRooms = interiorRoomsFor({ interiors: interiorsOn, theatre: theatreOn, hiveVenues: hiveVenuesOn, arcade: arcadeOn });
const interiors = activeInteriorRooms.length ? createInteriorSystem({ scene, world, touch, rooms: activeInteriorRooms }) : null;
interiors?.setLayer(world.surfaceLayer);
const theatreShow = theatreOn ? new TheatreShow({ adapter: createMockChatBridgeAdapter() }) : null;
const theatreView = theatreOn ? new TheatreView({ scene, world, touch, tier: qualityMode === "auto" ? "medium" : qualityMode }) : null;
theatreView?.setLayer(world.surfaceLayer);
const hiveVenueView =
  hiveVenuesOn
    ? new HiveVenueView({ scene, venue: HIVE_VENUES["grommet-grooves"], room: GROMMET_GROOVES_INTERIOR, touch })
    : null;
hiveVenueView?.setLayer(world.surfaceLayer);
const arcadeCatalog = arcadeOn ? buildArcadeCatalog(config.ARCADE) : null;
const arcadeView = arcadeOn ? new ArcadeView({ scene, world, touch, tier: qualityMode === "auto" ? "medium" : qualityMode }) : null;
arcadeView?.setLayer(world.surfaceLayer);
const puzzle = new CavernPuzzle({ saved: save.cavern, town: townSalt(config) });
const mining = featureEnabled(config, "CAVERN") && featureEnabled(config, "MINING");
world.physics.under = cavernPhysics(
  () => puzzle.open,
  mining ? { shapes: CAVERN_WITH_MINE, barriers: sealBarriers((id) => sealStatus(mineState(), id, serviceNow()) === "open") } : {},
);
const cavern = new CavernView(scene, world.physics, mining ? { shapes: CAVERN_WITH_MINE, lamps: MINE_LAMPS, decorate: mineDecor } : {});
const mineView = mining ? new MineView(cavern.group, { onBoom: (seal) => mineBoom(seal) }) : null;
const RIVETS = world.rivets.length;
save.rivets = save.rivets.filter((id) => Number.isInteger(id) && id >= 0 && id < RIVETS);

let me = null; // { secret, room, pass, invites }
let myPass = null;
let avatar = null;
let net = null;
let ledger = null;
let inTown = false;
let discordSession = null;
let discordRefreshing = false;
let discordRenewTimer = null;
let agentController = null;
let agentMode = false;
const presenceId = randomNonce(16);
let presence = null;
const others = new Map(); // peerId -> { avatar, name, target, ... }
const muted = new Set(); // player keys

const allFound = () => save.rivets.length >= RIVETS;
const profile = () => ({ look: save.look, rivets: save.rivets.length });
const peerName = (p) =>
  p?.kind === "agent"
    ? agentDisplayName(p.pass?.name ?? p.name)
    : (p?.pass?.name ?? p?.name ?? "Resident");

// ---------- Attractions, kiosks and shop audio ----------

const nav = createNavigationState();
const kioskModal = new KioskModal({ root: $("kiosk") });
const mapModal = new KioskModal({ root: $("map-dialog") });
let grommetView = null;
let openKioskId = null;
let hiveVenuePanelView = null;
let hiveVenueSession = null;
let hiveVenueRoomId = null;
let hiveLastAgentMessageId = "";
let hiveGrommetSpeechUntil = 0;
let miniPlayer = null;
let poiDistanceNode = null;
const POI_PENDING_KEY = "rivet:poi:" + location.pathname;

function refreshMusicUI(state = music.view()) {
  miniPlayer?.refresh(state);
  grommetView?.refresh(state);
}

function refreshFootballUI() {
  const node = $("football-score");
  if (!node) return;
  const score = football.view().score;
  node.textContent = `Football · North ${score.north} — ${score.south} South`;
}

function resetBallForFootball(ballSeq, local) {
  const resetFrom = Number.isSafeInteger(ballSeq) && ballSeq >= 0 ? ballSeq : ball.seq;
  ball.reset();
  ball.seq = Math.max(ball.seq, resetFrom + 1);
  ball.mine = false;
  if (local && net?.players.size) net.broadcast(net.ball, ball.packet());
}

function celebrateFootballGoal(side) {
  const label = FOOTBALL_END_LABELS[side] ?? "Pitch";
  const score = football.view().score;
  const summary = `North ${score.north} — ${score.south} South`;
  toast(`Goal at the ${label.toLowerCase()} end! ${summary}`, false, 5000);
  line(null, `Goal at the ${label.toLowerCase()} end — ${summary}`);
  sound.play("all");
  avatar?.play(4);
  for (const other of others.values()) other.avatar.play(4);
}

function applyFootballResult(result, local) {
  if (agentMode || !result?.accepted) return;
  const { message, event } = result;
  if (local && net?.players.size) {
    net.broadcast(net.score, message);
  }
  if (event === "goal" || event === "reset") {
    resetBallForFootball(message.ballSeq, local);
    refreshFootballUI();
    if (event === "goal") celebrateFootballGoal(message.side);
    else toast("Football score reset.", false, 4000);
  } else {
    refreshFootballUI();
  }
}

function onLocalFootballGoal(goal) {
  const result = football.observeGoal({ side: goal.side, ballSeq: ball.seq });
  applyFootballResult(result, true);
}

function checkFootballGoal(previous) {
  if (!inTown || agentMode) return;
  const goal = detectFootballGoal(previous, ball.p, world.pitch);
  if (goal) onLocalFootballGoal(goal);
}

function resetFootballScore() {
  const result = football.resetScore({ ballSeq: ball.seq });
  applyFootballResult(result, true);
}

function footballControls() {
  return [
    el("h3", {}, "Football"),
    el("p", { className: "note" }, "The football score, goal events and resets are shared peer-to-peer. Any resident can claim a goal or reset the score; there is no authoritative match server."),
    confirmButton("Reset football score", "Sure? Reset score", resetFootballScore),
  ];
}

const music = new StorefrontMusic({
  config,
  speakerPosition: getAttraction("grommet-grooves").speaker,
  getSession: () =>
    discordSession ? { ...discordSession, auth: config.DISCORD_AUTH } : null,
  initialSettings: {
    volume: save.musicVolume,
    consent: save.listenConsent,
    shared: save.sharePlayback,
  },
  isMuted: () => sound.muted,
  externalVolume: true,
  onUpdate: (state) => refreshMusicUI(state),
  onSettingsChange: (settings) => {
    save.musicVolume = settings.volume;
    save.listenVolume = settings.volume;
    save.listenConsent = settings.consent;
    save.sharePlayback = settings.shared;
    sound.applyAudioSettings({ musicVolume: settings.volume });
    persist();
  },
});
miniPlayer = createMiniPlayer({
  music,
  onOpen: () => {
    const attraction = getAttraction("grommet-grooves");
    if (attraction) openKiosk(attraction);
  },
});
$("hud").append(miniPlayer.root);

let worldState = null;
let worldClient = null;
let activeWorldView = null;
let foundryPanelTimer = null;
let theatrePanelView = null;
let theatrePanelTimer = null;
let theatreCaptionKey = "";
let arcadePanelView = null;
let arcadePanelTimer = null;
let arcadeExternalReturn = null;
let lastArcadeMeetPost = -1e9;
let seated = null;
let interiorRoomId = null;
let activeKioskKind = null;
let profileApplied = false;

/** Reduced flashes, chosen under You or asked for by the device. */
const calmEffects = () =>
  save.reducedFlash === true || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);

const weatherView = new WeatherView({
  canvas: $("weather"),
  flash: $("lightning"),
  getReducedFlash: () => calmEffects(),
  getQuality: () => qualityPreset,
  getTouch: () => touch,
  isMuted: () => sound.muted,
  onThunder: () => sound.play("thunder"),
});

worldClient = new WorldClient({
  config,
  getSession: () =>
    discordSession ? { ...discordSession, auth: config.DISCORD_AUTH } : null,
  onState: (state) => handleWorldState(state),
  onError: () => {},
});

// ---------- Classic and Cinematic ----------
// Two ways to draw one town. Classic is always there to fall back to, and the
// choice is this browser's own: it is never sent anywhere.

let cine = null;
let cineGuard = null;
let cineMood = CALM_MOOD;
let cineBelow = false;
onResized = () => cine && tryCinematic((c) => c.resize());
const cinematicOffered = () => featureEnabled(config, "CINEMATIC");

function stopCinematic(reason = null) {
  if (!cine) return;
  const old = cine;
  cine = null;
  try {
    old.detach(); // first, and on its own: the town must be whole even if tidying up fails
    old.dispose();
  } catch {
    /* the graphics chip may already have let go of it */
  }
  weatherView.setOverlay(true);
  renderer.setRenderTarget(null);
  renderer.shadowMap.needsUpdate = true;
  if (reason) toast(fallbackText(reason), true, 9000);
  if (openPanel === "you") showPanel("you");
}

function startCinematic() {
  if (cine || !cinematicOffered()) return;
  try {
    const tier = startTier(qualityMode);
    cine = new CinematicRenderer({ renderer, scene, world, touch, tier });
    cine.attach();
    cineGuard = createGuard(tier);
    weatherView.setOverlay(false);
  } catch (error) {
    console.error(error);
    if (cine) stopCinematic(error?.reason ?? "failed");
    else toast(fallbackText(error?.reason ?? "failed"), true, 9000);
  }
}

/** Every step of Cinematic runs through here: if one throws, the town is on Classic by the time this returns false. */
function tryCinematic(step) {
  try {
    step(cine);
    return true;
  } catch (error) {
    console.error(error);
    stopCinematic("failed");
    return false;
  }
}

/** Changes how the town is drawn. Where you are, who's here and what's happening don't change. */
function setRenderer(mode) {
  save.renderer = cleanRenderer(mode);
  persist();
  if (save.renderer === "cinematic") startCinematic();
  else stopCinematic();
}

function drawTown(dt, now, night) {
  if (!cine) return renderer.render(scene, camera);
  cineMood = easeMood(cineMood, moodFor(worldState?.weather ?? null, { winter: world.winter, below: wasBelow }), dt, wasBelow === cineBelow ? 5 : 0);
  cineBelow = wasBelow;
  cine.mood = cineMood;
  cine.flash.level = weatherView.sheltered ? 0 : weatherView.flashNow;
  if (!tryCinematic((c) => c.render(camera, { dt, now, night, below: wasBelow }))) renderer.render(scene, camera);
}

function watchCinematic(dtMs) {
  if (!cine) return;
  const verdict = stepGuard(cineGuard, { dtMs, hidden: document.hidden, atFloor: !governor.adaptive || governor.pixelRatio <= governor.minPixelRatio + 0.01 });
  if (verdict === "step") tryCinematic((c) => c.setTier(cineGuard.tier));
  // The saved choice stays: next visit may be on a better day.
  else if (verdict === "giveup") stopCinematic("slow");
}
canvas.addEventListener("webglcontextlost", () => stopCinematic("lost"));

// ---------- Graphics quality and diagnostics ----------

const perf = { visible: save.perf, timer: 0, frames: 0, fps: 0 };

function updatePerfStatic() {
  $("perf-scale").textContent = `${pixelRatio.toFixed(2)}×`;
  $("perf-preset").textContent = cine ? `${qualityPreset.label} · Cinematic ${cine.budget.tier}` : qualityPreset.label;
}

function applyPerfVisibility() {
  const box = $("perf");
  box.hidden = !perf.visible;
  if (!perf.visible) return;
  perf.timer = 0;
  perf.frames = 0;
  perf.fps = 0;
  $("perf-fps").textContent = "—";
  $("perf-calls").textContent = "—";
  $("perf-tris").textContent = "—";
  updatePerfStatic();
}

function updatePerfOverlay(raw) {
  if (!perf.visible) return;
  if (Number.isFinite(raw) && raw > 0 && raw < 0.5) {
    perf.timer += raw;
    perf.frames += 1;
  }
  if (perf.timer >= 0.25) {
    perf.fps = perf.frames / perf.timer;
    perf.timer = 0;
    perf.frames = 0;
    const info = cine ? cine.stats : renderer.info.render;
    $("perf-fps").textContent = perf.fps.toFixed(0);
    $("perf-calls").textContent = String(info.calls);
    $("perf-tris").textContent = info.triangles.toLocaleString();
    updatePerfStatic();
  }
}

function applyQuality(mode) {
  qualityMode = cleanQuality(mode);
  save.graphics = qualityMode;
  persist();
  qualityPreset = presetFor(qualityMode, { devicePixelRatio, touch });
  world.setQuality({ shadowMapSize: qualityPreset.shadowMapSize, snowScale: qualityPreset.snowScale });
  governor = createGovernor({
    minPixelRatio: qualityPreset.minPixelRatio,
    maxPixelRatio: qualityPreset.maxPixelRatio,
    adaptive: qualityPreset.adaptive,
    initial: qualityPreset.maxPixelRatio,
  });
  pixelRatio = governor.pixelRatio;
  resize();
  renderer.shadowMap.needsUpdate = true;
  if (cine) {
    cineGuard = createGuard(startTier(qualityMode));
    if (cine.budget.tier !== cineGuard.tier) tryCinematic((c) => c.setTier(cineGuard.tier));
  }
  updatePerfStatic();
}

// ---------- The gate ----------

function ticket(aside, ...body) {
  $("gate").replaceChildren(el("div", { className: "ticket" }, el("header", {}, el("h1", {}, config.TOWN_NAME), el("span", {}, aside)), ...body));
}

function lookPicker(onChange = () => {}) {
  const group = (title, key, items, swatch) => {
    const box = el("div", { className: swatch ? "swatches" : "choices" });
    items.forEach((item, i) => {
      if (key === "hat" && i === LAMP_HAT && !save.hearts) return; // found, not picked
      box.append(
        el(
          "button",
          {
            type: "button",
            "aria-pressed": String(save.look[key] === i),
            "aria-label": `${title} ${swatch ? i + 1 : item}`,
            style: swatch ? `background:${item}` : "",
            onclick: (e) => {
              save.look[key] = i;
              for (const b of box.children) b.setAttribute("aria-pressed", String(b === e.currentTarget));
              persist();
              onChange();
            },
          },
          swatch ? "" : item,
        ),
      );
    });
    return el("fieldset", {}, el("legend", {}, title), box);
  };
  return [group("Coat", "coat", COATS, true), group("Skin", "skin", SKINS, true), group("Hat", "hat", HATS, false)];
}

/** A form that asks for a name and look, then runs `submit(name)`. */
function nameForm(button, submit, intro) {
  const name = el("input", { type: "text", maxLength: 16, required: true, autocomplete: "nickname", value: save.lastName ?? "" });
  const err = el("p", { className: "error", role: "alert", hidden: true });
  const go = el("button", { className: "btn go", type: "submit" }, button);
  return el(
    "form",
    {
      className: "body",
      onsubmit: async (e) => {
        e.preventDefault();
        const n = cleanName(name.value);
        if (!n) {
          err.textContent = "Type a name first.";
          err.hidden = false;
          return name.focus();
        }
        go.disabled = true;
        try {
          save.lastName = n;
          await submit(n);
        } catch (x) {
          err.textContent = x.message;
          err.hidden = false;
          go.disabled = false;
        }
      },
    },
    intro,
    el("label", { className: "field" }, el("span", {}, "Your name"), name),
    ...lookPicker(),
    err,
    go,
  );
}

async function enterWith(pass) {
  me = pass;
  save.me = pass;
  persist();
  await enter();
}

// ---------- Discord resident gate ----------

const discordEnabled = () => config.DISCORD_AUTH?.ENABLED === true;
const discordReturnUrl = () => config.DISCORD_AUTH.RETURN_URL || location.origin + location.pathname;
const discordPlayerKey = () =>
  save.discord?.secret && save.discord?.publicKey
    ? { secret: save.discord.secret, publicKey: save.discord.publicKey }
    : null;

async function ensureDiscordKey() {
  const existing = save.discord ?? {};
  if (existing.secret) {
    try {
      const publicKey = await publicKeyForSecret(existing.secret);
      if (!existing.publicKey || existing.publicKey === publicKey) {
        save.discord = { ...existing, publicKey };
        persist();
        return save.discord;
      }
    } catch {
      /* regenerate below */
    }
  }
  const key = await generatePlayerKey();
  save.discord = { secret: key.secret, publicKey: key.publicKey };
  persist();
  return save.discord;
}

function rememberDiscordSession(session) {
  const keys = save.discord;
  const remembered = attachResidentKey(session, keys);
  discordSession = remembered;
  save.discord = {
    ...keys,
    refreshToken: session.refreshToken,
    resident: session.resident,
  };
  persist();
  return remembered;
}

function clearDiscordToken() {
  discordSession = null;
  if (!save.discord) return;
  const { secret, publicKey } = save.discord;
  if (secret && publicKey) save.discord = { secret, publicKey };
  else delete save.discord;
  persist();
}

async function refreshDiscordSession() {
  const d = save.discord;
  if (!d?.secret || !d.publicKey || !d.refreshToken) throw new AuthClientError("invalid_session");
  const session = await refreshSession({
    auth: config.DISCORD_AUTH,
    secret: d.secret,
    publicKey: d.publicKey,
    refreshToken: d.refreshToken,
  });
  return rememberDiscordSession(session);
}

async function exchangeDiscordTicket(ticket) {
  const d = save.discord;
  if (!d?.secret || !d.publicKey) throw new AuthClientError("invalid_player_key");
  const session = await exchangeTicket({
    auth: config.DISCORD_AUTH,
    secret: d.secret,
    publicKey: d.publicKey,
    ticket,
  });
  return rememberDiscordSession(session);
}

async function startDiscordLogin(button, err) {
  const configError = validateDiscordConfig(config.DISCORD_AUTH);
  if (configError) {
    err.textContent = configError;
    err.hidden = false;
    return;
  }
  button.disabled = true;
  err.hidden = true;
  const label = button.textContent;
  button.textContent = "Checking sign-in service…";
  try {
    const key = await ensureDiscordKey();
    await checkService({ auth: config.DISCORD_AUTH });
    rememberDestinationHash();
    location.assign(startUrl(config.DISCORD_AUTH, key.publicKey, discordReturnUrl()));
  } catch (error) {
    button.disabled = false;
    button.replaceChildren(
      el("span", { className: "discord-mark", "aria-hidden": "true" }),
      label,
    );
    err.textContent = describeAuthError(error?.code ?? "service_offline");
    err.hidden = false;
  }
}

function showDiscordLogin(error) {
  const configError = validateDiscordConfig(config.DISCORD_AUTH);
  const err = el("p", {
    className: "error",
    role: "alert",
    hidden: !error && !configError,
  }, configError || (error ? describeAuthError(error) : ""));
  const button = el(
    "button",
    {
      type: "button",
      className: "btn discord go",
      disabled: Boolean(configError),
      onclick: () => startDiscordLogin(button, err),
    },
    el("span", { className: "discord-mark", "aria-hidden": "true" }),
    configError ? "Discord sign-in unavailable" : "Sign in with Discord",
  );
  ticket(
    "Discord residence",
    el(
      "div",
      { className: "body" },
      el("p", { className: "lead" }, `Enter ${config.TOWN_NAME} with your Discord account. Only members of the town's Discord server with the Rivet role can come in.`),
      err,
      button,
      el("p", { className: "note" }, "Your browser creates a local key for this town. Your Discord sign-in and room access stay on the town's auth service."),
    ),
  );
}

function showDiscordReturning(error) {
  const saved = save.discord;
  if (!saved?.refreshToken || !saved.secret || !saved.publicKey) return showDiscordLogin(error);
  const name = saved.resident?.displayName || "resident";
  const err = el("p", { className: "error", role: "alert", hidden: !error }, error ? describeAuthError(error) : "");
  const go = el(
    "button",
    {
      type: "button",
      className: "btn go",
      onclick: async () => {
        go.disabled = true;
        const label = go.textContent;
        go.textContent = "Checking your residence…";
        err.hidden = true;
        try {
          await refreshDiscordSession();
          await enter();
        } catch (x) {
          go.disabled = false;
          go.textContent = label;
          const code = x?.code ?? "service_offline";
          if (TOKEN_CLEAR_CODES.has(code)) {
            clearDiscordToken();
            return showDiscordLogin(code);
          }
          err.textContent = describeAuthError(code);
          err.hidden = false;
        }
      },
    },
    "Enter the town",
  );
  ticket(
    "Discord resident",
    el(
      "div",
      { className: "body" },
      el("p", { className: "lead" }, "Welcome back, ", el("b", {}, name), "."),
      el("p", { className: "note" }, "Your Discord residence is verified by this town's auth service."),
      err,
      go,
      el("button", { type: "button", className: "btn quiet", onclick: signOutDiscord }, "Sign out"),
    ),
  );
}

async function signOutDiscord() {
  await stopPresence();
  voice.dispose();
  stopRace();
  music.dispose();
  worldClient?.dispose();
  weatherView?.stop();
  const d = save.discord;
  if (d?.refreshToken && d.secret && d.publicKey && !validateDiscordConfig(config.DISCORD_AUTH)) {
    try {
      await revokeSession({
        auth: config.DISCORD_AUTH,
        secret: d.secret,
        publicKey: d.publicKey,
        refreshToken: d.refreshToken,
      });
    } catch {
      /* sign out locally even if the service is offline */
    }
  }
  clearInterval(discordRenewTimer);
  discordRenewTimer = null;
  agentController = null;
  agentMode = false;
  delete window.rivetAgent;
  net?.leave();
  net = null;
  discordSession = null;
  delete save.discord;
  persist();
  location.reload();
}

function leaveDiscordTown(code) {
  voice.dispose();
  stopRace();
  if (kioskModal.isOpen) kioskModal.close("left-town");
  if (mapModal.isOpen) mapModal.close("left-town");
  music.dispose();
  worldClient?.stop();
  weatherView?.stop();
  world.setHatchVisible(false);
  world.setConstructionObjects([]);
  world.setConstructionPreview(null);
  activeWorldView?.dispose?.();
  activeWorldView = null;
  arcadeExternalReturn = null;
  worldState = null;
  profileApplied = false;
  void stopPresence();
  clearInterval(discordRenewTimer);
  discordRenewTimer = null;
  agentController = null;
  agentMode = false;
  delete window.rivetAgent;
  net?.leave();
  net = null;
  if (avatar) {
    avatar.dispose();
    avatar = null;
  }
  for (const o of others.values()) {
    scene.remove(o.avatar.root);
    o.avatar.dispose?.();
  }
  others.clear();
  inTown = false;
  input.enabled = false;
  $("hud").hidden = true;
  $("panel").hidden = true;
  openPanel = null;
  $("gate").hidden = false;
  // Being offline isn't being signed out: keep the session so one click gets back in.
  if (TOKEN_CLEAR_CODES.has(code)) {
    clearDiscordToken();
    showDiscordLogin(code);
  } else {
    discordSession = null;
    showDiscordReturning(code);
  }
}

function presenceSnapshot() {
  return (
    presence?.snapshot?.() ?? {
      status: "idle",
      errorCategory: null,
      retryAttempt: 0,
      lastConfirmedAt: 0,
      expiresAt: 0,
      active: false,
    }
  );
}

function updatePresencePanel() {
  const snap = presenceSnapshot();
  const text = describePresenceStatus(snap);
  for (const id of ["presence-state", "people-presence"]) {
    const node = $(id);
    if (!node) continue;
    node.textContent = text;
    node.dataset.status = snap.status;
  }
  const detail = $("presence-detail");
  if (detail) detail.textContent = presenceStatusDetail(snap);
}

function startPresence() {
  if (!discordEnabled() || !discordSession) return;
  if (!presence) {
    presence = new PresenceController({
      presenceId,
      getSession: () => discordSession,
      getAuth: () => config.DISCORD_AUTH,
      onUpdate: (snap) => {
        updatePresencePanel();
        if (agentMode && snap.errorCategory === "session") void renewDiscordSession(true);
      },
    });
  }
  void presence.start();
}

async function stopPresence() {
  if (!presence) return;
  await presence.stop();
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && inTown) {
    input.cancel?.();
    if (discordSession) {
      void presence?.wake();
      void renewDiscordSession();
      void worldClient?.refreshState();
    }
    if (arcadeExternalReturn && !arcadeExternalReturn.returned) {
      arcadeExternalReturn.returned = true;
      arcadePanelView?.refresh();
      toast(`Back in ${ARCADE.name} — your Rivet session is active.`, false, 5500);
    }
  }
});
addEventListener("online", () => {
  if (inTown && discordSession) void presence?.wake();
  arcadePanelView?.refresh();
});
addEventListener("offline", () => {
  arcadePanelView?.refresh();
});
addEventListener("focus", () => {
  if (inTown && discordSession && presence?.status !== "confirmed") void presence?.wake();
  if (inTown && arcadeExternalReturn && !arcadeExternalReturn.returned) {
    arcadeExternalReturn.returned = true;
    input.cancel?.();
    arcadePanelView?.refresh();
    toast(`Back in ${ARCADE.name} — your Rivet session is active.`, false, 5500);
  }
});

/** How long to keep trying an unreachable auth service after the credential lapses. */
const EXPIRED_GRACE_MS = 60_000;
let expiredSince = 0;

/**
 * Renews the credential. A lapsed one is not the end of the visit: after a
 * laptop sleeps it is always stale, and the 8-hour session behind it is fine.
 * Only the auth service saying no, or staying unreachable, sends us out.
 */
async function renewDiscordSession(force = false) {
  if (!inTown || !discordSession || discordRefreshing) return;
  if (!force && !credentialNeedsRefresh(discordSession.payload, Date.now(), 60_000)) return;
  discordRefreshing = true;
  try {
    const session = await refreshDiscordSession();
    if (!inTown) return;
    expiredSince = 0;
    discordSession = session;
    if (myPass) {
      myPass.kind = session.kind ?? "human";
      myPass.name = session.kind === "agent"
        ? agentDisplayName(session.resident.displayName)
        : session.resident.displayName;
    }
    await net?.updateCredential(session.credential);
    void presence?.wake();
  } catch (error) {
    if (!inTown) return;
    const code = error?.code ?? "service_offline";
    const reason = residenceFailureReason({ code, payload: discordSession?.payload, now: Date.now() });
    if (reason === "credential_expired") {
      if (!expiredSince) {
        expiredSince = Date.now();
        toast("Reconnecting to the town's sign-in service…", true, 7000);
      }
      if (Date.now() - expiredSince < EXPIRED_GRACE_MS) return; // the timer tries again
    }
    if (reason) leaveDiscordTown(reason);
    else toast(describeAuthError(code), true, 7000);
  } finally {
    discordRefreshing = false;
  }
}

function startDiscordRenewal() {
  clearInterval(discordRenewTimer);
  expiredSince = 0;
  discordRenewTimer = setInterval(() => renewDiscordSession(), 5000);
}

async function processDiscordGate() {
  const legacyHash = /^#(invite|pass)=/.test(location.hash);
  const authHash = parseAuthHash(location.hash);
  if (legacyHash || authHash) history.replaceState(null, "", location.pathname);
  if (validateDiscordConfig(config.DISCORD_AUTH)) return showDiscordLogin();
  if (legacyHash) return showDiscordLogin("invite_disabled");
  if (authHash?.error) {
    if (TOKEN_CLEAR_CODES.has(authHash.error)) {
      clearDiscordToken();
    }
    return showDiscordLogin(authHash.error);
  }
  if (authHash && "ticket" in authHash) {
    ticket("Discord residence", el("div", { className: "body" }, el("p", { className: "note" }, "Signing you in with Discord…")));
    if (!discordPlayerKey()) return showDiscordLogin("invalid_player_key");
    try {
      await exchangeDiscordTicket(authHash.ticket);
      await enter();
    } catch (error) {
      const code = error?.code ?? "service_offline";
      if (TOKEN_CLEAR_CODES.has(code)) {
        clearDiscordToken();
      }
      return showDiscordLogin(code);
    }
    return;
  }
  if (save.discord?.refreshToken && save.discord?.secret) return showDiscordReturning();
  showDiscordLogin();
}

function showGate(error) {
  if (save.me) return showReturning(error);
  const known = !!config.FOUNDER;
  const paste = el("textarea", { placeholder: "Paste an invite link here", "aria-label": "Invite link", spellcheck: false });
  const err = el("p", { className: "error", role: "alert", hidden: !error }, error ?? "");
  const open = async () => {
    try {
      await useCode(paste.value);
    } catch (x) {
      err.textContent = x.message;
      err.hidden = false;
    }
  };
  ticket(
    "Admission by invite",
    el(
      "div",
      { className: "body" },
      el("p", { className: "lead" }, "You need an invite to come in. Anyone who already lives here can send you one."),
      paste,
      err,
      el("button", { type: "button", className: "btn", onclick: open }, "Use this invite"),
    ),
    !known &&
      el(
        "div",
        { className: "stub" },
        el("p", { className: "note" }, "Nobody runs this town yet. If this is your site, claim it and you'll be the one who sends the first invites."),
        el("button", { type: "button", className: "link", onclick: showFounding }, "Claim this town"),
      ),
  );
}

function showFounding() {
  ticket(
    "Founder",
    nameForm(
      "Claim the town",
      async (n) => enterWith(await foundTown(n)),
      el("p", { className: "lead" }, "You'll be the founder. Every invite will trace back to you."),
    ),
  );
}

async function showInvite(code) {
  const inv = await readInvite(code);
  ticket(
    "Admit one",
    nameForm(
      "Enter the town",
      async (n) => {
        const pass = await claimInvite(inv, n);
        history.replaceState(null, "", location.pathname);
        await enterWith(pass);
      },
      el("p", { className: "lead" }, el("b", {}, inv.inviter.name), " invited you to town."),
    ),
  );
}

function showReturning(error) {
  let pass;
  try {
    pass = parsePass(save.me.pass);
  } catch {
    delete save.me;
    persist();
    return showGate("Your saved pass was damaged. You'll need a new invite.");
  }
  const go = el(
    "button",
    {
      type: "button",
      className: "btn go",
      onclick: async () => {
        go.disabled = true;
        try {
          await enterWith(save.me);
        } catch (x) {
          showReturning(x.message);
        }
      },
    },
    "Enter the town",
  );
  ticket(
    pass.invitedBy ? "Resident" : "Founder",
    el(
      "div",
      { className: "body" },
      el("p", { className: "lead" }, "Welcome back, ", el("b", {}, pass.name), "."),
      error && el("p", { className: "error", role: "alert" }, error),
      go,
    ),
  );
}

/** Accepts an invite link, a pass link, or either code on its own. */
async function useCode(text) {
  text = text.trim();
  const moved = text.match(/#pass=([\w-]+)/);
  if (moved) {
    let p;
    try {
      p = JSON.parse(new TextDecoder().decode(unb64(moved[1])));
    } catch {
      throw new Error("That pass link is incomplete. Copy the whole link and try again.");
    }
    await checkPass(p.pass, config.FOUNDER);
    history.replaceState(null, "", location.pathname);
    save.me = { secret: p.secret, room: p.room, pass: p.pass, invites: Array.isArray(p.invites) ? p.invites : [] };
    if (Array.isArray(p.rivets)) save.rivets = [...new Set([...save.rivets, ...p.rivets])].filter((i) => Number.isInteger(i) && i >= 0 && i < RIVETS);
    persist();
    return showReturning();
  }
  const code = text.match(/#invite=([\w.-]+)/)?.[1] ?? text;
  if (!code) throw new Error("Paste an invite link first.");
  await showInvite(code);
}

async function openGate() {
  if (discordEnabled()) return processDiscordGate();
  if (/^#(invite|pass)=/.test(location.hash)) {
    if (save.me && location.hash.startsWith("#invite=")) {
      history.replaceState(null, "", location.pathname);
      return showReturning();
    }
    if (save.me) {
      // A pass link on a browser that already has a pass: ask, don't overwrite.
      const link = location.hash;
      history.replaceState(null, "", location.pathname);
      const now = parsePass(save.me.pass).name;
      return ticket(
        "Two passes",
        el(
          "div",
          { className: "body" },
          el("p", { className: "lead" }, `This browser already has a pass for ${now}. Replace it with the one from the link?`),
          el("button", { type: "button", className: "btn go", onclick: () => useCode(link).catch((x) => showReturning(x.message)) }, "Replace it"),
          el("button", { type: "button", className: "btn quiet", onclick: () => showReturning() }, `Keep ${now}`),
        ),
      );
    }
    try {
      return await useCode(location.hash);
    } catch (x) {
      history.replaceState(null, "", location.pathname);
      return showGate(x.message);
    }
  }
  showGate();
}
addEventListener("hashchange", () => !inTown && openGate());

// ---------- Going in ----------

async function enter() {
  sound.startSound(!!save.muted);
  const discord = discordEnabled() && discordSession;
  const agent = discord && discord.payload?.kind === "agent";
  agentMode = Boolean(agent);
  if (agentMode) shutPitGate();
  if (discord) {
    if (credentialExpired(discord.payload)) throw new AuthClientError("credential_expired");
    myPass = {
      name: agent ? agentDisplayName(discord.resident.displayName) : discord.resident.displayName,
      kind: agent ? "agent" : "human",
      agentId: agent ? discord.agentId : null,
      player: discord.payload.sub,
      founder: config.DISCORD_AUTH.AUDIENCE,
      generation: config.MAX_GENERATIONS,
      invitedBy: null,
      hops: [],
    };
    ledger = null;
  } else {
    myPass = await checkPass(me.pass, config.FOUNDER);
    const saved = save.ledger?.town === myPass.founder ? save.ledger : undefined;
    ledger = new Ledger(myPass.founder, saved, () => {
      save.ledger = { town: myPass.founder, ...ledger.toJSON() };
      persist();
      if (openPanel === "invite") showPanel("invite");
    });
    const problem = ledger.judge(myPass);
    if (problem === "void") throw new Error("Your pass was cancelled by someone further up your invite chain.");
  }

  avatar = createAvatar(myPass, "", save.look, allFound());
  scene.add(avatar.root);
  for (const r of world.rivets) if (save.rivets.includes(r.id)) hideRivet(r);
  showRivets();
  $("gate").hidden = true;
  $("hud").hidden = false;
  inTown = true;
  input.enabled = true;
  foundry?.start();
  if (discord) startPresence();
  player.spawn();
  if (!interiors && save.interior) {
    delete save.interior;
    persist();
  }
  if (interiors) {
    const recovered = interiors.recover(save.interior);
    if (recovered?.x != null) {
      player.teleport(recovered.x, recovered.y, recovered.z, recovered.yaw);
      if (recovered.roomId) {
        save.interior = { roomId: recovered.roomId };
        interiorRoomId = recovered.roomId;
      } else {
        delete save.interior;
        interiorRoomId = null;
      }
    } else if (save.interior) {
      delete save.interior;
      interiorRoomId = null;
    }
    persist();
  }
  profileApplied = false;
  worldState = null;
  weatherView.setWeather(null);
  world.setConstructionObjects([]);
  world.setHatchVisible(hatchAvailable());
  refreshMusicUI();
  refreshFootballUI();
  consumeDestination();
  updatePoiHud();
  worldClient.disabled = agentMode || config.WORLD?.ENABLED !== true;
  if (!agentMode) {
    void music.prepare().catch(() => {});
    if (worldClient.enabled) worldClient.start();
  }
  if (deployment.isTest) {
    const problems = testProfileConfigProblems(config);
    if (problems.length) toast(`Test profile needs attention: ${problems.join(" ")}`, true, 12000);
  }
  setTimeout(() => $("keys").classList.add("gone"), 14000);
  if (!storageWorks) toast(discord ? "This browser isn't saving data, so you'll need to sign in with Discord again next time." : "This browser isn't saving data, so your pass will be lost when you close the tab. Copy your pass link from You.", true, 12000);

  const discordNet = discord
    ? {
        credential: discord.credential,
        secret: discord.secret,
        publicKey: discord.publicKey,
        payload: discord.payload,
        matchmaking: discord.matchmaking,
        auth: config.DISCORD_AUTH,
      }
    : null;
  net = new Net(discord ? null : me, discord ? null : myPass, discord ? null : ledger, {
    join(id, p) {
      others.set(id, makeOther(p));
      // Someone whose connection was only being rebuilt never really left.
      if (performance.now() - (lastSeen.get(p.pass.player) ?? -Infinity) > 60_000) {
        line(null, `${peerName(p)} came to town`);
        sound.play("join");
      }
      net.send(net.state, player.packet(avatar.emote), id);
      if (!agentMode) {
        if (ball.seq) net.send(net.ball, ball.packet(), id);
        music.sendSnapshotTo(id);
        if (puzzle.rev > 0 || puzzle.open) net.send(net.cave, puzzle.message(), id);
        if (Object.keys(save.races).length) net.send(net.race, { k: "bests", times: save.races }, id);
        if (football.view().rev > 0) net.send(net.score, football.snapshot(), id);
        if (vortexView && vortex.rev > 0) net.send(net.lab, vortex.message("sync"), id);
      }
      if (!agentMode && p.kind !== "agent") voice.greet(id, net);
      refreshPeople();
    },
    leave(id, p, removed, reason) {
      music.forgetPeer(id);
      football.forgetPeer(id);
      voice.forget(id);
      if (vortex.forget(id)) labNews(`The lab shut itself down when ${peerName(p)} left`);
      others.get(id)?.avatar.dispose();
      others.delete(id);
      if (removed === null) lastSeen.set(p.pass.player, performance.now());
      else {
        let ending;
        if (reason === "expired") ending = "left town (access expired)";
        else if (reason === "replaced") ending = "left town (replaced)";
        else if (reason) ending = "left town (access ended)";
        else ending = removed ? (discordEnabled() ? "left town (access ended)" : "had their pass cancelled") : "left town";
        line(null, `${peerName(p)} ${ending}`);
        sound.play("leave");
      }
      refreshPeople();
    },
    look(id, p) {
      others.get(id)?.avatar.setLook(p.look, p.rivets >= RIVETS);
      refreshPeople();
    },
    state(id, d) {
      const o = others.get(id);
      if (!o || !Array.isArray(d) || d.length !== 8 || !d.every(Number.isFinite)) return;
      const lim = (v, m) => Math.max(-m, Math.min(m, v));
      const car = Number.isInteger(d[7]) && d[7] >= 0 && d[7] < train.cars.length ? d[7] : -1;
      const target = { x: lim(d[0], 200), y: lim(d[1], 80), z: lim(d[2], 200), yaw: d[3], speed: lim(d[4], 12), air: !!d[5], car };
      if (d[6] !== o.emote) {
        o.emote = d[6];
        o.avatar.play((d[6] >= 1 && d[6] <= EMOTES.length) || d[6] === SWING ? d[6] : 0);
      }
      // Stepping on or off the train changes what the numbers are relative to.
      if (o.target?.car !== car) o.snap = true;
      o.target = target;
      if (car < 0) {
        o.seenAt = { x: target.x, y: target.y, z: target.z };
        o.witness?.see(o.seenAt, performance.now());
      }
    },
    say(id, text) {
      const o = others.get(id);
      if (!o || !text.trim() || muted.has(o.key)) return;
      o.avatar.say(text);
      line(o.name, text);
      sound.play("say");
    },
    ball: (id, d) => {
      if (agentMode) return;
      const before = { x: ball.p.x, y: ball.p.y, z: ball.p.z };
      ball.receive(d);
      checkFootballGoal(before);
    },
    shop: (id, d) => {
      if (!agentMode && others.has(id)) music.receive(d, id);
    },
    score: (id, d) => {
      if (agentMode || !others.has(id)) return;
      const result = football.receive(d, id);
      if (result.accepted) applyFootballResult(result, false);
    },
    cave: receiveCave,
    race: receiveRace,
    lab: receiveLab,
    pit: receivePit,
    works: receiveWorks,
    voice: (id, d) =>
      others.has(id) &&
      others.get(id).kind !== "agent" &&
      featureEnabled(config, "VOICE") &&
      allowed(others.get(id), "voice", 15, 30) &&
      voice.receive(id, d),
    stream: (id, stream) => {
      if (others.get(id)?.kind === "agent") return;
      if (discordSession?.payload?.kind === "agent") return;
      if (featureEnabled(config, "VOICE")) voice.receiveStream(id, stream);
    },
    refused(reason) {
      const outcome = classifyRefusal(reason, discordEnabled() ? "discord" : "invite");
      if (refusedOnce.has(outcome.reason)) return;
      refusedOnce.add(outcome.reason);
      toast(outcome.notice, true, outcome.peerLocal ? 8000 : 15000);
    },
    expired() {
      if (discordEnabled() && inTown) void renewDiscordSession(true);
    },
    error(e) {
      if (e.code === "peer-connect-failed" && !warnedConnect) {
        warnedConnect = true;
        toast("A player is trying to join, but one of your networks is blocking the connection. Switching between Wi-Fi and mobile data often fixes it.", true, 12000);
      }
    },
  }, discord ? { mode: "discord", discord: discordNet } : undefined);
  if (agent) {
    const startSettings = save.agent ?? {};
    agentController = createAgentController({
      name: discord.resident.displayName,
      agentId: discord.agentId,
      capabilities: discordSession?.capabilities ?? [],
      patrolEnabled: startSettings.patrol !== false,
      landmarks: { ...AGENT_LANDMARKS, ...(interiors?.agentLandmarks() ?? {}) },
      ops: {
        player,
        physics: world.physics,
        attractions: ATTRACTIONS,
        findPath: (physics, from, to, options) => {
          const route = interiors?.routePath(physics, from, to, options, (p, f, t, o) => findPath(p, f, t, o));
          return route ?? findPath(physics, from, to, options);
        },
        interiorTarget: (pos) => interiors?.agentTarget(pos) ?? null,
        interactInterior: (target) => interactInteriorForAgent(target),
        getOthers: () =>
          [...others.values()].map((other) => ({
            name: other.rawName ?? other.name,
            kind: other.kind ?? "human",
            x: other.pos.x,
            y: other.pos.y,
            z: other.pos.z,
          })),
        getWeather: () => worldState?.weather?.type ?? null,
        getScenario: () => worldState?.scenario ?? null,
        getDiscoveryRadius: () => worldState?.scenario?.discoveryRadius ?? null,
        hatchAvailable: () => hatchAvailable(),
        enterCavern: () => {
          if (!nearHatch()) return { ok: false, error: "no_target" };
          enterCavern();
          return { ok: true };
        },
        leaveCavern: () => {
          if (!isBelow()) return { ok: false, error: "no_target" };
          leaveCavern();
          return { ok: true };
        },
        say: (text) => {
          avatar.say(text);
          line(myPass.name, text);
          net?.broadcast(net.say, text);
        },
        wave: () => {
          player.vel.x = 0;
          player.vel.z = 0;
          avatar.play(1);
          sendState(true);
        },
      },
    });
    if (startSettings.paused === true) agentController.setPaused(true);
    window.rivetAgent = {
      execute: (input) => agentController?.execute(input) ?? { ok: false, error: "not_connected" },
      status: () => agentController?.status() ?? null,
      setSayEnabled: (enabled) => agentController?.setSayEnabled(enabled) ?? false,
      setPatrol: (enabled) => agentController?.setPatrol(enabled) ?? false,
      pause: (paused) => agentController?.setPaused(paused) ?? false,
      disconnect: () => signOutDiscord(),
    };
  }
  music.setTransport({
    broadcast: (message) => net?.broadcast(net.shop, message),
    sendTo: (message, id) => net && net.send(net.shop, message, id),
  });
  if (discord) {
    const navInvite = document.querySelector('[data-panel="invite"]');
    if (navInvite) navInvite.textContent = "Resident";
    startDiscordRenewal();
  }
  try {
    await net.start(profile());
    if (net.self) {
      football.setPeerId(net.self);
      vortex.self = net.self;
    }
  } catch (e) {
    console.error(e);
    toast("Couldn't start multiplayer. You can look around, but nobody else will show up until you reload.", true, 12000);
  }
}
const refusedOnce = new Set();
const lastSeen = new Map(); // player key -> when a rebuilt connection dropped
let warnedConnect = false;
addEventListener("pagehide", () => {
  if (hiveVenueSession) {
    void hiveVenueSession.leaveVenue("left_town");
    hiveVenueSession.dispose();
    hiveVenueSession = null;
  }
  voice.dispose();
  music.dispose();
  worldClient?.dispose();
  weatherView?.stop();
  void stopPresence();
  net?.leave();
});
addEventListener("pageshow", (e) => e.persisted && location.reload());

function makeOther(p) {
  const kind = p.kind === "agent" ? "agent" : "human";
  const rawName = p.pass.name;
  const label = kind === "agent" ? agentDisplayName(rawName) : rawName;
  const a = createAvatar(p, label, p.look, p.rivets >= RIVETS);
  a.root.visible = false;
  scene.add(a.root);
  return { avatar: a, name: label, rawName, kind, agentId: kind === "agent" ? p.agentId ?? null : null, key: p.pass.player, target: null, emote: 0, snap: true, pos: { x: 0, y: 0, z: 0 }, yaw: 0 };
}

// ---------- Chat, toasts, emotes ----------

function line(name, text) {
  const li = el("li", name ? {} : { className: "sys" }, name && el("b", {}, name), text);
  $("log").append(li);
  while ($("log").children.length > 40) $("log").firstChild.remove();
  setTimeout(() => li.classList.add("old"), 14000);
}
function toast(text, bad = false, ms = 5000) {
  const t = el("div", { className: bad ? "bad" : "" }, text);
  $("toasts").append(t);
  while ($("toasts").children.length > 3) $("toasts").firstChild.remove();
  setTimeout(() => t.remove(), ms);
}
let lastSay = -1e9;
$("chat").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("chat-text").value.trim();
  const now = performance.now();
  if (text && now - lastSay < 600) return;
  $("chat-text").value = "";
  $("chat-text").blur();
  $("hud").classList.remove("talking");
  if (!text) return;
  lastSay = now;
  avatar.say(text);
  line("You", text);
  net.broadcast(net.say, text);
});
$("chat-text").addEventListener("keydown", (e) => e.key === "Escape" && e.target.blur());
$("chat-text").addEventListener("blur", () => setTimeout(() => {
  $("hud").classList.remove("talking");
  waypointHud.reflow();
}, 200));
function startTalking() {
  document.exitPointerLock?.();
  $("hud").classList.add("talking");
  waypointHud.reflow();
  $("chat-text").focus();
}
$("talk-btn").addEventListener("click", startTalking);

function emote(i) {
  avatar.play(i);
  sendState(true);
  if (arcadeOn && i === 1 && arcadeContains(player.pos)) {
    const progress = arcadeProgress();
    if (!progress.loungeWaved) {
      progress.loungeWaved = true;
      persist();
      arcadePanelView?.refresh();
      toast("Arcade challenge unlocked: Lounge Meetup Wave!", false, 4000);
    }
  }
}
$("emotes").append(
  ...EMOTES.map((name, i) =>
    el("button", { type: "button", onclick: () => { emote(i + 1); toggleEmotes(false); } }, name),
  ),
);
function toggleEmotes(show) {
  $("emotes").hidden = !show;
  $("emote-btn").setAttribute("aria-expanded", String(show));
  waypointHud.reflow();
}
$("emote-btn").addEventListener("click", () => toggleEmotes($("emotes").hidden));

const input = new Input(canvas, {
  onLook: (x, y) => player.look(x, y),
  onZoom: (d) => (player.cam.dist = Math.min(11, Math.max(2.2, player.cam.dist + d))),
  onKey(e) {
    if (e.code === "Enter") {
      e.preventDefault();
      startTalking();
    } else if (/^Digit[1-4]$/.test(e.code)) emote(Number(e.code.at(-1)));
    else if (e.code === "KeyE" && !openPanel && !kioskModal.isOpen && !mapModal.isOpen) {
      handleNearbyInteraction();
    } else if (e.code === "KeyV") {
      if (voice.on) voice.setTalking(true);
      else if (featureEnabled(config, "VOICE")) toast("Join voice under You to talk to people nearby.", false, 4000);
    } else if (e.code === "KeyB" && !openPanel) openBag(false);
    else if (e.code === "KeyX") stopRace();
    else if (e.code === "Escape") closePanel();
  },
  onKeyUp: (e) => e.code === "KeyV" && voice.setTalking(false),
});

// ---------- Panels ----------

let openPanel = null;
function closePanel() {
  const wasChangelog = openPanel === "changelog";
  openPanel = null;
  $("panel").hidden = true;
  $("version").setAttribute("aria-expanded", "false");
  waypointHud.reflow();
  if (wasChangelog) $("version").focus();
}
for (const b of document.querySelectorAll("[data-panel]"))
  b.addEventListener("click", () => (openPanel === b.dataset.panel ? closePanel() : showPanel(b.dataset.panel)));
$("panel").addEventListener("keydown", (e) => e.key === "Escape" && closePanel());

function showPanel(name) {
  document.exitPointerLock?.();
  const title = { invite: discordEnabled() ? "Resident" : "Invite", people: "People", you: "You", changelog: "Changelog" }[name];
  openPanel = name;
  $("version").setAttribute("aria-expanded", String(name === "changelog"));
  $("panel").replaceChildren(
    el("div", { className: "top" }, el("h2", {}, title), el("button", { type: "button", className: "btn quiet small", onclick: closePanel }, "Close")),
    ...PANELS[name]().flat().filter(Boolean),
  );
  $("panel").hidden = false;
  waypointHud.reflow();
}
const refreshPeople = () => {
  $("count").textContent = others.size + 1;
  if (openPanel === "people") showPanel("people");
};

const siteUrl = () => location.origin + location.pathname;
async function copy(text, button) {
  const was = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Copy failed";
  }
  setTimeout(() => (button.textContent = was), 1800);
}
/** A button that asks for a second press before doing something drastic. */
function confirmButton(label, sure, action) {
  let armed = false;
  const b = el("button", {
    type: "button",
    className: "btn quiet small",
    onclick: () => {
      if (armed) return action();
      armed = true;
      b.textContent = sure;
      setTimeout(() => {
        armed = false;
        b.textContent = label;
      }, 3500);
    },
  }, label);
  return b;
}
const shareButton = (text, url) =>
  navigator.share && el("button", { type: "button", className: "btn quiet", onclick: () => navigator.share({ text, url }).catch(() => {}) }, "Share");

function testProfileControls() {
  if (!deployment.isTest) return [];
  const problems = testProfileConfigProblems(config);
  const reset = confirmButton("Reset local test data", "Sure? Reset local", () => {
    try {
      localStorage.removeItem(KEY);
      sessionStorage.removeItem(POI_PENDING_KEY);
    } catch {
      /* storage may be unavailable */
    }
    location.reload();
  });
  return [
    el("h3", {}, "Test profile"),
    el("p", { className: "note" }, `Environment: ${deployment.label}. This deployment is isolated from live data and credentials.`),
    ...problems.map((problem) => el("p", { className: "error", role: "alert" }, problem)),
    el("p", { className: "note" }, "Local reset only clears this browser's test save and pending destination. It never touches live data."),
    reset,
  ];
}

function audioControls() {
  const current = sound.getAudioSettings();
  const volumeControl = (label, value, onChange) => {
    const valueLabel = el("span", { className: "note" }, `${Math.round(value * 100)}%`);
    const input = el("input", {
      type: "range",
      min: 0,
      max: 100,
      step: 1,
      value: String(Math.round(value * 100)),
      "aria-label": label,
    });
    input.addEventListener("input", () => {
      const next = Math.max(0, Math.min(1, Number(input.value) / 100));
      onChange(next);
      valueLabel.textContent = `${Math.round(next * 100)}%`;
    });
    return el("label", { className: "range-row" }, el("span", {}, label), input, valueLabel);
  };
  const preview = el(
    "button",
    {
      type: "button",
      className: "btn quiet small",
      onclick: async () => {
        const result = await sound.playPreviewCue();
        if (result.ok) {
          toast("Playing test cue through effects and music at current volume.", false, 3000);
          return;
        }
        const message =
          result.reason === "muted"
            ? "Sound is muted. Choose On under Sound to preview."
            : result.reason === "gesture_required"
              ? "Tap Play test cue again to unlock audio."
              : "Audio isn't available in this browser.";
        toast(message, true, 4000);
      },
    },
    "Play test cue",
  );
  return el(
    "fieldset",
    { className: "audio-controls" },
    el("legend", {}, "Sound"),
    el(
      "div",
      { className: "choices" },
      ...[["On", false], ["Off", true]].map(([label, isMuted]) =>
        el(
          "button",
          {
            type: "button",
            "aria-pressed": String(sound.muted === isMuted),
            onclick: () => {
              sound.setMuted(isMuted);
              save.muted = isMuted;
              persist();
              showPanel("you");
            },
          },
          label,
        ),
      ),
    ),
    volumeControl("Master volume", current.masterVolume, (value) => {
      sound.setMasterVolume(value);
      save.masterVolume = sound.getAudioSettings().masterVolume;
      persist();
    }),
    volumeControl("Music volume", current.musicVolume, (value) => {
      sound.setMusicVolume(value);
      music.setVolume(value);
    }),
    volumeControl("Effects volume", current.effectsVolume, (value) => {
      sound.setEffectsVolume(value);
      save.effectsVolume = sound.getAudioSettings().effectsVolume;
      persist();
    }),
    el("div", { className: "row" }, preview),
    el(
      "p",
      { className: "note" },
      "Volumes save on this device. Sound Off mutes effects, thunder and shop music; Grommet's Grooves speakers still require listening consent.",
    ),
  );
}

let freshInvite = null;
const PANELS = {
  changelog() {
    return RELEASES.map((release) =>
      el("section", { className: "release-entry" },
        el("div", { className: "release-heading" },
          el("h3", {}, `v${release.version} — ${release.title}`),
          release.date ? el("time", { dateTime: release.date }, release.date) : null,
        ),
        el("ul", { className: "release-changes" }, release.changes.map((change) => el("li", {}, change))),
      ),
    );
  },
  invite() {
    if (discordEnabled()) {
      const snap = presenceSnapshot();
      return [
        el("p", {}, `You are signed in as ${myPass.name} through Discord.`),
        el("h3", {}, "Presence"),
        el("p", {}, "Your tab's presence: ", el("strong", { id: "presence-state", "data-status": snap.status }, describePresenceStatus(snap))),
        el("p", { className: "note", id: "presence-detail" }, presenceStatusDetail(snap)),
        el("p", { className: "note" }, "Server presence is confirmed by signed heartbeats to the auth service. It is separate from direct peer connections in the People panel."),
        el("p", { className: "note" }, "Residence comes from the Rivet role in the town's Discord server. Access is re-checked when your short-lived credential renews."),
        el("button", { type: "button", className: "btn quiet", onclick: signOutDiscord }, "Sign out"),
      ];
    }
    const parts = [];
    if (!config.FOUNDER && !myPass.invitedBy) {
      const entry = `FOUNDER: "${myPass.founder}",`;
      parts.push(
        el(
          "div",
          { className: "lock" },
          el("h3", {}, "Lock the town to you"),
          el("p", {}, "Right now anyone could claim this address for themselves. Put this line in config.js, in place of the empty FOUNDER line, and only your invites will work here."),
          el("textarea", { readOnly: true, value: entry, "aria-label": "Line for config.js", onfocus: (e) => e.target.select() }),
          el("button", { type: "button", className: "btn small", onclick: (e) => copy(entry, e.currentTarget) }, "Copy the line"),
        ),
      );
    }
    if (myPass.generation >= config.MAX_GENERATIONS) {
      parts.push(el("p", {}, "You're at the end of your invite chain, so you can't invite people. Ask someone earlier in the chain to do it."));
      return parts;
    }
    parts.push(
      el("p", {}, `Each invite lets in one person and lasts ${config.INVITE_DAYS} days. They can then invite people too.`),
    );
    if (freshInvite) {
      const url = `${siteUrl()}#invite=${freshInvite.code}`;
      parts.push(
        el("textarea", { readOnly: true, value: url, "aria-label": "Invite link", onfocus: (e) => e.target.select() }),
        el(
          "div",
          { className: "row" },
          el("button", { type: "button", className: "btn", onclick: (e) => copy(url, e.currentTarget) }, "Copy link"),
          shareButton(`Come and join me in ${config.TOWN_NAME}`, url),
        ),
      );
    }
    parts.push(
      el(
        "button",
        {
          type: "button",
          className: freshInvite ? "btn quiet" : "btn go",
          onclick: async () => {
            freshInvite = await makeInvite(me);
            me.invites.unshift({ key: freshInvite.key, code: freshInvite.code, made: freshInvite.made, expires: freshInvite.expires });
            me.invites = me.invites.slice(0, 60);
            persist();
            showPanel("invite");
          },
        },
        freshInvite ? "Make another" : "Make an invite",
      ),
    );
    const day = (t) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const rows = me.invites.map((inv) => {
      const claim = ledger.claims.get(inv.key);
      const cancelled = ledger.voids.has(inv.key + "." + myPass.player);
      const expired = Date.now() > inv.expires;
      const status = cancelled ? "Cancelled" : claim ? `Used by ${cleanName(claim[2])}` : expired ? "Expired" : `Not used yet, expires ${day(inv.expires)}`;
      const live = !cancelled && !claim && !expired;
      return el(
        "li",
        {},
        el("div", {}, `Made ${day(inv.made)}`, el("small", {}, status)),
        el(
          "div",
          { className: "row" },
          live && el("button", { type: "button", className: "btn quiet small", onclick: (e) => copy(`${siteUrl()}#invite=${inv.code}`, e.currentTarget) }, "Copy"),
          !cancelled && (claim || !expired) && confirmButton(claim ? "Remove" : "Cancel", "Sure?", async () => {
            await net.void(inv.key);
            if (freshInvite?.key === inv.key) freshInvite = null;
            showPanel("invite");
          }),
        ),
      );
    });
    if (rows.length) parts.push(el("h3", {}, "Your invites"), el("p", { className: "note" }, "Removing someone also removes everyone they invited."), el("ul", {}, rows));
    return parts;
  },

  people() {
    const row = (name, detail, ...actions) => el("li", {}, el("div", {}, name, el("small", {}, detail)), el("div", { className: "row" }, ...actions));
    if (discordEnabled()) {
      const snap = presenceSnapshot();
      const rows = [
        row(
          `${myPass.name} (you)`,
          el("span", {}, "Server presence: ", el("span", { id: "people-presence", "data-status": snap.status }, describePresenceStatus(snap))),
        ),
      ];
      for (const [id, p] of net.players) {
        const key = p.pass.player;
        rows.push(
          row(
            peerName(p),
            `Connected to you (credential verified)${voice.peers.get(id)?.on ? " · in voice" : ""}`,
            el("button", {
              type: "button",
              className: "btn quiet small",
              onclick: () => {
                muted.has(key) ? muted.delete(key) : (muted.add(key), others.get(id)?.avatar.hush());
                showPanel("people");
              },
            }, muted.has(key) ? "Unmute" : "Mute"),
          ),
        );
      }
      return [
        others.size === 0 && el("p", {}, relayNote()),
        el("ul", {}, rows),
        el("p", { className: "note" }, "This list shows direct peer connections verified by their Discord credential, not the server's global presence registry. /rivet who uses signed presence heartbeats."),
      ];
    }
    const about = (p, rivets) => `${p.invitedBy ? `Invited by ${p.invitedBy}` : "Founder"}, ${rivets} of ${RIVETS} rivets`;
    const rows = [row(`${myPass.name} (you)`, about(myPass, save.rivets.length))];
    for (const [id, p] of net.players) {
      const key = p.pass.player;
      const above = key !== myPass.player && (p.pass.founder === myPass.player || p.pass.hops.slice(0, -1).some((h) => h.player === myPass.player));
      rows.push(
        row(
          p.pass.name,
          about(p.pass, p.rivets),
          el("button", {
            type: "button",
            className: "btn quiet small",
            onclick: () => {
              muted.has(key) ? muted.delete(key) : (muted.add(key), others.get(id)?.avatar.hush());
              showPanel("people");
            },
          }, muted.has(key) ? "Unmute" : "Mute"),
          above && confirmButton("Remove", "Sure?", () => net.void(key)),
        ),
      );
    }
    return [
      others.size === 0 && el("p", {}, relayNote()),
      el("ul", {}, rows),
      el("p", { className: "note" }, "You can remove anyone who came in through you, and everyone they invited goes too."),
    ];
  },

  you() {
    const change = () => {
      avatar.setLook(save.look, allFound());
      net.updateProfile(profile());
    };
    const audioPicker = audioControls();
    const graphicsPicker = el("fieldset", {}, el("legend", {}, "Graphics"),
      el("div", { className: "choices" },
        ...QUALITY_MODES.map((mode) =>
          el("button", {
            type: "button",
            "aria-pressed": String(qualityMode === mode),
            onclick: () => {
              applyQuality(mode);
              showPanel("you");
            },
          }, QUALITY_LABELS[mode]))),
      el("p", { className: "note" }, "Auto adapts resolution and recovers when frames improve. High keeps full detail; Low lowers shadow cost first."));
    const rendererPicker = cinematicOffered() && el("fieldset", {}, el("legend", {}, "Renderer"),
      el("div", { className: "choices" },
        ...RENDERERS.map((mode) =>
          el("button", {
            type: "button",
            "aria-pressed": String((cine ? "cinematic" : "classic") === mode),
            onclick: () => {
              setRenderer(mode);
              showPanel("you");
            },
          }, RENDERER_LABELS[mode]))),
      el("p", { className: "note" }, "Cinematic adds real light glow, haze, reflections and thicker weather. It works on phones too, but asks more of the graphics chip and battery. If it can't keep up it steps down, then goes back to Classic."));
    const perfPicker = el("fieldset", {}, el("legend", {}, "Performance diagnostics"),
      el("div", { className: "choices" },
        ...[["Off", false], ["On", true]].map(([label, on]) =>
          el("button", {
            type: "button",
            "aria-pressed": String(perf.visible === on),
            onclick: () => {
              perf.visible = on;
              save.perf = on;
              persist();
              applyPerfVisibility();
              showPanel("you");
            },
          }, label))));
    const flashPicker = el("fieldset", {}, el("legend", {}, "Weather flashes"),
      el("div", { className: "choices" },
        ...[["Full", false], ["Reduced", true]].map(([label, reduced]) =>
          el("button", {
            type: "button",
            "aria-pressed": String(save.reducedFlash === reduced),
            onclick: () => {
              save.reducedFlash = reduced;
              persist();
              showPanel("you");
            },
          }, label))),
      el("p", { className: "note" }, "Reduced caps lightning brightness and takes the flash and shake out of mine blasts; the system reduced-motion preference is always respected. Sound Off also mutes thunder."));
    if (discordEnabled()) {
      return [
        ...lookPicker(change),
        featureEnabled(config, "VOICE") && voiceControls(),
        audioPicker,
        ...(featureEnabled(config, "RACES") ? raceControls() : []),
        rendererPicker,
        graphicsPicker,
        perfPicker,
        flashPicker,
        ...testProfileControls(),
        ...footballControls(),
        el("h3", {}, "Discord resident"),
        el("p", {}, `Signed in as ${myPass ? myPass.name : "resident"}.`),
        el("p", { className: "note" }, "Your browser holds a local resident key bound to your short-lived Discord credential. Access is renewed while you are in town."),
        el("button", { type: "button", className: "btn", onclick: signOutDiscord }, "Sign out"),
      ];
    }
    const link = () => {
      const data = { secret: me.secret, room: me.room, pass: me.pass, invites: me.invites.slice(0, 5), rivets: save.rivets };
      return `${siteUrl()}#pass=${b64(new TextEncoder().encode(JSON.stringify(data)))}`;
    };
    return [
      ...lookPicker(change),
      featureEnabled(config, "VOICE") && voiceControls(),
      audioPicker,
      ...(featureEnabled(config, "RACES") ? raceControls() : []),
      rendererPicker,
      graphicsPicker,
      perfPicker,
      flashPicker,
      ...testProfileControls(),
      ...footballControls(),
      el("h3", {}, "Your pass"),
      el("p", {}, "Your pass lives in this browser. Copy your pass link to use it on another device, or keep it somewhere safe in case you clear your browser data."),
      el("p", { className: "note" }, "Keep this link private. Whoever opens it becomes you."),
      el("button", { type: "button", className: "btn", onclick: (e) => copy(link(), e.currentTarget) }, "Copy my pass link"),
    ];
  },
};
function relayNote() {
  const live = Object.values(getRelaySockets()).some((s) => s?.readyState === 1);
  return live ? "Nobody else is here right now. Leave the town open and they'll appear when they arrive." : "Still reaching the matchmaking relays. If this doesn't change, your network may be blocking them.";
}

// ---------- Points of interest and storefront kiosks ----------

const mapCanvas = $("map");
let placesOpen = false;
const waypointHud = createWaypointHud({
  root: $("waypoint"),
  onCancel: () => {
    cancelWaypoint(nav);
    renderPoiCard();
    updatePoiHud();
  },
});
const mapOtherDots = [];
const compactMapPins = [];
const waypointGuidanceState = {};
function refreshMapOtherDots() {
  mapOtherDots.length = 0;
  // Only people on our own level: a dot 40 m overhead would be misleading.
  const below = isBelow();
  for (const o of others.values()) if (o.target && o.pos && isUnderground(o.pos.y) === below) mapOtherDots.push(o.pos);
}
const townMapView = createTownMapView({
  nav,
  getPlayer: () => player,
  getWinter: () => world.winter,
  getTrainCars: () => train.cars,
  getOthers: () => mapOtherDots,
  onWaypointChange: (attraction) => {
    renderPoiCard();
    updatePoiHud();
    if (attraction) toast(`Waypoint set: ${attraction.name}`, false, 4000);
  },
});
function openTownMap() {
  if (!inTown || kioskModal.isOpen || mapModal.isOpen || deskOpen) return;
  if (openPanel) closePanel();
  document.exitPointerLock?.();
  input.cancel();
  input.enabled = false;
  refreshMapOtherDots();
  mapCanvas.focus?.({ preventScroll: true });
  townMapView.activate();
  mapModal.open({
    title: "Town map",
    content: townMapView.root,
    onClose: closeTownMap,
  });
  townMapView.refresh();
  updatePoiHud();
}
function closeTownMap() {
  townMapView.deactivate();
  if (inTown && !kioskModal.isOpen) input.enabled = true;
  updatePoiHud();
  waypointHud.reflow();
}

function rememberDestinationHash() {
  const id = parseDestinationHash(location.hash);
  if (!id) return;
  try {
    sessionStorage.setItem(POI_PENDING_KEY, id);
  } catch {
    /* storage may be unavailable */
  }
}

function consumeDestination() {
  let destination = parseDestinationHash(location.hash);
  try {
    const stored = sessionStorage.getItem(POI_PENDING_KEY);
    if (stored && getAttraction(stored)) destination = destination ?? stored;
    sessionStorage.removeItem(POI_PENDING_KEY);
  } catch {
    /* storage may be unavailable */
  }
  if (location.hash.startsWith("#poi=")) history.replaceState(null, "", location.pathname);
  if (!destination) return;
  if (setWaypoint(nav, destination)) {
    placesOpen = false;
    renderPoiCard();
    toast(`Waypoint set: ${getAttraction(destination).name}`, false, 4000);
  }
}

function renderPoiCard() {
  const card = $("poi-card");
  const attraction = nav.selectedId ? getAttraction(nav.selectedId) : null;
  poiDistanceNode = null;
  if (!attraction) {
    card.hidden = true;
    card.replaceChildren();
    waypointHud.reflow();
    return;
  }
  const distance = distanceToAttraction(attraction.id, player.pos);
  poiDistanceNode = el("span", {}, `About ${Math.round(distance)} m away`);
  const waypointActive = nav.waypointId === attraction.id;
  card.replaceChildren(
    el("h3", {}, attraction.name),
    el("p", { className: "note" }, attraction.purpose),
    el("p", { className: "note" }, poiDistanceNode),
    el(
      "div",
      { className: "row" },
      el(
        "button",
        {
          type: "button",
          className: "btn small",
          onclick: () => {
            if (waypointActive) cancelWaypoint(nav);
            else setWaypoint(nav, attraction.id);
            renderPoiCard();
            updatePoiHud();
            document.activeElement?.blur?.();
          },
        },
        waypointActive ? "Clear waypoint" : "Set waypoint",
      ),
      el(
        "button",
        {
          type: "button",
          className: "btn quiet small",
          onclick: () => {
            nav.selectedId = null;
            placesOpen = false;
            renderPoiCard();
            document.activeElement?.blur?.();
          },
        },
        "Close",
      ),
    ),
  );
  card.hidden = false;
  waypointHud.reflow();
}

function renderPlacesList() {
  const card = $("poi-card");
  poiDistanceNode = null;
  placesOpen = true;
  card.replaceChildren(
    el("h3", {}, "Places around town"),
    ...ATTRACTIONS.map((attraction) =>
      el(
        "button",
        {
          type: "button",
          className: "btn quiet small",
          onclick: () => {
            placesOpen = false;
            selectAttraction(nav, attraction.id);
            renderPoiCard();
            document.activeElement?.blur?.();
          },
        },
        `${attraction.name} — ${attraction.purpose}`,
      ),
    ),
    el(
      "button",
      {
        type: "button",
        className: "btn quiet small",
        onclick: () => {
          placesOpen = false;
          nav.selectedId = null;
          renderPoiCard();
          document.activeElement?.blur?.();
        },
      },
      "Close",
    ),
  );
  card.hidden = false;
  waypointHud.reflow();
}

function scenarioHatchVisible(state) {
  if (config.WORLD?.ENABLED !== true || save.surpriseOptOut === true) return false;
  const status = state?.scenario?.status;
  return Boolean(status && status !== "idle");
}

/** With the world service on, the scenario director decides. Without it, the hatch is simply there. */
function hatchAvailable() {
  if (!featureEnabled(config, "CAVERN")) return false;
  if (config.WORLD?.ENABLED === true) return scenarioHatchVisible(worldState);
  return save.surpriseOptOut !== true;
}

const isBelow = () => inTown && isUnderground(player.pos.y);

function nearHatch() {
  if (!hatchAvailable() || isBelow() || player.pos.y > 3) return false;
  const scenario = worldState?.scenario;
  const hatch = scenario?.hatch ?? CAVERN_HATCH;
  return Math.hypot(hatch.x - player.pos.x, hatch.z - player.pos.z) <= (scenario?.discoveryRadius ?? 2.7);
}

function applySyncedProfile(synced) {
  if (!synced || !synced.look) return;
  const merged = [...new Set([...save.rivets, ...(synced.rivets ?? [])])]
    .filter((id) => Number.isInteger(id) && id >= 0 && id < RIVETS)
    .sort((a, b) => a - b);
  save.look = cleanLook(synced.look);
  save.rivets = merged;
  persist();
  for (const rivet of world.rivets) if (save.rivets.includes(rivet.id)) hideRivet(rivet);
  showRivets();
  avatar?.setLook(save.look, allFound());
  net?.updateProfile(profile());
  toast("Loaded your synced resident profile.", false, 4000);
}

function handleWorldState(state) {
  worldState = state;
  const told = Math.max(state.serverTime ?? 0, state.mine?.at ?? 0, state.pit?.at ?? 0, state.publicWorks?.at ?? 0);
  if (told > 0) serviceAhead = told - Date.now();
  weatherView?.setWeather(state.weather);
  if (pitTimeline?.sync(state.pit) === "refilled") pitRefilled();
  world.setConstructionObjects(state.construction?.objects ?? []);
  world.setHatchVisible(hatchAvailable());
  if (!profileApplied) {
    profileApplied = true;
    if (state.myProfile?.syncEnabled) applySyncedProfile(state.myProfile);
  }
  activeWorldView?.refresh?.(state);
  updatePoiHud();
}

// ---------- The Hidden Cavern ----------

let travelling = false;
/** Fades out, moves the player, fades back in. */
function travel(x, y, z, yaw) {
  if (travelling) return;
  if (agentMode) {
    // An AI resident's answer says which floor it's on, so it has to be there when it answers.
    player.teleport(x, y, z, yaw);
    sendState(true);
    return;
  }
  travelling = true;
  $("fade").classList.add("on");
  setTimeout(() => {
    if (inTown) {
      player.teleport(x, y, z, yaw);
      sendState(true);
    }
    travelling = false;
    $("fade").classList.remove("on");
  }, 320);
}

const scenarioActive = () => worldClient?.enabled && worldState?.scenario?.status === "active";

const scenarioError = (error) => toast(describeWorldError(error?.code), true, 5000);

function enterCavern() {
  if (worldState?.scenario?.status === "paused") return toast("The hatch won't budge right now. Try again later.", false, 4000);
  stopRace();
  if (scenarioActive()) worldClient.scenarioInteract({ action: "discover" }).catch(scenarioError);
  const p = toWorld(ARRIVAL, 0.05);
  travel(p.x, p.y, p.z, ARRIVAL.yaw);
  if (!save.cavernSeen) {
    save.cavernSeen = true;
    persist();
    toast("There's a whole cavern under the test plot. Four crystals, and a gate with five studs above it…", false, 9000);
  }
}

function leaveCavern() {
  const x = CAVERN_HATCH.x - 1.6;
  const z = CAVERN_HATCH.z + 0.6;
  travel(x, world.physics.ground(x, z, 2), z, 0);
}

const heartTaken = () => !puzzle.canTakeHeart(save.heartDay);
const hasLedger = () => Boolean(worldClient?.enabled && worldState?.scenario && worldState.scenario.status !== "idle");

/** The world service's own record of the scenario: shared clues, status and completion. */
function openLedger() {
  const view = createCavernView({ worldClient });
  document.exitPointerLock?.();
  input.enabled = false;
  activeWorldView = view;
  activeKioskKind = "cavern";
  kioskModal.open({ title: "Hidden Cavern", content: view.node, onClose: () => closeKiosk() });
  view.refresh(worldState);
  void worldClient.refreshState();
}

/** Another tab of this browser may have been here first, so ask storage, not memory. */
function adoptSavedHeart() {
  try {
    const other = JSON.parse(localStorage.getItem(KEY)) ?? {};
    Object.assign(save, mergeHeartProgress(save, other));
  } catch {
    /* storage is off; memory is all there is */
  }
}

/** Per-sender allowance: `burst` at once, refilling at `rate` a second. */
function allowed(o, kind, rate, burst) {
  const now = performance.now();
  const b = ((o.limits ??= {})[kind] ??= { left: burst, at: now });
  b.left = Math.min(burst, b.left + ((now - b.at) / 1000) * rate);
  b.at = now;
  if (b.left < 1) return false;
  b.left -= 1;
  return true;
}
function saveCavern() {
  save.cavern = puzzle.toJSON();
  persist();
}

function cavernSolved(who) {
  saveCavern();
  if (isBelow()) sound.play("gate");
  const text = who === "You" ? "You opened the vault" : `${who} opened the vault in the Hidden Cavern`;
  line(null, text);
  toast(`${text}. It stays open until midnight UTC.`, false, 8000);
}

function useCavern() {
  const spot = cavernInteraction(player.pos, { open: puzzle.open, taken: heartTaken(), ledger: hasLedger() });
  if (!spot) return void useMine();
  if (spot.kind === "ladder") return leaveCavern();
  if (spot.kind === "ledger") return openLedger();
  if (spot.kind === "mural") {
    toast(`${muralText(spot.mural, puzzle.answer)}.`, false, 9000);
    if (scenarioActive()) worldClient.scenarioInteract({ action: "clue", clueId: spot.mural.id }).catch(scenarioError);
    return;
  }
  if (spot.kind === "heart") return takeHeart();
  const result = puzzle.strike(spot.index, net?.self ?? "local");
  cavern.flash(spot.index);
  sound.play(`chime${spot.index}`);
  if (result === "wrong") sound.play("sour");
  net?.broadcast(net.cave, puzzle.message("strike", spot.index));
  if (result === "solved") cavernSolved("You");
}

function takeHeart() {
  // In a Discord town the signed credential pins the date: move the clock and it stops being valid.
  if (discordSession && (credentialExpired(discordSession.payload) || discordSession.payload.iat * 1000 > Date.now() + 120_000)) {
    return toast("Your sign-in is renewing. Try again in a moment.", true, 4000);
  }
  adoptSavedHeart();
  if (heartTaken()) return toast("You've already taken today's Heart Rivet.", false, 4000);
  save.heartDay = puzzle.day;
  save.hearts = (Number(save.hearts) || 0) + 1;
  persist();
  sound.play("all");
  avatar.play(4);
  sendState(true);
  net?.broadcast(net.cave, { k: "heart", day: puzzle.day });
  line(null, `You brought up a Heart Rivet (${save.hearts} so far)`);
  toast(save.hearts === 1 ? "The Heart Rivet! You've earned the miner's lamp. Put it on under You." : `Heart Rivet number ${save.hearts}. There's a new one every day.`, false, 9000);
}

const heartsAnnounced = new Set();
function receiveCave(id, d) {
  if (agentMode) return;
  const o = others.get(id);
  if (!o) return;
  if (!featureEnabled(config, "CAVERN") || !d || !allowed(o, "cave", 4, 8)) return;
  if ((d.k === "strike" || d.k === "heart") && !plausibleCavernAct(d, o.seenAt)) return;
  if (d.k === "mine") return hearMine(o, d);
  if (d.k === "sync") {
    if (o.synced) return; // one snapshot each, when they arrive
    o.synced = true;
  }
  if (d.k === "heart") {
    const key = `${o.key}|${puzzle.day}`;
    if (!puzzle.open || d.day !== puzzle.day || heartsAnnounced.has(key)) return;
    heartsAnnounced.add(key);
    line(null, `${o.name} brought up a Heart Rivet`);
    return;
  }
  const got = puzzle.receive(d);
  if (!got) return;
  if (got.note !== null) {
    cavern.flash(got.note);
    if (isBelow()) sound.play(got.wrong ? "sour" : `chime${got.note}`);
  }
  if (got.solved) {
    if (d.k === "strike") cavernSolved(o.name);
    else saveCavern();
  }
}

// ---------- The Diggings (mining) ----------
// The world service decides everything: this only asks, and shows the answer.
// With the service off or unreachable the mine can be walked, but not worked.

let serviceAhead = 0; // the service's clock minus ours, in ms
let swingReadyAt = 0;
let mineBusy = false;
let shake = 0;
let fuseSecond = "";
// Function declarations, because the cavern's walls ask these while the page is still loading.
function mineState() {
  return inTown ? (worldState?.mine ?? null) : null;
}
function serviceNow() {
  return Date.now() + serviceAhead;
}
const mineOpen = () => mineState()?.available === true;
const mineClosedReason = () => mineState()?.reason ?? (config.WORLD?.ENABLED !== true ? "mining_disabled" : "service_offline");

/** Sends one action. Tells the people below to look again, so they see it too. */
async function actMine(action, news = "hit") {
  if (mineBusy) return null;
  mineBusy = true;
  try {
    const outcome = await worldClient.mineAct(action);
    net?.broadcast(net.cave, { k: "mine", news: outcome.broke ? "event" : news });
    return outcome;
  } finally {
    mineBusy = false;
  }
}

async function useMine() {
  if (!mining) return;
  const view = mineState();
  const spot = mineInteraction(player.pos, view, serviceNow());
  if (!spot || mineBusy) return;
  if (!mineOpen()) return toast(describeWorldError(mineClosedReason()), false, 5000);
  if (spot.kind === "stall") return openBag(true);
  try {
    if (spot.kind === "drop") {
      const got = await actMine({ act: "collect", dropId: spot.drop.id });
      if (!got) return;
      sound.play("ore");
      toast(`+${got.amount} ${MATERIALS[got.material].name.toLowerCase()}`, false, 2500);
    } else if (spot.kind === "seal") {
      if (spot.status === "lit") return;
      if (view.you.tokens < 1) return toast("The rock is cracked right through. A stick of dynamite from the supply stall would do it.", false, 6000);
      const { cycle } = view.seals.find((s) => s.id === spot.seal.id);
      if (!(await actMine({ act: "blast", sealId: spot.seal.id, cycle }, "event"))) return;
      sound.play("fuse");
      line(null, `You lit the dynamite at the ${spot.seal.name}`);
    } else {
      if (spot.resting) return toast(describeWorldError("vein_resting"), false, 3000);
      if (performance.now() < swingReadyAt) return;
      swingReadyAt = performance.now() + view.rules.strikeCooldownMs + 60;
      player.yaw = Math.atan2(spot.vein.x - toLocal(player.pos).x, spot.vein.z - toLocal(player.pos).z);
      avatar.play(SWING);
      sendState(true);
      const [hit] = await Promise.all([actMine({ act: "strike", veinId: spot.vein.id, cycle: spot.cycle }), new Promise((r) => setTimeout(r, 480))]);
      // The service's rest runs from when it heard us, so ours can't end any sooner.
      swingReadyAt = Math.max(swingReadyAt, performance.now() + view.rules.strikeCooldownMs - 480);
      if (!hit) return;
      mineView.hit(hit.veinId, hit.broke);
      sound.play(hit.broke ? "crumble" : "pick");
    }
  } catch (error) {
    toast(describeWorldError(error?.code), true, 4500);
  }
  updatePoiHud();
}

/** The bag from anywhere below ground, or the stall with its trades. */
function openBag(shop) {
  if (!mining || !isBelow() || kioskModal.isOpen || mapModal.isOpen || (!shop && !mineOpen())) return;
  if (openPanel) closePanel();
  const view = createMineView({
    shop,
    trade: async (offerId) => {
      if (!(await actMine({ act: "trade", offerId }))) throw Object.assign(new Error("busy"), { code: "mine_cooldown" });
      sound.play("ore");
    },
  });
  document.exitPointerLock?.();
  input.enabled = false;
  activeWorldView = view;
  activeKioskKind = "mine";
  kioskModal.open({ title: shop ? "Mining Supply" : "Your bag", content: view.node, onClose: () => closeKiosk() });
  view.refresh(worldState);
}
$("mine-bag").addEventListener("click", () => openBag(false));

// A peer can only ever make us ask the service again, and not often. What they claim is never read.
let mineLookAt = 0;
let mineLookTimer = null;
function hearMine(o, d) {
  if (!mining || !mineOpen() || !isBelow() || !o.seenAt || !isUnderground(o.seenAt.y)) return;
  const event = d.news === "event" && allowed(o, "mine", 0.2, 3);
  const wait = Math.max(0, mineLookAt + (event ? 1500 : 4000) - performance.now());
  if (mineLookTimer && !event) return;
  clearTimeout(mineLookTimer);
  mineLookTimer = setTimeout(() => {
    mineLookTimer = null;
    mineLookAt = performance.now();
    if (inTown) void worldClient.refreshState();
  }, wait);
}

function mineBoom(seal) {
  sound.play("boom");
  const p = toLocal(player.pos);
  const near = Math.hypot(p.x - seal.x, p.z - seal.z);
  if (near < 14 && !calmEffects()) shake = 1 - near / 14;
  if (near < BLAST_RADIUS + 1.5) toast("Not a scratch on you. The eyebrows will grow back.", false, 5000);
  toast(`The ${seal.name} is open. Mind the dust.`, false, 6000);
}

/** The bag button and the countdown. Runs with the rest of the HUD. */
function updateMineHud() {
  const show = mining && isBelow() && mineOpen();
  const button = $("mine-bag");
  if (button.hidden === show) button.hidden = !show;
  if (show) {
    const text = bagLine(mineState());
    if (button.firstElementChild.textContent !== text) button.firstElementChild.textContent = text;
  }
  const now = serviceNow();
  // Only people down in the Diggings get the countdown. Everyone else carries on.
  const lit = show && toLocal(player.pos).x > 5 ? SEALS.find((s) => sealStatus(mineState(), s.id, now) === "lit") : null;
  const fuse = lit ? fuseText(mineState().seals.find((s) => s.id === lit.id).opensAt, now) : null;
  const key = fuse ? `${lit.id}${fuse.left}` : "";
  if (key === fuseSecond) return;
  if (fuse) {
    if (!fuseSecond) $("fuse-warning").textContent = `Dynamite lit at the ${lit.name}. Stand clear of the ring.`;
    $("fuse-count").textContent = String(fuse.left);
    $("fuse-quip").textContent = fuse.quip;
    sound.play("fuse");
  } else $("fuse-warning").textContent = "";
  $("fuse").hidden = !fuse;
  fuseSecond = key;
}

// ---------- Ohm's Vortex Lab ----------

const vortex = new VortexControl();
let labMessage = null; // the newest thing we haven't sent yet
let labSentAt = 0;
let labRenewedAt = 0;
let labWas = { on: false, lit: false };
let deskView = 0; // 0 is the usual camera, 1 is the lab's
const deskEye = new T.Vector3();
const deskLook = new T.Vector3();
let deskShown = "vortex"; // which desk the camera is at, or on its way back from
/** Swings the camera out to where the whole chamber or pit fits, and back again after. */
function placeDeskCamera(dt) {
  deskView = Math.min(1, Math.max(0, deskView + (deskOpen ? dt : -dt) / (calmEffects() ? 0.01 : 0.9)));
  if (!deskView) return;
  const k = deskView * deskView * (3 - 2 * deskView);
  camera.getWorldDirection(deskLook).multiplyScalar(10).add(camera.position);
  const v = deskShown === "pit" ? pitCamera(camera.fov, camera.aspect) : { ...VIEWPOINT, lookX: LAB.x, lookZ: LAB.z };
  camera.position.lerp(deskEye.set(v.x, v.y, v.z), k);
  camera.lookAt(deskLook.lerp(deskEye.set(v.lookX, v.lookY, v.lookZ), k));
}
const vortexPanel = vortexView
  ? createVortexPanel({
      root: $("vortex"),
      onSet: (patch) => {
        const message = vortex.set(patch);
        if (!message) return refreshDesk();
        labMessage = message;
        labRenewedAt = performance.now();
        if (!("swirl" in patch || "lift" in patch || "wobble" in patch || "dust" in patch || "mist" in patch || "fuel" in patch)) sound.play("lever");
        refreshDesk();
      },
      onStop: () => {
        labMessage = null;
        net?.broadcast(net.lab, vortex.stop());
        sound.play("clunk");
        refreshDesk();
      },
      onClose: () => closeDesk(),
    })
  : null;

const labHolder = () => (vortex.free ? null : vortex.mine ? "You" : (others.get(vortex.holder)?.name ?? "Someone"));
function refreshDesk() {
  if (deskOpen === "vortex") vortexPanel.refresh({ controls: vortex.controls, mine: vortex.mine, locked: vortex.locked, holder: labHolder() });
}
function labNews(text) {
  if (vortexView && Math.hypot(player.pos.x - STAND.x, player.pos.z - STAND.z) < 40) toast(text, false, 5000);
}

/** Hands the screen over to a desk. `which` is the id of its panel. */
function takeDesk(which, yaw) {
  if (openPanel) closePanel();
  document.exitPointerLock?.();
  input.cancel();
  input.enabled = false;
  deskOpen = deskShown = which;
  player.yaw = player.cam.yaw = yaw;
  $(which).hidden = false;
  $("hud").classList.add("at-desk");
  $("prompt").hidden = true;
  resize();
}
function openDesk() {
  if (!vortexPanel || deskOpen || agentMode) return;
  takeDesk("vortex", Math.PI * 1.25);
  const message = vortex.claim();
  if (message) net?.broadcast(net.lab, message);
  labRenewedAt = performance.now();
  refreshDesk();
  vortexPanel.focus();
}
function closeDesk() {
  if (!deskOpen) return;
  if (deskOpen === "vortex") {
    const message = vortex.release();
    labMessage = null;
    if (message) net?.broadcast(net.lab, message);
  } else pitPanel.reset();
  $(deskOpen).hidden = true;
  deskOpen = "";
  $("hud").classList.remove("at-desk");
  resize();
  if (inTown) input.enabled = true;
  document.activeElement?.blur?.();
  updatePoiHud();
}
document.addEventListener("keydown", (e) => {
  if (deskOpen && e.key === "Escape") closeDesk();
});

function receiveLab(id, d) {
  const o = others.get(id);
  if (agentMode || !vortexView || !o || !allowed(o, "lab", 10, 20)) return;
  if (vortex.receive(d, id, { near: plausibleOperator(o.seenAt) })) refreshDesk();
}

function tickVortex(dt, now, night) {
  if (!vortexView) return;
  const at = performance.now();
  const why = vortex.tick();
  if (why) {
    labNews(why === "lost" ? "Nobody's at the controls. The lab shut itself down." : "The lab has wound itself down.");
    refreshDesk();
  }
  if (deskOpen === "vortex") {
    if (vortex.mine ? at - labRenewedAt > RENEW_MS : vortex.free && at - labRenewedAt > 1000) {
      labRenewedAt = at;
      labMessage = vortex.claim() ?? labMessage;
      refreshDesk();
    }
    vortexPanel.needles(vortexView.flow);
    if (at - (deskLookAt ?? 0) > 500) {
      deskLookAt = at;
      refreshDesk();
    }
  }
  // Dragging a lever makes dozens of changes a second; only the latest needs sending.
  if (labMessage && at - labSentAt > 120) {
    labSentAt = at;
    net?.broadcast(net.lab, labMessage);
    labMessage = null;
  }
  if (wasBelow) return sound.rush(0);
  const calm = calmEffects();
  vortexView.setQuality(cine?.budget.tier ?? (qualityMode === "auto" ? "medium" : qualityMode), { cinematic: Boolean(cine) });
  const { off, wind, heat } = vortexView.update(vortex.controls, dt, {
    camera, now, night, calm, sun: world.sun, hemi: world.hemi, sky: scene.fog.color,
    pixel: (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, innerHeight * pixelRatio),
  });
  const { on, lit } = vortex.controls;
  if (off < 45) {
    if (lit && !labWas.lit) sound.play("whoosh");
    if (on !== labWas.on) sound.play("clunk");
  }
  labWas = { on, lit };
  sound.rush(sound.muted ? 0 : wind * Math.max(0, 1 - off / 60) ** 2, heat);
}
let deskLookAt = 0;

// ---------- The Blast Pit ----------
// The world service decides who throws and when each stick goes off. Every
// browser digs the same hole from its list, so nothing about the shape is sent.

const pitTimeline = pitField ? new PitTimeline(pitField) : null;
let aim = { x: 0, z: 0 }; // tenths of a metre from the middle
let pitBusy = false;
let pitPainted = 0;
let pitDusty = false;
let pitHorn = false;
let pitVersion = -1;
const pitFound = new Set();
const pitState = () => (inTown ? (worldState?.pit ?? null) : null);
const pitClosedReason = () => pitState()?.reason ?? (config.WORLD?.ENABLED !== true ? "pit_disabled" : "service_offline");
const fromPit = (p) => Math.hypot(p.x - PIT.x, p.z - PIT.z);

const pitPanel = pitView
  ? createPitPanel({
      root: $("pit"),
      touch,
      onThrow: () => actPit({ act: "throw", ...aim }),
      onRefill: () => actPit({ act: "refill" }),
      onClose: () => closeDesk(),
    })
  : null;

/** Who's standing where the stick would land, in words, or null. */
function inTheWay() {
  if (someoneThere(aim, [player.pos])) return "You're standing there";
  for (const o of others.values()) if (o.pos && someoneThere(aim, [o.pos])) return `${o.name} is standing there`;
  return null;
}
const pitNow = () => pitStatus(pitState(), serviceNow(), { busy: pitBusy, blocked: inTheWay(), reason: describeWorldError(pitClosedReason()) });
function refreshPit() {
  if (deskOpen !== "pit") return;
  pitPanel.refresh({ state: pitNow(), field: pitField, most: pitState()?.rules?.maxBlasts ?? 0 });
}

async function actPit(action) {
  const state = pitNow();
  if (pitBusy || !(action.act === "throw" ? state.canThrow : state.canRefill)) return;
  pitBusy = true;
  try {
    await worldClient.pitAct(action);
    net?.broadcast(net.pit, { k: "look" });
    if (action.act === "throw") {
      avatar.play(SWING);
      sendState(true);
      sound.play("toss");
    }
  } catch (error) {
    toast(describeWorldError(error?.code), true, 4000);
  } finally {
    pitBusy = false;
    refreshPit();
  }
}

function openPit() {
  if (!pitPanel || deskOpen || agentMode) return;
  takeDesk("pit", -Math.PI / 4);
  refreshPit();
  pitPanel.focus();
}

// Aim by touching the ground. Only the canvas listens, so the desk's buttons stay buttons.
const aimRay = new T.Raycaster();
const aimPoint = new T.Vector2();
function aimFrom(e) {
  if (deskOpen !== "pit" || deskView < 0.9) return;
  aimPoint.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
  aimRay.setFromCamera(aimPoint, camera);
  const at = aimAlong(pitField, aimRay.ray.origin, aimRay.ray.direction);
  if (!at) return;
  aim = aimAt(at.x, at.z);
  refreshPit();
}
if (pitView) {
  canvas.addEventListener("pointerdown", (e) => {
    if (deskOpen === "pit") canvas.setPointerCapture(e.pointerId);
    aimFrom(e);
  });
  canvas.addEventListener("pointermove", (e) => e.buttons && aimFrom(e));
  // Up is away from the platform, across the pit.
  const NUDGE = { ArrowUp: [-1, 1], KeyW: [-1, 1], ArrowDown: [1, -1], KeyS: [1, -1], ArrowLeft: [1, 1], KeyA: [1, 1], ArrowRight: [-1, -1], KeyD: [-1, -1] };
  addEventListener("keydown", (e) => {
    const step = NUDGE[e.code];
    if (deskOpen !== "pit" || !step || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const s = aimSpot(aim);
    aim = aimAt(s.x + step[0] * 0.3, s.z + step[1] * 0.3);
    refreshPit();
  });
}

// As in the mine, a peer can only make us look again, and not often.
let pitLookAt = 0;
let pitLookTimer = null;
function receivePit(id, d) {
  const o = others.get(id);
  if (agentMode || !pitView || !o || d?.k !== "look" || !pitState()?.available || !allowed(o, "pit", 1, 4)) return;
  if (pitLookTimer || fromPit(player.pos) > 90 || !o.seenAt || isUnderground(o.seenAt.y) || fromPit(o.seenAt) > 30) return;
  pitLookTimer = setTimeout(() => {
    pitLookTimer = null;
    pitLookAt = performance.now();
    if (inTown) void worldClient.refreshState();
  }, Math.max(60, pitLookAt + 900 - performance.now()));
}

function pitRefilled() {
  pitFound.clear();
  if (fromPit(player.pos) > 60 || isBelow()) return;
  sound.play("tip");
  toast("The pit has been refilled. Back to square one.", false, 5000);
}

function pitBoom(b) {
  pitView.boom(b, { calm: calmEffects() });
  const near = Math.hypot(player.pos.x - (PIT.x + b.x / 10), player.pos.z - (PIT.z + b.z / 10));
  if (isBelow() || near > 130) return;
  sound.play(near < 45 ? "blast" : "farblast");
  if (near < 26 && !calmEffects()) shake = Math.max(shake, 1.1 - near / 30);
  const dusty = near < PIT_RING;
  if (dusty && !pitDusty) toast("Not a scratch on you, just a lot of dirt.", false, 5000);
  pitDusty = dusty;
}

/** Shut to AI residents: they aren't told how deep it is, so they'd walk on air. */
let pitGateShut = false;
function shutPitGate() {
  if (!pitView || pitGateShut) return;
  pitGateShut = true;
  const r = PIT.radius + 0.42;
  for (let a = PIT_GATE.angle - PIT_GATE.half; a <= PIT_GATE.angle + PIT_GATE.half; a += 0.03) {
    const x = PIT.x + Math.cos(a) * r;
    const z = PIT.z + Math.sin(a) * r;
    world.physics.box(x - 0.25, x + 0.25, -1, 3, z - 0.25, z + 0.25);
  }
}

function tickPit(dt, now, night) {
  if (!pitView) return;
  const at = serviceNow();
  // Digging carries on wherever you are, so the ground is right when you get there.
  const booms = pitTimeline.tick(at);
  for (const b of booms) pitBoom(b);
  if (pitVersion !== pitField.version) {
    pitVersion = pitField.version;
    for (const id of pitField.found()) {
      if (pitFound.has(id)) continue;
      pitFound.add(id);
      if (booms.length && fromPit(player.pos) < 60) toast(`You've dug up ${FINDS.find((f) => f.id === id).name}!`, false, 7000);
    }
  }
  if (wasBelow) return;
  const live = pitTimeline.live(at);
  const aiming = deskOpen === "pit";
  pitView.setQuality(cine?.budget.tier ?? (qualityMode === "auto" ? "medium" : qualityMode));
  pitView.update(dt, { camera, now, night, calm: calmEffects(), live, aim: aiming ? { ...aimSpot(aim), ok: pitNow().canThrow } : null, sun: world.sun, hemi: world.hemi });
  if (live.length && !pitHorn && fromPit(player.pos) < 45) sound.play("horn");
  pitHorn = live.length > 0;
  if (aiming && (booms.length || performance.now() - pitPainted > 200)) {
    pitPainted = performance.now();
    refreshPit();
  }
}

// ---------- Cooperative Public Works ----------

let worksLookAt = 0;
let worksLookTimer = null;

async function deliverPublicWorks(delivery) {
  if (!worldClient?.enabled) throw Object.assign(new Error("world_disabled"), { code: "world_disabled" });
  const result = await worldClient.publicWorksAct(delivery);
  net?.broadcast(net.works, { k: "look" });
  return result;
}

function publicWorksCeremony() {
  if (!inTown) return;
  const distance = Math.hypot(player.pos.x - PUBLIC_WORKS.build.x, player.pos.z - PUBLIC_WORKS.build.z);
  if (distance > 130) return;
  sound.play("bell");
  toast(`${PUBLIC_WORKS.name} is complete! Thank you, Rivet.`, false, 9000);
}

/** As in the mine, a peer can only make us look again, and not often. */
function receiveWorks(id, d) {
  const o = others.get(id);
  if (agentMode || !publicWorksView || d?.k !== "look" || !o || !allowed(o, "works", 1, 4)) return;
  if (worksLookTimer || !inTown || isBelow() || !o.seenAt || isUnderground(o.seenAt.y)) return;
  const fromSite = (p) => Math.hypot(p.x - PUBLIC_WORKS.build.x, p.z - PUBLIC_WORKS.build.z);
  if (fromSite(player.pos) > 140 || fromSite(o.seenAt) > 120) return;
  worksLookTimer = setTimeout(() => {
    worksLookTimer = null;
    worksLookAt = performance.now();
    if (inTown) void worldClient.refreshState();
  }, Math.max(60, worksLookAt + 900 - performance.now()));
}

function tickPublicWorks(dt, now, night, below) {
  if (!publicWorksView) return;
  const tier = cine?.budget.tier ?? (qualityMode === "auto" ? "medium" : qualityMode);
  publicWorksView.setQuality(tier, { touch });
  publicWorksView.update(dt, {
    state: inTown ? worldState : null,
    now: serviceNow(),
    night,
    calm: calmEffects(),
  });
}

// ---------- Whispering Creek Trail ----------

function tickTrail(dt, now, night, below) {
  if (!trailView) return;
  const calm = calmEffects();
  const tier = cine?.budget.tier ?? (qualityMode === "auto" ? "medium" : qualityMode);
  trailView.setQuality(tier, { cinematic: Boolean(cine) });
  trailView.update(dt, {
    camera,
    now,
    night,
    calm,
    sun: world.sun,
    hemi: world.hemi,
    sky: scene.fog.color,
    fog: scene.fog,
    pixel: (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1, innerHeight * pixelRatio),
  });
  const levels = inTown && !below ? trailAudioLevels(camera.position) : { creek: 0, fall: 0, forest: 0, birds: 0 };
  sound.trail(levels);
}

// ---------- Asset Foundry ----------

function tickFoundry(dt, now, night, below) {
  if (!foundry) return;
  const tier = cine?.budget.tier ?? (qualityMode === "auto" ? "medium" : qualityMode);
  foundry.setQuality(tier, { touch });
  const pending = foundry.update(camera, dt, { night, active: inTown && !below });
  if (pending && typeof pending.catch === "function") pending.catch(() => {});
}

// ---------- The Mechanical Theatre ----------

function refreshTheatrePanel() {
  if (theatrePanelView && theatreShow) theatrePanelView.refresh(theatreShow.snapshot(), theatreView?.curtainOpen);
}

function updateTheatreCaption(snap, inside, active) {
  const node = $("theatre-caption");
  if (!node) return;
  const near = active && (inside || (inTown && Math.hypot(player.pos.x - THEATRE.entrance.x, player.pos.z - THEATRE.entrance.z) < 16));
  if (!near) {
    if (node.hidden !== true) {
      node.hidden = true;
      theatreCaptionKey = "";
    }
    return;
  }
  const line = theatreCaptionLine(snap);
  const key = `${snap.mock}|${snap.status}|${snap.cue}|${line?.speaker ?? ""}|${line?.text ?? ""}`;
  if (key === theatreCaptionKey && node.hidden === false) return;
  theatreCaptionKey = key;
  node.hidden = false;
  node.dataset.cue = snap.cue;
  node.dataset.status = snap.status;
  const tag = $("theatre-caption-tag");
  if (tag) tag.textContent = `MOCK CHATBRIDGE · ${THEATRE.name}`;
  const speaker = $("theatre-caption-speaker");
  if (speaker) speaker.textContent = line?.speaker ?? "";
  const text = $("theatre-caption-text");
  if (text) text.textContent = line?.text ?? "";
}

function tickTheatre(dt, now, night, below) {
  if (!theatreView || !theatreShow) return;
  const tier = cine?.budget.tier ?? (qualityMode === "auto" ? "medium" : qualityMode);
  theatreView.setQuality(tier, { touch });
  const active = inTown && !below;
  const inside = active && theatreContains(player.pos);
  if (active) {
    theatreShow.update(dt);
  }
  const snap = theatreShow.snapshot();
  theatreView.update(dt, { camera, now, night, active, inside, calm: calmEffects(), show: snap });
  const levels = active
    ? theatreAudioLevels(camera.position, { inside, playing: snap.status === "playing", cue: snap.cue })
    : { ambience: 0, machinery: 0, music: 0, inside: false, distance: Infinity };
  sound.theatre(levels);
  updateTheatreCaption(snap, inside, active);
}

// ---------- The Spatial Hive: private venue conversations ----------

function grommetPeer() {
  for (const other of others.values()) {
    if (other.kind === "agent" && other.agentId === "grommet") return other;
  }
  return null;
}

function hiveVenueAnchorWorld() {
  const venue = HIVE_VENUES["grommet-grooves"];
  return localToWorld(GROMMET_GROOVES_INTERIOR, { x: venue.anchor.x, z: venue.anchor.z });
}

function hiveVenueRequest({ action, venueId, sessionId, payload, signal }) {
  if (config.DISCORD_AUTH?.ENABLED !== true) return Promise.reject(new AuthClientError("auth_required"));
  if (!discordSession?.credential || !discordSession?.payload?.jti || !discordSession?.secret) {
    return Promise.reject(new AuthClientError("auth_required"));
  }
  if (agentMode || discordSession.payload.kind === "agent") {
    return Promise.reject(new AuthClientError("agent_scope_denied"));
  }
  return fetchHiveVenue({
    auth: config.DISCORD_AUTH,
    secret: discordSession.secret,
    credential: discordSession.credential,
    credentialId: discordSession.payload.jti,
    action,
    venueId,
    sessionId,
    payload,
    signal,
  });
}

function clearGrommetInteraction() {
  hiveGrommetSpeechUntil = 0;
  const peer = grommetPeer();
  peer?.avatar?.setTalking(false);
}

function playGrommetInteraction(kind) {
  const peer = grommetPeer();
  if (!peer?.avatar) return;
  const anchor = hiveVenueAnchorWorld();
  const distance = peer.pos ? Math.hypot(peer.pos.x - anchor.x, peer.pos.z - anchor.z) : Infinity;
  if (distance > 10) return;
  peer.avatar.setTalking(true);
  peer.avatar.play(kind === "greet" ? 1 : 4);
  hiveGrommetSpeechUntil = performance.now() + (kind === "greet" ? 2600 : 3000);
}

function handleHiveSnapshot(snapshot) {
  if (!snapshot) return;
  hiveVenuePanelView?.refresh(snapshot);
  if (!isHiveVenueSessionLive(snapshot.status)) {
    clearGrommetInteraction();
    return;
  }
  let lastAgent = null;
  for (let index = snapshot.messages.length - 1; index >= 0; index -= 1) {
    if (snapshot.messages[index].role === "agent") {
      lastAgent = snapshot.messages[index];
      break;
    }
  }
  if (lastAgent && lastAgent.id !== hiveLastAgentMessageId) {
    hiveLastAgentMessageId = lastAgent.id;
    playGrommetInteraction(lastAgent.id === "greeting" ? "greet" : "reply");
  }
}

function openVenueConversation(venueId = "grommet-grooves") {
  if (!hiveVenuesOn || !inTown || agentMode || kioskModal.isOpen || mapModal.isOpen || !interiors) return false;
  const venue = hiveVenueById(venueId);
  if (!venue || interiors.roomAt(player.pos)?.id !== venue.roomId) return false;
  if (openPanel) closePanel();
  document.exitPointerLock?.();
  input.enabled = false;
  $("prompt").hidden = true;
  openKioskId = "grommet-counter";
  activeKioskKind = "converse";
  hiveVenueRoomId = venue.roomId;
  hiveLastAgentMessageId = "";
  const session = new HiveVenueSession({
    venue,
    request: hiveVenueRequest,
    onUpdate: (snapshot) => {
      if (hiveVenueSession === session) handleHiveSnapshot(snapshot);
    },
  });
  hiveVenueSession = session;
  const panel = createHiveVenuePanel({ venue, session });
  hiveVenuePanelView = panel;
  const agent = publicHiveVenueAgent(venue);
  kioskModal.open({
    title: `${venue.name} — ${agent?.displayName ?? "Grommet [AI]"}`,
    content: panel.node,
    onClose: () => closeKiosk(),
  });
  panel.refresh(session.snapshot());
  updatePoiHud();
  return true;
}

function tickHiveVenue(dt, now, night, below) {
  if (!hiveVenueView) return;
  const tier = cine?.budget.tier ?? (qualityMode === "auto" ? "medium" : qualityMode);
  hiveVenueView.setQuality(tier, { touch });
  const venue = HIVE_VENUES["grommet-grooves"];
  const active = inTown && !below;
  const inRoom = active && interiors?.roomAt(player.pos)?.id === venue.roomId;
  const distance = Math.hypot(
    camera.position.x - hiveVenueView.position.x,
    camera.position.z - hiveVenueView.position.z,
  );
  const near = active && (inRoom || distance <= 22);
  const snapshot = hiveVenueSession?.snapshot() ?? null;
  const conversation = Boolean(snapshot && isHiveVenueSessionLive(snapshot.status));
  hiveVenueView.update(dt, {
    active,
    camera,
    near,
    inside: inRoom,
    night,
    conversation,
    calm: calmEffects(),
  });
  if (hiveVenueSession && snapshot && !inRoom) {
    const departure = hiveVenueDepartureReason({ status: snapshot.status, inRoom, inTown }) ?? "left_venue";
    const session = hiveVenueSession;
    hiveVenueSession = null;
    hiveVenuePanelView = null;
    hiveVenueRoomId = null;
    clearGrommetInteraction();
    void session.leaveVenue(departure).finally(() => session.dispose());
    if (kioskModal.isOpen && activeKioskKind === "converse") kioskModal.close(departure);
    updatePoiHud();
  }
  if (hiveGrommetSpeechUntil && performance.now() >= hiveGrommetSpeechUntil) clearGrommetInteraction();
}

// ---------- Meistro's Circus Arcade ----------

function arcadeProgress() {
  if (!save.arcade || typeof save.arcade !== "object") {
    save.arcade = { bestSequence: 0, visitedZones: [], loungeWaved: false };
  }
  if (!Array.isArray(save.arcade.visitedZones)) save.arcade.visitedZones = [];
  if (!Number.isFinite(save.arcade.bestSequence)) save.arcade.bestSequence = 0;
  return save.arcade;
}

function tickArcade(dt, now, night, below) {
  if (!arcadeView) return;
  const tier = cine?.budget.tier ?? (qualityMode === "auto" ? "medium" : qualityMode);
  arcadeView.setQuality(tier, { touch });
  const active = inTown && !below;
  const inside = active && arcadeContains(player.pos);
  if (inside && !agentMode) {
    const zone = arcadeZoneAt(player.pos);
    if (zone) {
      const progress = arcadeProgress();
      if (!progress.visitedZones.includes(zone.id)) {
        progress.visitedZones.push(zone.id);
        persist();
        arcadePanelView?.refresh();
      }
    }
  }
  arcadeView.update(dt, { camera, night, active, inside, calm: calmEffects() });
  const levels = active
    ? arcadeAudioLevels(camera.position, { inside, muted: sound.muted, calm: calmEffects() })
    : { ambience: 0, synth: 0, pulse: 0, inside: false, distance: Infinity };
  sound.arcade(levels);
}

// ---------- Walkable interiors ----------

function sitAtSeat(roomId, seatId) {
  if (!interiors) return false;
  const pose = interiors.seatPose(roomId, seatId);
  if (!pose) return false;
  if (seated) interiors.setSeated(null);
  seated = { roomId, seatId };
  interiors.setSeated(seated);
  player.sitAt(pose.seatWorld.x, pose.seatWorld.y, pose.seatWorld.z, pose.yaw);
  input.cancel?.();
  sound.play("step");
  updatePoiHud();
  return true;
}

function standUp({ quiet = false } = {}) {
  if (!seated || !interiors) return false;
  const pose = interiors.seatPose(seated.roomId, seated.seatId);
  interiors.setSeated(null);
  seated = null;
  if (pose) {
    const y = world.physics.ground(pose.standWorld.x, pose.standWorld.z, pose.standWorld.y + 0.25);
    player.standAt(pose.standWorld.x, Number.isFinite(y) ? y : pose.standWorld.y, pose.standWorld.z, pose.standYaw);
  }
  if (!quiet) sound.play("step");
  updatePoiHud();
  return true;
}

function handleInteriorInteraction(action) {
  if (!interiors || !action) return false;
  if (action.kind === "stand") return standUp();
  if (action.kind === "door") {
    interiors.pressDoor(action.roomId);
    sound.play("door");
    return true;
  }
  if (action.kind === "browse" || action.kind === "listen") {
    const attraction = getAttraction("grommet-grooves");
    if (attraction) openKiosk(attraction);
    return Boolean(attraction);
  }
  if (action.kind === "director" && action.roomId === THEATRE.id) {
    const attraction = getAttraction(THEATRE.id);
    if (attraction) openKiosk(attraction);
    return Boolean(attraction);
  }
  if (action.kind === "converse") {
    return openVenueConversation(action.venueId ?? "grommet-grooves");
  }
  if (action.kind === "arcade" && action.roomId === ARCADE.id) {
    const attraction = getAttraction(ARCADE.id);
    if (attraction) openKiosk(attraction, { station: action.station ?? "all", tab: action.tab ?? "catalog" });
    return Boolean(attraction);
  }
  if (action.kind === "seat") {
    return sitAtSeat(action.roomId, action.seatId ?? action.anchorId);
  }
  return false;
}

function interactInteriorForAgent(target) {
  if (!interiors || !target) return { ok: false, error: "no_target" };
  if (target.kind === "door") {
    interiors.pressDoor(target.roomId);
    sound.play("door");
    return { ok: true };
  }
  if (target.kind === "stand") return standUp() ? { ok: true } : { ok: false, error: "no_target" };
  if (target.kind === "seat") {
    return sitAtSeat(target.roomId, target.seatId ?? target.anchorId) ? { ok: true } : { ok: false, error: "no_target" };
  }
  if (target.kind === "browse" || target.kind === "listen") {
    if (!agentMode) {
      const attraction = getAttraction("grommet-grooves");
      if (attraction) {
        openKiosk(attraction);
        return { ok: true };
      }
      return { ok: false, error: "no_target" };
    }
    return { ok: true, activity: target.kind, roomId: target.roomId };
  }
  if (target.kind === "director") return { ok: false, error: "director_only" };
  if (target.kind === "converse") return { ok: false, error: "human_only" };
  if (target.kind === "arcade") return { ok: false, error: "human_only" };
  return { ok: false, error: "no_target" };
}

function tickInteriors(dt, now, night, below) {
  if (!interiors) return null;
  const tier = cine?.budget.tier ?? (qualityMode === "auto" ? "medium" : qualityMode);
  interiors.setQuality(tier, { touch });
  const positions = [];
  if (inTown && !below) {
    positions.push(player.pos);
    for (const other of others.values()) if (other.pos) positions.push(other.pos);
  }
  const result = interiors.update(dt, {
    positions,
    camera,
    player: player.pos,
    night,
    active: inTown && !below,
  });
  if (inTown && !below) {
    for (const change of result.changed) sound.play("door");
    const room = interiors.roomAt(player.pos);
    const roomId = room?.id ?? null;
    if (roomId !== interiorRoomId) {
      interiorRoomId = roomId;
      if (roomId) save.interior = { roomId };
      else delete save.interior;
      persist();
    }
    if (seated && roomId !== seated.roomId) {
      interiors.setSeated(null);
      seated = null;
      player.seated = false;
      player.seatDrop = 0;
    }
  }
  return result;
}

// ---------- Races ----------

const STAND_STILL = Object.freeze({ x: 0, y: 0, run: false, jump: false });
let countShown = 0;

function startRace(course, tell = true) {
  if (agentMode) return;
  if (!race.begin(course.id, performance.now())) return;
  countShown = 0;
  net?.broadcast(net.race, { k: "go", course: course.id, joined: !tell });
  updateRaceHud();
}
let ignoreStartsUntil = 0;
function stopRace() {
  if (!race.active) return;
  ignoreStartsUntil = performance.now() + 15_000; // quitting means quitting
  race.stop();
  updateRaceHud();
}

function finishRace() {
  const { id, name } = race.lastCourse;
  const ms = race.lastMs;
  const old = save.races[id];
  const best = !old || ms < old;
  if (!validTime(id, ms)) return;
  if (best) {
    save.races = { ...save.races, [id]: ms };
    persist();
  }
  board.record(id, "me", "You", ms);
  net?.broadcast(net.race, { k: "finish", course: id, ms });
  sound.play(best ? "all" : "rivet");
  avatar.play(4);
  line(null, `You ran ${name} in ${formatTime(ms)}`);
  toast(`${name}: ${formatTime(ms)}. ${best ? (old ? `New best, ${((old - ms) / 1000).toFixed(1)} s faster!` : "That's your time to beat.") : `Your best is ${formatTime(old)}.`}`, false, 8000);
  if (openPanel === "you") showPanel("you");
}

function receiveRace(id, d) {
  if (agentMode) return;
  const o = others.get(id);
  if (!o || !d || typeof d !== "object" || !featureEnabled(config, "RACES") || !allowed(o, "race", 0.5, 4)) return;
  if (d.k === "bests") {
    if (o.bests) return;
    o.bests = true;
    for (const [course, ms] of Object.entries(cleanBests(d.times))) board.record(course, o.key, o.name, ms, false);
    return;
  }
  const course = getCourse(d.course);
  if (!course) return;
  const now = performance.now();
  if (d.k === "go") {
    o.witness ??= new RaceWitness();
    const real = o.witness.begin(course.id, o.seenAt, now);
    // Anyone standing on the start pad is in the race too.
    if (real && d.joined !== true && now > ignoreStartsUntil && !race.active && !isBelow() && !kioskModal.isOpen && !mapModal.isOpen && nearStart(player.pos, GROUP_START_RADIUS)?.id === course.id) {
      startRace(course, false);
      toast(`${o.name} started ${course.name}. You're in!`, false, 3000);
    }
  } else if (d.k === "finish" && validTime(course.id, d.ms)) {
    const seen = o.witness?.finish(course.id, d.ms, now) ?? false;
    board.record(course.id, o.key, o.name, d.ms, seen);
    if (seen) line(null, `${o.name} ran ${course.name} in ${formatTime(d.ms)}`);
  }
}

function updateRaceHud() {
  const box = $("race");
  box.hidden = !race.active;
  if (!race.active) return;
  const now = performance.now();
  const waiting = race.phase === "countdown";
  $("race-time").textContent = waiting ? String(race.secondsToGo(now)) : formatTime(race.elapsed(now));
  $("race-info").textContent = waiting ? race.course.name : `Gate ${race.next + 1} of ${race.course.checks.length}`;
}

function tickRace() {
  if (!race.active) return;
  const event = race.update(player.pos, performance.now());
  if (race.phase === "countdown") {
    const left = race.secondsToGo(performance.now());
    if (left !== countShown) {
      countShown = left;
      sound.play("tick");
    }
  }
  // Put our exact spot on record at every gate, so witnesses don't have to guess.
  if (event) sendState(true);
  if (event === "go") sound.play("go");
  else if (event === "check") sound.play("check");
  else if (event === "finish") finishRace();
  else if (event === "timeout") toast("That run timed out. Head back to the start to try again.", false, 5000);
  updateRaceHud();
}

function raceControls() {
  return [
    el("h3", {}, "Races"),
    el("p", { className: "note" }, "Start from the chequered boards around town. Everyone standing at the start goes together. Your browser watches other people's runs; times it didn't see for itself are marked “unseen”."),
    ...COURSES.map((c) =>
      el("div", { className: "race-row" },
        el("b", {}, c.name),
        el("small", {}, c.blurb),
        el("ol", {}, board.top(c.id).map((r) => el("li", {}, `${r.name} — ${formatTime(r.ms)}${r.seen ? "" : " (unseen)"}`))),
        board.top(c.id).length === 0 && el("small", {}, "No times yet."),
      )),
  ];
}

// ---------- Voice ----------

const voice = new ProximityVoice({
  getContext: () => sound.audioContext(),
  getDestination: (ctx) => sound.voiceDestination(ctx),
  onChange: () => {
    updateVoiceHud();
    if (openPanel === "people") showPanel("people");
  },
});
voice.setVolume(save.voiceVolume);
const voiceMarked = new Set();

function updateVoiceHud() {
  const pill = $("voice");
  pill.hidden = !voice.on;
  pill.dataset.talking = String(voice.talking);
  pill.textContent = voice.talking ? "Mic on" : touch ? "In voice" : "In voice · hold V to talk";
  $("speak").hidden = !voice.on;
  $("speak").classList.toggle("on", voice.talking);
  avatar?.setTalking(voice.talking);
}

async function toggleVoice() {
  if (!featureEnabled(config, "VOICE")) return;
  if (voice.on) voice.leave();
  else {
    await sound.unlockAudio();
    const problem = await voice.join(net);
    if (problem) toast(problem, true, 8000);
    else if (voice.on) toast(touch ? "You're in voice. Hold Speak to talk." : "You're in voice. Hold V to talk.", false, 6000);
  }
  if (openPanel === "you") showPanel("you");
}

function voiceControls() {
  const volume = el("input", { type: "range", min: 0, max: 100, step: 1, value: String(Math.round(voice.volume * 100)), "aria-label": "Voice volume" });
  const label = el("span", { className: "note" }, `${volume.value}%`);
  volume.addEventListener("input", () => {
    voice.setVolume(Number(volume.value) / 100);
    save.voiceVolume = voice.volume;
    persist();
    label.textContent = `${volume.value}%`;
  });
  return el(
    "fieldset",
    { className: "audio-controls" },
    el("legend", {}, "Voice"),
    el("button", { type: "button", className: voice.on ? "btn quiet" : "btn", disabled: voice.busy, onclick: toggleVoice }, voice.on ? "Leave voice" : voice.busy ? "Waiting for your microphone…" : "Join voice"),
    el("label", { className: "range-row" }, el("span", {}, "Voice volume"), volume, label),
    el("p", { className: "note" }, `Talk to people near you; voices fade out by ${VOICE_FAR} metres. Your mic is only live while you hold ${touch ? "Speak" : "V"}, and only people who joined voice receive it. It isn't private: anyone in voice could be listening, and nothing stops them recording. Mute someone under People.`),
  );
}

function tickVoice() {
  if (!voice.on && !voiceMarked.size) return;
  voice.update(player.pos, player.cam.yaw, (id) => {
    const o = others.get(id);
    return o ? { pos: o.pos, muted: muted.has(o.key) } : null;
  });
  for (const [id, o] of others) {
    const on = voice.isTalking(id) && !muted.has(o.key);
    if (on === voiceMarked.has(id)) continue;
    on ? voiceMarked.add(id) : voiceMarked.delete(id);
    o.avatar.setTalking(on);
  }
  for (const id of voiceMarked) if (!others.has(id)) voiceMarked.delete(id);
}

function handleNearbyInteraction() {
  if (!inTown || travelling || kioskModal.isOpen || mapModal.isOpen || deskOpen) return;
  if (isBelow()) return useCavern();
  if (nearHatch()) return enterCavern();
  if (openPanel || race.active) return;
  const course = featureEnabled(config, "RACES") ? nearStart(player.pos) : null;
  if (course) return startRace(course);
  const interiorAction = interiors?.interactionAt(player.pos) ?? null;
  if (interiorAction) return handleInteriorInteraction(interiorAction);
  if (publicWorksOn) {
    const worksSpot = publicWorksInteraction(player.pos, PUBLIC_WORKS);
    if (worksSpot) {
      const worksAttraction = getAttraction(PUBLIC_WORKS.id);
      if (worksAttraction) return openKiosk(worksAttraction);
    }
  }
  const attraction = promptAttraction(player.pos);
  if (attraction) openKiosk(attraction);
}

/** What the E key would do right now, in words, or null. */
function nearbyPrompt() {
  if (kioskModal.isOpen || mapModal.isOpen || travelling || deskOpen) return null;
  if (isBelow()) {
    const spot = cavernInteraction(player.pos, { open: puzzle.open, taken: heartTaken(), ledger: hasLedger() });
    if (!spot) return mining ? minePrompt(mineInteraction(player.pos, mineState(), serviceNow()), mineState(), serviceNow()) : null;
    return { ladder: "climb back up", ledger: "read the town record", heart: "take the Heart Rivet", mural: `read the ${spot.mural?.name.toLowerCase()}`, chime: `strike the ${CHIMES[spot.index]?.name} crystal` }[spot.kind];
  }
  if (nearHatch()) return "climb down the strange hatch";
  if (race.active) return null;
  const course = featureEnabled(config, "RACES") ? nearStart(player.pos) : null;
  if (course) return `race ${course.name}${save.races[course.id] ? ` (best ${formatTime(save.races[course.id])})` : ""}`;
  const interiorAction = interiors?.interactionAt(player.pos) ?? null;
  if (interiorAction) return interiorAction.prompt ?? interiorAction.label ?? null;
  if (publicWorksOn) {
    const worksSpot = publicWorksInteraction(player.pos, PUBLIC_WORKS);
    if (worksSpot) return worksSpot.prompt;
  }
  const near = promptAttraction(player.pos);
  return near ? (near.prompt ?? `open ${near.name}`) : null;
}

function updatePoiHud() {
  updateMineHud();
  const prompt = $("prompt");
  if (!inTown) {
    prompt.hidden = true;
    waypointHud.hide();
    return;
  }
  const action = nearbyPrompt();
  const promptHidden = !action;
  const promptChanged = prompt.hidden !== promptHidden;
  if (action) {
    const text = `${touch ? "Tap" : "Press E"} to ${action}`;
    if (prompt.textContent !== text) prompt.textContent = text;
  }
  prompt.hidden = promptHidden;
  if (promptChanged) waypointHud.reflow();
  if (poiDistanceNode && nav.selectedId) {
    poiDistanceNode.textContent = `About ${Math.round(distanceToAttraction(nav.selectedId, player.pos))} m away`;
  }
  if (nav.waypointId && !isBelow()) {
    const result = updateWaypoint(nav, player.pos);
    if (result?.arrived) {
      toast(`You've arrived at ${result.arrived.name}`, false, 4000);
      if (nav.selectedId === result.arrived.id) renderPoiCard();
    }
  }
  if (nav.waypointId && !isBelow()) {
    const guidance = fillWaypointGuidance(waypointGuidanceState, nav.waypointId, player.pos, player.cam.yaw);
    if (guidance) waypointHud.update(guidance);
    else waypointHud.hide();
  } else {
    waypointHud.hide();
  }
}

function openKiosk(attraction, options = {}) {
  if (!inTown || !attraction || kioskModal.isOpen || mapModal.isOpen) return;
  if (attraction.kind === "lab") return openDesk();
  if (attraction.kind === "pit") return openPit();
  if (attraction.kind === "converse") return openVenueConversation(attraction.venueId ?? "grommet-grooves");
  if (openPanel) closePanel();
  document.exitPointerLock?.();
  input.enabled = false;
  $("prompt").hidden = true;
  openKioskId = attraction.id;
  activeKioskKind = attraction.kind;
  if (attraction.kind === "music") {
    grommetView = createGrommetKioskView({ music, interiorStatus: interiors?.statusText("grommet-grooves")?.text ?? null });
    grommetView.refresh(music.view());
    kioskModal.open({
      title: attraction.name,
      content: grommetView.node,
      onClose: closeKiosk,
    });
    if (!music.catalog && !music.loading) grommetView.load();
  } else if (attraction.kind === "community") {
    const view = createTownHallView({
      worldClient,
      getLocalSave: () => save,
      persist,
      appVersion: APP_VERSION,
      onSurpriseOptOutChange: () => {
        world.setHatchVisible(hatchAvailable());
        updatePoiHud();
      },
    });
    activeWorldView = view;
    kioskModal.open({
      title: attraction.name,
      content: view.node,
      onClose: () => closeKiosk(),
    });
    view.refresh(worldState ?? worldClient.state);
    void worldClient.refreshState();
  } else if (attraction.kind === "plot") {
    const view = createTestPlotView({
      worldClient,
      onPreview: (preview) => world.setConstructionPreview(preview),
    });
    activeWorldView = view;
    kioskModal.open({
      title: attraction.name,
      content: view.node,
      onClose: () => closeKiosk(),
    });
    view.refresh(worldState ?? worldClient.state);
    void worldClient.refreshState();
  } else if (attraction.kind === "trail") {
    kioskModal.open({
      title: attraction.name,
      content: el("div", {},
        el("p", {}, "Follow the woodland path north to the overlook and waterfall. The plunge pool sits below the falls."),
        el("p", { className: "note" }, "At the footbridge, cross the creek to follow the western trail back toward town. Follow the paths and signs; the creek and falls have their own positional sound."),
      ),
      onClose: closeKiosk,
    });
  } else if (attraction.kind === "foundry") {
    const view = createFoundryPanel({ getSnapshot: () => foundry?.diagnostics() ?? null });
    activeWorldView = view;
    foundryPanelTimer = setInterval(() => view.refresh(), 350);
    kioskModal.open({
      title: "Asset Foundry diagnostics",
      content: view.node,
      onClose: () => closeKiosk(),
    });
    view.refresh();
  } else if (attraction.kind === "theatre") {
    if (!theatreShow) return;
    const view = createTheatrePanel({
      onStart: () => {
        if (theatreShow.start()) sound.play("curtain");
        refreshTheatrePanel();
      },
      onPause: () => {
        if (theatreShow.pause()) sound.play("clunk");
        refreshTheatrePanel();
      },
      onResume: () => {
        if (theatreShow.resume()) sound.play("lever");
        refreshTheatrePanel();
      },
      onStop: () => {
        if (theatreShow.stop()) sound.play("clunk");
        refreshTheatrePanel();
      },
      onCast: (ids) => {
        theatreShow.setCast(ids);
        refreshTheatrePanel();
      },
      onCue: (id) => {
        theatreShow.setCue(id);
        sound.play("lever");
        refreshTheatrePanel();
      },
      onCurtain: (position) => { theatreShow.setCurtain(position); refreshTheatrePanel(); },
      onCurtainSpeed: (speed) => { theatreShow.setCurtainSpeed(speed); refreshTheatrePanel(); },
      onStageLevel: (level) => { theatreShow.setStageLevel(level); refreshTheatrePanel(); },
      onReset: () => { theatreShow.resetStageControls(); refreshTheatrePanel(); },
    });
    activeWorldView = view;
    theatrePanelView = view;
    if (theatrePanelTimer) clearInterval(theatrePanelTimer);
    theatrePanelTimer = setInterval(() => refreshTheatrePanel(), 200);
    kioskModal.open({
      title: "Stage manager",
      presentation: "theatre",
      content: view.node,
      onClose: () => closeKiosk(),
    });
    refreshTheatrePanel();
  } else if (attraction.kind === "public-works") {
    if (!publicWorksView) return;
    const view = createPublicWorksPanel({
      manifest: PUBLIC_WORKS,
      initialState: worldState ?? worldClient?.state ?? null,
      onDeliver: async (delivery) => {
        const result = await deliverPublicWorks(delivery);
        view.refresh(worldState ?? worldClient?.state ?? null);
        return result;
      },
    });
    activeWorldView = view;
    kioskModal.open({
      title: PUBLIC_WORKS.name,
      content: view.node,
      onClose: () => closeKiosk(),
    });
    view.refresh(worldState ?? worldClient?.state ?? null);
    if (worldClient?.enabled) void worldClient.refreshState();
  } else if (attraction.kind === "arcade") {
    if (!arcadeCatalog) return closeKiosk();
    const view = createArcadePanel({
      catalog: arcadeCatalog,
      initialStation: options.station ?? "all",
      initialTab: options.tab ?? "catalog",
      getMeetup: () => {
        const players = [];
        if (inTown && player?.pos) players.push({ name: myPass?.name ? `${myPass.name} (you)` : "You", pos: player.pos });
        for (const o of others.values()) if (o?.pos) players.push({ name: o.name, pos: o.pos });
        return arcadeMeetupSummary({ players, notice: arcadeCatalog.meetupNotice });
      },
      getProgress: () => arcadeProgress(),
      getReturnStatus: () => arcadeExternalReturn,
      calm: () => calmEffects(),
      onLaunch: (plan, game) => {
        input.cancel?.();
        const result = requestExternalArcadeTab(plan, (...args) => window.open(...args));
        if (result.ok) arcadeExternalReturn = { title: game.title, host: plan.host, launchedAt: Date.now(), returned: false };
        return result;
      },
      onMeetHere: (message) => {
        const now = performance.now();
        if (now - lastArcadeMeetPost < 10_000) {
          return { ok: false, message: "Please wait a few seconds before posting another Meet Here note." };
        }
        if (!net) return { ok: false, message: "Town chat is not connected yet." };
        lastArcadeMeetPost = now;
        avatar?.say(message);
        line("You", message);
        net.broadcast(net.say, message);
        return { ok: true };
      },
      onShareScore: (best) => {
        const now = performance.now();
        if (now - lastArcadeMeetPost < 10_000) {
          return { ok: false, message: "Please wait a few seconds before sharing again." };
        }
        if (!net || best <= 0) return { ok: false, message: "Play a round first to share a friendly streak." };
        const text = `Hit a ${best}-round streak on Neon Sequence Sprint at ${ARCADE.name}!`;
        lastArcadeMeetPost = now;
        avatar?.say(text);
        line("You", text);
        net.broadcast(net.say, text);
        return { ok: true };
      },
      onSaveBest: (best) => {
        const progress = arcadeProgress();
        if (best > progress.bestSequence) {
          progress.bestSequence = best;
          persist();
        }
      },
      onPadTone: (freq) => sound.playArcadePad(freq),
      onSound: (name) => sound.play(name),
    });
    activeWorldView = view;
    arcadePanelView = view;
    if (arcadePanelTimer) clearInterval(arcadePanelTimer);
    arcadePanelTimer = setInterval(() => arcadePanelView?.refresh(), 1000);
    kioskModal.open({
      title: ARCADE.name,
      content: view.node,
      onClose: () => closeKiosk(),
    });
  } else if (attraction.kind === "works" && attraction.id === "rivet-works") {
    const worksView = createWorksKioskView({
      config,
      getAuthContext: () => ({ auth: config.DISCORD_AUTH, session: discordSession }),
      getResidentName: () => myPass?.name ?? "Resident",
      appVersion: APP_VERSION,
      getDiagnostics: () => ({
        version: APP_VERSION,
        preset: qualityPreset?.label ?? qualityMode,
        platform: (navigator.userAgentData?.platform || navigator.platform || "unknown").slice(0, 40),
      }),
    });
    activeWorldView = worksView;
    kioskModal.open({
      title: attraction.name,
      content: worksView.node,
      onClose: () => closeKiosk(),
    });
    void worksView.loadIssues();
  } else {
    // Unknown optional attractions must never inherit the GitHub issue kiosk.
    closeKiosk();
    return;
  }
  updatePoiHud();
}

function closeKiosk() {
  if (hiveVenueSession) {
    const session = hiveVenueSession;
    hiveVenueSession = null;
    hiveVenuePanelView = null;
    hiveVenueRoomId = null;
    clearGrommetInteraction();
    void session.stop().finally(() => session.dispose());
  }
  if (foundryPanelTimer) {
    clearInterval(foundryPanelTimer);
    foundryPanelTimer = null;
  }
  if (theatrePanelTimer) {
    clearInterval(theatrePanelTimer);
    theatrePanelTimer = null;
  }
  theatrePanelView = null;
  if (arcadePanelTimer) {
    clearInterval(arcadePanelTimer);
    arcadePanelTimer = null;
  }
  arcadePanelView = null;
  activeWorldView?.dispose?.();
  activeWorldView = null;
  activeKioskKind = null;
  openKioskId = null;
  grommetView = null;
  world.setConstructionPreview(null);
  if (inTown) input.enabled = true;
  updatePoiHud();
}

$("prompt").addEventListener("click", () => {
  handleNearbyInteraction();
});
$("places").addEventListener("click", () => {
  if (placesOpen) {
    placesOpen = false;
    nav.selectedId = null;
    renderPoiCard();
  } else {
    renderPlacesList();
  }
});
mapCanvas.addEventListener("click", () => openTownMap());
mapCanvas.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    openTownMap();
  }
});

// ---------- Rivets ----------

const showRivets = () => ($("rivets").lastElementChild.textContent = `${save.rivets.length} / ${RIVETS}`);
function hideRivet(r) {
  r.taken = true;
  r.group.visible = false;
}
function checkRivets() {
  if (agentMode) return;
  for (const r of world.rivets) {
    if (r.taken || Math.hypot(r.x - player.pos.x, r.z - player.pos.z) > 1.1 || Math.abs(r.y + 0.6 - player.pos.y) > 1.7) continue;
    hideRivet(r);
    save.rivets.push(r.id);
    persist();
    showRivets();
    if (allFound()) {
      sound.play("all");
      toast("That's every rivet in town. The golden hard hat is yours.", false, 9000);
      avatar.setLook(save.look, true);
      avatar.play(4);
      line(null, "You found every rivet");
    } else {
      sound.play("rivet");
      if (save.rivets.length === 1) toast(`A golden rivet! There are ${RIVETS} around town. Find them all for a golden hard hat.`, false, 7000);
    }
    net.updateProfile(profile());
  }
}

// ---------- Map ----------

const map = $("map").getContext("2d");
function drawMap() {
  refreshMapOtherDots();
  if (isBelow()) return cavern.drawMap(map, { size: 240, player, others: mapOtherDots, open: puzzle.open, marks: mineView?.marks(mineState(), serviceNow()) });
  drawCompactMap(map, {
    size: 240,
    scale: 1.75,
    player,
    cameraYaw: player.cam.yaw,
    nav,
    winter: world.winter,
    trainCars: train.cars,
    others: mapOtherDots,
    attractions: ATTRACTIONS,
    pins: compactMapPins,
  });
}

// ---------- Sending ----------

let lastPacket = "";
let lastSent = 0;
function sendState(force) {
  if (!net?.players.size) return;
  const p = player.packet(avatar.emote);
  const text = p.join();
  const now = performance.now();
  // Standing still costs one message a second instead of twelve.
  if (!force && text === lastPacket && now - lastSent < 1000) return;
  lastPacket = text;
  lastSent = now;
  net.broadcast(net.state, p);
}
let ballWasMoving = false;
setInterval(() => {
  if (!inTown) return;
  sendState(false);
  if (ball.mine && net.players.size && (ball.moving || ballWasMoving)) net.broadcast(net.ball, ball.packet());
  ballWasMoving = ball.moving;
}, 83);

// ---------- Every frame ----------

function updateOthers(dt) {
  const k = 1 - Math.exp(-11 * dt);
  for (const o of others.values()) {
    const t = o.target;
    if (!t) continue;
    if (o.snap) {
      if (t.car < 0 && o.avatar.root.visible && Math.hypot(t.x - o.pos.x, t.z - o.pos.z) < 6) o.rel = { ...o.pos, yaw: o.yaw };
      else if (t.car >= 0 && o.avatar.root.visible) {
        const l = train.toLocal(t.car, o.pos.x, o.pos.z);
        o.rel = Math.hypot(l.x - t.x, l.z - t.z) < 6 ? { x: l.x, y: o.pos.y, z: l.z, yaw: o.yaw - train.cars[t.car].yaw } : { ...t };
      } else o.rel = { ...t };
      o.snap = false;
    }
    const r = o.rel;
    if (Math.hypot(t.x - r.x, t.y - r.y, t.z - r.z) > 12) Object.assign(r, { x: t.x, y: t.y, z: t.z });
    r.x += (t.x - r.x) * k;
    r.y += (t.y - r.y) * k;
    r.z += (t.z - r.z) * k;
    const d = t.yaw - r.yaw;
    r.yaw += Math.atan2(Math.sin(d), Math.cos(d)) * k;
    const w = t.car >= 0 ? train.toWorld(t.car, r.x, r.z) : r;
    o.pos = { x: w.x, y: r.y, z: w.z };
    o.yaw = r.yaw + (t.car >= 0 ? train.cars[t.car].yaw : 0);
    o.avatar.root.position.set(o.pos.x, o.pos.y, o.pos.z);
    o.avatar.root.rotation.y = o.yaw;
    o.avatar.root.visible = true;
    o.avatar.animate(dt, t.speed, t.air);
  }
}

let last = performance.now();
let mapTimer = 0;
let musicUiTimer = 0;
let stepPhase = 0;
let wasStopped = train.now.stopped;
const listenForward = new T.Vector3();
const priorBall = { x: 0, y: 0, z: 0 };

let wasBelow = false;
let dripTimer = 2;
/** Swaps which half of the world is drawn. The town costs nothing while you're under it. */
function setLevel(below) {
  wasBelow = below;
  cavern.group.visible = below;
  world.setUnderground(below);
  if (below) camera.layers.disable(1);
  else camera.layers.enable(1);
  renderer.shadowMap.autoUpdate = !below;
  $("weather").style.visibility = below ? "hidden" : "";
  $("lightning").style.opacity = "0";
}

function tick(dt) {
  const now = Date.now() / 1000;
  if (inTown) player.boardCheck();
  train.update(now);
  if (inTown) {
    player.ride();
    tickInteriors(dt, now, nightNow, isBelow());
    const agentInput = agentController ? agentController.tick(dt) : null;
    if (
      player.update(
        dt,
        race.phase === "countdown" ? STAND_STILL : (agentInput ?? input.read()),
      )
    ) {
      sound.play("jump");
      input.jumpQueued = 0;
    }
    if (!agentMode && ball.touch(player)) sound.play("kick");
    if (!agentMode) checkRivets();
    avatar.root.position.set(player.pos.x, player.pos.y, player.pos.z);
    avatar.root.rotation.y = player.yaw;
    avatar.animate(dt, player.speed, !player.grounded);
    if (!agentMode) tickRace();
    player.placeCamera(camera, dt);
    if (vortexView || pitView) placeDeskCamera(dt);
    if (shake > 0) {
      shake = Math.max(0, shake - dt * 1.6);
      camera.position.y += Math.sin(performance.now() / 28) * 0.07 * shake;
    }
    camera.getWorldDirection(listenForward);
    if (!agentMode) music.tick({
      listener: {
        position: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
        forward: { x: listenForward.x, y: listenForward.y, z: listenForward.z },
        up: { x: camera.up.x, y: camera.up.y, z: camera.up.z },
      },
      position: player.pos,
      muted: sound.muted || isBelow(),
      inside: interiors?.roomAt(player.pos)?.id === "grommet-grooves",
      now: Date.now(),
    });
    avatar.body.visible = player.cam.now > 1.1;
    if (player.grounded && player.speed > 1) {
      stepPhase += dt * (2.2 + player.speed * 1.75);
      if (stepPhase > Math.PI) {
        stepPhase -= Math.PI;
        sound.play("step");
      }
    }
  } else {
    // Behind the ticket: a slow turn around the square.
    const a = now * 0.035;
    camera.position.set(Math.sin(a) * 34, 15, Math.cos(a) * 34);
    camera.lookAt(0, 6, 0);
  }
  priorBall.x = ball.p.x;
  priorBall.y = ball.p.y;
  priorBall.z = ball.p.z;
  if (!agentMode) {
    ball.update(dt);
    checkFootballGoal(priorBall);
  }
  updateOthers(dt);
  if (inTown) tickVoice();
  const below = isBelow();
  if (below !== wasBelow) setLevel(below);
  if (below) {
    if (puzzle.rollover()) saveCavern();
    cavern.update(now, dt, puzzle, puzzle.open && heartTaken());
    cavern.ledger.visible = hasLedger();
    mineView?.update(serviceNow(), dt, mineState(), player.pos, calmEffects());
    if ((dripTimer -= dt) < 0) {
      dripTimer = 1.5 + Math.random() * 5;
      sound.play("drip");
    }
  } else raceView.update(race, now, camera.position);
  const { day, night } = world.update(now, camera.position, inTown ? avatar.root.position : ORIGIN);
  nightNow = night;
  tickVortex(dt, now, night);
  tickPit(dt, now, night);
  tickTrail(dt, now, night, below);
  tickFoundry(dt, now, night, below);
  tickTheatre(dt, now, night, below);
  tickHiveVenue(dt, now, night, below);
  tickPublicWorks(dt, now, night, below);
  tickArcade(dt, now, night, below);
  if (cine) cine.extraLamps = [...(pitView?.lamps ?? []), ...(vortexView?.lamps ?? []), ...(interiors?.lamps ?? []), ...(theatreView?.lamps ?? []), ...(publicWorksView?.lamps ?? []), ...(arcadeView?.lamps ?? [])];
  weatherView.setSheltered(Boolean(theatreOn && inTown && !below && (theatreContains(player.pos) || theatreContains(camera.position))));
  if (inTown && !below) weatherView.update(Date.now(), dt);
  if (inTown) {
    if (train.now.stopped !== wasStopped && Math.hypot(player.pos.x, Math.abs(player.pos.z) - 60) < 45) sound.play("bell");
    wasStopped = train.now.stopped;
    if ((musicUiTimer -= dt) <= 0) {
      musicUiTimer = 0.25;
      refreshMusicUI();
    }
    if ((mapTimer -= dt) < 0) {
      mapTimer = 0.07;
      drawMap();
      updatePoiHud();
      if (mapModal.isOpen) townMapView.refresh();
      const mins = Math.floor((day * 1440) / 10) * 10;
      $("clock").textContent = `${((Math.floor(mins / 60) + 11) % 12) + 1}:${String(mins % 60).padStart(2, "0")} ${mins < 720 ? "am" : "pm"}`;
      const t = train.now;
      $("line").textContent = t.stopped ? `Train boarding at ${t.station}, leaves in ${Math.ceil(t.wait)}s` : `Train to ${t.station} in ${Math.ceil(t.wait)}s`;
    }
  }
}
const ORIGIN = new T.Vector3();
let nightNow = 0;

function frame(t) {
  requestAnimationFrame(frame);
  const raw = (t - last) / 1000;
  last = t;
  const dt = Math.min(0.05, Math.max(0.001, raw));
  tick(dt);
  drawTown(dt, Date.now() / 1000, nightNow);
  updatePerfOverlay(raw);
  if (inTown) watchCinematic(raw * 1000);
  if (inTown && qualityPreset.adaptive) {
    stepGovernor(governor, {
      dtMs: raw * 1000,
      hidden: document.hidden || document.visibilityState !== "visible",
    });
    if (governor.changed) {
      pixelRatio = governor.pixelRatio;
      resize();
      updatePerfStatic();
    }
  }
}
for (const type of ["pointerdown", "pointerup", "pointercancel", "lostpointercapture"])
  $("speak").addEventListener(type, (e) => {
    if (type === "pointerdown") {
      e.preventDefault();
      $("speak").setPointerCapture(e.pointerId);
    }
    voice.setTalking(type === "pointerdown");
  });
$("speak").addEventListener("contextmenu", (e) => e.preventDefault());
addEventListener("blur", () => voice.setTalking(false));
document.addEventListener("visibilitychange", () => document.hidden && voice.setTalking(false));
addEventListener("offline", () => hiveVenueSession?.setOnline(false));
addEventListener("online", () => hiveVenueSession?.setOnline(true));
$("race-quit").addEventListener("click", stopRace);
applyPerfVisibility();
if (save.renderer === "cinematic") startCinematic();
requestAnimationFrame(frame);
openGate();
