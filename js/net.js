// filename: js/net.js
// Browser-to-browser multiplayer. Public relays only introduce players to each
// other; after that, everything travels directly between their browsers.
//
// Nobody is let in on trust. A new peer has to show a valid pass first, and
// until it does we ignore what it sends and send it nothing about the town.

import { joinRoom } from "../vendor/trystero.js";
import config from "../config.js";
import { checkPass, signHello, checkHello } from "./invite.js";

export class Net {
  constructor(me, myPass, ledger, handlers) {
    this.me = me;
    this.myPass = myPass;
    this.ledger = ledger;
    this.on = handlers;
    this.players = new Map(); // peerId -> { pass, look, rivets }
    this.waiting = new Set(); // peers whose greeting is being checked
    this.refusedBy = new Set();
    this.early = new Map(); // ledgers that arrived before their sender was let in
    this.profile = {};
  }

  async start(profile) {
    this.profile = profile;
    const room = (this.room = joinRoom(
      {
        appId: config.APP_ID,
        password: this.me.room,
        maxUsers: config.MAX_PLAYERS,
        maxReceiveBytes: 512 * 1024,
        ...(config.TURN_SERVERS.length && { turnConfig: config.TURN_SERVERS }),
        relayConfig: config.RELAYS.length ? { urls: config.RELAYS } : { redundancy: 7 },
      },
      "town-" + this.myPass.founder.slice(0, 20),
    ));

    this.selfReady = room.getSelf().then((s) => (this.self = s.peerId));
    this.hello = room.makeAction("hello");
    this.refuse = room.makeAction("refuse");
    this.ledgerMsg = room.makeAction("ledger");
    const gated = (name, fn) => {
      const action = room.makeAction(name);
      action.onMessage((data, { peerId }) => {
        const p = this.players.get(peerId);
        if (p) fn(peerId, data, p);
      });
      return action;
    };
    this.state = gated("state", (id, d) => this.on.state(id, d));
    this.say = gated("say", (id, d, p) => {
      // One message per half second per player is plenty for people.
      const now = performance.now();
      if (typeof d !== "string" || now - (p.lastSay ?? -1e9) < 500) return;
      p.lastSay = now;
      this.on.say(id, d.replace(/\p{C}/gu, " ").slice(0, 200));
    });
    this.ball = gated("ball", (id, d) => this.on.ball(id, d));
    this.look = gated("look", (id, d, p) => {
      this.setProfile(p, d);
      this.on.look(id, p);
    });

    this.hello.onMessage((d, { peerId }) => this.receiveHello(peerId, d));
    this.refuse.onMessage((d, { peerId }) => {
      // They won't talk to us, so don't list them either.
      this.refusedBy.add(peerId);
      this.drop(peerId, null);
      this.on.refused(d === "void" ? "void" : d === "used" ? "used" : "invalid");
    });
    this.ledgerMsg.onMessage(async (d, { peerId }) => {
      if (!this.players.has(peerId)) this.early.set(peerId, d);
      else if (await this.ledger.merge(d)) this.recheck();
    });

    await this.selfReady;
    room.onPeerJoin(async ({ peerId }) => {
      const sig = await signHello(this.me, this.self, peerId);
      this.send(this.hello, { pass: this.me.pass, sig, ...this.profile }, peerId);
    });
    room.onPeerLeave(({ peerId }) => this.drop(peerId));
    room.onError((e) => this.on.error(e));
  }

  setProfile(p, d) {
    p.look = d?.look;
    p.rivets = Math.min(99, Math.max(0, Number(d?.rivets) | 0));
  }

  async receiveHello(id, d) {
    if (this.players.has(id) || this.waiting.has(id) || this.refusedBy.has(id)) return;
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
      if (!this.room.getPeers()[id] || this.refusedBy.has(id)) return; // gone while we were checking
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
    await this.ledger.addVoid(this.me, target);
    this.broadcast(this.ledgerMsg, this.ledger.toJSON());
    this.recheck();
  }

  updateProfile(profile) {
    this.profile = profile;
    this.broadcast(this.look, profile);
  }

  /** `removed`: false if they left, true if their pass was cancelled, null to say nothing. */
  drop(id, removed = false) {
    this.early.delete(id);
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    this.on.leave(id, p, removed);
  }

  send(action, data, target) {
    action.send(data, { target }).catch(() => {});
  }
  broadcast(action, data) {
    if (this.players.size) this.send(action, data, [...this.players.keys()]);
  }
  leave() {
    this.room?.leave().catch(() => {});
  }
}
