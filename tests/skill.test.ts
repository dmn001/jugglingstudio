import { beforeAll, describe, expect, it } from "vitest";
import { buildSchedule } from "../src/core/buildSchedule";
import { insertTurn } from "../src/core/insertTurn";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { patternCatchWidthCm } from "../src/core/patternCatchWidth";
import { scheduledTurnStands } from "../src/core/buildFiveUp360";
import type { Schedule } from "../src/core/types";
import { findFlightCollision } from "../src/simulation/collisions";
import { isMissedCatch } from "../src/simulation/drops";
import { clearWobble, planWobble, skillLevelFor, wobbleLean } from "../src/simulation/skill";
import {
  ballEventVelocity, catchMissDistance, predictedCatchPosition, eventCatchPosition, setCatchWidth, setPropType, throwContactBeat,
} from "../src/simulation/trajectory";

const SPB = 0.3;

function scheduleFor(source: string, competence: number, beats = 220): Schedule {
  const pattern = parseSiteswap(source);
  setPropType("ball");
  setCatchWidth(patternCatchWidthCm(pattern, "ball") / 100);
  const schedule = buildSchedule(pattern, { durationBeats: beats });
  for (const event of schedule.events) {
    event.patternBallCount = schedule.ballCount;
    event.competence = competence;
  }
  return schedule;
}

const errorSize = (error: { x: number; y: number; z: number }) => Math.hypot(error.x, error.y, error.z);

/** Seconds until the first drop, over a number of attempts, shortest first. */
function runLengths(source: string, competence: number, attempts: number): number[] {
  return Array.from({ length: attempts }, (_, run) => {
    const schedule = scheduleFor(source, competence);
    planWobble(schedule, competence, -Infinity, run);
    const missed = Math.min(200, ...schedule.events.filter(isMissedCatch).map(throwContactBeat));
    return (findFlightCollision(schedule, 0, missed, SPB, false)?.beat ?? missed) * SPB;
  }).sort((a, b) => a - b);
}

describe("skill levels", () => {
  beforeAll(() => setPropType("ball"));

  it("names each level, and puts an older number with the level nearest to it", () => {
    expect([100, 95, 75, 50, 25].map(percent => skillLevelFor(percent).name))
      .toEqual(["Perfect", "Solid", "Average", "Shaky", "Beginner"]);
    expect([99, 94, 80, 40, 0].map(percent => skillLevelFor(percent).name))
      .toEqual(["Solid", "Average", "Average", "Shaky", "Beginner"]);
  });

  it.each([0.95, 0.99, 1])("changes nothing on any throw at %s", competence => {
    const planned = scheduleFor("531", competence);
    planWobble(planned, competence, -Infinity, 3);
    expect(planned.events).toEqual(scheduleFor("531", competence).events);
  });

  it("plans the same run every time, and a different one for the next attempt", () => {
    const errors = (run: number) => {
      const schedule = scheduleFor("5", 0.75);
      planWobble(schedule, 0.75, -Infinity, run);
      return schedule.events.map(event => event.landingError);
    };
    expect(errors(0)).toEqual(errors(0));
    expect(errors(1)).not.toEqual(errors(0));
  });

  it("plans the rest of a run as before when it is planned again part way through", () => {
    const schedule = scheduleFor("3", 0.75);
    planWobble(schedule, 0.75, -Infinity, 0);
    const before = structuredClone(schedule.events);
    clearWobble(schedule, 40);
    planWobble(schedule, 0.75, 40, 0);
    expect(schedule.events).toEqual(before);
  });

  it("lands each throw where its error says, with the hand there to catch it", () => {
    const schedule = scheduleFor("3", 0.75);
    planWobble(schedule, 0.75, -Infinity, 0);
    const strays = schedule.events.filter(event => event.landingError && errorSize(event.landingError) > 0.18);
    expect(strays.length).toBeGreaterThan(5);
    for (const event of strays.filter(stray => !stray.missed)) {
      const off = predictedCatchPosition(event, SPB).sub(eventCatchPosition(event));
      expect(off.x).toBeCloseTo(event.landingError!.x, 6);
      expect(off.y).toBeCloseTo(event.landingError!.y, 6);
      expect(catchMissDistance(event, SPB)).toBeLessThan(1e-6);
    }
  });

  it("turns a stray with a juggler who faces the other way", () => {
    const schedule = scheduleFor("3", 0.75);
    planWobble(schedule, 0.75, -Infinity, 0);
    const event = schedule.events.find(({ landingError }) => landingError && errorSize(landingError) > 0.18)!;
    const turned = { ...event, yaw: Math.PI, catchYaw: Math.PI };
    const ahead = ballEventVelocity(event, SPB, false), behind = ballEventVelocity(turned, SPB, false);
    expect(behind.x).toBeCloseTo(-ahead.x, 6);
    expect(behind.z).toBeCloseTo(-ahead.z, 6);
  });

  it("keeps an average juggler going, and drops sooner with less skill and more props", () => {
    const middle = (source: string, competence: number) => runLengths(source, competence, 9)[4];
    expect(middle("3", 0.75)).toBe(60);
    expect(middle("5", 0.75)).toBe(60);
    expect(middle("7", 0.75)).toBeLessThan(60);
    const shaky = middle("5", 0.5);
    expect(shaky).toBeGreaterThan(4);
    expect(shaky).toBeLessThan(25);
    expect(middle("5", 0.25)).toBeLessThan(5);
  });

  it("leaves turns and the other styles on the older error model", () => {
    const turn = insertTurn(scheduleFor("5", 0.75), "5b-5up-360", 40, 200);
    planWobble(turn, 0.75, -Infinity, 0);
    const [stand] = scheduledTurnStands(turn);
    const during = turn.events.filter(event => event.catchBeat > stand.startBeat && event.beat < stand.endBeat);
    expect(during.length).toBeGreaterThan(4);
    expect(during.every(event => event.landingError === undefined)).toBe(true);
    const backcross = scheduleFor("3", 0.75);
    for (const event of backcross.events) event.style = "backcross";
    planWobble(backcross, 0.75, -Infinity, 0);
    expect(backcross.events.every(event => event.landingError === undefined)).toBe(true);
  });

  it("leans the body after a wide throw and stands it up again without a jerk", () => {
    const schedule = scheduleFor("3", 0.75);
    expect(wobbleLean(schedule.events, 20)).toEqual({ side: 0, forward: 0 });
    planWobble(schedule, 0.75, -Infinity, 0);
    let furthest = 0, last = wobbleLean(schedule.events, 6);
    for (let beat = 6.05; beat < 100; beat += 0.05) {
      const lean = wobbleLean(schedule.events, beat);
      furthest = Math.max(furthest, Math.abs(lean.side));
      expect(Math.abs(lean.side - last.side)).toBeLessThan(0.05);
      last = lean;
    }
    expect(furthest).toBeGreaterThan(0.1);
  });
});
