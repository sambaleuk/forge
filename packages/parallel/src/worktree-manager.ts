// WorktreeManager — creates and manages git worktrees for parallel agents

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { access, rm, writeFile, mkdir } from "node:fs/promises";
import { join, basename } from "node:path";
import type { UserStory, AgentConfig } from "@forge/core";

const exec = promisify(execFile);

export interface WorktreeInfo {
  path: string;
  branch: string;
  storyId: string;
}

// ─── Git helpers ────────────────────────────────────────────

async function git(
  args: string[],
  cwd: string
): Promise<{ stdout: string; stderr: string }> {
  return exec("git", args, { cwd, maxBuffer: 10 * 1024 * 1024 });
}

async function getCurrentBranch(cwd: string): Promise<string> {
  const { stdout } = await git(["rev-parse", "--abbrev-ref", "HEAD"], cwd);
  return stdout.trim();
}

async function branchExists(cwd: string, branch: string): Promise<boolean> {
  try {
    await git(["rev-parse", "--verify", branch], cwd);
    return true;
  } catch {
    return false;
  }
}

// ─── Worktree CRUD ──────────────────────────────────────────

const WORKTREE_DIR = ".forge/worktrees";

function worktreePath(projectDir: string, storyId: string): string {
  const safeName = storyId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return join(projectDir, WORKTREE_DIR, safeName);
}

function branchName(baseBranch: string, storyId: string): string {
  const safeName = storyId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `forge/${baseBranch}/${safeName}`;
}

/**
 * Create a git worktree for a story.
 * Each story gets its own branch and working directory.
 */
export async function createWorktree(
  projectDir: string,
  story: UserStory,
  baseBranch?: string
): Promise<WorktreeInfo> {
  const base = baseBranch ?? (await getCurrentBranch(projectDir));
  const branch = branchName(base, story.id);
  const path = worktreePath(projectDir, story.id);

  // Ensure the worktree parent dir exists
  await mkdir(join(projectDir, WORKTREE_DIR), { recursive: true });

  // Remove stale worktree if exists
  try {
    await access(path);
    await git(["worktree", "remove", "--force", path], projectDir);
  } catch {
    // doesn't exist, fine
  }

  // Delete stale branch if exists
  if (await branchExists(projectDir, branch)) {
    await git(["branch", "-D", branch], projectDir);
  }

  // Create worktree with new branch from base
  await git(
    ["worktree", "add", "-b", branch, path, base],
    projectDir
  );

  return { path, branch, storyId: story.id };
}

/**
 * Write an AGENT.md context brief into the worktree.
 * This gives the agent enough context about its assigned story.
 */
export async function writeAgentBrief(
  worktreeInfo: WorktreeInfo,
  story: UserStory,
  agentName: string,
  extraContext?: string
): Promise<void> {
  const lines = [
    `# Agent Brief — ${story.id}`,
    "",
    `**Story**: ${story.title}`,
    `**Priority**: ${story.priority}`,
    `**Agent**: ${agentName}`,
    `**Branch**: ${worktreeInfo.branch}`,
    "",
  ];

  if (story.description) {
    lines.push(`## Description`, "", story.description, "");
  }

  if (story.acceptance.length > 0) {
    lines.push(`## Acceptance Criteria`, "");
    for (const ac of story.acceptance) {
      lines.push(`- ${ac}`);
    }
    lines.push("");
  }

  if (story.touches && story.touches.length > 0) {
    lines.push(`## Entities Touched`, "");
    for (const t of story.touches) {
      lines.push(`- ${t}`);
    }
    lines.push("");
  }

  if (story.technical_notes) {
    lines.push(`## Technical Notes`, "", story.technical_notes, "");
  }

  if (extraContext) {
    lines.push(`## Additional Context`, "", extraContext, "");
  }

  await writeFile(
    join(worktreeInfo.path, "AGENT.md"),
    lines.join("\n"),
    "utf-8"
  );
}

/**
 * Remove a worktree and optionally its branch.
 */
export async function removeWorktree(
  projectDir: string,
  worktreeInfo: WorktreeInfo,
  deleteBranch = false
): Promise<void> {
  try {
    await git(
      ["worktree", "remove", "--force", worktreeInfo.path],
      projectDir
    );
  } catch {
    // Force remove directory if git worktree remove fails
    try {
      await rm(worktreeInfo.path, { recursive: true, force: true });
      await git(["worktree", "prune"], projectDir);
    } catch {
      // best effort
    }
  }

  if (deleteBranch) {
    try {
      await git(["branch", "-D", worktreeInfo.branch], projectDir);
    } catch {
      // branch may already be deleted
    }
  }
}

/**
 * List all active forge worktrees.
 */
export async function listWorktrees(
  projectDir: string
): Promise<WorktreeInfo[]> {
  const { stdout } = await git(["worktree", "list", "--porcelain"], projectDir);
  const entries: WorktreeInfo[] = [];

  let currentPath = "";
  let currentBranch = "";

  for (const line of stdout.split("\n")) {
    if (line.startsWith("worktree ")) {
      currentPath = line.slice(9);
    } else if (line.startsWith("branch refs/heads/")) {
      currentBranch = line.slice(18);
    } else if (line === "") {
      if (currentPath && currentBranch.startsWith("forge/")) {
        // Extract storyId from branch name: forge/<base>/<storyId>
        const parts = currentBranch.split("/");
        const storyId = parts.slice(2).join("/");
        entries.push({
          path: currentPath,
          branch: currentBranch,
          storyId,
        });
      }
      currentPath = "";
      currentBranch = "";
    }
  }

  return entries;
}

/**
 * Clean up all forge worktrees.
 */
export async function cleanupAllWorktrees(
  projectDir: string
): Promise<number> {
  const worktrees = await listWorktrees(projectDir);
  let cleaned = 0;

  for (const wt of worktrees) {
    await removeWorktree(projectDir, wt, true);
    cleaned++;
  }

  // Remove the worktree directory itself
  try {
    await rm(join(projectDir, WORKTREE_DIR), { recursive: true, force: true });
  } catch {
    // fine
  }

  return cleaned;
}
