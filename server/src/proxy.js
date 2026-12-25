// filename: server/src/proxy.js
// Who is really calling, when a Cloudflare tunnel sits in front.

import { isIP } from "node:net";

const isLoopback = (address) => /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/.test(address ?? "");

/** One household gets a whole IPv6 /64, so rotating through it must not buy more tries. */
function networkOf(ip) {
  if (isIP(ip) === 4) return ip;
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];
  const [head, tail] = ip.split("%")[0].toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/**
 * The visitor's rate-limit key from CF-Connecting-IP, or null if it can't be
 * trusted: the caller isn't on loopback, or the value isn't exactly one address.
 */
export function cloudflareVisitor(remoteAddress, header) {
  if (!isLoopback(remoteAddress) || typeof header !== "string") return null;
  const ip = header.trim();
  return isIP(ip) ? networkOf(ip) : null;
}
