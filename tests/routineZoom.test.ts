import { describe, expect, it } from "vitest";
import { planRoutineZoom, routineZoomAt } from "../src/scene/routineZoom";

/** A routine of ten-second lines that need these distances, their last throws caught two seconds after each. */
const lines = (...distances: number[]) => distances.map((distance, index) => ({
  start: index * 20, end: index * 20 + 20, secondsPerBeat: 0.5, lastCatch: index * 20 + 24, distance,
}));

describe("a routine's zoom", () => {
  it("stands close, and goes out for a much taller line until its last throw is caught", () => {
    const zoom = planRoutineZoom(lines(8, 8.5, 8, 15, 8, 8));
    expect(zoom.usual).toBe(1);
    expect(zoom.wide).toEqual([{ from: 30, to: 42, line: 3 }]);
    expect(routineZoomAt(zoom, 50).amount).toBe(0);
    // Out by the line's first beat, still out as its last throw lands, then back.
    expect(routineZoomAt(zoom, 58.6).amount).toBeCloseTo(0.5, 1);
    expect(routineZoomAt(zoom, 60)).toEqual({ line: 3, amount: 1 });
    expect(routineZoomAt(zoom, 84)).toEqual({ line: 3, amount: 1 });
    expect(routineZoomAt(zoom, 87).amount).toBe(0);
  });

  it("stays where it is when the lines are much the same height", () => {
    expect(planRoutineZoom(lines(8, 9, 8, 8.5, 9, 8)).wide).toEqual([]);
    expect(planRoutineZoom(lines(8, 9, 8, 8.5, 9, 8)).usual).toBe(1);
  });

  it("stays out between two tall lines with only a moment between them", () => {
    const [first, second, short, ...rest] = lines(8, 15, 8, 15, 8, 8, 8, 8);
    const shift = 12;
    const zoom = planRoutineZoom([first, second, { ...short, end: short.end - shift, lastCatch: short.lastCatch - shift },
      ...rest.map(line => ({ ...line, start: line.start - shift, end: line.end - shift, lastCatch: line.lastCatch - shift }))]);
    expect(zoom.wide).toHaveLength(1);
  });

  it("opens and ends on the wide shot where the tall line is first or last", () => {
    expect(planRoutineZoom(lines(15, 8, 8, 8, 8)).wide[0].from).toBe(-Infinity);
    expect(planRoutineZoom(lines(8, 8, 8, 8, 15)).wide[0].to).toBe(Infinity);
  });

  it("holds one fit where nearly every line is tall", () => {
    const zoom = planRoutineZoom(lines(15, 15, 8, 15, 15, 8, 15));
    expect(zoom.wide).toEqual([]);
    expect(zoom.usual).toBe(0);
  });
});
