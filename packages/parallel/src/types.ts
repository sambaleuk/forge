// ─── Parallel Execution Types ─────────────────────────────────

import type { UserStory } from "@forge/core";

// ─── Dependency Layers ───────────────────────────────────────

/** A layer is a group of stories that can execute in parallel */
export interface DependencyLayer {
  index: number;
  storyIds: string[];
}

// ─── Slot / Worktree ────────────────────────────────────────

export type SlotStatus = "idle" | "running" | "done" | "failed";

export interface Slot {
  id: number;
  storyId: string;
  agent: string;
  branch: string;
  worktreePath: string;
  status: SlotStatus;
  startedAt?: string;
  completedAt?: string;
  exitCode?: number;
  error?: string;
}

// ─── Status File (status.json) ──────────────────────────────

export interface ParallelStatus {
  projectDir: string;
  startedAt: string;
  currentLayer: number;
  totalLayers: number;
  slots: Slot[];
  completedStories: string[];
  failedStories: string[];
  phase: "preparing" | "running" | "merging" | "done" | "failed";
}

// ─── Merge ──────────────────────────────────────────────────

export type ConflictType =
  | "trivial"       // same file, non-overlapping changes
  | "parallel"      // same file, overlapping but independent
  | "dependent"     // one change depends on another
  | "structural"    // file moved/renamed/deleted
  | "binary";       // binary file conflict

export type MergeComplexity = "auto" | "assisted" | "manual";

export interface ConflictInfo {
  file: string;
  type: ConflictType;
  complexity: MergeComplexity;
  branchA: string;
  branchB: string;
  description?: string;
}

export interface MergeResult {
  success: boolean;
  branch: string;
  mergedBranches: string[];
  conflicts: ConflictInfo[];
  error?: string;
}

// ─── Events ─────────────────────────────────────────────────

export type ParallelEvent =
  | { type: "slot_started"; slot: Slot }
  | { type: "slot_completed"; slot: Slot }
  | { type: "slot_failed"; slot: Slot }
  | { type: "layer_completed"; layer: number; results: Slot[] }
  | { type: "merge_started"; branches: string[] }
  | { type: "merge_completed"; result: MergeResult }
  | { type: "all_completed"; status: ParallelStatus };

export type ParallelEventHandler = (event: ParallelEvent) => void;

// ─── Dispatcher Options ─────────────────────────────────────

export interface DispatcherOptions {
  maxSlots: number;
  baseBranch?: string;
  mergeStrategy: "auto" | "manual" | "gitmaster";
  pollIntervalMs?: number;
  timeoutPerSlotMs?: number;
  onEvent?: ParallelEventHandler;
}
