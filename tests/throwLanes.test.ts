import { afterEach, describe, expect, it } from "vitest";
import { turnPresetsForBallCount } from "../src/core/buildFiveUp360";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { buildSchedule } from "../src/core/buildSchedule";
import { insertTurn } from "../src/core/insertTurn";
import { patternCatchWidthCm } from "../src/core/patternCatchWidth";
import { CHECKED_COMPETENCES, patternFit, withoutOverrides } from "../src/core/patternFit";
import { settleThrowLanes, stampThrowOverrides, WHOLE_RUN_BEATS } from "../src/core/throwLanes";
import { parseSiteswapWithOverrides } from "../src/core/throwOverrides";
import type { ParsedSiteswap, Schedule } from "../src/core/types";
import { findFlightCollision, separateStyleSwitch } from "../src/simulation/collisions";
import { findBodyClash } from "../src/simulation/propShapes";
import { defaultTempoForPattern } from "../src/simulation/defaultTempo";
import { eventAtBeat, eventCatchPosition, eventReleasePosition, isBallInHand, isHoldEvent, refreshNextStyles, sampleThrow, setLiveFit, setPropType, styleNewThrows, USUAL_FIT } from "../src/simulation/trajectory";

type Prop = "ball" | "club" | "ring";

afterEach(() => {
  setPropType("ball");
  setLiveFit(USUAL_FIT);
});

/** Settles a pattern the way the page does, and gives back its tempo. */
function settle(pattern: ParsedSiteswap, prop: Prop): { clear: boolean; secondsPerBeat: number } {
  setPropType(prop);
  const plain = withoutOverrides(pattern);
  setLiveFit(patternFit(plain, { ...USUAL_FIT, catchWidth: patternCatchWidthCm(plain, prop) / 100 }).fit);
  const secondsPerBeat = 60 / defaultTempoForPattern(pattern);
  return { clear: settleThrowLanes(pattern, CHECKED_COMPETENCES, secondsPerBeat, "standard"), secondsPerBeat };
}

/** The first beat a pattern collides on in a whole run, if it does. */
function dropBeat(pattern: ParsedSiteswap, secondsPerBeat: number): number | undefined {
  return findFlightCollision(runOf(pattern, WHOLE_RUN_BEATS + 20), 0, WHOLE_RUN_BEATS, secondsPerBeat, false)?.beat;
}

/** A run of a pattern in the standard style, at 95 %. */
function runOf(pattern: ParsedSiteswap, durationBeats: number): Schedule {
  const schedule = buildSchedule(pattern, { durationBeats });
  let throwIndex = 0;
  for (const event of schedule.events) {
    event.competence = 0.95;
    event.patternBallCount = schedule.ballCount;
    event.style ??= "standard";
    if (!isHoldEvent(event) && event.beat >= 0) event.throwIndex = throwIndex++;
  }
  refreshNextStyles(schedule.eventsByBall);
  return schedule;
}

const LINES = [
  "867 (8 column)", "867 (8 reverse)", "867 (8 normal, 7 reverse)", "867 (7 reverse)", "867 (6 column)", "867 (8 column, 7 reverse)", "978 (8 column)",
  "978 (9 reverse)", "966 (6 column)", "885 (5 reverse)", "756 (7 reverse)", "744 (4 column)", "645 (5 reverse)",
  "8 (8 column)", "97531 (9 reverse)", "b97531 (b reverse, 5 reverse)", "678912345 (9 reverse)", "a89 (#1 column, 9 normal)",
  "867 (8 backcross)", "978 (8 overhead, 7 reverse)", "(8x,6)* (6 column)",
];

describe("throws with settings of their own", () => {
  it.each((["ball", "club", "ring"] as const).flatMap(prop => LINES.map(line => ({ prop, line }))))(
    "juggles $line clear with $prop props for a whole run at 95 %", ({ prop, line }) => {
      const pattern = parseSiteswapWithOverrides(line);
      const { clear, secondsPerBeat } = settle(pattern, prop);
      expect(clear).toBe(true);
      expect(dropBeat(pattern, secondsPerBeat)).toBeUndefined();
    });

  it.each((["ball", "club", "ring"] as const).flatMap(prop => ["7571", "a8", "a6", "960", "(a,8)"].map(siteswap => ({ prop, siteswap }))))(
    "juggles plain $siteswap clear with $prop props, which its usual paths do not", ({ prop, siteswap }) => {
      const pattern = parseSiteswapWithOverrides(siteswap);
      const { clear, secondsPerBeat } = settle(pattern, prop);
      expect(clear).toBe(true);
      expect(dropBeat({ ...pattern, throwLanes: undefined }, secondsPerBeat)).toBeDefined();
      expect(dropBeat(pattern, secondsPerBeat)).toBeUndefined();
    });

  it.each(["3", "5", "7", "441", "531", "645", "744", "867", "97531", "b97531", "(6x,4)*"])("leaves plain %s exactly as it was", siteswap => {
    const pattern = parseSiteswapWithOverrides(siteswap);
    expect(settle(pattern, "club").clear).toBe(true);
    expect(pattern.throwLanes).toBeUndefined();
  });

  it.each(["a8", "a6", "8", "978", "978 (8 column)", "5 (5 reverse)", "7 (7 reverse)"])("turns in the middle of %s without a drop", line => {
    const pattern = parseSiteswapWithOverrides(line);
    const { secondsPerBeat } = settle(pattern, "ball");
    const count = pattern.values.reduce((sum, value) => sum + value, 0) / pattern.values.length;
    for (const { id } of turnPresetsForBallCount(count)) {
      const running = insertTurn(runOf(pattern, 300), id, 20.3, 60 / secondsPerBeat);
      styleNewThrows(running.events, "standard");
      refreshNextStyles(running.eventsByBall);
      const landed = Math.max(...running.turns!.map(turn => turn.resumeBeat)) + 20;
      separateStyleSwitch(running, 20.3, secondsPerBeat, false, landed - 20.3);
      expect(findFlightCollision(running, 20.3, 250, secondsPerBeat, false), id).toBeUndefined();
    }
  });

  it.each(LINES.slice(0, 8))("changes a run to %s without moving a prop in the air or a drop", line => {
    const pattern = parseSiteswapWithOverrides(line);
    const { secondsPerBeat } = settle(pattern, "club");
    for (const beat of [30.1, 31.4, 33.7]) {
      const running = runOf(withoutOverrides(pattern), 200);
      const flying = () => [...running.eventsByBall.values()]
        .map(events => eventAtBeat(events, beat)!)
        .filter(event => !isBallInHand(event, beat))
        .map(event => sampleThrow(event, beat, secondsPerBeat).toArray());
      const before = flying();
      expect(before.length).toBeGreaterThan(0);
      stampThrowOverrides(running, pattern, "standard", beat);
      separateStyleSwitch(running, beat, secondsPerBeat);
      expect(flying()).toEqual(before);
      expect(findFlightCollision(running, beat, 180, secondsPerBeat, false)).toBeUndefined();
    }
  });

  it.each((["ball", "club", "ring"] as const).flatMap(prop => ["867 (8 column)", "978 (8 column)", "7786 (8 column)"].map(line => ({ prop, line }))))(
    "sends the 8s of $line past each other side by side with $prop props, and still outside", ({ prop, line }) => {
      const pattern = parseSiteswapWithOverrides(line);
      const { clear, secondsPerBeat } = settle(pattern, prop);
      expect(clear).toBe(true);
      expect(pattern.throwLanes?.circling).toBe(false);
      const running = runOf(pattern, 120);
      const normal = Math.abs(eventCatchPosition(buildSchedule(parseSiteswapWithOverrides("8"), { durationBeats: 20 }).events[0]).x);
      const column = running.events.filter(event => event.outside);
      expect(column.length).toBeGreaterThan(5);
      for (const event of column) {
        const up = Math.abs(eventReleasePosition(event).x), down = Math.abs(eventCatchPosition(event).x);
        expect(up - down).toBeGreaterThan(0.12);
        expect(up - down).toBeLessThan(0.25);
        expect(down).toBeGreaterThan(normal - 0.1);
      }
      if (prop !== "ball") expect(findBodyClash(running, 0, 100, secondsPerBeat, prop)).toBeUndefined();
    });

  it("keeps a column straight when a hand has only one of its throws in the air", () => {
    const pattern = parseSiteswapWithOverrides("645 (6 column)");
    expect(settle(pattern, "ball").clear).toBe(true);
    expect(pattern.throwLanes).toBeUndefined();
    const six = runOf(pattern, 60).events.find(event => event.outside)!;
    expect(eventCatchPosition(six).x).toBeCloseTo(eventReleasePosition(six).x, 6);
  });

  it("catches a reverse throw on the inside, whatever is thrown next", () => {
    const five = runOf(parseSiteswapWithOverrides("645 (5 reverse)"), 60).events.find(event => event.value === 5)!;
    expect(Math.abs(eventCatchPosition(five).x)).toBeLessThan(Math.abs(eventReleasePosition(five).x) / 2);
  });

  it.each(["645 (5 reverse)", "867 (8 reverse)", "867 (8 normal)", "753", "97531", "645"])("keeps clubs from going through each other in %s", line => {
    const pattern = parseSiteswapWithOverrides(line);
    const { secondsPerBeat } = settle(pattern, "club");
    expect(findBodyClash(runOf(pattern, 120), 0, 100, secondsPerBeat, "club")).toBeUndefined();
  });

  it("has columns circle when no straight layout is clear", () => {
    const pattern = parseSiteswapWithOverrides("a8 (a column)");
    expect(settle(pattern, "club").clear).toBe(true);
    expect(pattern.throwLanes?.circling).toBe(true);
  });

  it("leaves a pattern alone when its own paths are clear", () => {
    const pattern = parseSiteswapWithOverrides("645 (6 normal single)");
    expect(settle(pattern, "club").clear).toBe(true);
    expect(pattern.throwLanes).toBeUndefined();
  });

  it.each(["7\n867 (8 column)", "(8x,6)*\n867 (8 column)", "(8x,6)* (6 column)\n867 (7 reverse)",
    "867 (8 column)\n867 (8 column)"])("keeps a routine clear: %j", lines => {
    const { schedule, regions, totalBeats } = buildRoutineScript(`7 ball\n${lines}\n7`);
    for (const event of schedule.events) event.competence = 0.95;
    for (const { startBeat, endBeat, tempo } of regions) {
      expect(findFlightCollision(schedule, startBeat, Math.min(endBeat, totalBeats), 60 / tempo, false)).toBeUndefined();
    }
  });

  it("keeps the throws of one line clear of the next one's", () => {
    const { schedule, regions, totalBeats } = buildRoutineScript("8 ball\n(8,8)\n978 (8 column)\n978 (8 column)\n8");
    for (const event of schedule.events) event.competence = event.perfect ? 1 : 0.95;
    for (const { startBeat, endBeat, tempo } of regions) {
      expect(findFlightCollision(schedule, startBeat, Math.min(endBeat, totalBeats), 60 / tempo, false)).toBeUndefined();
    }
  });

  it("keeps a throw's style and spins in a routine with a synchronous line", () => {
    const { schedule } = buildRoutineScript("5 club\n(6x,4)* (6x double)\n645 (5 backcross, 4 single)\n5");
    const styled = schedule.events.filter(event => event.customStyle);
    expect(styled.length).toBeGreaterThan(2);
    expect(styled.every(event => event.value === 5 && event.style === "backcross")).toBe(true);
    expect(schedule.events.filter(event => event.cross && event.value === 6 && event.spin === 2).length).toBeGreaterThan(2);
    expect(schedule.events.filter(event => event.value === 4 && event.spin === 1).length).toBeGreaterThan(2);
  });
});
