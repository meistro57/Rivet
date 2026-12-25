// filename: js/releases.js
// Add releases newest first. The header version and the flyout share this list.
export const RELEASES = [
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
