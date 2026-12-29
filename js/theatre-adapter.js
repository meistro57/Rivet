// filename: js/theatre-adapter.js
// Versioned theatre event adapter (issue #68, shared contract with #29/#67).
// The mock ChatBridge stream is a deterministic, clearly labelled script with
// no network, AI model, recording or private-conversation access. Future live
// ChatBridge and StageMind integrations must translate their approved public
// events into rivet-theatre-adapter/1 events; this module owns the validation,
// caption/expression/lighting synchronization and director show state.

import {
  CURTAIN_SPEED,
  DEFAULT_CUE,
  theatreCurtainTarget,
  THEATRE_CAST,
  THEATRE_CAST_IDS,
  THEATRE_CUES,
  THEATRE_CUE_IDS,
  THEATRE_EXPRESSIONS,
} from "./theatre-core.js";

export const THEATRE_ADAPTER_VERSION = "rivet-theatre-adapter/1";
export const THEATRE_EVENT_TYPES = Object.freeze(["show_start", "lighting", "line", "expression", "show_end"]);
export const MAX_LINE_LENGTH = 280;
export const MIN_CAPTION_SECONDS = 0.4;
export const MAX_CAPTION_SECONDS = 20;

const CAST_IDS = new Set(THEATRE_CAST_IDS);
const EXPRESSIONS = new Set(THEATRE_EXPRESSIONS);
const CUES = new Set(THEATRE_CUE_IDS);
const lineText = (value) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, MAX_LINE_LENGTH) : "");

/** Validate an adapter object before any stream is read. */
export function validateTheatreAdapter(adapter) {
  const errors = [];
  if (!adapter || typeof adapter !== "object" || Array.isArray(adapter)) {
    return { ok: false, errors: ["Adapter must be an object"] };
  }
  if (adapter.version !== THEATRE_ADAPTER_VERSION) errors.push(`Adapter version must be ${THEATRE_ADAPTER_VERSION}`);
  if (typeof adapter.kind !== "string" || !adapter.kind.trim() || adapter.kind.length > 64) errors.push("Adapter kind is required");
  if (typeof adapter.live !== "boolean") errors.push("Adapter live flag must be boolean");
  if (typeof adapter.label !== "string" || !adapter.label.trim() || adapter.label.length > 240) errors.push("Adapter label is required");
  if (typeof adapter.createStream !== "function") errors.push("Adapter createStream is required");
  if (adapter.capabilities !== undefined && (typeof adapter.capabilities !== "object" || adapter.capabilities === null)) {
    errors.push("Adapter capabilities must be an object");
  }
  return { ok: errors.length === 0, errors };
}

/** Normalize one event to the versioned contract, or null if it is not valid. */
export function normalizeTheatreEvent(raw, { castIds = THEATRE_CAST_IDS, cues = THEATRE_CUE_IDS } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const at = raw.at;
  if (!Number.isFinite(at) || at < 0 || at > 3600) return null;
  const allowedCast = castIds instanceof Set ? castIds : new Set(castIds);
  const allowedCues = cues instanceof Set ? cues : new Set(cues);
  if (raw.type === "show_start") {
    const title = lineText(raw.title ?? "The Clockwork Roundtable").slice(0, 120);
    return title ? Object.freeze({ at, type: "show_start", title }) : null;
  }
  if (raw.type === "show_end") return Object.freeze({ at, type: "show_end" });
  if (raw.type === "lighting") {
    if (typeof raw.cue !== "string" || !allowedCues.has(raw.cue) || !CUES.has(raw.cue)) return null;
    return Object.freeze({ at, type: "lighting", cue: raw.cue });
  }
  if (raw.type === "expression") {
    if (typeof raw.speakerId !== "string" || !allowedCast.has(raw.speakerId) || !CAST_IDS.has(raw.speakerId)) return null;
    if (typeof raw.expression !== "string" || !EXPRESSIONS.has(raw.expression)) return null;
    return Object.freeze({ at, type: "expression", speakerId: raw.speakerId, expression: raw.expression });
  }
  if (raw.type === "line") {
    if (typeof raw.speakerId !== "string" || !allowedCast.has(raw.speakerId) || !CAST_IDS.has(raw.speakerId)) return null;
    const text = lineText(raw.text);
    if (!text) return null;
    const duration = Number.isFinite(raw.duration)
      ? Math.max(MIN_CAPTION_SECONDS, Math.min(MAX_CAPTION_SECONDS, raw.duration))
      : Math.max(2.4, Math.min(8, 2.0 + text.length * 0.05));
    const expression = typeof raw.expression === "string" && EXPRESSIONS.has(raw.expression) ? raw.expression : "pleased";
    const reactions = {};
    if (raw.reactions && typeof raw.reactions === "object" && !Array.isArray(raw.reactions)) {
      for (const [id, value] of Object.entries(raw.reactions)) {
        if (CAST_IDS.has(id) && allowedCast.has(id) && id !== raw.speakerId && typeof value === "string" && EXPRESSIONS.has(value)) {
          reactions[id] = value;
        }
      }
    }
    return Object.freeze({
      at,
      type: "line",
      speakerId: raw.speakerId,
      text,
      duration: Math.round(duration * 100) / 100,
      expression,
      reactions: Object.freeze(reactions),
    });
  }
  return null;
}

/**
 * Turn any validated adapter's stream into sorted, normalized events. Invalid
 * individual events are reported and dropped rather than allowed to break the
 * show; an invalid adapter returns ok:false and no events.
 */
export function createTheatreStream(adapter, { castIds = THEATRE_CAST_IDS, cues = THEATRE_CUE_IDS } = {}) {
  const validation = validateTheatreAdapter(adapter);
  if (!validation.ok) return { ok: false, errors: validation.errors, events: [], duration: 0, title: "", live: false };
  let raw;
  try {
    raw = adapter.createStream({ castIds: [...castIds], cues: [...cues] });
  } catch (error) {
    return { ok: false, errors: [error?.message ?? String(error)], events: [], duration: 0, title: "", live: adapter.live };
  }
  const rawEvents = Array.isArray(raw) ? raw : Array.isArray(raw?.events) ? raw.events : null;
  if (!rawEvents) return { ok: false, errors: ["Adapter stream must contain events"], events: [], duration: 0, title: "", live: adapter.live };
  const errors = [];
  const events = [];
  rawEvents.forEach((event, index) => {
    const normalized = normalizeTheatreEvent(event, { castIds, cues });
    if (normalized) events.push({ event: normalized, index });
    else errors.push(`event ${index} is not a valid ${THEATRE_ADAPTER_VERSION} event`);
  });
  events.sort((a, b) => a.event.at - b.event.at || a.index - b.index);
  const ordered = events.map((entry) => entry.event);
  let duration = 0;
  for (const event of ordered) {
    const end = event.at + (event.type === "line" ? event.duration : 0);
    if (end > duration) duration = end;
  }
  if (Number.isFinite(raw?.duration) && raw.duration >= duration) duration = raw.duration;
  return {
    ok: true,
    errors,
    events: Object.freeze(ordered),
    duration: Math.round(duration * 100) / 100,
    title: lineText(raw?.title ?? ordered.find((e) => e.type === "show_start")?.title ?? "The Clockwork Roundtable").slice(0, 120),
    live: adapter.live === true,
  };
}

// ---------- Mock ChatBridge ----------

const MOCK_LINES = Object.freeze([
  Object.freeze({
    speakerId: "bram",
    text: "Good evening, Rivet. The lamps are warm and every gear is turning.",
    expression: "pleased",
    cue: "warm",
    reactions: { lyra: "curious" },
  }),
  Object.freeze({
    speakerId: "lyra",
    text: "Then let the Choir begin. Mind the brass, it bites.",
    expression: "curious",
    cue: "amber",
    reactions: { bram: "pleased", cog: "listening" },
  }),
  Object.freeze({
    speakerId: "cog",
    text: "I have counted the audience. Four rows of shadows and one very polite door.",
    expression: "concerned",
    cue: "teal",
    reactions: { ember: "pleased" },
  }),
  Object.freeze({
    speakerId: "ember",
    text: "Keep the boiler steady. I can hold a note, but not the roof.",
    expression: "pleased",
    reactions: { fable: "surprised" },
  }),
  Object.freeze({
    speakerId: "fable",
    text: "A roundtable, then. Who has a question for the clockwork?",
    expression: "curious",
    cue: "spotlight",
    reactions: { cog: "listening" },
  }),
  Object.freeze({
    speakerId: "bram",
    text: "Only the old one: what does a town remember?",
    expression: "concerned",
    cue: "crimson",
    reactions: { lyra: "curious" },
  }),
  Object.freeze({
    speakerId: "lyra",
    text: "Warm windows. Wet pavement. The last train waiting for someone.",
    expression: "pleased",
    cue: "amber",
    reactions: { ember: "pleased" },
  }),
  Object.freeze({
    speakerId: "cog",
    text: "I remember the count of rivets, and which ones went missing.",
    expression: "curious",
    reactions: { bram: "pleased" },
  }),
  Object.freeze({
    speakerId: "ember",
    text: "I remember every tune the shop speakers played.",
    expression: "pleased",
    cue: "teal",
    reactions: { fable: "pleased" },
  }),
  Object.freeze({
    speakerId: "fable",
    text: "I remember the hush just before the curtain rose.",
    expression: "surprised",
    cue: "spotlight",
    reactions: { lyra: "pleased" },
  }),
  Object.freeze({
    speakerId: "bram",
    text: "Then we remember enough. Let the gears keep time.",
    expression: "pleased",
    cue: "warm",
    reactions: { cog: "pleased", ember: "pleased", fable: "pleased", lyra: "pleased" },
  }),
  Object.freeze({
    speakerId: "cog",
    text: "Curtain down. Mind the step on your way out.",
    expression: "bowing",
    cue: "house",
    reactions: { bram: "bowing", lyra: "bowing", ember: "bowing", fable: "bowing" },
  }),
]);

function mockLineDuration(text) {
  return Math.round(Math.max(2.6, Math.min(7.2, 2.2 + text.length * 0.045)) * 10) / 10;
}

/** Build the deterministic, original scripted show for the selected cast. */
export function buildMockShow({ castIds = THEATRE_CAST_IDS } = {}) {
  const selected = new Set(THEATRE_CAST_IDS.filter((id) => castIds.includes(id)));
  if (!selected.size) return { title: "The Clockwork Roundtable (mock)", events: [], duration: 0 };
  const events = [{ at: 0, type: "show_start", title: "The Clockwork Roundtable (mock)" }];
  let at = 0.8;
  let currentCue = DEFAULT_CUE;
  events.push({ at: 0, type: "lighting", cue: "house" });
  for (const line of MOCK_LINES) {
    if (!selected.has(line.speakerId)) continue;
    if (line.cue && line.cue !== currentCue) {
      currentCue = line.cue;
      events.push({ at: Math.max(0, Math.round((at - 0.15) * 100) / 100), type: "lighting", cue: line.cue });
    }
    const duration = mockLineDuration(line.text);
    const reactions = {};
    for (const [id, expression] of Object.entries(line.reactions ?? {})) {
      if (selected.has(id)) reactions[id] = expression;
    }
    events.push({
      at: Math.round(at * 100) / 100,
      type: "line",
      speakerId: line.speakerId,
      text: line.text,
      duration,
      expression: line.expression,
      reactions,
    });
    at += duration + 0.45;
  }
  events.push({ at: Math.round((at - 0.2) * 100) / 100, type: "lighting", cue: "house" });
  events.push({ at: Math.round((at + 0.4) * 100) / 100, type: "show_end" });
  const duration = Math.round((at + 0.4) * 100) / 100;
  return { title: "The Clockwork Roundtable (mock)", events, duration };
}

/**
 * The mock ChatBridge adapter. It is intentionally local and synchronous:
 * there is no fetch, model call, microphone, recording or private chat path.
 */
export function createMockChatBridgeAdapter() {
  return Object.freeze({
    version: THEATRE_ADAPTER_VERSION,
    kind: "mock-chatbridge",
    live: false,
    label: "Mock ChatBridge (scripted demo - no live AI, recording or private chat)",
    description: "Deterministic five-performer Mechanical Theatre show. Original scripted lines only; no external service is contacted.",
    capabilities: Object.freeze({
      dialogue: true,
      expressions: true,
      lighting: true,
      captions: true,
      live: false,
      recording: false,
      privateAccess: false,
    }),
    createStream({ castIds = THEATRE_CAST_IDS } = {}) {
      const show = buildMockShow({ castIds });
      return {
        version: THEATRE_ADAPTER_VERSION,
        title: show.title,
        titleLabel: "Mock ChatBridge",
        mock: true,
        duration: show.duration,
        events: show.events,
      };
    },
  });
}

// ---------- Synchronized show controller ----------

function cleanCastIds(ids) {
  if (!Array.isArray(ids)) return null;
  const wanted = new Set(ids);
  const out = THEATRE_CAST_IDS.filter((id) => wanted.has(id));
  return out.length ? out : null;
}

/**
 * Director-controlled show state. One clock advances dialogue, expressions,
 * lighting cues and captions together, and every update is deterministic for a
 * given adapter, cast and delta-time sequence.
 */
export class TheatreShow {
  constructor({ adapter = createMockChatBridgeAdapter(), castIds = THEATRE_CAST_IDS, cue = null, now = () => Date.now() } = {}) {
    this.now = now;
    this.adapter = adapter;
    this.adapterCheck = validateTheatreAdapter(adapter);
    this.castIds = cleanCastIds(castIds) ?? [...THEATRE_CAST_IDS];
    this.cueOverride = typeof cue === "string" && CUES.has(cue) ? cue : null;
    this.curtainOverride = null;
    this.curtainSpeed = CURTAIN_SPEED.initial;
    this.stageLevel = 1;
    this.#reset();
  }

  #reset() {
    this.status = "idle";
    this.title = "";
    this.time = 0;
    this.duration = 0;
    this.events = [];
    this.nextIndex = 0;
    this.eventCue = DEFAULT_CUE;
    this.expressions = Object.fromEntries(THEATRE_CAST_IDS.map((id) => [id, "neutral"]));
    this.speakingId = null;
    this.caption = null;
    this.recentLines = [];
    this.error = this.adapterCheck.ok ? null : this.adapterCheck.errors.join("; ");
    this.live = this.adapter?.live === true;
  }

  #info() {
    return {
      version: this.adapter?.version ?? null,
      kind: this.adapter?.kind ?? null,
      label: this.adapter?.label ?? null,
      live: this.adapter?.live === true,
      capabilities: this.adapter?.capabilities ? { ...this.adapter.capabilities } : {},
    };
  }

  get cue() {
    return this.cueOverride ?? this.eventCue;
  }

  #applyEvent(event) {
    if (event.type === "show_start") {
      this.title = event.title;
      return;
    }
    if (event.type === "lighting") {
      if (CUES.has(event.cue)) this.eventCue = event.cue;
      return;
    }
    if (event.type === "expression") {
      if (this.expressions[event.speakerId] !== undefined) this.expressions[event.speakerId] = event.expression;
      return;
    }
    if (event.type === "line") {
      if (!this.castIds.includes(event.speakerId)) return;
      const speaker = THEATRE_CAST.find((c) => c.id === event.speakerId);
      this.expressions[event.speakerId] = event.expression;
      for (const [id, expression] of Object.entries(event.reactions ?? {})) {
        if (id !== event.speakerId && this.castIds.includes(id)) this.expressions[id] = expression;
      }
      this.speakingId = event.speakerId;
      this.caption = {
        speakerId: event.speakerId,
        speaker: speaker?.name ?? event.speakerId,
        text: event.text,
        expression: event.expression,
        startedAt: event.at,
        endsAt: Math.round((event.at + event.duration) * 100) / 100,
        duration: event.duration,
        mode: this.adapter?.live ? "live" : "mock",
      };
      this.recentLines.push({ speakerId: event.speakerId, speaker: speaker?.name ?? event.speakerId, text: event.text, at: event.at });
      if (this.recentLines.length > 6) this.recentLines.shift();
      return;
    }
    if (event.type === "show_end") {
      this.status = "ended";
      this.speakingId = null;
      this.caption = null;
    }
  }

  #drain() {
    while (this.nextIndex < this.events.length && this.events[this.nextIndex].at <= this.time + 1e-9) {
      const event = this.events[this.nextIndex];
      this.nextIndex += 1;
      this.#applyEvent(event);
      if (this.status === "ended") break;
    }
  }

  #expireCaption() {
    if (this.caption && this.time >= this.caption.endsAt - 1e-9) {
      const speakerId = this.speakingId;
      this.caption = null;
      this.speakingId = null;
      if (speakerId && this.expressions[speakerId] === "speaking") this.expressions[speakerId] = "listening";
    }
  }

  start() {
    if (this.status === "playing") return false;
    if (this.status === "paused") return this.resume();
    this.#reset();
    if (!this.adapterCheck.ok) return false;
    const stream = createTheatreStream(this.adapter, { castIds: this.castIds });
    if (!stream.ok) {
      this.error = stream.errors.join("; ");
      return false;
    }
    this.events = stream.events;
    this.duration = stream.duration;
    this.title = stream.title;
    this.status = "playing";
    this.#drain();
    return true;
  }

  pause() {
    if (this.status !== "playing") return false;
    this.status = "paused";
    return true;
  }

  resume() {
    if (this.status !== "paused") return false;
    this.status = "playing";
    return true;
  }

  stop() {
    const changed = this.status !== "idle" || this.time > 0;
    this.#reset();
    return changed;
  }

  /** Director cast selection: at least one of the five Choir performers. */
  setCast(ids) {
    const next = cleanCastIds(ids);
    if (!next) return false;
    if (next.length === this.castIds.length && next.every((id, i) => id === this.castIds[i])) return true;
    const wasPlaying = this.status === "playing";
    const wasPaused = this.status === "paused";
    this.castIds = next;
    this.#reset();
    if (wasPlaying && this.adapterCheck.ok) this.start();
    else if (wasPaused && this.adapterCheck.ok) {
      this.start();
      this.pause();
    }
    return true;
  }

  /** Director lighting cue, or "auto" to follow lighting events from the stream. */
  setCue(cueId) {
    if (cueId === null || cueId === undefined || cueId === "auto") {
      this.cueOverride = null;
      return true;
    }
    if (typeof cueId !== "string" || !CUES.has(cueId)) return false;
    this.cueOverride = cueId;
    return true;
  }

  setCurtain(position) {
    if (position === null || position === "auto") {
      this.curtainOverride = null;
      return true;
    }
    if (typeof position !== "number" || !Number.isFinite(position) || position < 0 || position > 1) return false;
    this.curtainOverride = position;
    return true;
  }

  setCurtainSpeed(speed) {
    if (typeof speed !== "number" || !Number.isFinite(speed) || speed < CURTAIN_SPEED.min || speed > CURTAIN_SPEED.max) return false;
    this.curtainSpeed = speed;
    return true;
  }

  setStageLevel(level) {
    if (typeof level !== "number" || !Number.isFinite(level) || level < 0 || level > 1) return false;
    this.stageLevel = level;
    return true;
  }

  resetStageControls() {
    this.curtainOverride = null;
    this.curtainSpeed = CURTAIN_SPEED.initial;
    this.stageLevel = 1;
    this.cueOverride = null;
  }

  setAdapter(adapter) {
    this.adapter = adapter;
    this.adapterCheck = validateTheatreAdapter(adapter);
    this.#reset();
    return this.adapterCheck.ok;
  }

  update(dt) {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (this.status !== "playing") return this.snapshot();
    this.time = Math.round((this.time + step) * 1000) / 1000;
    this.#drain();
    this.#expireCaption();
    if (this.status === "ended") {
      this.speakingId = null;
      this.caption = null;
    }
    return this.snapshot();
  }

  snapshot() {
    const caption = this.caption ? { ...this.caption } : null;
    return {
      mock: this.adapter?.live !== true,
      adapter: this.#info(),
      status: this.status,
      title: this.title,
      time: this.time,
      duration: this.duration,
      castIds: [...this.castIds],
      cast: THEATRE_CAST.map((member) => ({ ...member, active: this.castIds.includes(member.id), expression: this.expressions[member.id] ?? "neutral" })),
      expressions: { ...this.expressions },
      speakingId: this.speakingId,
      caption,
      cue: this.cue,
      eventCue: this.eventCue,
      cueOverride: this.cueOverride,
      curtainOverride: this.curtainOverride,
      curtainTarget: theatreCurtainTarget(this.status, this.curtainOverride),
      curtainSpeed: this.curtainSpeed,
      stageLevel: this.stageLevel,
      recentLines: this.recentLines.map((line) => ({ ...line })),
      error: this.error,
    };
  }
}

export { THEATRE_CAST_IDS };
