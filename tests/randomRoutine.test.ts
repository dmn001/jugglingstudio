import { describe, expect, it } from "vitest";
import { randomRoutineScript } from "../src/core/randomRoutine";
import { checkRandomRoutines, seeded } from "./randomRoutineChecks";

describe("random routines", () => {
  checkRandomRoutines(0, 24);

  it("seldom makes the same routine twice", () => {
    const scripts = Array.from({ length: 200 }, (_, seed) => randomRoutineScript(seeded(seed)));
    expect(new Set(scripts).size).toBeGreaterThan(190);
  });
});
