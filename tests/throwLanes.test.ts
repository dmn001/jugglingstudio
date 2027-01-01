import { afterEach, describe, expect, it } from "vitest";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { buildSchedule } from "../src/core/buildSchedule";
import { patternCatchWidthCm } from "../src/core/patternCatchWidth";
import { CHECKED_COMPETENCES, patternFit, withoutOverrides } from "../src/core/patternFit";
import { settleThrowLanes, stampThrowOverrides, WHOLE_RUN_BEATS } from "../src/core/throwLanes";
import { parseSiteswapWithOverrides } from "../src/core/throwOverrides";
import type { ParsedSiteswap, Schedule } from "../src/core/types";
import { findFlightCollision, separateStyleSwitch } from "../src/simulation/collisions";
import { defaultTempoForPattern } from "../src/simulation/defaultTempo";
import { eventAtBeat, isBallInHand, isHoldEvent, refreshNextStyles, sampleThrow, setLiveFit, setPropType, USUAL_FIT } from "../src/simulation/trajectory";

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
  "867 (8 outside)", "867 (7 outside)", "867 (6 outside)", "867 (8 outside, 7 outside)", "978 (8 outside)",
  "978 (9 outside)", "966 (6 outside)", "885 (5 outside)", "756 (7 outside)", "744 (4 outside)", "645 (5 outside)",
  "8 (8 outside)", "97531 (9 outside)", "b97531 (b outside, 5 outside)", "678912345 (9 outside)", "a89 (#1 outside, 9 inside)",
  "867 (8 backcross)", "978 (8 overhead, 7 outside)", "(8x,6)* (6 outside)",
];

describe("throws with settings of their own", () => {
  it.each((["ball", "club", "ring"] as const).flatMap(prop => LINES.map(line => ({ prop, line }))))(
    "juggles $line clear with $prop props for a whole run at 95 %", ({ prop, line }) => {
      const pattern = parseSiteswapWithOverrides(line);
      const { clear, secondsPerBeat } = settle(pattern, prop);
      expect(clear).toBe(true);
      expect(findFlightCollision(runOf(pattern, WHOLE_RUN_BEATS + 20), 0, WHOLE_RUN_BEATS, secondsPerBeat, false)).toBeUndefined();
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

  it("leaves a pattern alone when its own paths are clear", () => {
    const pattern = parseSiteswapWithOverrides("645 (6 inside single)");
    expect(settle(pattern, "club").clear).toBe(true);
    expect(pattern.throwLanes).toBeUndefined();
  });

  it.each(["7\n867 (8 outside)", "(8x,6)*\n867 (8 outside)", "(8x,6)* (6 outside)\n867 (7 outside)"])("keeps a routine clear: %j", lines => {
    const { schedule, regions, totalBeats } = buildRoutineScript(`7 ball\n${lines}\n7`);
    for (const event of schedule.events) event.competence = 0.95;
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
