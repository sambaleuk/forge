// forge migrate — import from Modragor, Nexus, or VibeTape into Forge format

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";
import { log, colors, header } from "../output.js";

// ─── Modragor Migration ────────────────────────────────────

interface ModragorModel {
  version?: string;
  entities: Record<string, unknown>;
}

interface ModragorStates {
  version?: string;
  machines: Record<string, unknown>;
}

interface ModragorPrd {
  feature_name: string;
  description: string;
  branch: string;
  status?: string;
  created_at?: string;
  goals?: string[];
  non_goals?: string[];
  user_stories: Array<{
    id: string;
    title: string;
    description?: string;
    priority?: string;
    status?: string;
    depends_on?: string[];
    touches?: string[];
    transition?: string;
    acceptance_criteria?: string[];
    tests?: unknown[];
    unit_test?: unknown;
    technical_notes?: string;
  }>;
  technical_considerations?: string[];
  success_metrics?: string[];
}

async function migrateModragor(sourceDir: string, targetDir: string): Promise<void> {
  log("info", `Migrating from Modragor: ${sourceDir}`);

  // Ensure target directories
  await mkdir(join(targetDir, "contracts"), { recursive: true });
  await mkdir(join(targetDir, ".forge"), { recursive: true });

  // 1. Migrate model.json → contracts/model.yaml
  const modelPath = join(sourceDir, "model.json");
  if (existsSync(modelPath)) {
    const raw = JSON.parse(await readFile(modelPath, "utf8")) as ModragorModel;
    const yaml = YAML.stringify(raw);
    await writeFile(join(targetDir, "contracts", "model.yaml"), yaml, "utf8");
    log("success", "  model.json → contracts/model.yaml");
  } else {
    log("warn", "  model.json not found, skipping");
  }

  // 2. Migrate states.json → contracts/states.yaml
  const statesPath = join(sourceDir, "states.json");
  if (existsSync(statesPath)) {
    const raw = JSON.parse(await readFile(statesPath, "utf8")) as ModragorStates;
    const yaml = YAML.stringify(raw);
    await writeFile(join(targetDir, "contracts", "states.yaml"), yaml, "utf8");
    log("success", "  states.json → contracts/states.yaml");
  } else {
    log("warn", "  states.json not found, skipping");
  }

  // 3. Migrate prd.json → work.yaml
  const prdPath = join(sourceDir, "prd.json");
  if (existsSync(prdPath)) {
    const prd = JSON.parse(await readFile(prdPath, "utf8")) as ModragorPrd;

    const work = {
      feature: prd.feature_name,
      description: prd.description,
      branch: prd.branch,
      status: prd.status ?? "pending",
      created_at: prd.created_at,
      goals: prd.goals,
      non_goals: prd.non_goals,
      stories: prd.user_stories.map((s) => ({
        id: s.id,
        title: s.title,
        description: s.description,
        priority: s.priority ?? "medium",
        status: s.status ?? "pending",
        depends_on: s.depends_on,
        touches: s.touches,
        transition: s.transition,
        acceptance: s.acceptance_criteria ?? [],
        tests: s.tests,
        unit_test: s.unit_test,
        technical_notes: s.technical_notes,
      })),
      technical_considerations: prd.technical_considerations,
      success_metrics: prd.success_metrics,
    };

    await writeFile(join(targetDir, "work.yaml"), YAML.stringify(work), "utf8");
    log("success", `  prd.json → work.yaml (${work.stories.length} stories)`);
  } else {
    log("warn", "  prd.json not found, skipping");
  }

  // 4. Create default config if not exists
  const configPath = join(targetDir, ".forge", "config.yaml");
  if (!existsSync(configPath)) {
    const config = {
      project: "migrated-from-modragor",
      version: "0.1.0",
      plugins: ["@forge/contracts", "@forge/loop"],
    };
    await writeFile(configPath, YAML.stringify(config), "utf8");
    log("success", "  Created .forge/config.yaml");
  }
}

// ─── VibeTape Migration ────────────────────────────────────

interface VibeTapeState {
  version: number;
  moments: Array<{
    id: string;
    ts: string;
    title: string;
    kind: string;
    tags: string[];
    details?: string;
    signal_score?: number;
    is_noise?: boolean;
    [key: string]: unknown;
  }>;
  actors: unknown[];
  tasks: unknown[];
  retex: unknown[];
  handoffs: unknown[];
}

async function migrateVibeTape(sourceDir: string, targetDir: string): Promise<void> {
  log("info", `Migrating from VibeTape: ${sourceDir}`);

  // Look for state.json in common locations
  const candidates = [
    join(sourceDir, "state.json"),
    join(sourceDir, ".vibetape", "state.json"),
    join(process.env.HOME ?? "~", ".vibetape", "state.json"),
  ];

  let statePath: string | null = null;
  for (const p of candidates) {
    if (existsSync(p)) {
      statePath = p;
      break;
    }
  }

  if (!statePath) {
    log("error", "  VibeTape state.json not found in expected locations");
    log("info", "  Tried: " + candidates.join(", "));
    return;
  }

  log("info", `  Found state at: ${statePath}`);
  const state = JSON.parse(await readFile(statePath, "utf8")) as VibeTapeState;

  // Create forge trace file
  await mkdir(join(targetDir, ".forge"), { recursive: true });

  // Map VibeTape state → Forge trace format
  const forgeTrace = {
    version: 3,
    moments: state.moments.map((m) => ({
      id: m.id,
      ts: m.ts,
      title: m.title,
      kind: m.kind,
      tags: m.tags ?? [],
      details: m.details ?? "",
      actor_id: undefined,
      task_id: undefined,
      relations: [],
      comments: [],
      git_context: undefined,
      is_noise: m.is_noise ?? false,
      signal_score: m.signal_score ?? 1.0,
      superseded_by: undefined,
    })),
    actors: state.actors ?? [],
    tasks: state.tasks ?? [],
    retex: state.retex ?? [],
    handoffs: state.handoffs ?? [],
  };

  const tracePath = join(targetDir, ".forge", "trace.json");
  await writeFile(tracePath, JSON.stringify(forgeTrace, null, 2), "utf8");

  log("success", `  Migrated ${forgeTrace.moments.length} moments`);
  log("success", `  Migrated ${forgeTrace.tasks.length} tasks`);
  log("success", `  Migrated ${forgeTrace.retex.length} RETEX cards`);
  log("success", `  Migrated ${forgeTrace.handoffs.length} handoffs`);
  log("success", `  → .forge/trace.json`);
}

// ─── CLI Entry Point ────────────────────────────────────────

export async function runMigrate(
  projectDir: string,
  source: string | undefined,
  flags: Record<string, string | boolean>
): Promise<void> {
  header("Forge — Migrate");

  if (!source) {
    log("error", "Usage: forge migrate <modragor|vibetape> [--from <path>]");
    log("info", "");
    log("info", "Sources:");
    log("info", `  ${colors.cyan("modragor")}   Import model.json, states.json, prd.json`);
    log("info", `  ${colors.cyan("vibetape")}   Import moments, tasks, RETEX from VibeTape`);
    process.exit(1);
  }

  const sourceDir = (flags.from as string) ?? projectDir;

  switch (source.toLowerCase()) {
    case "modragor":
      await migrateModragor(sourceDir, projectDir);
      break;
    case "vibetape":
      await migrateVibeTape(sourceDir, projectDir);
      break;
    default:
      log("error", `Unknown source: ${source}. Use 'modragor' or 'vibetape'.`);
      process.exit(1);
  }

  console.log("");
  log("success", "Migration complete. Run 'forge validate' to check.");
}
