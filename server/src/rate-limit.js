// filename: server/src/rate-limit.js
// In-memory fixed-window limiter, keyed per route and client address.

export class RateLimiter {
  constructor({ max, windowMs, clock = Date.now }) {
    this.max = max;
    this.windowMs = windowMs;
    this.clock = clock;
    this.entries = new Map();
  }

  check(key) {
    const now = this.clock();
    let entry = this.entries.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.windowMs };
      this.entries.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > this.max) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
      };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  cleanup() {
    const now = this.clock();
    for (const [key, entry] of this.entries) {
      if (entry.resetAt <= now) this.entries.delete(key);
    }
  }
}
