// Agent runner — spawns agent CLI processes and captures output

import { spawn } from "node:child_process";
import type { AgentConfig } from "@forge/core";

export interface AgentRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export async function runAgent(
  agent: AgentConfig,
  prompt: string,
  options?: {
    cwd?: string;
    env?: Record<string, string>;
    timeoutMs?: number;
    onStdout?: (chunk: string) => void;
    onStderr?: (chunk: string) => void;
  }
): Promise<AgentRunResult> {
  const start = Date.now();
  const args = [...(agent.args ?? [])];

  // Build command based on mode
  if (agent.mode === "arg") {
    args.push(prompt);
  }

  return new Promise((resolve, reject) => {
    const child = spawn(agent.bin, args, {
      cwd: options?.cwd,
      env: { ...process.env, ...options?.env },
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timeout = options?.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill("SIGTERM");
        }, options.timeoutMs)
      : null;

    child.stdout.on("data", (data: Buffer) => {
      const chunk = data.toString();
      stdout += chunk;
      options?.onStdout?.(chunk);
    });

    child.stderr.on("data", (data: Buffer) => {
      const chunk = data.toString();
      stderr += chunk;
      options?.onStderr?.(chunk);
    });

    // If stdin mode, pipe the prompt
    if (agent.mode === "stdin") {
      child.stdin.write(prompt);
      child.stdin.end();
    }

    child.on("error", (err) => {
      if (timeout) clearTimeout(timeout);
      reject(new Error(`Failed to spawn agent '${agent.bin}': ${err.message}`));
    });

    child.on("close", (code) => {
      if (timeout) clearTimeout(timeout);
      const durationMs = Date.now() - start;

      if (timedOut) {
        reject(new Error(`Agent '${agent.bin}' timed out after ${options!.timeoutMs}ms`));
        return;
      }

      resolve({
        exitCode: code ?? 1,
        stdout,
        stderr,
        durationMs,
      });
    });
  });
}

/** Pick the best agent for a given action from the available agents */
export function selectAgent(
  agents: Record<string, AgentConfig>,
  action: string
): { name: string; config: AgentConfig } | null {
  // First try to find an agent with the matching capability
  for (const [name, config] of Object.entries(agents)) {
    if (config.capabilities?.includes(action)) {
      return { name, config };
    }
  }
  // Fallback to the first available agent
  const first = Object.entries(agents)[0];
  return first ? { name: first[0], config: first[1] } : null;
}
