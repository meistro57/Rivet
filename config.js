// filename: config.js
// The town's setup sheet. This is the only file you need to edit.

export default {
  // Name shown on the ticket and in the browser tab.
  TOWN_NAME: "Rivet",

  // The founder's public key. Leave empty until you have claimed the town in
  // the browser; the game then gives you the line to paste here. Once it is
  // set, only invites that trace back to you are accepted on this site.
  FOUNDER: "",

  // Keeps your town's matchmaking apart from everyone else's.
  // Anything unique works. Changing it later splits old and new visitors.
  APP_ID: "rivet-town-meistro57",

  // How many hand-offs an invite chain can have. You are generation 0, people
  // you invite are 1, people they invite are 2, and so on. Links get longer
  // with each generation; 6 keeps them under Discord's 2,000 characters.
  MAX_GENERATIONS: 6,

  // Days before an unused invite expires.
  INVITE_DAYS: 14,

  // Every player connects to every other player, so upload bandwidth sets the
  // ceiling. 16 is a sensible limit for home connections.
  MAX_PLAYERS: 16,

  // Optional. Some phone networks and office firewalls block direct
  // connections, and those players need a TURN server. Example:
  // [{ urls: "turn:your.server:3478", username: "user", credential: "pass" }]
  // Anything written here is public.
  TURN_SERVERS: [],

  // Optional. Your own Nostr relays for matchmaking. Empty uses public ones.
  RELAYS: [],

  // Optional Discord resident mode. Leave ENABLED false to keep the standalone
  // founder/invite town. When true, admission requires a verified Discord login
  // from your self-hosted Rivet auth service (see docs/discord-auth.md).
  // Everything here is public; never put room passwords or signing secrets here.
  DISCORD_AUTH: {
    ENABLED: true, // Temporary Discord-only live test; disable to roll back.
    AUTH_BASE_URL: "https://holiday-artificial-meters-quantum.trycloudflare.com", // e.g. "https://auth.example.com"
    ISSUER: "https://holiday-artificial-meters-quantum.trycloudflare.com", // expected credential issuer, e.g. "https://auth.example.com"
    AUDIENCE: "rivet-town-meistro57", // expected town audience (matches auth TOWN_AUDIENCE)
    ISSUER_KEY_ID: "rivet-2026-01", // pinned signing key id
    ISSUER_PUBLIC_KEY: "_-LtdIKdIE26jWrqVl5t5T9_ndDQ_3jAL0-MoGNCq7s", // pinned raw Ed25519 public key (base64url)
    RETURN_URL: "https://meistro57.github.io/Rivet/", // exact public URL of this page, registered with the auth service
  },

  // Owner-approved v0.7.0 live features. Voice still requires each player's opt-in.
  WORLD: { ENABLED: true },
  FEATURES: {
    CAVERN: true,
    RACES: true,
    VOICE: true,
    CINEMATIC: true,
    VORTEX_LAB: true,
    BLAST_PIT: true,
    TRAIL: true,
    ASSET_FOUNDRY: true,
    INTERIORS: true,
    THEATRE: true,
    MINING: true,
    HIVE_VENUES: true,
    PUBLIC_WORKS: true,
    ARCADE: true,
  },
};
