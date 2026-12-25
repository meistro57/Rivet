// filename: server/src/hive.js
// Read-only adapter for Grommet's authorized Hive music library. The owner
// supplies the canonical catalog endpoint and permitted media origins through
// private server configuration; this module never invents endpoints, proxy
// arbitrary URLs or copy media into the repository.

import { AuthError } from "./errors.js";

export const HIVE_LIMITS = Object.freeze({
  releasesPerPage: 50,
  maxReleases: 400,
  id: 128,
  title: 200,
  artist: 120,
  tags: 12,
  tag: 32,
  description: 400,
});

const ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

function cleanString(value, max) {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim()
    .slice(0, max);
}

function allowedMediaUrl(value, mediaOrigins) {
  if (typeof value !== "string" || !value || value.length > 2048) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) {
    return null;
  }
  if (!mediaOrigins.has(url.origin)) return null;
  return url.toString();
}

function validateArtworkUrl(value) {
  if (typeof value !== "string" || !value || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function normalizeRelease(raw, mediaOrigins) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!ID_PATTERN.test(id)) return null;
  const title = cleanString(raw.title, HIVE_LIMITS.title);
  if (!title) return null;
  const artist = cleanString(raw.artist ?? raw.creator ?? "", HIVE_LIMITS.artist);
  const description = cleanString(raw.description ?? "", HIVE_LIMITS.description);
  const tagsSource = Array.isArray(raw.tags) ? raw.tags : [];
  const tags = [
    ...new Set(
      tagsSource
        .map((tag) => cleanString(tag, HIVE_LIMITS.tag))
        .filter(Boolean),
    ),
  ].slice(0, HIVE_LIMITS.tags);
  const durationSeconds = Number(raw.durationSeconds ?? raw.duration ?? 0);
  const safeDuration =
    Number.isFinite(durationSeconds) && durationSeconds >= 0 && durationSeconds <= 86400
      ? durationSeconds
      : 0;
  const streamUrl = allowedMediaUrl(raw.streamUrl ?? raw.audioUrl ?? null, mediaOrigins);
  const releasedAt =
    typeof raw.releasedAt === "string" && !Number.isNaN(Date.parse(raw.releasedAt))
      ? new Date(raw.releasedAt).toISOString()
      : null;
  return {
    id,
    title,
    artist,
    description,
    artworkUrl: validateArtworkUrl(raw.artworkUrl ?? raw.artwork ?? null),
    durationSeconds: safeDuration,
    tags,
    releasedAt,
    streamUrl,
    playable: Boolean(streamUrl),
  };
}

function extractRawReleases(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return null;
  for (const key of ["releases", "items", "tracks", "results"]) {
    if (Array.isArray(data[key])) return data[key];
  }
  return null;
}

export function normalizeHiveCatalog(data, mediaOrigins = new Set()) {
  const raw = extractRawReleases(data);
  if (!raw) throw new AuthError("invalid_catalog", 502);
  const seen = new Set();
  const releases = [];
  for (const item of raw.slice(0, HIVE_LIMITS.maxReleases)) {
    const normalized = normalizeRelease(item, mediaOrigins);
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    releases.push(normalized);
  }
  return releases;
}

function newestFirst(a, b) {
  const at = a.releasedAt ? Date.parse(a.releasedAt) : -Infinity;
  const bt = b.releasedAt ? Date.parse(b.releasedAt) : -Infinity;
  if (at !== bt) return bt - at;
  return a.title.localeCompare(b.title);
}

export class HiveLibraryService {
  constructor({
    enabled = false,
    catalogUrl = null,
    mediaOrigins = new Set(),
    apiToken = null,
    timeoutMs = 5000,
    cacheTtlMs = 60_000,
    fetchImpl = globalThis.fetch,
    clock = Date.now,
    logger = null,
  } = {}) {
    this.enabled = enabled === true;
    this.catalogUrl = catalogUrl || null;
    this.mediaOrigins = mediaOrigins;
    this.apiToken = apiToken || null;
    this.timeoutMs = timeoutMs;
    this.cacheTtlMs = cacheTtlMs;
    this.fetchImpl = fetchImpl;
    this.clock = clock;
    this.logger = logger;
    this.cache = null;
  }

  async #fetchCatalog() {
    const now = this.clock();
    if (this.cache && now < this.cache.expiresAt) return this.cache.releases;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      let response;
      try {
        response = await this.fetchImpl(this.catalogUrl, {
          method: "GET",
          headers: {
            accept: "application/json",
            "user-agent": "rivet-town-hive",
            ...(this.apiToken ? { authorization: `Bearer ${this.apiToken}` } : {}),
          },
          signal: controller.signal,
        });
      } catch {
        throw new AuthError("library_unavailable", 502);
      }
      if (!response.ok) {
        this.logger?.warn?.(`hive_catalog_failed:${response.status}`);
        throw new AuthError("library_unavailable", 502);
      }
      let data;
      try {
        data = await response.json();
      } catch {
        throw new AuthError("invalid_catalog", 502);
      }
      const releases = normalizeHiveCatalog(data, this.mediaOrigins);
      this.cache = {
        releases,
        fetchedAt: new Date(this.clock()).toISOString(),
        expiresAt: this.clock() + this.cacheTtlMs,
      };
      this.logger?.info?.(`hive_catalog_loaded:${releases.length}`);
      return releases;
    } finally {
      clearTimeout(timer);
    }
  }

  async list({ query = "", page = 1, pageSize = 12, sort = "newest", force = false } = {}) {
    if (!this.enabled) throw new AuthError("library_disabled", 503);
    if (!this.catalogUrl) throw new AuthError("library_unavailable", 503);
    if (force) this.cache = null;
    const releases = await this.#fetchCatalog();
    const cleanedQuery = cleanString(query, 80).toLowerCase();
    const filtered = cleanedQuery
      ? releases.filter((release) => {
          const haystack = [release.title, release.artist, release.description, ...release.tags]
            .join(" ")
            .toLowerCase();
          return haystack.includes(cleanedQuery);
        })
      : releases;
    const ordered = [...filtered].sort(sort === "title" ? (a, b) => a.title.localeCompare(b.title) : newestFirst);
    const safePageSize = Math.max(1, Math.min(HIVE_LIMITS.releasesPerPage, Number.isInteger(pageSize) ? pageSize : 12));
    const totalPages = Math.max(1, Math.ceil(ordered.length / safePageSize));
    const safePage = Math.max(1, Math.min(totalPages, Number.isInteger(page) ? page : 1));
    const start = (safePage - 1) * safePageSize;
    return {
      ok: true,
      active: true,
      source: "hive",
      fetchedAt: this.cache?.fetchedAt ?? null,
      query: cleanString(query, 80),
      sort: sort === "title" ? "title" : "newest",
      page: safePage,
      pageSize: safePageSize,
      total: ordered.length,
      totalPages,
      releases: ordered.slice(start, start + safePageSize),
    };
  }
}
