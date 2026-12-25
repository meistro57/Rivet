// filename: server/src/weather.js
// Deterministic seeded shared weather. Given a persisted per-town seed and a
// wall-clock time every client derives the same segment, intensity, wind and
// bounded lightning cues, including after late join or service restart.

export const WEATHER_TYPES = Object.freeze([
  "clear",
  "clouds",
  "rain",
  "snow",
  "fog",
  "wind",
  "thunder",
]);

export const DEFAULT_WEATHER_SEGMENT_SECONDS = 120;

function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function mix(seed, value) {
  let x = (seed ^ Math.imul(value + 0x9e3779b9, 0x85ebca6b)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

function unit(seed, segment, salt) {
  return mix(seed, segment * 31 + salt) / 4294967295;
}

export function normalizeWeatherSeed(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) return seed >>> 0;
  if (typeof seed === "string" && seed.trim()) return fnv1a(seed.trim());
  return fnv1a("rivet-weather-default");
}

export function weatherSeedForTown(townId) {
  return fnv1a(`rivet-weather-v1|${String(townId ?? "town")}`);
}

export function weatherAt(
  seed,
  nowMs = Date.now(),
  { segmentSeconds = DEFAULT_WEATHER_SEGMENT_SECONDS, month = null } = {},
) {
  const numericSeed = normalizeWeatherSeed(seed);
  const safeSegment = Math.max(10, Math.min(3600, Math.round(Number(segmentSeconds) || DEFAULT_WEATHER_SEGMENT_SECONDS)));
  const time = Number(nowMs);
  if (!Number.isFinite(time)) throw new Error("invalid_time");
  const segment = Math.floor(time / (safeSegment * 1000));
  const segmentStartedAt = segment * safeSegment * 1000;
  const segmentEndsAt = segmentStartedAt + safeSegment * 1000;
  const roll = unit(numericSeed, segment, 1);
  const calendarMonth = month === null ? new Date(time).getUTCMonth() : Number(month);
  const winter = [10, 11, 0, 1].includes(calendarMonth);
  const pool = winter
    ? ["clear", "clouds", "snow", "fog", "wind", "rain", "thunder"]
    : ["clear", "clouds", "rain", "fog", "wind", "thunder"];
  const weights = winter
    ? [0.25, 0.2, 0.2, 0.1, 0.1, 0.1, 0.05]
    : [0.3, 0.22, 0.18, 0.08, 0.12, 0.1];
  let acc = 0;
  let type = pool[0];
  for (let i = 0; i < pool.length; i += 1) {
    acc += weights[i];
    if (roll <= acc) {
      type = pool[i];
      break;
    }
  }
  const intensityRoll = unit(numericSeed, segment, 2);
  const intensity =
    type === "clear" ? 0.2 + intensityRoll * 0.2 : 0.45 + intensityRoll * 0.55;
  const windSpeed = Math.round((0.4 + unit(numericSeed, segment, 3) * (type === "wind" || type === "thunder" ? 7 : 2.5)) * 10) / 10;
  const windDirection = Math.round(unit(numericSeed, segment, 4) * 360);
  const lightning = [];
  if (type === "thunder") {
    const count = 2 + Math.floor(unit(numericSeed, segment, 5) * 3);
    let cursor = 4000 + Math.floor(unit(numericSeed, segment, 6) * 5000);
    for (let i = 0; i < count && cursor < safeSegment * 1000 - 1500; i += 1) {
      lightning.push(segmentStartedAt + cursor);
      cursor += 5500 + Math.floor(unit(numericSeed, segment, 10 + i) * 9000);
    }
  }
  return {
    type,
    intensity: Math.round(intensity * 100) / 100,
    wind: { speed: windSpeed, direction: windDirection },
    segment,
    segmentSeconds: safeSegment,
    segmentStartedAt,
    segmentEndsAt,
    lightning,
    serverTime: time,
  };
}

export function describeWeather(weather) {
  if (!weather) return "unknown";
  const labels = {
    clear: "Clear",
    clouds: "Cloudy",
    rain: "Rain",
    snow: "Snow",
    fog: "Fog",
    wind: "Windy",
    thunder: "Thunderstorm",
  };
  return labels[weather.type] ?? weather.type;
}
