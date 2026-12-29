// filename: config.test.example.js
// Example configuration for the isolated Experimental Laboratory test town.
// Copy this file to the test deployment's own static root as config.js.
// The live town's config.js is intentionally untouched and must keep its own
// values. Never place secrets, tokens, room passwords or private keys here.

export default {
  // Shows the TEST badge in the HUD and labels the test deployment.
  ENVIRONMENT: "test",
  TOWN_NAME: "Rivet Experimental Laboratory",

  // Test Discord mode has its own founder/audience/matchmaking identity.
  // No live invites are accepted on this site.
  FOUNDER: "",
  APP_ID: "rivet-experimental-lab-meistro57",

  MAX_GENERATIONS: 6,
  INVITE_DAYS: 14,
  MAX_PLAYERS: 16,
  TURN_SERVERS: [],
  RELAYS: [],

  // Separate test auth service deployment, test Discord application/guild and
  // test Rivet role. Replace every placeholder with operator-supplied test
  // values; never point a test build at the live auth service.
  DISCORD_AUTH: {
    ENABLED: true,
    AUTH_BASE_URL: "https://auth-test.example.com",
    ISSUER: "https://auth-test.example.com",
    AUDIENCE: "rivet-experimental-lab-meistro57",
    ISSUER_KEY_ID: "rivet-test-2026-01",
    ISSUER_PUBLIC_KEY: "REPLACE_WITH_TEST_ISSUER_PUBLIC_KEY",
    RETURN_URL: "https://test-town.example.com/",
  },

  // Grommet's Grooves. Leave disabled until the owner/Grommet supplies the
  // approved Hive catalog adapter URL and media origins. Disabled shows the
  // clearly marked silent fixture catalog.
  HIVE_LIBRARY: {
    ENABLED: false,
    MEDIA_ORIGINS: [],
    NEAR_METRES: 3,
    FAR_METRES: 30,
    UNLOAD_METRES: 38,
    VOLUME: 0.7,
  },

  // Rivet Works. Leave disabled for draft-only kiosk mode until a test-scoped
  // server-side GitHub credential is configured.
  WORKS: {
    ENABLED: false,
  },

  // Mission 05 durable world memory (profiles, journal, shared weather, test
  // plot and authored surprise scenario). The server must also set
  // WORLD_STATE_ENABLED=true and WORLD_STATE_FILE outside the static web root.
  WORLD: {
    ENABLED: true,
  },

  // Opt-in features. Off unless enabled (the test town enables them). MINING also
  // needs CAVERN, WORLD above, and WORLD_MINING_ENABLED=true on the service.
  // Live promotion additionally needs the separate WORLD_ALLOW_LIVE_MINING=true
  // service switch (off by default, does not enable construction/scenarios).
  FEATURES: {
    CAVERN: true,
    CINEMATIC: true, // offers the Classic/Cinematic switch; Classic stays the default
    MINING: true,
    RACES: true,
    VOICE: true,
    VORTEX_LAB: true, // Ohm's Vortex Lab, beyond the north-west corner
    BLAST_PIT: true, // also needs WORLD above and WORLD_BLAST_PIT_ENABLED=true on the service
    TRAIL: true, // Whispering Creek Trail, beyond the east bridge
    ASSET_FOUNDRY: true, // opt-in Asset Foundry demonstration area and glTF/LOD streaming
    INTERIORS: true, // walkable shop interiors, starting with Grommet's Grooves
    THEATRE: true, // The Mechanical Theatre (also needs INTERIORS); mock ChatBridge show only
    HIVE_VENUES: true, // Grommet's counter private conversation (also needs INTERIORS and service HIVE_VENUES_ENABLED=true)
    PUBLIC_WORKS: true, // Cooperative Public Works (also needs WORLD above and service WORLD_PUBLIC_WORKS_ENABLED=true)
    ARCADE: true, // Meistro's Circus Arcade; configurable external HTTPS game launcher & meetup lounge
  },

  // Meistro's Circus Arcade catalog settings. Leave ALLOWLIST_ORIGINS empty and
  // PROJECT963_ENABLED false until operator approval and creator permission are
  // confirmed; empty mode shows original local placeholders only.
  ARCADE: {
    ALLOWLIST_ORIGINS: [],
    PROJECT963_ENABLED: false,
    MEETUP_NOTICE: "",
    CATALOG: [],
  },
};
