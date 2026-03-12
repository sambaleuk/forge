// @forge/trace — Core traceability types (ported from VibeTape v0.4)

export type MomentKind = "win" | "fail" | "decision" | "note";
export type RelationKind = "causes" | "solves" | "relates" | "supersedes" | "depends_on";
export type ActorType = "human" | "agent";
export type TaskStatus = "pending" | "in_progress" | "completed" | "failed" | "handed_off" | "blocked";
export type TaskOutcome = "success" | "partial" | "failure";
export type TaskPriority = "low" | "medium" | "high" | "critical";
export type RetexType = "pitfall" | "pattern" | "decision";

// ─── Moment ────────────────────────────────────────────────────

export interface MomentRelation {
  to: string;
  kind: RelationKind;
  note?: string;
}

export interface MomentComment {
  ts: string;
  author?: string;
  text: string;
}

export interface GitContext {
  branch?: string;
  sha?: string;
}

export interface Moment {
  id: string;
  ts: string;
  title: string;
  kind: MomentKind;
  tags: string[];
  details?: string;
  cwd?: string;
  git?: GitContext;
  text: string; // searchable concatenation of title + details + tags
  relations: MomentRelation[];
  comments: MomentComment[];
  origin: "local" | "team";
  modified_ts: string;
  // Agentic fields (v0.4)
  actor_id?: string;
  task_id?: string;
  signal_score: number; // 0-1
  is_noise: boolean;
  merged_into?: string;
  // Temporal
  valid_from?: string;
  valid_until?: string;
  superseded_by?: string;
}

// ─── RETEX ─────────────────────────────────────────────────────

export interface RetexCard {
  id: string;
  momentId: string;
  title: string;
  type: RetexType;
  rule_short: string;
  bullets: [string, string, string]; // Situation, Action, Result
  dont: string;
  tags: string[];
}

// ─── Actor ─────────────────────────────────────────────────────

export interface Actor {
  id: string;
  type: ActorType;
  name: string;
  description?: string;
  capabilities?: string[];
  created_at: string;
}

export interface ActorStats {
  total_moments: number;
  wins: number;
  fails: number;
  decisions: number;
  notes: number;
  success_rate: number; // wins / (wins + fails)
  avg_signal_score: number;
  top_tags: string[];
  last_active?: string;
}

// ─── Task ──────────────────────────────────────────────────────

export interface Task {
  id: string;
  title: string;
  description?: string;
  status: TaskStatus;
  created_at: string;
  updated_at: string;
  created_by: string;
  assigned_to?: string;
  handed_off_from?: string;
  handed_off_to?: string;
  tags: string[];
  related_moments: string[];
  parent_task?: string;
  subtasks?: string[];
  outcome?: TaskOutcome;
  outcome_summary?: string;
  completed_at?: string;
  priority?: TaskPriority;
}

// ─── Handoff ───────────────────────────────────────────────────

export interface HandoffRecord {
  id: string;
  ts: string;
  session_id?: string;
  budget_tokens: number;
  current_state: string;
  stack: string[];
  decisions: string[];
  solved: string[];
  next_steps: string[];
  refs: string[];
  // Agentic fields
  from_actor?: string;
  to_actor?: string;
  task_id?: string;
}

// ─── State ─────────────────────────────────────────────────────

export interface TraceState {
  version: number;
  moments: Moment[];
  retex: RetexCard[];
  handoffs: HandoffRecord[];
  actors: Actor[];
  tasks: Task[];
}

export function createEmptyState(): TraceState {
  return {
    version: 3,
    moments: [],
    retex: [],
    handoffs: [],
    actors: [],
    tasks: [],
  };
}
