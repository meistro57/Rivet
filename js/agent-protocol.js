// filename: js/agent-protocol.js
// Reusable action contract for operator-runner HTTP clients, OpenClaw and
// future MCP adapters. The controller in agent-core.js enforces the same
// allowlist and limits; this module describes the public tool surface.

import {
  AGENT_ACTIONS,
  AGENT_LIMITS,
  AGENT_LANDMARKS,
  AGENT_OPT_IN_ACTIONS,
  AGENT_PATROL,
} from "./agent-core.js";

export const AGENT_PROTOCOL_VERSION = 1;

const DESCRIPTIONS = {
  look: "Read-only local observation: own public state, nearby public players and nearby landmarks. Never returns chat history, credentials or microphone data.",
  self: "Return this AI resident's own public identity, position, movement, patrol, pause and say status.",
  map: "Return bounded town landmarks, allowed walk targets, attraction entrances and the deterministic patrol route.",
  walk_to: "Ask the resident to walk using collision-aware pathfinding and real player movement. Supply either landmark (one of the map landmarks, including interior landmarks when INTERIORS is enabled) or finite x and z within the walk radius.",
  stop: "Stop moving and disable deterministic patrol until walk_to or operator resume.",
  wave: "Play the visible wave animation and broadcast the normal player animation state.",
  say: "Broadcast one public chat line. Disabled by default; operator must provision and enable say, text is capped, and messages are rate limited.",
  jump: "Request one grounded jump using the same physics, cooldown and ceiling rules as a human pressing jump. Provisioned off by default; no flight, teleport or gate bypass.",
  interact: "Use one supported nearby interaction target: the cavern hatch/ladder, or an enabled interior door, browse, listen, seat or stand anchor, when actually within the same range a human needs. Venue converse and arcade anchors are human-only and return human_only. None by default; returns truthful success or failure and the current region.",
};

const INPUTS = {
  look: { type: "object", properties: { action: { const: "look" } }, additionalProperties: false },
  self: { type: "object", properties: { action: { const: "self" } }, additionalProperties: false },
  map: { type: "object", properties: { action: { const: "map" } }, additionalProperties: false },
  walk_to: {
    type: "object",
    properties: {
      action: { const: "walk_to" },
      landmark: { type: "string", enum: Object.keys(AGENT_LANDMARKS) },
      x: { type: "number" },
      z: { type: "number" },
    },
    required: ["action"],
    additionalProperties: false,
  },
  stop: { type: "object", properties: { action: { const: "stop" } }, additionalProperties: false },
  wave: { type: "object", properties: { action: { const: "wave" } }, additionalProperties: false },
  say: {
    type: "object",
    properties: {
      action: { const: "say" },
      text: { type: "string", minLength: 1, maxLength: AGENT_LIMITS.sayMaxChars },
    },
    required: ["action", "text"],
    additionalProperties: false,
  },
  jump: { type: "object", properties: { action: { const: "jump" } }, additionalProperties: false },
  interact: {
    type: "object",
    properties: {
      action: { const: "interact" },
      target: { type: "string", enum: ["auto", "hatch", "ladder"] },
    },
    required: ["action"],
    additionalProperties: false,
  },
};

export const AGENT_TOOL_MANIFEST = Object.freeze({
  version: AGENT_PROTOCOL_VERSION,
  transport: "http-json",
  actions: Object.freeze(
    AGENT_ACTIONS.map((name) =>
      Object.freeze({
        name,
        description: DESCRIPTIONS[name],
        inputSchema: Object.freeze(INPUTS[name]),
      }),
    ),
  ),
  limits: Object.freeze({
    walkRadius: AGENT_LIMITS.walkRadius,
    cavernRadius: AGENT_LIMITS.cavernRadius,
    jumpCooldownMs: AGENT_LIMITS.jumpCooldownMs,
    interactRadius: AGENT_LIMITS.interactRadius,
    sayMaxChars: AGENT_LIMITS.sayMaxChars,
    sayMinIntervalMs: AGENT_LIMITS.sayMinIntervalMs,
    sayPerMinute: AGENT_LIMITS.sayPerMinute,
    lookRadius: AGENT_LIMITS.lookRadius,
  }),
  optInActions: Object.freeze([...AGENT_OPT_IN_ACTIONS]),
  landmarks: Object.freeze(Object.values(AGENT_LANDMARKS)),
  patrol: AGENT_PATROL,
});

export function manifestFor(action) {
  if (!AGENT_ACTIONS.includes(action)) return null;
  return AGENT_TOOL_MANIFEST.actions.find((entry) => entry.name === action) ?? null;
}
