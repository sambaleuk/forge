// forge log — show moment history

import { TraceStore } from "@forge/trace";
import type { MomentKind } from "@forge/trace";
import { log, colors, header } from "../output.js";

const KIND_ICON: Record<string, string> = {
  win: colors.green("W"),
  fail: colors.red("F"),
  decision: colors.blue("D"),
  note: colors.gray("N"),
};

export async function runLog(
  projectDir: string,
  flags: Record<string, string | boolean>
): Promise<void> {
  header("Forge — Log");

  const store = await TraceStore.openProject(projectDir);
  const limit = parseInt(flags.limit as string, 10) || 20;
  const kindFilter = flags.kind as string | undefined;

  let moments = store.listMoments(limit * 2); // over-fetch for filtering

  if (kindFilter) {
    moments = moments.filter((m) => m.kind === kindFilter);
  }

  moments = moments.slice(0, limit);

  if (moments.length === 0) {
    log("info", "No moments captured yet. Run 'forge run' to start.");
    return;
  }

  for (const m of moments) {
    const icon = KIND_ICON[m.kind] ?? "?";
    const time = new Date(m.ts).toLocaleString();
    const tags = m.tags.length > 0 ? colors.dim(` [${m.tags.join(", ")}]`) : "";
    const noise = m.is_noise ? colors.dim(" (noise)") : "";
    const score = m.signal_score < 1 ? colors.dim(` s:${m.signal_score}`) : "";

    console.log(`${icon} ${colors.dim(time)} ${m.title}${tags}${noise}${score}`);

    if (m.details && flags.verbose) {
      console.log(`  ${colors.dim(m.details)}`);
    }
  }

  const overview = store.getOverview();
  console.log("");
  log("info", `Total: ${overview.total_moments} moments (${overview.wins}W ${overview.fails}F ${overview.decisions}D ${overview.notes}N)`);
}
