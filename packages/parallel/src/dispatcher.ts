// LayeredDispatcher — main orchestrator for parallel execution
//
// Algorithm:
// 1. Calculate dependency layers from stories
// 2. For each layer:
//    a. Create worktrees for each story (capped by maxSlots)
//    b. Spawn agents in parallel (one per worktree)
//    c. Wait for all agents to complete
//    d. Merge completed branches back into base
// 3. Repeat until all layers are done

import type { ForgeContext, UserStory, WorkDocument, AgentConfig } from "@forge/core";
import { runAgent, selectAgent } from "@forge/loop";
import type {
  DispatcherOptions,
  ParallelStatus,
  Slot,
  ParallelEvent,
} from "./types.js";
import {
  calculateLayers,
  getLayerStories,
  createInitialStatus,
  writeStatus,
} from "./dependency-tracker.js";
import {
  createWorktree,
  writeAgentBrief,
  removeWorktree,
  cleanupAllWorktrees,
} from "./worktree-manager.js";
import { mergeAll, mergeBestEffort, cleanupBranches } from "./merge-coordinator.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

async function getCurrentBranch(cwd: string): Promise<string> {
  const { stdout } = await exec("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd });
  return stdout.trim();
}

/**
 * Run the full layered parallel dispatch pipeline.
 */
export async function dispatch(
  ctx: ForgeContext,
  options: DispatcherOptions
): Promise<ParallelStatus> {
  const { projectDir, config, work } = ctx;
  if (!work) throw new Error("No work document loaded");

  const emit = (event: ParallelEvent) => options.onEvent?.(event);
  const baseBranch = options.baseBranch ?? (await getCurrentBranch(projectDir));
  const agents = config.agents ?? {};

  // 1. Calculate dependency layers
  const layers = calculateLayers(work.stories);
  if (layers.length === 0) {
    ctx.log("info", "No stories to dispatch");
    return createInitialStatus(projectDir, 0);
  }

  ctx.log("info", `Calculated ${layers.length} dependency layer(s)`);
  for (const layer of layers) {
    ctx.log("info", `  Layer ${layer.index}: ${layer.storyIds.join(", ")}`);
  }

  // 2. Initialize status
  const status = createInitialStatus(projectDir, layers.length);
  status.phase = "running";
  await writeStatus(projectDir, status);

  // 3. Process each layer
  for (const layer of layers) {
    ctx.log("info", `\n─── Layer ${layer.index + 1}/${layers.length} ───`);
    status.currentLayer = layer.index;

    // Get stories for this layer (capped by maxSlots)
    const stories = getLayerStories(work, layer, options.maxSlots);
    if (stories.length === 0) {
      ctx.log("info", "No actionable stories in this layer, skipping");
      continue;
    }

    // Create slots
    status.slots = stories.map((story, i) => {
      const agent = selectAgent(agents, "implement");
      return {
        id: i,
        storyId: story.id,
        agent: agent?.name ?? "default",
        branch: "",
        worktreePath: "",
        status: "idle" as const,
      };
    });
    await writeStatus(projectDir, status);

    // Create worktrees and launch agents in parallel
    const slotPromises = stories.map(async (story, i) => {
      const slot = status.slots[i];
      const agent = selectAgent(agents, "implement");

      if (!agent) {
        slot.status = "failed";
        slot.error = "No agent available";
        await writeStatus(projectDir, status);
        emit({ type: "slot_failed", slot });
        return;
      }

      try {
        // Create worktree
        const wt = await createWorktree(projectDir, story, baseBranch);
        slot.branch = wt.branch;
        slot.worktreePath = wt.path;

        // Write agent brief
        await writeAgentBrief(wt, story, agent.name);

        // Update status: running
        slot.status = "running";
        slot.startedAt = new Date().toISOString();
        await writeStatus(projectDir, status);
        emit({ type: "slot_started", slot });

        ctx.log("info", `  [${slot.id}] ${story.id} → ${agent.name} (${wt.branch})`);

        // Build prompt
        const prompt = buildParallelPrompt(story, agent.name);

        // Run agent in the worktree
        const result = await runAgent(agent.config, prompt, {
          cwd: wt.path,
          timeoutMs: options.timeoutPerSlotMs ?? 10 * 60 * 1000,
          env: {
            FORGE_SLOT: String(slot.id),
            FORGE_STORY: story.id,
            FORGE_BRANCH: wt.branch,
            FORGE_AGENT: agent.name,
          },
        });

        slot.exitCode = result.exitCode;
        slot.completedAt = new Date().toISOString();

        if (result.exitCode === 0) {
          slot.status = "done";
          status.completedStories.push(story.id);
          story.status = "done" as UserStory["status"];
          story.completed_at = new Date().toISOString();
          ctx.log("success", `  [${slot.id}] ${story.id} completed (${result.durationMs}ms)`);
          emit({ type: "slot_completed", slot });
        } else {
          slot.status = "failed";
          slot.error = result.stderr.slice(0, 500) || `Exit code: ${result.exitCode}`;
          status.failedStories.push(story.id);
          ctx.log("error", `  [${slot.id}] ${story.id} failed (exit ${result.exitCode})`);
          emit({ type: "slot_failed", slot });
        }
      } catch (err) {
        slot.status = "failed";
        slot.error = String(err);
        status.failedStories.push(story.id);
        ctx.log("error", `  [${slot.id}] ${story.id} error: ${err}`);
        emit({ type: "slot_failed", slot });
      }

      await writeStatus(projectDir, status);
    });

    // Wait for all slots to complete
    await Promise.all(slotPromises);

    emit({
      type: "layer_completed",
      layer: layer.index,
      results: [...status.slots],
    });

    // Merge completed branches
    const completedBranches = status.slots
      .filter((s) => s.status === "done" && s.branch)
      .map((s) => s.branch);

    if (completedBranches.length > 0) {
      ctx.log("info", `Merging ${completedBranches.length} branch(es)...`);
      status.phase = "merging";
      await writeStatus(projectDir, status);
      emit({ type: "merge_started", branches: completedBranches });

      const mergeResult =
        options.mergeStrategy === "auto"
          ? await mergeAll(projectDir, completedBranches, baseBranch)
          : await mergeBestEffort(projectDir, completedBranches, baseBranch);

      emit({ type: "merge_completed", result: mergeResult });

      if (mergeResult.success) {
        ctx.log("success", `Merged ${mergeResult.mergedBranches.length} branch(es)`);

        // Clean up merged branches and worktrees
        for (const slot of status.slots) {
          if (slot.status === "done") {
            await removeWorktree(projectDir, {
              path: slot.worktreePath,
              branch: slot.branch,
              storyId: slot.storyId,
            }, true);
          }
        }
      } else {
        ctx.log("error", `Merge failed: ${mergeResult.error}`);
        if (mergeResult.conflicts.length > 0) {
          for (const c of mergeResult.conflicts) {
            ctx.log("warn", `  Conflict: ${c.file} (${c.type}, ${c.complexity})`);
          }
        }
      }

      status.phase = "running";
      await writeStatus(projectDir, status);
    }
  }

  // Final status
  status.phase = "done";
  await writeStatus(projectDir, status);
  emit({ type: "all_completed", status });

  // Ensure we're back on the base branch
  try {
    await exec("git", ["checkout", baseBranch], { cwd: projectDir });
  } catch {
    // best effort
  }

  return status;
}

// ─── Prompt Building ────────────────────────────────────────

function buildParallelPrompt(story: UserStory, agentName: string): string {
  const lines = [
    `# Task: Implement ${story.id}`,
    "",
    `## Story: ${story.title}`,
    "",
  ];

  if (story.description) {
    lines.push(story.description, "");
  }

  lines.push("## Acceptance Criteria", "");
  for (const ac of story.acceptance) {
    lines.push(`- ${ac}`);
  }
  lines.push("");

  if (story.touches && story.touches.length > 0) {
    lines.push("## Entities Touched", "");
    for (const t of story.touches) {
      lines.push(`- ${t}`);
    }
    lines.push("");
  }

  if (story.technical_notes) {
    lines.push("## Technical Notes", "", story.technical_notes, "");
  }

  lines.push(
    "## Instructions",
    "",
    "You are working in an isolated git worktree.",
    "Implement the story above. Commit your changes when done.",
    "Read AGENT.md in the project root for additional context.",
    ""
  );

  return lines.join("\n");
}
