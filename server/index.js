// filename: server/index.js
// Entry point for the self-hosted Rivet Discord auth service.

import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { createAuthService, createLogger } from "./src/app.js";
import { loadConfig } from "./src/config.js";

let config;
try {
  config = loadConfig(process.env);
} catch (error) {
  console.error(`[rivet-auth] configuration error: ${error.message}`);
  process.exit(1);
}

const logger = createLogger();
const service = createAuthService(config, { logger });
const listener = service.handler;

let server;
if (config.tls) {
  let cert;
  let key;
  try {
    cert = readFileSync(config.tls.certFile);
    key = readFileSync(config.tls.keyFile);
  } catch {
    console.error("[rivet-auth] TLS_CERT_FILE and TLS_KEY_FILE could not be read");
    process.exit(1);
  }
  server = https.createServer({ cert, key }, listener);
} else {
  server = http.createServer(listener);
}

server.on("error", (error) => {
  console.error(`[rivet-auth] server error: ${error.code || "unknown"}`);
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  const address = server.address();
  const bind = typeof address === "object" && address ? `${address.address}:${address.port}` : config.host;
  logger.info(`listening on ${bind}`);
});

function shutdown() {
  service.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
