// filename: server/test/mission05-helpers.js
// Shared helpers for Mission 05 durable world tests.

import { worldMessage } from "../src/contract.js";
import { worldDigest } from "../src/world-format.js";
import { signMessage } from "./helpers.js";

export async function worldCall(
  ctx,
  clientKey,
  loginData,
  { action, path = "/world/state", payload = {}, issuedAt, signature, digest, ...rest },
  options = {},
) {
  const at = issuedAt ?? 1_800_000_000_000;
  const finalDigest = digest ?? worldDigest(payload);
  const finalSignature =
    signature ??
    signMessage(
      clientKey.privateKey,
      worldMessage(ctx.config.audience, loginData.credentialId, at, action, finalDigest),
    );
  const res = await ctx.postJson(
    path,
    {
      credential: loginData.credential,
      issuedAt: at,
      action,
      payload,
      signature: finalSignature,
      ...rest,
    },
    options,
  );
  const data = await res.json().catch(() => null);
  return { res, data };
}

export function idKey(label) {
  return `${label}-${"x".repeat(16)}`.slice(0, 32);
}

export function validWorldProfile(overrides = {}) {
  return {
    idempotencyKey: idKey("profile"),
    look: { coat: 2, skin: 1, hat: 2 },
    rivets: [0, 3, 7, 12],
    syncEnabled: true,
    shareDisplayName: false,
    shareStats: false,
    ...overrides,
  };
}

export function validJournal(overrides = {}) {
  return {
    idempotencyKey: idKey("journal"),
    category: "idea",
    text: "Please add a bench beside the test plot so residents can watch builds.",
    context: "Seen while walking near the experimental plot.",
    version: "0.6.0",
    ...overrides,
  };
}

export function validPlacement(overrides = {}) {
  return {
    idempotencyKey: idKey("place"),
    plotId: "test-plot",
    primitive: "wall",
    cellX: 2,
    cellZ: 2,
    rotation: 0,
    ...overrides,
  };
}
