// filename: js/theatre-panel.js
// Director controls for The Mechanical Theatre: start, pause/resume, stop,
// cast selection and lighting cues, plus synchronized captions and a clearly
// labelled mock-performance notice. Strings become DOM text nodes only.

import { el } from "./dom.js";
import { THEATRE_CAST, THEATRE_CUES, THEATRE_CUE_IDS, theatreCaptionLine } from "./theatre-core.js";

export function createTheatrePanel({ onStart, onPause, onResume, onStop, onCast, onCue, onCurtain, onCurtainSpeed, onStageLevel, onReset } = {}) {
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

  const curtainModes = [["auto", "Auto"], [0, "Close"], [1, "Open"]].map(([value, label]) => ({
    value, button: el("button", { type: "button", className: "theatre-cue", onclick: () => onCurtain?.(value) }, label),
  }));
  function range(label, min, max, step, change) {
    const input = el("input", { type: "range", min, max, step });
    const output = el("output", {});
    input.addEventListener("input", () => change?.(Number(input.value)));
    return { input, output, row: el("label", { className: "theatre-range" }, el("span", {}, label), input, output) };
  }
  const position = range("Curtain position", 0, 100, 1, (n) => onCurtain?.(n / 100));
  const speed = range("Travel speed", 0.5, 2, 0.1, onCurtainSpeed);
  const level = range("Stage lights", 0, 100, 1, (n) => onStageLevel?.(n / 100));
  const actual = el("p", { className: "note theatre-position" });
  const reset = el("button", { type: "button", className: "btn quiet", onclick: () => onReset?.() }, "Reset stage controls");

  const transcript = el("ol", { className: "theatre-transcript" });
  const root = el(
    "div",
    { className: "theatre-panel" },
    badge,
    status,
    adapter,
    el("div", { className: "theatre-controls", role: "group", "aria-label": "Show controls" }, start, pause, stop),
    el("h3", {}, "Curtains & stage"),
    el("div", { className: "theatre-cues", role: "group", "aria-label": "Curtain mode" }, ...curtainModes.map((m) => m.button)),
    actual,
    position.row,
    speed.row,
    level.row,
    reset,
    el("h3", {}, "Lighting cue"),
    el("div", { className: "theatre-cues", role: "group", "aria-label": "Lighting cues" }, ...cueButtons.map((c) => c.button)),
    caption,
    el("h3", {}, "Cast (five Choir performers)"),
    el("div", { className: "theatre-cast", role: "group", "aria-label": "Cast selection" }, ...castBoxes.map((c) => c.row)),
    el("h3", {}, "Recent lines"),
    transcript,
    el("p", { className: "note" }, "Only original scripted mock lines exist here. A future live ChatBridge or StageMind adapter must use the versioned public-event contract and separate authorization; this build makes no network or AI calls and never opens microphones or private chats."),
  );

  function refresh(snapshot, curtainOpen = snapshot?.curtainTarget) {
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
    const target = Math.round((snapshot.curtainTarget ?? 0) * 100);
    const manual = snapshot.curtainOverride != null;
    actual.textContent = `${manual ? "Manual" : "Auto · follows show"} · ${Math.round((curtainOpen ?? 0) * 100)}% open`;
    for (const mode of curtainModes) {
      mode.button.setAttribute("aria-pressed", String(mode.value === "auto" ? !manual : manual && snapshot.curtainOverride === mode.value));
    }
    const sync = (range, value, suffix) => {
      if (range.input.value !== String(value)) range.input.value = String(value);
      range.output.textContent = `${value}${suffix}`;
    };
    sync(position, target, "%");
    sync(speed, snapshot.curtainSpeed ?? 1, "×");
    sync(level, Math.round((snapshot.stageLevel ?? 1) * 100), "%");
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
