import { afterEach, describe, expect, it } from "vitest";
import { presetGroups } from "../src/core/presets";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { buildSchedule } from "../src/core/buildSchedule";
import { findFlightCollision } from "../src/simulation/collisions";
import { defaultTempoForSiteswap } from "../src/simulation/defaultTempo";
import { eventVelocity, isHoldEvent, setCatchWidth, setPropType } from "../src/simulation/trajectory";
import { patternCatchWidthCm } from "../src/core/patternCatchWidth";
import type { Schedule } from "../src/core/types";

afterEach(() => {
  setPropType("ball");
  setCatchWidth(0.65);
});

/** The annotations the renderer adds when it takes a schedule (see setSchedule). */
function asPlayed(schedule: Schedule, competence: number): void {
  let throwIndex = 0;
  for (const event of schedule.events) {
    event.competence = competence;
    event.patternBallCount = schedule.ballCount;
    if (!isHoldEvent(event) && event.beat >= 0) event.throwIndex = throwIndex++;
  }
}

/** How far each throw value rises above its release at the pattern's default tempo. */
function riseByValue(source: string): Map<number, number> {
  const pattern = parseSiteswap(source);
  const secondsPerBeat = 60 / defaultTempoForSiteswap(pattern.values);
  const schedule = buildSchedule(pattern, { durationBeats: 40 });
  asPlayed(schedule, 1);
  const rise = new Map<number, number>();
  for (const event of schedule.events) {
    if (isHoldEvent(event) || event.beat < 8 || !Number.isFinite(event.catchBeat)) continue;
    const up = Math.max(0, eventVelocity(event, secondsPerBeat, false).y);
    rise.set(event.value, Math.max(rise.get(event.value) ?? 0, up ** 2 / (2 * 9.81)));
  }
  return rise;
}

const presets = presetGroups.flatMap(group => group.patterns);

describe.each(["ball", "club", "ring"] as const)("pattern presets with %s props", prop => {
  it.each(presets)("plays %s without a collision at 100% and at the default 95%", source => {
    setPropType(prop);
    const pattern = parseSiteswap(source);
    // At the catch width the app loads it at: balls are caught closer in.
    setCatchWidth(patternCatchWidthCm(pattern, prop) / 100);
    const secondsPerBeat = 60 / defaultTempoForSiteswap(pattern.values);
    const schedule = buildSchedule(pattern, { durationBeats: 180 });
    for (const competence of [1, 0.95]) {
      asPlayed(schedule, competence);
      expect(findFlightCollision(schedule, 0, 160, secondsPerBeat, false), `${source} at ${competence}`)
        .toBeUndefined();
    }
  }, 60000);

  it.each(presets)("throws nothing in %s much higher than it goes in its own cascade", source => {
    // A throw's natural height is its height in its own cascade, and a pattern's tallest
    // throw may ride up to a fifth above it: 801's 8 used to climb near six metres, and
    // 645's 6s above the nine-ball cascade.
    setPropType(prop);
    for (const [value, rise] of riseByValue(source)) {
      if (value < 3) continue;
      const cascade = riseByValue(value.toString(36)).get(value)!;
      expect(rise, `${source}'s ${value}`).toBeLessThanOrEqual(cascade * 1.22 + 0.01);
    }
  });
});
