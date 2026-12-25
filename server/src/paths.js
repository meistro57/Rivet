// filename: server/src/paths.js
// Paths outside the static site root. Private env files and signing keys must
// never live under the repository root served by GitHub Pages or a local
// static file server.

import { homedir } from "node:os";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const STATIC_WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export function defaultEnvFilePath(home = homedir()) {
  return resolve(home, ".config", "rivet-auth", "auth.env");
}

export function defaultSigningKeyPath(home = homedir()) {
  return resolve(home, ".config", "rivet-auth", "signing-key.pem");
}

export function isInside(root, target) {
  const rel = relative(resolve(root), resolve(target));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}
