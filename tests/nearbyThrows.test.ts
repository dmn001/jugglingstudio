import { expect, it } from "vitest";
import { buildSchedule } from "../src/core/buildSchedule";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { throwsAround, throwsBetween } from "../src/simulation/trajectory";

const { events } = buildSchedule(parseSiteswap("645"), { durationBeats: 600 });

it("picks the throws made in a stretch of a long routine", () => {
  for (const [from, to] of [[-20, 3], [100, 140.5], [590, 700], [900, 950]]) {
    expect(throwsBetween(events, from, to)).toEqual(events.filter(event => event.beat >= from && event.beat <= to));
  }
});

it("keeps the throws on each side of a moment, the last one included once all are done", () => {
  for (const beat of [-10, 0, 250.3, 5000]) {
    const near = throwsAround(events, beat);
    expect(near.length).toBeLessThan(60);
    expect(near.find(event => event.beat >= beat)).toBe(events.find(event => event.beat >= beat));
    expect(near.findLast(event => event.beat < beat)).toBe(events.findLast(event => event.beat < beat));
  }
});
