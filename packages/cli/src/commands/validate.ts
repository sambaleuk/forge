// forge validate — run all contract validation gates

import { loadConfig } from "@forge/core";
import { createContext } from "@forge/core";
import { contractsPlugin } from "@forge/contracts";
import { log, colors, header } from "../output.js";

export async function runValidate(projectDir: string): Promise<boolean> {
  header("Forge — Validate Contracts");

  const config = await loadConfig(projectDir);
  const ctx = createContext({ config, projectDir, plugins: [contractsPlugin] });

  let allPassed = true;

  for (const [gateName, gateHandler] of Object.entries(ctx.gates)) {
    const result = await gateHandler(ctx);
    if (result.passed) {
      log("success", `${colors.bold(gateName)}: passed`);
    } else {
      allPassed = false;
      log("error", `${colors.bold(gateName)}: failed`);
      for (const issue of result.issues) {
        const icon = issue.severity === "error" ? colors.red("x") : colors.yellow("!");
        console.log(`  ${icon} [${issue.code}] ${issue.message}`);
      }
    }

    // Show warnings even on pass
    const warnings = result.issues.filter((i) => i.severity === "warn");
    if (result.passed && warnings.length > 0) {
      for (const w of warnings) {
        console.log(`  ${colors.yellow("!")} [${w.code}] ${w.message}`);
      }
    }
  }

  console.log("");
  if (allPassed) {
    log("success", "All gates passed");
  } else {
    log("error", "Validation failed");
  }

  return allPassed;
}
