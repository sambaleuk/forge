import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";
import type { ForgeConfig, PipelineStage, WorkDocument } from "./types.js";

const DEFAULT_PIPELINE: PipelineStage[] = [
  { stage: "validate", gates: ["schema", "cross-validate"] },
  { stage: "preflight", gates: ["drift"], when: "contracts.model" },
  { stage: "implement", action: "implement", per: "story", max_iterations: 15, sleep: 3 },
  { stage: "verify", gates: ["typecheck", "test"] },
  { stage: "record", action: "moment" },
];

export async function loadConfig(projectDir: string): Promise<ForgeConfig> {
  const configPath = join(projectDir, ".forge", "config.yaml");

  if (!existsSync(configPath)) {
    return {
      project: "unnamed",
      pipeline: DEFAULT_PIPELINE,
    };
  }

  const raw = await readFile(configPath, "utf8");
  const parsed = YAML.parse(raw) as Record<string, unknown>;

  const config: ForgeConfig = {
    project: (parsed.project as string) ?? "unnamed",
    version: parsed.version as string | undefined,
    default_agent: parsed.default_agent as string | undefined,
    plugins: parsed.plugins as string[] | undefined,
    agents: parsed.agents as ForgeConfig["agents"],
    gates: parsed.gates as ForgeConfig["gates"],
    parallel: parsed.parallel as ForgeConfig["parallel"],
    trace: parsed.trace as ForgeConfig["trace"],
  };

  // Load pipeline from separate file or inline config
  const pipelinePath = join(projectDir, ".forge", "pipeline.yaml");
  if (existsSync(pipelinePath)) {
    const pipelineRaw = await readFile(pipelinePath, "utf8");
    const pipelineParsed = YAML.parse(pipelineRaw) as { pipeline?: PipelineStage[] };
    config.pipeline = pipelineParsed.pipeline ?? DEFAULT_PIPELINE;
  } else if (parsed.pipeline) {
    config.pipeline = parsed.pipeline as PipelineStage[];
  } else {
    config.pipeline = DEFAULT_PIPELINE;
  }

  // Load agents from separate file
  const agentsPath = join(projectDir, ".forge", "agents.yaml");
  if (!config.agents && existsSync(agentsPath)) {
    const agentsRaw = await readFile(agentsPath, "utf8");
    const agentsParsed = YAML.parse(agentsRaw) as { agents?: ForgeConfig["agents"] };
    config.agents = agentsParsed.agents;
  }

  return config;
}

export async function loadWork(projectDir: string): Promise<WorkDocument | undefined> {
  const workPath = join(projectDir, "work.yaml");

  if (!existsSync(workPath)) {
    return undefined;
  }

  const raw = await readFile(workPath, "utf8");
  return YAML.parse(raw) as WorkDocument;
}
