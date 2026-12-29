// filename: js/public-works-panel.js
// Responsive Cooperative Public Works panel (issue #59): project noticeboard,
// stage list, material requirements, bag counts, delivery controls, optional
// acknowledgement and a completion notice. Every string becomes a DOM text node.

import { el } from "./dom.js";
import {
  PUBLIC_WORKS,
  PUBLIC_WORKS_LIMITS,
  PUBLIC_WORKS_MATERIAL_INFO,
  PUBLIC_WORKS_MATERIALS,
  describePublicWorksError,
} from "./public-works-core.js";

export function createPublicWorksPanel({ manifest = PUBLIC_WORKS, onDeliver, initialState = null }) {
  let state = initialState;
  let busy = false;
  let unavailableCode = "";

  const statusNode = el("p", { className: "pw-status", role: "status", "aria-live": "polite" });
  const errorNode = el("p", { className: "error pw-error", role: "alert", hidden: true });
  const noticeNode = el("p", { className: "pw-notice", role: "status", hidden: true });

  const titleNode = el("strong", { className: "pw-title" }, manifest.name);
  const descriptionNode = el("p", { className: "note" }, manifest.description);
  const stageLine = el("p", { className: "pw-stage-line" });
  const percentNode = el("span", { className: "pw-percent" }, "0%");
  const barFill = el("div", { className: "pw-bar-fill" });
  const bar = el(
    "div",
    { className: "pw-bar", role: "progressbar", "aria-label": "Construction progress", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": 0 },
    barFill,
  );
  const stagesList = el("ol", { className: "pw-stages", "aria-label": "Construction stages" });
  const completionNode = el("div", { className: "pw-complete", hidden: true });

  const materialRows = new Map();
  const materialList = el("div", { className: "pw-materials" });
  for (const material of PUBLIC_WORKS_MATERIALS) {
    const info = PUBLIC_WORKS_MATERIAL_INFO[material];
    const needNode = el("span", { className: "pw-need" });
    const bagNode = el("span", { className: "pw-bag" });
    const one = el("button", { type: "button", className: "btn small", "data-amount": "1" }, "1");
    const five = el("button", { type: "button", className: "btn small", "data-amount": "5" }, "5");
    const most = el("button", { type: "button", className: "btn small" }, "Max");
    const buttons = [one, five, most];
    const submit = async (amount) => {
      if (busy) return;
      busy = true;
      errorNode.hidden = true;
      try {
        const result = await onDeliver({
          projectId: manifest.id,
          material,
          amount,
          acknowledge: acknowledge.checked === true,
        });
        const delivered = result?.outcome?.amount ?? amount;
        const stageWords = result?.outcome?.stageCompleted?.length ? " A stage is complete!" : "";
        statusNode.textContent = `Delivered ${delivered} ${info.name.toLowerCase()} to ${manifest.name}.${stageWords}`;
        noticeNode.textContent = "";
        noticeNode.hidden = true;
      } catch (error) {
        errorNode.textContent = describePublicWorksError(error?.code ?? error?.message);
        errorNode.hidden = false;
      } finally {
        busy = false;
        render();
      }
    };
    one.addEventListener("click", () => void submit(1));
    five.addEventListener("click", () => void submit(5));
    most.addEventListener("click", () => {
      const row = materialRows.get(material);
      void submit(row?.maxAmount ?? 1);
    });
    const row = el(
      "div",
      { className: "pw-material", "data-material": material },
      el("span", { className: "pw-swatch", style: `background:${info.color}`, "aria-hidden": "true" }),
      el("div", { className: "pw-material-copy" }, el("b", {}, info.name), el("div", { className: "pw-counts" }, needNode, bagNode)),
      el("div", { className: "pw-deliver-buttons" }, ...buttons),
    );
    materialRows.set(material, { row, needNode, bagNode, one, five, most, buttons, maxAmount: 1 });
    materialList.append(row);
  }

  const acknowledge = el("input", { type: "checkbox" });
  acknowledge.addEventListener("change", () => {
    statusNode.textContent = acknowledge.checked
      ? "Your signed resident name will be thanked on the noticeboard and in this panel."
      : "Deliveries stay anonymous; your name will not be shown.";
  });
  const ackLabel = el(
    "label",
    { className: "inline-check pw-ack" },
    acknowledge,
    el("span", {}, "Acknowledge my contributions with my resident name (optional)"),
  );

  const contributorsList = el("ul", { className: "pw-contributors" });
  const recentList = el("ul", { className: "pw-recent" });
  const rulesNote = el(
    "p",
    { className: "note pw-rules" },
    "Deliveries move mined materials straight from your bag in one atomic server transaction. Resources are fictional game items with no real-money value. Players cannot reset or roll back the project; a project owner/operator can review a reset.",
  );

  const project = () => {
    const view = state?.publicWorks;
    if (!view?.available) return null;
    return (view.projects ?? []).find((entry) => entry.id === manifest.id) ?? null;
  };

  function render() {
    const view = state?.publicWorks;
    const projectView = project();
    const available = view?.available === true && projectView !== null;
    if (!available) {
      unavailableCode = view?.reason ?? "service_offline";
      statusNode.textContent = describePublicWorksError(unavailableCode);
    } else if (unavailableCode) {
      unavailableCode = "";
      statusNode.textContent = "";
    }
    if (!projectView) {
      stageLine.textContent = "Project progress is unavailable right now.";
      bar.setAttribute("aria-valuenow", 0);
      barFill.style.width = "0%";
      percentNode.textContent = "0%";
      stagesList.replaceChildren(el("li", { className: "pw-stage locked" }, el("span", {}, "Waiting for the town service.")));
      completionNode.hidden = true;
      for (const row of materialRows.values()) {
        row.needNode.textContent = "Need: n/a";
        row.bagNode.textContent = "Bag: n/a";
        for (const button of row.buttons) button.disabled = true;
      }
      contributorsList.replaceChildren(el("li", { className: "note" }, "No contributors yet."));
      recentList.replaceChildren(el("li", { className: "note" }, "No deliveries yet."));
      return;
    }
    const percent = Math.max(0, Math.min(1, projectView.percent ?? 0));
    const pct = Math.round(percent * 100);
    percentNode.textContent = `${pct}%`;
    barFill.style.width = `${pct}%`;
    bar.setAttribute("aria-valuenow", String(pct));
    const activeStage = projectView.stages.find((stage) => stage.status === "active");
    stageLine.textContent = projectView.completed
      ? `All ${projectView.stageCount} stages complete`
      : activeStage
        ? `Stage ${projectView.stagesComplete + 1} of ${projectView.stageCount}: ${activeStage.name}`
        : `${projectView.stagesComplete} of ${projectView.stageCount} stages complete`;
    stagesList.replaceChildren(
      ...projectView.stages.map((stage, index) => {
        const parts = Object.entries(stage.materials).map(([material, amount]) => {
          const label = PUBLIC_WORKS_MATERIAL_INFO[material].name;
          const remaining = stage.remaining?.[material] ?? 0;
          return stage.status === "complete" ? `${amount} ${label}` : remaining > 0 ? `${remaining} ${label} left` : `${label} ready`;
        });
        return el(
          "li",
          { className: `pw-stage ${stage.status}` },
          el("span", { className: "pw-stage-index" }, stage.status === "complete" ? "✓" : String(index + 1)),
          el(
            "div",
            {},
            el("b", {}, stage.name),
            el("small", {}, stage.status === "complete" ? "Complete" : stage.status === "active" ? "Building now" : "Locked until earlier stages finish"),
            el("span", { className: "pw-stage-needs" }, parts.join(" · ")),
          ),
        );
      }),
    );
    completionNode.hidden = !projectView.completed;
    if (projectView.completed) {
      completionNode.replaceChildren(
        el("h3", {}, "Complete!"),
        el(
          "p",
          {},
          projectView.completedAt
            ? `The ceremony lights are on. Finished ${new Date(projectView.completedAt).toLocaleString()}.`
            : "The ceremony lights are on.",
        ),
      );
    }
    const bag = view?.you?.bag ?? {};
    const maxDelivery = view?.rules?.maxDelivery ?? PUBLIC_WORKS_LIMITS.maxDelivery;
    for (const material of PUBLIC_WORKS_MATERIALS) {
      const row = materialRows.get(material);
      const remaining = projectView.remaining?.[material] ?? 0;
      const have = Math.max(0, Math.floor(bag[material] ?? 0));
      const maxAmount = Math.max(0, Math.min(have, remaining, maxDelivery));
      row.maxAmount = maxAmount;
      row.needNode.textContent = remaining > 0 ? `Need ${remaining}` : "Full";
      row.bagNode.textContent = `Bag ${have}`;
      row.one.disabled = busy || !available || maxAmount < 1 || remaining <= 0;
      row.five.disabled = busy || !available || maxAmount < 1 || remaining <= 0;
      row.most.disabled = busy || !available || maxAmount < 1 || remaining <= 0;
      row.most.textContent = maxAmount > 0 ? `Max (${maxAmount})` : "Max";
      row.row.classList.toggle("unneeded", remaining <= 0);
    }
    const contributors = projectView.contributors ?? [];
    contributorsList.replaceChildren(
      ...(contributors.length
        ? contributors.map((entry) =>
            el(
              "li",
              {},
              el("b", {}, entry.name ?? "A resident"),
              el("span", {}, `${entry.amount} material${entry.amount === 1 ? "" : "s"}`),
            ),
          )
        : [el("li", { className: "note" }, "No contributors yet. Deliver materials to be first.")]),
    );
    const recent = projectView.recent ?? [];
    recentList.replaceChildren(
      ...(recent.length
        ? recent.map((entry) =>
            el(
              "li",
              {},
              el("b", {}, entry.name ?? "A resident"),
              el("span", {}, `delivered ${entry.amount} ${PUBLIC_WORKS_MATERIAL_INFO[entry.material].name}`),
            ),
          )
        : [el("li", { className: "note" }, "No deliveries yet.")]),
    );
  }

  const root = el(
    "div",
    { className: "public-works-panel", "data-project": manifest.id },
    el("div", { className: "pw-header" }, el("div", {}, titleNode, descriptionNode), el("span", { className: "pw-badge" }, "COOPERATIVE")),
    el("div", { className: "pw-progress" }, el("div", { className: "pw-progress-head" }, stageLine, percentNode), bar),
    completionNode,
    el("h3", {}, "Construction stages"),
    stagesList,
    el("h3", {}, "Deliver mined materials"),
    el("p", { className: "note" }, "Deliver from your cavern bag. Each action is saved for everyone and shown on the construction site."),
    ackLabel,
    materialList,
    statusNode,
    errorNode,
    noticeNode,
    el("h3", {}, "Contributors"),
    contributorsList,
    el("h3", {}, "Recent deliveries"),
    recentList,
    rulesNote,
  );

  render();
  return {
    node: root,
    refresh(nextState) {
      state = nextState;
      render();
    },
    dispose() {
      busy = false;
    },
  };
}
