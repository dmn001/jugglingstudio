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
});
