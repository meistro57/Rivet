// filename: js/theatre-panel.js
// Director controls for The Mechanical Theatre: start, pause/resume, stop,
// cast selection and lighting cues, plus synchronized captions and a clearly
// labelled mock-performance notice. Strings become DOM text nodes only.

import { el } from "./dom.js";
import { THEATRE_CAST, THEATRE_CUES, THEATRE_CUE_IDS, theatreCaptionLine } from "./theatre-core.js";

export function createTheatrePanel({ onStart, onPause, onResume, onStop, onCast, onCue } = {}) {
  let view = null;
  const badge = el(
    "p",
    { className: "theatre-mock", role: "note" },
    "MOCK PERFORMANCE - scripted ChatBridge stream. No live AI, recording or private conversation access.",
  );
  const status = el("p", { className: "theatre-status", role: "status" });
  const adapter = el("p", { className: "note theatre-adapter" });
  const start = el("button", { type: "button", className: "btn primary", onclick: () => onStart?.() }, "Start");
  const pause = el("button", { type: "button", className: "btn", onclick: () => (view?.status === "paused" ? onResume?.() : onPause?.()) }, "Pause");
  const stop = el("button", { type: "button", className: "btn quiet", onclick: () => onStop?.() }, "Stop");
  const caption = el("div", { className: "theatre-panel-caption", "aria-live": "polite" },
    el("span", { className: "theatre-caption-tag" }, "MOCK CHATBRIDGE"),
    el("strong", {}),
    el("p", {}),
  );
  const captionSpeaker = caption.querySelector("strong");
  const captionText = caption.querySelector("p");

  const castBoxes = THEATRE_CAST.map((member) => {
    const input = el("input", { type: "checkbox", id: `theatre-cast-${member.id}`, value: member.id });
    input.addEventListener("change", () => {
      const ids = castBoxes.filter((b) => b.input.checked).map((b) => b.input.value);
      onCast?.(ids);
    });
    const swatch = el("i", { className: "theatre-swatch", "aria-hidden": "true", style: `background:#${member.color.toString(16).padStart(6, "0")}` });
    return {
      member,
      input,
      row: el("label", { className: "theatre-cast-row", htmlFor: `theatre-cast-${member.id}` }, input, swatch, el("span", {}, member.name), el("small", {}, member.role)),
    };
  });

  const cueButtons = [...THEATRE_CUE_IDS, "auto"].map((id) => {
    const label = id === "auto" ? "Auto (follow stream)" : THEATRE_CUES[id].label;
    const button = el("button", { type: "button", className: "theatre-cue", onclick: () => onCue?.(id) }, label);
    return { id, button };
  });

  const transcript = el("ol", { className: "theatre-transcript" });
  const root = el(
    "div",
    { className: "theatre-panel" },
    badge,
    status,
    adapter,
    el("div", { className: "theatre-controls", role: "group", "aria-label": "Show controls" }, start, pause, stop),
    caption,
    el("h3", {}, "Lighting cue"),
    el("div", { className: "theatre-cues", role: "group", "aria-label": "Lighting cues" }, ...cueButtons.map((c) => c.button)),
    el("h3", {}, "Cast (five Choir performers)"),
    el("div", { className: "theatre-cast", role: "group", "aria-label": "Cast selection" }, ...castBoxes.map((c) => c.row)),
    el("h3", {}, "Recent lines"),
    transcript,
    el("p", { className: "note" }, "Only original scripted mock lines exist here. A future live ChatBridge or StageMind adapter must use the versioned public-event contract and separate authorization; this build makes no network or AI calls and never opens microphones or private chats."),
  );

  function refresh(snapshot) {
    if (!snapshot) return;
    view = snapshot;
    const labels = { idle: "Stopped", playing: "Playing", paused: "Paused", ended: "Ended" };
    status.textContent = `${labels[snapshot.status] ?? snapshot.status}${snapshot.title ? ` · ${snapshot.title}` : ""} · ${snapshot.time.toFixed(1)}s / ${snapshot.duration.toFixed(1)}s`;
    adapter.textContent = `${snapshot.adapter.label ?? "Adapter"} · ${snapshot.adapter.version ?? "unknown version"} · ${snapshot.mock ? "mock" : "live"}`;
    start.disabled = snapshot.status === "playing" || snapshot.status === "paused";
    start.textContent = snapshot.status === "ended" ? "Start again" : "Start";
    pause.disabled = snapshot.status !== "playing" && snapshot.status !== "paused";
    pause.textContent = snapshot.status === "paused" ? "Resume" : "Pause";
    stop.disabled = snapshot.status === "idle";
    for (const box of castBoxes) {
      const checked = snapshot.castIds.includes(box.member.id);
      if (box.input.checked !== checked) box.input.checked = checked;
      box.input.disabled = checked && snapshot.castIds.length <= 1;
    }
    for (const cue of cueButtons) {
      const active = cue.id === "auto" ? snapshot.cueOverride === null : snapshot.cue === cue.id && snapshot.cueOverride === cue.id;
      cue.button.setAttribute("aria-pressed", String(active));
      if (cue.id === "auto") cue.button.disabled = snapshot.cueOverride === null;
    }
    const line = theatreCaptionLine(snapshot);
    captionSpeaker.textContent = line?.speaker ?? "";
    captionText.textContent = line?.text ?? "";
    transcript.replaceChildren(
      ...snapshot.recentLines.slice().reverse().map((item) => el("li", {}, el("b", {}, item.speaker), `: ${item.text}`)),
    );
    if (!snapshot.recentLines.length) transcript.append(el("li", { className: "note" }, "No lines yet. Press Start."));
  }

  return { node: root, refresh };
}
