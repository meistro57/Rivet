// filename: js/environment.js
// Explicit deployment profile helpers. Live configs without an ENVIRONMENT
// field stay on the stable "live" profile; isolated test deployments set
// ENVIRONMENT: "test" and show a visible badge in the HUD.

export const DEPLOYMENT_PROFILES = Object.freeze(["live", "test", "development"]);

export function deploymentProfile(config = {}) {
  const raw = String(config?.ENVIRONMENT ?? config?.PROFILE ?? "live").trim().toLowerCase();
  const id = DEPLOYMENT_PROFILES.includes(raw) ? raw : "live";
  if (id === "test") {
    return { id, label: "Experimental Laboratory — TEST", short: "TEST", isTest: true, isLive: false };
  }
  if (id === "development") {
    return { id, label: "Development", short: "DEV", isTest: true, isLive: false };
  }
  return { id: "live", label: "Live", short: "LIVE", isTest: false, isLive: true };
}

export function environmentTitle(config = {}) {
  const profile = deploymentProfile(config);
  const name = typeof config?.TOWN_NAME === "string" && config.TOWN_NAME.trim()
    ? config.TOWN_NAME.trim()
    : "Rivet";
  return profile.isTest ? `${name} (${profile.short})` : name;
}

/**
 * Opt-in switches for features. Missing or false means off, so a new
 * deployment never turns on microphone capture, races or the cavern by accident:
 * FEATURES: { CAVERN: true, RACES: true, VOICE: true, MINING: true,
 * CINEMATIC: true, VORTEX_LAB: true, BLAST_PIT: true, TRAIL: true, ASSET_FOUNDRY: true,
 * INTERIORS: true, THEATRE: true, HIVE_VENUES: true, ARCADE: true } (THEATRE and HIVE_VENUES
 * also need INTERIORS).
 */
export const featureEnabled = (config, name) => config?.FEATURES?.[name] === true;

/** Keeps shared puzzles apart per town: a test deployment can't spoil the live one. */
export const townSalt = (config = {}) =>
  [deploymentProfile(config).id, config.DISCORD_AUTH?.ENABLED === true ? config.DISCORD_AUTH.AUDIENCE : config.APP_ID].join("|");

/** Test profiles must never silently inherit a production-looking audience. */
export function testProfileConfigProblems(config = {}) {
  const problems = [];
  const profile = deploymentProfile(config);
  if (!profile.isTest) return problems;
  if (config.ENVIRONMENT !== "test" && config.ENVIRONMENT !== "development") {
    problems.push("Set ENVIRONMENT to test or development.");
  }
  const auth = config.DISCORD_AUTH;
  if (auth?.ENABLED === true) {
    if (typeof auth.AUDIENCE !== "string" || !auth.AUDIENCE.trim()) {
      problems.push("Test Discord mode needs its own AUDIENCE.");
    }
    if (typeof auth.ISSUER !== "string" || !auth.ISSUER.trim()) {
      problems.push("Test Discord mode needs its own ISSUER.");
    }
    if (auth.AUDIENCE === "rivet-town-meistro57") {
      problems.push("Test mode must not use the live town audience.");
    }
  }
  return problems;
}
