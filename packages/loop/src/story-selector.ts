// Story selector — picks the next story to implement, respecting dependencies

import type { UserStory, WorkDocument } from "@forge/core";

export type StoryStatus = "pending" | "in_progress" | "done" | "complete" | "blocked";

const PRIORITY_ORDER: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

function priorityRank(priority: string | undefined): number {
  return PRIORITY_ORDER[priority ?? "medium"] ?? 2;
}

function isComplete(status: string | undefined): boolean {
  return status === "done" || status === "complete";
}

function isActionable(status: string | undefined): boolean {
  return status === "pending" || status === "in_progress" || status === undefined;
}

/** Check if all dependencies of a story are resolved */
function areDependenciesResolved(story: UserStory, allStories: UserStory[]): boolean {
  if (!story.depends_on || story.depends_on.length === 0) return true;

  const storyMap = new Map(allStories.map((s) => [s.id, s]));
  return story.depends_on.every((depId) => {
    const dep = storyMap.get(depId);
    return dep && isComplete(dep.status);
  });
}

/** Select the next story to implement */
export function selectNextStory(work: WorkDocument): UserStory | null {
  const candidates = work.stories
    .filter((s) => isActionable(s.status))
    .filter((s) => areDependenciesResolved(s, work.stories))
    .sort((a, b) => {
      // In-progress stories take priority
      if (a.status === "in_progress" && b.status !== "in_progress") return -1;
      if (b.status === "in_progress" && a.status !== "in_progress") return 1;
      // Then sort by priority
      return priorityRank(a.priority) - priorityRank(b.priority);
    });

  return candidates[0] ?? null;
}

/** Get all stories that can be worked on in parallel (no mutual dependencies) */
export function selectParallelStories(work: WorkDocument, maxSlots: number): UserStory[] {
  const actionable = work.stories
    .filter((s) => isActionable(s.status))
    .filter((s) => areDependenciesResolved(s, work.stories))
    .sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority));

  // Take up to maxSlots stories, ensuring no mutual dependencies
  const selected: UserStory[] = [];
  const selectedIds = new Set<string>();

  for (const story of actionable) {
    if (selected.length >= maxSlots) break;

    // Check that this story doesn't depend on any already-selected story
    const dependsOnSelected = story.depends_on?.some((d) => selectedIds.has(d)) ?? false;
    if (!dependsOnSelected) {
      selected.push(story);
      selectedIds.add(story.id);
    }
  }

  return selected;
}

/** Count remaining stories */
export function countRemaining(work: WorkDocument): { total: number; done: number; pending: number; inProgress: number } {
  let done = 0;
  let pending = 0;
  let inProgress = 0;

  for (const story of work.stories) {
    if (isComplete(story.status)) done++;
    else if (story.status === "in_progress") inProgress++;
    else pending++;
  }

  return { total: work.stories.length, done, pending, inProgress };
}
