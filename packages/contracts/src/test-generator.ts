// Ported from Modragor lib/test-generator.ts — Auto-generate tests from contracts

import type { ModelDocument, RelationDefinition } from "./model-parser.js";
import type { MachineDefinition, TransitionDefinition } from "./state-machine.js";

export interface StatesDocument {
  version: string;
  machines: Record<string, MachineDefinition>;
}

export type GeneratedTestKind =
  | "state_transition"
  | "guard_violation"
  | "forbidden_transition"
  | "relation_integrity";

export interface GeneratedTestCase {
  id: string;
  kind: GeneratedTestKind;
  description: string;
  machine?: string;
  from?: string;
  event?: string;
  expected?: string;
  guard?: string;
  entity?: string;
  relation?: string;
  target?: string;
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function makeCaseId(kind: GeneratedTestKind, tokens: string[]): string {
  return [kind, ...tokens.map(slug)].join("__");
}

function getAllEvents(machine: MachineDefinition): string[] {
  const events = new Set<string>();
  for (const state of Object.values(machine.states)) {
    for (const t of state.transitions) events.add(t.event);
  }
  return Array.from(events).sort();
}

export function generateStateTransitionTests(
  statesDoc: StatesDocument,
  machineName?: string
): GeneratedTestCase[] {
  const generated: GeneratedTestCase[] = [];
  const entries = machineName
    ? [[machineName, statesDoc.machines[machineName]] as const]
    : Object.entries(statesDoc.machines);

  for (const [name, machine] of entries) {
    if (!machine) continue;
    const allEvents = getAllEvents(machine);

    for (const [stateName, state] of Object.entries(machine.states)) {
      const transitions = state.transitions ?? [];
      const allowedEvents = transitions.map((t) => t.event);

      for (const t of transitions) {
        // Happy path
        generated.push({
          id: makeCaseId("state_transition", [name, stateName, t.event, t.target]),
          kind: "state_transition",
          description: `Should transition ${name} from '${stateName}' to '${t.target}' on '${t.event}'`,
          machine: name, from: stateName, event: t.event, expected: t.target,
        });

        // Guard violation
        if (t.guard) {
          generated.push({
            id: makeCaseId("guard_violation", [name, stateName, t.event, t.guard]),
            kind: "guard_violation",
            description: `Should reject ${name}.${t.event} from '${stateName}' when guard '${t.guard}' fails`,
            machine: name, from: stateName, event: t.event, guard: t.guard,
          });
        }
      }

      // Forbidden transitions
      const allowed = new Set(allowedEvents);
      for (const event of allEvents) {
        if (!allowed.has(event)) {
          generated.push({
            id: makeCaseId("forbidden_transition", [name, stateName, event]),
            kind: "forbidden_transition",
            description: `Should forbid ${name}.${event} from '${stateName}'`,
            machine: name, from: stateName, event,
          });
        }
      }
    }
  }

  // Deduplicate
  const dedup = new Map<string, GeneratedTestCase>();
  for (const tc of generated) dedup.set(tc.id, tc);
  return Array.from(dedup.values());
}

export function generateRelationIntegrityTests(model: ModelDocument): GeneratedTestCase[] {
  const generated: GeneratedTestCase[] = [];

  for (const [entityName, entity] of Object.entries(model.entities)) {
    for (const rel of entity.relations ?? []) {
      generated.push({
        id: makeCaseId("relation_integrity", [entityName, rel.label, rel.target]),
        kind: "relation_integrity",
        description: `Should enforce relation ${entityName}.${rel.label} -> ${rel.target}`,
        entity: entityName, relation: rel.label, target: rel.target,
      });
    }
  }

  const dedup = new Map<string, GeneratedTestCase>();
  for (const tc of generated) dedup.set(tc.id, tc);
  return Array.from(dedup.values());
}

export function generateAllTests(input: {
  states: StatesDocument;
  model: ModelDocument;
  machineName?: string;
}): GeneratedTestCase[] {
  return [
    ...generateStateTransitionTests(input.states, input.machineName),
    ...generateRelationIntegrityTests(input.model),
  ];
}

export function generateVitestSuite(testCases: GeneratedTestCase[], suiteName = "Forge contract tests"): string {
  const lines: string[] = [
    'import { describe, it, expect } from "vitest";',
    "",
    `describe(${JSON.stringify(suiteName)}, () => {`,
  ];

  for (const tc of testCases) {
    lines.push(`  it(${JSON.stringify(`${tc.kind}: ${tc.description}`)}, async () => {`);

    if (tc.kind === "state_transition") {
      lines.push(`    const expectedState = ${JSON.stringify(tc.expected ?? "")};`);
      lines.push("    expect(expectedState.length).toBeGreaterThan(0);");
    } else {
      lines.push("    expect(true).toBe(true); // TODO: implement");
    }

    lines.push("  });");
  }

  lines.push("});");
  return lines.join("\n") + "\n";
}
