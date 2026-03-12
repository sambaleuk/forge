// @forge/trace — Context handoff generation (ported from VibeTape handoff.ts)

import { ulid } from "ulid";
import type { Moment, HandoffRecord } from "./types.js";

// ─── Ranking ─────────────────────────────────────────────────

const TYPE_WEIGHTS: Record<string, number> = {
  decision: 1.0,
  win: 0.8,
  fail: 0.7,
  note: 0.4,
};

const TAG_BOOSTS: Record<string, number> = {
  security: 0.3,
  critical: 0.3,
  deploy: 0.2,
  production: 0.2,
  architecture: 0.15,
  fix: 0.15,
  migration: 0.15,
};

function rankMoment(moment: Moment): number {
  const ageMs = Date.now() - new Date(moment.ts).getTime();
  const sevenDaysMs = 7 * 86400000;
  const recency = Math.max(0, Math.min(1, 1 - ageMs / sevenDaysMs));

  const typeWeight = TYPE_WEIGHTS[moment.kind] ?? 0.4;

  let tagBoost = 0;
  for (const tag of moment.tags) {
    tagBoost = Math.max(tagBoost, TAG_BOOSTS[tag] ?? 0);
  }

  return 0.5 * recency + 0.3 * typeWeight + 0.2 * tagBoost;
}

// ─── Classification ──────────────────────────────────────────

const STATE_PATTERN = /state|status|live|deploy|current|progress/i;
const SOLVED_PATTERN = /fixed|solved|resolved|success|completed|done/i;
const NEXT_PATTERN = /next|todo|plan|should|need|must|will/i;

function classify(moments: Moment[]) {
  const currentState: string[] = [];
  const decisions: string[] = [];
  const solved: string[] = [];
  const nextSteps: string[] = [];
  const stack = new Set<string>();

  for (const m of moments) {
    // Collect stack tags
    for (const tag of m.tags) stack.add(tag);

    if (m.kind === "decision") {
      decisions.push(m.title);
    } else if (m.kind === "win" || SOLVED_PATTERN.test(m.text)) {
      solved.push(m.title);
    } else if (m.kind === "note" && NEXT_PATTERN.test(m.text)) {
      nextSteps.push(m.title);
    } else if (STATE_PATTERN.test(m.text)) {
      currentState.push(m.title);
    }
  }

  return {
    currentState: currentState.slice(0, 5),
    decisions: decisions.slice(0, 8),
    solved: solved.slice(0, 6),
    nextSteps: nextSteps.slice(0, 5),
    stack: [...stack].slice(0, 10),
  };
}

// ─── Token Budget ────────────────────────────────────────────

/** Rough token estimation (4 chars ≈ 1 token) */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function fitLines(lines: string[], maxTokens: number): string[] {
  const result: string[] = [];
  let tokens = 0;
  for (const line of lines) {
    const lineTokens = estimateTokens(line);
    if (tokens + lineTokens > maxTokens) break;
    result.push(line);
    tokens += lineTokens;
  }
  return result;
}

// ─── Generator ───────────────────────────────────────────────

export interface HandoffOptions {
  budgetTokens?: number;
  includeCurrentState?: boolean;
  includeKeyDecisions?: boolean;
  includeNextSteps?: boolean;
  includeSolved?: boolean;
  sessionId?: string;
  fromActor?: string;
  toActor?: string;
  taskId?: string;
}

export interface HandoffResult {
  id: string;
  text: string;
  refs: string[];
  record: HandoffRecord;
}

export function generateHandoff(
  moments: Moment[],
  options: HandoffOptions = {}
): HandoffResult {
  const budget = options.budgetTokens ?? 350;

  // Filter out noise and merged moments, rank them
  const valid = moments
    .filter((m) => !m.is_noise && !m.merged_into)
    .sort((a, b) => rankMoment(b) - rankMoment(a))
    .slice(0, 200);

  const classified = classify(valid);

  // Budget allocation (percentages)
  const stateTokens = Math.floor(budget * 0.17);
  const stackTokens = Math.floor(budget * 0.23);
  const decisionsTokens = Math.floor(budget * 0.29);
  const solvedTokens = Math.floor(budget * 0.20);
  const nextTokens = Math.floor(budget * 0.11);

  // Build sections
  const sections: string[] = [];
  const refs: string[] = [];

  if (options.includeCurrentState !== false && classified.currentState.length > 0) {
    const lines = fitLines(classified.currentState, stateTokens);
    sections.push(`## Current State\n${lines.map((l) => `- ${l}`).join("\n")}`);
  }

  if (classified.stack.length > 0) {
    const stackLines = fitLines(classified.stack, stackTokens);
    sections.push(`## Stack\n${stackLines.join(", ")}`);
  }

  if (options.includeKeyDecisions !== false && classified.decisions.length > 0) {
    const lines = fitLines(classified.decisions, decisionsTokens);
    sections.push(`## Key Decisions\n${lines.map((l) => `- ${l}`).join("\n")}`);
  }

  if (options.includeSolved !== false && classified.solved.length > 0) {
    const lines = fitLines(classified.solved, solvedTokens);
    sections.push(`## Problems Solved\n${lines.map((l) => `- ${l}`).join("\n")}`);
  }

  if (options.includeNextSteps !== false && classified.nextSteps.length > 0) {
    const lines = fitLines(classified.nextSteps, nextTokens);
    sections.push(`## Next Steps\n${lines.map((l) => `- ${l}`).join("\n")}`);
  }

  const text = sections.join("\n\n");

  // Collect referenced moment IDs
  for (const m of valid.slice(0, 20)) refs.push(m.id);

  const record: HandoffRecord = {
    id: ulid(),
    ts: new Date().toISOString(),
    session_id: options.sessionId,
    budget_tokens: budget,
    current_state: classified.currentState.join("; "),
    stack: classified.stack,
    decisions: classified.decisions,
    solved: classified.solved,
    next_steps: classified.nextSteps,
    refs,
    from_actor: options.fromActor,
    to_actor: options.toActor,
    task_id: options.taskId,
  };

  return { id: record.id, text, refs, record };
}

/** Find RETEX cards relevant to a task based on tag overlap */
export function findRelevantRetex(
  retexCards: Array<{ id: string; tags: string[] }>,
  taskTags: string[],
  limit = 5
): Array<{ id: string; score: number }> {
  if (taskTags.length === 0) return [];

  const taskTagSet = new Set(taskTags);
  const scored = retexCards.map((r) => {
    const overlap = r.tags.filter((t) => taskTagSet.has(t)).length;
    const score = taskTags.length > 0 ? overlap / taskTags.length : 0;
    return { id: r.id, score };
  });

  return scored
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
