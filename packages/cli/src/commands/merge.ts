// forge merge — merge worktree branches back into base

import {
  listWorktrees,
  mergeAll,
  mergeBestEffort,
  canMergeCleanly,
  cleanupBranches,
  cleanupAllWorktrees,
} from "@forge/parallel";
import { log, colors, header } from "../output.js";

export async function runMerge(
  projectDir: string,
  flags: Record<string, string | boolean>
): Promise<void> {
  header("Forge — Merge");

  const worktrees = await listWorktrees(projectDir);

  if (worktrees.length === 0) {
    log("info", "No forge worktrees found.");
    return;
  }

  log("info", `Found ${worktrees.length} worktree(s):`);
  for (const wt of worktrees) {
    console.log(`  ${colors.cyan(wt.branch)} → ${wt.storyId}`);
  }
  console.log("");

  const branches = worktrees.map((wt) => wt.branch);

  // Determine base branch
  const baseBranch = (flags.base as string) ?? "main";

  // Dry run: just check for conflicts
  if (flags["dry-run"] === true) {
    log("info", "Checking merge compatibility (dry run)...");
    const check = await canMergeCleanly(projectDir, branches, baseBranch);

    if (check.clean) {
      log("success", "All branches can merge cleanly.");
    } else {
      log("warn", `${check.conflicts.length} conflict(s) detected:`);
      for (const c of check.conflicts) {
        console.log(`  ${colors.red("x")} ${c.file} (${c.type}, ${c.complexity})`);
      }
    }
    return;
  }

  // Actual merge
  const strategy = (flags.strategy as string) ?? "auto";
  log("info", `Merging into ${colors.bold(baseBranch)} (strategy: ${strategy})...`);
  console.log("");

  const result =
    strategy === "best-effort"
      ? await mergeBestEffort(projectDir, branches, baseBranch)
      : await mergeAll(projectDir, branches, baseBranch);

  if (result.success) {
    log("success", `Merged ${result.mergedBranches.length} branch(es) into ${baseBranch}`);

    // Cleanup
    if (flags["no-cleanup"] !== true) {
      log("info", "Cleaning up worktrees and branches...");
      const cleaned = await cleanupAllWorktrees(projectDir);
      log("info", `Cleaned ${cleaned} worktree(s)`);
    }
  } else {
    log("error", `Merge failed: ${result.error}`);
    if (result.conflicts.length > 0) {
      console.log("");
      log("warn", "Conflicts:");
      for (const c of result.conflicts) {
        const color = c.complexity === "auto" ? colors.yellow : colors.red;
        console.log(`  ${color(c.complexity)} ${c.file} (${c.type})`);
      }
    }
    process.exit(1);
  }
}
