// forge status — show current project status

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import YAML from "yaml";
import type { WorkDocument } from "@forge/core";
import { log, colors, header, table } from "../output.js";

const STATUS_ICON: Record<string, string> = {
  pending: colors.gray("○"),
  in_progress: colors.blue("◐"),
  done: colors.green("●"),
  complete: colors.green("●"),
  blocked: colors.red("✕"),
};

export async function runStatus(projectDir: string): Promise<void> {
  header("Forge — Status");

  const workPath = join(projectDir, "work.yaml");
  if (!existsSync(workPath)) {
    log("warn", "No work.yaml found");
    return;
  }

  const raw = await readFile(workPath, "utf8");
  const work = YAML.parse(raw) as WorkDocument;

  log("info", `Feature: ${colors.bold(work.feature)}`);
  log("info", `Branch: ${colors.cyan(work.branch)}`);
  console.log("");

  const rows: string[][] = [
    [colors.bold("ID"), colors.bold("Status"), colors.bold("Priority"), colors.bold("Title")],
  ];

  for (const story of work.stories) {
    const icon = STATUS_ICON[story.status] ?? "?";
    rows.push([
      `${icon} ${story.id}`,
      story.status,
      story.priority,
      story.title ?? "",
    ]);
  }

  table(rows);

  // Summary
  const done = work.stories.filter((s) => s.status === "done" || s.status === "complete").length;
  const total = work.stories.length;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  console.log("");
  log("info", `Progress: ${done}/${total} (${pct}%)`);
}
