import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { buildSchedule } from "../src/core/buildSchedule";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import {
  applyThrowStyle,
  defaultCatchWidthCm,
  eventCatchPosition,
  eventReleasePosition,
  millsMessRole,
  sampleHandTarget,
  sampleMillsMessOverBlend,
  sampleMillsMessUnderBlend,
  sampleMillsMessSway,
  setCatchWidth,
  setPatternScale,
  setPropType,
  setThrowStyle,
  throwReleaseBeat,
} from "../src/simulation/trajectory";
import { defaultTempoForSiteswap } from "../src/simulation/defaultTempo";
import { findFlightCollision } from "../src/simulation/collisions";
import { ProceduralJuggler } from "../src/scene/ProceduralJuggler";
import type { Hand, Schedule, ThrowEvent, ThrowStyle } from "../src/core/types";

function styledSchedule(source: string, style: ThrowStyle, durationBeats = 48): Schedule {
  const schedule = buildSchedule(parseSiteswap(source), { durationBeats });
  for (const event of schedule.events) event.style = style;
  for (const events of schedule.eventsByBall.values()) {
    for (let i = 0; i < events.length - 1; i++) {
      events[i].nextStyle = events[i + 1].style ?? "standard";
    }
  }
  return schedule;
}

function eventsByHand(schedule: Schedule): Record<Hand, ThrowEvent[]> {
  return {
    left: schedule.events.filter((e) => e.sourceHand === "left"),
    right: schedule.events.filter((e) => e.sourceHand === "right"),
  };
}

function incomingByBeat(schedule: Schedule): Record<Hand, Map<number, ThrowEvent>> {
  const map: Record<Hand, Map<number, ThrowEvent>> = { left: new Map(), right: new Map() };
  for (const event of schedule.events) {
    map[event.destinationHand].set(event.catchBeat, event);
  }
  return map;
}

/** Exact minimum Euclidean distance between two 3D line segments AB and CD. */
function segmentSegmentDistance(
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  d: THREE.Vector3,
): number {
  let best = Infinity;
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  // Dense sampling along both segments (forearms are ~0.33 m long, so 16 steps = ~2 cm grid)
  for (let i = 0; i <= 16; i++) {
    p.lerpVectors(a, b, i / 16);
    for (let j = 0; j <= 16; j++) {
      q.lerpVectors(c, d, j / 16);
      const dist = p.distanceTo(q);
      if (dist < best) best = dist;
    }
  }
  return best;
}

describe("Mills Mess throw style", () => {
  afterEach(() => {
    setPropType("ball");
    setThrowStyle("standard");
    setPatternScale(0.82);
    setCatchWidth(0.65);
  });

  it("follows the 6-beat mirrored side wave with over/under arm separation", () => {
    setPropType("ball");
    setThrowStyle("millsMess");
    const schedule = styledSchedule("3", "millsMess", 24);
    const startIdx = schedule.events.findIndex((e) => e.beat >= 6 && Math.round(e.beat) % 6 === 0);
    const wave = schedule.events.slice(startIdx, startIdx + 6);
    expect(wave).toHaveLength(6);

    // Three consecutive throws release from one side, then three from the opposite side.
    const signs = wave.map((e) => Math.sign(eventReleasePosition(e).x));
    expect(signs[0]).toBe(signs[1]);
    expect(signs[1]).toBe(signs[2]);
    expect(signs[3]).toBe(-signs[0]);
    expect(signs[3]).toBe(signs[4]);
    expect(signs[4]).toBe(signs[5]);

    // The crossed-over throw (slot 1) releases higher and further forward than the under throw (slot 2).
    const overEvent = wave.find((e) => millsMessRole(e.beat, e.sourceHand).crossed)!;
    const underEvent = wave.find((e) => millsMessRole(e.beat, e.sourceHand).under)!;
    const overPos = eventReleasePosition(overEvent);
    const underPos = eventReleasePosition(underEvent);
    expect(overPos.y - underPos.y).toBeGreaterThan(0.08);
    expect(overPos.z - underPos.z).toBeGreaterThan(0.08);

    // Catches land near the centreline on the side of the coming throw.
    const catchPos = eventCatchPosition(overEvent);
    expect(Math.abs(catchPos.x)).toBeLessThan(0.08);
  });

  it.each([
    ["ball", "3"],
    ["ball", "4"],
    ["ball", "5"],
    ["ball", "423"],
    ["club", "3"],
    ["club", "4"],
    ["club", "5"],
  ] as const)("juggles %s %s Mills Mess without airborne collisions at 100%% competence", (prop, pattern) => {
    setPropType(prop);
    setThrowStyle("millsMess");
    const parsed = parseSiteswap(pattern);
    const count = parsed.values.reduce((a, b) => a + b, 0) / parsed.values.length;
    setCatchWidth(defaultCatchWidthCm(prop, count) / 100);
    const schedule = styledSchedule(pattern, "millsMess", 48);
    const spb = 60 / defaultTempoForSiteswap(parsed.values, "millsMess");
    const collision = findFlightCollision(schedule, 0, 40, spb, false);
    expect(collision).toBeUndefined();
  });

  it.each(["ball", "club"] as const)("switches %s 3 cleanly between standard and Mills Mess without collisions", (prop) => {
    setPropType(prop);
    setThrowStyle("standard");
    setCatchWidth(defaultCatchWidthCm(prop, 3) / 100);
    const schedule = styledSchedule("3", "standard", 48);
    applyThrowStyle(schedule.events, 8.2, "millsMess");
    applyThrowStyle(schedule.events, 22.2, "standard");
    for (const events of schedule.eventsByBall.values()) {
      for (let i = 0; i < events.length - 1; i++) {
        events[i].nextStyle = events[i + 1].style ?? "standard";
      }
    }
    const spb = 60 / defaultTempoForSiteswap([3], "millsMess");
    const collision = findFlightCollision(schedule, 0, 40, spb, false);
    expect(collision).toBeUndefined();
  });

  it.each(["ball", "club"] as const)("keeps crossing forearms separated and non-clipping across a %s 3 Mills Mess cycle", (prop) => {
    setPropType(prop);
    setThrowStyle("millsMess");
    setCatchWidth(defaultCatchWidthCm(prop, 3) / 100);
    const schedule = styledSchedule("3", "millsMess", 36);
    const hands = eventsByHand(schedule);
    const incoming = incomingByBeat(schedule);
    const spb = 60 / defaultTempoForSiteswap([3], "millsMess");

    const juggler = new ProceduralJuggler();
    juggler.propType = prop;

    let minForearmDistance = Infinity;
    let maxSway = 0;
    const lElbow = new THREE.Vector3();
    const lWristPos = new THREE.Vector3();
    const rElbow = new THREE.Vector3();
    const rWristPos = new THREE.Vector3();
    for (let beat = 12; beat < 18; beat += 0.1) {
      const lTarget = sampleHandTarget("left", hands.left, incoming.left, beat, spb);
      const rTarget = sampleHandTarget("right", hands.right, incoming.right, beat, spb);
      const lOver = sampleMillsMessOverBlend(hands.left, incoming.left, beat, "left");
      const rOver = sampleMillsMessOverBlend(hands.right, incoming.right, beat, "right");
      const lUnder = sampleMillsMessUnderBlend(hands.left, incoming.left, beat, "left");
      const rUnder = sampleMillsMessUnderBlend(hands.right, incoming.right, beat, "right");
      const sway = sampleMillsMessSway(hands.left, hands.right, beat);
      maxSway = Math.max(maxSway, Math.abs(sway));

      juggler.update(
        lTarget,
        rTarget,
        new THREE.Vector3(),
        new THREE.Vector3(),
        0.5,
        0.5,
        0,
        0,
        beat,
        3,
        0,
        0,
        new THREE.Vector3(),
        new THREE.Vector3(),
        false,
        undefined,
        undefined,
        0,
        undefined,
        undefined,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        lOver,
        rOver,
        sway,
        0,
        0,
        0,
        lUnder,
        rUnder,
      );

      juggler.group.updateMatrixWorld(true);
      const anyJuggler = juggler as unknown as {
        leftArm: { shoulderJoint: THREE.Object3D; elbowJoint: THREE.Object3D; hand: { group: THREE.Object3D } };
        rightArm: { shoulderJoint: THREE.Object3D; elbowJoint: THREE.Object3D; hand: { group: THREE.Object3D } };
      };
      const lShoulder = new THREE.Vector3();
      const rShoulder = new THREE.Vector3();
      anyJuggler.leftArm.shoulderJoint.getWorldPosition(lShoulder);
      anyJuggler.rightArm.shoulderJoint.getWorldPosition(rShoulder);
      anyJuggler.leftArm.elbowJoint.getWorldPosition(lElbow);
      anyJuggler.leftArm.hand.group.getWorldPosition(lWristPos);
      anyJuggler.rightArm.elbowJoint.getWorldPosition(rElbow);
      anyJuggler.rightArm.hand.group.getWorldPosition(rWristPos);

      // Elbows must stay relaxed below the shoulders (never chicken-winged above horizontal).
      expect(lElbow.y).toBeLessThan(lShoulder.y - 0.08);
      expect(rElbow.y).toBeLessThan(rShoulder.y - 0.08);
      // Wrists must stay cleanly in front of the torso (never clipping into the shirt/stomach).
      expect(lWristPos.z).toBeGreaterThan(0.18);
      expect(rWristPos.z).toBeGreaterThan(0.18);

      const dist = segmentSegmentDistance(lElbow, lWristPos, rElbow, rWristPos);
      if (dist < minForearmDistance) minForearmDistance = dist;
    }

    expect(maxSway).toBeGreaterThan(0.05);
    // Two forearm meshes (~3.6 cm radius each) need >= 8.0 cm centreline separation to avoid clipping.
    expect(minForearmDistance).toBeGreaterThan(0.08);
  });

  it("compiles Mills Mess in routine scripts for both balls and clubs", () => {
    const ballRoutine = buildRoutineScript("ball\n3\n3 mills mess\nnormal\nstop");
    expect(ballRoutine.schedule.events.some((e) => e.style === "millsMess")).toBe(true);
    expect(ballRoutine.schedule.events.some((e) => e.style === "standard" && throwReleaseBeat(e) > 10)).toBe(true);

    const clubRoutine = buildRoutineScript("club\n3\nmills mess\nnormal\nstop");
    expect(clubRoutine.schedule.events.some((e) => e.style === "millsMess")).toBe(true);
  });
});
