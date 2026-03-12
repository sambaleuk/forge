// Ported from Modragor lib/model-parser.ts — Entity model parser, SQL & TypeScript generation

import { readFile } from "node:fs/promises";
import YAML from "yaml";

export type AttributeType =
  | "uuid" | "string" | "text" | "integer" | "number"
  | "boolean" | "timestamp" | "date" | "json" | "state";

export type OnDeleteRule = "cascade" | "restrict" | "set_null" | "no_action";

export interface AttributeConstraints {
  min_length?: number;
  max_length?: number;
  min?: number;
  max?: number;
  pattern?: string;
  precision?: number;
  scale?: number;
  enum?: Array<string | number | boolean | null>;
}

export interface AttributeDefinition {
  type: AttributeType;
  primary?: boolean;
  required?: boolean;
  auto?: boolean;
  ref?: string;
  default?: unknown;
  constraints?: AttributeConstraints;
}

export interface RelationDefinition {
  target: string;
  type: "one-to-many" | "many-to-many" | "many-to-one";
  required?: boolean;
  label: string;
  on_delete?: OnDeleteRule;
  composition?: boolean;
  join_table?: string;
}

export interface IndexDefinition {
  name?: string;
  fields: string[];
  unique?: boolean;
}

export interface EntityDefinition {
  description: string;
  attributes: Record<string, AttributeDefinition>;
  relations?: RelationDefinition[];
  indexes?: IndexDefinition[];
}

export interface ModelDocument {
  version: string;
  entities: Record<string, EntityDefinition>;
}

export interface ColumnPlan {
  name: string;
  sqlType: string;
  nullable: boolean;
  primary: boolean;
  auto: boolean;
  defaultValue?: unknown;
}

export interface TablePlan {
  entity: string;
  tableName: string;
  columns: ColumnPlan[];
  indexes: IndexDefinition[];
}

export interface ForeignKeyPlan {
  table: string;
  column: string;
  referencesTable: string;
  referencesColumn: string;
  onDelete: OnDeleteRule;
}

export interface JoinTablePlan {
  name: string;
  leftTable: string;
  rightTable: string;
  leftColumn: string;
  rightColumn: string;
}

export interface RelationalPlan {
  tables: TablePlan[];
  foreignKeys: ForeignKeyPlan[];
  joinTables: JoinTablePlan[];
}

// ─── Naming ─────────────────────────────────────────────────────

const ENTITY_NAME_RE = /^[A-Z][A-Za-z0-9_]*$/;
const ATTRIBUTE_NAME_RE = /^[a-z][a-z0-9_]*$/;

export function toSnakeCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[-\s]+/g, "_")
    .toLowerCase();
}

export function entityToTableName(entityName: string): string {
  return toSnakeCase(entityName);
}

// ─── Helpers ────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const VALID_TYPES: AttributeType[] = [
  "uuid", "string", "text", "integer", "number", "boolean", "timestamp", "date", "json", "state",
];

// ─── Parsing ────────────────────────────────────────────────────

export function parseModel(raw: unknown): ModelDocument {
  assert(isRecord(raw), "Model root must be an object");
  assert(typeof raw.version === "string", "model.version must be a string");
  assert(isRecord(raw.entities), "model.entities must be an object");

  const entities: Record<string, EntityDefinition> = {};

  for (const [entityName, entityRaw] of Object.entries(raw.entities)) {
    assert(ENTITY_NAME_RE.test(entityName), `Invalid entity name '${entityName}'`);
    assert(isRecord(entityRaw), `Entity '${entityName}' must be an object`);
    assert(typeof entityRaw.description === "string", `Entity '${entityName}' must include a description`);
    assert(isRecord(entityRaw.attributes), `Entity '${entityName}.attributes' must be an object`);

    const attributes: Record<string, AttributeDefinition> = {};
    for (const [attrName, attrRaw] of Object.entries(entityRaw.attributes)) {
      assert(ATTRIBUTE_NAME_RE.test(attrName), `Invalid attribute name '${entityName}.${attrName}'`);
      assert(isRecord(attrRaw), `Attribute '${entityName}.${attrName}' must be an object`);
      assert(
        typeof attrRaw.type === "string" && VALID_TYPES.includes(attrRaw.type as AttributeType),
        `Attribute '${entityName}.${attrName}.type' is invalid`
      );

      const attr: AttributeDefinition = { type: attrRaw.type as AttributeType };
      if (attrRaw.primary !== undefined) attr.primary = attrRaw.primary as boolean;
      if (attrRaw.required !== undefined) attr.required = attrRaw.required as boolean;
      if (attrRaw.auto !== undefined) attr.auto = attrRaw.auto as boolean;
      if (attrRaw.ref !== undefined) attr.ref = attrRaw.ref as string;
      if (attrRaw.default !== undefined) attr.default = attrRaw.default;
      if (attrRaw.constraints !== undefined) attr.constraints = attrRaw.constraints as AttributeConstraints;

      if (attr.type === "state") {
        assert(typeof attr.ref === "string" && attr.ref.length > 0,
          `Attribute '${entityName}.${attrName}' with type 'state' must define ref`);
      }

      attributes[attrName] = attr;
    }

    const relations: RelationDefinition[] = [];
    if (entityRaw.relations !== undefined) {
      assert(Array.isArray(entityRaw.relations), `Entity '${entityName}.relations' must be an array`);
      for (const relRaw of entityRaw.relations) {
        assert(isRecord(relRaw), `Relation on '${entityName}' must be an object`);
        const relType = relRaw.type as string;
        assert(["one-to-many", "many-to-many", "many-to-one"].includes(relType),
          `Invalid relation type '${relType}' on '${entityName}'`);

        const rel: RelationDefinition = {
          target: relRaw.target as string,
          type: relType as RelationDefinition["type"],
          label: relRaw.label as string,
        };
        if (relRaw.required !== undefined) rel.required = relRaw.required as boolean;
        if (relRaw.on_delete !== undefined) rel.on_delete = relRaw.on_delete as OnDeleteRule;
        if (relRaw.composition !== undefined) rel.composition = relRaw.composition as boolean;
        if (relRaw.join_table !== undefined) rel.join_table = relRaw.join_table as string;

        if (rel.type === "many-to-many") {
          assert(!!rel.join_table, `Relation '${entityName} -> ${rel.target}' many-to-many requires join_table`);
        }

        relations.push(rel);
      }
    }

    const indexes: IndexDefinition[] = [];
    if (entityRaw.indexes !== undefined) {
      assert(Array.isArray(entityRaw.indexes), `Entity '${entityName}.indexes' must be an array`);
      for (const idxRaw of entityRaw.indexes) {
        assert(isRecord(idxRaw), `Index on '${entityName}' must be an object`);
        assert(Array.isArray(idxRaw.fields), `Index fields on '${entityName}' must be an array`);
        indexes.push({
          name: idxRaw.name as string | undefined,
          fields: idxRaw.fields as string[],
          unique: idxRaw.unique as boolean | undefined,
        });
      }
    }

    entities[entityName] = { description: entityRaw.description as string, attributes, relations, indexes };
  }

  // Validate relation targets exist
  for (const [entityName, entity] of Object.entries(entities)) {
    for (const rel of entity.relations ?? []) {
      assert(!!entities[rel.target], `Entity '${entityName}' references missing relation target '${rel.target}'`);
    }
  }

  return { version: raw.version as string, entities };
}

export async function loadModelFromFile(path: string): Promise<ModelDocument> {
  const content = await readFile(path, "utf8");
  const parsed = path.endsWith(".yaml") || path.endsWith(".yml")
    ? YAML.parse(content)
    : JSON.parse(content);
  return parseModel(parsed);
}

export function getEntitySubset(model: ModelDocument, entityNames: string[]): ModelDocument {
  const subset: Record<string, EntityDefinition> = {};
  for (const name of entityNames) {
    assert(!!model.entities[name], `Entity '${name}' does not exist in model`);
    subset[name] = model.entities[name];
  }
  return { version: model.version, entities: subset };
}

// ─── SQL Type Mapping ───────────────────────────────────────────

function attributeToSqlType(attr: AttributeDefinition): string {
  switch (attr.type) {
    case "uuid": return "UUID";
    case "string": return attr.constraints?.max_length ? `VARCHAR(${attr.constraints.max_length})` : "VARCHAR(255)";
    case "text": return "TEXT";
    case "integer": return "INTEGER";
    case "number": return "NUMERIC";
    case "boolean": return "BOOLEAN";
    case "timestamp": return "TIMESTAMP";
    case "date": return "DATE";
    case "json": return "JSONB";
    case "state": return "VARCHAR(100)";
  }
}

function addColumnIfMissing(table: TablePlan, column: ColumnPlan): void {
  if (!table.columns.some((c) => c.name === column.name)) {
    table.columns.push(column);
  }
}

// ─── Relational Plan ────────────────────────────────────────────

export function buildRelationalPlan(model: ModelDocument): RelationalPlan {
  const tables: TablePlan[] = [];
  const foreignKeys: ForeignKeyPlan[] = [];
  const joinTables: JoinTablePlan[] = [];
  const tableByEntity = new Map<string, TablePlan>();

  for (const [entityName, entity] of Object.entries(model.entities)) {
    const tableName = entityToTableName(entityName);
    const columns: ColumnPlan[] = Object.entries(entity.attributes).map(([name, attr]) => ({
      name,
      sqlType: attributeToSqlType(attr),
      nullable: !attr.primary && !attr.required,
      primary: Boolean(attr.primary),
      auto: Boolean(attr.auto),
      defaultValue: attr.default,
    }));

    const table: TablePlan = { entity: entityName, tableName, columns, indexes: entity.indexes ?? [] };
    tables.push(table);
    tableByEntity.set(entityName, table);
  }

  const seenFK = new Set<string>();
  const seenJoin = new Set<string>();

  for (const [entityName, entity] of Object.entries(model.entities)) {
    const sourceTable = tableByEntity.get(entityName);
    if (!sourceTable) continue;

    for (const rel of entity.relations ?? []) {
      const targetTable = tableByEntity.get(rel.target);
      if (!targetTable) continue;

      if (rel.type === "many-to-one") {
        const col = `${toSnakeCase(rel.target)}_id`;
        addColumnIfMissing(sourceTable, { name: col, sqlType: "UUID", nullable: !rel.required, primary: false, auto: false });
        const key = `${sourceTable.tableName}.${col}->${targetTable.tableName}.id`;
        if (!seenFK.has(key)) {
          foreignKeys.push({ table: sourceTable.tableName, column: col, referencesTable: targetTable.tableName, referencesColumn: "id", onDelete: rel.on_delete ?? "no_action" });
          seenFK.add(key);
        }
      }

      if (rel.type === "one-to-many") {
        const col = `${toSnakeCase(entityName)}_id`;
        addColumnIfMissing(targetTable, { name: col, sqlType: "UUID", nullable: !rel.required, primary: false, auto: false });
        const onDelete: OnDeleteRule = rel.on_delete ?? (rel.composition ? "cascade" : "no_action");
        const key = `${targetTable.tableName}.${col}->${sourceTable.tableName}.id`;
        if (!seenFK.has(key)) {
          foreignKeys.push({ table: targetTable.tableName, column: col, referencesTable: sourceTable.tableName, referencesColumn: "id", onDelete });
          seenFK.add(key);
        }
      }

      if (rel.type === "many-to-many" && rel.join_table && !seenJoin.has(rel.join_table)) {
        joinTables.push({
          name: rel.join_table,
          leftTable: sourceTable.tableName,
          rightTable: targetTable.tableName,
          leftColumn: `${toSnakeCase(entityName)}_id`,
          rightColumn: `${toSnakeCase(rel.target)}_id`,
        });
        seenJoin.add(rel.join_table);
      }
    }
  }

  return { tables, foreignKeys, joinTables };
}

// ─── SQL Generation ─────────────────────────────────────────────

function onDeleteSql(rule: OnDeleteRule): string {
  const map: Record<OnDeleteRule, string> = { cascade: "CASCADE", restrict: "RESTRICT", set_null: "SET NULL", no_action: "NO ACTION" };
  return map[rule];
}

function serializeSqlDefault(value: unknown): string {
  if (value === null) return "NULL";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "string") return `'${value.replace(/'/g, "''")}'`;
  return `'${JSON.stringify(value).replace(/'/g, "''")}'`;
}

export function generateSqlSchema(model: ModelDocument): string {
  const plan = buildRelationalPlan(model);
  const stmts: string[] = [];

  for (const table of plan.tables) {
    const cols = table.columns.map((c) => {
      const parts = [`"${c.name}"`, c.sqlType];
      if (c.primary) parts.push("PRIMARY KEY");
      if (!c.nullable) parts.push("NOT NULL");
      if (c.auto && c.sqlType === "TIMESTAMP") parts.push("DEFAULT CURRENT_TIMESTAMP");
      if (c.defaultValue !== undefined) parts.push(`DEFAULT ${serializeSqlDefault(c.defaultValue)}`);
      return `  ${parts.join(" ")}`;
    });
    stmts.push(`CREATE TABLE IF NOT EXISTS "${table.tableName}" (\n${cols.join(",\n")}\n);`);
  }

  for (const jt of plan.joinTables) {
    stmts.push([
      `CREATE TABLE IF NOT EXISTS "${jt.name}" (`,
      `  "${jt.leftColumn}" UUID NOT NULL,`,
      `  "${jt.rightColumn}" UUID NOT NULL,`,
      `  PRIMARY KEY ("${jt.leftColumn}", "${jt.rightColumn}"),`,
      `  FOREIGN KEY ("${jt.leftColumn}") REFERENCES "${jt.leftTable}"("id") ON DELETE CASCADE,`,
      `  FOREIGN KEY ("${jt.rightColumn}") REFERENCES "${jt.rightTable}"("id") ON DELETE CASCADE`,
      `);`,
    ].join("\n"));
  }

  for (const fk of plan.foreignKeys) {
    stmts.push(
      `ALTER TABLE "${fk.table}" ADD CONSTRAINT "fk_${fk.table}_${fk.column}" ` +
      `FOREIGN KEY ("${fk.column}") REFERENCES "${fk.referencesTable}"("${fk.referencesColumn}") ` +
      `ON DELETE ${onDeleteSql(fk.onDelete)};`
    );
  }

  for (const table of plan.tables) {
    for (const idx of table.indexes) {
      const name = idx.name ?? `idx_${table.tableName}_${idx.fields.join("_")}`;
      const unique = idx.unique ? "UNIQUE " : "";
      const fields = idx.fields.map((f) => `"${f}"`).join(", ");
      stmts.push(`CREATE ${unique}INDEX IF NOT EXISTS "${name}" ON "${table.tableName}" (${fields});`);
    }
  }

  return stmts.join("\n\n");
}

// ─── TypeScript Generation ──────────────────────────────────────

function attributeToTsType(attr: AttributeDefinition): string {
  switch (attr.type) {
    case "uuid": case "string": case "text": case "timestamp": case "date": case "state":
      return "string";
    case "integer": case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "json":
      return "Record<string, unknown>";
  }
}

export function generateTypeDefinitions(model: ModelDocument): string {
  const chunks: string[] = ["/* Auto-generated by Forge contracts */"];

  for (const [entityName, entity] of Object.entries(model.entities)) {
    chunks.push(`\nexport interface ${entityName} {`);
    for (const [attrName, attr] of Object.entries(entity.attributes)) {
      const optional = !attr.primary && !attr.required ? "?" : "";
      chunks.push(`  ${attrName}${optional}: ${attributeToTsType(attr)};`);
    }
    chunks.push("}");
  }

  return chunks.join("\n") + "\n";
}
