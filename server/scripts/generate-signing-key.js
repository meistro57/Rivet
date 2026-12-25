// filename: server/scripts/generate-signing-key.js
// Generates an Ed25519 PKCS#8 PEM signing key with owner-only permissions.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { generateSigningKey } from "../src/crypto.js";

const args = process.argv.slice(2);
const force = args.includes("--force");
const out = args.find((arg) => !arg.startsWith("--")) || "secrets/signing-key.pem";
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
console.log("Set SIGNING_KEY_FILE and choose a SIGNING_KEY_ID. Never commit the private key.");
