import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { presetGroups } from "../src/core/presets";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { validateSiteswap } from "../src/core/validateSiteswap";
import { sampleWorldThrow, setMovementPath, setMovementPauses, walkingFoot, walkingHipDrop, walkingRoot, type MovementPath } from "../src/simulation/bodyMotion";
import { insertTurn } from "../src/core/insertTurn";
import { scheduledTurnStands } from "../src/core/buildFiveUp360";
import { buildSchedule } from "../src/core/buildSchedule";
import { findFlightCollision } from "../src/simulation/collisions";
import { applyThrowStyle, setPatternScale, setPropType, setThrowStyle } from "../src/simulation/trajectory";
import { defaultTempoForSiteswap } from "../src/simulation/defaultTempo";
import { sampleThrow, throwReleaseBeat, throwContactBeat } from "../src/simulation/trajectory";
import type { ThrowEvent } from "../src/core/types";

describe("pattern presets", () => {
  it.each(presetGroups.flatMap(g => g.patterns))("validates preset %s", source => {
    expect(validateSiteswap(parseSiteswap(source)).valid).toBe(true);
  });
});
describe("walking flight", () => {
  const event: ThrowEvent = { beat: 8, value: 5, sourceHand: "right", destinationHand: "left", ballId: 0, catchBeat: 13, competence: 1 };
  it("meets the moving hand at both flight endpoints", () => {
    for (const beat of [throwReleaseBeat(event), throwContactBeat(event)]) {
      const expected = sampleThrow(event, beat, 0.4).add(walkingRoot(beat));
      expect(sampleWorldThrow(event, beat, 0.4, true).distanceTo(expected)).toBeLessThan(1e-8);
    }
  });
  it("preserves gravity and unaccelerated horizontal world-space flight", () => {
    const beat = 9, h = 0.001, spb = 0.4;
    const before = sampleWorldThrow(event, beat - h, spb, true);
    const current = sampleWorldThrow(event, beat, spb, true);
    const after = sampleWorldThrow(event, beat + h, spb, true);
    const acceleration = after.add(before).addScaledVector(current, -2).divideScalar((h * spb) ** 2);
    expect(acceleration.x).toBeCloseTo(0, 5);
    expect(acceleration.z).toBeCloseTo(0, 5);
    expect(acceleration.y).toBeCloseTo(-9.81, 5);
  });
  it("plants stance feet and clears the ground during swing", () => {
    // The stroll opens with a stand, so take the left foot's first step that is a full stride.
    let start = 0;
    while (walkingRoot(start + 1.2).distanceTo(walkingRoot(start + 5.2)) < 0.2) start += 4;
    expect(walkingFoot(start + 0.2, -1).distanceTo(walkingFoot(start + 2, -1))).toBeLessThan(1e-8);
    expect(walkingFoot(start + 3.2, -1).y).toBeGreaterThan(0.03);
    expect(walkingFoot(start + 4 - 1e-6, -1).distanceTo(walkingFoot(start + 4 + 1e-6, -1))).toBeLessThan(1e-5);
    expect(walkingRoot(0)).toEqual(new THREE.Vector3());
  });
});

describe("movement paths", () => {
  const paths: MovementPath[] = ["adjust", "stroll"];
  afterEach(() => {
    setMovementPath("stroll");
    setPropType("ball");
    setThrowStyle("standard");
  });

  it.each(paths)("%s starts where the juggler stands and keeps the stance feet planted", path => {
    setMovementPath(path);
    expect(walkingRoot(0).length()).toBeLessThan(1e-9);
    for (const side of [-1, 1] as const) {
      for (let cycle = 0; cycle < 60; cycle++) {
        const start = cycle * 4 + (side < 0 ? 0 : 2);
        // Planted for the stance, then one step of a natural length.
        expect(walkingFoot(start + 0.1, side).distanceTo(walkingFoot(start + 2.3, side))).toBeLessThan(1e-6);
        const from = walkingFoot(start + 0.1, side), to = walkingFoot(start + 3.99, side);
        expect(Math.hypot(to.x - from.x, to.z - from.z)).toBeLessThan(0.85);
      }
    }
  });

  it("strolls a good way round the floor without one shoe going through the other", () => {
    setMovementPath("stroll");
    let walked = 0;
    for (let beat = 0.1; beat <= 1300; beat += 0.1) {
      walked += walkingRoot(beat).distanceTo(walkingRoot(beat - 0.1));
      const left = walkingFoot(beat, 1), right = walkingFoot(beat, -1);
      // A shoe is 14 cm wide and 27 cm long.
      expect(Math.hypot((left.x - right.x) / 0.142, (left.z - right.z) / 0.27)).toBeGreaterThan(1);
      // Legs that reach a longer stride by the hips sinking a little, not by a crouch.
      expect(walkingHipDrop(beat)).toBeLessThan(0.05);
    }
    // Ten minutes at 130 beats a minute: it used to be about 40 m, a creep.
    expect(walked).toBeGreaterThan(80);
  });

  it("stands still between small adjustment steps, without marching on the spot", () => {
    setMovementPath("adjust");
    let still = 0;
    for (const side of [-1, 1] as const) {
      for (let cycle = 0; cycle < 100; cycle++) {
        const start = cycle * 4 + (side < 0 ? 0 : 2);
        const from = walkingFoot(start + 0.1, side), to = walkingFoot(start + 3.99, side);
        if (from.distanceTo(to) < 1e-6) {
          still++;
          expect(walkingFoot(start + 3.2, side).y).toBeLessThan(1e-4);
        }
      }
    }
    // Mostly standing, now and then a step that stays near where it started.
    expect(still).toBeGreaterThan(100);
    for (let beat = 0; beat < 2000; beat += 0.5) {
      const root = walkingRoot(beat);
      expect(Math.hypot(root.x, root.z)).toBeLessThanOrEqual(0.351);
    }
  });

  it.each(paths)("keeps a 5-club pattern apart while the juggler walks the %s path", path => {
    setMovementPath(path);
    for (const style of ["standard", "overhead"] as const) {
      setPropType("club");
      setPatternScale(0.82);
      setThrowStyle(style);
      const pattern = parseSiteswap("5");
      const schedule = buildSchedule(pattern, { durationBeats: 140 });
      for (const event of schedule.events) {
        event.competence = 0.95;
        event.patternBallCount = schedule.ballCount;
      }
      applyThrowStyle(schedule.events, -Infinity, style);
      for (const events of schedule.eventsByBall.values()) {
        for (let i = 0; i < events.length - 1; i++) events[i].nextStyle = events[i + 1].style ?? "standard";
      }
      const secondsPerBeat = 60 / defaultTempoForSiteswap(pattern.values, style);
      expect(findFlightCollision(schedule, 0, 120, secondsPerBeat, true)).toBeUndefined();
    }
  }, 60000);
});

describe("turning while walking", () => {
  afterEach(() => {
    setMovementPath("stroll");
    setMovementPauses([]);
    setPropType("ball");
  });

  it("slows to a stop on the path for a turn and walks on after it", () => {
    setMovementPath("stroll");
    setMovementPauses([{ startBeat: 20, endBeat: 30 }]);
    const stopped = walkingRoot(20);
    for (let beat = 20; beat <= 30; beat += 0.1) expect(walkingRoot(beat).distanceTo(stopped)).toBeLessThan(1e-9);
    // No sudden start or stop: the speed eases out and back in.
    const h = 0.05;
    for (let beat = 14; beat < 36; beat += h) {
      const acceleration = walkingRoot(beat + h).add(walkingRoot(beat - h))
        .addScaledVector(walkingRoot(beat), -2).divideScalar(h * h);
      expect(acceleration.length()).toBeLessThan(0.1);
    }
    // It walks on afterwards: the stand it is held in ends and a leg carries it away.
    let walkedOn = 0;
    for (let beat = 30; beat <= 90; beat += 1) walkedOn = Math.max(walkedOn, walkingRoot(beat).distanceTo(stopped));
    expect(walkedOn).toBeGreaterThan(0.5);
  });

  it("strolls in legs of different lengths with stands of different lengths between them", () => {
    setMovementPath("stroll");
    // Runs of standing and of walking, sampled every half beat over ten minutes at 130 bpm.
    const stands: number[] = [];
    const legs: number[] = [];
    let run = 0;
    let moving = false;
    let legStart = walkingRoot(0);
    for (let beat = 0.5; beat <= 1300; beat += 0.5) {
      const nowMoving = walkingRoot(beat).distanceTo(walkingRoot(beat - 0.5)) > 1e-9;
      if (nowMoving !== moving) {
        if (moving) legs.push(walkingRoot(beat).distanceTo(legStart));
        else {
          stands.push(run);
          legStart = walkingRoot(beat - 0.5);
        }
        run = 0;
        moving = nowMoving;
      }
      run += 0.5;
    }
    expect(legs.length).toBeGreaterThan(10);
    // No two alike: the stands range from a breath to many seconds, the legs from a few
    // steps to most of the floor, and never a march from one end to the other.
    expect(Math.min(...stands)).toBeLessThan(4);
    expect(Math.max(...stands)).toBeGreaterThan(12);
    expect(Math.min(...legs)).toBeLessThan(2);
    expect(Math.max(...legs)).toBeGreaterThan(2.8);
    // 5 m is what a leg aims to stay under; one that found no nearer spot may run a little over.
    expect(Math.max(...legs)).toBeLessThan(6);
    // And the same stroll every time it is played.
    const again = walkingRoot(777.25).clone();
    expect(walkingRoot(777.25).distanceTo(again)).toBe(0);
  });

  // These turns launched their tall throws while the walk was still slowing, and
  // two props met in the air.
  it.each([
    ["5b-5up-360", 5, 180],
    ["5b-5up-staged-720", 5, 180],
    ["7b-7up-staged-720", 7, 230],
  ] as const)("throws the %s turn clear of every prop while walking", (id, count, tempo) => {
    setPropType("ball");
    setPatternScale(0.82);
    const schedule = insertTurn(buildSchedule(parseSiteswap(String(count)), { durationBeats: 200 }), id, 20, tempo);
    for (const event of schedule.events) event.competence = 1;
    const stands = scheduledTurnStands(schedule);
    setMovementPauses(stands);
    for (const path of ["adjust", "stroll"] as const) {
      setMovementPath(path);
      expect(findFlightCollision(schedule, stands[0].startBeat - 8, stands.at(-1)!.endBeat + 8, 60 / tempo, true))
        .toBeUndefined();
    }
  }, 60000);
});
