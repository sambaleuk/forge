// @forge/parallel — plugin entry point

import type { ForgePlugin, ForgeContext, ActionResult, UserStory } from "@forge/core";
import { dispatch } from "./dispatcher.js";
import type { DispatcherOptions } from "./types.js";

// Re-export public API
export { calculateLayers, getLayerStories } from "./dependency-tracker.js";
export { createWorktree, removeWorktree, listWorktrees, cleanupAllWorktrees, writeAgentBrief } from "./worktree-manager.js";
export { StatusMonitor, waitForSlots } from "./status-monitor.js";
export { mergeAll, mergeBestEffort, canMergeCleanly, cleanupBranches } from "./merge-coordinator.js";
export { dispatch } from "./dispatcher.js";
export type * from "./types.js";

/**
 * Create the @forge/parallel plugin.
 */
export function createParallelPlugin(): ForgePlugin {
  return {
    name: "@forge/parallel",
    version: "0.1.0",

    actions: {
      "parallel-run": async (
        ctx: ForgeContext,
        _story?: UserStory
      ): Promise<ActionResult> => {
        const maxSlots = ctx.config.parallel?.max_slots ?? 4;
        const mergeStrategy = ctx.config.parallel?.merge_strategy ?? "auto";

        const options: DispatcherOptions = {
          maxSlots,
          mergeStrategy,
          pollIntervalMs: 3000,
          timeoutPerSlotMs: 10 * 60 * 1000,
          onEvent: (event) => {
            switch (event.type) {
              case "slot_started":
                ctx.log("info", `Agent started: ${event.slot.storyId} → ${event.slot.agent}`);
                break;
              case "slot_completed":
                ctx.log("success", `Agent completed: ${event.slot.storyId}`);
                break;
              case "slot_failed":
                ctx.log("error", `Agent failed: ${event.slot.storyId} — ${event.slot.error}`);
                break;
              case "layer_completed":
                ctx.log("info", `Layer ${event.layer + 1} completed`);
                break;
              case "merge_completed":
                if (event.result.success) {
                  ctx.log("success", `Merge: ${event.result.mergedBranches.length} branch(es) merged`);
                } else {
                  ctx.log("error", `Merge failed: ${event.result.error}`);
                }
                break;
              case "all_completed":
                ctx.log("success", `All done: ${event.status.completedStories.length} completed, ${event.status.failedStories.length} failed`);
                break;
            }
          },
        };

        try {
          const status = await dispatch(ctx, options);

          if (status.failedStories.length > 0) {
            return {
              success: false,
              message: `${status.completedStories.length} completed, ${status.failedStories.length} failed`,
            };
          }

          return {
            success: true,
            message: `${status.completedStories.length} stories completed across ${status.totalLayers} layer(s)`,
          };
        } catch (err) {
          return {
            success: false,
            message: `Parallel dispatch failed: ${err}`,
          };
        }
      },
    },
  };
}

export default createParallelPlugin;
