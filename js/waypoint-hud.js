// filename: js/waypoint-hud.js
// Builds and updates the readable waypoint HUD. Arrow rotation comes from the
// camera-relative guidance model; placement comes from the pure layout helper.

import { waypointHudLayout } from "./hud-layout.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const OBSTACLE_SELECTORS = [
  ["board", "#board"],
  ["hud-nav", "#hud nav"],
  ["minimap", "#map"],
  ["places", "#places"],
  ["rivets", "#rivets"],
  ["poi-card", "#poi-card"],
  ["talk", "#talk"],
  ["keys", "#keys"],
  ["stick", "#stick"],
  ["acts", "#acts"],
  ["emotes", "#emotes"],
  ["mini-player", ".mini-player"],
  ["race", "#race"],
  ["voice", "#voice"],
  ["prompt", "#prompt"],
  ["panel", "#panel"],
  ["toasts", "#toasts"],
];

function makeArrow() {
  const wrap = document.createElement("span");
  wrap.className = "waypoint-arrow";
  wrap.setAttribute("aria-hidden", "true");
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 64 64");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M32 4 L57 54 L32 44 L7 54 Z");
  path.setAttribute("class", "waypoint-arrow-shape");
  svg.append(path);
  wrap.append(svg);
  return wrap;
}

function pxStyle(style, name, fallback) {
  const value = parseFloat(style?.getPropertyValue?.(name) ?? "");
  return Number.isFinite(value) ? value : fallback;
}

function measureObstacles() {
  const obstacles = [];
  for (const [name, selector] of OBSTACLE_SELECTORS) {
    const node = document.querySelector(selector);
    if (!node || node.hidden) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    obstacles.push({
      name,
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
    });
  }
  return obstacles;
}

export function createWaypointHud({ root, onCancel }) {
  if (!root) throw new Error("waypoint HUD root missing");
  const arrow = makeArrow();
  const copy = document.createElement("span");
  copy.className = "waypoint-copy";
  const name = document.createElement("strong");
  name.className = "waypoint-name";
  const meta = document.createElement("span");
  meta.className = "waypoint-meta";
  copy.append(name, meta);
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "waypoint-cancel";
  cancel.textContent = "Cancel";
  cancel.addEventListener("click", () => onCancel?.());
  root.replaceChildren(arrow, copy, cancel);
  root.setAttribute("role", "group");
  root.setAttribute("aria-label", "Waypoint navigation");

  let visible = false;
  let last = { name: "", meta: "", arrow: null, behind: null, label: "" };

  const reflow = () => {
    if (!visible || root.hidden) return;
    const style = getComputedStyle(document.documentElement);
    const safe = {
      top: pxStyle(style, "--safe-t", 12),
      right: pxStyle(style, "--safe-r", 14),
      bottom: pxStyle(style, "--safe-b", 14),
      left: pxStyle(style, "--safe-l", 14),
    };
    const rect = root.getBoundingClientRect();
    const panel = {
      maxWidth: Math.min(340, Math.max(180, window.innerWidth - safe.left - safe.right)),
      minWidth: 180,
      height: rect.height || 72,
    };
    const layout = waypointHudLayout({
      viewport: { width: window.innerWidth, height: window.innerHeight },
      safe,
      panel,
      obstacles: measureObstacles(),
      gap: 8,
    });
    root.style.left = `${Math.round(layout.left)}px`;
    root.style.top = `${Math.round(layout.top)}px`;
    root.style.width = `${Math.round(layout.width)}px`;
    root.dataset.placement = `${layout.placement}-${layout.horizontal}`;
    root.dataset.collides = String(layout.collides);
  };

  addEventListener("resize", reflow);

  return {
    root,
    reflow,
    hide() {
      visible = false;
      root.hidden = true;
    },
    update(model) {
      if (!model) {
        this.hide();
        return;
      }
      const wasVisible = visible && !root.hidden;
      visible = true;
      root.hidden = false;
      const metaText = `${model.distanceText} · ${model.hint}`;
      if (last.name !== model.name) {
        name.textContent = model.name;
        last.name = model.name;
      }
      if (last.meta !== metaText) {
        meta.textContent = metaText;
        last.meta = metaText;
      }
      if (last.arrow !== model.arrowDegrees) {
        arrow.style.transform = `rotate(${model.arrowDegrees.toFixed(1)}deg)`;
        last.arrow = model.arrowDegrees;
      }
      if (last.behind !== model.behind) {
        root.dataset.behind = String(model.behind);
        last.behind = model.behind;
      }
      if (last.label !== model.ariaLabel) {
        cancel.setAttribute("aria-label", `Cancel waypoint to ${model.name}`);
        last.label = model.ariaLabel;
      }
      if (!wasVisible) reflow();
    },
  };
}
