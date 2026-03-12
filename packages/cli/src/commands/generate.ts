// forge generate — generate artifacts from contracts

import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import YAML from "yaml";
import {
  loadModelFromFile,
  generateSqlSchema,
  generateTypeDefinitions,
  generateAllTests,
  generateVitestSuite,
} from "@forge/contracts";
import type { StatesDocument } from "@forge/contracts";
import { log, colors, header } from "../output.js";

type GenerateTarget = "sql" | "types" | "tests";

export async function runGenerate(
  projectDir: string,
  target?: string,
  flags?: Record<string, string | boolean>
): Promise<void> {
  header("Forge — Generate");

  const modelPath = join(projectDir, "contracts", "model.yaml");
  if (!existsSync(modelPath)) {
    log("error", "No contracts/model.yaml found");
    process.exit(1);
  }

  const model = await loadModelFromFile(modelPath);
  const validTargets: GenerateTarget[] = ["sql", "types", "tests"];

  if (target && !validTargets.includes(target as GenerateTarget)) {
    log("error", `Unknown target '${target}'. Valid: ${validTargets.join(", ")}`);
    process.exit(1);
  }

  const targets: GenerateTarget[] = target
    ? [target as GenerateTarget]
    : validTargets;

  const outputDir = (flags?.output as string) ?? projectDir;

  for (const t of targets) {
    switch (t) {
      case "sql": {
        const sql = generateSqlSchema(model);
        const outPath = join(outputDir, "schema.sql");
        await writeFile(outPath, sql, "utf8");
        log("success", `Generated ${colors.cyan(outPath)}`);
        break;
      }
      case "types": {
        const types = generateTypeDefinitions(model);
        const outPath = join(outputDir, "types.generated.ts");
        await writeFile(outPath, types, "utf8");
        log("success", `Generated ${colors.cyan(outPath)}`);
        break;
      }
      case "tests": {
        const statesPath = join(projectDir, "contracts", "states.yaml");
        if (!existsSync(statesPath)) {
          log("warn", "No contracts/states.yaml — skipping state transition tests");
          break;
        }
        const statesRaw = await readFile(statesPath, "utf8");
        const states = YAML.parse(statesRaw) as StatesDocument;
        const testCases = generateAllTests({ states, model });
        const suite = generateVitestSuite(testCases);
        const outPath = join(outputDir, "contracts.test.ts");
        await writeFile(outPath, suite, "utf8");
        log("success", `Generated ${colors.cyan(outPath)} (${testCases.length} test cases)`);
        break;
      }
    }
  }
}
