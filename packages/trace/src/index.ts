// @forge/trace — Traceability plugin (ported from VibeTape)

import type { ForgePlugin, ForgeContext } from "@forge/core";
import { TraceStore } from "./store.js";
import { sweepNoise } from "./denoise.js";
import { generateHandoff } from "./handoff.js";

let store: TraceStore | null = null;

async function getStore(ctx: ForgeContext): Promise<TraceStore> {
  if (!store) {
    store = await TraceStore.openProject(ctx.projectDir);
  }
  return store;
}

export const tracePlugin: ForgePlugin = {
  name: "@forge/trace",
  version: "0.1.0",

  async onInit(ctx) {
    store = await TraceStore.openProject(ctx.projectDir);
  },

  async onBeforeStage(stage, ctx) {
    const s = await getStore(ctx);
    s.addMoment({
      title: `Stage '${stage}' starting`,
      kind: "note",
      tags: ["forge", "pipeline", stage],
    });
    await s.save();
  },

  async onAfterStage(stage, ctx) {
    const s = await getStore(ctx);
    s.addMoment({
      title: `Stage '${stage}' completed`,
      kind: "win",
      tags: ["forge", "pipeline", stage],
    });
    await s.save();
  },
};

export default tracePlugin;

// Re-export all modules
export { TraceStore } from "./store.js";
export { sweepNoise, computeSignalScore } from "./denoise.js";
export type { SweepOptions, SweepResult } from "./denoise.js";
export { generateHandoff, findRelevantRetex } from "./handoff.js";
export type { HandoffOptions, HandoffResult } from "./handoff.js";

export type {
  Moment, MomentKind, MomentRelation, MomentComment,
  RetexCard, RetexType,
  Actor, ActorType, ActorStats,
  Task, TaskStatus, TaskOutcome, TaskPriority,
  HandoffRecord, TraceState, GitContext, RelationKind,
} from "./types.js";
export { createEmptyState } from "./types.js";
