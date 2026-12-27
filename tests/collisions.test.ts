import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildSchedule } from "../src/core/buildSchedule";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { collisionVelocities, findFlightCollision, sweptSphereContact } from "../src/simulation/collisions";
import { defaultTempoForSiteswap } from "../src/simulation/defaultTempo";
import { patternScale, setPatternScale } from "../src/simulation/trajectory";

const v = (x: number, y = 0, z = 0) => new THREE.Vector3(x, y, z);
describe("physical ball collisions", () => {
  it("detects a collision between frames without treating a close pass as contact", () => {
    expect(sweptSphereContact(v(-1), v(1), v(1), v(-1))).toBeCloseTo(0.484125);
    expect(sweptSphereContact(v(-1), v(1), v(1, 0.07), v(-1, 0.07))).toBeUndefined();
  });
  it("conserves momentum and loses energy at a soft impact", () => {
    const response = collisionVelocities(v(2), v(-1), v(1));
    expect(response.a.clone().add(response.b).x).toBeCloseTo(1);
    expect(response.a.lengthSq() + response.b.lengthSq()).toBeLessThan(5);
    expect(response.b.x).toBeGreaterThan(response.a.x);
  });
  it.each(["3", "5", "7", "9", "(4x,4x)", "(6x,4)*"])("keeps a precise %s pattern collision-free", source => {
    const pattern = parseSiteswap(source);
    const schedule = buildSchedule(pattern, { durationBeats: 32 });
    for (const event of schedule.events) event.competence = 1;
    expect(findFlightCollision(schedule, 0, 24, 60 / defaultTempoForSiteswap(pattern.values), false)).toBeUndefined();
  });
  it("does not collide held balls", () => {
    const schedule = buildSchedule(parseSiteswap("2"), { durationBeats: 12 });
    expect(findFlightCollision(schedule, 0, 10, 0.5, false)).toBeUndefined();
  });
  it("produces repeatable collision failures from inaccurate throws", () => {
    const pattern = parseSiteswap("7");
    const schedule = buildSchedule(pattern, { durationBeats: 120 });
    for (const event of schedule.events) { event.competence = 0; event.patternBallCount = 7; }
    const oldScale = patternScale;
    setPatternScale(0.5);
    const first = findFlightCollision(schedule, 0, 100, 60 / defaultTempoForSiteswap(pattern.values), false);
    expect(first).toBeDefined();
    expect(findFlightCollision(schedule, 0, 100, 60 / defaultTempoForSiteswap(pattern.values), false)?.beat).toBe(first?.beat);
    setPatternScale(oldScale);
  });
  // A long sweep skips to where two props come close; a short one, like a frame's, takes every step.
  it.each([
    ["7", 0], ["7", 0.6], ["5", 0], ["9", 0.8], ["744", 0.3], ["(6x,4)*", 0], ["b97531", 0.5], ["645", 0.2],
  ])("finds the collision in a sloppy %s at skill %d that going through it step by step finds", (source, competence) => {
    const pattern = parseSiteswap(source);
    const schedule = buildSchedule(pattern, { durationBeats: 70 });
    const spb = 60 / defaultTempoForSiteswap(pattern.values);
    const oldScale = patternScale;
    for (const scale of [0.4, 0.6, 0.8]) {
      setPatternScale(scale);
      for (const event of schedule.events) { event.competence = competence; event.patternBallCount = schedule.ballCount; }
      const steps = Math.ceil(60 * spb * 120), beats = 60 / steps;
      let stepped: ReturnType<typeof findFlightCollision>;
      for (let step = 0; step < steps && !stepped; step += 8) {
        stepped = findFlightCollision(schedule, step * beats, Math.min(step + 8, steps) * beats, spb, false);
      }
      const found = findFlightCollision(schedule, 0, 60, spb, false);
      expect([found?.ballA, found?.ballB], `at scale ${scale}`).toEqual([stepped?.ballA, stepped?.ballB]);
      if (stepped) expect(found!.beat).toBeCloseTo(stepped.beat, 6);
    }
    setPatternScale(oldScale);
  });
});
