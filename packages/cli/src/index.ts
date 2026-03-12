// @forge/cli — main entry point

import { parseArgs } from "./cli.js";
import { log, colors, header } from "./output.js";
import { runInit } from "./commands/init.js";
import { runValidate } from "./commands/validate.js";
import { runCommand } from "./commands/run.js";
import { runGenerate } from "./commands/generate.js";
import { runStatus } from "./commands/status.js";
import { runLog } from "./commands/log.js";
import { runHandoff } from "./commands/handoff.js";
import { runMerge } from "./commands/merge.js";
import { runMigrate } from "./commands/migrate.js";

const VERSION = "0.1.0";

function showHelp(): void {
  header(`Forge v${VERSION} — Contract-driven agent orchestration`);
  console.log(`${colors.bold("Usage")}: forge <command> [options]\n`);
  console.log(`${colors.bold("Commands")}:`);
  console.log(`  ${colors.cyan("init")} [name]              Initialize a new Forge project`);
  console.log(`  ${colors.cyan("validate")}                 Validate all contracts`);
  console.log(`  ${colors.cyan("run")}                      Execute the implementation pipeline`);
  console.log(`  ${colors.cyan("run")} --story US-001       Run a single story`);
  console.log(`  ${colors.cyan("run")} --parallel           Run with parallel agents (worktrees)`);
  console.log(`  ${colors.cyan("run")} --dry-run            Preview without executing`);
  console.log(`  ${colors.cyan("merge")}                    Merge worktree branches into base`);
  console.log(`  ${colors.cyan("merge")} --dry-run          Check merge compatibility`);
  console.log(`  ${colors.cyan("status")}                   Show project progress`);
  console.log(`  ${colors.cyan("generate")} [sql|types|tests]  Generate artifacts from contracts`);
  console.log(`  ${colors.cyan("log")} [--kind win|fail]     Show moment history`);
  console.log(`  ${colors.cyan("handoff")}                  Generate context transition card`);
  console.log(`  ${colors.cyan("migrate")} <source>         Import from modragor|vibetape`);
  console.log(`  ${colors.cyan("help")}                     Show this help`);
  console.log(`  ${colors.cyan("version")}                  Show version`);
  console.log("");
}

export async function main(argv: string[]): Promise<void> {
  const { command, positional, flags } = parseArgs(argv);
  const projectDir = (flags.dir as string) ?? process.cwd();

  try {
    switch (command) {
      case "init":
        await runInit(positional[0]);
        break;
      case "validate":
        const passed = await runValidate(projectDir);
        if (!passed) process.exit(1);
        break;
      case "run":
        await runCommand(projectDir, flags);
        break;
      case "generate":
      case "gen":
        await runGenerate(projectDir, positional[0], flags);
        break;
      case "status":
        await runStatus(projectDir);
        break;
      case "log":
        await runLog(projectDir, flags);
        break;
      case "handoff":
        await runHandoff(projectDir, flags);
        break;
      case "merge":
        await runMerge(projectDir, flags);
        break;
      case "migrate":
        await runMigrate(projectDir, positional[0], flags);
        break;
      case "version":
      case "-v":
      case "--version":
        console.log(`forge v${VERSION}`);
        break;
      case "help":
      case "-h":
      case "--help":
        showHelp();
        break;
      default:
        log("error", `Unknown command: ${command}`);
        showHelp();
        process.exit(1);
    }
  } catch (err) {
    log("error", `${err}`);
    process.exit(1);
  }
}
