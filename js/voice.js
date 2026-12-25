// filename: js/voice.js
// Push-to-talk voice that fades with distance. Off until you join it.
//
// Your microphone is only connected to people who have also joined voice, and
// it stays switched off except while you hold the key. Loudness is worked out
// on the listener's side, so treat it as "talking in the street", not private.

export const VOICE_NEAR = 4; // full volume within this many metres
export const VOICE_FAR = 28; // silent beyond this
const MAX_TALK_MS = 60_000; // a stuck key can't leave a mic open forever
const RELINK_MS = 2_000; // each link renegotiates the call, so don't let a peer spam it

/** 1 up close, 0 at VOICE_FAR, easing between. Height counts, so floors separate. */
export function voiceGain(distance) {
  if (!Number.isFinite(distance)) return 0;
  const t = Math.min(1, Math.max(0, (distance - VOICE_NEAR) / (VOICE_FAR - VOICE_NEAR)));
  return (1 - t) ** 2;
}

/** -1 left to 1 right, for a camera facing `yaw`. Centred when someone is on top of you. */
export function voicePan(from, to, yaw) {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.5) return 0;
  return ((-Math.cos(yaw) * dx + Math.sin(yaw) * dz) / d) * 0.7;
}

export class ProximityVoice {
  constructor({
    getContext,
    getDestination,
    getMicrophone = () =>
      navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }),
    onChange = () => {},
    now = () => performance.now(),
  }) {
    this.getContext = getContext;
    this.getDestination = getDestination;
    this.getMicrophone = getMicrophone;
    this.onChange = onChange;
    this.now = now;
    this.net = null;
    this.on = false;
    this.busy = false;
    this.talking = false;
    this.volume = 1;
    this.mic = null;
    this.peers = new Map(); // peerId -> { on, talking, linked, audio }
  }

  #peer(id) {
    if (!this.peers.has(id)) this.peers.set(id, { on: false, talking: false, linked: false, audio: null });
    return this.peers.get(id);
  }

  /** Must run from a click. Returns null when it worked, or a message saying what to do. */
  async join(net) {
    if (this.on || this.busy) return null;
    const ctx = this.getContext();
    if (!ctx || !net) return "Voice isn't available in this browser.";
    this.busy = true;
    this.onChange();
    try {
      const mic = await this.getMicrophone();
      if (!this.busy) {
        // Left town while the permission prompt was open.
        mic.getTracks().forEach((t) => t.stop());
        return null;
      }
      this.mic = mic;
      this.net = net;
      for (const track of mic.getAudioTracks()) {
        track.enabled = false;
        track.addEventListener?.("ended", () => this.on && this.leave());
      }
      this.on = true;
      this.#announce();
      for (const id of this.peers.keys()) this.#link(id);
      return null;
    } catch (error) {
      return error?.name === "NotAllowedError"
        ? "Your browser blocked the microphone. Allow it for this site, then try again."
        : error?.name === "NotFoundError"
          ? "No microphone was found. Plug one in, then try again."
          : "Your microphone couldn't be opened. Another app may be using it.";
    } finally {
      this.busy = false;
      this.onChange();
    }
  }

  leave() {
    this.busy = false;
    if (!this.on) return;
    this.on = false;
    this.talking = false;
    this.#announce();
    const net = this.net;
    if (this.mic) {
      net?.removeStream(this.mic);
      this.mic.getTracks().forEach((t) => t.stop());
      this.mic = null;
    }
    for (const p of this.peers.values()) {
      p.linked = false;
      p.stream = null;
      this.#silence(p);
    }
    this.net = null;
    this.onChange();
  }

  #announce() {
    this.net?.broadcast(this.net.voice, { on: this.on, talking: this.talking });
  }

  /** Someone arrived in town: tell them where we stand. */
  greet(id, net) {
    this.#peer(id);
    if (this.on) net.send(net.voice, { on: true, talking: this.talking }, id);
  }

  receive(id, d) {
    if (!d || typeof d !== "object") return;
    const p = this.#peer(id);
    const on = d.on === true;
    const talking = on && d.talking === true;
    if (on === p.on && talking === p.talking) return; // nothing new: don't redraw for it
    p.on = on;
    p.talking = talking;
    if (on) this.#link(id);
    else {
      this.#unlink(id, p);
      this.#silence(p);
    }
    this.onChange();
  }

  #link(id) {
    const p = this.peers.get(id);
    if (!this.on || !p?.on || p.linked) return;
    if (this.now() - (p.linkedAt ?? -Infinity) < RELINK_MS) return; // update() tries again
    p.linked = true;
    p.linkedAt = this.now();
    Promise.resolve(this.net.addStream(this.mic, [id])).then(() => this.#gate());
  }

  #unlink(id, p) {
    if (p.linked && this.mic) this.net?.removeStream(this.mic, [id]);
    p.linked = false;
  }

  /**
   * Switching the track off already sends silence. This also stops the audio
   * packets themselves, so nothing at all leaves while you aren't talking.
   */
  #gate() {
    for (const track of this.mic?.getAudioTracks() ?? []) this.net?.setSending?.(track, this.talking);
  }

  receiveStream(id, stream) {
    if (!this.on || !stream) return;
    const p = this.#peer(id);
    this.#silence(p);
    p.stream = stream;
    this.#play(p);
  }

  #play(p) {
    const ctx = this.getContext();
    const out = ctx && this.getDestination(ctx);
    if (!out || !p.stream || p.audio) return;
    // Chrome only runs a remote stream through WebAudio if an element plays it too.
    const pump = new Audio();
    pump.muted = true;
    pump.srcObject = p.stream;
    pump.play?.().catch(() => {});
    const source = ctx.createMediaStreamSource(p.stream);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const pan = ctx.createStereoPanner?.() ?? null;
    source.connect(gain);
    if (pan) gain.connect(pan).connect(out);
    else gain.connect(out);
    p.audio = { pump, source, gain, pan };
  }

  #silence(p) {
    if (!p.audio) return;
    const { pump, source, gain, pan } = p.audio;
    p.audio = null;
    source.disconnect();
    gain.disconnect();
    pan?.disconnect();
    pump.srcObject = null;
  }

  forget(id) {
    const p = this.peers.get(id);
    if (!p) return;
    // They may have been put out (expired, revoked, refused) with the connection
    // still up, so take our microphone away from them explicitly.
    this.#unlink(id, p);
    this.#silence(p);
    p.stream = null;
    this.peers.delete(id);
    this.onChange();
  }

  setTalking(talking) {
    talking = talking === true && this.on;
    if (talking === this.talking) return;
    this.talking = talking;
    this.talkingSince = this.now();
    for (const track of this.mic?.getAudioTracks() ?? []) track.enabled = talking;
    this.#gate();
    this.#announce();
    this.onChange();
  }

  setVolume(v) {
    this.volume = Math.min(1, Math.max(0, Number(v) || 0));
  }

  isTalking(id) {
    const p = this.peers.get(id);
    return Boolean(this.on && p?.talking);
  }

  /** Every frame. `where(id)` gives { pos, muted } or null. */
  update(ear, yaw, where) {
    if (!this.on) return;
    if (this.talking && this.now() - this.talkingSince > MAX_TALK_MS) this.setTalking(false);
    const ctx = this.getContext();
    for (const [id, p] of this.peers) {
      if (p.on && !p.linked) this.#link(id);
      if (p.stream && !p.audio && p.on) this.#play(p);
      if (!p.audio) continue;
      const w = where(id);
      const d = w?.pos ? Math.hypot(w.pos.x - ear.x, w.pos.y - ear.y, w.pos.z - ear.z) : Infinity;
      p.audio.gain.gain.setTargetAtTime(w && !w.muted ? voiceGain(d) * this.volume : 0, ctx.currentTime, 0.06);
      if (w?.pos) p.audio.pan?.pan.setTargetAtTime(voicePan(ear, w.pos, yaw), ctx.currentTime, 0.06);
    }
  }

  dispose() {
    this.leave();
    for (const id of [...this.peers.keys()]) this.forget(id);
    this.net = null;
  }
}
