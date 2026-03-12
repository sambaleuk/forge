// StatusMonitor — polls status.json and emits events when slots change state

import type { ParallelStatus, Slot, ParallelEvent, ParallelEventHandler } from "./types.js";
import { readStatus } from "./dependency-tracker.js";

export interface MonitorOptions {
  pollIntervalMs?: number;
  onEvent: ParallelEventHandler;
}

/**
 * StatusMonitor watches the parallel-status.json file and emits events
 * when slots transition between states.
 */
export class StatusMonitor {
  private projectDir: string;
  private intervalMs: number;
  private onEvent: ParallelEventHandler;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastSlotStates: Map<number, string> = new Map();
  private running = false;

  constructor(projectDir: string, options: MonitorOptions) {
    this.projectDir = projectDir;
    this.intervalMs = options.pollIntervalMs ?? 5000;
    this.onEvent = options.onEvent;
  }

  /** Start polling */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => this.poll(), this.intervalMs);
    // Immediate first poll
    this.poll();
  }

  /** Stop polling */
  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Single poll cycle — read status and emit events for changes */
  private async poll(): Promise<void> {
    const status = await readStatus(this.projectDir);
    if (!status) return;

    for (const slot of status.slots) {
      const prev = this.lastSlotStates.get(slot.id);

      if (prev !== slot.status) {
        this.lastSlotStates.set(slot.id, slot.status);

        if (prev === undefined) continue; // first observation, no event

        switch (slot.status) {
          case "running":
            this.emit({ type: "slot_started", slot });
            break;
          case "done":
            this.emit({ type: "slot_completed", slot });
            break;
          case "failed":
            this.emit({ type: "slot_failed", slot });
            break;
        }
      }
    }

    // Check if all slots in current layer are done
    if (status.slots.length > 0 && status.slots.every((s) => s.status === "done" || s.status === "failed")) {
      this.emit({
        type: "layer_completed",
        layer: status.currentLayer,
        results: [...status.slots],
      });
    }

    // Check if entire run is done
    if (status.phase === "done") {
      this.emit({ type: "all_completed", status });
      this.stop();
    }
  }

  private emit(event: ParallelEvent): void {
    try {
      this.onEvent(event);
    } catch {
      // don't crash on handler errors
    }
  }

  /** Reset internal state tracking for a new layer */
  resetForLayer(): void {
    this.lastSlotStates.clear();
  }
}

/**
 * Wait for all slots in the current status to reach a terminal state
 * (done or failed). Returns the final status.
 */
export async function waitForSlots(
  projectDir: string,
  options?: { pollIntervalMs?: number; timeoutMs?: number; onEvent?: ParallelEventHandler }
): Promise<ParallelStatus> {
  const pollMs = options?.pollIntervalMs ?? 3000;
  const timeoutMs = options?.timeoutMs ?? 30 * 60 * 1000; // 30 min default
  const start = Date.now();

  return new Promise((resolve, reject) => {
    const monitor = new StatusMonitor(projectDir, {
      pollIntervalMs: pollMs,
      onEvent: (event) => {
        options?.onEvent?.(event);

        if (event.type === "all_completed") {
          monitor.stop();
          resolve(event.status);
        }

        if (event.type === "layer_completed") {
          monitor.stop();
          readStatus(projectDir).then((s) => {
            if (s) resolve(s);
            else reject(new Error("Status file disappeared"));
          });
        }
      },
    });

    // Timeout guard
    const timeout = setTimeout(() => {
      monitor.stop();
      reject(new Error(`Parallel execution timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    // Also poll for layer completion directly (simpler path)
    const directPoll = setInterval(async () => {
      if (Date.now() - start > timeoutMs) {
        clearInterval(directPoll);
        return;
      }

      const status = await readStatus(projectDir);
      if (!status) return;

      const allTerminal = status.slots.length > 0 &&
        status.slots.every((s) => s.status === "done" || s.status === "failed");

      if (allTerminal || status.phase === "done" || status.phase === "failed") {
        clearInterval(directPoll);
        clearTimeout(timeout);
        monitor.stop();
        resolve(status);
      }
    }, pollMs);

    monitor.start();
  });
}
