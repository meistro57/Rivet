// filename: js/sound.js
// Synthesised effects and the shared audio mixer. Off until the first gesture.

import { cleanAudioSettings, createAudioMixer, mergeAudioSettings } from "./audio-mixer.js";

let ctx;
let mixer;
let settings = cleanAudioSettings();
export let muted = settings.muted;

export function getAudioSettings() {
  return { ...settings };
}

export function configureAudio(input = {}) {
  settings = cleanAudioSettings(input);
  muted = settings.muted;
  mixer?.update(settings);
  return getAudioSettings();
}

export function applyAudioSettings(patch = {}) {
  settings = mergeAudioSettings(settings, patch);
  muted = settings.muted;
  mixer?.update(settings);
  return getAudioSettings();
}

export function startSound(startMuted) {
  if (startMuted !== undefined) {
    settings = mergeAudioSettings(settings, { muted: Boolean(startMuted) });
    muted = settings.muted;
  }
  if (ctx) {
    mixer?.update(settings);
    return;
  }
  const C = typeof window !== "undefined" ? window.AudioContext ?? window.webkitAudioContext : null;
  if (!C) return;
  try {
    ctx = new C();
    mixer = createAudioMixer(ctx, settings);
  } catch {
    ctx = undefined;
    mixer = undefined;
    return;
  }
  if (!mixer) {
    ctx = undefined;
    return;
  }
}
export const setMuted = (m) => applyAudioSettings({ muted: Boolean(m) }).muted;
export const setMasterVolume = (value) => applyAudioSettings({ masterVolume: value }).masterVolume;
export const setMusicVolume = (value) => applyAudioSettings({ musicVolume: value }).musicVolume;
export const setEffectsVolume = (value) => applyAudioSettings({ effectsVolume: value }).effectsVolume;

/** Shared WebAudio context for spatial kiosk audio; created on entry gesture. */
export function audioContext() {
  return ctx ?? null;
}

export function musicDestination(forContext) {
  if (!ctx || forContext !== ctx || !mixer) return null;
  return mixer.music;
}

export function effectsDestination(forContext) {
  if (!ctx || forContext !== ctx || !mixer) return null;
  return mixer.effects;
}

/** Voices skip the music and effects sliders but still obey Master and Sound Off. */
export function voiceDestination(forContext) {
  if (!ctx || forContext !== ctx || !mixer) return null;
  return mixer.master;
}

export function audioMixerState() {
  if (!mixer) return null;
  return { limited: mixer.limited, fallbackHeadroom: mixer.fallbackHeadroom, settings: mixer.settings };
}

export async function unlockAudio() {
  if (!ctx) return null;
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      /* the next explicit gesture can try again */
    }
  }
  return ctx;
}

function tone(freq, at, length, type = "sine", gain = 0.3, slide = 1, destination = mixer?.effects) {
  if (!ctx || !destination) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  o.frequency.exponentialRampToValueAtTime(freq * slide, at + length);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + length);
  o.connect(g).connect(destination);
  o.start(at);
  o.stop(at + length + 0.02);
}

/** A burst of filtered hiss, for dust and falling dirt. */
let hiss = null;
function rumble(at, length, gain, from, to) {
  if (!ctx || !mixer) return;
  if (!hiss) {
    hiss = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = hiss.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const source = ctx.createBufferSource();
  source.buffer = hiss;
  const low = ctx.createBiquadFilter();
  low.type = "lowpass";
  low.frequency.setValueAtTime(from, at);
  low.frequency.exponentialRampToValueAtTime(to, at + length);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, at + length);
  source.connect(low).connect(g).connect(mixer.effects);
  source.start(at, Math.random() * 0.1);
  source.stop(at + Math.min(1.85, length) + 0.02);
}

/** A struck bell: a fundamental and two quieter, shorter partials. */
const chime = (f, t) => {
  tone(f, t, 2.2, "sine", 0.24);
  tone(f * 2.76, t, 0.9, "sine", 0.07);
  tone(f * 5.4, t, 0.35, "sine", 0.03);
};

const SOUNDS = {
  rivet: (t) => [880, 1320, 1760].forEach((f, i) => tone(f, t + i * 0.07, 0.35, "triangle", 0.26)),
  all: (t) => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, t + i * 0.12, 0.7, "triangle", 0.18)),
  join: (t) => [494, 740].forEach((f, i) => tone(f, t + i * 0.1, 0.3, "sine", 0.2)),
  leave: (t) => [587, 392].forEach((f, i) => tone(f, t + i * 0.1, 0.3, "sine", 0.15)),
  say: (t) => tone(660, t, 0.09, "sine", 0.14),
  step: (t) => tone(95 + Math.random() * 30, t, 0.06, "triangle", 0.12, 0.5),
  jump: (t) => tone(210, t, 0.14, "sine", 0.14, 1.7),
  kick: (t) => tone(170, t, 0.12, "triangle", 0.4, 0.4),
  bell: (t) => [0, 0.45].forEach((d) => tone(1180, t + d, 0.6, "sine", 0.16)),
  chime0: (t) => chime(392, t),
  chime1: (t) => chime(494, t),
  chime2: (t) => chime(587, t),
  chime3: (t) => chime(784, t),
  sour: (t) => [185, 196].forEach((f) => tone(f, t, 0.7, "sawtooth", 0.07, 0.8)),
  gate: (t) => {
    tone(70, t, 1.6, "sawtooth", 0.16, 0.6);
    [392, 494, 587, 784, 988].forEach((f, i) => tone(f, t + 0.5 + i * 0.13, 1.2, "sine", 0.14));
  },
  drip: (t) => tone(900 + Math.random() * 700, t, 0.12, "sine", 0.05, 1.6),
  tick: (t) => tone(440, t, 0.14, "square", 0.08),
  go: (t) => tone(880, t, 0.5, "square", 0.1),
  check: (t) => [660, 990].forEach((f, i) => tone(f, t + i * 0.06, 0.18, "triangle", 0.22)),
  pick: (t) => {
    tone(1450 + Math.random() * 250, t, 0.09, "square", 0.05, 0.7);
    tone(240, t, 0.1, "triangle", 0.22, 0.5);
  },
  crumble: (t) => [0, 0.06, 0.11, 0.19].forEach((d, i) => tone(190 - i * 28, t + d, 0.16, "triangle", 0.2, 0.5)),
  ore: (t) => [988, 1319].forEach((f, i) => tone(f, t + i * 0.06, 0.22, "triangle", 0.18)),
  fuse: (t) => tone(620, t, 0.06, "square", 0.05, 1.3),
  // A slide whistle, then a big soft "poomf".
  boom: (t) => {
    tone(1400, t, 0.35, "sine", 0.1, 0.25);
    tone(120, t + 0.32, 0.9, "triangle", 0.4, 0.3);
    tone(62, t + 0.32, 1.2, "sine", 0.3, 0.5);
    [0.7, 0.85, 1.05].forEach((d) => tone(150 + Math.random() * 120, t + d, 0.12, "triangle", 0.1, 0.5));
  },
  toss: (t) => tone(520, t, 0.32, "sine", 0.09, 1.8),
  // The Blast Pit: a thump, a roar and dirt coming back down.
  blast: (t) => {
    tone(88, t, 1.3, "sine", 0.5, 0.32);
    tone(150, t, 0.5, "triangle", 0.34, 0.3);
    rumble(t, 1.6, 0.5, 2600, 90);
    [0.55, 0.7, 0.78, 0.96, 1.15, 1.4].forEach((d) => tone(170 + Math.random() * 160, t + d, 0.07, "triangle", 0.07, 0.5));
  },
  farblast: (t) => {
    tone(70, t, 1.1, "sine", 0.16, 0.4);
    rumble(t, 1.2, 0.08, 500, 80);
  },
  horn: (t) => [0, 0.42].forEach((d) => [262, 330].forEach((f) => tone(f, t + d, 0.32, "sawtooth", 0.05, 0.98))),
  tip: (t) => {
    tone(110, t, 0.6, "triangle", 0.2, 0.6);
    rumble(t, 1.5, 0.3, 900, 200);
  },
  lever: (t) => {
    tone(150, t, 0.07, "square", 0.06, 0.6);
    tone(520, t + 0.03, 0.05, "triangle", 0.08, 0.7);
  },
  whoosh: (t) => {
    tone(70, t, 0.9, "sawtooth", 0.14, 2.4);
    tone(140, t + 0.08, 1.1, "triangle", 0.2, 0.5);
  },
  clunk: (t) => [180, 95].forEach((f, i) => tone(f, t + i * 0.09, 0.22, "square", 0.12, 0.5)),
  door: (t) => {
    tone(220, t, 0.16, "sine", 0.045, 0.8);
    tone(620, t + 0.12, 0.08, "triangle", 0.035, 0.9);
  },
  thunder: (t) => {
    tone(58, t, 1.5, "sawtooth", 0.22, 0.55);
    tone(41, t + 0.18, 1.8, "sine", 0.18, 0.5);
    tone(86, t + 0.06, 0.7, "triangle", 0.16, 0.4);
  },
  curtain: (t) => {
    tone(150, t, 0.48, "sawtooth", 0.05, 0.7);
    tone(480, t + 0.16, 0.28, "triangle", 0.045, 0.85);
    tone(760, t + 0.3, 0.16, "sine", 0.03, 1.2);
  },
  arcadeBlip: (t) => {
    tone(660, t, 0.06, "square", 0.06, 1.35);
    tone(990, t + 0.05, 0.08, "triangle", 0.08, 1.1);
  },
  arcadeChime: (t) => {
    [523, 659, 784, 1047].forEach((f, i) => tone(f, t + i * 0.055, 0.18, "triangle", 0.1));
  },
  arcadeLaunch: (t) => {
    tone(392, t, 0.1, "square", 0.05, 1.5);
    tone(587, t + 0.07, 0.12, "triangle", 0.09, 1.35);
    tone(880, t + 0.14, 0.22, "sine", 0.11, 1.2);
  },
  arcadeMiss: (t) => {
    tone(260, t, 0.12, "sawtooth", 0.06, 0.7);
    tone(190, t + 0.1, 0.18, "square", 0.05, 0.75);
  },
};

export function play(name) {
  if (!ctx || !mixer || muted || settings.masterVolume <= 0 || settings.effectsVolume <= 0) return;
  if (ctx.state === "suspended") ctx.resume();
  SOUNDS[name]?.(ctx.currentTime);
}

let blow = null;
/**
 * A steady rush of air for as long as something is blowing. `level` is 0 to 1 and
 * already includes distance; `heat` adds a low roar. Zero lets it fade and stop.
 */
export function rush(level, heat = 0) {
  if (!ctx || !mixer || (!blow && !(level > 0.002))) return;
  const t = ctx.currentTime;
  if (!blow) {
    if (ctx.state === "suspended") return;
    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const d = buffer.getChannelData(0);
    let low = 0;
    for (let i = 0; i < length; i++) d[i] = low += (Math.random() * 2 - 1 - low) * 0.18;
    for (let i = 0; i < 2000; i++) d[i] = d[i] * (i / 2000) + d[length - 2000 + i] * (1 - i / 2000); // no click where it loops
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopEnd = (length - 2000) / ctx.sampleRate;
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(tone).connect(gain).connect(mixer.effects);
    source.start();
    blow = { source, tone, gain, quiet: 0 };
  }
  blow.gain.gain.setTargetAtTime(Math.min(0.55, level * (0.3 + 0.25 * heat)), t, 0.25);
  blow.tone.frequency.setTargetAtTime(220 + 1100 * Math.min(1, level) * (1 - 0.55 * heat), t, 0.3);
  if (level > 0.002) blow.quiet = 0;
  else if (!blow.quiet) blow.quiet = t;
  else if (t - blow.quiet > 2) {
    blow.source.stop();
    blow.gain.disconnect();
    blow = null;
  }
}

export async function playPreviewCue() {
  if (muted) return { ok: false, reason: "muted" };
  if (!ctx) startSound(settings.muted);
  if (!ctx || !mixer) return { ok: false, reason: "audio_unavailable" };
  if (ctx.state === "suspended") {
    await unlockAudio();
    if (!ctx || !mixer) return { ok: false, reason: "audio_unavailable" };
    if (ctx.state !== "running") return { ok: false, reason: "gesture_required" };
  }
  if (muted) return { ok: false, reason: "muted" };
  const t = ctx.currentTime + 0.02;
  tone(520, t, 0.18, "triangle", 0.16, 1, mixer.effects);
  tone(780, t + 0.14, 0.22, "triangle", 0.16, 1, mixer.effects);
  tone(330, t, 0.42, "sine", 0.1, 1, mixer.music);
  tone(440, t + 0.06, 0.36, "sine", 0.1, 1, mixer.music);
  return { ok: true };
}

let trailAudio = null;
let trailBuffer = null;
const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));

function trailNoise() {
  if (trailBuffer) return trailBuffer;
  const length = ctx.sampleRate * 3;
  trailBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const d = trailBuffer.getChannelData(0);
  let low = 0;
  for (let i = 0; i < length; i++) d[i] = low += (Math.random() * 2 - 1 - low) * 0.11;
  for (let i = 0; i < 4096; i++) d[i] = d[i] * (i / 4096) + d[length - 4096 + i] * (1 - i / 4096);
  return trailBuffer;
}

function trailVoice(type, frequency, q, gain) {
  const source = ctx.createBufferSource();
  source.buffer = trailNoise();
  source.loop = true;
  source.loopEnd = source.buffer.duration - 4096 / ctx.sampleRate;
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = frequency;
  filter.Q.value = q;
  const node = ctx.createGain();
  node.gain.value = 0;
  source.connect(filter).connect(node).connect(mixer.effects);
  source.start();
  return { source, filter, node };
}

function clearTrailAudio() {
  if (!trailAudio) return;
  for (const v of Object.values(trailAudio.voices)) {
    try {
      v.source.stop();
    } catch {
      /* already stopped */
    }
    v.node.disconnect();
  }
  trailAudio = null;
}

/**
 * Whispering Creek Trail ambience: positional creek, waterfall, leaves and
 * occasional birdsong. `levels` are 0 to 1 and already include distance.
 * Does nothing until the first entry gesture has opened the audio context.
 */
export function trail(levels = {}) {
  if (!ctx || !mixer) return;
  const quietNow = muted || settings.masterVolume <= 0 || settings.effectsVolume <= 0;
  const fall = quietNow ? 0 : clamp01(levels.fall);
  const creek = quietNow ? 0 : clamp01(levels.creek);
  const forest = quietNow ? 0 : clamp01(levels.forest);
  const birds = quietNow ? 0 : clamp01(levels.birds);
  const any = Math.max(fall, creek, forest, birds) > 0.004;
  const t = ctx.currentTime;
  if (!any && !trailAudio) return;
  if (!trailAudio) {
    if (ctx.state === "suspended") return;
    trailAudio = {
      voices: {
        fall: trailVoice("bandpass", 1350, 0.45, 0),
        rumble: trailVoice("lowpass", 170, 0.4, 0),
        creek: trailVoice("bandpass", 620, 0.8, 0),
        forest: trailVoice("lowpass", 430, 0.5, 0),
      },
      quiet: any ? 0 : t,
      nextBird: t + 1.2,
    };
  }
  const v = trailAudio.voices;
  v.fall.node.gain.setTargetAtTime(fall * 0.42, t, 0.3);
  v.rumble.node.gain.setTargetAtTime(fall * 0.26, t, 0.35);
  v.creek.node.gain.setTargetAtTime(creek * 0.34, t, 0.3);
  v.forest.node.gain.setTargetAtTime(forest * 0.16, t, 0.4);
  v.fall.filter.frequency.setTargetAtTime(1150 + fall * 650, t, 0.4);
  v.creek.filter.frequency.setTargetAtTime(520 + creek * 260, t, 0.4);
  if (birds > 0.03 && t >= trailAudio.nextBird) {
    const at = t + 0.03;
    const base = 1900 + Math.random() * 900;
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const f = base * (0.92 + Math.random() * 0.22);
      tone(f, at + i * (0.09 + Math.random() * 0.05), 0.11, "sine", 0.022 * birds, 1.28, mixer.effects);
    }
    trailAudio.nextBird = t + 2.6 + Math.random() * 6.5;
  }
  if (any) trailAudio.quiet = 0;
  else if (!trailAudio.quiet) trailAudio.quiet = t;
  else if (t - trailAudio.quiet > 4) clearTrailAudio();
}

let theatreAudio = null;

function clearTheatreAudio() {
  if (!theatreAudio) return;
  for (const voice of Object.values(theatreAudio.voices)) {
    try {
      voice.source.stop();
    } catch {
      /* already stopped */
    }
    voice.node.disconnect();
  }
  if (theatreAudio.organ) {
    try {
      theatreAudio.organ.source.stop();
    } catch {
      /* already stopped */
    }
    theatreAudio.organ.node.disconnect();
  }
  theatreAudio = null;
}

/**
 * The Mechanical Theatre's positional ambience: a low clockwork hum, a quiet
 * machine wash and a warm organ pad that follow the shared show cues. `levels`
 * are 0 to 1 and already include distance/inside gain. Nothing plays until the
 * shared audio context exists and Sound Off / mixer sliders allow it.
 */
export function theatre(levels = {}) {
  if (!ctx || !mixer) return;
  const effectsQuiet = muted || settings.masterVolume <= 0 || settings.effectsVolume <= 0;
  const musicQuiet = muted || settings.masterVolume <= 0 || settings.musicVolume <= 0;
  const ambience = effectsQuiet ? 0 : clamp01(levels.ambience);
  const machinery = effectsQuiet ? 0 : clamp01(levels.machinery);
  const music = musicQuiet ? 0 : clamp01(levels.music);
  const any = Math.max(ambience, machinery, music) > 0.004;
  const t = ctx.currentTime;
  if (!any && !theatreAudio) return;
  if (!theatreAudio) {
    if (ctx.state === "suspended") return;
    let organ = null;
    if (typeof ctx.createOscillator === "function") {
      const source = ctx.createOscillator();
      source.type = "triangle";
      if (source.frequency?.setValueAtTime) source.frequency.setValueAtTime(196, t);
      else if (source.frequency) source.frequency.value = 196;
      const node = ctx.createGain();
      node.gain.value = 0;
      source.connect(node).connect(mixer.music);
      if (source.start) source.start();
      organ = { source, node };
    }
    theatreAudio = {
      voices: {
        hum: trailVoice("lowpass", 140, 0.5, 0),
        machine: trailVoice("bandpass", 430, 0.7, 0),
      },
      organ,
      quiet: any ? 0 : t,
    };
  }
  const voices = theatreAudio.voices;
  voices.hum.node.gain.setTargetAtTime(ambience * 0.32, t, 0.35);
  voices.machine.node.gain.setTargetAtTime(machinery * 0.24, t, 0.3);
  voices.machine.filter.frequency.setTargetAtTime(360 + machinery * 260, t, 0.4);
  if (theatreAudio.organ) {
    theatreAudio.organ.node.gain.setTargetAtTime(music * 0.2, t, 0.35);
    const freq = theatreAudio.organ.source.frequency;
    if (freq?.setTargetAtTime) freq.setTargetAtTime(196 + music * 92, t, 0.5);
  }
  if (any) theatreAudio.quiet = 0;
  else if (!theatreAudio.quiet) theatreAudio.quiet = t;
  else if (t - theatreAudio.quiet > 4) clearTheatreAudio();
}

let arcadeAudio = null;
const ARCADE_NOTES = [261.63, 329.63, 392.0, 493.88, 392.0, 329.63, 293.66, 392.0];

function clearArcadeAudio() {
  if (!arcadeAudio) return;
  for (const voice of Object.values(arcadeAudio.voices)) {
    try {
      voice.source.stop();
    } catch {
      /* already stopped */
    }
    voice.node.disconnect();
  }
  for (const osc of [arcadeAudio.pad, arcadeAudio.arp]) {
    if (!osc) continue;
    try {
      osc.source.stop();
    } catch {
      /* already stopped */
    }
    osc.node.disconnect();
  }
  arcadeAudio = null;
}

/**
 * Positional retro-futuristic ambience for Meistro's Circus Arcade: soft
 * cabinet power hum on effects and a gentle synth/arpeggio shimmer on music.
 * Reuses voices across frames, respects Sound Off & sliders, and never plays
 * before the shared gesture-unlocked AudioContext exists.
 */
export function arcade(levels = {}) {
  if (!ctx || !mixer) return;
  const effectsQuiet = muted || settings.masterVolume <= 0 || settings.effectsVolume <= 0;
  const musicQuiet = muted || settings.masterVolume <= 0 || settings.musicVolume <= 0;
  const ambience = effectsQuiet ? 0 : clamp01(levels.ambience);
  const synth = musicQuiet ? 0 : clamp01(levels.synth);
  const pulse = effectsQuiet ? 0 : clamp01(levels.pulse);
  const any = Math.max(ambience, synth, pulse) > 0.004;
  const t = ctx.currentTime;
  if (!any && !arcadeAudio) return;
  if (!arcadeAudio) {
    if (ctx.state === "suspended") return;
    let pad = null;
    let arp = null;
    if (typeof ctx.createOscillator === "function") {
      const pOsc = ctx.createOscillator();
      pOsc.type = "triangle";
      if (pOsc.frequency?.setValueAtTime) pOsc.frequency.setValueAtTime(130.81, t);
      else if (pOsc.frequency) pOsc.frequency.value = 130.81;
      const pGain = ctx.createGain();
      pGain.gain.value = 0;
      pOsc.connect(pGain).connect(mixer.music);
      if (pOsc.start) pOsc.start();
      pad = { source: pOsc, node: pGain };

      const aOsc = ctx.createOscillator();
      aOsc.type = "sine";
      if (aOsc.frequency?.setValueAtTime) aOsc.frequency.setValueAtTime(261.63, t);
      else if (aOsc.frequency) aOsc.frequency.value = 261.63;
      const aGain = ctx.createGain();
      aGain.gain.value = 0;
      aOsc.connect(aGain).connect(mixer.music);
      if (aOsc.start) aOsc.start();
      arp = { source: aOsc, node: aGain };
    }
    arcadeAudio = {
      voices: {
        hum: trailVoice("lowpass", 180, 0.5, 0),
      },
      pad,
      arp,
      step: 0,
      nextNote: t + 0.35,
      nextBlip: t + 1.8,
      quiet: any ? 0 : t,
    };
  }
  arcadeAudio.voices.hum.node.gain.setTargetAtTime(ambience * 0.22, t, 0.35);
  if (arcadeAudio.pad) {
    arcadeAudio.pad.node.gain.setTargetAtTime(synth * 0.14, t, 0.35);
  }
  if (arcadeAudio.arp) {
    arcadeAudio.arp.node.gain.setTargetAtTime(synth * 0.085, t, 0.25);
    if (synth > 0.02 && t >= arcadeAudio.nextNote) {
      const note = ARCADE_NOTES[arcadeAudio.step % ARCADE_NOTES.length];
      arcadeAudio.step += 1;
      const freq = arcadeAudio.arp.source.frequency;
      if (freq?.setTargetAtTime) freq.setTargetAtTime(note, t, 0.08);
      else if (freq) freq.value = note;
      arcadeAudio.nextNote = t + 0.55;
    }
  }
  if (pulse > 0.04 && t >= arcadeAudio.nextBlip) {
    const f = 520 + (arcadeAudio.step % 5) * 140;
    tone(f, t + 0.02, 0.065, "triangle", 0.024 * pulse, 1.22, mixer.effects);
    arcadeAudio.nextBlip = t + 1.9 + (arcadeAudio.step % 3) * 0.7;
  }
  if (any) arcadeAudio.quiet = 0;
  else if (!arcadeAudio.quiet) arcadeAudio.quiet = t;
  else if (t - arcadeAudio.quiet > 4) clearArcadeAudio();
}

/** Play one tonal note for the optional Neon Sequence Sprint challenge. */
export function playArcadePad(freq) {
  if (!ctx || !mixer || muted || settings.masterVolume <= 0 || settings.effectsVolume <= 0) return;
  if (ctx.state === "suspended") ctx.resume();
  const f = Number.isFinite(freq) ? Math.max(180, Math.min(2000, freq)) : 523.25;
  tone(f, ctx.currentTime, 0.16, "triangle", 0.12, 1.02);
}
