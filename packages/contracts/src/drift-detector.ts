// Ported from Modragor lib/drift-detector.ts — Schema snapshot comparison

import { readFile } from "node:fs/promises";
import YAML from "yaml";
import { buildRelationalPlan, loadModelFromFile, type ModelDocument, type OnDeleteRule, type RelationalPlan } from "./model-parser.js";

export interface SnapshotColumn {
  type: string;
  nullable: boolean;
  primary?: boolean;
}

export interface SnapshotForeignKey {
  column: string;
  referencesTable: string;
  referencesColumn: string;
  onDelete?: string;
}

export interface SnapshotIndex {
  name: string;
  fields: string[];
  unique?: boolean;
}

export interface SnapshotTable {
  columns: Record<string, SnapshotColumn>;
  foreignKeys?: SnapshotForeignKey[];
  indexes?: SnapshotIndex[];
}

export interface DatabaseSchemaSnapshot {
  tables: Record<string, SnapshotTable>;
}

export type DriftSeverity = "error" | "warn";

export interface DriftIssue {
  severity: DriftSeverity;
  code: string;
  message: string;
}

export interface DriftReport {
  hasDrift: boolean;
  issues: DriftIssue[];
}

function normalizeType(type: string): string {
  return type.replace(/\s+/g, " ").trim().toUpperCase();
}

function normalizeOnDelete(rule: string | undefined): string {
  if (!rule) return "NO ACTION";
  return rule.replace(/_/g, " ").toUpperCase();
}

function onDeleteToSql(rule: OnDeleteRule): string {
  const map: Record<OnDeleteRule, string> = {
    cascade: "CASCADE", restrict: "RESTRICT", set_null: "SET NULL", no_action: "NO ACTION",
  };
  return map[rule];
}

function buildExpectedSnapshotFromPlan(plan: RelationalPlan): DatabaseSchemaSnapshot {
  const tables: Record<string, SnapshotTable> = {};

  for (const table of plan.tables) {
    const columns: Record<string, SnapshotColumn> = {};
    for (const col of table.columns) {
      columns[col.name] = { type: normalizeType(col.sqlType), nullable: col.nullable, primary: col.primary };
    }

    tables[table.tableName] = {
      columns,
      foreignKeys: plan.foreignKeys
        .filter((fk) => fk.table === table.tableName)
        .map((fk) => ({
          column: fk.column,
          referencesTable: fk.referencesTable,
          referencesColumn: fk.referencesColumn,
          onDelete: onDeleteToSql(fk.onDelete),
        })),
      indexes: table.indexes.map((idx) => ({
        name: idx.name ?? `idx_${table.tableName}_${idx.fields.join("_")}`,
        fields: idx.fields,
        unique: idx.unique ?? false,
      })),
    };
  }

  for (const jt of plan.joinTables) {
    tables[jt.name] = {
      columns: {
        [jt.leftColumn]: { type: "UUID", nullable: false, primary: true },
        [jt.rightColumn]: { type: "UUID", nullable: false, primary: true },
      },
      foreignKeys: [
        { column: jt.leftColumn, referencesTable: jt.leftTable, referencesColumn: "id", onDelete: "CASCADE" },
        { column: jt.rightColumn, referencesTable: jt.rightTable, referencesColumn: "id", onDelete: "CASCADE" },
      ],
      indexes: [],
    };
  }

  return { tables };
}

export function buildExpectedSnapshot(model: ModelDocument): DatabaseSchemaSnapshot {
  return buildExpectedSnapshotFromPlan(buildRelationalPlan(model));
}

export function detectDrift(expected: DatabaseSchemaSnapshot, actual: DatabaseSchemaSnapshot): DriftReport {
  const issues: DriftIssue[] = [];

  for (const [tableName, expectedTable] of Object.entries(expected.tables)) {
    const actualTable = actual.tables[tableName];

    if (!actualTable) {
      issues.push({ severity: "error", code: "missing_table", message: `Expected table '${tableName}' is missing from schema snapshot` });
      continue;
    }

    for (const [colName, expectedCol] of Object.entries(expectedTable.columns)) {
      const actualCol = actualTable.columns[colName];
      if (!actualCol) {
        issues.push({ severity: "error", code: "missing_column", message: `Expected column '${tableName}.${colName}' is missing` });
        continue;
      }
      if (normalizeType(expectedCol.type) !== normalizeType(actualCol.type)) {
        issues.push({ severity: "error", code: "column_type_mismatch", message: `Column '${tableName}.${colName}' type mismatch: expected '${expectedCol.type}', got '${actualCol.type}'` });
      }
      if (expectedCol.nullable !== actualCol.nullable) {
        issues.push({ severity: "error", code: "column_nullable_mismatch", message: `Column '${tableName}.${colName}' nullability mismatch: expected '${expectedCol.nullable}', got '${actualCol.nullable}'` });
      }
    }

    for (const colName of Object.keys(actualTable.columns)) {
      if (!expectedTable.columns[colName]) {
        issues.push({ severity: "warn", code: "unexpected_column", message: `Unexpected column '${tableName}.${colName}' found in snapshot` });
      }
    }

    for (const expectedFK of expectedTable.foreignKeys ?? []) {
      const found = (actualTable.foreignKeys ?? []).some((fk) =>
        fk.column === expectedFK.column &&
        fk.referencesTable === expectedFK.referencesTable &&
        fk.referencesColumn === expectedFK.referencesColumn &&
        normalizeOnDelete(fk.onDelete) === normalizeOnDelete(expectedFK.onDelete)
      );
      if (!found) {
        issues.push({ severity: "error", code: "missing_foreign_key", message: `Missing foreign key '${tableName}.${expectedFK.column}' -> '${expectedFK.referencesTable}.${expectedFK.referencesColumn}'` });
      }
    }

    for (const expectedIdx of expectedTable.indexes ?? []) {
      const found = (actualTable.indexes ?? []).some((idx) =>
        idx.name === expectedIdx.name ||
        (idx.fields.join(",") === expectedIdx.fields.join(",") && Boolean(idx.unique) === Boolean(expectedIdx.unique))
      );
      if (!found) {
        issues.push({ severity: "warn", code: "missing_index", message: `Expected index '${expectedIdx.name}' on '${tableName}' is missing` });
      }
    }
  }

  for (const tableName of Object.keys(actual.tables)) {
    if (!expected.tables[tableName]) {
      issues.push({ severity: "warn", code: "unexpected_table", message: `Unexpected table '${tableName}' found in snapshot` });
    }
  }

  return { hasDrift: issues.some((i) => i.severity === "error"), issues };
}

export async function runDriftDetection(options: {
  modelPath: string;
  snapshotPath: string;
}): Promise<{ expected: DatabaseSchemaSnapshot; actual: DatabaseSchemaSnapshot; report: DriftReport }> {
  const model = await loadModelFromFile(options.modelPath);
  const expected = buildExpectedSnapshot(model);

  const snapshotRaw = await readFile(options.snapshotPath, "utf8");
  const actual = (options.snapshotPath.endsWith(".yaml") || options.snapshotPath.endsWith(".yml")
    ? YAML.parse(snapshotRaw)
    : JSON.parse(snapshotRaw)) as DatabaseSchemaSnapshot;

  return { expected, actual, report: detectDrift(expected, actual) };
}
