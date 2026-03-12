// MergeCoordinator — merges worktree branches back into the base branch
//
// Inspired by XRoads GitMaster: atomic merge with conflict analysis.
// Auto mode: merge all branches sequentially, abort on conflict.
// Gitmaster mode: analyze conflicts and attempt resolution.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ConflictInfo, ConflictType, MergeComplexity, MergeResult } from "./types.js";

const exec = promisify(execFile);

async function git(
  args: string[],
  cwd: string
): Promise<{ stdout: string; stderr: string }> {
  return exec("git", args, { cwd, maxBuffer: 10 * 1024 * 1024 });
}

// ─── Conflict Analysis ──────────────────────────────────────

function classifyConflict(file: string, diff: string): ConflictType {
  // Binary files
  if (diff.includes("Binary files") || /\.(png|jpg|gif|pdf|zip|woff|ttf)$/.test(file)) {
    return "binary";
  }

  // File renamed or deleted on one side
  if (diff.includes("deleted file") || diff.includes("rename from")) {
    return "structural";
  }

  // Check if conflict markers are in the same function/block
  const conflictSections = diff.split("<<<<<<< ");
  if (conflictSections.length <= 2) {
    return "trivial"; // single small conflict
  }

  // Multiple conflicts in same file
  return "parallel";
}

function classifyComplexity(type: ConflictType): MergeComplexity {
  switch (type) {
    case "trivial":
      return "auto";
    case "parallel":
      return "assisted";
    case "dependent":
    case "structural":
    case "binary":
      return "manual";
  }
}

async function analyzeConflicts(
  cwd: string,
  branchA: string,
  branchB: string
): Promise<ConflictInfo[]> {
  const conflicts: ConflictInfo[] = [];

  try {
    const { stdout } = await git(["diff", "--name-only", "--diff-filter=U"], cwd);
    const files = stdout.trim().split("\n").filter(Boolean);

    for (const file of files) {
      let diff = "";
      try {
        const result = await git(["diff", file], cwd);
        diff = result.stdout;
      } catch {
        // ignore
      }

      const type = classifyConflict(file, diff);
      conflicts.push({
        file,
        type,
        complexity: classifyComplexity(type),
        branchA,
        branchB,
      });
    }
  } catch {
    // no conflicts
  }

  return conflicts;
}

// ─── Merge Operations ───────────────────────────────────────

/**
 * Merge a single branch into the current branch.
 * Returns conflict info if merge fails.
 */
async function mergeBranch(
  cwd: string,
  branch: string,
  baseBranch: string
): Promise<{ success: boolean; conflicts: ConflictInfo[] }> {
  try {
    await git(["merge", branch, "--no-edit"], cwd);
    return { success: true, conflicts: [] };
  } catch {
    // Merge failed — analyze conflicts
    const conflicts = await analyzeConflicts(cwd, baseBranch, branch);

    // Abort the failed merge
    try {
      await git(["merge", "--abort"], cwd);
    } catch {
      // already aborted or clean state
    }

    return { success: false, conflicts };
  }
}

/**
 * Merge multiple branches into the base branch sequentially.
 * Atomic: if any merge fails, all are rolled back.
 */
export async function mergeAll(
  projectDir: string,
  branches: string[],
  baseBranch: string
): Promise<MergeResult> {
  if (branches.length === 0) {
    return { success: true, branch: baseBranch, mergedBranches: [], conflicts: [] };
  }

  // Save current state for rollback
  const { stdout: startRef } = await git(
    ["rev-parse", baseBranch],
    projectDir
  );
  const safePoint = startRef.trim();

  // Checkout base branch
  await git(["checkout", baseBranch], projectDir);

  const mergedBranches: string[] = [];
  const allConflicts: ConflictInfo[] = [];

  for (const branch of branches) {
    const result = await mergeBranch(projectDir, branch, baseBranch);

    if (result.success) {
      mergedBranches.push(branch);
    } else {
      allConflicts.push(...result.conflicts);

      // Atomic: roll back all successful merges
      if (mergedBranches.length > 0) {
        await git(["reset", "--hard", safePoint], projectDir);
      }

      return {
        success: false,
        branch: baseBranch,
        mergedBranches: [],
        conflicts: allConflicts,
        error: `Merge failed for branch ${branch}: ${allConflicts.length} conflict(s)`,
      };
    }
  }

  return {
    success: true,
    branch: baseBranch,
    mergedBranches,
    conflicts: [],
  };
}

/**
 * Merge branches one at a time, skipping failed ones.
 * Non-atomic: successful merges are kept even if others fail.
 */
export async function mergeBestEffort(
  projectDir: string,
  branches: string[],
  baseBranch: string
): Promise<MergeResult> {
  if (branches.length === 0) {
    return { success: true, branch: baseBranch, mergedBranches: [], conflicts: [] };
  }

  await git(["checkout", baseBranch], projectDir);

  const mergedBranches: string[] = [];
  const allConflicts: ConflictInfo[] = [];

  for (const branch of branches) {
    const result = await mergeBranch(projectDir, branch, baseBranch);

    if (result.success) {
      mergedBranches.push(branch);
    } else {
      allConflicts.push(...result.conflicts);
    }
  }

  return {
    success: allConflicts.length === 0,
    branch: baseBranch,
    mergedBranches,
    conflicts: allConflicts,
    error: allConflicts.length > 0
      ? `${allConflicts.length} conflict(s) in ${branches.length - mergedBranches.length} branch(es)`
      : undefined,
  };
}

/**
 * Check if branches can be merged cleanly (dry run).
 */
export async function canMergeCleanly(
  projectDir: string,
  branches: string[],
  baseBranch: string
): Promise<{ clean: boolean; conflicts: ConflictInfo[] }> {
  // Save current state
  const { stdout: headRef } = await git(["rev-parse", "HEAD"], projectDir);
  const { stdout: currentBranch } = await git(
    ["rev-parse", "--abbrev-ref", "HEAD"],
    projectDir
  );

  await git(["checkout", baseBranch], projectDir);

  const allConflicts: ConflictInfo[] = [];

  for (const branch of branches) {
    const result = await mergeBranch(projectDir, branch, baseBranch);
    if (!result.success) {
      allConflicts.push(...result.conflicts);
    }
  }

  // Restore to original state
  await git(["reset", "--hard", headRef.trim()], projectDir);
  await git(["checkout", currentBranch.trim()], projectDir);

  return { clean: allConflicts.length === 0, conflicts: allConflicts };
}

/**
 * Clean up merged branches.
 */
export async function cleanupBranches(
  projectDir: string,
  branches: string[]
): Promise<number> {
  let cleaned = 0;
  for (const branch of branches) {
    try {
      await git(["branch", "-D", branch], projectDir);
      cleaned++;
    } catch {
      // branch may not exist
    }
  }
  return cleaned;
}
