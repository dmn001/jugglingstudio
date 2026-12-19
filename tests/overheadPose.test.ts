import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { buildSchedule } from "../src/core/buildSchedule";
import {
  sampleHandGrip, sampleHandTarget, sampleOverheadBlend, sampleOverheadWindup, setPatternScale, setPropType,
  setThrowStyle, throwReleaseBeat,
} from "../src/simulation/trajectory";
import type { Hand, ThrowEvent } from "../src/core/types";
import { ProceduralJuggler } from "../src/scene/ProceduralJuggler";

type Sample = {
  shoulder: THREE.Vector3;
  elbow: THREE.Vector3;
  wrist: THREE.Vector3;
  palm: THREE.Vector3;
  propAxis: THREE.Vector3;
};

/**
 * Drives the juggler through overhead 3 strokes and records the left arm over the
 * last one, from just after a release through the carry to the next release.
 */
function overheadStroke(prop: "ball" | "club"): Sample[] {
  setPropType(prop);
  setThrowStyle("overhead");
  setPatternScale(0.82);
  const schedule = buildSchedule(parseSiteswap("3"), { durationBeats: 40 });
  for (const event of schedule.events) event.style = "overhead";
  const hands: Record<Hand, ThrowEvent[]> = {
    left: schedule.events.filter(event => event.sourceHand === "left"),
    right: schedule.events.filter(event => event.sourceHand === "right"),
  };
  const incoming: Record<Hand, Map<number, ThrowEvent>> = { left: new Map(), right: new Map() };
  for (const event of schedule.events) incoming[event.destinationHand].set(event.catchBeat, event);
  const juggler = new ProceduralJuggler();
  juggler.propType = prop;

  const secondsPerBeat = 0.45;
  const step = 0.025;
  const lastRelease = throwReleaseBeat(hands.left.find(event => event.beat >= 10)!);
  const firstRelease = throwReleaseBeat(hands.left.find(event => event.beat >= 8)!);
  const samples: Sample[] = [];
  let previous: Record<Hand, THREE.Vector3> | undefined;
  for (let beat = 6; beat <= lastRelease; beat += step) {
    const left = sampleHandTarget("left", hands.left, incoming.left, beat, secondsPerBeat, undefined, 1);
    const right = sampleHandTarget("right", hands.right, incoming.right, beat, secondsPerBeat, undefined, 1);
    const velocity = (hand: Hand, now: THREE.Vector3) => previous
      ? now.clone().sub(previous[hand]).divideScalar(step * secondsPerBeat)
      : new THREE.Vector3();
    juggler.update(
      left, right, velocity("left", left), velocity("right", right),
      sampleHandGrip(hands.left, incoming.left, beat), sampleHandGrip(hands.right, incoming.right, beat),
      0, 0, beat, 3,
      0, 0, undefined, undefined, false, undefined, undefined, 0, undefined, undefined, 0, 0, 0,
      sampleOverheadBlend(hands.left, incoming.left, beat), sampleOverheadBlend(hands.right, incoming.right, beat),
      0, 0, sampleOverheadWindup(hands.left, incoming.left, beat), sampleOverheadWindup(hands.right, incoming.right, beat),
    );
    previous = { left: left.clone(), right: right.clone() };
    if (beat < firstRelease + 0.1) continue;
    const arm = juggler.leftArm;
    samples.push({
      shoulder: arm.shoulder.clone(),
      elbow: arm.previousElbow!.clone(),
      wrist: arm.hand.group.position.clone(),
      palm: new THREE.Vector3(0, 1, 0).applyQuaternion(arm.hand.group.quaternion),
      propAxis: new THREE.Vector3(0, 1, 0).applyQuaternion(juggler.getPropQuaternionInHand("left")),
    });
  }
  return samples;
}

describe("overhead throws", () => {
  afterEach(() => {
    setPropType("ball");
    setThrowStyle("standard");
  });

  it.each(["ball", "club"] as const)("juggles %s overheads with the elbows forward, not out to the sides", prop => {
    const samples = overheadStroke(prop);
    expect(samples.length).toBeGreaterThan(40);
    for (const { shoulder, elbow, wrist } of samples) {
      // The upper arm is raised forward: the elbow is in front of the shoulder
      // and below it, never flared up beside the head.
      expect(elbow.z - shoulder.z).toBeGreaterThan(0.05);
      expect(elbow.y).toBeLessThan(shoulder.y);
      expect(Math.abs(elbow.x - shoulder.x)).toBeLessThan(prop === "club" ? 0.2 : 0.24);
      // The hand works at about neck height: never sunk below the chest and
      // never stretched up above the head.
      expect(wrist.y).toBeGreaterThan(shoulder.y - 0.1);
      expect(wrist.y).toBeLessThan(shoulder.y + 0.3);
      // The forearm stands up from the elbow to the hand.
      expect(wrist.y - elbow.y).toBeGreaterThan(0.15);
    }
  });

  it("carries an overhead ball on an upturned palm", () => {
    for (const { palm } of overheadStroke("ball")) {
      expect(palm.y).toBeGreaterThan(0.7);
    }
  });

  it("leans an overhead club up and back over the shoulder, never forward at the audience", () => {
    const axes = overheadStroke("club").map(sample => sample.propAxis);
    for (const propAxis of axes) {
      // Drawn back like an axe between throws, but never past level behind the head.
      expect(propAxis.y).toBeGreaterThan(0.25);
      expect(propAxis.z).toBeLessThan(-0.4);
    }
    // The wind-up takes it well past the lean it is thrown from.
    expect(Math.min(...axes.map(axis => axis.y))).toBeLessThan(axes.at(-1)!.y - 0.15);
  });
});
