// filename: server/scripts/world-admin.js
// Operator-only CLI for Rivet's durable world store and scenario director.
// Run with an env file outside the repository, e.g.:
//   node --env-file="$HOME/.config/rivet-auth/test.env" scripts/world-admin.js status
// It prints no credentials and never contacts live services automatically.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadConfig } from "../src/config.js";
import { WorldService } from "../src/world-service.js";
import { WorldStore } from "../src/world-store.js";

const args = process.argv.slice(2);
const command = args[0] ?? "status";
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback = null) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

function output(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

let config;
try {
  config = loadConfig(process.env);
} catch (error) {
  console.error(`world-admin configuration error: ${error.message}`);
  process.exit(1);
}
if (!config.world?.enabled || !config.world.filePath) {
  console.error("WORLD_STATE_ENABLED and WORLD_STATE_FILE are required for world-admin.");
  process.exit(1);
}
if (config.deploymentProfile === "live") {
  console.error("world-admin refuses the live profile; use the isolated test/development env.");
  process.exit(1);
}

const store = new WorldStore({
  filePath: config.world.filePath,
  townId: config.audience,
  deploymentProfile: config.deploymentProfile,
});
const world = new WorldService({ config, store });

try {
  if (command === "status") {
    output(world.adminStatus());
  } else if (command === "summary") {
    const since = option("since") ? Date.parse(option("since")) : null;
    if (option("since") && !Number.isFinite(since)) throw new Error("invalid --since date");
    output(
      world.adminSummary({
        since,
        category: option("category"),
        version: option("version"),
      }),
    );
  } else if (command === "prune") {
    output({ ok: true, pruned: world.prune() });
  } else if (command === "backup") {
    const dest = option("out");
    if (!dest) throw new Error("backup requires --out <path outside the static web root>");
    output({ ok: true, backup: store.createBackup(resolve(dest)) });
  } else if (command === "restore") {
    const source = option("from");
    if (!source || !flag("confirm")) {
      throw new Error("restore requires --from <backup> --confirm");
    }
    // Validate the backup belongs to this town/profile before restoring.
    const raw = JSON.parse(readFileSync(resolve(source), "utf8"));
    if (raw.townId !== config.audience || raw.deploymentProfile !== config.deploymentProfile) {
      throw new Error("backup town/profile does not match this deployment");
    }
    output({ ok: true, restored: store.restoreFrom(resolve(source)).revision });
  } else if (command === "director") {
    const action = args[1];
    if (action === "preview") {
      output(world.adminDirectorPreview({
        scenarioId: option("scenario", "hidden-cavern"),
        seed: option("seed", "preview"),
        weatherType: option("weather", "fog"),
      }));
    } else if (action === "trigger") {
      if (!flag("confirm") && !flag("preview")) {
        throw new Error("director trigger requires --confirm (or use preview first)");
      }
      output(world.adminDirectorTrigger({
        scenarioId: option("scenario", "hidden-cavern"),
        seed: option("seed"),
        weatherType: option("weather"),
      }));
    } else if (action === "pause") {
      if (!flag("confirm")) throw new Error("director pause requires --confirm");
      output(world.adminDirectorPause({ scenarioId: option("scenario", "hidden-cavern") }));
    } else if (action === "arm") {
      output(world.adminDirectorArm({
        scenarioId: option("scenario", "hidden-cavern"),
        armed: !flag("disarm"),
      }));
    } else if (action === "reset") {
      if (!flag("confirm")) throw new Error("director reset requires --confirm");
      output(world.adminDirectorReset({ scenarioId: option("scenario", "hidden-cavern") }));
    } else if (action === "rollback") {
      if (!flag("confirm")) throw new Error("director rollback requires --confirm");
      output(world.adminDirectorRollback({ scenarioId: option("scenario", "hidden-cavern") }));
    } else {
      throw new Error("director action must be preview, trigger, pause, arm, reset or rollback");
    }
  } else if (command === "plot") {
    const action = args[1];
    if (action === "rollback") {
      if (!flag("confirm")) throw new Error("plot rollback requires --confirm");
      const revision = Number(option("revision"));
      if (!Number.isInteger(revision) || revision < 0) throw new Error("plot rollback requires --revision <n>");
      output(world.adminRollbackConstruction(revision));
    } else {
      throw new Error("plot action must be rollback");
    }
  } else if (command === "mine") {
    const action = args[1];
    if (!["reset", "rollback"].includes(action)) throw new Error("mine action must be reset or rollback");
    if (!flag("confirm")) throw new Error(`mine ${action} requires --confirm`);
    output(action === "reset" ? world.adminMineReset({ wipeBags: flag("wipe-bags") }) : world.adminMineRollback());
  } else if (command === "pit") {
    const action = args[1];
    if (!["reset", "rollback"].includes(action)) throw new Error("pit action must be reset or rollback");
    if (!flag("confirm")) throw new Error(`pit ${action} requires --confirm`);
    output(action === "reset" ? world.adminPitReset() : world.adminPitRollback());
  } else if (command === "public-works") {
    const action = args[1];
    if (!["reset", "rollback"].includes(action)) throw new Error("public-works action must be reset or rollback");
    if (!flag("confirm")) throw new Error(`public-works ${action} requires --confirm`);
    output(action === "reset" ? world.adminPublicWorksReset() : world.adminPublicWorksRollback());
  } else if (command === "export-feedback") {
    const dest = option("out");
    if (!dest) throw new Error("export-feedback requires --out <path>");
    writeFileSync(resolve(dest), `${JSON.stringify(world.adminSummary({ since: null }), null, 2)}\n`, { mode: 0o600 });
    output({ ok: true, out: resolve(dest) });
  } else {
    throw new Error(`unknown command: ${command}`);
  }
} catch (error) {
  console.error(`world-admin error: ${error.message}`);
  process.exitCode = 1;
} finally {
  world.stop();
}
