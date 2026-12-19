import { describe, expect, it } from "vitest";
import { buildTransitionRoutine } from "../src/core/buildTransitionRoutine";
import { parseSiteswap } from "../src/core/parseSiteswap";

describe("buildTransitionRoutine", () => {
  it("connects a five-ball cascade to 645 and back without collisions", () => {
    const routine = buildTransitionRoutine(parseSiteswap("645"), {
      targetCycles: 3,
      durationBeats: 80,
    });
    expect(routine.schedule.ballCount).toBe(5);
    const targetThrows = routine.schedule.events
      .filter(
        (event) =>
          event.beat >= routine.targetStartBeat &&
          event.beat < routine.targetEndBeat,
      )
      .map((event) => event.value);
    expect(targetThrows).toEqual(
      Array.from({ length: 3 }, () => routine.targetValues).flat(),
    );
    for (const events of routine.schedule.eventsByBall.values()) {
      for (let index = 0; index < events.length - 1; index += 1) {
        expect(events[index].catchBeat).toBe(events[index + 1].beat);
      }
    }
    const afterRoutine = routine.schedule.events
      .filter((event) => event.beat >= routine.targetEndBeat + routine.connectionOut.length)
      .slice(0, 8);
    expect(afterRoutine.every((event) => event.value === 5)).toBe(true);
  });

  it.each(["(4,4)", "(4x,4x)", "(6x,4)*", "(6,2)", "(6,4)", "(6,6)", "(8x,6)*"])("connects synchronous %s and returns without changing ball identity", (source) => {
    const routine = buildTransitionRoutine(parseSiteswap(source), { targetCycles: 3, durationBeats: 100 });
    const slots = new Set<string>();
    for (const event of routine.schedule.events) {
      const key = event.catchBeat + ":" + event.destinationHand;
      expect(slots.has(key)).toBe(false);
      slots.add(key);
    }
    for (const events of routine.schedule.eventsByBall.values()) {
      for (let i = 0; i < events.length - 1; i++) {
        expect(events[i].catchBeat).toBe(events[i + 1].beat);
        expect(events[i].destinationHand).toBe(events[i + 1].sourceHand);
        expect(events[i].nextCross).toBe(events[i + 1].cross);
      }
    }
    const target = routine.schedule.events.filter(e => e.beat >= routine.targetStartBeat && e.beat < routine.targetEndBeat);
    expect(target.map(e => e.value)).toEqual(Array.from({ length: 3 }, () => parseSiteswap(source).synchronousPairs!.flatMap(p => [p.right.value, p.left.value])).flat());
    const base = parseSiteswap(routine.baselineSource!);
    const after = routine.schedule.events.filter(e => e.beat >= routine.targetEndBeat + routine.connectionOut.length).slice(0, base.values.length);
    expect(after.map(e => e.value)).toEqual(base.synchronousPairs!.flatMap(p => [p.right.value, p.left.value]));
  });

  it.each(["5", "645", "744", "753", "8444", "97531"])(
    "builds a legal five-ball cascade routine for %s",
    (source) => {
      const routine = buildTransitionRoutine(parseSiteswap(source), {
        targetCycles: 2,
        durationBeats: 96,
      });
      expect(routine.schedule.ballCount).toBe(5);
      expect(routine.schedule.events.length).toBeGreaterThan(90);
    },
  );
});
