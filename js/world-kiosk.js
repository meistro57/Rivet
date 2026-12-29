// filename: js/world-kiosk.js
// Town Hall (noticeboard, consented feedback journal, resident profile privacy)
// and Experimental Test Plot (approved modular construction preview/place/
// remove/undo) kiosk views, plus the hidden-cavern discovery view. All text is
// rendered through XSS-safe text nodes.

import { el } from "./dom.js";
import { weatherSummary } from "./weather.js";
import { cellLabel, CONSTRUCTION_PLOT, primitiveBox } from "./plot.js";
import { SCENARIO_CARTRIDGE } from "./scenario-client.js";

export function describeWorldError(code) {
  return (
    {
      world_disabled: "Durable town memory is disabled on this deployment.",
      live_world_mutations_disabled: "Construction and surprise scenarios are disabled on the live profile.",
      live_mining_disabled: "Mining is disabled on the live profile until the owner commissions it.",
      service_offline: "Can't reach the town service. Nothing was changed.",
      invalid_session: "Your resident session needs renewal. Sign in again.",
      credential_expired: "Your resident credential expired. Sign in again.",
      rate_limited: "Too many actions right now. Wait a moment and try again.",
      cell_occupied: "That cell already has an object.",
      plot_full: "The test plot has reached its object limit.",
      invalid_primitive: "Choose a piece from the approved kit.",
      invalid_cell: "Choose a cell inside the test plot grid.",
      invalid_rotation: "Rotation must be 0, 90, 180 or 270 degrees.",
      nothing_to_undo: "You have no placement or removal left to undo.",
      not_owner: "You can only remove objects you placed.",
      invalid_journal_text: "Write at least a couple of characters.",
      invalid_category: "Choose a feedback category.",
      journal_not_found: "That journal entry was not found.",
      scenario_not_active: "The cavern scenario is paused or finished.",
      scenario_not_discovered: "Find and inspect the hidden hatch first.",
      nothing_to_rollback: "There is nothing to roll back.",
      not_configured: "Town memory is not configured for this deployment.",
      invalid_look: "Your look could not be saved.",
      invalid_rivets: "Your collectible progress could not be saved.",
      mining_disabled: "The mine is shut: the town service hasn't switched mining on.",
      mine_cooldown: "Catch your breath between swings.",
      mine_day_done: "That's your digging done for today. Fresh arms at midnight UTC.",
      vein_changed: "Someone finished that vein first.",
      vein_resting: "That vein is worked out for now. It will grow back.",
      seal_closed: "The rock seal has closed again, so nothing in here will budge.",
      seal_busy: "Someone else lit that one first. You keep your dynamite.",
      seal_changed: "That seal has changed. Have another look.",
      no_dynamite: "You need a stick of dynamite from the supply stall.",
      bag_full: "Your bag is too full for that. Trade something at the supply stall.",
      drop_gone: "That pile is gone.",
      drop_not_ready: "Let the dust settle first.",
      token_limit: "You can't carry any more dynamite. Sensible, really.",
      cannot_afford: "You don't have enough for that trade yet.",
      stale_action: "Your bag changed in another tab. Try that again.",
      pit_disabled: "The pit is shut: the town service hasn't switched blasting on.",
      live_pit_disabled: "The pit is shut on the live town until the owner opens it.",
      pit_cooldown: "Finding another stick. Give it a second.",
      pit_worked_out: "Nothing left to blow up. Refill the pit to start again.",
      pit_crowded: "That's plenty of fuses for now. Let some go off.",
      pit_changed: "Someone refilled the pit just then. Take another look.",
      pit_already_full: "It's as full as it gets.",
      pit_live: "Not while there's a fuse burning.",
      pit_busy: "Someone's still digging. Give them a few seconds.",
      outside_pit: "Keep it inside the railing.",
      public_works_disabled: "Cooperative Public Works is shut: the town service hasn't switched it on.",
      live_public_works_disabled: "Cooperative Public Works is shut on the live town until the owner opens it.",
      insufficient_inventory: "You don't have that much mined material in your bag. Mine more in the cavern first.",
      material_not_needed: "The project doesn't need any more of that material yet.",
      over_delivery: "That would deliver more than the project still needs.",
      unknown_project: "That public works project is not registered.",
      invalid_material: "Choose a mined material from the cavern.",
      invalid_amount: "Deliver a whole number from 1 to 20.",
      rollback_conflict: "New materials were delivered after that reset, so rollback was refused to avoid losing them.",
      invalid_idempotency_key: "That action could not be prepared; try again.",
    }[code] ?? `World action failed (${code || "unknown error"}).`
  );
}

function safeJson(value) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return "{}";
  }
}

export function createTownHallView({
  worldClient,
  getLocalSave,
  persist,
  appVersion,
  onSurpriseOptOutChange = () => {},
  onClose = () => {},
}) {
  const banner = el("p", { className: "note banner" });
  if (worldClient?.enabled) {
    banner.textContent =
      "Private-by-default resident controls. Only explicit feedback you submit is stored; chat, Discord messages, voice and DMs are never archived.";
  } else {
    banner.textContent =
      "Durable town memory is inactive on this deployment. Noticeboard, profile sync and feedback storage are unavailable.";
  }

  const tabs = el("div", { className: "kiosk-tabs", role: "tablist", "aria-label": "Town Hall sections" });
  const tabDefs = [
    ["noticeboard", "Noticeboard"],
    ["feedback", "Feedback journal"],
    ["profile", "Profile & privacy"],
  ];
  const panes = new Map();
  let activeTab = "noticeboard";
  const tabButtons = new Map();
  for (const [id, label] of tabDefs) {
    const button = el("button", { type: "button", role: "tab", className: "btn quiet small" }, label);
    button.addEventListener("click", () => selectTab(id));
    tabButtons.set(id, button);
    tabs.append(button);
    const pane = el("section", { className: "works-pane", role: "tabpanel", "aria-label": label, hidden: true });
    panes.set(id, pane);
  }
  function selectTab(id) {
    activeTab = id;
    for (const [key, pane] of panes) pane.hidden = key !== id;
    for (const [key, button] of tabButtons) {
      button.setAttribute("aria-selected", String(key === id));
      button.className = key === id ? "btn small" : "btn quiet small";
    }
  }

  // Noticeboard
  const weatherLine = el("p", { className: "note" });
  const noticeList = el("ul", { className: "issue-list" });
  const noticeNote = el("p", { className: "note" }, "Approved fictional world events only. Private feedback is never shown here.");
  panes.get("noticeboard").append(weatherLine, noticeList, noticeNote);

  // Feedback journal
  let category = "idea";
  const categoryButtons = ["bug", "idea", "question"].map((value) => {
    const labels = { bug: "Bug", idea: "Idea", question: "Question" };
    const button = el(
      "button",
      {
        type: "button",
        "aria-pressed": String(value === category),
        onclick: () => {
          category = value;
          for (const item of categoryButtons) item.setAttribute("aria-pressed", String(item === button));
        },
      },
      labels[value],
    );
    return button;
  });
  const journalText = el("textarea", {
    maxLength: 1000,
    placeholder: "Share a suggestion, bug report or question for the development team",
  });
  const journalContext = el("input", {
    type: "text",
    maxLength: 300,
    placeholder: "Optional context (location, activity, version)",
    autocomplete: "off",
  });
  const consentCheck = el("input", { type: "checkbox" });
  const journalSubmit = el("button", { type: "button", className: "btn" }, "Submit private feedback");
  const journalStatus = el("p", { className: "note", role: "status" });
  const journalError = el("p", { className: "error", role: "alert", hidden: true });
  const journalList = el("ul", { className: "issue-list" });
  let journalBusy = false;

  async function submitJournal() {
    if (journalBusy) return;
    if (!consentCheck.checked) {
      journalError.textContent = "Check the consent box before storing feedback.";
      journalError.hidden = false;
      return;
    }
    const text = journalText.value.trim();
    if (text.length < 2) {
      journalError.textContent = "Write a little more before submitting.";
      journalError.hidden = false;
      return;
    }
    journalBusy = true;
    journalSubmit.disabled = true;
    journalError.hidden = true;
    try {
      await worldClient.addJournal({
        category,
        text,
        context: journalContext.value.trim(),
        version: appVersion,
      });
      journalText.value = "";
      journalContext.value = "";
      consentCheck.checked = false;
      journalStatus.textContent = "Feedback stored privately for the development team. You can delete it below.";
    } catch (error) {
      journalError.textContent = `${describeWorldError(error?.code)} Nothing was stored.`;
      journalError.hidden = false;
    } finally {
      journalBusy = false;
      journalSubmit.disabled = false;
    }
  }
  journalSubmit.addEventListener("click", submitJournal);
  panes.get("feedback").append(
    el("fieldset", {}, el("legend", {}, "Category"), el("div", { className: "choices" }, ...categoryButtons)),
    el("label", { className: "field" }, el("span", {}, "Feedback"), journalText),
    el("label", { className: "field" }, el("span", {}, "Optional context"), journalContext),
    el(
      "label",
      { className: "inline-check" },
      consentCheck,
      el("span", {}, "I understand this explicit feedback is stored privately for the development team and can be deleted or expire by retention."),
    ),
    journalStatus,
    journalError,
    el("div", { className: "row" }, journalSubmit),
    el("h3", {}, "My archived feedback"),
    el("p", { className: "note" }, "Only your own entries are visible here. Delete removes them from the private store."),
    journalList,
  );

  // Profile & privacy
  const profileStatus = el("p", { className: "note", role: "status" });
  const profileError = el("p", { className: "error", role: "alert", hidden: true });
  const shareName = el("input", { type: "checkbox" });
  const shareStats = el("input", { type: "checkbox" });
  const syncEnabled = el("input", { type: "checkbox", checked: true });
  const surpriseOptOut = el("input", { type: "checkbox" });
  const exportOutput = el("pre", { className: "works-preview", hidden: true });
  const deleteButton = el("button", { type: "button", className: "btn quiet small" }, "Delete profile & private entries");
  let deleteArmed = false;
  let deleteTimer = null;
  let profileBusy = false;

  shareName.addEventListener("change", invalidateDelete);
  shareStats.addEventListener("change", invalidateDelete);
  function invalidateDelete() {
    deleteArmed = false;
    clearTimeout(deleteTimer);
    deleteButton.textContent = "Delete profile & private entries";
  }

  const saveProfileButton = el("button", { type: "button", className: "btn" }, "Save my look and collectibles to my verified profile");
  saveProfileButton.addEventListener("click", async () => {
    if (profileBusy) return;
    profileBusy = true;
    saveProfileButton.disabled = true;
    profileError.hidden = true;
    try {
      const save = getLocalSave();
      await worldClient.updateProfile({
        look: save.look,
        rivets: save.rivets,
        syncEnabled: syncEnabled.checked,
        shareDisplayName: shareName.checked,
        shareStats: shareStats.checked,
      });
      profileStatus.textContent = "Saved. Look and collectible ids are marked client-reported until server-verified systems exist.";
    } catch (error) {
      profileError.textContent = `${describeWorldError(error?.code)} Profile was not updated.`;
      profileError.hidden = false;
    } finally {
      profileBusy = false;
      saveProfileButton.disabled = false;
    }
  });

  const exportButton = el("button", { type: "button", className: "btn quiet small" }, "Export my profile & feedback");
  exportButton.addEventListener("click", () => {
    const state = worldClient.state ?? {};
    exportOutput.textContent = safeJson({
      exportedAt: new Date().toISOString(),
      profile: state.myProfile ?? null,
      journal: state.myJournal ?? [],
      mining: state.mine?.you ?? null,
      retention: state.retention ?? null,
      note: "Client-reported collectible progress is not server-validated competitive scoring.",
    });
    exportOutput.hidden = false;
  });

  deleteButton.addEventListener("click", async () => {
    if (!deleteArmed) {
      deleteArmed = true;
      deleteButton.textContent = "Press again to delete, mining bag included";
      clearTimeout(deleteTimer);
      deleteTimer = setTimeout(() => {
        deleteArmed = false;
        deleteButton.textContent = "Delete profile & private entries";
      }, 5000);
      return;
    }
    invalidateDelete();
    if (profileBusy) return;
    profileBusy = true;
    deleteButton.disabled = true;
    profileError.hidden = true;
    try {
      await worldClient.deleteProfile();
      profileStatus.textContent = "Profile, private feedback entries and mining bag deleted from the durable store. A small pseudonymous guard keeps cooldowns, daily limits and replay protection for a bounded period.";
      exportOutput.hidden = true;
    } catch (error) {
      profileError.textContent = `${describeWorldError(error?.code)} Nothing was deleted.`;
      profileError.hidden = false;
    } finally {
      profileBusy = false;
      deleteButton.disabled = false;
    }
  });

  surpriseOptOut.addEventListener("change", () => {
    const save = getLocalSave();
    save.surpriseOptOut = surpriseOptOut.checked;
    persist();
    onSurpriseOptOutChange(save.surpriseOptOut);
  });

  panes.get("profile").append(
    el("p", { className: "note" }, "Profiles are private by default and only readable by you. Syncing is opt-in; the server stores your opaque resident id, look, collectible ids, explicit privacy choices and timestamps, never raw Discord ids."),
    el("p", { className: "note" }, "Deleting also removes your mining bag and private feedback. Mining keeps a small pseudonymous guard (cooldown, daily count, sequence and timestamps; no bag, name or raw id) for a bounded retention period so delete and recreate cannot reset limits or replay old actions."),
    el(
      "label",
      { className: "inline-check" },
      syncEnabled,
      el("span", {}, "Enable cross-device sync of look and collectibles for this profile"),
    ),
    el("label", { className: "inline-check" }, shareName, el("span", {}, "Allow my public display name on future approved public features (off by default)")),
    el("label", { className: "inline-check" }, shareStats, el("span", {}, "Allow my reported collectible count on future opt-in features (off by default)")),
    el("p", { className: "note" }, "Collected rivets and the golden hard hat are client-reported and clearly not server-validated competitive scores."),
    el("div", { className: "row" }, saveProfileButton, exportButton, deleteButton),
    profileStatus,
    profileError,
    exportOutput,
    el("h3", {}, "Surprise events"),
    el("p", { className: "note" }, "The Experimental Laboratory may contain authored fictional surprise events such as hidden entrances. Exact twists need not be announced; you can opt out of seeing or interacting with them."),
    el("label", { className: "inline-check" }, surpriseOptOut, el("span", {}, "Opt out of surprise world events")),
  );

  const root = el("div", { className: "kiosk-body works world-hall" }, banner, tabs, ...panes.values());

  function refresh(state = worldClient.state) {
    if (!state) return;
    const weather = state.weather;
    weatherLine.textContent = `Shared weather: ${weatherSummary(weather)}${weather?.segmentEndsAt ? ` · next segment ${new Date(weather.segmentEndsAt).toLocaleTimeString()}` : ""}`;
    noticeList.replaceChildren();
    const notices = state.noticeboard ?? [];
    if (!notices.length) noticeList.append(el("li", { className: "empty" }, "No public town notices yet."));
    for (const notice of notices) {
      noticeList.append(
        el(
          "li",
          {},
          el(
            "div",
            { className: "issue-main" },
            el("strong", {}, notice.kind === "scenario" ? "Town chronicle" : "Notice"),
            el("small", {}, notice.createdAt ? new Date(notice.createdAt).toLocaleString() : ""),
            el("span", {}, notice.text),
          ),
        ),
      );
    }

    journalList.replaceChildren();
    const mine = state.myJournal ?? [];
    if (!mine.length) journalList.append(el("li", { className: "empty" }, "No private feedback entries yet."));
    for (const entry of mine) {
      const remove = el("button", { type: "button", className: "btn quiet small" }, "Delete");
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        try {
          await worldClient.deleteJournalEntry(entry.id);
          journalStatus.textContent = "Feedback entry deleted.";
        } catch (error) {
          journalError.textContent = `${describeWorldError(error?.code)} Entry was not deleted.`;
          journalError.hidden = false;
        }
      });
      journalList.append(
        el(
          "li",
          {},
          el(
            "div",
            { className: "issue-main" },
            el("strong", {}, entry.category),
            el("small", {}, `${new Date(entry.createdAt).toLocaleString()} · retained until ${new Date(entry.retainedUntil).toLocaleDateString()}${entry.version ? ` · v${entry.version}` : ""}`),
            el("span", {}, entry.text),
            entry.context ? el("small", {}, `Context: ${entry.context}`) : null,
          ),
          remove,
        ),
      );
    }

    const profile = state.myProfile;
    if (profile) {
      syncEnabled.checked = profile.syncEnabled !== false;
      shareName.checked = profile.shareDisplayName === true;
      shareStats.checked = profile.shareStats === true;
      profileStatus.textContent = `Verified profile saved for ${profile.displayName}: ${profile.rivets.length} client-reported collectible${profile.rivets.length === 1 ? "" : "s"}.`;
    } else {
      profileStatus.textContent = worldClient?.enabled
        ? "No synced profile yet. Save explicitly to opt in."
        : "Profile sync is unavailable while durable town memory is disabled.";
    }
    surpriseOptOut.checked = getLocalSave().surpriseOptOut === true;
    const unavailable = !worldClient?.enabled;
    for (const control of [saveProfileButton, exportButton, deleteButton, journalSubmit]) {
      control.disabled = unavailable;
    }
  }

  selectTab(activeTab);
  return {
    node: root,
    refresh,
    selectTab,
    dispose() {
      clearTimeout(deleteTimer);
    },
  };
}

export function createTestPlotView({
  worldClient,
  onPreview = () => {},
  onClose = () => {},
}) {
  const banner = el("p", { className: "note banner" });
  banner.textContent = worldClient?.enabled
    ? "Protected Experimental Test Plot. Approved modular pieces only; placements are validated and persisted by the server. Preview first, then confirm."
    : "Durable town memory is inactive on this deployment. The test plot is read-only.";
  const status = el("p", { className: "note", role: "status" });
  const errorBox = el("p", { className: "error", role: "alert", hidden: true });
  const palette = el("div", { className: "choices", "aria-label": "Approved kit" });
  const rotationButton = el("button", { type: "button", className: "btn quiet small" }, "Rotation: 0°");
  const grid = el("div", { className: "plot-grid", role: "grid", "aria-label": "5 by 5 test plot grid" });
  const previewText = el("p", { className: "note" });
  const placeButton = el("button", { type: "button", className: "btn" }, "Place previewed piece");
  const undoButton = el("button", { type: "button", className: "btn quiet small" }, "Undo my last change");
  const objectList = el("ul", { className: "issue-list" });
  const quota = el("p", { className: "note" });

  let primitive = "wall";
  let rotation = 0;
  let preview = null;
  let busy = false;

  const primitiveButtons = Object.entries(CONSTRUCTION_PLOT.primitives).map(([id, def]) => {
    const button = el(
      "button",
      {
        type: "button",
        "aria-pressed": String(id === primitive),
        onclick: () => {
          primitive = id;
          for (const item of primitiveButtons) item.setAttribute("aria-pressed", String(item === button));
          if (preview) setPreview({ ...preview, primitive });
        },
      },
      def.label,
    );
    return button;
  });
  palette.append(...primitiveButtons);
  rotationButton.addEventListener("click", () => {
    rotation = (rotation + 90) % 360;
    rotationButton.textContent = `Rotation: ${rotation}°`;
    if (preview) setPreview({ ...preview, rotation });
  });

  function setPreview(next) {
    preview = next;
    onPreview(preview);
    render();
  }

  function render(state = worldClient.state) {
    const construction = state?.construction;
    const objects = construction?.objects ?? [];
    const occupied = new Map(objects.map((object) => [`${object.cellX},${object.cellZ}`, object]));
    status.textContent = construction
      ? `${objects.length} / ${construction.plot?.maxObjects ?? CONSTRUCTION_PLOT.maxObjects} pieces placed · plot revision ${construction.revision}`
      : "";
    quota.textContent = preview
      ? `Preview: ${primitiveBox(preview.primitive, preview.rotation)?.label ?? preview.primitive} at ${cellLabel(preview.cellX, preview.cellZ)}, rotation ${preview.rotation}°.`
      : "Choose a piece, rotation and empty cell to preview.";
    grid.replaceChildren();
    for (let z = 0; z < CONSTRUCTION_PLOT.cellsZ; z += 1) {
      for (let x = 0; x < CONSTRUCTION_PLOT.cellsX; x += 1) {
        const object = occupied.get(`${x},${z}`);
        const selected = preview && preview.cellX === x && preview.cellZ === z;
        const cell = el(
          "button",
          {
            type: "button",
            role: "gridcell",
            className: `plot-cell${object ? " occupied" : ""}${selected ? " selected" : ""}`,
            "aria-label": `${cellLabel(x, z)}${object ? ` ${CONSTRUCTION_PLOT.primitives[object.primitive]?.label ?? object.primitive}` : " empty"}`,
            "aria-pressed": String(Boolean(selected)),
            onclick: () => {
              if (object) {
                setPreview(null);
                status.textContent = `${cellLabel(x, z)} already holds ${CONSTRUCTION_PLOT.primitives[object.primitive]?.label ?? object.primitive}. Remove it first.`;
                return;
              }
              setPreview({ primitive, cellX: x, cellZ: z, rotation });
            },
          },
          el("span", { className: "plot-coord" }, cellLabel(x, z)),
          object ? el("span", { className: "plot-piece" }, CONSTRUCTION_PLOT.primitives[object.primitive]?.label ?? object.primitive) : null,
        );
        grid.append(cell);
      }
    }
    placeButton.disabled = busy || !preview || Boolean(occupied.get(`${preview.cellX},${preview.cellZ}`)) || !worldClient?.enabled;

    objectList.replaceChildren();
    if (!objects.length) objectList.append(el("li", { className: "empty" }, "Nothing placed yet."));
    for (const object of objects) {
      const remove = object.mine
        ? el("button", { type: "button", className: "btn quiet small" }, "Remove")
        : el("span", { className: "note" }, "Placed by another resident");
      if (object.mine) {
        remove.addEventListener("click", async () => {
          if (busy) return;
          busy = true;
          errorBox.hidden = true;
          remove.disabled = true;
          try {
            await worldClient.removeConstruction(object.id);
            status.textContent = "Object removed.";
          } catch (error) {
            errorBox.textContent = describeWorldError(error?.code);
            errorBox.hidden = false;
          } finally {
            busy = false;
            render();
          }
        });
      }
      objectList.append(
        el(
          "li",
          {},
          el(
            "div",
            { className: "issue-main" },
            el("strong", {}, `${CONSTRUCTION_PLOT.primitives[object.primitive]?.label ?? object.primitive} · ${cellLabel(object.cellX, object.cellZ)}`),
            el("small", {}, `Rotation ${object.rotation}° · ${new Date(object.createdAt).toLocaleTimeString()}`),
          ),
          remove,
        ),
      );
    }
  }

  placeButton.addEventListener("click", async () => {
    if (!preview || busy) return;
    busy = true;
    errorBox.hidden = true;
    placeButton.disabled = true;
    try {
      await worldClient.placeConstruction(preview);
      status.textContent = `Placed ${primitiveBox(preview.primitive, preview.rotation)?.label ?? preview.primitive} at ${cellLabel(preview.cellX, preview.cellZ)}.`;
      preview = null;
      onPreview(null);
    } catch (error) {
      errorBox.textContent = `${describeWorldError(error?.code)} The server did not accept the placement.`;
      errorBox.hidden = false;
    } finally {
      busy = false;
      render();
    }
  });

  undoButton.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    errorBox.hidden = true;
    undoButton.disabled = true;
    try {
      await worldClient.undoConstruction();
      status.textContent = "Undid your last plot change.";
      preview = null;
      onPreview(null);
    } catch (error) {
      errorBox.textContent = describeWorldError(error?.code);
      errorBox.hidden = false;
    } finally {
      busy = false;
      undoButton.disabled = false;
      render();
    }
  });

  const root = el(
    "div",
    { className: "kiosk-body works test-plot" },
    banner,
    status,
    errorBox,
    el("div", { className: "row" }, rotationButton, undoButton),
    el("fieldset", {}, el("legend", {}, "Approved kit"), palette),
    quota,
    grid,
    el("div", { className: "row" }, placeButton),
    el("h3", {}, "Placed on this plot"),
    objectList,
  );

  return {
    node: root,
    refresh: render,
    dispose() {
      onPreview(null);
    },
  };
}

export function createCavernView({ worldClient }) {
  const root = el("div", { className: "kiosk-body works cavern" });
  const intro = el("p", { className: "note banner" });
  const status = el("p", { className: "note", role: "status" });
  const clueList = el("ul", { className: "issue-list" });
  const errorBox = el("p", { className: "error", role: "alert", hidden: true });
  let busy = false;

  function render(state = worldClient.state) {
    const scenario = state?.scenario;
    root.replaceChildren();
    intro.textContent = scenario?.discoveryText ?? "The hidden cavern is waiting.";
    root.append(intro);
    if (scenario?.dimensions) {
      status.textContent = `Fictional encounter record (${scenario.dimensions.version}): ${scenario.dimensions.discovery}, ${scenario.dimensions.intensity}, ${scenario.dimensions.turn}.`;
    } else {
      status.textContent = "";
    }
    root.append(status);
    if (scenario?.status === "completed" && scenario.completionText) {
      root.append(el("p", { className: "works-result" }, scenario.completionText));
    } else if (scenario?.status === "paused") {
      root.append(el("p", { className: "note" }, "The cavern is quiet while the director has paused this scenario."));
    }
    clueList.replaceChildren();
    for (const clue of scenario?.clues ?? []) {
      const button = el(
        "button",
        { type: "button", className: "btn quiet small", disabled: busy || clue.foundByYou || scenario.status !== "active" },
        clue.foundByYou ? "Found by you" : "Check clue",
      );
      button.addEventListener("click", async () => {
        if (busy) return;
        busy = true;
        errorBox.hidden = true;
        try {
          await worldClient.scenarioInteract({ action: "clue", clueId: clue.id });
        } catch (error) {
          errorBox.textContent = describeWorldError(error?.code);
          errorBox.hidden = false;
        } finally {
          busy = false;
          render();
        }
      });
      clueList.append(
        el(
          "li",
          {},
          el(
            "div",
            { className: "issue-main" },
            el("strong", {}, clue.title),
            el("small", {}, clue.foundGlobally ? "Found somewhere in the cavern" : "Not yet found"),
            el("span", {}, clue.text ?? "Find this clue to reveal its text."),
          ),
          button,
        ),
      );
    }
    root.append(
      el("h3", {}, "Cooperative clues"),
      el("p", { className: "note" }, "Clues are shared across residents; no hidden monitoring, targeting or AI omniscience is involved."),
      clueList,
      errorBox,
    );
  }

  render();
  return {
    node: root,
    refresh: render,
  };
}

export { SCENARIO_CARTRIDGE };
