// filename: server/src/public-works.js
// The rules of Cooperative Public Works (issue #59): server-authoritative
// material deliveries from mined bags into shared project stages. Pure
// functions over the `publicWorks` and `mine` parts of the world store, so
// every outcome is decided here and nowhere else.
//
// Deliveries are atomic: the world store clones its state, applies the bag
// debit and project credit in one synchronous update, then writes the durable
// snapshot. A request carries the resident's mining `seq` and an idempotency
// key; replays answer with the stored outcome and old requests fail stale.
// Contributors are stored pseudonymously; display names are only kept when a
// resident explicitly asks to be acknowledged.

import { AuthError } from "./errors.js";
import { MINE_DEFAULTS, minerSnapshot, spendMineResource } from "./mine.js";
import {
  PUBLIC_WORKS_CONTRACT,
  PUBLIC_WORKS_LIMITS,
  PUBLIC_WORKS_MATERIALS,
  PUBLIC_WORKS_PROJECT_IDS,
  publicWorksById,
  publicWorksMaterialTotals,
  publicWorksSnapshot,
  resolvePublicWorksRequirements,
} from "../../js/public-works-core.js";
import { randomToken, sanitizeDisplayName, sha256B64url } from "./util.js";

export const PUBLIC_WORKS_DEFAULTS = Object.freeze({
  enabled: false,
  requirements: Object.freeze({}),
  maxDelivery: PUBLIC_WORKS_LIMITS.maxDelivery,
  mineRules: MINE_DEFAULTS,
});

const copy = (value) => JSON.parse(JSON.stringify(value));
const refuse = (code, status = 409) => {
  throw new AuthError(code, status);
};
const refOf = (residentId) => sha256B64url(`rivet-public-works-actor-v1|${residentId}`).slice(0, 16);
const receiptId = (residentId, key) => sha256B64url(`rivet-public-works-v1|${residentId}|${key}`).slice(0, 22);
const emptyBag = () => Object.fromEntries(PUBLIC_WORKS_MATERIALS.map((material) => [material, 0]));

export function createPublicWorksState() {
  return { revision: 0, projects: {}, receipts: [], history: [] };
}

function freshProject(manifest, now) {
  return {
    id: manifest.id,
    manifestVersion: manifest.version ?? 1,
    delivered: emptyBag(),
    completed: false,
    completedAt: 0,
    contributors: {},
    recent: [],
    revision: 0,
    createdAt: now,
    updatedAt: now,
  };
}

function projectOf(works, manifest, now) {
  works.projects ??= {};
  return works.projects[manifest.id] ?? freshProject(manifest, now);
}

const SHAPES = {
  deliver: ["material", "amount", "acknowledge"],
};

/** Refuses anything that isn't exactly one bounded delivery to a known project. */
export function validatePublicWorksAction(raw, rules = PUBLIC_WORKS_DEFAULTS) {
  const { idempotencyKey, seq, act, projectId } = raw ?? {};
  if (typeof idempotencyKey !== "string" || !/^[A-Za-z0-9_-]{16,64}$/.test(idempotencyKey)) refuse("invalid_idempotency_key", 400);
  if (typeof act !== "string" || !Object.hasOwn(SHAPES, act)) refuse("invalid_action", 400);
  if (!Number.isSafeInteger(seq) || seq < 0) refuse("invalid_sequence", 400);
  if (typeof projectId !== "string" || !publicWorksById(projectId)) refuse("unknown_project", 404);
  const fields = SHAPES[act];
  if (Object.keys(raw).some((key) => !["idempotencyKey", "seq", "act", "projectId", ...fields].includes(key))) {
    refuse("invalid_payload", 400);
  }
  if (!PUBLIC_WORKS_MATERIALS.includes(raw.material)) refuse("invalid_material", 400);
  const max = Math.min(Number.isInteger(rules?.maxDelivery) ? rules.maxDelivery : PUBLIC_WORKS_LIMITS.maxDelivery, PUBLIC_WORKS_LIMITS.maxDelivery);
  if (!Number.isSafeInteger(raw.amount) || raw.amount < 1 || raw.amount > max) refuse("invalid_amount", 400);
  if (raw.acknowledge !== undefined && typeof raw.acknowledge !== "boolean") refuse("invalid_payload", 400);
  return {
    act,
    key: idempotencyKey,
    seq,
    projectId,
    material: raw.material,
    amount: raw.amount,
    acknowledge: raw.acknowledge === true,
  };
}

/** The stored outcome of a request already carried out, or null. */
export function findPublicWorksReceipt(works, residentId, key, fingerprint) {
  const id = receiptId(residentId, key);
  const receipt = works.receipts?.find((entry) => entry.id === id);
  if (!receipt) return null;
  if (receipt.fingerprint !== fingerprint) refuse("idempotency_conflict");
  return copy(receipt.outcome);
}

function pruneReceipts(works, now) {
  works.receipts = (works.receipts ?? []).filter((receipt) => receipt.at > now - PUBLIC_WORKS_LIMITS.receiptTtlMs);
  if (works.receipts.length > PUBLIC_WORKS_LIMITS.receipts) {
    works.receipts = works.receipts.slice(-PUBLIC_WORKS_LIMITS.receipts);
  }
}

/** Carries out one delivery on a draft of the world state. Throws without touching the store if refused. */
export function applyPublicWorksDelivery(
  works,
  mine,
  residentId,
  action,
  fingerprint,
  now,
  rules = PUBLIC_WORKS_DEFAULTS,
  { residentName = "", notices = null } = {},
) {
  const manifest = publicWorksById(action.projectId);
  if (!manifest) refuse("unknown_project", 404);
  const requirements = rules?.requirements ?? {};
  const stages = resolvePublicWorksRequirements(manifest, requirements);
  const totals = publicWorksMaterialTotals(stages);
  const before = projectOf(works, manifest, now);
  const beforeCopy = copy(before);
  const delivered = before.delivered ?? emptyBag();
  const remaining = Math.max(0, (totals[action.material] ?? 0) - (delivered[action.material] ?? 0));
  if (remaining <= 0) refuse("material_not_needed");
  if (action.amount > remaining) refuse("over_delivery");

  const spent = spendMineResource(
    mine,
    residentId,
    { material: action.material, amount: action.amount, seq: action.seq },
    now,
    rules?.mineRules ?? MINE_DEFAULTS,
  );

  const project = copy(beforeCopy);
  project.delivered = { ...emptyBag(), ...project.delivered };
  project.delivered[action.material] = (project.delivered[action.material] ?? 0) + action.amount;
  project.updatedAt = now;
  if (!Number.isFinite(project.createdAt)) project.createdAt = now;

  const beforeScan = publicWorksSnapshot(manifest, beforeCopy, { requirements, now });
  const scan = publicWorksSnapshot(manifest, project, { requirements, now });
  const completedStageIds = [];
  for (const stage of scan.stages) {
    const prior = beforeScan.stages.find((entry) => entry.id === stage.id);
    if (stage.status === "complete" && prior?.status !== "complete") completedStageIds.push(stage.id);
  }
  const completedNow = !beforeScan.completed && scan.completed;
  project.completed = scan.completed;
  project.completedAt = scan.completed ? (completedNow ? now : project.completedAt || now) : 0;

  const ref = refOf(residentId);
  const contributor = project.contributors[ref] ?? { amount: 0, byMaterial: emptyBag(), lastAt: 0 };
  contributor.amount += action.amount;
  contributor.byMaterial = { ...emptyBag(), ...contributor.byMaterial };
  contributor.byMaterial[action.material] = (contributor.byMaterial[action.material] ?? 0) + action.amount;
  contributor.acknowledge = action.acknowledge === true;
  contributor.name = action.acknowledge === true ? sanitizeDisplayName(residentName) : null;
  contributor.lastAt = now;
  project.contributors[ref] = contributor;
  if (action.acknowledge !== true) {
    scrubAcknowledgement(project, ref);
    for (const entry of works.history ?? []) scrubAcknowledgement(entry?.snapshot, ref);
  }
  const ranked = Object.entries(project.contributors).sort((a, b) => (a[1].lastAt ?? 0) - (b[1].lastAt ?? 0));
  while (ranked.length > PUBLIC_WORKS_LIMITS.contributorsStored) {
    const [key] = ranked.shift();
    delete project.contributors[key];
  }

  project.recent = [
    ...(project.recent ?? []),
    {
      material: action.material,
      amount: action.amount,
      acknowledge: action.acknowledge === true,
      name: action.acknowledge === true ? sanitizeDisplayName(residentName) : null,
      ref,
      at: now,
    },
  ].slice(-24);

  project.revision = (before.revision ?? 0) + 1;
  works.projects[manifest.id] = project;
  works.revision = (works.revision ?? 0) + 1;
  pruneReceipts(works, now);
  const outcome = {
    projectId: manifest.id,
    material: action.material,
    amount: action.amount,
    acknowledge: action.acknowledge === true,
    completed: project.completed,
    completedNow,
    stageCompleted: completedStageIds,
    progress: scan.percent,
    delivered: scan.delivered,
    bag: spent.bag,
    seq: spent.seq,
  };
  works.receipts.push({
    id: receiptId(residentId, action.key),
    fingerprint,
    at: now,
    outcome: copy(outcome),
  });
  if (completedNow && Array.isArray(notices)) {
    notices.push({
      id: randomToken(10),
      kind: "public-works",
      projectId: manifest.id,
      text: `${manifest.name} is complete! Thanks to every resident who mined and delivered materials.`,
      createdAt: now,
    });
    if (notices.length > 50) notices.splice(0, notices.length - 50);
  }
  return outcome;
}

/** What every browser sees; names appear only when a contributor opted in. */
export function publicPublicWorksState(works, mine, residentId, now, rules = PUBLIC_WORKS_DEFAULTS, { unavailableReason = null } = {}) {
  if (unavailableReason) return { available: false, at: now, reason: unavailableReason };
  const projects = PUBLIC_WORKS_PROJECT_IDS.map((id) => {
    const manifest = publicWorksById(id);
    const project = works?.projects?.[id] ?? null;
    return publicWorksSnapshot(manifest, project, { requirements: rules?.requirements ?? {}, now });
  });
  const youMiner = minerSnapshot(mine, residentId, now);
  const ref = refOf(residentId);
  let contributed = 0;
  for (const project of Object.values(works?.projects ?? {})) {
    contributed += Math.max(0, project?.contributors?.[ref]?.amount ?? 0);
  }
  return {
    available: true,
    at: now,
    contract: PUBLIC_WORKS_CONTRACT,
    revision: works?.revision ?? 0,
    activeProjectId: PUBLIC_WORKS_PROJECT_IDS[0],
    projects,
    you: {
      seq: youMiner.seq,
      bag: youMiner.bag,
      tokens: youMiner.tokens,
      contributed,
    },
    rules: {
      maxDelivery: Math.min(Number.isInteger(rules?.maxDelivery) ? rules.maxDelivery : PUBLIC_WORKS_LIMITS.maxDelivery, PUBLIC_WORKS_LIMITS.maxDelivery),
      materials: [...PUBLIC_WORKS_MATERIALS],
      contract: PUBLIC_WORKS_CONTRACT,
    },
  };
}

/** Clear one resident's acknowledgement from a project or an archived snapshot. */
function scrubAcknowledgement(record, ref) {
  if (!record) return;
  const contributor = record.contributors?.[ref];
  if (contributor) {
    contributor.acknowledge = false;
    contributor.name = null;
  }
  if (Array.isArray(record.recent)) {
    for (const entry of record.recent) {
      if (entry?.ref === ref) {
        entry.acknowledge = false;
        entry.name = null;
      }
    }
  }
}

/** Remove a deleted resident's acknowledgement and reference, keeping aggregate totals. */
export function forgetPublicWorksContributor(works, residentId) {
  const ref = refOf(residentId);
  let forgotten = false;
  const scrub = (project) => {
    if (!project) return;
    if (project.contributors?.[ref]) {
      delete project.contributors[ref];
      forgotten = true;
    }
    if (Array.isArray(project.recent)) {
      for (const entry of project.recent) {
        if (entry?.ref === ref) {
          entry.acknowledge = false;
          entry.name = null;
          delete entry.ref;
          forgotten = true;
        }
      }
    }
  };
  for (const project of Object.values(works?.projects ?? {})) scrub(project);
  for (const entry of works?.history ?? []) scrub(entry?.snapshot);
  return forgotten;
}

// ---------- Operator controls: reset and rollback ----------

export function resetPublicWorks(works, manifest, requirements, now) {
  works.projects ??= {};
  works.history ??= [];
  const current = works.projects[manifest.id] ?? freshProject(manifest, now);
  const next = freshProject(manifest, now);
  next.createdAt = current.createdAt ?? now;
  next.revision = (current.revision ?? 0) + 1;
  works.history.push({
    at: now,
    projectId: manifest.id,
    snapshot: copy(current),
    resetRevision: next.revision,
  });
  if (works.history.length > PUBLIC_WORKS_LIMITS.history) {
    works.history = works.history.slice(-PUBLIC_WORKS_LIMITS.history);
  }
  works.projects[manifest.id] = next;
  works.revision = (works.revision ?? 0) + 1;
  return projectPublicSummary(manifest, next, requirements, now);
}

export function rollbackPublicWorks(works, manifest, requirements, now) {
  works.history ??= [];
  let index = -1;
  for (let i = works.history.length - 1; i >= 0; i--) {
    if (works.history[i]?.projectId === manifest.id) {
      index = i;
      break;
    }
  }
  if (index < 0) refuse("nothing_to_rollback");
  const entry = works.history[index];
  const previous = works.projects?.[manifest.id] ?? freshProject(manifest, now);
  const expectedRevision = Number.isInteger(entry.resetRevision)
    ? entry.resetRevision
    : (entry.snapshot?.revision ?? 0) + 1;
  if ((previous.revision ?? 0) !== expectedRevision) refuse("rollback_conflict");
  works.history.splice(index, 1);
  const restored = copy(entry.snapshot);
  restored.revision = (previous.revision ?? 0) + 1;
  restored.updatedAt = now;
  works.projects ??= {};
  works.projects[manifest.id] = restored;
  works.revision = (works.revision ?? 0) + 1;
  return projectPublicSummary(manifest, restored, requirements, now);
}

function projectPublicSummary(manifest, project, requirements, now) {
  const snapshot = publicWorksSnapshot(manifest, project, { requirements, now });
  return {
    id: manifest.id,
    revision: snapshot.revision,
    completed: snapshot.completed,
    percent: snapshot.percent,
    stagesComplete: snapshot.stagesComplete,
    stageCount: snapshot.stageCount,
    delivered: snapshot.delivered,
    contributors: snapshot.contributors.length,
    updatedAt: snapshot.updatedAt,
  };
}

export function publicWorksSummary(works, now, rules = PUBLIC_WORKS_DEFAULTS) {
  const projects = {};
  for (const id of PUBLIC_WORKS_PROJECT_IDS) {
    const manifest = publicWorksById(id);
    const project = works?.projects?.[id] ?? null;
    if (!project) {
      projects[id] = { revision: 0, completed: false, percent: 0, delivered: emptyBag() };
      continue;
    }
    projects[id] = projectPublicSummary(manifest, project, rules?.requirements ?? {}, now);
  }
  return {
    revision: works?.revision ?? 0,
    projects,
    receipts: works?.receipts?.length ?? 0,
    snapshots: works?.history?.length ?? 0,
  };
}
