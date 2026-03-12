// Terminal output helpers — colors and formatting without dependencies

const isColorSupported = process.env.NO_COLOR === undefined && process.stdout.isTTY;

function wrap(code: string, text: string): string {
  return isColorSupported ? `\x1b[${code}m${text}\x1b[0m` : text;
}

export const colors = {
  red: (t: string) => wrap("31", t),
  green: (t: string) => wrap("32", t),
  yellow: (t: string) => wrap("33", t),
  blue: (t: string) => wrap("34", t),
  cyan: (t: string) => wrap("36", t),
  gray: (t: string) => wrap("90", t),
  bold: (t: string) => wrap("1", t),
  dim: (t: string) => wrap("2", t),
};

export function log(level: "info" | "warn" | "error" | "success", message: string): void {
  const prefix = {
    info: colors.blue("info"),
    warn: colors.yellow("warn"),
    error: colors.red("error"),
    success: colors.green("done"),
  }[level];

  const stream = level === "error" ? process.stderr : process.stdout;
  stream.write(`${prefix} ${message}\n`);
}

export function header(text: string): void {
  console.log(`\n${colors.bold(text)}\n`);
}

export function table(rows: string[][]): void {
  if (rows.length === 0) return;
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => (r[i] ?? "").length)));
  for (const row of rows) {
    console.log(row.map((cell, i) => cell.padEnd(widths[i])).join("  "));
  }
}
