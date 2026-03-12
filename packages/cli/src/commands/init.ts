// forge init — scaffold a new Forge project

import { writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";
import { log, colors } from "../output.js";

const DEFAULT_CONFIG = {
  project: "",
  version: "0.1.0",
  plugins: ["@forge/contracts", "@forge/loop"],
};

const DEFAULT_AGENTS = {
  agents: {
    claude: {
      bin: "claude",
      args: ["--dangerously-skip-permissions", "-p"],
      mode: "arg",
      capabilities: ["implement", "review", "test"],
    },
  },
};

const DEFAULT_PIPELINE = {
  pipeline: [
    { stage: "validate", gates: ["schema", "cross-validate"] },
    { stage: "preflight", gates: ["drift"] },
    { stage: "implement", action: "implement", per: "story" },
    { stage: "verify", gates: ["typecheck", "test"] },
  ],
};

const SAMPLE_WORK = {
  feature: "Initial feature",
  description: "Describe your feature here",
  branch: "feat/initial",
  status: "pending",
  stories: [
    {
      id: "US-001",
      title: "First user story",
      description: "Describe what needs to be built",
      priority: "high",
      status: "pending",
      acceptance: ["Acceptance criterion 1", "Acceptance criterion 2"],
    },
  ],
};

export async function runInit(name?: string): Promise<void> {
  const dir = name ? join(process.cwd(), name) : process.cwd();
  const projectName = name ?? dir.split("/").pop() ?? "forge-project";

  if (name && !existsSync(dir)) {
    await mkdir(dir, { recursive: true });
  }

  // Create directory structure
  const dirs = [
    ".forge",
    ".forge/skills",
    ".forge/logs",
    "contracts",
  ];

  for (const d of dirs) {
    const path = join(dir, d);
    if (!existsSync(path)) {
      await mkdir(path, { recursive: true });
    }
  }

  // Write config files
  const configPath = join(dir, ".forge", "config.yaml");
  if (!existsSync(configPath)) {
    await writeFile(configPath, YAML.stringify({ ...DEFAULT_CONFIG, project: projectName }), "utf8");
    log("success", `Created ${colors.cyan(".forge/config.yaml")}`);
  }

  const agentsPath = join(dir, ".forge", "agents.yaml");
  if (!existsSync(agentsPath)) {
    await writeFile(agentsPath, YAML.stringify(DEFAULT_AGENTS), "utf8");
    log("success", `Created ${colors.cyan(".forge/agents.yaml")}`);
  }

  const pipelinePath = join(dir, ".forge", "pipeline.yaml");
  if (!existsSync(pipelinePath)) {
    await writeFile(pipelinePath, YAML.stringify(DEFAULT_PIPELINE), "utf8");
    log("success", `Created ${colors.cyan(".forge/pipeline.yaml")}`);
  }

  const workPath = join(dir, "work.yaml");
  if (!existsSync(workPath)) {
    await writeFile(workPath, YAML.stringify(SAMPLE_WORK), "utf8");
    log("success", `Created ${colors.cyan("work.yaml")}`);
  }

  console.log("");
  log("success", `Project ${colors.bold(projectName)} initialized`);
  console.log("");
  console.log(`  Next steps:`);
  console.log(`  1. Edit ${colors.cyan("work.yaml")} with your stories`);
  console.log(`  2. Add ${colors.cyan("contracts/model.yaml")} for entity contracts (optional)`);
  console.log(`  3. Run ${colors.bold("forge validate")} to check contracts`);
  console.log(`  4. Run ${colors.bold("forge run")} to start implementation`);
  console.log("");
}
