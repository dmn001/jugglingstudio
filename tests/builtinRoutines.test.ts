import { describe, expect, it } from "vitest";
import { buildRoutineScript, routineLocation } from "../src/core/buildRoutineScript";
import { scheduledTurns, turnPresetsForBallCount } from "../src/core/buildFiveUp360";
import { setPropType } from "../src/simulation/trajectory";
import { checkShippedRoutines, shipped } from "./shippedRoutineChecks";

describe("the routines the app ships with", () => {
  it("is a valid routine file, with a name for each and no duplicates", () => {
    const { routines, skipped } = shipped;
    expect(skipped).toBe(0);
    expect(routines.length).toBeGreaterThanOrEqual(5);
    expect(new Set(routines.map(routine => routine.name)).size).toBe(routines.length);
  });

  it("opens in every location between them", () => {
    const opened = new Set(shipped.routines.map(routine => routineLocation(routine.script)));
    for (const place of ["lawn", "park", "squash-court", "sports-hall", "conference-room", "beach", "rooftop", "studio"]) {
      expect([...opened]).toContain(place);
    }
  });

  it("ships a 5-club routine that tours every turn variation", () => {
    const routine = shipped.routines.find(candidate => candidate.name === "5 club turns");
    expect(routine, "no 5 club turns routine").toBeDefined();
    setPropType("club");
    const used = scheduledTurns(buildRoutineScript(routine!.script).schedule).map(move => move.id);
    const every = turnPresetsForBallCount(5).map(preset => preset.id);
    expect(new Set(used)).toEqual(new Set(every));
  }, 60000);

  checkShippedRoutines(objects => objects !== undefined && objects < 6);
});
