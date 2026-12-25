// filename: js/hive-library.js
// Grommet's Grooves catalog client. Live mode uses the server-side read-only
// Hive adapter with a current resident proof; no endpoint or credential is
// invented here. When the integration is not configured, a clearly marked
// silent fixture catalog keeps the kiosk usable for development and tests.

import { isAllowedStreamUrl } from "./spatial-audio.js";

export const HIVE_FIXTURE_NOTICE =
  "Hive library integration is inactive. Showing silent development fixtures — no live music is streaming.";

export const HIVE_FIXTURE_RELEASES = Object.freeze([
  Object.freeze({
    id: "fixture-silent-aurora",
    title: "Silent Fixture — Aurora",
    artist: "Grommet's Grooves (fixture)",
    description: "Silent fixture used until the authorized Hive catalog is configured.",
    artworkUrl: null,
    durationSeconds: 42,
    tags: ["fixture", "silent", "ambient"],
    releasedAt: "2026-01-03T00:00:00.000Z",
    streamUrl: null,
    playable: true,
    silent: true,
  }),
  Object.freeze({
    id: "fixture-silent-rivets",
    title: "Silent Fixture — Rivets",
    artist: "Grommet's Grooves (fixture)",
    description: "Second silent development fixture for queue and sync checks.",
    artworkUrl: null,
    durationSeconds: 36,
    tags: ["fixture", "silent", "workshop"],
    releasedAt: "2026-01-02T00:00:00.000Z",
    streamUrl: null,
    playable: true,
    silent: true,
  }),
  Object.freeze({
    id: "fixture-silent-bridge",
    title: "Silent Fixture — Bridge",
    artist: "Grommet's Grooves (fixture)",
    description: "Third silent development fixture; no audio file is bundled.",
    artworkUrl: null,
    durationSeconds: 58,
    tags: ["fixture", "silent"],
    releasedAt: "2026-01-01T00:00:00.000Z",
    streamUrl: null,
    playable: true,
    silent: true,
  }),
]);

export class HiveClientError extends Error {
  constructor(code) {
    super(code);
    this.name = "HiveClientError";
    this.code = code;
  }
}

const ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

function cleanText(value, max) {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim()
    .slice(0, max);
}

function cleanArtwork(value) {
  if (typeof value !== "string" || !value || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function normalizeHiveRelease(raw, mediaOrigins = new Set()) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!ID_PATTERN.test(id)) return null;
  const title = cleanText(raw.title, 200);
  if (!title) return null;
  const streamUrl = isAllowedStreamUrl(raw.streamUrl, mediaOrigins) ? raw.streamUrl : null;
  const duration = Number(raw.durationSeconds ?? 0);
  return {
    id,
    title,
    artist: cleanText(raw.artist ?? "", 120),
    description: cleanText(raw.description ?? "", 400),
    artworkUrl: cleanArtwork(raw.artworkUrl),
    durationSeconds: Number.isFinite(duration) && duration >= 0 && duration <= 86400 ? duration : 0,
    tags: Array.isArray(raw.tags)
      ? [...new Set(raw.tags.map((tag) => cleanText(tag, 32)).filter(Boolean))].slice(0, 12)
      : [],
    releasedAt: typeof raw.releasedAt === "string" && !Number.isNaN(Date.parse(raw.releasedAt))
      ? new Date(raw.releasedAt).toISOString()
      : null,
    streamUrl,
    playable: Boolean(streamUrl),
    silent: raw.silent === true && !streamUrl,
  };
}

export function normalizeHiveCatalogResponse(data, mediaOrigins = new Set()) {
  if (!data || typeof data !== "object" || !Array.isArray(data.releases)) {
    throw new HiveClientError("invalid_catalog");
  }
  const releases = [];
  const seen = new Set();
  for (const raw of data.releases.slice(0, 50)) {
    const release = normalizeHiveRelease(raw, mediaOrigins);
    if (!release || seen.has(release.id)) continue;
    seen.add(release.id);
    releases.push(release);
  }
  return {
    ok: true,
    active: data.active !== false,
    source: typeof data.source === "string" ? data.source : "hive",
    fetchedAt: typeof data.fetchedAt === "string" ? data.fetchedAt.slice(0, 40) : null,
    query: cleanText(data.query ?? "", 80),
    sort: data.sort === "title" ? "title" : "newest",
    page: Number.isInteger(data.page) && data.page >= 1 ? data.page : 1,
    pageSize: Number.isInteger(data.pageSize) && data.pageSize >= 1 ? Math.min(50, data.pageSize) : 12,
    total: Number.isInteger(data.total) && data.total >= 0 ? data.total : releases.length,
    totalPages: Number.isInteger(data.totalPages) && data.totalPages >= 1 ? data.totalPages : 1,
    releases,
  };
}

export function fixtureCatalog({ query = "", page = 1, pageSize = 12, sort = "newest" } = {}) {
  const needle = cleanText(query, 80).toLowerCase();
  const filtered = HIVE_FIXTURE_RELEASES.filter((release) => {
    if (!needle) return true;
    return [release.title, release.artist, release.description, ...release.tags]
      .join(" ")
      .toLowerCase()
      .includes(needle);
  });
  const ordered = [...filtered].sort((a, b) =>
    sort === "title"
      ? a.title.localeCompare(b.title)
      : Date.parse(b.releasedAt ?? 0) - Date.parse(a.releasedAt ?? 0),
  );
  const safeSize = Math.max(1, Math.min(50, Number(pageSize) || 12));
  const totalPages = Math.max(1, Math.ceil(ordered.length / safeSize));
  const safePage = Math.max(1, Math.min(totalPages, Number(page) || 1));
  const start = (safePage - 1) * safeSize;
  return {
    ok: true,
    active: false,
    source: "fixture",
    notice: HIVE_FIXTURE_NOTICE,
    fetchedAt: null,
    query: cleanText(query, 80),
    sort: sort === "title" ? "title" : "newest",
    page: safePage,
    pageSize: safeSize,
    total: ordered.length,
    totalPages,
    releases: ordered.slice(start, start + safeSize),
  };
}

export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export class HiveCatalogClient {
  constructor({
    enabled = false,
    mediaOrigins = new Set(),
    requestCatalog = null,
    cacheTtlMs = 15_000,
    now = () => Date.now(),
  } = {}) {
    this.enabled = enabled === true;
    this.mediaOrigins = mediaOrigins instanceof Set ? mediaOrigins : new Set(mediaOrigins ?? []);
    this.requestCatalog = requestCatalog;
    this.cacheTtlMs = cacheTtlMs;
    this.now = now;
    this.cache = new Map();
  }

  clearCache() {
    this.cache.clear();
  }

  async list({ query = "", page = 1, pageSize = 12, sort = "newest", force = false } = {}) {
    if (!this.enabled) return fixtureCatalog({ query, page, pageSize, sort });
    if (typeof this.requestCatalog !== "function") throw new HiveClientError("library_unavailable");
    const key = JSON.stringify({ query, page, pageSize, sort });
    const now = this.now();
    const cached = this.cache.get(key);
    if (!force && cached && cached.expiresAt > now) return cached.value;
    let data;
    try {
      data = await this.requestCatalog({ query, page, pageSize, sort, force });
    } catch (error) {
      throw new HiveClientError(error?.code ?? "library_unavailable");
    }
    const normalized = normalizeHiveCatalogResponse(data, this.mediaOrigins);
    this.cache.set(key, { value: normalized, expiresAt: now + this.cacheTtlMs });
    return normalized;
  }
}
