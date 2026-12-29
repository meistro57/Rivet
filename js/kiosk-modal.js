// filename: js/kiosk-modal.js
// Reusable accessible storefront modal: aria-modal dialog, focus trap,
// Escape/close handling, backdrop click and focus restoration.

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export class KioskModal {
  constructor({ root }) {
    this.root = root;
    this.card = root?.querySelector?.(".kiosk-card") ?? null;
    if (!this.root || !this.card) throw new Error("kiosk modal root missing");
    this.isOpen = false;
    this.previousFocus = null;
    this.onClose = null;
    this.keyHandler = (event) => this.#onKeyDown(event);
    this.root.addEventListener("pointerdown", (event) => {
      if (event.target === this.root) this.close("backdrop");
    });
  }

  #onKeyDown(event) {
    if (!this.isOpen) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.close("escape");
      return;
    }
    if (event.key !== "Tab") return;
    const items = [...this.card.querySelectorAll(FOCUSABLE)].filter(
      (node) => node.offsetParent !== null || node === document.activeElement,
    );
    if (!items.length) {
      event.preventDefault();
      this.card.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  open({ title, content, onClose = null, presentation = "center" }) {
    if (this.isOpen) this.close("replaced");
    this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.onClose = onClose;
    const card = this.card;
    card.replaceChildren();
    const headingId = "kiosk-title";
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "btn quiet small kiosk-close";
    closeButton.textContent = "Close";
    closeButton.setAttribute("aria-label", `Close ${title}`);
    closeButton.addEventListener("click", () => this.close("close"));
    const header = document.createElement("div");
    header.className = "kiosk-head";
    const heading = document.createElement("h2");
    heading.id = headingId;
    heading.textContent = title;
    header.append(heading, closeButton);
    const body = document.createElement("div");
    body.className = "kiosk-content";
    body.append(content);
    card.append(header, body);
    card.setAttribute("aria-labelledby", headingId);
    this.root.classList?.toggle("theatre-desk", presentation === "theatre");
    this.root.hidden = false;
    this.isOpen = true;
    document.addEventListener("keydown", this.keyHandler, true);
    const focusTarget = body.querySelector(FOCUSABLE) ?? closeButton;
    setTimeout(() => focusTarget.focus?.({ preventScroll: true }), 0);
  }

  close(reason = "close") {
    if (!this.isOpen) return;
    this.isOpen = false;
    document.removeEventListener("keydown", this.keyHandler, true);
    this.root.hidden = true;
    this.root.classList?.remove("theatre-desk");
    this.card.replaceChildren();
    const restore = this.previousFocus;
    this.previousFocus = null;
    const callback = this.onClose;
    this.onClose = null;
    if (restore && typeof restore.focus === "function" && document.contains(restore)) {
      restore.focus({ preventScroll: true });
    }
    callback?.(reason);
  }
}
