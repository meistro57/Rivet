// filename: js/grommet-kiosk.js
// Touch-friendly Grommet's Grooves kiosk and persistent HUD mini-player.
// Renders untrusted catalog metadata with text nodes only.

import { el } from "./dom.js";
import { formatDuration } from "./hive-library.js";

export function describeMusicError(code) {
  return (
    {
      library_disabled: "The Hive library integration is disabled on this deployment.",
      library_unavailable: "The Hive library is offline or unreachable right now. Try refreshing.",
      invalid_catalog: "The Hive library returned a catalog Rivet could not read.",
      invalid_session: "Sign in with Discord again before using the live library.",
      not_configured: "The Hive library is not configured yet.",
      stream_not_allowed: "This track's media origin is not on the approved list.",
      gesture_required: "Tap Play or enable listening to unlock audio.",
      track_unavailable: "That shared track is not in the catalog currently loaded here.",
      cooldown: "Wait a moment before changing playback again.",
      unknown_track: "That track is not available in this catalog.",
      personal_mode: "Personal playback ignores shared shop controls.",
    }[code] ?? `Music unavailable (${code || "unknown error"}).`
  );
}

function artwork(release) {
  if (release.artworkUrl) {
    return el("img", {
      className: "track-art",
      src: release.artworkUrl,
      alt: "",
      loading: "lazy",
      referrerPolicy: "no-referrer",
      width: 48,
      height: 48,
    });
  }
  return el("span", { className: "track-art fallback", "aria-hidden": "true" }, "♪");
}

export function createGrommetKioskView({ music, interiorStatus = null }) {
  const notice = el("p", { className: "note banner", hidden: true });
  const status = el("p", { className: "error", role: "alert", hidden: true });
  const commandStatus = el("p", { className: "note", role: "status", hidden: true });

  const searchInput = el("input", {
    type: "search",
    placeholder: "Search titles, artists or tags",
    "aria-label": "Search Hive catalog",
    maxLength: 80,
  });
  const sortButton = el("button", { type: "button", className: "btn quiet small" }, "Newest first");
  const refreshButton = el("button", { type: "button", className: "btn quiet small" }, "Refresh");
  let sort = "newest";
  let query = "";
  let page = 1;

  const searchForm = el(
    "form",
    {
      className: "works-search",
      onsubmit: (event) => {
        event.preventDefault();
        query = searchInput.value.trim();
        page = 1;
        void music.loadCatalog({ query, page, pageSize: 8, sort }).catch(() => {});
      },
    },
    searchInput,
    el("button", { type: "submit", className: "btn small" }, "Search"),
  );

  const load = (options = {}) => {
    void music
      .loadCatalog({
        query,
        page,
        pageSize: 8,
        sort,
        force: options.force === true,
      })
      .catch(() => {});
  };

  sortButton.addEventListener("click", () => {
    sort = sort === "newest" ? "title" : "newest";
    sortButton.textContent = sort === "newest" ? "Newest first" : "Title A–Z";
    page = 1;
    load();
  });
  refreshButton.addEventListener("click", () => load({ force: true }));

  const list = el("ul", { className: "track-list", "aria-label": "Hive releases" });
  const pager = el("div", { className: "row pager" });
  const prevButton = el("button", { type: "button", className: "btn quiet small" }, "Previous");
  const nextButton = el("button", { type: "button", className: "btn quiet small" }, "Next");
  const pageLabel = el("span", { className: "note" });
  prevButton.addEventListener("click", () => {
    if (page > 1) {
      page -= 1;
      load();
    }
  });
  nextButton.addEventListener("click", () => {
    if (music.catalog && page < music.catalog.totalPages) {
      page += 1;
      load();
    }
  });
  pager.append(prevButton, pageLabel, nextButton);

  const nowTitle = el("strong", {}, "Nothing playing");
  const nowArtist = el("small", {}, "");
  const nowState = el("span", { className: "note" });
  const seek = el("input", {
    type: "range",
    min: 0,
    max: 1000,
    step: 1,
    value: 0,
    "aria-label": "Seek track",
    disabled: true,
  });
  const timeLabel = el("span", { className: "note" }, "0:00 / 0:00");
  seek.addEventListener("change", () => {
    if (!music.view().durationMs) return;
    void music.seekSeconds((Number(seek.value) / 1000) * (music.view().durationMs / 1000));
  });

  const prevTrackButton = el("button", { type: "button", className: "btn quiet small" }, "Previous");
  const playButton = el("button", { type: "button", className: "btn small" }, "Play");
  const stopButton = el("button", { type: "button", className: "btn quiet small" }, "Stop");
  const nextTrackButton = el("button", { type: "button", className: "btn quiet small" }, "Next");
  prevTrackButton.addEventListener("click", () => void music.previous());
  playButton.addEventListener("click", () => void music.togglePlay());
  stopButton.addEventListener("click", () => music.stop());
  nextTrackButton.addEventListener("click", () => void music.next());

  const volume = el("input", {
    type: "range",
    min: 0,
    max: 100,
    step: 1,
    value: 70,
    "aria-label": "Music volume",
  });
  volume.addEventListener("input", () => music.setVolume(Number(volume.value) / 100));
  const volumeLabel = el("span", { className: "note" }, "70%");

  const consent = el("input", { type: "checkbox" });
  consent.addEventListener("change", () => void music.setConsent(consent.checked));
  const shared = el("input", { type: "checkbox" });
  shared.addEventListener("change", () => music.setShared(shared.checked));

  const controls = el(
    "section",
    { className: "track-controls", "aria-label": "Music player" },
    el("div", { className: "track-now" }, nowTitle, nowArtist, nowState),
    el("label", { className: "range-row" }, el("span", {}, "Seek"), seek, timeLabel),
    el("div", { className: "row transport" }, prevTrackButton, playButton, stopButton, nextTrackButton),
    el(
      "label",
      { className: "range-row" },
      el("span", {}, "Music volume"),
      volume,
      volumeLabel,
    ),
    el(
      "div",
      { className: "toggles" },
      el("label", { className: "inline-check" }, consent, el("span", {}, "Listen near the shop speakers (opt-in)")),
      el("label", { className: "inline-check" }, shared, el("span", {}, "Share shop playback with nearby residents")),
    ),
    el("p", { className: "note" }, "Playback uses the storefront speakers at fixed world positions. Audio fades with distance and stops when you leave range or sign out."),
  );

  const root = el(
    "div",
    { className: "kiosk-body grommet" },
    interiorStatus ? el("p", { className: "note interior-status" }, interiorStatus) : null,
    notice,
    status,
    commandStatus,
    el(
      "div",
      { className: "works-toolbar" },
      searchForm,
      el("div", { className: "row" }, sortButton, refreshButton),
    ),
    list,
    pager,
    controls,
  );

  let lastCatalog = null;
  let lastTrackKey = "";

  function renderList(view) {
    list.replaceChildren();
    const releases = view.catalog?.releases ?? [];
    if (!releases.length) {
      list.append(el("li", { className: "empty" }, "No releases match right now."));
      return;
    }
    for (const release of releases) {
      const current = release.id === view.trackId;
      const button = el(
        "button",
        {
          type: "button",
          className: current && view.playing ? "btn small" : "btn quiet small",
          onclick: () => void music.playTrack(release.id),
        },
        current && view.playing ? "Playing" : "Play",
      );
      const meta = el(
        "div",
        { className: "track-meta" },
        el("strong", {}, release.title),
        el("small", {}, release.artist || "Unknown artist"),
        el(
          "div",
          { className: "tags" },
          ...release.tags.slice(0, 4).map((tag) => el("span", { className: "tag" }, tag)),
          release.silent ? el("span", { className: "tag fixture" }, "silent fixture") : null,
        ),
      );
      list.append(
        el(
          "li",
          { className: current ? "track current" : "track", "aria-current": current ? "true" : undefined },
          artwork(release),
          meta,
          el("span", { className: "duration" }, formatDuration(release.durationSeconds)),
          button,
        ),
      );
    }
  }

  function refresh(state = music.view()) {
    notice.hidden = !state.notice;
    notice.textContent = state.notice ?? "";
    status.hidden = !state.error;
    status.textContent = state.error ? describeMusicError(state.error) : "";
    commandStatus.hidden = !state.lastCommandNotice;
    commandStatus.textContent = state.lastCommandNotice
      ? describeMusicError(state.lastCommandNotice)
      : "";

    const totalPages = state.catalog?.totalPages ?? 1;
    page = Math.max(1, Math.min(totalPages, page));
    pageLabel.textContent = `${state.catalog?.page ?? 1} / ${totalPages} · ${state.catalog?.total ?? 0} release${state.catalog?.total === 1 ? "" : "s"}`;
    prevButton.disabled = (state.catalog?.page ?? 1) <= 1;
    nextButton.disabled = (state.catalog?.page ?? 1) >= totalPages;
    if (state.loading) {
      commandStatus.hidden = false;
      commandStatus.textContent = "Loading Hive catalog…";
    }

    const trackKey = `${state.catalog === lastCatalog ? "same" : "new"}|${state.trackId ?? ""}|${state.playing}`;
    if (state.catalog !== lastCatalog || trackKey !== lastTrackKey) {
      if (!searchInput.matches(":focus")) searchInput.value = state.catalog?.query ?? query;
      renderList(state);
      lastCatalog = state.catalog;
      lastTrackKey = trackKey;
    }

    nowTitle.textContent = state.track ? state.track.title : "Nothing playing";
    nowArtist.textContent = state.track
      ? `${state.track.artist || "Unknown artist"}${state.track.silent ? " · silent fixture" : ""}`
      : "";
    if (!state.trackId) nowState.textContent = "Choose a release to play.";
    else if (!state.playing) nowState.textContent = "Paused.";
    else if (!state.consent) nowState.textContent = "Enable listening to hear the shop speakers.";
    else if (state.audioError === "gesture_required") nowState.textContent = "Tap Play to unlock audio.";
    else if (state.distance > (music.config.tuning.farMetres ?? 30)) nowState.textContent = "Out of speaker range.";
    else nowState.textContent = state.shared ? "Shared shop playback." : "Personal playback.";
    seek.disabled = !state.trackId || !state.durationMs;
    seek.max = Math.max(1, state.durationMs || 1);
    seek.value = Math.min(seek.max, Math.max(0, state.positionMs || 0));
    timeLabel.textContent = `${state.positionText} / ${state.durationText}`;
    playButton.textContent = state.playing ? "Pause" : "Play";
    playButton.disabled = !state.trackId;
    stopButton.disabled = !state.trackId;
    prevTrackButton.disabled = !(state.catalog?.releases?.length);
    nextTrackButton.disabled = !(state.catalog?.releases?.length);
    volume.value = String(Math.round(state.volume * 100));
    volumeLabel.textContent = `${Math.round(state.volume * 100)}%`;
    consent.checked = state.consent;
    shared.checked = state.shared;
  }

  return { node: root, refresh, load };
}

export function createMiniPlayer({ music, onOpen }) {
  const title = el("strong", {}, "");
  const detail = el("small", {}, "");
  const toggle = el("button", { type: "button", className: "btn quiet small" }, "Pause");
  const stop = el("button", { type: "button", className: "btn quiet small" }, "Stop");
  const open = el("button", { type: "button", className: "btn quiet small" }, "Open");
  toggle.addEventListener("click", () => void music.togglePlay());
  stop.addEventListener("click", () => music.stop());
  open.addEventListener("click", () => onOpen?.());
  const root = el("div", { id: "mini-player", className: "mini-player", hidden: true, "aria-live": "polite" },
    el("div", { className: "mini-meta" }, title, detail),
    el("div", { className: "row" }, toggle, stop, open),
  );
  function refresh(state = music.view()) {
    root.hidden = !state.trackId;
    if (!state.trackId) return;
    title.textContent = state.track?.title ?? "Shop playback";
    const far = state.distance > (music.config.tuning.farMetres ?? 30);
    const stateText = !state.playing
      ? "Paused"
      : !state.consent
        ? "Join audio to listen"
        : state.audioError === "gesture_required"
          ? "Tap Play to unlock audio"
          : far
            ? "Out of range"
            : state.shared
              ? "Shop speakers"
              : "Personal";
    detail.textContent = `${state.track?.artist ?? ""} · ${stateText}`;
    toggle.textContent = state.playing ? "Pause" : "Play";
  }
  return { root, refresh };
}
