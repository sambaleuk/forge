import type {
  ActionHandler,
  ForgeConfig,
  ForgeContext,
  ForgePlugin,
  GateHandler,
  WorkDocument,
} from "./types.js";

export function createContext(options: {
  config: ForgeConfig;
  projectDir: string;
  work?: WorkDocument;
  plugins?: ForgePlugin[];
}): ForgeContext {
  const gates: Record<string, GateHandler> = {};
  const actions: Record<string, ActionHandler> = {};

  // Register plugin gates and actions
  for (const plugin of options.plugins ?? []) {
    if (plugin.gates) {
      for (const [name, handler] of Object.entries(plugin.gates)) {
        gates[name] = handler;
      }
    }
    if (plugin.actions) {
      for (const [name, handler] of Object.entries(plugin.actions)) {
        actions[name] = handler;
      }
    }
  }

  // Register custom gate commands from config
  if (options.config.gates) {
    for (const [name, gateDef] of Object.entries(options.config.gates)) {
      if (!gates[name]) {
        gates[name] = createCommandGate(gateDef.command, gateDef.severity ?? "error");
      }
    }
  }

  const ctx: ForgeContext = {
    config: options.config,
    projectDir: options.projectDir,
    work: options.work,
    plugins: options.plugins ?? [],
    gates,
    actions,
    log: defaultLogger,
  };

  return ctx;
}

function defaultLogger(level: "info" | "warn" | "error" | "success", message: string): void {
  const prefix: Record<string, string> = {
    info: "\x1b[36m[info]\x1b[0m",
    warn: "\x1b[33m[warn]\x1b[0m",
    error: "\x1b[31m[error]\x1b[0m",
    success: "\x1b[32m[ok]\x1b[0m",
  };
  console.log(`${prefix[level]} ${message}`);
}

function createCommandGate(command: string, severity: "error" | "warn"): GateHandler {
  return async () => {
    const { execSync } = await import("node:child_process");
    try {
      execSync(command, { stdio: "pipe" });
      return { passed: true, issues: [] };
    } catch {
      return {
        passed: severity === "warn",
        issues: [
          {
            severity,
            code: "command_failed",
            message: `Gate command failed: ${command}`,
          },
        ],
      };
    }
  };
}
