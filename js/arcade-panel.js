// filename: js/arcade-panel.js
// Touch-friendly accessible modal for Meistro's Circus Arcade (issue #62):
// configurable game catalog with strict HTTPS allowlist & explicit external
// tab notice, local multiplayer Meetup Lounge board, and optional friendly
// arcade challenges. All dynamic strings become DOM text nodes only.

import { el } from "./dom.js";
import {
  ARCADE,
  ARCADE_FLOOR_ZONES,
  ARCADE_STATIONS,
  NEON_PADS,
  buildMeetHereMessage,
  createNeonChallenge,
  prepareExternalLaunch,
} from "./arcade-core.js";

// Avoid redundant writes to live regions or focused controls on timer refresh.
const setChanged = (node, prop, value) => {
  if (node[prop] !== value) node[prop] = value;
};

const TABS = Object.freeze([
  Object.freeze({ id: "catalog", label: "Game Catalog" }),
  Object.freeze({ id: "meetup", label: "Meetup Lounge" }),
  Object.freeze({ id: "challenges", label: "Challenges" }),
]);

export function createArcadePanel({
  catalog,
  initialStation = "all",
  initialTab = "catalog",
  getMeetup = () => ({ count: 0, names: [], notice: catalog?.meetupNotice ?? "" }),
  getProgress = () => ({ bestSequence: 0, visitedZones: [], loungeWaved: false }),
  getReturnStatus = () => null,
  calm = () => false,
  onLaunch = () => ({ ok: false, reason: "blocked" }),
  onMeetHere = () => ({ ok: false, reason: "unavailable" }),
  onShareScore = () => ({ ok: false, reason: "unavailable" }),
  onSaveBest = () => {},
  onPadTone = () => {},
  onSound = () => {},
} = {}) {
  const safeCatalog = catalog ?? { games: [], allowlistOrigins: [], launchableCount: 0, placeholderCount: 0, meetupNotice: "" };
  let activeTab = TABS.some((t) => t.id === initialTab) ? initialTab : "catalog";
  let activeStation = ARCADE_STATIONS.some((s) => s.id === initialStation) ? initialStation : "all";
  let selectedId = null;
  let launchFeedback = null;
  let meetupFeedback = null;
  let challengeFeedback = null;
  let playingPattern = false;
  let litPad = -1;
  let lastOffline = null;
  let lastMeetupKey = "";
  let lastTourKey = "";
  const timers = [];

  const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;

  const challenge = createNeonChallenge(6201 + (Date.now() % 97));
  let challengeState = challenge.snapshot();

  const clearTimers = () => {
    while (timers.length) clearTimeout(timers.pop());
  };

  // ---------- Header & return banner ----------
  const returnBanner = el("div", { className: "arcade-return", role: "status", hidden: true });
  const safetyNote = el(
    "p",
    { className: "arcade-safety", role: "note" },
    "Approved external games open in a separate browser tab (no iframes). Your Rivet session stays preserved here — no credentials, automatic external requests or tracking are sent.",
  );

  // ---------- Tab navigation ----------
  const tabButtons = TABS.map((tab) => {
    const btn = el(
      "button",
      {
        type: "button",
        className: "arcade-tab",
        role: "tab",
        "aria-selected": String(tab.id === activeTab),
        onclick: () => {
          activeTab = tab.id;
          onSound("arcadeBlip");
          render();
        },
      },
      tab.label,
    );
    return { id: tab.id, btn };
  });
  const tabBar = el("div", { className: "arcade-tabs", role: "tablist", "aria-label": "Arcade sections" }, ...tabButtons.map((t) => t.btn));

  // ---------- Catalog view ----------
  const stationButtons = ARCADE_STATIONS.map((st) => {
    const btn = el(
      "button",
      {
        type: "button",
        className: "arcade-chip",
        "aria-pressed": String(st.id === activeStation),
        onclick: () => {
          activeStation = st.id;
          launchFeedback = null;
          onSound("arcadeBlip");
          renderCatalog();
        },
      },
      st.short,
    );
    return { id: st.id, btn };
  });
  const stationBar = el("div", { className: "arcade-chips", role: "group", "aria-label": "Cabinet banks" }, ...stationButtons.map((s) => s.btn));
  const catalogSummary = el("p", { className: "note arcade-summary" });
  const gameList = el("div", { className: "arcade-games", role: "list" });
  const gameDetail = el("section", { className: "arcade-detail", "aria-live": "polite" });
  const catalogSection = el("div", { className: "arcade-section" }, stationBar, catalogSummary, gameList, gameDetail);

  function filteredGames() {
    if (activeStation === "all") return safeCatalog.games;
    return safeCatalog.games.filter((g) => g.station === activeStation);
  }

  function renderCatalog() {
    lastOffline = isOffline();
    for (const s of stationButtons) s.btn.setAttribute("aria-pressed", String(s.id === activeStation));
    const list = filteredGames();
    if (!selectedId || !list.some((g) => g.id === selectedId)) selectedId = list[0]?.id ?? null;

    catalogSummary.textContent = safeCatalog.launchableCount > 0
      ? `${safeCatalog.launchableCount} operator-approved HTTPS game${safeCatalog.launchableCount === 1 ? "" : "s"} ready · ${safeCatalog.placeholderCount} local placeholder${safeCatalog.placeholderCount === 1 ? "" : "s"}.`
      : `Showing ${list.length} local showcase entr${list.length === 1 ? "y" : "ies"}. External games activate only after operator allowlist approval and creator permission.`;

    gameList.replaceChildren(
      ...list.map((game) => {
        const selected = game.id === selectedId;
        const badgeClass = game.launchable ? "ready" : game.isPlaceholder ? "placeholder" : "locked";
        const card = el(
          "button",
          {
            type: "button",
            className: `arcade-card${selected ? " selected" : ""}`,
            "aria-pressed": String(selected),
            onclick: () => {
              selectedId = game.id;
              launchFeedback = null;
              onSound("arcadeBlip");
              renderCatalog();
            },
          },
          el("span", { className: "arcade-card-top" },
            el("strong", {}, game.title),
            el("span", { className: `arcade-badge ${badgeClass}` }, game.statusLabel),
          ),
          el("span", { className: "arcade-card-sub" }, game.subtitle),
          el("span", { className: "arcade-card-meta" }, `${game.category} · ${game.modes.join(" / ")}`),
        );
        return el("div", { role: "listitem" }, card);
      }),
    );

    const game = list.find((g) => g.id === selectedId) ?? null;
    if (!game) {
      gameDetail.replaceChildren(el("p", { className: "note" }, "No games listed in this cabinet bank yet."));
      return;
    }

    const plan = prepareExternalLaunch(game, safeCatalog.allowlistOrigins);
    const modePills = el("div", { className: "arcade-modes" }, ...game.modes.map((m) => el("span", { className: "arcade-pill" }, m)));
    const nodes = [
      el("div", { className: "arcade-detail-head" },
        el("h3", {}, game.title),
        el("span", { className: `arcade-badge ${game.launchable ? "ready" : game.isPlaceholder ? "placeholder" : "locked"}` }, game.statusLabel),
      ),
      el("p", { className: "arcade-credit" }, `Creator / Source: ${game.creator}`),
      modePills,
      el("p", { className: "arcade-instructions" }, game.instructions),
    ];

    if (plan.ok) {
      const offline = isOffline();
      const launchBtn = el(
        "button",
        {
          type: "button",
          className: "btn primary arcade-launch-btn",
          disabled: offline,
          onclick: () => {
            if (isOffline()) {
              launchFeedback = { error: true, text: "You appear to be offline. Reconnect to open this external HTTPS game; your Rivet tab remains safe." };
              renderCatalog();
              return;
            }
            const res = onLaunch(plan, game);
            if (res?.ok) {
              onSound("arcadeLaunch");
              launchFeedback = {
                error: false,
                text: `Requested a separate tab for ${plan.host}. If it did not appear, check your browser’s popup settings. Switch back here anytime.`,
              };
            } else {
              onSound("arcadeMiss");
              launchFeedback = {
                error: true,
                text: res?.message || "Your browser blocked the new tab or the destination was unavailable. Allow pop-ups for this site and try again.",
              };
            }
            renderReturnBanner();
            renderCatalog();
          },
        },
        offline ? "Offline — External Launch Paused" : `Open ${plan.host} in New Tab ↗`,
      );
      nodes.push(
        el("div", { className: "arcade-dest" },
          el("span", { className: "arcade-dest-label" }, "Approved HTTPS destination:"),
          el("code", { className: "arcade-dest-url" }, plan.url),
        ),
        el("p", { className: "arcade-launch-notice" }, plan.notice),
        el("div", { className: "arcade-actions" }, launchBtn),
      );
    } else {
      nodes.push(
        el("p", { className: "arcade-unavailable", role: "note" }, plan.notice),
      );
    }

    if (launchFeedback) {
      nodes.push(
        el("p", { className: launchFeedback.error ? "arcade-feedback error" : "arcade-feedback ok", role: "status" }, launchFeedback.text),
      );
    }

    gameDetail.replaceChildren(...nodes);
  }

  // ---------- Meetup Lounge view ----------
  const meetupNotice = el("p", { className: "arcade-noticeboard" });
  const meetupRoster = el("div", { className: "arcade-roster" });
  const meetupInput = el("input", {
    type: "text",
    className: "arcade-note-input",
    maxLength: 70,
    placeholder: "Optional note (e.g. Pinball or Co-op at 8pm)",
    "aria-label": "Optional meetup note",
  });
  const meetupStatus = el("p", { className: "arcade-feedback", role: "status", hidden: true });
  const meetBtn = el(
    "button",
    {
      type: "button",
      className: "btn primary arcade-touch-btn",
      onclick: () => {
        const message = buildMeetHereMessage(meetupInput.value);
        const res = onMeetHere(message);
        if (res?.ok) {
          onSound("arcadeChime");
          meetupInput.value = "";
          meetupFeedback = { error: false, text: "Posted your optional Meet Here message to public town chat." };
        } else {
          meetupFeedback = { error: true, text: res?.message || "Please wait a moment before posting another Meet Here note." };
        }
        renderMeetup();
      },
    },
    "Post \"Meet Here\" in Town Chat",
  );
  const copyLinkBtn = el(
    "button",
    {
      type: "button",
      className: "btn arcade-touch-btn",
      onclick: async () => {
        const link = typeof location !== "undefined" ? `${location.origin}${location.pathname}#poi=${ARCADE.id}` : `#poi=${ARCADE.id}`;
        try {
          if (navigator?.clipboard?.writeText) {
            await navigator.clipboard.writeText(link);
            onSound("arcadeBlip");
            meetupFeedback = { error: false, text: `Copied arcade waypoint link: ${link}` };
          } else {
            meetupFeedback = { error: false, text: `Share this arcade waypoint: ${link}` };
          }
        } catch {
          meetupFeedback = { error: false, text: `Share this arcade waypoint: ${link}` };
        }
        renderMeetup();
      },
    },
    "Copy Arcade Waypoint Link",
  );
  const meetupSection = el(
    "div",
    { className: "arcade-section" },
    el("h3", {}, "Arcade Noticeboard"),
    meetupNotice,
    el("h3", {}, "Meetup Lounge"),
    meetupRoster,
    el("label", { className: "arcade-field" },
      el("span", {}, "Optional public \"Meet Here\" prompt (never forced, never exposes private presence):"),
      meetupInput,
    ),
    el("div", { className: "arcade-actions" }, meetBtn, copyLinkBtn),
    meetupStatus,
    el("div", { className: "arcade-return-guide" },
      el("strong", {}, "Return-to-Town Guidance"),
      el("p", {}, "When playing an external game in another tab, leave this Rivet tab open. Close or switch away from the game tab to step right back into the Arcade Lounge without signing in again."),
    ),
  );

  function renderMeetup(force = true) {
    const info = getMeetup();
    const noticeText = info.notice || safeCatalog.meetupNotice;
    const key = JSON.stringify([info.count, info.names, noticeText]);
    if (force || key !== lastMeetupKey) {
      lastMeetupKey = key;
      meetupNotice.textContent = noticeText;
      if (info.names.length) {
        meetupRoster.replaceChildren(
          el("p", { className: "note" }, `${info.count} verified resident${info.count === 1 ? "" : "s"} visible inside the arcade right now:`),
          el("div", { className: "arcade-modes" }, ...info.names.map((n) => el("span", { className: "arcade-pill" }, n))),
        );
      } else {
        meetupRoster.replaceChildren(
          el("p", { className: "note" }, "You're holding down the Neon Lounge. Take a seat on a lounge stool or share an optional Meet Here note."),
        );
      }
    }
    if (meetupFeedback) {
      setChanged(meetupStatus, "hidden", false);
      setChanged(meetupStatus, "className", meetupFeedback.error ? "arcade-feedback error" : "arcade-feedback ok");
      setChanged(meetupStatus, "textContent", meetupFeedback.text);
    } else {
      setChanged(meetupStatus, "hidden", true);
    }
  }

  // ---------- Optional Friendly Challenges view ----------
  const challengeStatus = el("p", { className: "arcade-status", role: "status" });
  const patternCue = el("p", { className: "arcade-pattern-cue", "aria-live": "polite" });
  const padButtons = NEON_PADS.map((pad) => {
    const btn = el(
      "button",
      {
        type: "button",
        className: "arcade-pad",
        style: `--pad-color:${pad.color}`,
        onclick: () => handlePadPress(pad.id),
      },
      el("span", { className: "arcade-pad-num" }, String(pad.id + 1)),
      el("strong", {}, pad.name),
    );
    return { pad, btn };
  });
  const padGrid = el("div", { className: "arcade-pads", role: "group", "aria-label": "Neon Sequence pads" }, ...padButtons.map((p) => p.btn));
  const startChallengeBtn = el(
    "button",
    {
      type: "button",
      className: "btn primary arcade-touch-btn",
      onclick: () => startSequence(),
    },
    "Start Neon Sequence Sprint",
  );
  const shareScoreBtn = el(
    "button",
    {
      type: "button",
      className: "btn arcade-touch-btn",
      onclick: () => {
        const best = Math.max(challengeState.best, getProgress().bestSequence ?? 0);
        const res = onShareScore(best);
        challengeFeedback = res?.ok
          ? { error: false, text: `Shared your friendly Neon Sequence best (${best}) in town chat.` }
          : { error: true, text: res?.message || "Wait a moment before sharing again." };
        renderChallenges();
      },
    },
    "Share Best in Town Chat",
  );
  const challengeMsg = el("p", { className: "arcade-feedback", role: "status", hidden: true });
  const tourList = el("ul", { className: "arcade-tour" });

  const challengesSection = el(
    "div",
    { className: "arcade-section" },
    el("p", { className: "note" }, "Optional friendly challenges — local to Rivet with no external accounts, tracking or leaderboards."),
    el("h3", {}, "1. Neon Sequence Sprint"),
    challengeStatus,
    patternCue,
    padGrid,
    el("div", { className: "arcade-actions" }, startChallengeBtn, shareScoreBtn),
    challengeMsg,
    el("h3", {}, "2. Arcade Floor Tour & Lounge Wave"),
    tourList,
  );

  function showPattern(sequence) {
    clearTimers();
    playingPattern = true;
    litPad = -1;
    const isCalm = calm();
    const stepMs = isCalm ? 780 : 520;
    const names = sequence.map((id) => NEON_PADS[id]?.name ?? String(id + 1)).join(" → ");
    patternCue.textContent = isCalm
      ? `Sequence (reduced motion): ${names}`
      : `Watch the neon sequence (${sequence.length} pads)…`;
    renderPadStates();
    if (isCalm) {
      timers.push(setTimeout(() => {
        playingPattern = false;
        litPad = -1;
        renderPadStates();
      }, 320));
      return;
    }
    sequence.forEach((padId, index) => {
      timers.push(setTimeout(() => {
        litPad = padId;
        onPadTone(NEON_PADS[padId]?.freq ?? 523.25);
        renderPadStates();
      }, 240 + index * stepMs));
      timers.push(setTimeout(() => {
        litPad = -1;
        renderPadStates();
      }, 240 + index * stepMs + 280));
    });
    timers.push(setTimeout(() => {
      playingPattern = false;
      litPad = -1;
      patternCue.textContent = `Your turn! Repeat the ${sequence.length}-pad sequence.`;
      renderPadStates();
    }, 300 + sequence.length * stepMs));
  }

  function startSequence() {
    const savedBest = getProgress().bestSequence ?? 0;
    challengeFeedback = null;
    challengeState = challenge.start(savedBest);
    onSound("arcadeBlip");
    renderChallenges();
    showPattern(challengeState.sequence);
  }

  function handlePadPress(padId) {
    if (playingPattern || challengeState.status !== "ready") return;
    onPadTone(NEON_PADS[padId]?.freq ?? 523.25);
    litPad = padId;
    renderPadStates();
    timers.push(setTimeout(() => {
      litPad = -1;
      renderPadStates();
    }, 180));
    const result = challenge.press(padId);
    challengeState = result.state;
    if (result.outcome === "round_clear") {
      onSound("arcadeChime");
      onSaveBest(challengeState.best);
      challengeFeedback = { error: false, text: `Round cleared! Streak: ${challengeState.score}. Next sequence coming up…` };
      renderChallenges();
      timers.push(setTimeout(() => showPattern(challengeState.sequence), 500));
    } else if (result.outcome === "miss") {
      onSound("arcadeMiss");
      const expectedName = NEON_PADS[result.expected]?.name ?? "";
      challengeFeedback = { error: true, text: `Missed! Next pad was ${expectedName}. Final streak: ${challengeState.score}.` };
      patternCue.textContent = "Press Start to try another round.";
      renderChallenges();
    } else {
      patternCue.textContent = `Nice! ${challengeState.cursor} of ${challengeState.sequence.length} matched…`;
      renderChallenges();
    }
  }

  function renderPadStates() {
    for (const item of padButtons) {
      item.btn.classList.toggle("lit", item.pad.id === litPad);
      setChanged(item.btn, "disabled", playingPattern || challengeState.status !== "ready");
    }
  }

  function renderChallenges(force = true) {
    const progress = getProgress();
    const best = Math.max(challengeState.best, progress.bestSequence ?? 0);
    setChanged(challengeStatus, "textContent", challengeState.status === "ready"
      ? `Round ${challengeState.round} · Streak ${challengeState.score} · Personal best ${best}`
      : `Personal best streak: ${best}`);
    if (challengeState.status === "idle") {
      setChanged(patternCue, "textContent", "Press Start to light up a 4-pad retro neon pattern.");
    }
    setChanged(startChallengeBtn, "textContent", challengeState.status === "ready" ? "Restart Sprint" : "Start Neon Sequence Sprint");
    setChanged(shareScoreBtn, "disabled", best <= 0);
    renderPadStates();

    if (challengeFeedback) {
      setChanged(challengeMsg, "hidden", false);
      setChanged(challengeMsg, "className", challengeFeedback.error ? "arcade-feedback error" : "arcade-feedback ok");
      setChanged(challengeMsg, "textContent", challengeFeedback.text);
    } else {
      setChanged(challengeMsg, "hidden", true);
    }

    const visited = new Set(progress.visitedZones ?? []);
    const tourKey = `${ARCADE_FLOOR_ZONES.map((z) => (visited.has(z.id) ? "1" : "0")).join("")}:${progress.loungeWaved ? "1" : "0"}`;
    if (force || tourKey !== lastTourKey) {
      lastTourKey = tourKey;
      const items = ARCADE_FLOOR_ZONES.map((zone) => {
        const done = visited.has(zone.id);
        return el("li", { className: done ? "done" : "" }, `${done ? "✓" : "○"} Visit ${zone.name}`);
      });
      items.push(
        el("li", { className: progress.loungeWaved ? "done" : "" }, `${progress.loungeWaved ? "✓" : "○"} Wave (1 / Emote) in the Meetup Lounge`),
      );
      tourList.replaceChildren(...items);
    }
  }

  // ---------- Root assembly ----------
  const root = el(
    "div",
    { className: "arcade-panel" },
    returnBanner,
    safetyNote,
    tabBar,
    catalogSection,
    meetupSection,
    challengesSection,
  );

  function renderReturnBanner() {
    const ret = getReturnStatus();
    if (ret?.returned) {
      setChanged(returnBanner, "hidden", false);
      setChanged(returnBanner, "textContent", `Back in Meistro’s Circus Arcade. Your Rivet session is active.`);
    } else if (ret && !ret.returned) {
      setChanged(returnBanner, "hidden", false);
      setChanged(returnBanner, "textContent", `External tab requested (${ret.host}). Rivet stays here; check popup settings if no tab appeared.`);
    } else {
      setChanged(returnBanner, "hidden", true);
    }
  }

  function render() {
    renderReturnBanner();
    for (const t of tabButtons) t.btn.setAttribute("aria-selected", String(t.id === activeTab));
    catalogSection.hidden = activeTab !== "catalog";
    meetupSection.hidden = activeTab !== "meetup";
    challengesSection.hidden = activeTab !== "challenges";
    if (activeTab === "catalog") renderCatalog();
    else if (activeTab === "meetup") renderMeetup();
    else renderChallenges();
  }

  function refresh() {
    renderReturnBanner();
    if (activeTab === "catalog") {
      if (isOffline() !== lastOffline) renderCatalog();
    } else if (activeTab === "meetup") {
      renderMeetup(false);
    } else {
      renderChallenges(false);
    }
  }

  render();

  return {
    node: root,
    refresh,
    dispose() {
      clearTimers();
    },
  };
}
