import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildRoutineScript, routineCompetence } from "../src/core/buildRoutineScript";
import { scheduledTurns, turnPresetsForBallCount } from "../src/core/buildFiveUp360";
import { parseRoutineFile } from "../src/core/routineFile";
import { findFlightCollision } from "../src/simulation/collisions";
import { setCatchWidth, setPropType } from "../src/simulation/trajectory";
import { routineCatchWidthCm } from "../src/core/patternCatchWidth";

const shippedFile = () => parseRoutineFile(readFileSync("src/routines.json", "utf8"));

/** The prop a routine's first prop word names, exactly as playing it reads it. */
function propForScript(script: string): "ball" | "club" | "ring" {
  const propWord = /\b(clubs?|balls?|rings?)\b/.exec(script.toLowerCase())?.[1];
  return propWord?.startsWith("club") ? "club" : propWord?.startsWith("ring") ? "ring" : "ball";
}

/**
 * Every shipped routine, built once with its own prop and shared by the tests below.
 * Building them is nearly all of this file's time, and two tests used to build each
 * one again.
 */
let builtRoutines: {
  name: string; script: string; prop: "ball" | "club" | "ring"; catchWidth: number; built: ReturnType<typeof buildRoutineScript>;
}[] | undefined;
function shippedBuilt() {
  builtRoutines ??= shippedFile().routines.map(routine => {
    const prop = propForScript(routine.script);
    setPropType(prop);
    // Built, and checked below, at the catch width the app plays the routine at.
    const catchWidth = (routineCatchWidthCm(routine.script, prop) ?? 65) / 100;
    setCatchWidth(catchWidth);
    const built = buildRoutineScript(routine.script);
    setCatchWidth(0.65);
    return { name: routine.name, script: routine.script, prop, catchWidth, built };
  });
  return builtRoutines;
}

describe("the routines the app ships with", () => {
  it("is a valid routine file, with a name for each and no duplicates", () => {
    const { routines, skipped } = shippedFile();
    expect(skipped).toBe(0);
    expect(routines.length).toBeGreaterThanOrEqual(5);
    expect(new Set(routines.map(routine => routine.name)).size).toBe(routines.length);
  });

  it("builds every shipped routine", () => {
    for (const { name, built } of shippedBuilt()) {
      const routine = { name };
      expect(built.totalBeats, `${routine.name} has no beats`).toBeGreaterThan(0);
      expect(built.lineCount, `${routine.name} has no lines`).toBeGreaterThan(0);
      expect(built.regions.length, `${routine.name} has no regions`).toBeGreaterThan(0);
    }
  }, 600000);

  it("stores each routine's object count, matching what it builds to", () => {
    // The picker groups the shipped routines by these counts before any build has run, so a
    // stale count would file a routine under the wrong number of objects.
    const stored = (JSON.parse(readFileSync("src/routines.json", "utf8")) as {
      routines: { name: string; objects?: number }[];
    }).routines;
    for (const { name, built } of shippedBuilt()) {
      const objects = stored.find(entry => entry.name === name)?.objects;
      expect(objects, `${name} stores the wrong object count`).toBe(built.schedule.ballCount);
    }
  }, 600000);

  it("keeps every shipped routine clear at the competence the app juggles at", () => {
    // The app juggles at 95% by default, which nudges every release and catch a little
    // off perfect, so a tangential pass between two flights shows up there and not at
    // 100%. The nine-club routine's backcross line used to cross two of its own throws
    // this way: at a line boundary the new line's throws took a depth lane each, and
    // the window those lanes covered reached back over throws that had already landed
    // and moved those too, which put the pair on one path.
    for (const { name, script, prop, catchWidth, built } of shippedBuilt()) {
      const routine = { name };
      setPropType(prop);
      setCatchWidth(catchWidth);
      // A routine with its own competence line is juggled at that competence, not the default.
      const own = routineCompetence(script);
      for (const competence of own === undefined ? [1, 0.95] : [own / 100]) {
        for (const event of built.schedule.events) event.competence = competence;
        for (const region of built.regions) {
          const end = Number.isFinite(region.endBeat) ? region.endBeat : built.totalBeats;
          const hit = findFlightCollision(built.schedule, region.startBeat, end, 60 / region.tempo, false);
          expect(hit === undefined,
            `${routine.name} at competence ${competence}, line ${region.lineIndex}`).toBe(true);
        }
      }
    }
    setCatchWidth(0.65);
  }, 600000);

  it("ships a 5-club routine that tours every turn variation", () => {
    const routine = shippedFile().routines.find(candidate => candidate.name === "5 club turns");
    expect(routine, "no 5 club turns routine").toBeDefined();
    setPropType("club");
    const used = scheduledTurns(buildRoutineScript(routine!.script).schedule).map(move => move.id);
    const every = turnPresetsForBallCount(5).map(preset => preset.id);
    expect(new Set(used)).toEqual(new Set(every));
  }, 600000);
});
