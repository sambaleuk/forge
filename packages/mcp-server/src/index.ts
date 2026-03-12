// @forge/mcp-server — expose Forge capabilities via MCP protocol

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { loadConfig, createContext } from "@forge/core";
import type { ForgeContext, WorkDocument } from "@forge/core";
import { contractsPlugin } from "@forge/contracts";
import { loopPlugin, countRemaining } from "@forge/loop";
import { TraceStore } from "@forge/trace";
import type { MomentKind } from "@forge/trace";
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import YAML from "yaml";

// ─── Server Setup ───────────────────────────────────────────

let projectDir = process.env.FORGE_PROJECT_DIR ?? process.cwd();

async function getContext(): Promise<ForgeContext> {
  const config = await loadConfig(projectDir);
  const ctx = createContext({
    config,
    projectDir,
    plugins: [contractsPlugin, loopPlugin],
  });

  // Load work if available
  const workPath = join(projectDir, "work.yaml");
  if (existsSync(workPath)) {
    const raw = await readFile(workPath, "utf8");
    ctx.work = YAML.parse(raw) as WorkDocument;
  }

  return ctx;
}

async function getTraceStore(): Promise<TraceStore> {
  return TraceStore.openProject(projectDir);
}

export async function startServer(): Promise<void> {
  const server = new McpServer({
    name: "forge",
    version: "0.1.0",
  });

  // ─── Tool: validate ───────────────────────────────────────

  server.tool(
    "forge_validate",
    "Validate all contracts (model, states, work stories)",
    {},
    async () => {
      const ctx = await getContext();
      const results: Array<{ gate: string; passed: boolean; issues: string[] }> = [];

      for (const [name, handler] of Object.entries(ctx.gates)) {
        const result = await handler(ctx);
        results.push({
          gate: name,
          passed: result.passed,
          issues: result.issues.map((i) => `[${i.severity}] ${i.code}: ${i.message}`),
        });
      }

      const allPassed = results.every((r) => r.passed);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ passed: allPassed, gates: results }, null, 2),
          },
        ],
      };
    }
  );

  // ─── Tool: status ─────────────────────────────────────────

  server.tool(
    "forge_status",
    "Show project progress — stories, completion, blockers",
    {},
    async () => {
      const ctx = await getContext();
      if (!ctx.work) {
        return { content: [{ type: "text" as const, text: "No work.yaml found" }] };
      }

      const remaining = countRemaining(ctx.work);
      const stories = ctx.work.stories.map((s) => ({
        id: s.id,
        title: s.title,
        status: s.status,
        priority: s.priority,
        depends_on: s.depends_on,
      }));

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                feature: ctx.work.feature,
                ...remaining,
                stories,
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  // ─── Tool: mark_moment ────────────────────────────────────

  server.tool(
    "forge_mark_moment",
    "Capture a build moment (win, fail, decision, note)",
    {
      title: z.string().describe("Title of the moment"),
      kind: z.enum(["win", "fail", "decision", "note"]).describe("Type of moment"),
      details: z.string().optional().describe("Additional details"),
      tags: z.array(z.string()).optional().describe("Tags for categorization"),
      storyId: z.string().optional().describe("Associated story ID"),
    },
    async ({ title, kind, details, tags, storyId }) => {
      const store = await getTraceStore();
      const moment = store.addMoment({
        title,
        kind: kind as MomentKind,
        details,
        tags: tags ?? [],
        task_id: storyId,
      });
      await store.save();

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ id: moment.id, title: moment.title, kind: moment.kind }, null, 2),
          },
        ],
      };
    }
  );

  // ─── Tool: list_moments ───────────────────────────────────

  server.tool(
    "forge_list_moments",
    "Return recent captured moments",
    {
      limit: z.number().optional().describe("Max moments to return (default 20)"),
      kind: z.enum(["win", "fail", "decision", "note"]).optional().describe("Filter by kind"),
    },
    async ({ limit, kind }) => {
      const store = await getTraceStore();
      let moments = store.listMoments(limit ?? 20);
      if (kind) {
        moments = moments.filter((m) => m.kind === kind);
      }

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              moments.map((m) => ({
                id: m.id,
                title: m.title,
                kind: m.kind,
                ts: m.ts,
                tags: m.tags,
                signal_score: m.signal_score,
              })),
              null,
              2
            ),
          },
        ],
      };
    }
  );

  // ─── Tool: search_moments ─────────────────────────────────

  server.tool(
    "forge_search_moments",
    "Search moments by text query",
    {
      query: z.string().describe("Search query"),
      limit: z.number().optional().describe("Max results (default 10)"),
    },
    async ({ query, limit }) => {
      const store = await getTraceStore();
      const moments = store.searchMoments(query, limit ?? 10);

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              moments.map((m) => ({
                id: m.id,
                title: m.title,
                kind: m.kind,
                ts: m.ts,
                details: m.details,
                tags: m.tags,
              })),
              null,
              2
            ),
          },
        ],
      };
    }
  );

  // ─── Tool: create_task ────────────────────────────────────

  server.tool(
    "forge_create_task",
    "Create a tracked task",
    {
      title: z.string().describe("Task title"),
      description: z.string().optional().describe("Detailed description"),
      priority: z.enum(["low", "medium", "high", "critical"]).optional(),
      tags: z.array(z.string()).optional(),
      assignedTo: z.string().optional().describe("Actor ID to assign"),
    },
    async ({ title, description, priority, tags, assignedTo }) => {
      const store = await getTraceStore();
      const task = store.addTask({
        title,
        description,
        priority: priority ?? "medium",
        tags: tags ?? [],
        assigned_to: assignedTo,
        created_by: "forge-mcp",
      });
      await store.save();

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ id: task.id, title: task.title, status: task.status }, null, 2),
          },
        ],
      };
    }
  );

  // ─── Tool: update_task ────────────────────────────────────

  server.tool(
    "forge_update_task",
    "Update task status or assignment",
    {
      taskId: z.string().describe("Task ID"),
      status: z
        .enum(["pending", "in_progress", "completed", "failed", "blocked"])
        .optional(),
      outcome: z.enum(["success", "partial", "failure"]).optional(),
      outcomeSummary: z.string().optional(),
      assignedTo: z.string().optional(),
    },
    async ({ taskId, status, outcome, outcomeSummary, assignedTo }) => {
      const store = await getTraceStore();
      const updated = store.updateTask(taskId, {
        status,
        outcome,
        outcome_summary: outcomeSummary,
        assigned_to: assignedTo,
      });
      await store.save();

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ updated, taskId }, null, 2),
          },
        ],
      };
    }
  );

  // ─── Tool: list_tasks ─────────────────────────────────────

  server.tool(
    "forge_list_tasks",
    "List tracked tasks with optional filters",
    {
      status: z
        .enum(["pending", "in_progress", "completed", "failed", "blocked"])
        .optional(),
      limit: z.number().optional(),
    },
    async ({ status, limit }) => {
      const store = await getTraceStore();
      const tasks = store.listTasks({ status, limit: limit ?? 20 });

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              tasks.map((t) => ({
                id: t.id,
                title: t.title,
                status: t.status,
                priority: t.priority,
                assigned_to: t.assigned_to,
              })),
              null,
              2
            ),
          },
        ],
      };
    }
  );

  // ─── Tool: handoff ────────────────────────────────────────

  server.tool(
    "forge_handoff",
    "Generate a context transition card from recent moments",
    {
      budgetTokens: z.number().optional().describe("Token budget (default 350)"),
    },
    async ({ budgetTokens }) => {
      const { generateHandoff } = await import("@forge/trace");
      const store = await getTraceStore();
      const moments = store.listMoments(200);

      if (moments.length === 0) {
        return { content: [{ type: "text" as const, text: "No moments to generate handoff from." }] };
      }

      const result = generateHandoff(moments, {
        budgetTokens: budgetTokens ?? 350,
      });

      store.addHandoff(result.record);
      await store.save();

      return {
        content: [
          {
            type: "text" as const,
            text: result.text,
          },
        ],
      };
    }
  );

  // ─── Tool: overview ───────────────────────────────────────

  server.tool(
    "forge_overview",
    "Get project overview — moments count, wins/fails, stories progress",
    {},
    async () => {
      const store = await getTraceStore();
      const overview = store.getOverview();

      let storyInfo = null;
      const ctx = await getContext();
      if (ctx.work) {
        storyInfo = countRemaining(ctx.work);
      }

      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ trace: overview, stories: storyInfo }, null, 2),
          },
        ],
      };
    }
  );

  // ─── Tool: run_gate ───────────────────────────────────────

  server.tool(
    "forge_run_gate",
    "Run a specific validation gate by name",
    {
      gate: z.string().describe("Gate name (e.g. 'schema', 'cross-validate', 'drift')"),
    },
    async ({ gate }) => {
      const ctx = await getContext();
      const handler = ctx.gates[gate];
      if (!handler) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Gate '${gate}' not found. Available: ${Object.keys(ctx.gates).join(", ")}`,
            },
          ],
        };
      }

      const result = await handler(ctx);
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                gate,
                passed: result.passed,
                issues: result.issues.map((i) => ({
                  severity: i.severity,
                  code: i.code,
                  message: i.message,
                })),
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  // ─── Start ────────────────────────────────────────────────

  const transport = new StdioServerTransport();
  await server.connect(transport);
}
