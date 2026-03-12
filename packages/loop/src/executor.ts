// Loop executor — the main iteration engine that orchestrates agent work

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";
import type { ForgeContext, WorkDocument, UserStory, GateResult } from "@forge/core";
import { runAgent, selectAgent } from "./agent-runner.js";
import { buildStoryPrompt, loadSkill, type PreflightContext } from "./prompt-builder.js";
import { selectNextStory, countRemaining } from "./story-selector.js";

export interface LoopOptions {
  maxIterations?: number;
  sleepBetweenMs?: number;
  timeoutPerStoryMs?: number;
  storyFilter?: string;
  dryRun?: boolean;
}

export interface IterationResult {
  iteration: number;
  storyId: string;
  status: "success" | "failed" | "skipped";
  durationMs: number;
  gateResults?: Record<string, GateResult>;
  error?: string;
}

export interface LoopResult {
  iterations: IterationResult[];
  totalDurationMs: number;
  storiesCompleted: number;
  storiesFailed: number;
}

/** Build preflight context for a story */
async function buildPreflightContext(
  ctx: ForgeContext,
  story: UserStory
): Promise<PreflightContext> {
  const dir = ctx.projectDir;
  let entities: Record<string, unknown> = {};
  let machine: unknown = undefined;
  let transition: PreflightContext["transition"] = undefined;

  // Load model entities if contract files exist
  const modelPath = join(dir, "contracts", "model.yaml");
  if (existsSync(modelPath) && story.touches) {
    try {
      const raw = await readFile(modelPath, "utf8");
      const model = YAML.parse(raw);
      if (model?.entities) {
        for (const entityName of story.touches) {
          if (model.entities[entityName]) {
            entities[entityName] = model.entities[entityName];
          }
        }
      }
    } catch { /* model parsing handled by gates */ }
  }

  // Load state machine if transition is defined
  if (story.transition) {
    const parts = story.transition.split(".");
    if (parts.length === 2) {
      transition = { machineName: parts[0], eventName: parts[1] };

      const statesPath = join(dir, "contracts", "states.yaml");
      if (existsSync(statesPath)) {
        try {
          const raw = await readFile(statesPath, "utf8");
          const states = YAML.parse(raw);
          if (states?.machines?.[parts[0]]) {
            machine = states.machines[parts[0]];
          }
        } catch { /* states parsing handled by gates */ }
      }
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    selectedStory: story,
    touches: story.touches ?? [],
    transition,
    entities,
    machine,
  };
}

/** Update story status in work.yaml */
async function updateStoryStatus(
  ctx: ForgeContext,
  storyId: string,
  status: string
): Promise<void> {
  const workPath = join(ctx.projectDir, "work.yaml");
  if (!existsSync(workPath)) return;

  const raw = await readFile(workPath, "utf8");
  const work = YAML.parse(raw) as WorkDocument;

  const story = work.stories.find((s) => s.id === storyId);
  if (story) {
    story.status = status as UserStory["status"];
    if (status === "complete" || status === "done") {
      story.completed_at = new Date().toISOString();
    }
    await writeFile(workPath, YAML.stringify(work), "utf8");
  }
}

/** Write iteration log */
async function writeIterationLog(
  ctx: ForgeContext,
  result: IterationResult,
  agentOutput?: string
): Promise<void> {
  const logsDir = join(ctx.projectDir, ".forge", "logs");
  if (!existsSync(logsDir)) {
    await mkdir(logsDir, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const filename = `iter_${result.iteration}_${result.storyId}_${timestamp}.log`;

  const content = [
    `# Iteration ${result.iteration} — ${result.storyId}`,
    `Status: ${result.status}`,
    `Duration: ${result.durationMs}ms`,
    result.error ? `Error: ${result.error}` : "",
    "",
    "## Agent Output",
    "",
    agentOutput ?? "(no output)",
  ].filter(Boolean).join("\n");

  await writeFile(join(logsDir, filename), content, "utf8");
}

/** Run the iteration loop */
export async function runLoop(ctx: ForgeContext, options: LoopOptions = {}): Promise<LoopResult> {
  const maxIterations = options.maxIterations ?? 50;
  const sleepMs = options.sleepBetweenMs ?? 2000;
  const start = Date.now();
  const iterations: IterationResult[] = [];
  let storiesCompleted = 0;
  let storiesFailed = 0;

  for (let i = 1; i <= maxIterations; i++) {
    // Reload work document each iteration
    const workPath = join(ctx.projectDir, "work.yaml");
    if (!existsSync(workPath)) {
      ctx.log("error", "No work.yaml found");
      break;
    }

    const workRaw = await readFile(workPath, "utf8");
    const work = YAML.parse(workRaw) as WorkDocument;
    ctx.work = work;

    // Check completion
    const remaining = countRemaining(work);
    if (remaining.pending === 0 && remaining.inProgress === 0) {
      ctx.log("success", `All ${remaining.done} stories completed`);
      break;
    }

    // Select next story
    let story: UserStory | null;
    if (options.storyFilter) {
      story = work.stories.find((s) => s.id === options.storyFilter) ?? null;
      if (story && (story.status === "done" || story.status === "complete")) {
        ctx.log("info", `Story ${options.storyFilter} is already complete`);
        break;
      }
    } else {
      story = selectNextStory(work);
    }

    if (!story) {
      ctx.log("warn", "No actionable story found (dependencies may be blocking)");
      break;
    }

    ctx.log("info", `[${i}/${maxIterations}] Starting story: ${story.id} (${remaining.pending + remaining.inProgress} remaining)`);

    // Dry run mode
    if (options.dryRun) {
      iterations.push({
        iteration: i,
        storyId: story.id,
        status: "skipped",
        durationMs: 0,
      });
      continue;
    }

    // Run pre-stage gates
    const preGateResults: Record<string, GateResult> = {};
    for (const [gateName, gateHandler] of Object.entries(ctx.gates)) {
      try {
        const result = await gateHandler(ctx);
        preGateResults[gateName] = result;
        if (!result.passed) {
          const errors = result.issues.filter((i) => i.severity === "error");
          ctx.log("error", `Gate '${gateName}' failed: ${errors.map((e) => e.message).join("; ")}`);
        }
      } catch (err) {
        preGateResults[gateName] = {
          passed: false,
          issues: [{ severity: "error", code: "gate_error", message: `${err}` }],
        };
      }
    }

    const hasBlockingGate = Object.values(preGateResults).some((r) => !r.passed);
    if (hasBlockingGate) {
      ctx.log("error", "Pre-flight gates failed, cannot proceed");
      iterations.push({
        iteration: i,
        storyId: story.id,
        status: "failed",
        durationMs: Date.now() - start,
        gateResults: preGateResults,
        error: "Pre-flight gate failure",
      });
      storiesFailed++;
      break;
    }

    // Build preflight context and prompt
    const preflight = await buildPreflightContext(ctx, story);
    const skill = await loadSkill(ctx.projectDir, "implement");
    const prompt = buildStoryPrompt(ctx, story, preflight, skill);

    // Select and run agent
    const agent = selectAgent(ctx.config.agents ?? {}, "implement");
    if (!agent) {
      ctx.log("error", "No agent configured. Add agents to .forge/agents.yaml");
      break;
    }

    const iterStart = Date.now();
    await updateStoryStatus(ctx, story.id, "in_progress");

    try {
      ctx.log("info", `Running agent '${agent.name}'...`);
      const result = await runAgent(agent.config, prompt, {
        cwd: ctx.projectDir,
        timeoutMs: options.timeoutPerStoryMs,
        onStdout: (chunk) => {
          // Stream output in real time
          if (chunk.trim()) process.stdout.write(chunk);
        },
      });

      const durationMs = Date.now() - iterStart;

      if (result.exitCode === 0) {
        await updateStoryStatus(ctx, story.id, "complete");
        storiesCompleted++;
        ctx.log("success", `Story ${story.id} completed in ${Math.round(durationMs / 1000)}s`);

        const iterResult: IterationResult = {
          iteration: i,
          storyId: story.id,
          status: "success",
          durationMs,
          gateResults: preGateResults,
        };
        iterations.push(iterResult);
        await writeIterationLog(ctx, iterResult, result.stdout);
      } else {
        ctx.log("warn", `Agent exited with code ${result.exitCode} for story ${story.id}`);
        const iterResult: IterationResult = {
          iteration: i,
          storyId: story.id,
          status: "failed",
          durationMs,
          gateResults: preGateResults,
          error: `Agent exit code: ${result.exitCode}`,
        };
        iterations.push(iterResult);
        storiesFailed++;
        await writeIterationLog(ctx, iterResult, result.stdout + "\n\nSTDERR:\n" + result.stderr);
      }
    } catch (err) {
      const durationMs = Date.now() - iterStart;
      ctx.log("error", `Agent error: ${err}`);
      iterations.push({
        iteration: i,
        storyId: story.id,
        status: "failed",
        durationMs,
        error: `${err}`,
      });
      storiesFailed++;
    }

    // Sleep between iterations
    if (sleepMs > 0 && i < maxIterations) {
      await new Promise((r) => setTimeout(r, sleepMs));
    }
  }

  return {
    iterations,
    totalDurationMs: Date.now() - start,
    storiesCompleted,
    storiesFailed,
  };
}
