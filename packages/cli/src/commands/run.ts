// forge run — execute the implementation pipeline

import { loadConfig, createContext } from "@forge/core";
import { contractsPlugin } from "@forge/contracts";
import { loopPlugin, runLoop, countRemaining } from "@forge/loop";
import { createParallelPlugin, dispatch } from "@forge/parallel";
import type { DispatcherOptions } from "@forge/parallel";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";
import type { WorkDocument } from "@forge/core";
import { log, colors, header } from "../output.js";

export async function runCommand(
  projectDir: string,
  flags: Record<string, string | boolean>
): Promise<void> {
  const isParallel = flags.parallel === true;
  header(isParallel ? "Forge — Parallel Run" : "Forge — Run Pipeline");

  const config = await loadConfig(projectDir);
  const plugins = [contractsPlugin, loopPlugin];
  if (isParallel) {
    plugins.push(createParallelPlugin());
  }
  const ctx = createContext({ config, projectDir, plugins });

  // Load work document
  const workPath = join(projectDir, "work.yaml");
  if (!existsSync(workPath)) {
    log("error", "No work.yaml found. Run 'forge init' first.");
    process.exit(1);
  }

  const workRaw = await readFile(workPath, "utf8");
  ctx.work = YAML.parse(workRaw) as WorkDocument;

  const remaining = countRemaining(ctx.work);
  log("info", `Feature: ${colors.bold(ctx.work.feature)}`);
  log("info", `Stories: ${remaining.total} total, ${remaining.done} done, ${remaining.pending} pending`);
  console.log("");

  // Filter by story if specified
  const storyFilter = flags.story as string | undefined;
  if (storyFilter) {
    log("info", `Filtering to story: ${colors.bold(storyFilter)}`);
  }

  // Dry run mode
  const dryRun = flags["dry-run"] === true;
  if (dryRun) {
    log("info", colors.yellow("Dry run mode — no agents will be spawned"));
  }

  // Run validation gates first
  log("info", "Running pre-flight validation...");
  for (const [gateName, gateHandler] of Object.entries(ctx.gates)) {
    const result = await gateHandler(ctx);
    if (!result.passed) {
      const errors = result.issues.filter((i) => i.severity === "error");
      log("error", `Gate '${gateName}' failed:`);
      for (const e of errors) {
        console.log(`  ${colors.red("x")} ${e.message}`);
      }
      log("error", "Fix validation errors before running. Use 'forge validate' for details.");
      process.exit(1);
    }
    log("success", `Gate '${gateName}' passed`);
  }
  console.log("");

  // Check agent configuration
  if (!config.agents || Object.keys(config.agents).length === 0) {
    log("error", "No agents configured. Add agents to .forge/agents.yaml");
    process.exit(1);
  }

  if (isParallel) {
    // ─── Parallel Mode ───────────────────────────────────────
    const maxSlots = config.parallel?.max_slots ?? 4;
    const mergeStrategy = config.parallel?.merge_strategy ?? "auto";

    log("info", `Parallel mode: ${maxSlots} slot(s), merge strategy: ${mergeStrategy}`);
    console.log("");

    const status = await dispatch(ctx, {
      maxSlots,
      mergeStrategy,
      timeoutPerSlotMs: config.loop?.timeoutPerStoryMs ?? 10 * 60 * 1000,
      onEvent: (event) => {
        // Events are logged by the plugin itself
      },
    });

    // Summary
    console.log("");
    header("Summary");
    log("info", `Layers: ${status.totalLayers}`);
    log("success", `Completed: ${status.completedStories.length}`);
    if (status.failedStories.length > 0) {
      log("error", `Failed: ${status.failedStories.length}`);
      for (const id of status.failedStories) {
        console.log(`  ${colors.red("x")} ${id}`);
      }
    }

    if (status.failedStories.length > 0) {
      process.exit(1);
    }
  } else {
    // ─── Sequential Mode ─────────────────────────────────────
    log("info", "Starting implementation loop...");
    console.log("");

    const result = await runLoop(ctx, {
      maxIterations: config.loop?.maxIterations ?? 50,
      sleepBetweenMs: config.loop?.sleepBetweenMs ?? 2000,
      timeoutPerStoryMs: config.loop?.timeoutPerStoryMs,
      storyFilter,
      dryRun,
    });

    // Summary
    console.log("");
    header("Summary");
    log("info", `Iterations: ${result.iterations.length}`);
    log("info", `Duration: ${Math.round(result.totalDurationMs / 1000)}s`);
    log("success", `Completed: ${result.storiesCompleted}`);
    if (result.storiesFailed > 0) {
      log("error", `Failed: ${result.storiesFailed}`);
    }

    if (result.storiesFailed > 0) {
      process.exit(1);
    }
  }
}
