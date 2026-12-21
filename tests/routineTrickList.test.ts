import { describe, expect, it } from "vitest";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { scheduledTurns } from "../src/core/buildFiveUp360";
import { landedPopScale, LANDED_POP_SECONDS, trickEntriesAt, type TrickRegion } from "../src/core/routineTrickList";

/** A routine read the way the stage reads it: its script lines, regions and turn resumes. */
function routineOf(script: string) {
  const routine = buildRoutineScript(script);
  const regions: TrickRegion[] = routine.regions.map(region => ({
    lineIndex: region.lineIndex,
    startBeat: region.startBeat,
    endBeat: region.endBeat,
  }));
  const turnResumes = new Map<number, number>();
  for (const move of scheduledTurns(routine.schedule)) {
    turnResumes.set(Math.round(move.launchStartBeat * 1000), move.resumeBeat);
  }
  const lines = script.split("\n");
  return {
    routine,
    regions,
    /** The list at a beat, as names with their state. */
    at: (beat: number) => trickEntriesAt(beat, lines, regions, turnResumes),
  };
}

const state = (beat: number, script: string) =>
  routineOf(script).at(beat).map(entry => `${entry.name}${entry.done ? " green" : ""}`);

describe("the routine's trick list", () => {
  it("makes a trick jump as it lands, and only then", () => {
    expect([-1, 0, LANDED_POP_SECONDS, 5].map(landedPopScale)).toEqual([1, 1, 1, 1]);
    expect(landedPopScale(LANDED_POP_SECONDS / 2)).toBeCloseTo(1.3, 9);
    const { at, routine } = routineOf("3 ball\n423");
    const [first] = at(routine.totalBeats);
    expect(at(first.landsAt - 0.01)[0].done).toBe(false);
    expect(at(first.landsAt)[0].done).toBe(true);
  });

  it("shows nothing before the first line has started", () => {
    // A routine parked at its own start is paused on beat zero: nothing has been juggled yet.
    expect(state(0, "3 ball\n423")).toEqual([]);
    expect(state(0.001, "3 ball\n423")).toEqual(["3 ball"]);
  });

  it("adds a line as it starts and greens it as it lands", () => {
    const script = "3 ball\n423\n441";
    const routine = routineOf(script);
    const first = routine.regions[0];
    const nextFirst = routine.regions.find(region => region.lineIndex === 1)!;
    expect(state(first.endBeat - 0.5, script)).toEqual(["3 ball"]);
    // At the boundary the first line has landed, and the next is up on the beat after it: the
    // list follows the beat the way the stage does, which has to move past a line's first beat.
    expect(state(first.endBeat, script)).toEqual(["3 ball green"]);
    expect(state(nextFirst.startBeat + 0.001, script)).toEqual(["3 ball green", "423"]);
    expect(state(routine.routine.totalBeats, script)).toEqual(["3 ball green", "423 green", "441 green"]);
  });

  it("counts a repeated line's repeats as they start, and greens the line once", () => {
    const script = "7 club\n360 x3";
    const routine = routineOf(script);
    const repeats = routine.regions.filter(region => region.lineIndex === 1);
    expect(repeats.length).toBeGreaterThan(1);
    const midRepeats = routine.at(repeats[1].startBeat);
    expect(midRepeats[1].played).toBe(2);
    // Still white in the middle of the line: the trick lands when its last repeat does.
    expect(midRepeats[1].done).toBe(false);
    expect(routine.at(repeats[repeats.length - 1].startBeat)[1].done).toBe(false);
    expect(routine.at(repeats[repeats.length - 1].endBeat)[1].done).toBe(true);
  }, 30000);

  it("greens the last line on the routine's own last beat, and not before", () => {
    // This is why an export pass cannot stop on that beat: the final line's green lands exactly
    // when the routine ends, so the last rendered frame has to be past it.
    const script = "3 ball\n423\n441\n531";
    const { routine, at } = routineOf(script);
    const last = at(routine.totalBeats);
    expect(last[last.length - 1].done).toBe(true);
    const justBefore = at(routine.totalBeats - 1e-6);
    expect(justBefore[justBefore.length - 1].done).toBe(false);
  });

  it("lists no trick for an assumed stop the script never wrote", () => {
    // The box leaves `start` and `stop` out: they are assumed, and they name no line to show.
    const script = "3 ball\n423";
    expect(routineOf(script).at(routineOf(script).routine.totalBeats).map(entry => entry.name))
      .toEqual(["3 ball", "423"]);
  });

  it("lists no trick for a start or stop the script wrote, so the list still finishes", () => {
    const script = "start\n3 ball\n423\nstop";
    const { routine, at } = routineOf(script);
    const end = at(routine.totalBeats + 1);
    expect(end.map(entry => entry.name)).toEqual(["3 ball", "423"]);
    expect(end.every(entry => entry.done)).toBe(true);
  });

  it("omits # and // comments from trick list names", () => {
    const script = "# warmup\n3 ball // cascade\n423 # tennis";
    const { routine, at } = routineOf(script);
    expect(at(routine.totalBeats).map(entry => entry.name)).toEqual(["3 ball", "423"]);
  });
});
