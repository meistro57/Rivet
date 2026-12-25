// filename: server/src/errors.js
// Small error type whose message is a safe, stable code. Never put secrets,
// Discord payloads or user identifiers in these errors.

export class AuthError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.name = "AuthError";
    this.code = code;
    this.status = status;
  }
}

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "ConfigError";
  }
}
