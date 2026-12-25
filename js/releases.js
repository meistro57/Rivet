// filename: js/releases.js
// Add releases newest first. The header version and the flyout share this list.
export const RELEASES = [
  {
    version: "0.3.0",
    date: "2026-12-24",
    title: "Discord bot and live presence",
    changes: [
      "Added guild-scoped Discord bot commands: /rivet enter, who, profile, and staff-only invite.",
      "Added authenticated live resident presence with heartbeats, TTL expiry, multi-tab tracking, and disconnect cleanup.",
      "Added optional role management constrained to the configured Rivet role, off by default.",
      "Prepared resident records for future AI and MCP gateways without enabling autonomous access.",
      "Added bot setup docs and idempotent guild command registration.",
    ],
  },
  {
    version: "0.2.1",
    date: "2026-12-24",
    title: "Discord resident live test",
    changes: [
      "Enabled Discord sign-in and Rivet-role admission for the live test.",
      "Pinned the authentication service's public issuer key.",
      "Legacy invite access is disabled while Discord mode is enabled.",
      "Test service uses a temporary HTTPS tunnel; live guild verification is underway.",
    ],
  },
  {
    version: "0.2.0",
    date: "2026-12-24",
    title: "Discord foundations",
    changes: [
      "Added the version button and in-town changelog.",
      "Added the optional Discord sign-in and Rivet-role admission service.",
      "Added signed resident credentials, peer authentication, and credential renewal.",
      "Kept standalone invitations as the default while Discord deployment is tested.",
      "Refreshed project branding, documentation, and setup guidance.",
    ],
  },
  {
    version: "0.1.0",
    date: null,
    title: "The original town",
    changes: [
      "Explorable 3D town, elevated train, rooftops, creek, and hills.",
      "Peer-to-peer invitations, chat, emotes, map, and shared football.",
      "28 collectible golden rivets, golden hard hat, shared day/night cycle, and seasonal weather.",
    ],
  },
];
export const APP_VERSION = RELEASES[0].version;
