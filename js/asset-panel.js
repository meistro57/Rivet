// filename: js/asset-panel.js
// Diagnostics panel for the Asset Foundry: loaded assets and LODs, active
// chunks, triangles, draw calls, estimated GPU memory, load times and errors.

import { el } from "./dom.js";
import { formatBytes, formatMs } from "./asset-core.js";

export function createFoundryPanel({ getSnapshot }) {
  const summary = el("div", { className: "foundry-stats" });
  const status = el("p", { className: "note", role: "status" });
  const assetsBody = el("tbody");
  const chunksBody = el("tbody");
  const errors = el("ul", { className: "foundry-errors" });
  const budgetBar = el("div", { className: "foundry-meter" }, el("i", {}));
  const budgetText = el("span", { className: "note" });
  const root = el(
    "div",
    { className: "foundry-panel" },
    status,
    summary,
    el("h3", {}, "GPU budget"),
    el("div", { className: "foundry-budget" }, budgetBar, budgetText),
    el("h3", {}, "Loaded assets"),
    el("div", { className: "foundry-table-wrap" },
      el("table", { className: "foundry-table" },
        el("thead", {}, el("tr", {}, ...["Asset", "LOD", "State", "Tris", "Memory", "Load"].map((h) => el("th", {}, h)))),
        assetsBody,
      ),
    ),
    el("h3", {}, "Active chunks"),
    el("div", { className: "foundry-table-wrap" },
      el("table", { className: "foundry-table" },
        el("thead", {}, el("tr", {}, ...["Chunk", "LOD", "Instances", "Tris", "Draws", "Load"].map((h) => el("th", {}, h)))),
        chunksBody,
      ),
    ),
    el("h3", {}, "Errors and fallbacks"),
    errors,
    el("p", { className: "note" }, "Loads are same-origin GLBs with automatic low/medium/high LODs, shared geometry and materials, instanced scenery and procedural fallbacks on failure. Classic and Cinematic share this same scene data."),
  );

  const cell = (row, text, title = "") => {
    const td = el("td", { title }, String(text));
    row.append(td);
    return td;
  };
  const stat = (label) => {
    const value = el("b", {}, "0");
    const node = el("div", {}, el("span", {}, label), value);
    summary.append(node);
    return value;
  };
  const stats = {
    assets: stat("Loaded"),
    chunks: stat("Chunks"),
    lods: stat("High / Med / Low"),
    tris: stat("Scene tris"),
    draws: stat("Draw calls"),
    gpu: stat("GPU memory"),
    time: stat("Last load"),
    fallbacks: stat("Fallbacks"),
  };

  function refresh() {
    const s = getSnapshot();
    if (!s) return;
    status.textContent = s.manifestError
      ? `Manifest problem: ${s.manifestError} (showing procedural fallbacks)`
      : s.manifestLoaded
        ? `Manifest v${s.manifestVersion ?? "?"} · ${s.assetsCount} assets · ${s.activeChunks}/${s.totalChunks} chunks · ${s.pending} loading`
        : "Loading asset manifest…";
    stats.assets.textContent = String(s.loadedCount ?? 0);
    stats.chunks.textContent = String(s.activeChunks ?? 0);
    stats.lods.textContent = `${s.activeLods?.high ?? 0} / ${s.activeLods?.medium ?? 0} / ${s.activeLods?.low ?? 0}`;
    stats.tris.textContent = Number(s.triangles ?? 0).toLocaleString();
    stats.draws.textContent = String(s.drawCalls ?? 0);
    stats.gpu.textContent = formatBytes(s.gpuBytes ?? 0);
    const loads = Object.values(s.loadTimes ?? {});
    const last = loads.length ? Math.max(...loads) : s.manifestLoadMs ?? 0;
    stats.time.textContent = formatMs(last);
    stats.fallbacks.textContent = String(s.fallbacks ?? 0);
    const maxBytes = s.budget?.maxGpuBytes ?? 1;
    const ratio = Math.min(1, (s.gpuBytes ?? 0) / Math.max(1, maxBytes));
    budgetBar.style.width = `${Math.round(ratio * 100)}%`;
    budgetBar.classList.toggle("warn", ratio > 0.85);
    budgetText.textContent = `${s.budget?.usedTriangles ?? 0} / ${s.budget?.maxTriangles ?? 0} tris · ${formatBytes(s.budget?.usedGpuBytes ?? 0)} / ${formatBytes(maxBytes)}${s.budgetSkipped ? ` · ${s.budgetSkipped} skipped` : ""}`;
    assetsBody.replaceChildren();
    for (const a of s.loadedAssets ?? []) {
      const row = el("tr", {});
      cell(row, a.assetId);
      cell(row, a.lod);
      const state = cell(row, a.fallback ? `fallback: ${a.error ?? "error"}` : "loaded");
      if (a.fallback) state.classList.add("warn");
      cell(row, a.triangles);
      cell(row, formatBytes(a.gpuBytes));
      cell(row, formatMs(a.loadMs));
      assetsBody.append(row);
    }
    if (!(s.loadedAssets ?? []).length) assetsBody.append(el("tr", {}, el("td", { colSpan: 6, className: "note" }, "Nothing loaded yet.")));
    chunksBody.replaceChildren();
    for (const c of s.chunks ?? []) {
      const row = el("tr", {});
      cell(row, c.key);
      cell(row, c.lod);
      cell(row, c.instances);
      cell(row, c.triangles);
      cell(row, c.drawCalls);
      cell(row, formatMs(c.loadMs));
      chunksBody.append(row);
    }
    if (!(s.chunks ?? []).length) chunksBody.append(el("tr", {}, el("td", { colSpan: 6, className: "note" }, "Walk into the foundry to stream a chunk.")));
    const list = (s.errors ?? []).slice(-8).reverse();
    errors.replaceChildren(...list.map((e) => el("li", {}, `${e.assetId ?? "manifest"}${e.lod ? `:${e.lod}` : ""} — ${e.code}: ${e.message}`)));
    if (!list.length) errors.append(el("li", { className: "note" }, "None."));
  }

  refresh();
  return { node: root, refresh };
}
