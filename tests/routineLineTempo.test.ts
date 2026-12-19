import { describe, expect, it } from "vitest";
import { buildRoutineScript } from "../src/core/buildRoutineScript";

describe("a routine's throws keep their line's tempo", () => {
  it("records each throw's line tempo, for a jump to put back", () => {
    // 744 runs faster than the 5-club lines around it, so its throws carry a tempo of their own.
    const result = buildRoutineScript("gym\nclub\n5\n744\n5\nstop");
    const tempos = new Set<number>();
    for (const region of result.regions) {
      for (const event of result.schedule.events) {
        if (event.beat < region.startBeat || event.beat >= region.endBeat) continue;
        expect(event.lineSecondsPerBeat).toBeCloseTo(60 / region.tempo, 9);
        expect(event.secondsPerBeat).toBe(event.lineSecondsPerBeat);
        tempos.add(region.tempo);
      }
    }
    expect(tempos.size).toBeGreaterThan(1);
  });
});
