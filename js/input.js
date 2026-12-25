// filename: js/input.js
// Keyboard and mouse, or an on-screen stick and buttons on touch screens.

const MOVE = { KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);

export class Input {
  constructor(canvas, { onLook, onZoom, onKey, onKeyUp = () => {} }) {
    this.enabled = false;
    this.keys = new Set();
    this.stick = { x: 0, y: 0 };
    this.touchRun = false;
    this.jumpHeld = false;
    this.jumpQueued = 0;

    addEventListener("keydown", (e) => {
      if (!this.enabled || typing() || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code in MOVE || e.code === "Space") {
        // Leave Space and arrows alone when a button or panel has focus.
        if (document.activeElement?.closest?.(".panel, button")) return;
        e.preventDefault();
      }
      if (e.code === "Space" && !e.repeat) this.jump();
      this.keys.add(e.code);
      if (!e.repeat) onKey(e);
    });
    addEventListener("keyup", (e) => {
      this.keys.delete(e.code);
      onKeyUp(e);
    });
    addEventListener("blur", () => this.release());

    // Mouse: click to steer with the pointer captured, or just drag.
    let drag = null;
    canvas.addEventListener("pointerdown", (e) => {
      if (!this.enabled) return;
      document.activeElement?.blur?.();
      canvas.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      if (e.pointerType === "mouse" && document.pointerLockElement !== canvas) {
        try {
          canvas.requestPointerLock()?.catch?.(() => {});
        } catch {
          /* dragging still works */
        }
      }
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!this.enabled) return;
      if (document.pointerLockElement === canvas) return onLook(e.movementX * 0.0026, e.movementY * 0.0022);
      if (drag?.id !== e.pointerId) return;
      const k = e.pointerType === "touch" ? 0.0062 : 0.005;
      onLook((e.clientX - drag.x) * k, (e.clientY - drag.y) * k * 0.8);
      drag.x = e.clientX;
      drag.y = e.clientY;
    });
    const end = (e) => {
      if (drag?.id === e.pointerId) drag = null;
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    canvas.addEventListener("wheel", (e) => this.enabled && onZoom(Math.sign(e.deltaY) * 0.6), { passive: true });
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());

    // Touch stick: push past the rim to run.
    const pad = document.getElementById("stick");
    const knob = pad.firstElementChild;
    let id = null;
    const move = (e) => {
      if (e.pointerId !== id) return;
      const r = pad.getBoundingClientRect();
      const half = r.width / 2;
      let x = (e.clientX - r.left - half) / half;
      let y = (e.clientY - r.top - half) / half;
      const d = Math.hypot(x, y);
      this.touchRun = d > 0.92;
      if (d > 1) {
        x /= d;
        y /= d;
      }
      this.stick = { x, y: -y };
      knob.style.transform = `translate(${x * half * 0.6}px, ${y * half * 0.6}px)`;
      pad.classList.toggle("run", this.touchRun);
    };
    pad.addEventListener("pointerdown", (e) => {
      id = e.pointerId;
      pad.setPointerCapture(id);
      move(e);
    });
    pad.addEventListener("pointermove", move);
    const drop = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      this.stick = { x: 0, y: 0 };
      this.touchRun = false;
      knob.style.transform = "";
      pad.classList.remove("run");
    };
    pad.addEventListener("pointerup", drop);
    pad.addEventListener("pointercancel", drop);
    document.getElementById("jump").addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this.jump();
    });
    this.cancel = () => {
      this.keys.clear();
      this.jumpQueued = 0;
      this.stick = { x: 0, y: 0 };
      this.touchRun = false;
      drag = null;
      if (id !== null) {
        try {
          pad.releasePointerCapture(id);
        } catch {
          /* capture may already be gone */
        }
      }
      id = null;
      knob.style.transform = "";
      pad.classList.remove("run");
    };
  }

  jump() {
    this.jumpQueued = performance.now() + 140; // forgives pressing a moment early
  }
  release() {
    this.cancel();
  }

  read() {
    if (!this.enabled) return { x: 0, y: 0, run: false, jump: false };
    let { x, y } = this.stick;
    for (const k of this.keys) if (MOVE[k]) [x, y] = [x + MOVE[k][0], y + MOVE[k][1]];
    const d = Math.hypot(x, y);
    if (d > 1) [x, y] = [x / d, y / d];
    return { x, y, run: this.touchRun || this.keys.has("ShiftLeft") || this.keys.has("ShiftRight"), jump: performance.now() < this.jumpQueued };
  }
}
