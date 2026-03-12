// Prompt builder — constructs rich context prompts from contracts + stories + skills

import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ForgeContext, UserStory } from "@forge/core";

export interface PreflightContext {
  generatedAt: string;
  selectedStory: UserStory;
  touches: string[];
  transition?: { machineName: string; eventName: string };
  entities: Record<string, unknown>;
  machine?: unknown;
  drift?: { hasDrift: boolean; issueCount: number; warnings: string[] };
}

export interface PromptParts {
  system: string;
  context: string;
  task: string;
  constraints: string;
}

export function buildPrompt(parts: PromptParts): string {
  const sections: string[] = [];

  if (parts.system) {
    sections.push(`# System\n\n${parts.system}`);
  }
  if (parts.context) {
    sections.push(`# Context\n\n${parts.context}`);
  }
  if (parts.task) {
    sections.push(`# Task\n\n${parts.task}`);
  }
  if (parts.constraints) {
    sections.push(`# Constraints\n\n${parts.constraints}`);
  }

  return sections.join("\n\n---\n\n");
}

export function buildStoryPrompt(
  ctx: ForgeContext,
  story: UserStory,
  preflight: PreflightContext,
  skillContent?: string
): string {
  const system = [
    "You are an implementation agent working on a software project.",
    "Follow the instructions precisely. Implement the story described below.",
    "After completing implementation, run all quality checks (typecheck, tests, lint).",
    "Fix any issues before marking the story as done.",
    "When you finish, commit your changes with a clear message referencing the story ID.",
  ].join("\n");

  const contextParts: string[] = [];

  // Story details
  contextParts.push(`## Story: ${story.id}\n\n**Title**: ${story.title ?? story.id}`);
  if (story.description) {
    contextParts.push(`**Description**: ${story.description}`);
  }
  if (story.acceptance) {
    contextParts.push(`**Acceptance Criteria**:\n${story.acceptance.map((a) => `- ${a}`).join("\n")}`);
  }

  // Preflight context
  if (preflight.touches.length > 0) {
    contextParts.push(`## Entities Affected\n\n${preflight.touches.join(", ")}`);
  }
  if (preflight.transition) {
    contextParts.push(`## State Transition\n\nMachine: ${preflight.transition.machineName}\nEvent: ${preflight.transition.eventName}`);
  }
  if (preflight.entities && Object.keys(preflight.entities).length > 0) {
    contextParts.push(`## Entity Definitions\n\n\`\`\`json\n${JSON.stringify(preflight.entities, null, 2)}\n\`\`\``);
  }
  if (preflight.machine) {
    contextParts.push(`## State Machine\n\n\`\`\`json\n${JSON.stringify(preflight.machine, null, 2)}\n\`\`\``);
  }
  if (preflight.drift && preflight.drift.warnings.length > 0) {
    contextParts.push(`## Drift Warnings\n\n${preflight.drift.warnings.map((w) => `- ${w}`).join("\n")}`);
  }

  // Skill content injection
  if (skillContent) {
    contextParts.push(`## Agent Skill\n\n${skillContent}`);
  }

  const task = [
    `Implement story **${story.id}** as described above.`,
    story.touches ? `Focus on entities: ${story.touches.join(", ")}` : "",
    story.transition ? `Handle state transition: ${story.transition}` : "",
    "",
    "After implementation:",
    "1. Run typecheck and fix any errors",
    "2. Run tests and ensure they pass",
    "3. Commit changes with message: `feat(${story.id}): <description>`",
  ].filter(Boolean).join("\n");

  const constraints = [
    "- Do not modify files unrelated to this story",
    "- Follow existing code patterns and conventions",
    "- Write tests for new functionality",
    "- Do not break existing tests",
  ].join("\n");

  return buildPrompt({
    system,
    context: contextParts.join("\n\n"),
    task,
    constraints,
  });
}

/** Load a skill file if it exists */
export async function loadSkill(projectDir: string, action: string): Promise<string | undefined> {
  const skillPath = join(projectDir, ".forge", "skills", `${action}.md`);
  if (existsSync(skillPath)) {
    return readFile(skillPath, "utf8");
  }
  return undefined;
}
