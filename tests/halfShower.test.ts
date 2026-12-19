import { afterEach, describe, expect, it } from "vitest";
import { buildSchedule } from "../src/core/buildSchedule";
import { buildTransitionRoutine } from "../src/core/buildTransitionRoutine";
import { buildChainedSchedule } from "../src/core/buildChainedSchedule";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { findFlightCollision } from "../src/simulation/collisions";
import { defaultTempoForSiteswap } from "../src/simulation/defaultTempo";
import { eventCatchPosition, eventReleasePosition, releasePosition, sampleThrow, setPropType, throwContactBeat, throwReleaseBeat } from "../src/simulation/trajectory";

afterEach(() => setPropType("ball"));

describe("half-shower paths", () => {
  it.each(["53", "73", "75", "93", "95", "97", "37", "7373"])("routes %s high throws outside the low return", source => {
    const pattern = parseSiteswap(source);
    const schedule = buildSchedule(pattern, { durationBeats: 48 });
    const high = Math.max(...pattern.values);
    const highThrow = schedule.events.find(event => event.value === high && event.beat >= 0)!;
    const lowThrow = schedule.events.find(event => event.value !== high && event.beat >= 0)!;
    expect(Math.abs(eventReleasePosition(highThrow).x))
      .toBeGreaterThan(Math.abs(releasePosition(highThrow.sourceHand).x) + 0.15);
    expect(Math.abs(eventCatchPosition(lowThrow).x))
      .toBeLessThan(Math.abs(eventCatchPosition(highThrow).x) - 0.15);
    for (const event of schedule.events) event.competence = 1;
    expect(findFlightCollision(schedule, 0, 40, 60 / defaultTempoForSiteswap(pattern.values), false))
      .toBeUndefined();
  });
});

it.each(["ball", "club", "ring"] as const)("keeps a precise cold-start 73 collision-free with %s props", prop => {
  setPropType(prop);
  const pattern = parseSiteswap("73");
  const schedule = buildSchedule(pattern, { coldStart: true, durationBeats: 48 });
  for (const event of schedule.events) {
    event.competence = 1;
    event.patternBallCount = schedule.ballCount;
  }
  expect(findFlightCollision(schedule, 0, 40, 60 / defaultTempoForSiteswap(pattern.values), false))
    .toBeUndefined();
});

it("preserves automatic paths when standard style is selected and honors explicit styles", () => {
  const event = buildSchedule(parseSiteswap("73")).events.find(event => event.value === 7)!;
  expect(eventReleasePosition({ ...event, style: "standard" }).distanceTo(eventReleasePosition(event)))
    .toBe(0);
  expect(eventReleasePosition({ ...event, style: "backcross" }).z).toBeLessThan(-0.2);
  expect(eventReleasePosition({ ...event, style: "overhead" }).y).toBeGreaterThan(1.55);
});

it.each(["3", "5", "531", "51", "(6x,4)*"])("keeps %s on its existing paths", source => {
  const schedule = buildSchedule(parseSiteswap(source));
  expect(schedule.events.some(event => event.outside)).toBe(false);
});

it("links half-shower catch paths across routine and chained boundaries", () => {
  const routine = buildTransitionRoutine(parseSiteswap("73"), { targetCycles: 4, durationBeats: 64 });
  expect(routine.schedule.events.some(event => event.outside)).toBe(true);
  expect(routine.schedule.events.filter(event => event.outside)
    .every(event => event.beat >= routine.targetStartBeat && event.beat < routine.targetEndBeat)).toBe(true);
  const chain = buildChainedSchedule([parseSiteswap("5"), parseSiteswap("73")]);
  for (const schedule of [routine.schedule, chain]) {
    for (const events of schedule.eventsByBall.values()) {
      for (let i = 0; i < events.length - 1; i++) {
        expect(events[i].nextOutside).toBe(events[i + 1].outside ?? false);
      }
    }
  }
});

it("keeps outside throws ballistic and carries continuously into the next throw", () => {
  const schedule = buildSchedule(parseSiteswap("73"), { durationBeats: 48 });
  for (const event of schedule.events) event.competence = 1;
  const spb = 60 / defaultTempoForSiteswap([7, 3]);
  for (const events of schedule.eventsByBall.values()) {
    for (let i = 0; i < events.length - 1; i++) {
      const event = events[i], next = events[i + 1];
      if (event.beat < 0 || event.beat > 12) continue;
      const mid = (throwReleaseBeat(event) + throwContactBeat(event)) / 2;
      const dt = 0.001;
      const a = sampleThrow(event, mid - dt / spb, spb);
      const b = sampleThrow(event, mid, spb);
      const c = sampleThrow(event, mid + dt / spb, spb);
      expect((a.y - 2 * b.y + c.y) / (dt * dt)).toBeCloseTo(-9.81, 5);
      expect(sampleThrow(event, throwReleaseBeat(next), spb)
        .distanceTo(eventReleasePosition(next))).toBeLessThan(1e-10);
    }
  }
});
