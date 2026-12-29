// filename: js/pit-panel.js
// The throwing desk for the Blast Pit: a low bar under the view, so the hole
// stays in sight. Aiming itself happens on the ground, by tap, drag or arrow keys.

import { el } from "./dom.js";
import { cubicYards, feet } from "./pit-core.js";

export function createPitPanel({ root, touch = false, onThrow, onRefill, onClose }) {
  const status = el("p", { className: "pit-status", role: "status" });
  const fire = el("button", { type: "button", className: "big fire", onclick: () => onThrow() }, "Throw dynamite");
  let armed = false;
  let armTimer = null;
  const disarm = () => {
    clearTimeout(armTimer);
    armed = false;
    refill.textContent = "Refill the pit";
  };
  const refill = el("button", {
    type: "button", className: "big refill",
    onclick: () => {
      // Everyone's digging goes, so ask twice.
      if (armed) {
        disarm();
        return onRefill();
      }
      armed = true;
      refill.textContent = "Fill it in for everyone?";
      armTimer = setTimeout(disarm, 4000);
    },
  }, "Refill the pit");
  const close = el("button", { type: "button", className: "btn quiet small", onclick: onClose }, "Step away");
  const stat = (name) => {
    const value = el("b", {}, "0");
    return { value, node: el("div", {}, el("span", {}, name), value) };
  };
  const stats = { depth: stat("Depth"), dug: stat("Dug out"), blasts: stat("Blasts") };

  root.replaceChildren(
    el("div", { className: "pit-head" }, el("h2", {}, "The Blast Pit"), close),
    status,
    el("div", { className: "pit-buttons" }, fire, refill),
    el("div", { className: "pit-stats" }, ...Object.values(stats).map((s) => s.node)),
    el("p", { className: "note" }, touch ? "Tap or drag in the pit to aim." : "Click in the pit or use the arrow keys to aim."),
  );
  root.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    onClose();
  });

  const put = (node, text) => {
    if (node.textContent !== text) node.textContent = text;
  };
  return {
    refresh({ state, field, most }) {
      put(status, state.text);
      // Kept focusable while it's between sticks, so the space bar goes on working.
      fire.setAttribute("aria-disabled", String(!state.canThrow));
      refill.disabled = !state.canRefill;
      if (!state.canRefill && armed) disarm();
      const s = field.stats();
      put(stats.depth.value, feet(s.depth));
      put(stats.dug.value, cubicYards(s.dug).replace("cubic yard", "cu yd").replace("yds", "yd"));
      put(stats.blasts.value, `${s.blasts} of ${most}`);
    },
    focus: () => fire.focus({ preventScroll: true }),
    reset: disarm,
  };
}
