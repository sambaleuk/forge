// @forge/contracts — Contract validation plugin

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import YAML from "yaml";
import type { ForgePlugin, ForgeContext, GateResult } from "@forge/core";
import { parseModel, loadModelFromFile } from "./model-parser.js";
import { crossValidateWorkVsModel } from "./cross-validator.js";
import { buildExpectedSnapshot, detectDrift } from "./drift-detector.js";
import type { StatesDocument } from "./test-generator.js";
import type { DatabaseSchemaSnapshot } from "./drift-detector.js";

// ─── Gates ──────────────────────────────────────────────────────

async function schemaGate(ctx: ForgeContext): Promise<GateResult> {
  const issues: GateResult["issues"] = [];
  const dir = ctx.projectDir;

  // Validate model if present
  const modelPath = join(dir, "contracts", "model.yaml");
  if (existsSync(modelPath)) {
    try {
      await loadModelFromFile(modelPath);
    } catch (err) {
      issues.push({ severity: "error", code: "invalid_model", message: `Model validation failed: ${err}` });
    }
  }

  // Validate states if present
  const statesPath = join(dir, "contracts", "states.yaml");
  if (existsSync(statesPath)) {
    try {
      const raw = await readFile(statesPath, "utf8");
      const parsed = YAML.parse(raw) as StatesDocument;
      if (!parsed.machines || typeof parsed.machines !== "object") {
        issues.push({ severity: "error", code: "invalid_states", message: "states.yaml must define 'machines'" });
      }
    } catch (err) {
      issues.push({ severity: "error", code: "invalid_states", message: `States validation failed: ${err}` });
    }
  }

  // Validate work if present
  const workPath = join(dir, "work.yaml");
  if (existsSync(workPath)) {
    try {
      const raw = await readFile(workPath, "utf8");
      const parsed = YAML.parse(raw);
      if (!parsed.stories || !Array.isArray(parsed.stories)) {
        issues.push({ severity: "error", code: "invalid_work", message: "work.yaml must define 'stories' array" });
      }
    } catch (err) {
      issues.push({ severity: "error", code: "invalid_work", message: `Work validation failed: ${err}` });
    }
  }

  return { passed: !issues.some((i) => i.severity === "error"), issues };
}

async function crossValidateGate(ctx: ForgeContext): Promise<GateResult> {
  const dir = ctx.projectDir;
  const modelPath = join(dir, "contracts", "model.yaml");
  const statesPath = join(dir, "contracts", "states.yaml");

  if (!existsSync(modelPath) || !ctx.work) {
    return { passed: true, issues: [] };
  }

  const model = await loadModelFromFile(modelPath);

  let states: StatesDocument | undefined;
  if (existsSync(statesPath)) {
    const raw = await readFile(statesPath, "utf8");
    states = YAML.parse(raw) as StatesDocument;
  }

  return crossValidateWorkVsModel(ctx.work, model, states);
}

async function driftGate(ctx: ForgeContext): Promise<GateResult> {
  const dir = ctx.projectDir;
  const modelPath = join(dir, "contracts", "model.yaml");
  const snapshotPath = join(dir, "schema.snapshot.yaml");
  const snapshotPathJson = join(dir, "schema.snapshot.json");

  const actualPath = existsSync(snapshotPath)
    ? snapshotPath
    : existsSync(snapshotPathJson) ? snapshotPathJson : null;

  if (!existsSync(modelPath) || !actualPath) {
    return { passed: true, issues: [] };
  }

  const model = await loadModelFromFile(modelPath);
  const expected = buildExpectedSnapshot(model);

  const snapshotRaw = await readFile(actualPath, "utf8");
  const actual: DatabaseSchemaSnapshot = actualPath.endsWith(".yaml")
    ? YAML.parse(snapshotRaw)
    : JSON.parse(snapshotRaw);

  const report = detectDrift(expected, actual);

  return {
    passed: !report.hasDrift,
    issues: report.issues.map((i) => ({
      severity: i.severity,
      code: i.code,
      message: i.message,
    })),
  };
}

// ─── Plugin ─────────────────────────────────────────────────────

export const contractsPlugin: ForgePlugin = {
  name: "@forge/contracts",
  version: "0.1.0",
  gates: {
    schema: schemaGate,
    "cross-validate": crossValidateGate,
    drift: driftGate,
  },
};

export default contractsPlugin;

// Re-export all modules
export { StateMachine } from "./state-machine.js";
export type {
  TransitionDefinition, StateDefinition, MachineDefinition,
  MachineRuntime, TransitionResult, GuardContext, GuardResolver, ActionResolver,
} from "./state-machine.js";

export { parseModel, loadModelFromFile, buildRelationalPlan, generateSqlSchema, generateTypeDefinitions, toSnakeCase, entityToTableName } from "./model-parser.js";
export type {
  AttributeType, OnDeleteRule, AttributeDefinition, RelationDefinition,
  EntityDefinition, ModelDocument, RelationalPlan, TablePlan, ColumnPlan,
  ForeignKeyPlan, JoinTablePlan,
} from "./model-parser.js";

export { buildExpectedSnapshot, detectDrift, runDriftDetection } from "./drift-detector.js";
export type { DatabaseSchemaSnapshot, SnapshotTable, SnapshotColumn, DriftReport, DriftIssue } from "./drift-detector.js";

export { generateStateTransitionTests, generateRelationIntegrityTests, generateAllTests, generateVitestSuite } from "./test-generator.js";
export type { StatesDocument, GeneratedTestCase, GeneratedTestKind } from "./test-generator.js";

export { crossValidateWorkVsModel } from "./cross-validator.js";
