// filename: server/scripts/generate-signing-key.js
// Generates an Ed25519 PKCS#8 PEM signing key with owner-only permissions.
// The default path and all outputs must stay outside the static web root.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { generateSigningKey } from "../src/crypto.js";
import {
  STATIC_WEB_ROOT,
  defaultSigningKeyPath,
  isInside,
} from "../src/paths.js";

const args = process.argv.slice(2);
const force = args.includes("--force");
const out = resolve(args.find((arg) => !arg.startsWith("--")) || defaultSigningKeyPath());

if (isInside(STATIC_WEB_ROOT, out)) {
  console.error("Refusing to write a private signing key inside the static web root.");
  process.exit(1);
}

const { privateKeyPem, publicKeyRaw } = generateSigningKey();

try {
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
  writeFileSync(out, privateKeyPem, { mode: 0o600, flag: force ? "w" : "wx" });
} catch (error) {
  console.error(`Could not write ${out}: ${error.code || "unknown error"}`);
  process.exit(1);
}

console.log(`Wrote ${out}`);
console.log(`Public key: ${publicKeyRaw}`);
console.log("Set SIGNING_KEY_FILE in an env file outside the static web root. Never commit it.");
