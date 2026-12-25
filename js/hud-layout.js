// filename: js/hud-layout.js
// Deterministic placement for the waypoint HUD: finds a free slot that avoids
// the top HUD, minimap, cards, chat, touch controls and small viewports.

export function rectsOverlap(a, b, gap = 0) {
  return (
    a.left < b.right + gap &&
    a.right > b.left - gap &&
    a.top < b.bottom + gap &&
    a.bottom > b.top - gap
  );
}

export function overlapArea(a, b) {
  const width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const height = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return width * height;
}

const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

function candidateWidths(panel) {
  const min = Math.max(140, Math.min(panel.minWidth ?? 200, panel.maxWidth));
  const widths = [panel.maxWidth, 300, 260, 220, 200, min]
    .filter((width) => Number.isFinite(width) && width > 0)
    .map((width) => clamp(width, min, panel.maxWidth));
  return [...new Set(widths)];
}

function candidatesForWidth(width, { viewport, safe, panel, obstacles, gap }) {
  const panelHeight = panel.height;
  const maxX = Math.max(safe.left, viewport.width - safe.right - width);
  const maxY = Math.max(safe.top, viewport.height - safe.bottom - panelHeight);
  const clampX = (value) => clamp(value, safe.left, maxX);
  const clampY = (value) => clamp(value, safe.top, maxY);

  let belowTop = safe.top;
  for (const obstacle of obstacles) {
    if (obstacle.top < viewport.height * 0.45) belowTop = Math.max(belowTop, obstacle.bottom + gap);
  }
  let aboveBottom = viewport.height - safe.bottom - panelHeight;
  for (const obstacle of obstacles) {
    if (obstacle.bottom > viewport.height * 0.55) {
      aboveBottom = Math.min(aboveBottom, obstacle.top - gap - panelHeight);
    }
  }

  const rows = [
    { y: safe.top, placement: "top-center" },
    { y: belowTop, placement: "below-top" },
    { y: aboveBottom, placement: "above-bottom" },
  ];
  const columns = [
    { x: clampX((viewport.width - width) / 2), placement: "center" },
    { x: safe.left, placement: "left" },
    { x: width + safe.right <= viewport.width ? viewport.width - safe.right - width : safe.left, placement: "right" },
  ];

  const candidates = [];
  for (const row of rows) {
    for (const column of columns) {
      const left = clampX(column.x);
      const top = clampY(row.y);
      const rect = { left, top, right: left + width, bottom: top + panelHeight };
      let collisionArea = 0;
      const blockedBy = [];
      for (const obstacle of obstacles) {
        if (!rectsOverlap(rect, obstacle)) continue;
        collisionArea += overlapArea(rect, obstacle);
        blockedBy.push(obstacle.name ?? "ui");
      }
      candidates.push({
        ...rect,
        width,
        height: panelHeight,
        placement: row.placement,
        horizontal: column.placement,
        collides: collisionArea > 0,
        collisionArea,
        blockedBy,
      });
    }
  }
  return candidates;
}

export function waypointHudLayout({ viewport, safe, panel, obstacles = [], gap = 8 }) {
  const width = Math.max(0, viewport.width);
  const height = Math.max(0, viewport.height);
  const panelHeight = Math.max(1, panel.height);
  const maxWidth = Math.max(1, Math.min(panel.maxWidth, width - safe.left - safe.right));
  const visible = obstacles
    .filter((item) => item && item.right > item.left && item.bottom > item.top)
    .map((item) => item);

  const widths = candidateWidths({ ...panel, maxWidth });
  const all = [];
  for (const candidateWidth of widths) {
    all.push(...candidatesForWidth(candidateWidth, {
      viewport: { width, height },
      safe,
      panel: { ...panel, height: panelHeight },
      obstacles: visible,
      gap,
    }));
  }
  const clear = all.find((candidate) =>
    !candidate.collides &&
    candidate.left >= safe.left - 0.5 &&
    candidate.right <= width - safe.right + 0.5 &&
    candidate.top >= safe.top - 0.5 &&
    candidate.bottom <= height - safe.bottom + 0.5
  );
  if (clear) return clear;
  return all.slice().sort((a, b) =>
    a.collisionArea - b.collisionArea ||
    b.width - a.width ||
    a.top - b.top ||
    a.left - b.left
  )[0];
}
