// filename: server/test/mission03-helpers.js
// Shared helpers for Mission 03 bot and presence tests.

import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import {
  presenceHeartbeatMessage,
  presenceDisconnectMessage,
  presenceListMessage,
} from "../src/contract.js";
import { signMessage } from "./helpers.js";

export function makeDiscordKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  return {
    privateKey,
    publicKeyHex: Buffer.from(der.subarray(der.length - 32)).toString("hex"),
  };
}

export function signDiscordInteraction(privateKey, body, timestamp) {
  return cryptoSign(
    null,
    Buffer.concat([Buffer.from(String(timestamp), "utf8"), Buffer.from(body, "utf8")]),
    privateKey,
  ).toString("hex");
}

export async function postInteraction(ctx, key, payload, { timestamp, signature } = {}) {
  const body = JSON.stringify(payload);
  const ts = String(timestamp ?? Math.floor(Date.now() / 1000));
  const sig = signature ?? signDiscordInteraction(key.privateKey, body, ts);
  const response = await fetch(`${ctx.authServer.url}/discord/interactions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature-ed25519": sig,
      "x-signature-timestamp": ts,
    },
    body,
  });
  const data = await response.json().catch(() => null);
  return { response, data };
}

export async function heartbeatPresence(ctx, clientKey, loginData, presenceId, issuedAt) {
  const signature = signMessage(
    clientKey.privateKey,
    presenceHeartbeatMessage(
      ctx.config.audience,
      loginData.credentialId,
      presenceId,
      issuedAt,
    ),
  );
  const res = await ctx.postJson("/presence/heartbeat", {
    credential: loginData.credential,
    presenceId,
    issuedAt,
    signature,
  });
  const data = await res.json().catch(() => null);
  return { res, data };
}

export async function disconnectPresence(ctx, clientKey, loginData, presenceId, issuedAt) {
  const signature = signMessage(
    clientKey.privateKey,
    presenceDisconnectMessage(
      ctx.config.audience,
      loginData.credentialId,
      presenceId,
      issuedAt,
    ),
  );
  const res = await ctx.postJson("/presence/disconnect", {
    credential: loginData.credential,
    presenceId,
    issuedAt,
    signature,
  });
  const data = await res.json().catch(() => null);
  return { res, data };
}

export async function listPresenceDetail(ctx, clientKey, loginData, issuedAt) {
  const signature = signMessage(
    clientKey.privateKey,
    presenceListMessage(ctx.config.audience, loginData.credentialId, issuedAt),
  );
  const res = await ctx.postJson("/presence/list", {
    credential: loginData.credential,
    issuedAt,
    signature,
  });
  const data = await res.json().catch(() => null);
  return { res, data };
}

export function commandInteraction({
  guildId,
  roleId,
  roles = [roleId],
  userId = "100000000000000001",
  username = "alice",
  globalName = "Alice",
  subcommand = "enter",
  options = [],
}) {
  return {
    type: 2,
    guild_id: guildId,
    member: {
      roles,
      user: { id: userId, username, global_name: globalName },
    },
    data: {
      name: "rivet",
      options: [{ type: 1, name: subcommand, options }],
    },
  };
}

export function interactionContent(result) {
  const data = result?.data ?? result;
  return typeof data?.content === "string" ? data.content : "";
}
