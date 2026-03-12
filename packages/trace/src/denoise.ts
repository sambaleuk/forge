// @forge/trace — Denoising & signal scoring (ported from VibeTape denoise.ts)

import type { Moment, MomentKind } from "./types.js";
import type { TraceStore } from "./store.js";

// ─── Trivial Detection ──────────────────────────────────────

const TRIVIAL_PATTERNS = [
  /^(ok|done|thanks|test|tmp|wip|fix|yes|no|lgtm)$/i,
  /^(👍|✅|❌|🎉|💯|🚀)$/,
  /^(checking|running|testing|building)\.{3}$/i,
];

function isTrivial(moment: Moment): boolean {
  if (moment.title.length < 3 && (moment.text?.length ?? 0) < 10) return true;
  return TRIVIAL_PATTERNS.some((p) => p.test(moment.title.trim()));
}

// ─── Similarity ──────────────────────────────────────────────

function jaccard(a: string, b: string): number {
  const setA = new Set(a.toLowerCase().split(/\s+/));
  const setB = new Set(b.toLowerCase().split(/\s+/));
  const intersection = new Set([...setA].filter((x) => setB.has(x)));
  const union = new Set([...setA, ...setB]);
  return union.size > 0 ? intersection.size / union.size : 0;
}

function areSimilar(a: Moment, b: Moment, threshold: number): boolean {
  return jaccard(a.text, b.text) >= threshold;
}

// ─── Signal Score ────────────────────────────────────────────

const TYPE_BONUS: Record<MomentKind, number> = {
  decision: 0.3,
  win: 0.2,
  fail: 0.1,
  note: 0.0,
};

const HIGH_SIGNAL_TAGS = new Set(["security", "critical", "production", "incident", "breaking"]);
const MEDIUM_SIGNAL_TAGS = new Set(["deploy", "architecture", "performance", "migration"]);

export function computeSignalScore(moment: Moment): number {
  let score = 0.5;

  // Type bonus
  score += TYPE_BONUS[moment.kind] ?? 0;

  // Content richness
  const textLen = moment.text?.length ?? 0;
  if (textLen > 100) score += 0.1;
  if (textLen > 300) score += 0.1;

  // Tag bonuses
  if (moment.tags.length >= 2) score += 0.1;
  if (moment.tags.some((t) => HIGH_SIGNAL_TAGS.has(t))) score += 0.2;
  else if (moment.tags.some((t) => MEDIUM_SIGNAL_TAGS.has(t))) score += 0.1;

  // Git context bonus
  if (moment.git?.sha) score += 0.1;

  return Math.min(1, Math.max(0, Math.round(score * 100) / 100));
}

// ─── Sweep ───────────────────────────────────────────────────

export interface SweepOptions {
  windowDays?: number;
  similarityThreshold?: number;
  cooldownMinutes?: number;
}

export interface SweepResult {
  processed: number;
  markedAsNoise: number;
  merged: number;
  updated: number;
}

export function sweepNoise(
  moments: Moment[],
  options: SweepOptions = {}
): SweepResult {
  const windowDays = options.windowDays ?? 7;
  const threshold = options.similarityThreshold ?? 0.8;
  const cooldownMs = (options.cooldownMinutes ?? 10) * 60 * 1000;

  const cutoff = Date.now() - windowDays * 86400000;
  const recent = moments.filter((m) => new Date(m.ts).getTime() >= cutoff);

  let markedAsNoise = 0;
  let merged = 0;
  let updated = 0;

  // 1. Mark trivial moments as noise
  for (const m of recent) {
    if (!m.is_noise && isTrivial(m)) {
      m.is_noise = true;
      m.signal_score = 0.05;
      markedAsNoise++;
    }
  }

  // 2. Detect duplicates within time window
  const nonNoise = recent.filter((m) => !m.is_noise);
  for (let i = 0; i < nonNoise.length; i++) {
    if (nonNoise[i].merged_into) continue;

    for (let j = i + 1; j < nonNoise.length; j++) {
      if (nonNoise[j].merged_into) continue;

      const timeDiff = Math.abs(
        new Date(nonNoise[i].ts).getTime() - new Date(nonNoise[j].ts).getTime()
      );

      if (timeDiff < 15 * 60 * 1000 && areSimilar(nonNoise[i], nonNoise[j], threshold)) {
        nonNoise[j].merged_into = nonNoise[i].id;
        nonNoise[j].is_noise = true;
        nonNoise[i].signal_score = Math.min(1, nonNoise[i].signal_score + 0.1);
        merged++;
      }
    }
  }

  // 3. Cooldown detection (same tags appearing rapidly)
  const tagTimestamps = new Map<string, number[]>();
  for (const m of recent) {
    if (m.is_noise) continue;
    for (const tag of m.tags) {
      const ts = tagTimestamps.get(tag) ?? [];
      ts.push(new Date(m.ts).getTime());
      tagTimestamps.set(tag, ts);
    }
  }
  for (const [, timestamps] of tagTimestamps) {
    timestamps.sort((a, b) => a - b);
    let spamCount = 0;
    for (let i = 1; i < timestamps.length; i++) {
      if (timestamps[i] - timestamps[i - 1] < cooldownMs) spamCount++;
    }
    if (spamCount >= 3) {
      // Mark rapid-fire moments as noise
      for (const m of recent) {
        if (m.is_noise) continue;
        const mts = new Date(m.ts).getTime();
        const isSpam = timestamps.some((ts, idx) =>
          ts === mts && idx > 0 && ts - timestamps[idx - 1] < cooldownMs
        );
        if (isSpam) {
          m.is_noise = true;
          m.signal_score = 0.1;
          markedAsNoise++;
        }
      }
    }
  }

  // 4. Update signal scores
  for (const m of recent) {
    if (!m.is_noise && !m.merged_into) {
      const newScore = computeSignalScore(m);
      if (newScore !== m.signal_score) {
        m.signal_score = newScore;
        updated++;
      }
    }
  }

  return { processed: recent.length, markedAsNoise, merged, updated };
}
