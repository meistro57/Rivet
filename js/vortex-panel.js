// filename: js/vortex-panel.js
// The control desk for Ohm's Vortex Lab. It sits at the side of the screen (or
// along the bottom on a phone) so the chamber stays in view while you work it.

import { el } from "./dom.js";
import { DIALS, TINTS } from "./vortex-core.js";

const NAMES = { swirl: "Swirl", lift: "Lift", heat: "Glow" };

export function createVortexPanel({ root, onSet, onStop, onClose }) {
  const status = el("p", { className: "vortex-status", role: "status" });
  const gauges = Object.fromEntries(Object.entries(NAMES).map(([id, name]) => {
    const hand = el("i", {});
    return [id, { hand, node: el("div", { className: "gauge", "aria-hidden": "true" }, el("div", { className: "face" }, hand), el("span", {}, name)) }];
  }));
  const run = el("button", { type: "button", className: "big run", onclick: () => onSet({ on: !view.controls.on }) }, "Start");
  const fire = el("button", { type: "button", className: "big fire", onclick: () => onSet(view.controls.lit ? { lit: false } : { lit: true }) }, "Ignite");
  const levers = DIALS.map((d) => {
    const input = el("input", { type: "range", min: 0, max: 10, step: 1, id: `vortex-${d.id}`, "aria-describedby": `vortex-${d.id}-hint` });
    const out = el("output", { htmlFor: `vortex-${d.id}` });
    input.addEventListener("input", () => {
      out.textContent = input.value;
      onSet({ [d.id]: Number(input.value) });
    });
    return { id: d.id, input, out, row: el("div", { className: "lever" }, el("label", { htmlFor: `vortex-${d.id}` }, d.name), out, input, el("small", { id: `vortex-${d.id}-hint` }, d.hint)) };
  });
  const turn = [[1, "Clockwise"], [-1, "Anticlockwise"]].map(([dir, name]) => ({ dir, node: el("button", { type: "button", onclick: () => onSet({ dir }) }, name) }));
  const tints = TINTS.map((t, i) => el("button", { type: "button", style: `background:${t.color}`, "aria-label": `${t.name} mist`, title: t.name, onclick: () => onSet({ tint: i }) }));
  const stop = el("button", { type: "button", className: "big stop", onclick: onStop }, "Emergency stop");
  const close = el("button", { type: "button", className: "btn quiet small", onclick: onClose }, "Step away");

  root.replaceChildren(
    el("div", { className: "vortex-head" }, el("h2", {}, "Vortex Lab"), close),
    status,
    el("div", { className: "vortex-body" },
      el("div", { className: "vortex-top" }, run, fire, ...Object.values(gauges).map((g) => g.node)),
      el("div", { className: "vortex-levers" }, ...levers.map((l) => l.row)),
      el("div", { className: "vortex-row" }, el("div", { className: "choices", role: "group", "aria-label": "Direction" }, ...turn.map((t) => t.node)), el("div", { className: "vortex-tints", role: "group", "aria-label": "Mist colour" }, ...tints)),
      el("p", { className: "note" }, "A toy, not a simulator. The numbers are pretend, the propane is a light show, and nothing in here can hurt anyone."),
    ),
    // Outside the part that scrolls, so it's always in reach.
    stop,
  );
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
    }
  });

  let view = { controls: { on: false, lit: false }, mine: false, locked: false, holder: null };
  function refresh(next) {
    view = next;
    const { controls: c, mine, locked, holder } = next;
    status.textContent = locked ? "Emergency stop. Give it a moment." : mine ? (c.on ? (c.lit ? "Running, with fire." : "Running.") : "You have the controls. Press Start.") : holder ? `${holder} has the controls. You can still press Emergency stop.` : "Taking the controls…";
    const off = !mine || locked;
    run.disabled = off;
    run.textContent = c.on ? "Stop" : "Start";
    run.setAttribute("aria-pressed", String(c.on));
    fire.disabled = off || !c.on || (c.fuel === 0 && !c.lit);
    fire.textContent = c.lit ? "Put it out" : "Ignite";
    fire.title = !c.on ? "Start the vortex first" : c.fuel === 0 ? "Raise the pretend propane first" : "";
    for (const l of levers) {
      l.input.disabled = off;
      // Don't fight someone who's halfway through dragging it.
      if (document.activeElement !== l.input || !mine) l.input.value = String(c[l.id]);
      l.out.textContent = mine && document.activeElement === l.input ? l.input.value : String(c[l.id]);
    }
    for (const t of turn) {
      t.node.disabled = off;
      t.node.setAttribute("aria-pressed", String(c.dir === t.dir));
    }
    tints.forEach((b, i) => {
      b.disabled = off;
      b.setAttribute("aria-pressed", String(c.tint === i));
    });
    stop.disabled = locked;
  }
  /** Needles show what the vortex is really doing, which lags behind the levers. */
  function needles(flow) {
    for (const [id, x] of [["swirl", flow.swirl * flow.spin], ["lift", flow.lift * flow.spin], ["heat", flow.heat]]) gauges[id].hand.style.transform = `rotate(${-120 + 240 * Math.min(1, x)}deg)`;
  }
  return { refresh, needles, focus: () => run.focus({ preventScroll: true }) };
}
