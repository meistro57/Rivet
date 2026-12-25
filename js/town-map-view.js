// filename: js/town-map-view.js
// DOM controller for the expandable north-up town map: canvas drawing, pin
// selection, zoom/pan/recenter, pinch/wheel/drag/keyboard controls and readable
// place buttons. Map geometry and transforms live in js/town-map.js.

import {
  ATTRACTIONS,
  cancelWaypoint,
  distanceToAttraction,
  getAttraction,
  selectAttraction,
  setWaypoint,
} from "./attractions.js";
import {
  MAP_TOUCH_RADIUS,
  TOWN_MAP_BOUNDS,
  createMapView,
  drawExpandedMap,
  panExpandedView,
  pickMapPin,
  recenterExpandedView,
  resetExpandedView,
  zoomExpandedView,
} from "./town-map.js";

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function makeButton(label, className, onClick, ariaLabel) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  if (ariaLabel) button.setAttribute("aria-label", ariaLabel);
  if (onClick) button.addEventListener("click", onClick);
  return button;
}

export function createTownMapView({
  nav,
  getPlayer,
  getWinter,
  getTrainCars,
  getOthers,
  onWaypointChange,
}) {
  const view = createMapView(TOWN_MAP_BOUNDS);
  const pins = [];
  const listButtons = new Map();
  let width = 0;
  let height = 0;
  let dpr = 1;
  let active = false;
  let lastSelected = "";
  let lastSelectedMeta = "";
  let lastCancelVisible = null;
  let lastListText = new Map();

  const root = document.createElement("div");
  root.className = "town-map-view";
  const stage = document.createElement("div");
  stage.className = "town-map-stage";
  const canvas = document.createElement("canvas");
  canvas.className = "town-map-canvas";
  canvas.width = 800;
  canvas.height = 560;
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "Town map, north is up. Use the place buttons or tap a pin to set a waypoint.");
  canvas.textContent = "Town map with pins for Grommet's Grooves and Rivet Works.";
  const hint = document.createElement("p");
  hint.className = "map-hint";
  hint.textContent = "North is up · drag to pan · pinch or wheel to zoom · tap a pin to set a waypoint";
  stage.append(canvas, hint);

  const side = document.createElement("aside");
  side.className = "town-map-side";
  const selectedBox = document.createElement("div");
  selectedBox.className = "map-selected";
  selectedBox.setAttribute("aria-live", "polite");
  const selectedName = document.createElement("strong");
  const selectedMeta = document.createElement("span");
  selectedBox.append(selectedName, selectedMeta);

  const tools = document.createElement("div");
  tools.className = "map-tools";
  tools.setAttribute("role", "group");
  tools.setAttribute("aria-label", "Map view controls");
  const zoomOut = makeButton("−", "map-tool", () => zoomBy(1 / 1.35), "Zoom out");
  const zoomIn = makeButton("+", "map-tool", () => zoomBy(1.35), "Zoom in");
  const resetButton = makeButton("Reset view", "map-tool wide", () => {
    resetExpandedView(view, TOWN_MAP_BOUNDS);
    draw();
  });
  const recenterButton = makeButton("Center on me", "map-tool wide", () => {
    recenterExpandedView(view, getPlayer().pos, width, height, TOWN_MAP_BOUNDS);
    draw();
  });
  tools.append(zoomOut, zoomIn, resetButton, recenterButton);

  const placeHeading = document.createElement("h3");
  placeHeading.textContent = "Places on the map";
  const pinList = document.createElement("div");
  pinList.className = "map-pin-list";
  pinList.setAttribute("role", "group");
  pinList.setAttribute("aria-label", "Places on the map");
  for (const attraction of ATTRACTIONS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "map-pin-button";
    button.dataset.poi = attraction.id;
    const name = document.createElement("strong");
    name.textContent = attraction.name;
    const meta = document.createElement("span");
    meta.textContent = attraction.purpose;
    button.append(name, meta);
    button.addEventListener("click", () => chooseAttraction(attraction.id));
    pinList.append(button);
    listButtons.set(attraction.id, { button, meta });
    lastListText.set(attraction.id, "");
  }

  const cancelButton = makeButton("Cancel waypoint", "btn quiet small map-cancel-waypoint", () => {
    cancelWaypoint(nav);
    syncDom();
    draw();
    onWaypointChange?.(null);
  });
  cancelButton.hidden = true;

  side.append(selectedBox, tools, placeHeading, pinList, cancelButton);
  root.append(stage, side);
  const ctx = canvas.getContext("2d");

  function chooseAttraction(id) {
    const attraction = getAttraction(id);
    if (!attraction) return;
    selectAttraction(nav, id);
    setWaypoint(nav, id);
    syncDom();
    draw();
    onWaypointChange?.(attraction);
  }

  function zoomBy(factor) {
    if (!width || !height) return;
    zoomExpandedView(view, factor, width / 2, height / 2, width, height, TOWN_MAP_BOUNDS);
    draw();
  }

  function syncCanvasSize() {
    const cssWidth = canvas.clientWidth;
    const cssHeight = canvas.clientHeight;
    if (cssWidth < 1 || cssHeight < 1) return false;
    const nextDpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    const nextWidth = Math.round(cssWidth * nextDpr);
    const nextHeight = Math.round(cssHeight * nextDpr);
    if (canvas.width !== nextWidth || canvas.height !== nextHeight || dpr !== nextDpr) {
      canvas.width = nextWidth;
      canvas.height = nextHeight;
    }
    width = cssWidth;
    height = cssHeight;
    dpr = nextDpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return true;
  }

  function syncDom() {
    const selected = nav.selectedId ? getAttraction(nav.selectedId) : null;
    const waypoint = nav.waypointId ? getAttraction(nav.waypointId) : null;
    const focus = selected ?? waypoint;
    const player = getPlayer();
    const distance = focus ? Math.max(0, Math.round(distanceToAttraction(focus.id, player.pos))) : 0;
    const selectedNameText = focus?.name ?? "No place selected";
    const selectedMetaText = focus
      ? `${distance} m away · ${nav.waypointId === focus.id ? "Waypoint active" : "Tap a place pin to set a waypoint"}`
      : "Tap a place pin to set a waypoint.";
    if (lastSelected !== selectedNameText) {
      setText(selectedName, selectedNameText);
      lastSelected = selectedNameText;
    }
    if (lastSelectedMeta !== selectedMetaText) {
      setText(selectedMeta, selectedMetaText);
      lastSelectedMeta = selectedMetaText;
    }
    const cancelVisible = Boolean(nav.waypointId);
    if (lastCancelVisible !== cancelVisible) {
      cancelButton.hidden = !cancelVisible;
      lastCancelVisible = cancelVisible;
    }
    for (const attraction of ATTRACTIONS) {
      const entry = listButtons.get(attraction.id);
      if (!entry) continue;
      const isSelected = nav.selectedId === attraction.id;
      const isWaypoint = nav.waypointId === attraction.id;
      const meters = Math.max(0, Math.round(distanceToAttraction(attraction.id, player.pos)));
      const label = `${attraction.name}, ${meters} metres${isWaypoint ? ", waypoint active" : ""}`;
      const text = `${meters} m away${isWaypoint ? " · Waypoint active" : ""}`;
      if (entry.button.getAttribute("aria-pressed") !== String(isSelected)) {
        entry.button.setAttribute("aria-pressed", String(isSelected));
      }
      if (entry.button.getAttribute("aria-label") !== label) {
        entry.button.setAttribute("aria-label", label);
      }
      entry.button.dataset.waypoint = String(isWaypoint);
      if (lastListText.get(attraction.id) !== text) {
        setText(entry.meta, text);
        lastListText.set(attraction.id, text);
      }
    }
  }

  function draw() {
    if (!active) return;
    if (!syncCanvasSize()) return;
    drawExpandedMap(ctx, {
      width,
      height,
      bounds: TOWN_MAP_BOUNDS,
      view,
      player: getPlayer(),
      nav,
      winter: getWinter(),
      trainCars: getTrainCars(),
      others: getOthers(),
      attractions: ATTRACTIONS,
      pins,
    });
  }

  function refresh() {
    if (!active) return;
    draw();
    syncDom();
  }

  function localPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  const pointers = new Map();
  let pinchDistance = 0;
  let dragMoved = false;

  canvas.addEventListener("pointerdown", (event) => {
    if (!active) return;
    event.preventDefault();
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      /* pointer capture is best effort */
    }
    const point = localPoint(event);
    pointers.set(event.pointerId, {
      x: point.x,
      y: point.y,
      startX: point.x,
      startY: point.y,
    });
    if (pointers.size === 1) dragMoved = false;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
      dragMoved = true;
    }
  });

  canvas.addEventListener("pointermove", (event) => {
    if (!active || !pointers.has(event.pointerId)) return;
    event.preventDefault();
    const previous = pointers.get(event.pointerId);
    const next = localPoint(event);
    if (pointers.size >= 2) {
      pointers.set(event.pointerId, { ...previous, x: next.x, y: next.y });
      const [a, b] = [...pointers.values()].slice(0, 2);
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDistance > 0 && distance > 0) {
        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        zoomExpandedView(view, distance / pinchDistance, midX, midY, width, height, TOWN_MAP_BOUNDS);
        pinchDistance = distance;
        draw();
      }
      return;
    }
    const dx = next.x - previous.x;
    const dy = next.y - previous.y;
    if (Math.hypot(next.x - previous.startX, next.y - previous.startY) > 6) dragMoved = true;
    pointers.set(event.pointerId, { ...previous, x: next.x, y: next.y });
    if (dragMoved) {
      panExpandedView(view, dx, dy, width, height, TOWN_MAP_BOUNDS);
      draw();
    }
  });

  function endPointer(event) {
    if (!pointers.has(event.pointerId)) return;
    const point = pointers.get(event.pointerId);
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinchDistance = 0;
    if (pointers.size === 0 && !dragMoved && active) {
      const id = pickMapPin(pins, point.x, point.y, MAP_TOUCH_RADIUS);
      if (id) chooseAttraction(id);
    }
  }
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", (event) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinchDistance = 0;
    dragMoved = true;
  });

  canvas.addEventListener("wheel", (event) => {
    if (!active) return;
    event.preventDefault();
    const point = localPoint(event);
    zoomExpandedView(view, event.deltaY < 0 ? 1.15 : 1 / 1.15, point.x, point.y, width, height, TOWN_MAP_BOUNDS);
    draw();
  }, { passive: false });

  canvas.addEventListener("keydown", (event) => {
    if (!active) return;
    let handled = true;
    if (event.key === "ArrowLeft") panExpandedView(view, -48, 0, width, height, TOWN_MAP_BOUNDS);
    else if (event.key === "ArrowRight") panExpandedView(view, 48, 0, width, height, TOWN_MAP_BOUNDS);
    else if (event.key === "ArrowUp") panExpandedView(view, 0, -48, width, height, TOWN_MAP_BOUNDS);
    else if (event.key === "ArrowDown") panExpandedView(view, 0, 48, width, height, TOWN_MAP_BOUNDS);
    else if (event.key === "+" || event.key === "=") zoomBy(1.35);
    else if (event.key === "-") zoomBy(1 / 1.35);
    else if (event.key === "0") {
      resetExpandedView(view, TOWN_MAP_BOUNDS);
      draw();
    } else if (event.key.toLowerCase() === "r") {
      recenterExpandedView(view, getPlayer().pos, width, height, TOWN_MAP_BOUNDS);
      draw();
    } else handled = false;
    if (handled) {
      event.preventDefault();
      if (!["+", "=", "-", "0", "r", "R"].includes(event.key)) draw();
    }
  });

  return {
    root,
    canvas,
    activate() {
      active = true;
      resetExpandedView(view, TOWN_MAP_BOUNDS);
      lastSelected = "";
      lastSelectedMeta = "";
      lastCancelVisible = null;
      lastListText = new Map();
      refresh();
    },
    deactivate() {
      active = false;
      pointers.clear();
      pinchDistance = 0;
      dragMoved = false;
    },
    refresh,
    chooseAttraction,
  };
}
