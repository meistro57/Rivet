// filename: js/invite.js
// Invites without a server.
//
// Think of it as a chain of custody. The founder has a key. Every invite is
// signed by the person who made it, and carries a throwaway key of its own.
// Whoever opens the link uses that throwaway key to sign their own new key.
// So each player holds a pass that traces, signature by signature, back to the
// founder, and any other player's browser can check it on its own.
//
//   founder --signs--> invite --signs--> player --signs--> invite --> ...
//
// Cancelling works the same way: anyone above you in the chain can sign a
// "void" for your key or for the invite you used, and it takes out everyone
// further down that branch too.

import { getPublicKeyAsync, signAsync, verifyAsync } from "../vendor/ed25519.js";
import config from "../config.js";

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });

export const b64 = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64 = (s) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

const random = (n) => crypto.getRandomValues(new Uint8Array(n));
const sign = async (secret, parts) => b64(await signAsync(enc.encode(parts.join("|")), unb64(secret)));
const verify = async (pub, sig, parts) => {
  try {
    return await verifyAsync(unb64(sig), enc.encode(parts.join("|")), unb64(pub));
  } catch {
    return false;
  }
};
const newKey = async () => {
  const secret = random(32);
  return { secret: b64(secret), pub: b64(await getPublicKeyAsync(secret)) };
};

export const cleanName = (s) =>
  String(s ?? "").replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "").replace(/\s+/g, " ").trim().slice(0, 16);

const packName = (s) => b64(enc.encode(s));
const readName = (s) => {
  const raw = dec.decode(unb64(s));
  if (!raw || cleanName(raw) !== raw) throw new Error("bad name");
  return raw;
};

const HEAD = 3; // founder key, founder name, signature
const HOP = 7; // invite key, expiry, signature, player key, claimed at, name, signature

// ---------- Reading and checking passes ----------

/** Turns a pass string into an object. Throws if it is malformed. */
export function parsePass(text) {
  if (typeof text !== "string" || text.length > 6000) throw new Error("bad pass");
  const f = text.split(".");
  if (f.length < HEAD || (f.length - HEAD) % HOP) throw new Error("bad pass");
  const pass = { founder: f[0], founderName: readName(f[1]), founderSig: f[2], hops: [] };
  for (let i = HEAD; i < f.length; i += HOP) {
    pass.hops.push({
      invite: f[i],
      expires: parseInt(f[i + 1], 36),
      inviteSig: f[i + 2],
      player: f[i + 3],
      claimedAt: parseInt(f[i + 4], 36),
      name: readName(f[i + 5]),
      claimSig: f[i + 6],
    });
  }
  const last = pass.hops.at(-1);
  pass.player = last ? last.player : pass.founder;
  pass.name = last ? last.name : pass.founderName;
  pass.invitedBy = pass.hops.length > 1 ? pass.hops.at(-2).name : last ? pass.founderName : null;
  pass.generation = pass.hops.length;
  return pass;
}

/** Checks every signature in a pass. Returns the parsed pass or throws. */
export async function checkPass(text, founder) {
  const pass = parsePass(text);
  if (founder && pass.founder !== founder) throw new Error("This pass is for a different town.");
  if (pass.generation > config.MAX_GENERATIONS) throw new Error("This invite chain is too long.");
  const town = pass.founder;
  const bad = () => new Error("This invite has been altered or cut short.");
  if (!(await verify(town, pass.founderSig, ["founder", town, pass.founderName]))) throw bad();
  let holder = town;
  for (const h of pass.hops) {
    if (!(h.claimedAt <= h.expires)) throw new Error("This invite has expired.");
    if (!(await verify(holder, h.inviteSig, ["invite", town, h.invite, h.expires]))) throw bad();
    if (!(await verify(h.invite, h.claimSig, ["claim", town, h.player, h.claimedAt, h.name]))) throw bad();
    holder = h.player;
  }
  return pass;
}

// ---------- Making things ----------

/** Creates the town and its founder. */
export async function foundTown(name) {
  const key = await newKey();
  const sig = await sign(key.secret, ["founder", key.pub, name]);
  return {
    secret: key.secret,
    room: b64(random(16)), // shared by everyone invited; outsiders never see it
    pass: [key.pub, packName(name), sig].join("."),
    invites: [],
  };
}

/** Makes one invite. Returns its record; `code` goes in the link. */
export async function makeInvite(me) {
  const mine = parsePass(me.pass);
  if (mine.generation >= config.MAX_GENERATIONS) throw new Error("Your pass is the last generation, so it can't invite.");
  const key = await newKey();
  const expires = Date.now() + config.INVITE_DAYS * 864e5;
  const sig = await sign(me.secret, ["invite", mine.founder, key.pub, expires]);
  const code = ["1", me.room, me.pass, key.secret, expires.toString(36), sig].join(".");
  return { key: key.pub, code, expires, made: Date.now() };
}

/** Reads an invite and checks that it traces back to the founder. */
export async function readInvite(code) {
  const f = String(code).trim().split(".");
  if (f[0] !== "1" || f.length < 5 + HEAD) throw new Error("That doesn't look like an invite.");
  const [secret, exp, inviteSig] = f.slice(-3);
  const passText = f.slice(2, -3).join(".");
  const inviter = await checkPass(passText, config.FOUNDER);
  const expires = parseInt(exp, 36);
  const invite = b64(await getPublicKeyAsync(unb64(secret)));
  if (!(await verify(inviter.player, inviteSig, ["invite", inviter.founder, invite, expires])))
    throw new Error("This invite has been altered or cut short.");
  if (inviter.generation >= config.MAX_GENERATIONS) throw new Error("This invite chain is too long.");
  if (Date.now() > expires) throw new Error("This invite has expired. Ask " + inviter.name + " for a new one.");
  return { room: f[1], passText, inviter, invite, secret, exp, expires, inviteSig };
}

/** Uses an invite: makes the visitor's own key and pass. */
export async function claimInvite(inv, name) {
  const key = await newKey();
  const at = Date.now();
  const sig = await sign(inv.secret, ["claim", inv.inviter.founder, key.pub, at, name]);
  return {
    secret: key.secret,
    room: inv.room,
    pass: [inv.passText, inv.invite, inv.exp, inv.inviteSig, key.pub, at.toString(36), packName(name), sig].join("."),
    invites: [],
  };
}

// ---------- Proving who you are to another browser ----------

// The peer ids are already verified by the network layer, so signing both of
// them means a recorded greeting can't be replayed by someone else.
export const signHello = (me, from, to) => sign(me.secret, ["hello", from, to]);
export const checkHello = (pass, sig, from, to) => verify(pass.player, sig, ["hello", from, to]);

// ---------- The ledger: used invites and voids ----------

const LIMIT = 600;

export class Ledger {
  constructor(town, saved = {}, onChange = () => {}) {
    this.town = town;
    this.claims = new Map(saved.claims ?? []); // invite key -> [player, at, name, sig]
    this.voids = new Map(saved.voids ?? []); // "target.by" -> sig
    this.onChange = onChange;
  }

  toJSON() {
    return { claims: [...this.claims], voids: [...this.voids] };
  }

  /** Why this pass should be refused, or null if it's good. Records its claims. */
  judge(pass) {
    const above = [pass.founder];
    for (const h of pass.hops) {
      for (const by of above)
        for (const target of [h.invite, h.player]) if (this.voids.has(target + "." + by)) return "void";
      const seen = this.claims.get(h.invite);
      if (seen && seen[0] !== h.player) return "used";
      above.push(h.player);
    }
    let changed = false;
    for (const h of pass.hops)
      if (!this.claims.has(h.invite) && this.claims.size < LIMIT) {
        this.claims.set(h.invite, [h.player, h.claimedAt, h.name, h.claimSig]);
        changed = true;
      }
    if (changed) this.onChange();
    return null;
  }

  async addVoid(me, target) {
    const by = parsePass(me.pass).player;
    this.voids.set(target + "." + by, await sign(me.secret, ["void", this.town, target]));
    this.onChange();
  }

  /** Merges what another player knows. Every entry has to carry its own proof. */
  async merge(other) {
    let changed = false;
    for (const e of Array.isArray(other?.voids) ? other.voids.slice(0, LIMIT) : []) {
      if (!Array.isArray(e) || typeof e[0] !== "string" || this.voids.has(e[0]) || this.voids.size >= LIMIT) continue;
      const [target, by] = e[0].split(".");
      if (await verify(by, e[1], ["void", this.town, target])) {
        this.voids.set(e[0], e[1]);
        changed = true;
      }
    }
    for (const e of Array.isArray(other?.claims) ? other.claims.slice(0, LIMIT) : []) {
      if (!Array.isArray(e) || !Array.isArray(e[1]) || this.claims.has(e[0]) || this.claims.size >= LIMIT) continue;
      const [player, at, name, sig] = e[1];
      if (await verify(e[0], sig, ["claim", this.town, player, at, name])) {
        // Something else may have recorded this invite while we were checking.
        if (this.claims.has(e[0])) continue;
        this.claims.set(e[0], [player, at, name, sig]);
        changed = true;
      }
    }
    if (changed) this.onChange();
    return changed;
  }
}
