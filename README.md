# Forge

**Contract-driven agent orchestration.**

Define what to build, who builds it, how to verify it — then `forge run`.

Forge is a CLI-first, YAML-driven framework for orchestrating AI coding agents. It provides structured contracts, validation gates, execution pipelines, traceability, and parallel multi-agent dispatch with git worktree isolation.

## Why Forge?

Most agent frameworks require Python code to define workflows. Forge takes a different approach:

- **YAML-driven** — define contracts, agents, and pipelines in config files, not code
- **Agent-agnostic** — any CLI tool that accepts a prompt is an agent (Claude, Gemini, Codex, custom scripts)
- **Contract-first** — entity models, state machines, and validation gates catch errors before agents run
- **Git-native** — parallel agents work in isolated worktrees with automatic branch merging
- **Progressive adoption** — start with zero config, add capabilities as you need them

## Quick Start

```bash
npm install -g @forge/cli
forge init my-project
cd my-project
```

Edit `work.yaml` with your stories, configure an agent in `.forge/agents.yaml`, then:

```bash
forge run
```

## How It Works

### 1. Define Contracts

```yaml
# contracts/model.yaml
version: "1.0"
entities:
  User:
    attributes:
      - { name: email, type: string, unique: true }
      - { name: role, type: string, default: "member" }
```

```yaml
# contracts/states.yaml
version: "1.0"
machines:
  UserLifecycle:
    entity: User
    initial: pending
    states: [pending, active, suspended]
    transitions:
      - { from: pending, event: activate, to: active }
      - { from: active, event: suspend, to: suspended }
```

### 2. Write Stories

```yaml
# work.yaml
feature: User Management
description: Basic user CRUD with lifecycle
branch: feat/user-management
stories:
  - id: US-001
    title: User registration endpoint
    priority: high
    status: pending
    touches: [User]
    transition: activate
    acceptance:
      - POST /api/users creates a new user
      - Returns 400 if email already exists
```

### 3. Configure an Agent

```yaml
# .forge/agents.yaml
agents:
  claude:
    bin: claude
    args: ["--dangerously-skip-permissions", "-p"]
    mode: arg
    capabilities: [implement, review]
```

### 4. Run

```bash
# Sequential — one story at a time
forge run

# Parallel — multiple agents in isolated worktrees
forge run --parallel

# Single story
forge run --story US-001

# Dry run
forge run --dry-run
```

## Commands

| Command | Description |
|---------|-------------|
| `forge init [name]` | Initialize a new project |
| `forge validate` | Validate all contracts |
| `forge run` | Execute the implementation pipeline |
| `forge run --parallel` | Run with parallel agents (worktrees) |
| `forge merge` | Merge worktree branches into base |
| `forge status` | Show project progress |
| `forge generate [sql\|types\|tests]` | Generate artifacts from contracts |
| `forge log` | Show moment history |
| `forge handoff` | Generate context transition card |
| `forge migrate <source>` | Import from modragor\|vibetape |

## Architecture

Forge is built as a monorepo with 7 packages:

```
packages/
  core/         @forge/core        Types, plugin loader, pipeline executor, config
  contracts/    @forge/contracts   Model parser, state machine, drift detection
  loop/         @forge/loop        Iteration engine, agent runner, prompt builder
  trace/        @forge/trace       Moments, actors, RETEX, handoffs
  parallel/     @forge/parallel    Worktree dispatcher, merge coordinator
  cli/          @forge/cli         The `forge` binary
  mcp-server/   @forge/mcp-server  MCP protocol server for IDE integration
```

### 7 Core Abstractions

| Abstraction | Purpose |
|-------------|---------|
| **Contract** | YAML declarations of entities, states, and work |
| **Agent** | Any CLI that accepts a prompt and produces code |
| **Gate** | Validation checkpoint (schema, drift, cross-validate, custom) |
| **Pipeline** | Configurable sequence of stages |
| **Moment** | Immutable event captured during execution |
| **Skill** | Markdown context document injected into agent prompts |
| **Workspace** | Git-aware execution context (solo or parallel worktrees) |

### Plugin System

Each package is a plugin with optional gates, actions, and lifecycle hooks:

```typescript
interface ForgePlugin {
  name: string;
  version: string;
  onInit?(ctx: ForgeContext): Promise<void>;
  onBeforeStage?(stage: string, ctx: ForgeContext): Promise<void>;
  onAfterStage?(stage: string, ctx: ForgeContext): Promise<void>;
  gates?: Record<string, GateHandler>;
  actions?: Record<string, ActionHandler>;
}
```

## Progressive Adoption

### Level 0 — Zero Config (5 min)
Just `forge init` + edit `work.yaml` + `forge run`. A structured loop with basic validation.

### Level 1 — Contracts (+30 min)
Add `contracts/model.yaml` + `contracts/states.yaml` for drift detection, cross-validation, and code generation.

### Level 2 — Traceability (+5 min)
Moments are captured automatically. Use `forge log` and `forge handoff` for build history and context transfer.

### Level 3 — Parallel (+15 min)
Configure `parallel.max_slots` and run `forge run --parallel`. Stories are dispatched to isolated worktrees with automatic merge.

## MCP Server

Forge exposes an MCP server for IDE integration (Claude Code, Cursor, etc.):

```json
{
  "mcpServers": {
    "forge": {
      "command": "forge-mcp",
      "env": {
        "FORGE_PROJECT_DIR": "/path/to/project"
      }
    }
  }
}
```

Tools: `forge_validate`, `forge_status`, `forge_mark_moment`, `forge_list_moments`, `forge_search_moments`, `forge_create_task`, `forge_update_task`, `forge_list_tasks`, `forge_handoff`, `forge_overview`, `forge_run_gate`.

## Development

```bash
git clone https://github.com/birahimmbow/forge.git
cd forge
npm install
npm run build     # or: npx tsc -b
npm test          # vitest
```

## License

MIT
