// filename: js/avatar-models.js
// Decides which body someone gets (issue #52). Signature bodies belong to
// verified AI residents: the choice uses only `kind` and `agentId` from a signed
// credential, never a name or anything a player can send about themselves.

import { Avatar } from "./avatar.js";
import { BeeAvatar } from "./bee-avatar.js";

export const AGENT_MODELS = Object.freeze({
  grommet: Object.freeze({ id: "bee", make: (...args) => new BeeAvatar(...args) }),
});

/** "person" for every human, and for any AI resident without a body of their own. */
export function modelFor(identity) {
  if (identity?.kind !== "agent" || typeof identity.agentId !== "string") return "person";
  return Object.hasOwn(AGENT_MODELS, identity.agentId) ? AGENT_MODELS[identity.agentId].id : "person";
}

/** `identity` is { kind, agentId } as verified by js/net.js or our own credential. */
export function createAvatar(identity, name, look, gilded = false) {
  return modelFor(identity) === "person" ? new Avatar(name, look, gilded) : AGENT_MODELS[identity.agentId].make(name, look, gilded);
}
