// DependencyTracker — calculates dependency layers for parallel dispatch
//
// Stories are grouped into layers where all stories in a layer can run
// concurrently. A story appears in the earliest layer where all its
// dependencies have been resolved by previous layers.

import type { UserStory, WorkDocument } from "@forge/core";
import type { DependencyLayer, ParallelStatus, Slot } from "./types.js";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// ─── Layer Calculation ──────────────────────────────────────

function isComplete(status: string | undefined): boolean {
  return status === "done" || status === "complete";
}

/**
 * Calculate dependency layers using topological sort.
 * Layer 0 = stories with no pending dependencies.
 * Layer N = stories whose deps are all in layers < N.
 */
export function calculateLayers(stories: UserStory[]): DependencyLayer[] {
  // Filter out already-complete stories
  const pending = stories.filter((s) => !isComplete(s.status));
  if (pending.length === 0) return [];

  const completedIds = new Set(
    stories.filter((s) => isComplete(s.status)).map((s) => s.id)
  );
  const pendingMap = new Map(pending.map((s) => [s.id, s]));

  // Track which layer each story belongs to
  const layerOf = new Map<string, number>();
  const assigned = new Set<string>();
  const layers: DependencyLayer[] = [];
  let maxIterations = pending.length + 1; // safety against circular deps

  while (assigned.size < pending.length && maxIterations-- > 0) {
    const currentLayer: string[] = [];

    for (const story of pending) {
      if (assigned.has(story.id)) continue;

      // Check if all deps are resolved (completed or assigned in earlier layers)
      const deps = story.depends_on ?? [];
      const allResolved = deps.every(
        (depId) => completedIds.has(depId) || assigned.has(depId)
      );

      if (allResolved) {
        currentLayer.push(story.id);
      }
    }

    if (currentLayer.length === 0) {
      // Remaining stories have circular dependencies — force them into this layer
      for (const story of pending) {
        if (!assigned.has(story.id)) {
          currentLayer.push(story.id);
        }
      }
    }

    const layerIndex = layers.length;
    layers.push({ index: layerIndex, storyIds: currentLayer });
    for (const id of currentLayer) {
      assigned.add(id);
      layerOf.set(id, layerIndex);
    }
  }

  return layers;
}

/**
 * Get stories for a specific layer, capped at maxSlots.
 */
export function getLayerStories(
  work: WorkDocument,
  layer: DependencyLayer,
  maxSlots: number
): UserStory[] {
  const storyMap = new Map(work.stories.map((s) => [s.id, s]));
  return layer.storyIds
    .map((id) => storyMap.get(id))
    .filter((s): s is UserStory => s !== undefined && !isComplete(s.status))
    .slice(0, maxSlots);
}

// ─── Status File Management ────────────────────────────────

const STATUS_FILE = ".forge/parallel-status.json";

export function statusFilePath(projectDir: string): string {
  return join(projectDir, STATUS_FILE);
}

export function createInitialStatus(
  projectDir: string,
  totalLayers: number
): ParallelStatus {
  return {
    projectDir,
    startedAt: new Date().toISOString(),
    currentLayer: 0,
    totalLayers,
    slots: [],
    completedStories: [],
    failedStories: [],
    phase: "preparing",
  };
}

export async function readStatus(
  projectDir: string
): Promise<ParallelStatus | null> {
  try {
    const raw = await readFile(statusFilePath(projectDir), "utf-8");
    return JSON.parse(raw) as ParallelStatus;
  } catch {
    return null;
  }
}

export async function writeStatus(
  projectDir: string,
  status: ParallelStatus
): Promise<void> {
  const path = statusFilePath(projectDir);
  await writeFile(path, JSON.stringify(status, null, 2), "utf-8");
}

export function updateSlotInStatus(
  status: ParallelStatus,
  slotId: number,
  patch: Partial<Slot>
): void {
  const slot = status.slots.find((s) => s.id === slotId);
  if (slot) {
    Object.assign(slot, patch);
  }
}
