// Cross-validates work stories against model entities and state machines

import type { ForgeContext, GateResult, GateIssue } from "@forge/core";
import type { ModelDocument } from "./model-parser.js";
import type { StatesDocument } from "./test-generator.js";

export function crossValidateWorkVsModel(
  work: { stories: Array<{ id: string; touches?: string[]; transition?: string }> },
  model: ModelDocument,
  states?: StatesDocument
): GateResult {
  const issues: GateIssue[] = [];
  const entityNames = new Set(Object.keys(model.entities));

  for (const story of work.stories) {
    // Validate touches
    if (story.touches) {
      for (const entity of story.touches) {
        if (!entityNames.has(entity)) {
          issues.push({
            severity: "error",
            code: "unknown_entity",
            message: `Story '${story.id}' touches unknown entity '${entity}'`,
          });
        }
      }
    }

    // Validate transition
    if (story.transition && states) {
      const parts = story.transition.split(".");
      if (parts.length !== 2) {
        issues.push({
          severity: "error",
          code: "invalid_transition_format",
          message: `Story '${story.id}' transition '${story.transition}' must be 'MachineName.event_name'`,
        });
      } else {
        const [machineName, eventName] = parts;
        const machine = states.machines[machineName];
        if (!machine) {
          issues.push({
            severity: "error",
            code: "unknown_machine",
            message: `Story '${story.id}' references unknown machine '${machineName}'`,
          });
        } else {
          const allEvents = new Set<string>();
          for (const state of Object.values(machine.states)) {
            for (const t of state.transitions) allEvents.add(t.event);
          }
          if (!allEvents.has(eventName)) {
            issues.push({
              severity: "error",
              code: "unknown_event",
              message: `Story '${story.id}' references unknown event '${machineName}.${eventName}'`,
            });
          }
        }
      }
    }
  }

  return {
    passed: !issues.some((i) => i.severity === "error"),
    issues,
  };
}
