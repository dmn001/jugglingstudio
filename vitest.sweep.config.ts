import { defineConfig } from "vitest/config";

// The transition sweep (scripts/transitionSweep.ts): builds every pair of a catalogue
// of patterns, and turns out of each, and lists the ones that collide or will not
// build. It takes a while, so it is not part of the unit suite. Run it with
// `npm.cmd run sweep`; the report is written to transition_sweep_report.txt.
export default defineConfig({
  test: {
    include: ["scripts/sweep/*.sweep.ts"],
    globalSetup: ["scripts/sweepReport.ts"],
    testTimeout: 7_200_000,
  },
});
