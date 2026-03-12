// ─── Story & Work ───────────────────────────────────────────────

export type StoryStatus = "pending" | "in_progress" | "done" | "complete" | "blocked";
export type StoryPriority = "critical" | "high" | "medium" | "low";

export interface UserStory {
  id: string;
  title: string;
  description?: string;
  priority: StoryPriority;
  status: StoryStatus;
  depends_on?: string[];
  touches?: string[];
  transition?: string;
  acceptance: string[];
  tests?: StoryTest[];
  unit_test?: {
    file: string;
    name: string;
    description: string;
    assertions: string[];
    status: "pending" | "passing" | "failing";
  };
  technical_notes?: string | null;
  completed_at?: string | null;
  blocked_reason?: string | null;
}

export interface StoryTest {
  desc: string;
  type: string;
  machine?: string;
  from?: string;
  event?: string;
  expected?: string;
  guard?: string;
  entity?: string;
  relation?: string;
  target?: string;
}

export interface WorkDocument {
  feature: string;
  description: string;
  branch: string;
  status?: "pending" | "in_progress" | "complete" | "blocked";
  created_at?: string;
  goals?: string[];
  non_goals?: string[];
  stories: UserStory[];
  technical_considerations?: string[];
  success_metrics?: string[];
}

// ─── Agent ──────────────────────────────────────────────────────

export type AgentMode = "arg" | "stdin";

export interface AgentConfig {
  bin: string;
  args?: string[];
  mode: AgentMode;
  timeout?: number;
  capabilities?: string[];
}

// ─── Gate ───────────────────────────────────────────────────────

export type GateSeverity = "error" | "warn";

export interface GateResult {
  passed: boolean;
  issues: GateIssue[];
}

export interface GateIssue {
  severity: GateSeverity;
  code: string;
  message: string;
}

export type GateHandler = (ctx: ForgeContext) => Promise<GateResult>;

// ─── Pipeline ───────────────────────────────────────────────────

export interface PipelineStage {
  stage: string;
  gates?: string[];
  action?: string;
  per?: "story" | "all";
  agent?: string;
  max_iterations?: number;
  sleep?: number;
  when?: string;
}

// ─── Plugin ─────────────────────────────────────────────────────

export interface ForgePlugin {
  name: string;
  version: string;
  onInit?(ctx: ForgeContext): Promise<void>;
  onBeforeStage?(stage: string, ctx: ForgeContext): Promise<void>;
  onAfterStage?(stage: string, ctx: ForgeContext): Promise<void>;
  gates?: Record<string, GateHandler>;
  actions?: Record<string, ActionHandler>;
}

export type ActionHandler = (ctx: ForgeContext, story?: UserStory) => Promise<ActionResult>;

export interface ActionResult {
  success: boolean;
  message?: string;
}

// ─── Config ─────────────────────────────────────────────────────

export interface ForgeConfig {
  project: string;
  version?: string;
  default_agent?: string;
  plugins?: string[];
  agents?: Record<string, AgentConfig>;
  gates?: Record<string, { command: string; severity?: GateSeverity }>;
  parallel?: {
    max_slots?: number;
    merge_strategy?: "auto" | "manual" | "gitmaster";
  };
  loop?: {
    maxIterations?: number;
    sleepBetweenMs?: number;
    timeoutPerStoryMs?: number;
  };
  trace?: {
    auto_capture?: boolean;
    team_dir?: string | null;
  };
  pipeline?: PipelineStage[];
}

// ─── Context ────────────────────────────────────────────────────

export interface ForgeContext {
  config: ForgeConfig;
  projectDir: string;
  work?: WorkDocument;
  plugins: ForgePlugin[];
  gates: Record<string, GateHandler>;
  actions: Record<string, ActionHandler>;
  log: (level: "info" | "warn" | "error" | "success", message: string) => void;
}
