// filename: server/src/util.js
// Encoding, hashing and display-name helpers shared by the auth service.

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export function b64urlEncode(value) {
  const buf = Buffer.isBuffer(value)
    ? value
    : typeof value === "string"
      ? Buffer.from(value, "utf8")
      : Buffer.from(value);
  return buf.toString("base64url");
}

export function b64urlDecode(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 4096) {
    throw new Error("invalid base64url");
  }
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("invalid base64url");
  const buf = Buffer.from(value, "base64url");
  if (buf.toString("base64url") !== value) throw new Error("invalid base64url");
  return buf;
}

export function sha256(value) {
  return createHash("sha256").update(value).digest();
}

export function sha256B64url(value) {
  return b64urlEncode(sha256(value));
}

export function randomToken(bytes = 32) {
  return b64urlEncode(randomBytes(bytes));
}

export function sameHash(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length || left.length === 0) return false;
  return timingSafeEqual(left, right);
}

export function sanitizeDisplayName(value) {
  const clean = String(value ?? "")
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 32);
  return clean || "Resident";
}

export function parseCookies(header) {
  const out = new Map();
  if (typeof header !== "string") return out;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!out.has(name)) out.set(name, value);
  }
  return out;
}
