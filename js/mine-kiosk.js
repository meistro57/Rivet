// filename: js/mine-kiosk.js
// The miner's bag, and the supply stall's trades. Nodes are updated in place so
// a refresh from the town service never steals keyboard focus.

import { el } from "./dom.js";
import { MATERIALS, OFFERS, bagCount } from "./mine-core.js";
import { describeWorldError } from "./world-kiosk.js";

const words = (cost) => Object.entries(cost).map(([m, n]) => `${n} ${MATERIALS[m].name.toLowerCase()}`).join(" + ");

export const bagLine = (view) => `Bag ${bagCount(view.you.bag)}/${view.rules.bagLimit} · Dynamite ${view.you.tokens}`;

/** `shop` adds the trades. `trade(offerId)` returns a promise. */
export function createMineView({ shop = false, trade }) {
  const banner = el("p", { className: "note banner" });
  const counts = Object.fromEntries(Object.keys(MATERIALS).map((m) => [m, el("b", {}, "0")]));
  const bag = el(
    "ul",
    { className: "mine-bag" },
    ...Object.entries(MATERIALS).map(([id, m]) => el("li", {}, el("i", { "aria-hidden": "true", style: `background:${m.color}` }), `${m.name} `, counts[id])),
  );
  const sticks = el("p", { className: "works-result" });
  const status = el("p", { className: "note", role: "status" });
  const error = el("p", { className: "error", role: "alert", hidden: true });
  let view = null;
  let busy = false;

  const offers = OFFERS.map((offer) => {
    const button = el("button", { type: "button", className: "btn small", "aria-label": `Trade ${words(offer.cost)} for one stick of dynamite` }, "Trade");
    button.addEventListener("click", async () => {
      if (busy || button.getAttribute("aria-disabled") === "true") return;
      busy = true;
      error.hidden = true;
      status.textContent = "Counting it out…";
      try {
        await trade(offer.id);
        status.textContent = "One stick of dynamite. Please don't juggle it.";
      } catch (e) {
        status.textContent = "";
        error.textContent = describeWorldError(e?.code);
        error.hidden = false;
      } finally {
        busy = false;
        refresh();
      }
    });
    return { offer, button, row: el("li", {}, el("div", { className: "issue-main" }, el("strong", {}, words(offer.cost)), el("span", {}, "for one stick of cartoon dynamite")), button) };
  });

  const open = el(
    "div",
    {},
    bag,
    sticks,
    ...(shop
      ? [el("h3", {}, "Trades"), el("ul", { className: "issue-list" }, ...offers.map((o) => o.row)), status, error]
      : [el("p", { className: "note" }, "Trade ore for dynamite at the supply stall in the Diggings.")]),
  );
  const node = el("div", { className: "kiosk-body works" }, banner, open);

  function refresh(state) {
    if (state?.mine) view = state.mine;
    const on = view?.available === true;
    open.hidden = !on;
    if (!on) {
      banner.textContent = `${describeWorldError(view?.reason ?? "service_offline")} You can still look around.`;
      return;
    }
    const { you, rules } = view;
    banner.textContent = `${you.strikesLeft} swings left today. Your bag is kept by the town, so it's the same on every device.`;
    for (const m of Object.keys(MATERIALS)) counts[m].textContent = String(you.bag[m]);
    sticks.textContent = `Bag: ${bagCount(you.bag)} of ${rules.bagLimit} pieces. Dynamite: ${you.tokens} of ${rules.tokenLimit}.`;
    for (const { offer, button } of offers) {
      const can = you.tokens < rules.tokenLimit && Object.entries(offer.cost).every(([m, n]) => you.bag[m] >= n);
      button.setAttribute("aria-disabled", String(!can));
    }
  }
  return { node, refresh };
}
