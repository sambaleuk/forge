// @forge/loop — Iteration engine plugin

import type { ForgePlugin, ForgeContext, ActionResult } from "@forge/core";
import { runLoop, type LoopOptions, type LoopResult } from "./executor.js";

async function implementAction(ctx: ForgeContext): Promise<ActionResult> {
  const options: LoopOptions = {
    maxIterations: ctx.config.loop?.maxIterations ?? 50,
    sleepBetweenMs: ctx.config.loop?.sleepBetweenMs ?? 2000,
    timeoutPerStoryMs: ctx.config.loop?.timeoutPerStoryMs,
    storyFilter: (ctx as unknown as Record<string, unknown>).storyFilter as string | undefined,
  };

  const result = await runLoop(ctx, options);

  return {
    success: result.storiesFailed === 0 && result.storiesCompleted > 0,
    message: `Completed ${result.storiesCompleted} stories, ${result.storiesFailed} failed`,
  };
}

export const loopPlugin: ForgePlugin = {
  name: "@forge/loop",
  version: "0.1.0",
  actions: {
    implement: implementAction,
  },
};

export default loopPlugin;

// Re-export all modules
export { runAgent, selectAgent } from "./agent-runner.js";
export type { AgentRunResult } from "./agent-runner.js";

export { buildPrompt, buildStoryPrompt, loadSkill } from "./prompt-builder.js";
export type { PreflightContext, PromptParts } from "./prompt-builder.js";

export { selectNextStory, selectParallelStories, countRemaining } from "./story-selector.js";

export { runLoop } from "./executor.js";
export type { LoopOptions, LoopResult, IterationResult } from "./executor.js";
