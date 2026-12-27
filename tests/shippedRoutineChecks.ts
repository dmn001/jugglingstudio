import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { buildRoutineScript, routineCompetence, type RoutineRegion, type RoutineScriptResult } from "../src/core/buildRoutineScript";
import { routineCatchWidthCm } from "../src/core/patternCatchWidth";
import { parseRoutineFile } from "../src/core/routineFile";
import { isTrickLine } from "../src/core/routineWords";
import { splitRoutineActs } from "../src/core/splitRoutineActs";
import { findFlightCollision } from "../src/simulation/collisions";
import { isHoldEvent, setCatchWidth, setPatternScale, setPropType } from "../src/simulation/trajectory";

const text = readFileSync("src/routines.json", "utf8");
export const shipped = parseRoutineFile(text);
const stored = (JSON.parse(text) as { routines: { name: string; objects?: number }[] }).routines;

/**
 * The lines on which two props meet, juggled as the app plays them: every throw stamped as the
 * renderer stamps it (JugglingRenderer.setSchedule), and a backcross line wider than the others.
 */
export function playedCollisions(built: RoutineScriptResult, competence: number): RoutineRegion[] {
  let throwIndex = 0;
  for (const event of built.schedule.events) {
    event.patternBallCount = built.schedule.ballCount;
    if (!isHoldEvent(event) && event.beat >= 0) event.throwIndex = throwIndex++;
    event.competence = event.perfect && competence >= 0.95 ? 1 : competence;
  }
  try {
    return built.regions.filter(region => {
      setPatternScale(region.style === "backcross" ? BACKCROSS_PATTERN_SCALE : PATTERN_SCALE);
      const end = Number.isFinite(region.endBeat) ? region.endBeat : built.totalBeats;
      // The frame that crosses into a line is swept at the new line's width from its start.
      const frame = region.tempo / 60 / 60;
      return findFlightCollision(built.schedule, region.startBeat - 2 * frame, end, 60 / region.tempo, false) !== undefined;
    });
  } finally {
    setPatternScale(PATTERN_SCALE);
  }
}

/** PATTERN_WIDTH_PERCENT and BACKCROSS_PATTERN_WIDTH_PERCENT in main.ts. */
const PATTERN_SCALE = 0.82;
const BACKCROSS_PATTERN_SCALE = 1.15;

/**
 * A test for each shipped routine of these object counts, split over files that run side by side.
 * A routine that changes its number of props has no count, and comes with `undefined`. Where that is still
 * too many for one file, `part` of `parts` takes every so many of them.
 */
export function checkShippedRoutines(wanted: (objects: number | undefined) => boolean, part = 1, parts = 1): void {
  const chosen = shipped.routines
    .map(routine => ({ ...routine, objects: stored.find(entry => entry.name === routine.name)?.objects }))
    .filter(routine => wanted(routine.objects))
    .filter((_, index) => index % parts === part - 1);

  // Built and checked act by act, with each act's own prop and catch width, as the app plays it.
  // The app juggles at 95% by default, which nudges every release and catch a little off perfect,
  // so a tangential pass between two flights shows up there and not at 100%.
  it.each(chosen)("$name builds, and keeps its props clear of each other", ({ script, objects }) => {
    const counts = splitRoutineActs(script, "ball").map(act => {
      setPropType(act.prop);
      setCatchWidth((routineCatchWidthCm(act.script, act.prop) ?? 65) / 100);
      const built = buildRoutineScript(act.script);
      expect(built.totalBeats).toBeGreaterThan(0);
      expect(built.regions.length).toBeGreaterThan(0);
      // A turn waits for the throws in the air, and must not wait past the whole of the line after it.
      const starts = built.regions.map(region => region.startBeat);
      expect(starts).toEqual([...starts].sort((a, b) => a - b));
      // The script box offers to play from exactly the lines that are juggled.
      expect(act.script.split("\n").flatMap((line, index) => isTrickLine(line) ? [index] : []))
        .toEqual([...new Set(built.regions.map(region => region.lineIndex))]);
      // A routine with its own competence line is juggled at that competence, not the default.
      const own = routineCompetence(act.script);
      for (const competence of own === undefined ? [1, 0.95] : [own / 100]) {
        expect(playedCollisions(built, competence).map(region => act.script.split("\n")[region.lineIndex]),
          `at competence ${competence}`).toEqual([]);
      }
      return built.schedule.ballCount;
    });
    setCatchWidth(0.65);
    // The picker groups the shipped routines by the stored count before any build has run.
    if (objects === undefined) expect(counts.length).toBeGreaterThan(1);
    else expect(counts).toEqual([objects]);
  }, 60000);
}
