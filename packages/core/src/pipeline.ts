import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ForgeContext, GateResult, PipelineStage, UserStory } from "./types.js";

export interface PipelineResult {
  success: boolean;
  stages: StageResult[];
}

export interface StageResult {
  stage: string;
  success: boolean;
  gateResults?: Record<string, GateResult>;
  actionResult?: { success: boolean; message?: string };
  skipped?: boolean;
  error?: string;
}

function evaluateCondition(when: string, projectDir: string): boolean {
  // Simple condition evaluation: "contracts.model" checks if contracts/model.yaml exists
  if (when === "contracts.model") {
    return existsSync(join(projectDir, "contracts", "model.yaml"));
  }
  if (when === "contracts.states") {
    return existsSync(join(projectDir, "contracts", "states.yaml"));
  }
  return true;
}

function getPendingStories(ctx: ForgeContext): UserStory[] {
  if (!ctx.work) return [];

  return ctx.work.stories
    .filter((s) => s.status === "pending" || s.status === "in_progress")
    .sort((a, b) => {
      const priorityOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
      return (priorityOrder[a.priority] ?? 2) - (priorityOrder[b.priority] ?? 2);
    });
}

function canStart(story: UserStory, ctx: ForgeContext): boolean {
  if (!story.depends_on?.length) return true;

  return story.depends_on.every((depId) => {
    const dep = ctx.work?.stories.find((s) => s.id === depId);
    return dep && (dep.status === "done" || dep.status === "complete");
  });
}

function selectNextStory(ctx: ForgeContext): UserStory | undefined {
  const pending = getPendingStories(ctx);
  return pending.find((s) => canStart(s, ctx));
}

export async function executePipeline(ctx: ForgeContext): Promise<PipelineResult> {
  const stages = ctx.config.pipeline ?? [];
  const results: StageResult[] = [];

  for (const stage of stages) {
    const result = await executeStage(stage, ctx);
    results.push(result);

    if (!result.success && !result.skipped) {
      return { success: false, stages: results };
    }
  }

  return { success: true, stages: results };
}

async function executeStage(stage: PipelineStage, ctx: ForgeContext): Promise<StageResult> {
  // Check condition
  if (stage.when && !evaluateCondition(stage.when, ctx.projectDir)) {
    return { stage: stage.stage, success: true, skipped: true };
  }

  // Run gates
  if (stage.gates?.length) {
    const gateResults: Record<string, GateResult> = {};
    let allPassed = true;

    for (const gateName of stage.gates) {
      const handler = ctx.gates[gateName];
      if (!handler) {
        ctx.log("warn", `Gate '${gateName}' not registered, skipping`);
        continue;
      }

      try {
        const result = await handler(ctx);
        gateResults[gateName] = result;
        if (!result.passed) {
          allPassed = false;
          for (const issue of result.issues) {
            ctx.log(issue.severity === "error" ? "error" : "warn", `[${gateName}] ${issue.message}`);
          }
        }
      } catch (err) {
        gateResults[gateName] = {
          passed: false,
          issues: [{ severity: "error", code: "gate_error", message: String(err) }],
        };
        allPassed = false;
      }
    }

    if (!allPassed) {
      return { stage: stage.stage, success: false, gateResults };
    }

    return { stage: stage.stage, success: true, gateResults };
  }

  // Run action
  if (stage.action) {
    const handler = ctx.actions[stage.action];
    if (!handler) {
      ctx.log("warn", `Action '${stage.action}' not registered, skipping`);
      return { stage: stage.stage, success: true, skipped: true };
    }

    try {
      if (stage.per === "story") {
        // Run per story
        const maxIterations = stage.max_iterations ?? 15;
        let iterations = 0;

        while (iterations < maxIterations) {
          const story = selectNextStory(ctx);
          if (!story) break;

          ctx.log("info", `Working on ${story.id}: ${story.title}`);
          const result = await handler(ctx, story);

          if (!result.success) {
            return {
              stage: stage.stage,
              success: false,
              actionResult: result,
            };
          }

          iterations++;

          if (stage.sleep && iterations < maxIterations) {
            await new Promise((resolve) => setTimeout(resolve, stage.sleep! * 1000));
          }
        }

        return { stage: stage.stage, success: true };
      } else {
        const result = await handler(ctx);
        return { stage: stage.stage, success: result.success, actionResult: result };
      }
    } catch (err) {
      return {
        stage: stage.stage,
        success: false,
        error: String(err),
      };
    }
  }

  return { stage: stage.stage, success: true };
}
