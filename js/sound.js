// filename: js/sound.js
// A few synthesised sounds. Off until the first click, as browsers require.

let ctx;
let out;
export let muted = false;

export function startSound(startMuted) {
  muted = startMuted;
  if (ctx) return;
  const C = window.AudioContext ?? window.webkitAudioContext;
  if (!C) return;
  ctx = new C();
  out = ctx.createGain();
  out.gain.value = 0.35;
  out.connect(ctx.destination);
}
export const setMuted = (m) => (muted = m);

/** Shared WebAudio context for spatial kiosk audio; created on entry gesture. */
export function audioContext() {
  return ctx ?? null;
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

function tone(freq, at, length, type = "sine", gain = 0.3, slide = 1) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, at);
  o.frequency.exponentialRampToValueAtTime(freq * slide, at + length);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + length);
  o.connect(g).connect(out);
  o.start(at);
  o.stop(at + length + 0.02);
}

const SOUNDS = {
  rivet: (t) => [880, 1320, 1760].forEach((f, i) => tone(f, t + i * 0.07, 0.35, "triangle", 0.3)),
  all: (t) => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, t + i * 0.12, 0.7, "triangle", 0.3)),
  join: (t) => [494, 740].forEach((f, i) => tone(f, t + i * 0.1, 0.3, "sine", 0.22)),
  leave: (t) => [587, 392].forEach((f, i) => tone(f, t + i * 0.1, 0.3, "sine", 0.16)),
  say: (t) => tone(660, t, 0.09, "sine", 0.14),
  step: (t) => tone(95 + Math.random() * 30, t, 0.06, "triangle", 0.12, 0.5),
  jump: (t) => tone(210, t, 0.14, "sine", 0.14, 1.7),
  kick: (t) => tone(170, t, 0.12, "triangle", 0.4, 0.4),
  bell: (t) => [0, 0.45].forEach((d) => tone(1180, t + d, 0.6, "sine", 0.16)),
  thunder: (t) => {
    tone(58, t, 1.5, "sawtooth", 0.22, 0.55);
    tone(41, t + 0.18, 1.8, "sine", 0.18, 0.5);
    tone(86, t + 0.06, 0.7, "triangle", 0.16, 0.4);
  },
};

export function play(name) {
  if (!ctx || muted) return;
  if (ctx.state === "suspended") ctx.resume();
  SOUNDS[name](ctx.currentTime);
}
