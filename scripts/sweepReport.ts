/**
 * Global setup for the transition sweep (vitest.sweep.config.ts): writes
 * transition_sweep_report.txt after the sweep. Each sweep file replaces its own
 * results, so running one file (`npm.cmd run sweep -- count5`) refreshes that part of
 * the report and keeps the rest.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { formatReport, type SweepResult } from "./transitionSweep";

const RESULTS = "test-results/sweep";

export function setup(): void {
  if (!existsSync(RESULTS)) mkdirSync(RESULTS, { recursive: true });
}

export function teardown(): void {
  const results = readdirSync(RESULTS).filter(name => name.endsWith(".json"))
    .sort()
    .flatMap(name => JSON.parse(readFileSync(`${RESULTS}/${name}`, "utf8")) as SweepResult[]);
  writeFileSync("transition_sweep_report.txt", formatReport(results) + "\n");
  console.log(`Transition sweep: ${results.filter(result => !result.ok).length} of ${results.length} fail.` +
    " See transition_sweep_report.txt.");
}
