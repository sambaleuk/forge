// @forge/trace — Storage engine (ported from VibeTape store.ts)
// JSON file-based persistence with atomic writes

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { ulid } from "ulid";
import type {
  TraceState, Moment, MomentKind, MomentRelation, MomentComment,
  RetexCard, Actor, ActorStats, Task, TaskStatus, HandoffRecord,
} from "./types.js";
import { createEmptyState } from "./types.js";

export class TraceStore {
  private state: TraceState;
  private filePath: string;
  private dirty = false;

  private constructor(state: TraceState, filePath: string) {
    this.state = state;
    this.filePath = filePath;
  }

  /** Load or create a trace store from a file path */
  static async open(filePath: string): Promise<TraceStore> {
    let state: TraceState;

    if (existsSync(filePath)) {
      const raw = await readFile(filePath, "utf8");
      state = JSON.parse(raw) as TraceState;
      state = migrateState(state);
    } else {
      state = createEmptyState();
    }

    return new TraceStore(state, filePath);
  }

  /** Open from a project directory (uses .forge/trace.json) */
  static async openProject(projectDir: string): Promise<TraceStore> {
    const dir = join(projectDir, ".forge");
    if (!existsSync(dir)) await mkdir(dir, { recursive: true });
    return TraceStore.open(join(dir, "trace.json"));
  }

  /** Persist to disk */
  async save(): Promise<void> {
    if (!this.dirty) return;
    const dir = dirname(this.filePath);
    if (!existsSync(dir)) await mkdir(dir, { recursive: true });
    await writeFile(this.filePath, JSON.stringify(this.state, null, 2), "utf8");
    this.dirty = false;
  }

  // ─── Moments ───────────────────────────────────────────────

  addMoment(input: {
    title: string;
    kind: MomentKind;
    tags?: string[];
    details?: string;
    cwd?: string;
    actor_id?: string;
    task_id?: string;
  }): Moment {
    const now = new Date().toISOString();
    const moment: Moment = {
      id: ulid(),
      ts: now,
      title: input.title,
      kind: input.kind,
      tags: input.tags ?? [],
      details: input.details,
      cwd: input.cwd,
      text: buildSearchText(input.title, input.details, input.tags),
      relations: [],
      comments: [],
      origin: "local",
      modified_ts: now,
      actor_id: input.actor_id,
      task_id: input.task_id,
      signal_score: 0.5,
      is_noise: false,
    };

    this.state.moments.unshift(moment);
    this.dirty = true;
    return moment;
  }

  getMoment(id: string): Moment | undefined {
    return this.state.moments.find((m) => m.id === id);
  }

  listMoments(limit = 50): Moment[] {
    return this.state.moments.slice(0, limit);
  }

  addRelation(fromId: string, relation: MomentRelation): boolean {
    const moment = this.getMoment(fromId);
    if (!moment) return false;
    moment.relations.push(relation);
    moment.modified_ts = new Date().toISOString();
    this.dirty = true;
    return true;
  }

  addComment(momentId: string, text: string, author?: string): boolean {
    const moment = this.getMoment(momentId);
    if (!moment) return false;
    moment.comments.push({ ts: new Date().toISOString(), author, text });
    moment.modified_ts = new Date().toISOString();
    this.dirty = true;
    return true;
  }

  /** Search moments by text match */
  searchMoments(query: string, limit = 10): Moment[] {
    const q = query.toLowerCase();
    return this.state.moments
      .filter((m) => !m.is_noise && m.text.toLowerCase().includes(q))
      .slice(0, limit);
  }

  /** Advanced search with filters */
  searchAdvanced(options: {
    query?: string;
    tags?: string[];
    kinds?: MomentKind[];
    from?: string;
    to?: string;
    limit?: number;
  }): Moment[] {
    let results = this.state.moments.filter((m) => !m.is_noise);

    if (options.query) {
      const q = options.query.toLowerCase();
      results = results.filter((m) => m.text.toLowerCase().includes(q));
    }
    if (options.tags && options.tags.length > 0) {
      results = results.filter((m) => options.tags!.some((t) => m.tags.includes(t)));
    }
    if (options.kinds && options.kinds.length > 0) {
      results = results.filter((m) => options.kinds!.includes(m.kind));
    }
    if (options.from) {
      const fromTs = new Date(options.from).getTime();
      results = results.filter((m) => new Date(m.ts).getTime() >= fromTs);
    }
    if (options.to) {
      const toTs = new Date(options.to).getTime();
      results = results.filter((m) => new Date(m.ts).getTime() <= toTs);
    }

    return results.slice(0, options.limit ?? 20);
  }

  supersedeMoment(oldId: string, newId: string, reason?: string): boolean {
    const old = this.getMoment(oldId);
    const newM = this.getMoment(newId);
    if (!old || !newM) return false;
    old.superseded_by = newId;
    old.valid_until = new Date().toISOString();
    newM.relations.push({ to: oldId, kind: "supersedes", note: reason });
    this.dirty = true;
    return true;
  }

  // ─── RETEX ─────────────────────────────────────────────────

  addRetex(retex: RetexCard): void {
    this.state.retex.unshift(retex);
    this.dirty = true;
  }

  listRetex(limit = 20): RetexCard[] {
    return this.state.retex.slice(0, limit);
  }

  getRetex(id: string): RetexCard | undefined {
    return this.state.retex.find((r) => r.id === id);
  }

  // ─── Actors ────────────────────────────────────────────────

  addActor(actor: Omit<Actor, "created_at">): Actor {
    if (this.state.actors.some((a) => a.id === actor.id)) {
      throw new Error(`Actor '${actor.id}' already exists`);
    }
    const full: Actor = { ...actor, created_at: new Date().toISOString() };
    this.state.actors.push(full);
    this.dirty = true;
    return full;
  }

  getActor(id: string): Actor | undefined {
    return this.state.actors.find((a) => a.id === id);
  }

  listActors(): Actor[] {
    return this.state.actors;
  }

  getActorStats(actorId: string, windowDays?: number): ActorStats {
    let moments = this.state.moments.filter((m) => m.actor_id === actorId);

    if (windowDays) {
      const cutoff = Date.now() - windowDays * 86400000;
      moments = moments.filter((m) => new Date(m.ts).getTime() >= cutoff);
    }

    const wins = moments.filter((m) => m.kind === "win").length;
    const fails = moments.filter((m) => m.kind === "fail").length;
    const decisions = moments.filter((m) => m.kind === "decision").length;
    const notes = moments.filter((m) => m.kind === "note").length;

    const tagCounts = new Map<string, number>();
    for (const m of moments) {
      for (const t of m.tags) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    }
    const topTags = [...tagCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([t]) => t);

    const scores = moments.filter((m) => m.signal_score > 0);
    const avgScore = scores.length > 0
      ? scores.reduce((sum, m) => sum + m.signal_score, 0) / scores.length
      : 0;

    return {
      total_moments: moments.length,
      wins, fails, decisions, notes,
      success_rate: wins + fails > 0 ? wins / (wins + fails) : 0,
      avg_signal_score: Math.round(avgScore * 100) / 100,
      top_tags: topTags,
      last_active: moments[0]?.ts,
    };
  }

  // ─── Tasks ─────────────────────────────────────────────────

  addTask(input: {
    title: string;
    created_by: string;
    description?: string;
    tags?: string[];
    assigned_to?: string;
    priority?: Task["priority"];
    parent_task?: string;
  }): Task {
    const now = new Date().toISOString();
    const task: Task = {
      id: ulid(),
      title: input.title,
      description: input.description,
      status: "pending",
      created_at: now,
      updated_at: now,
      created_by: input.created_by,
      assigned_to: input.assigned_to,
      tags: input.tags ?? [],
      related_moments: [],
      parent_task: input.parent_task,
      priority: input.priority,
    };
    this.state.tasks.push(task);
    this.dirty = true;
    return task;
  }

  getTask(id: string): Task | undefined {
    return this.state.tasks.find((t) => t.id === id);
  }

  updateTask(id: string, patch: Partial<Pick<Task,
    "status" | "assigned_to" | "outcome" | "outcome_summary" | "handed_off_from" | "handed_off_to"
  >>): boolean {
    const task = this.getTask(id);
    if (!task) return false;
    Object.assign(task, patch);
    task.updated_at = new Date().toISOString();
    if (patch.status === "completed" || patch.status === "failed") {
      task.completed_at = task.updated_at;
    }
    this.dirty = true;
    return true;
  }

  listTasks(options?: {
    status?: TaskStatus;
    assigned_to?: string;
    created_by?: string;
    limit?: number;
  }): Task[] {
    let tasks = [...this.state.tasks];
    if (options?.status) tasks = tasks.filter((t) => t.status === options.status);
    if (options?.assigned_to) tasks = tasks.filter((t) => t.assigned_to === options.assigned_to);
    if (options?.created_by) tasks = tasks.filter((t) => t.created_by === options.created_by);
    tasks.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return tasks.slice(0, options?.limit ?? 20);
  }

  linkMomentToTask(momentId: string, taskId: string): boolean {
    const moment = this.getMoment(momentId);
    const task = this.getTask(taskId);
    if (!moment || !task) return false;
    moment.task_id = taskId;
    if (!task.related_moments.includes(momentId)) {
      task.related_moments.push(momentId);
    }
    this.dirty = true;
    return true;
  }

  getTaskMoments(taskId: string): Moment[] {
    return this.state.moments.filter((m) => m.task_id === taskId);
  }

  // ─── Handoffs ──────────────────────────────────────────────

  addHandoff(record: HandoffRecord): void {
    this.state.handoffs.unshift(record);
    this.dirty = true;
  }

  listHandoffs(limit = 10): HandoffRecord[] {
    return this.state.handoffs.slice(0, limit);
  }

  getHandoff(id: string): HandoffRecord | undefined {
    return this.state.handoffs.find((h) => h.id === id);
  }

  // ─── Stats ─────────────────────────────────────────────────

  getOverview(windowDays?: number): {
    total_moments: number;
    wins: number;
    fails: number;
    decisions: number;
    notes: number;
    total_retex: number;
    total_tasks: number;
    active_tasks: number;
  } {
    let moments = this.state.moments;
    if (windowDays) {
      const cutoff = Date.now() - windowDays * 86400000;
      moments = moments.filter((m) => new Date(m.ts).getTime() >= cutoff);
    }

    return {
      total_moments: moments.length,
      wins: moments.filter((m) => m.kind === "win").length,
      fails: moments.filter((m) => m.kind === "fail").length,
      decisions: moments.filter((m) => m.kind === "decision").length,
      notes: moments.filter((m) => m.kind === "note").length,
      total_retex: this.state.retex.length,
      total_tasks: this.state.tasks.length,
      active_tasks: this.state.tasks.filter((t) => t.status === "in_progress").length,
    };
  }

  /** Get raw state for serialization */
  getState(): TraceState {
    return this.state;
  }
}

// ─── Helpers ─────────────────────────────────────────────────

function buildSearchText(title: string, details?: string, tags?: string[]): string {
  const parts = [title];
  if (details) parts.push(details);
  if (tags && tags.length > 0) parts.push(tags.join(" "));
  return parts.join(" ");
}

function migrateState(state: TraceState): TraceState {
  // v1 → v2: add origin/modified_ts
  if (!state.version || state.version < 2) {
    for (const m of state.moments) {
      if (!m.origin) m.origin = "local";
      if (!m.modified_ts) m.modified_ts = m.ts;
    }
    state.version = 2;
  }
  // v2 → v3: add actors/tasks
  if (state.version < 3) {
    if (!state.actors) state.actors = [];
    if (!state.tasks) state.tasks = [];
    state.version = 3;
  }
  // Ensure all moments have v0.4 fields
  for (const m of state.moments) {
    if (m.signal_score === undefined) m.signal_score = 0.5;
    if (m.is_noise === undefined) m.is_noise = false;
    if (!m.relations) m.relations = [];
    if (!m.comments) m.comments = [];
  }
  return state;
}
