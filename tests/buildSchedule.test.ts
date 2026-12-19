import { describe, expect, it } from "vitest";
import { buildChainedSchedule } from "../src/core/buildChainedSchedule";
import { buildSchedule, handAtBeat } from "../src/core/buildSchedule";
import { parseSiteswap } from "../src/core/parseSiteswap";

describe("buildSchedule", () => {
  it("maintains three physical balls in a cascade", () => {
    const schedule = buildSchedule(parseSiteswap("3"), { durationBeats: 24 });
    expect(schedule.ballCount).toBe(3);
    expect(schedule.eventsByBall.size).toBe(3);
    for (const events of schedule.eventsByBall.values()) {
      expect(events.length).toBeGreaterThan(2);
    }
  });

  it("routes odd throws across and even throws to the same hand", () => {
    const schedule = buildSchedule(parseSiteswap("423"), { durationBeats: 24 });
    const events = schedule.events.filter((event) => event.beat >= 0);
    for (const event of events) {
      expect(event.sourceHand).toBe(handAtBeat(event.beat));
      expect(event.destinationHand).toBe(handAtBeat(event.catchBeat));
      expect(event.destinationHand === event.sourceHand).toBe(event.value % 2 === 0);
    }
  });

  it("links each ball's catch directly to its next throw", () => {
    const schedule = buildSchedule(parseSiteswap("531"), { durationBeats: 48 });
    for (const events of schedule.eventsByBall.values()) {
      const visibleEvents = events.filter((event) => event.beat >= 0);
      for (let index = 0; index < visibleEvents.length - 1; index += 1) {
        expect(visibleEvents[index].catchBeat).toBe(visibleEvents[index + 1].beat);
        expect(visibleEvents[index].nextValue).toBe(
          visibleEvents[index + 1].value,
        );
      }
    }
  });

  it("builds a finite run from visible initial holds to terminal holds", () => {
    const schedule = buildSchedule(parseSiteswap("3"), {
      warmupBeats: 0,
      throwsCount: 10,
    });
    expect(schedule.events).toHaveLength(10);
    expect(schedule.events[0].beat).toBe(4);
    for (const events of schedule.eventsByBall.values()) {
      expect(events[0].value).toBe(2);
      expect(events[0].beat).toBe(0);
      expect(events[0].catchBeat).toBe(events[1].beat);
      const terminal = events.at(-1)!;
      expect(terminal.value).toBe(2);
      expect(terminal.catchBeat).toBe(Infinity);
      expect(events.at(-2)!.catchBeat).toBe(terminal.beat);
    }
  });

  it("puts the extra cold-start ball in the right hand", () => {
    const schedule = buildSchedule(parseSiteswap("5"), {
      warmupBeats: 0,
      throwsCount: 10,
    });
    const initialHolds = [...schedule.eventsByBall.values()].map(
      (events) => events[0],
    );
    expect(initialHolds.filter((event) => event.sourceHand === "right")).toHaveLength(3);
    expect(initialHolds.filter((event) => event.sourceHand === "left")).toHaveLength(2);
  });

  it("runs a complete nine-ball cold start and collect", () => {
    const schedule = buildSchedule(parseSiteswap("9"), {
      warmupBeats: 0,
      throwsCount: 18,
    });
    const initialHolds = [...schedule.eventsByBall.values()].map(
      (events) => events[0],
    );
    expect(schedule.ballCount).toBe(9);
    expect(schedule.events).toHaveLength(18);
    expect(initialHolds.filter((event) => event.sourceHand === "right")).toHaveLength(5);
    expect(initialHolds.filter((event) => event.sourceHand === "left")).toHaveLength(4);
    for (const events of schedule.eventsByBall.values()) {
      expect(events[0].value).toBe(2);
      expect(events.at(-1)!.value).toBe(2);
      expect(events.at(-1)!.catchBeat).toBe(Infinity);
    }
  });

  it("supports a cold start without scheduling a collection", () => {
    const schedule = buildSchedule(parseSiteswap("7"), {
      coldStart: true,
      durationBeats: 64,
    });
    expect(schedule.ballCount).toBe(7);
    for (const events of schedule.eventsByBall.values()) {
      expect(events[0].value).toBe(2);
      expect(events[0].beat).toBe(0);
      expect(events[1].value).toBe(7);
      expect(events.at(-1)!.value).toBe(7);
    }
  });

  it("schedules simultaneous throws independently for both hands", () => {
    const schedule = buildSchedule(parseSiteswap("(6x,4)*"), {
      durationBeats: 32,
    });
    const throwsAtZero = schedule.events.filter((event) => event.beat === 0);
    expect(schedule.ballCount).toBe(5);
    expect(throwsAtZero).toHaveLength(2);
    expect(throwsAtZero.find((event) => event.sourceHand === "right")).toMatchObject({
      value: 4,
      destinationHand: "right",
    });
    expect(throwsAtZero.find((event) => event.sourceHand === "left")).toMatchObject({
      value: 6,
      destinationHand: "right",
    });
    for (const events of schedule.eventsByBall.values()) {
      for (let index = 0; index < events.length - 1; index += 1) {
        expect(events[index].catchBeat).toBe(events[index + 1].beat);
      }
    }
  });

  it("keeps all synchronous presets linked in continuous and collect modes", () => {
    for (const source of ["(4,4)", "(4,2x)*", "(6x,4)*", "(6,6)", "(8x,6)*"]) {
      for (const options of [
        { durationBeats: 40 },
        { coldStart: true, durationBeats: 40 },
        { throwsCount: 20 },
      ]) {
        const schedule = buildSchedule(parseSiteswap(source), options);
        expect(schedule.events.length).toBeGreaterThan(0);
        for (const events of schedule.eventsByBall.values()) {
          for (let index = 0; index < events.length - 1; index += 1) {
            expect(events[index].catchBeat).toBe(events[index + 1].beat);
          }
        }
      }
    }
  });

  it("puts the extra synchronous five-ball start in the viewer-right hand", () => {
    const schedule = buildSchedule(parseSiteswap("(6x,4)*"), {
      throwsCount: 10,
    });
    const initialHolds = [...schedule.eventsByBall.values()].map(
      (events) => events[0],
    );
    expect(initialHolds.filter((event) => event.sourceHand === "left")).toHaveLength(3);
    expect(initialHolds.filter((event) => event.sourceHand === "right")).toHaveLength(2);
    expect(schedule.events).toHaveLength(10);
    for (const events of schedule.eventsByBall.values()) {
      expect(events.at(-1)).toMatchObject({ value: 2, catchBeat: Infinity });
    }
  });

  it("keeps every prop in its landing hand across chained patterns", () => {
    for (const sequence of [["3", "441"], ["51", "441"], ["(6x,4)*", "5"]]) {
      const schedule = buildChainedSchedule(sequence.map(parseSiteswap), { cyclesPerPattern: 4 });
      for (const [ballId, events] of schedule.eventsByBall) {
        for (let i = 0; i < events.length - 1; i++) {
          expect(
            events[i].destinationHand,
            `${sequence.join(", ")} ball ${ballId} beat ${events[i].catchBeat}->${events[i + 1].beat}`,
          ).toBe(events[i + 1].sourceHand);
        }
      }
    }
  });
});
