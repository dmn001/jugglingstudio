import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildSchedule } from "../src/core/buildSchedule";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { clubsTouch, findShapeCollision, knockApart, ringsTouch, type KnockedProp, type PropPose } from "../src/simulation/propShapes";
import { planWobble } from "../src/simulation/skill";

const v = (x: number, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const pose = (position: THREE.Vector3, tilt = 0): PropPose =>
  ({ position, quaternion: new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), tilt) });
const edgeOn = (position: THREE.Vector3): PropPose =>
  ({ position, quaternion: new THREE.Quaternion().setFromAxisAngle(v(0, 1), Math.PI / 2) });
const moving = (ballId: number, at: PropPose, velocity: THREE.Vector3): KnockedProp => ({ ...at, ballId, velocity, angularVelocity: v(0) });

describe("clubs and rings by their real shapes", () => {
  it("finds a club's end hitting another whose middle is far away", () => {
    // One upright, one lying across it: 28 cm between middles, but the lying one's handle reaches.
    expect(clubsTouch(pose(v(0)), pose(v(0.28), -Math.PI / 2))).toBeDefined();
    // Both upright the same distance apart, and end to end but past each other's reach.
    expect(clubsTouch(pose(v(0)), pose(v(0.28)))).toBeUndefined();
    expect(clubsTouch(pose(v(0)), pose(v(0, 0.6)))).toBeUndefined();
  });

  it("counts clubs as thin at the handle and wide at the body", () => {
    expect(clubsTouch(pose(v(0)), pose(v(0.08)))).toBeDefined();
    // Head to handle, eight centimetres is a miss.
    expect(clubsTouch(pose(v(0)), pose(v(0.08, 0.35)))).toBeUndefined();
  });

  it("finds one ring going through another, and not one passing over or beside it", () => {
    const still = edgeOn(v(0));
    expect(ringsTouch(still, edgeOn(v(0.01, 0.2)), still, edgeOn(v(-0.01, 0.2)))).toBeDefined();
    expect(ringsTouch(still, edgeOn(v(0.01, 0.35)), still, edgeOn(v(-0.01, 0.35)))).toBeUndefined();
    expect(ringsTouch(still, edgeOn(v(0.02, 0.2)), still, edgeOn(v(0.01, 0.2)))).toBeUndefined();
  });

  it("shares a knock between the two, spins the one struck off-centre, and lets a brush go", () => {
    const at = pose(v(0)), across = pose(v(0.33), -Math.PI / 2);
    const touch = clubsTouch(at, across)!;
    const a = moving(0, at, v(3)), b = moving(1, across, v(-3));
    expect(knockApart("club", a, b, touch)).toBe(true);
    expect(a.velocity.clone().add(b.velocity).length()).toBeCloseTo(0);
    expect(a.velocity.x).toBeLessThan(3);
    const low = clubsTouch(at, pose(v(0.05, 0.3)))!;
    const c = moving(0, at, v(4)), d = moving(1, pose(v(0.05, 0.3)), v(-4));
    expect(knockApart("club", c, d, low)).toBe(true);
    expect(c.angularVelocity.length()).toBeGreaterThan(3);
    const slow = moving(0, at, v(0.2)), other = moving(1, across, v(-0.2));
    expect(knockApart("club", slow, other, touch)).toBe(false);
    expect(slow.velocity.x).toBe(0.2);
  });

  it("leaves clean throws alone, and stops a stray one that hits another", () => {
    // Laid flat along the line between the hands, clubs could hardly miss each other.
    const flat = () => new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), Math.PI / 2);
    const schedule = buildSchedule(parseSiteswap("5"), { durationBeats: 40 });
    for (const event of schedule.events) event.patternBallCount = 5;
    planWobble(schedule, 0.95, 0, 0);
    expect(findShapeCollision(schedule, 0, 30, 1 / 3, false, "club", flat)).toBeUndefined();
    planWobble(schedule, 0.25, 0, 0);
    const hit = findShapeCollision(schedule, 0, 30, 1 / 3, false, "club", flat);
    expect(hit).toBeDefined();
    // The same moment however the time is cut into frames.
    for (const frame of [0.05, 0.13]) {
      let found;
      for (let beat = 0; beat < 30 && !found; beat += frame) found = findShapeCollision(schedule, beat, beat + frame, 1 / 3, false, "club", flat);
      expect(found?.beat).toBe(hit!.beat);
    }
  });
});
