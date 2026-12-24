import { defineConfig } from "vitest/config";

/**
 * The suites that build whole routines or sweep every preset. Together they are most of
 * the suite's run time, so `npm run test:fast` leaves them out while iterating; `npm test`
 * still runs everything, and is what to run before a commit.
 */
const slow = [
  "tests/buildRoutineScript.test.ts",
  "tests/turnHandClearance.test.ts",
  "tests/presetPatterns.test.ts",
  "tests/turnRecovery.test.ts",
  "tests/fiveUp360.test.ts",
  "tests/insertTurn.test.ts",
  "tests/buildMixedRoutine.test.ts",
  "tests/catchWidth.test.ts",
];

/**
 * Every built-in routine, built and checked. Each is one long build, which measuring coverage makes
 * about three times slower, so `npm run test:coverage` runs these on their own without it.
 */
const routines = ["tests/builtinRoutines*.test.ts"];

export default defineConfig({
  test: {
    // Allow headroom for V8 coverage instrumentation and slower CI runners without flaking.
    testTimeout: 30_000,
    projects: [
      { extends: true, test: { name: "fast", include: ["tests/**/*.test.ts"], exclude: [...slow, ...routines] } },
      { extends: true, test: { name: "slow", include: slow } },
      { extends: true, test: { name: "routines", include: routines } },
    ],
    // Scoped to the pure TypeScript engine (compiler, physics simulation, and export
    // logic), excluding WebGL/DOM UI and worker entrypoints that run in the browser.
    coverage: {
      provider: "v8",
      include: ["src/core/**/*.ts", "src/simulation/**/*.ts", "src/export/**/*.ts"],
      exclude: ["**/*.worker.ts", "**/*.d.ts"],
      reporter: ["text-summary", "lcov", "json-summary"],
    },
  },
});
