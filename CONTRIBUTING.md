# Contributing to Forge

Thanks for your interest in contributing to Forge.

## Development Setup

```bash
git clone https://github.com/birahimmbow/forge.git
cd forge
npm install
npm run build
```

The project uses npm workspaces with TypeScript project references. Build all packages with `npx tsc -b` from the root.

## Project Structure

```
packages/
  core/         Shared types, config loader, pipeline executor
  contracts/    Model parser, state machine, drift detection
  loop/         Iteration engine, agent runner, prompt builder
  trace/        Moments, RETEX, handoffs
  parallel/     Worktree dispatcher, merge coordinator
  cli/          The `forge` binary
  mcp-server/   MCP protocol server
```

## Making Changes

1. Create a branch from `main`
2. Make your changes in the relevant package(s)
3. Run `npx tsc -b` to verify the build
4. Run `npm test` to verify tests pass
5. Submit a pull request

## Conventions

- TypeScript strict mode, ES2022 target, ESM modules
- No external dependencies unless strictly necessary
- Each function does one thing well
- YAML for user-facing config, JSON for internal state
- Keep the CLI zero-dependency for output formatting

## Reporting Issues

Open an issue on GitHub with:
- What you expected to happen
- What actually happened
- Steps to reproduce
- Forge version (`forge version`)
