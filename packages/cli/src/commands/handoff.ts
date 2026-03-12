// forge handoff — generate context transition card

import { TraceStore, generateHandoff } from "@forge/trace";
import { log, colors, header } from "../output.js";

export async function runHandoff(
  projectDir: string,
  flags: Record<string, string | boolean>
): Promise<void> {
  header("Forge — Context Handoff");

  const store = await TraceStore.openProject(projectDir);
  const moments = store.listMoments(200);

  if (moments.length === 0) {
    log("info", "No moments to generate handoff from.");
    return;
  }

  const budget = parseInt(flags.budget as string, 10) || 350;
  const result = generateHandoff(moments, { budgetTokens: budget });

  // Save the handoff record
  store.addHandoff(result.record);
  await store.save();

  console.log(result.text);
  console.log("");
  log("success", `Handoff card generated (${result.refs.length} refs, ~${budget} tokens budget)`);
  log("info", `ID: ${result.id}`);
}
