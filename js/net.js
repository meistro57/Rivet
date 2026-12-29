// filename: js/net.js
// Browser-to-browser multiplayer. Public relays only introduce players to each
// other; after that, everything travels directly between their browsers.
//
// Nobody is let in on trust. Legacy towns check a signed pass; Discord towns
// verify a short-lived issuer-signed credential plus a fresh proof of
// possession of the bound player key before exchanging any town data.

import { joinRoom } from "../vendor/trystero.js";
import config from "../config.js";
import { checkPass, signHello, checkHello } from "./invite.js";
import {
  peerPopMessage,
  randomNonce,
  signPeerPop,
  verifyCredential,
  verifyPlayerProof,
} from "./discord-auth.js";

const RETRY_REFUSED_MS = 8_000; // timeouts and other people's refusals
const RETRY_INVALID_MS = 60_000; // a credential or proof that failed our own check
const RESTART_AFTER_MS = 5_000;

export class Net {
  constructor(me, myPass, ledger, handlers, options = {}) {
    this.me = me;
    this.myPass = myPass;
    this.ledger = ledger;
    this.on = handlers;
    this.mode = options.mode ?? "invite";
    this.discord = options.discord ?? null;
    this.roomFactory = options.roomFactory ?? joinRoom;
    this.clock = options.clock ?? Date.now;
    this.players = new Map(); // peerId -> { pass, look, rivets } or Discord resident record
    this.waiting = new Set(); // peers whose greeting is being checked
    this.pending = new Map(); // Discord initial handshake state
    this.earlyChallenges = new Map(); // Discord challenges that arrived before hello
    this.renewals = new Map(); // Discord credential renewal challenges
    this.earlyGated = new Map(); // gated messages buffered while a Discord peer finishes auth
    this.refusedBy = new Map(); // peerId -> when we may try them again
    this.helloSent = new Map(); // peerId -> { at, tries }
    this.refusalNotices = new Map(); // Discord peerId -> last refusal notice time
    this.early = new Map(); // ledgers that arrived before their sender was let in
    this.profile = {};
    this.actionNames = new Map();
    this.revalTimer = null;
    this.expiryNotified = false;
  }

  async start(profile) {
    this.profile = profile;
    let room;
    if (this.mode === "discord") {
      const d = this.discord;
      if (!d?.credential || !d?.secret || !d?.auth) {
        throw new Error("Discord credentials are not ready");
      }
      const mm = d.matchmaking;
      if (!mm?.appId || !mm?.roomId || !mm?.password) {
        throw new Error("Discord matchmaking material is missing");
      }
      const payload = await this.verifyPinnedCredential(d.credential, d.publicKey);
      d.payload = payload;
      this.expiryNotified = false;
      room = this.roomFactory(
        {
          appId: mm.appId,
          password: mm.password,
          maxUsers: config.MAX_PLAYERS,
          maxReceiveBytes: 512 * 1024,
          ...(config.TURN_SERVERS.length && { turnConfig: config.TURN_SERVERS }),
          relayConfig: config.RELAYS.length ? { urls: config.RELAYS } : { redundancy: 7 },
        },
        mm.roomId,
      );
    } else {
      room = this.roomFactory(
        {
          appId: config.APP_ID,
          password: this.me.room,
          maxUsers: config.MAX_PLAYERS,
          maxReceiveBytes: 512 * 1024,
          ...(config.TURN_SERVERS.length && { turnConfig: config.TURN_SERVERS }),
          relayConfig: config.RELAYS.length ? { urls: config.RELAYS } : { redundancy: 7 },
        },
        "town-" + this.myPass.founder.slice(0, 20),
      );
    }
    this.room = room;

    this.selfReady = room.getSelf().then((s) => (this.self = s.peerId));
    const named = (name, action) => {
      this.actionNames.set(action, name);
      return action;
    };
    this.hello = named("hello", room.makeAction("hello"));
    this.refuse = named("refuse", room.makeAction("refuse"));
    if (this.mode === "discord") {
      this.challenge = named("challenge", room.makeAction("challenge"));
      this.proof = named("proof", room.makeAction("proof"));
      this.ready = named("ready", room.makeAction("ready"));
      this.renew = named("renew", room.makeAction("renew"));
    } else {
      this.ledgerMsg = named("ledger", room.makeAction("ledger"));
    }
    const gated = (name, fn) => {
      const action = named(name, room.makeAction(name));
      action.onMessage((data, { peerId }) => {
        const deliver = (player) => {
          if (!this.allowedIncoming(name, player)) return;
          fn(peerId, data, player);
        };
        const p = this.players.get(peerId);
        if (p) {
          deliver(p);
          return;
        }
        if (this.mode === "discord" && this.pending.has(peerId)) {
          const queue = this.earlyGated.get(peerId) ?? [];
          if (queue.length < 32) {
            queue.push(deliver);
            this.earlyGated.set(peerId, queue);
          }
        }
      });
      return action;
    };
    this.state = gated("state", (id, d) => this.on.state(id, d));
    this.say = gated("say", (id, d, p) => {
      // One message per half second for people; signed AI residents get 2 s.
      const now = performance.now();
      const minInterval = p.kind === "agent" ? 2000 : 500;
      if (typeof d !== "string" || now - (p.lastSay ?? -1e9) < minInterval) return;
      p.lastSay = now;
      this.on.say(id, d.replace(/\p{C}/gu, " ").slice(0, 200));
    });
    this.ball = gated("ball", (id, d) => this.on.ball(id, d));
    this.look = gated("look", (id, d, p) => {
      this.setProfile(p, d);
      this.on.look(id, p);
    });
    this.shop = gated("shop", (id, d) => {
      this.on.shop?.(id, d);
    });
    this.score = gated("score", (id, d) => {
      this.on.score?.(id, d);
    });
    this.cave = gated("cave", (id, d) => {
      this.on.cave?.(id, d);
    });
    this.race = gated("race", (id, d) => {
      this.on.race?.(id, d);
    });
    this.lab = gated("lab", (id, d) => {
      this.on.lab?.(id, d);
    });
    this.pit = gated("pit", (id, d) => {
      this.on.pit?.(id, d);
    });
    this.works = gated("works", (id, d) => {
      this.on.works?.(id, d);
    });
    this.voice = gated("voice", (id, d) => {
      this.on.voice?.(id, d);
    });
    // Audio is only ever taken from an allowed human peer already let in.
    room.onPeerStream?.((stream, { peerId }) => {
      if (this.ownKind() === "agent") return;
      const player = this.players.get(peerId);
      if (player && this.allowedIncoming("voice", player)) this.on.stream?.(peerId, stream);
    });

    this.hello.onMessage((d, { peerId }) => {
      if (this.mode === "discord") this.receiveDiscordHello(peerId, d);
      else this.receiveHello(peerId, d);
    });
    this.refuse.onMessage((d, { peerId }) => {
      // They won't talk to us, so don't list them either.
      const reason =
        d === "void"
          ? "void"
          : d === "used"
            ? "used"
            : this.mode === "discord" && typeof d === "string"
              ? d
              : "invalid";
      this.block(peerId, RETRY_REFUSED_MS);
      this.drop(peerId, null);
      if (this.mode === "discord") {
        // A remote refusal only ends this connection, never our own residence.
        this.notifyPeerRefusal(peerId, reason);
        return;
      }
      this.on.refused(reason);
    });
    if (this.mode === "discord") {
      this.challenge.onMessage((d, { peerId }) => this.receiveChallenge(peerId, d));
      this.proof.onMessage((d, { peerId }) => this.receiveProof(peerId, d));
      this.ready.onMessage((d, { peerId }) => this.receiveReady(peerId, d));
      this.renew.onMessage((d, { peerId }) => this.receiveRenew(peerId, d));
    } else {
      this.ledgerMsg.onMessage(async (d, { peerId }) => {
        if (!this.players.has(peerId)) this.early.set(peerId, d);
        else if (await this.ledger.merge(d)) this.recheck();
      });
    }

    await this.selfReady;
    room.onPeerJoin(async ({ peerId }) => {
      if (this.mode === "discord") {
        this.greet(peerId);
      } else {
        const sig = await signHello(this.me, this.self, peerId);
        this.send(this.hello, { pass: this.me.pass, sig, ...this.profile }, peerId);
      }
    });
    room.onPeerLeave(({ peerId }) => {
      this.helloSent.delete(peerId);
      this.refusedBy.delete(peerId);
      this.drop(peerId);
    });
    room.onError((e) => this.on.error(e));
    if (this.mode === "discord") {
      this.revalTimer = setInterval(() => this.revalidatePeers(), 1000);
      this.revalTimer?.unref?.();
    }
  }

  async verifyPinnedCredential(credential, expectedPlayerPublicKey) {
    const auth = this.discord.auth;
    return verifyCredential(credential, {
      issuer: auth.ISSUER,
      audience: auth.AUDIENCE,
      keyId: auth.ISSUER_KEY_ID,
      publicKey: auth.ISSUER_PUBLIC_KEY,
      expectedPlayerPublicKey,
      now: this.clock(),
    });
  }

  // ---------- Second chances ----------
  // A refusal used to last until somebody reloaded the page, so one stalled
  // connection left two honest players invisible to each other. Now it only
  // means "not yet": each side waits, then greets again with backoff.

  block(id, ms) {
    this.refusedBy.set(id, this.clock() + ms);
  }
  blocked(id) {
    const until = this.refusedBy.get(id);
    return until !== undefined && this.clock() < until;
  }

  greet(id) {
    const tries = (this.helloSent.get(id)?.tries ?? 0) + 1;
    this.helloSent.set(id, { at: this.clock(), tries });
    this.send(this.hello, { credential: this.discord.credential }, id);
  }

  /** Greets anyone we're connected to but haven't let in, 10 s apart and slowing to 60 s. */
  greetStragglers(now = this.clock()) {
    if (!this.room?.getPeers || now >= this.discord.payload.exp * 1000) return;
    for (const id of Object.keys(this.room.getPeers())) {
      if (this.players.has(id) || this.pending.has(id) || this.waiting.has(id) || this.blocked(id)) continue;
      const last = this.helloSent.get(id);
      if (last && now - last.at < Math.min(60_000, 10_000 * last.tries)) continue;
      this.greet(id);
    }
  }

  addStream(stream, ids) {
    if (this.ownKind() === "agent") return;
    if (ids.length) return this.room?.addStream?.(stream, { target: ids })?.catch?.(() => {});
  }
  /** Turns the outgoing packets for one track on or off, on every connection. */
  setSending(track, on) {
    if (this.ownKind() === "agent") return;
    for (const { connection } of Object.values(this.room?.getPeers?.() ?? {}))
      for (const sender of connection?.getSenders?.() ?? []) {
        if (sender.track !== track) continue;
        const params = sender.getParameters();
        if (!params.encodings?.length || params.encodings[0].active === on) continue;
        params.encodings[0].active = on;
        // A quick press and release can overlap; settle on the latest state.
        sender.setParameters(params).then(
          () => sender.track === track && track.enabled !== on && this.setSending(track, track.enabled),
          () => {},
        );
      }
  }
  removeStream(stream, ids) {
    try {
      this.room?.removeStream?.(stream, ids ? { target: ids } : {});
    } catch {
      /* the connection is already gone */
    }
  }

  notifyPeerRefusal(peerId, reason) {
    const now = this.clock();
    const last = this.refusalNotices.get(peerId);
    if (last !== undefined && now - last < 5000) return;
    this.refusalNotices.set(peerId, now);
    this.on.refused?.(reason, peerId);
  }

  setProfile(p, d) {
    p.look = d?.look;
    p.rivets = Math.min(99, Math.max(0, Number(d?.rivets) | 0));
  }

  ownPayload() {
    return this.mode === "discord" ? this.discord?.payload ?? null : null;
  }

  ownKind() {
    return this.ownPayload()?.kind === "agent" ? "agent" : "human";
  }

  ownCapabilities() {
    const caps = this.ownPayload()?.capabilities;
    return Array.isArray(caps) ? caps : [];
  }

  allowedOutgoing(action) {
    if (this.ownKind() !== "agent") return true;
    const name = this.actionNames.get(action);
    if (name === undefined) return false;
    if (["hello", "refuse", "challenge", "proof", "ready", "renew"].includes(name)) return true;
    if (name === "state") return true;
    if (name === "say") return this.ownCapabilities().includes("say");
    return false;
  }

  allowedIncoming(name, player) {
    if (!player || player.kind !== "agent") return true;
    if (name === "state") return true;
    if (name === "say") {
      return Array.isArray(player.capabilities) && player.capabilities.includes("say");
    }
    return false;
  }

  // ---------- Legacy invite-mode handshake ----------

  async receiveHello(id, d) {
    if (this.players.has(id) || this.waiting.has(id) || this.blocked(id)) return;
    this.waiting.add(id);
    try {
      await this.selfReady;
      let reason = "invalid";
      let pass = null;
      try {
        pass = await checkPass(d?.pass, this.myPass.founder);
        reason = (await checkHello(pass, d.sig, id, this.self)) ? this.ledger.judge(pass) : "invalid";
      } catch {
        /* reason stays "invalid" */
      }
      if (reason) {
        this.send(this.refuse, reason, id);
        return;
      }
      if ((this.room.getPeers && !this.room.getPeers()[id]) || this.blocked(id)) return; // gone while checking
      const p = { pass };
      this.setProfile(p, d);
      this.players.set(id, p);
      this.send(this.ledgerMsg, this.ledger.toJSON(), id);
      this.on.join(id, p);
      const early = this.early.get(id);
      this.early.delete(id);
      if (early && (await this.ledger.merge(early))) this.recheck();
    } finally {
      this.waiting.delete(id);
    }
  }

  /** After the ledger changes, put out anyone whose pass no longer holds. */
  recheck() {
    if (this.mode !== "invite") return;
    const mine = this.ledger.judge(this.myPass);
    if (mine) return this.on.refused(mine);
    for (const [id, p] of this.players) {
      const reason = this.ledger.judge(p.pass);
      if (reason) {
        this.send(this.refuse, reason, id);
        this.drop(id, true);
      }
    }
  }

  async void(target) {
    if (this.mode !== "invite") return;
    await this.ledger.addVoid(this.me, target);
    this.broadcast(this.ledgerMsg, this.ledger.toJSON());
    this.recheck();
  }

  // ---------- Discord-mode handshake and renewal ----------

  async receiveDiscordHello(id, d) {
    if (this.pending.has(id) || this.waiting.has(id) || this.blocked(id)) return;
    const existing = this.players.has(id);
    // They have lost track of us (their side timed out or slept). Only believe
    // it well after our last greeting, then start over from scratch.
    if (existing && this.clock() - (this.helloSent.get(id)?.at ?? 0) < RESTART_AFTER_MS) return;
    if (!d || typeof d.credential !== "string") {
      this.block(id, RETRY_INVALID_MS);
      this.send(this.refuse, "invalid", id);
      return;
    }
    this.waiting.add(id);
    try {
      const payload = await this.verifyPinnedCredential(d.credential);
      if (this.room.getPeers && !this.room.getPeers()[id]) return;
      if (this.pending.has(id) || this.blocked(id)) return;
      if (this.players.has(id)) {
        // Keep the existing verified session if a restart greeting is invalid or stale.
        if (this.clock() - (this.helloSent.get(id)?.at ?? 0) < RESTART_AFTER_MS) return;
        this.drop(id, null);
      }
      const challengeNonce = randomNonce(24);
      this.pending.set(id, {
        credential: d.credential,
        payload,
        challengeNonce,
        proofSentNonce: null,
        proofVerified: false,
        readySent: false,
        readyReceived: false,
        profile: null,
        createdAt: this.clock(),
      });
      // Both sides need the other's credential, so a fresh greeting gets one back.
      if (this.clock() - (this.helloSent.get(id)?.at ?? -Infinity) > RESTART_AFTER_MS) this.greet(id);
      this.send(this.challenge, { nonce: challengeNonce }, id);
      const early = this.earlyChallenges.get(id);
      if (early) {
        this.earlyChallenges.delete(id);
        await this.sendInitialProof(id, early.nonce);
      }
    } catch (error) {
      const reason =
        error?.code === "credential_expired"
          ? "expired"
          : ["wrong_audience", "wrong_issuer"].includes(error?.code)
            ? "wrong-town"
            : "invalid";
      this.block(id, reason === "expired" ? RETRY_REFUSED_MS : RETRY_INVALID_MS);
      this.send(this.refuse, reason, id);
    } finally {
      this.waiting.delete(id);
    }
  }

  async sendInitialProof(id, nonce) {
    const pending = this.pending.get(id);
    if (!pending || typeof nonce !== "string" || nonce.length < 16 || nonce.length > 256) return;
    if (pending.proofSentNonce === nonce) return;
    pending.proofSentNonce = nonce;
    try {
      const signature = await signPeerPop(
        this.discord.secret,
        this.discord.auth.AUDIENCE,
        this.discord.payload.jti,
        id,
        this.self,
        nonce,
      );
      if (!this.pending.has(id)) return;
      this.send(this.proof, { signature }, id);
    } catch {
      this.failPending(id, "invalid");
    }
  }

  async receiveChallenge(id, d) {
    if (!d || typeof d.nonce !== "string" || d.nonce.length < 16 || d.nonce.length > 256) return;
    if (d.kind === "renew") {
      if (!this.players.has(id)) return;
      try {
        const signature = await signPeerPop(
          this.discord.secret,
          this.discord.auth.AUDIENCE,
          this.discord.payload.jti,
          id,
          this.self,
          d.nonce,
        );
        this.send(this.proof, { signature, kind: "renew" }, id);
      } catch {
        this.failPending(id, "invalid");
      }
      return;
    }
    if (!this.pending.has(id)) {
      if (!this.blocked(id)) {
        this.earlyChallenges.set(id, { nonce: d.nonce, at: this.clock() });
      }
      return;
    }
    await this.sendInitialProof(id, d.nonce);
  }

  async receiveProof(id, d) {
    if (!d || typeof d.signature !== "string") return;
    if (d.kind === "renew") {
      const renewal = this.renewals.get(id);
      if (!renewal) return;
      if (this.clock() >= renewal.expiresAt || this.clock() >= renewal.payload.exp * 1000) {
        this.renewals.delete(id);
        this.send(this.refuse, "expired", id);
        this.drop(id, true, "expired");
        return;
      }
      const message = peerPopMessage(
        this.discord.auth.AUDIENCE,
        renewal.payload.jti,
        this.self,
        id,
        renewal.nonce,
      );
      if (!(await verifyPlayerProof(renewal.payload.pub, message, d.signature))) {
        this.renewals.delete(id);
        this.send(this.refuse, "invalid", id);
        this.drop(id, true, "invalid");
        return;
      }
      const player = this.players.get(id);
      this.renewals.delete(id);
      if (!player) return;
      player.credential = renewal.credential;
      player.credentialPayload = renewal.payload;
      player.expiresAt = renewal.payload.exp * 1000;
      player.kind = renewal.payload.kind === "agent" ? "agent" : "human";
      player.agentId = renewal.payload.agentId ?? null;
      player.capabilities = Array.isArray(renewal.payload.capabilities)
        ? [...renewal.payload.capabilities]
        : [];
      player.pass.name = renewal.payload.name;
      player.name = renewal.payload.name;
      return;
    }

    const pending = this.pending.get(id);
    if (!pending || pending.proofVerified) return;
    if (this.clock() >= pending.payload.exp * 1000) {
      this.failPending(id, "expired");
      return;
    }
    const message = peerPopMessage(
      this.discord.auth.AUDIENCE,
      pending.payload.jti,
      this.self,
      id,
      pending.challengeNonce,
    );
    if (!(await verifyPlayerProof(pending.payload.pub, message, d.signature))) {
      this.failPending(id, "invalid");
      return;
    }
    if (!this.pending.has(id) || this.players.has(id)) return;
    pending.proofVerified = true;
    if (!pending.readySent) {
      pending.readySent = true;
      this.send(this.ready, { profile: this.profile }, id);
    }
    this.maybeActivate(id);
  }

  receiveReady(id, d) {
    const pending = this.pending.get(id);
    if (!pending) return;
    pending.profile = d?.profile;
    pending.readyReceived = true;
    this.maybeActivate(id);
  }

  maybeActivate(id) {
    const pending = this.pending.get(id);
    if (!pending || !pending.proofVerified || !pending.readyReceived || this.players.has(id)) return;
    if (this.clock() >= pending.payload.exp * 1000) {
      this.failPending(id, "expired");
      return;
    }
    this.pending.delete(id);
    this.earlyChallenges.delete(id);
    this.refusedBy.delete(id);
    this.helloSent.set(id, { at: this.clock(), tries: 0 });
    const queued = this.earlyGated.get(id) ?? [];
    this.earlyGated.delete(id);
    const player = {
      mode: "discord",
      credential: pending.credential,
      credentialPayload: pending.payload,
      expiresAt: pending.payload.exp * 1000,
      name: pending.payload.name,
      kind: pending.payload.kind === "agent" ? "agent" : "human",
      agentId: pending.payload.agentId ?? null,
      capabilities: Array.isArray(pending.payload.capabilities)
        ? [...pending.payload.capabilities]
        : [],
      residentId: pending.payload.sub,
      pass: {
        name: pending.payload.name,
        player: pending.payload.sub,
        founder: this.discord.auth.AUDIENCE,
        generation: config.MAX_GENERATIONS,
        invitedBy: null,
        hops: [],
      },
    };
    this.setProfile(player, pending.profile);
    if (player.kind === "agent" && player.agentId) {
      for (const [otherId, other] of [...this.players]) {
        if (otherId !== id && other.kind === "agent" && other.agentId === player.agentId) {
          this.drop(otherId, true, "replaced");
        }
      }
    }
    this.players.set(id, player);
    this.on.join(id, player);
    for (const apply of queued) apply(player);
  }

  failPending(id, reason, wait = RETRY_INVALID_MS) {
    this.pending.delete(id);
    this.earlyChallenges.delete(id);
    this.earlyGated.delete(id);
    this.block(id, wait);
    this.send(this.refuse, reason, id);
  }

  async receiveRenew(id, d) {
    const player = this.players.get(id);
    if (!player || !d || typeof d.credential !== "string") return;
    let payload;
    try {
      payload = await this.verifyPinnedCredential(d.credential, player.credentialPayload.pub);
    } catch {
      this.send(this.refuse, "invalid", id);
      this.drop(id, true, "invalid");
      return;
    }
    if (
      payload.sub !== player.credentialPayload.sub ||
      payload.pub !== player.credentialPayload.pub ||
      (payload.kind === "agent") !== (player.credentialPayload.kind === "agent") ||
      (payload.agentId ?? null) !== (player.credentialPayload.agentId ?? null) ||
      !this.players.has(id)
    ) {
      this.send(this.refuse, "invalid", id);
      this.drop(id, true, "invalid");
      return;
    }
    const nonce = randomNonce(24);
    this.renewals.set(id, {
      credential: d.credential,
      payload,
      nonce,
      expiresAt: this.clock() + 10_000,
    });
    this.send(this.challenge, { nonce, kind: "renew" }, id);
  }

  /** Called by the browser after it renews its own credential. */
  async updateCredential(credential) {
    if (this.mode !== "discord") return;
    const payload = await this.verifyPinnedCredential(credential, this.discord.publicKey);
    if (
      payload.sub !== this.discord.payload.sub ||
      payload.pub !== this.discord.payload.pub ||
      (payload.kind === "agent") !== (this.discord.payload.kind === "agent") ||
      (payload.agentId ?? null) !== (this.discord.payload.agentId ?? null)
    ) {
      throw new Error("Credential identity changed");
    }
    this.discord.credential = credential;
    this.discord.payload = payload;
    this.expiryNotified = false;
    if (this.players.size) this.broadcast(this.renew, { credential });
  }

  /** Drop peers whose credential expired and clean stale handshake state. */
  revalidatePeers(now = this.clock()) {
    if (this.mode !== "discord") return;
    for (const [id, p] of [...this.players]) {
      if (now >= p.credentialPayload.exp * 1000) {
        this.send(this.refuse, "expired", id);
        this.drop(id, true, "expired");
      }
    }
    for (const [id, pending] of [...this.pending]) {
      if (now - pending.createdAt > 15_000) this.failPending(id, "invalid", RETRY_REFUSED_MS);
    }
    for (const [id, early] of [...this.earlyChallenges]) {
      if (now - early.at > 15_000) this.earlyChallenges.delete(id);
    }
    for (const [id, renewal] of [...this.renewals]) {
      if (now >= renewal.expiresAt) this.renewals.delete(id);
    }
    this.greetStragglers(now);
    if (
      this.discord?.payload &&
      now >= this.discord.payload.exp * 1000 &&
      !this.expiryNotified
    ) {
      this.expiryNotified = true;
      this.on.expired?.();
    }
  }

  updateProfile(profile) {
    this.profile = profile;
    this.broadcast(this.look, profile);
  }

  /** `removed`: false if they left, true if their pass/access ended, null to say nothing. */
  drop(id, removed = false, reason = null) {
    this.early.delete(id);
    this.pending.delete(id);
    this.renewals.delete(id);
    this.earlyChallenges.delete(id);
    this.earlyGated.delete(id);
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    this.on.leave(id, p, removed, reason);
  }

  send(action, data, target) {
    if (!this.allowedOutgoing(action)) return;
    action.send(data, { target }).catch(() => {});
  }
  broadcast(action, data) {
    if (this.players.size) this.send(action, data, [...this.players.keys()]);
  }
  leave() {
    if (this.revalTimer) clearInterval(this.revalTimer);
    this.revalTimer = null;
    this.room?.leave().catch(() => {});
  }
}
