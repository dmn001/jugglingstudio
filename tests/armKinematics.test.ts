import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  ELBOW_MAX_FLEXION_DEGREES,
  FOREARM_LENGTH,
  handQuaternionFromForearm,
  limitWristRotation,
  MINIMUM_REACH,
  solveAnatomicalArm,
  UPPER_ARM_LENGTH,
  WRIST_MAX_SWING_DEGREES,
  WRIST_MAX_TWIST_DEGREES,
  wristPositionForPalmContact,
} from "../src/scene/armKinematics";
import { ProceduralJuggler } from "../src/scene/ProceduralJuggler";

/** Splits a wrist rotation into pronation/supination and the remaining swing. */
function wristComponents(relative: THREE.Quaternion): { twist: number; swing: number } {
  const signed = relative.w < 0
    ? new THREE.Quaternion(-relative.x, -relative.y, -relative.z, -relative.w)
    : relative;
  const twist = Math.hypot(signed.z, signed.w) < 1e-6
    ? new THREE.Quaternion()
    : new THREE.Quaternion(0, 0, signed.z, signed.w).normalize();
  const swing = signed.clone().multiply(twist.clone().invert());
  return {
    twist: THREE.MathUtils.radToDeg(twist.angleTo(new THREE.Quaternion())),
    swing: THREE.MathUtils.radToDeg(swing.angleTo(new THREE.Quaternion())),
  };
}

describe("solveAnatomicalArm", () => {
  it.each([
    [-1 as const, -0.3, -0.1],
    [1 as const, 0.3, 0.1],
  ])("keeps the %i elbow beside the ribs", (side, shoulderX, wristX) => {
    const shoulder = new THREE.Vector3(shoulderX, 1.5, 0.04);
    const wrist = new THREE.Vector3(wristX, 1.17, 0.315);
    const solution = solveAnatomicalArm(shoulder, wrist, side);
    expect(Math.abs(solution.elbow.x - shoulder.x)).toBeLessThan(0.08);
    expect(solution.elbow.y).toBeLessThan(shoulder.y);
    expect(solution.elbow.z).toBeGreaterThan(shoulder.z);
    expect(solution.elbow.z).toBeLessThan(wrist.z);
  });

  it.each([-1, 1] as const)("opens overhead elbows outward on side %i", side => {
    const shoulder = new THREE.Vector3(side * 0.245, 1.45, -0.02);
    const pose = solveAnatomicalArm(shoulder, new THREE.Vector3(side * 0.34, 1.90, 0.12), side);
    // An overhead throw abducts the whole upper arm: the elbow sits out beside
    // the shoulder, close to the limit of that reach, with the forearm coming up
    // under the hand. A pole that points down and forward instead tucks the elbow
    // in front of the chest, which is what made overhead throws read as cramped.
    expect(side * (pose.elbow.x - shoulder.x)).toBeGreaterThan(0.24);
    expect(pose.elbow.y - shoulder.y).toBeGreaterThan(0.1);
    expect(pose.elbow.distanceTo(shoulder)).toBeCloseTo(UPPER_ARM_LENGTH, 10);
    expect(pose.wrist.distanceTo(pose.elbow)).toBeCloseTo(FOREARM_LENGTH, 10);
  });
  it.each([-1, 1] as const)("keeps the backcross elbow continuous on side %i", side => {
    const shoulder = new THREE.Vector3(side * 0.245, 1.45, -0.02);
    let previous: THREE.Vector3 | undefined;
    for (let i = 0; i <= 240; i++) {
      const phase = i / 240 * Math.PI * 2;
      const wrist = new THREE.Vector3(side * (0.13 + 0.33 * Math.cos(phase)), 1.12, 0.29 * Math.sin(phase));
      const pose = solveAnatomicalArm(shoulder, wrist, side, previous);
      if (previous) expect(pose.elbow.distanceTo(previous)).toBeLessThan(0.06);
      expect(pose.elbow.y).toBeLessThan(shoulder.y);
      expect(pose.elbow.distanceTo(shoulder)).toBeCloseTo(UPPER_ARM_LENGTH, 10);
      expect(pose.wrist.distanceTo(pose.elbow)).toBeCloseTo(FOREARM_LENGTH, 10);
      previous = pose.elbow;
    }
  });

  it("preserves anatomical segment lengths for a reachable target", () => {
    const shoulder = new THREE.Vector3(-0.3, 1.5, 0.04);
    const wrist = new THREE.Vector3(-0.1, 1.17, 0.315);
    const solution = solveAnatomicalArm(shoulder, wrist, -1);
    expect(solution.reachable).toBe(true);
    expect(solution.elbow.distanceTo(shoulder)).toBeCloseTo(
      UPPER_ARM_LENGTH,
      10,
    );
    expect(solution.wrist.distanceTo(solution.elbow)).toBeCloseTo(
      FOREARM_LENGTH,
      10,
    );
    const upperToShoulder = shoulder.clone().sub(solution.elbow).normalize();
    const elbowToWrist = solution.wrist
      .clone()
      .sub(solution.elbow)
      .normalize();
    const elbowAngleDegrees = THREE.MathUtils.radToDeg(
      Math.acos(
        THREE.MathUtils.clamp(upperToShoulder.dot(elbowToWrist), -1, 1),
      ),
    );
    expect(elbowAngleDegrees).toBeGreaterThan(85);
    expect(elbowAngleDegrees).toBeLessThan(105);
  });

  it("maintains one elbow branch throughout a continuous wrist loop", () => {
    const shoulder = new THREE.Vector3(-0.3, 1.5, 0.04);
    let previousElbow: THREE.Vector3 | undefined;
    let minimumElbowX = Number.POSITIVE_INFINITY;
    let maximumElbowX = Number.NEGATIVE_INFINITY;

    for (let step = 0; step <= 180; step += 1) {
      const phase = (step / 180) * Math.PI * 2;
      const wrist = new THREE.Vector3(
        -0.21 + 0.12 * Math.sin(phase),
        1.16 + 0.09 * Math.cos(phase),
        0.315 + 0.025 * Math.sin(phase),
      );
      const solution = solveAnatomicalArm(
        shoulder,
        wrist,
        -1,
        previousElbow,
      );

      if (previousElbow) {
        expect(solution.elbow.distanceTo(previousElbow)).toBeLessThan(0.025);
      }
      minimumElbowX = Math.min(minimumElbowX, solution.elbow.x);
      maximumElbowX = Math.max(maximumElbowX, solution.elbow.x);
      previousElbow = solution.elbow;
    }

    expect(maximumElbowX - minimumElbowX).toBeLessThan(0.012);
  });
});

describe("human joint limits", () => {
  it("never folds the elbow past its flexion limit for a too-close target", () => {
    const shoulder = new THREE.Vector3(-0.245, 1.45, -0.02);
    for (const requested of [0.02, 0.08, 0.15]) {
      const wrist = shoulder.clone().add(new THREE.Vector3(0, -requested, 0));
      const pose = solveAnatomicalArm(shoulder, wrist, -1);
      expect(pose.wrist.distanceTo(shoulder)).toBeGreaterThanOrEqual(MINIMUM_REACH - 1e-9);
      const upper = shoulder.clone().sub(pose.elbow).normalize();
      const lower = pose.wrist.clone().sub(pose.elbow).normalize();
      const interior = THREE.MathUtils.radToDeg(
        Math.acos(THREE.MathUtils.clamp(upper.dot(lower), -1, 1)),
      );
      // 180 degrees is a straight arm; anything below the limit is hyperflexion.
      expect(interior).toBeGreaterThanOrEqual(180 - ELBOW_MAX_FLEXION_DEGREES - 1e-6);
      expect(interior).toBeLessThanOrEqual(180 + 1e-6);
    }
  });

  it("clamps wrist pronation and swing to human range of motion", () => {
    const twist = limitWristRotation(
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(140)),
    );
    const twistParts = wristComponents(twist);
    expect(twistParts.twist).toBeLessThanOrEqual(WRIST_MAX_TWIST_DEGREES + 1e-3);
    expect(twistParts.swing).toBeLessThan(1e-3);

    const swing = limitWristRotation(
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), THREE.MathUtils.degToRad(120)),
    );
    const swingParts = wristComponents(swing);
    expect(swingParts.swing).toBeLessThanOrEqual(WRIST_MAX_SWING_DEGREES + 1e-3);
    expect(swingParts.twist).toBeLessThan(1e-3);

    const mild = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), THREE.MathUtils.degToRad(30));
    expect(limitWristRotation(mild).angleTo(mild)).toBeLessThan(1e-9);
    expect(limitWristRotation(new THREE.Quaternion()).angleTo(new THREE.Quaternion())).toBeLessThan(1e-9);
  });

  it("keeps a backcross club cycle inside the elbow and wrist limits", () => {
    const juggler = new ProceduralJuggler();
    juggler.propType = "club";
    const rig = juggler as unknown as {
      rightArm: { hand: { group: THREE.Group }; elbowJoint: THREE.Mesh };
    };
    for (let step = 0; step <= 240; step += 1) {
      const phase = (step / 240) * Math.PI * 2;
      // Sweep the throwing hand from behind the hip, across the back and out to
      // the catching side, the way the backcross carry does.
      const wrist = new THREE.Vector3(
        -0.26 + 0.34 * Math.cos(phase),
        1.16 + 0.12 * Math.sin(phase),
        -0.06 + 0.32 * Math.sin(phase),
      );
      juggler.update(
        new THREE.Vector3(-wrist.x, wrist.y, wrist.z), wrist,
        new THREE.Vector3(), new THREE.Vector3(),
        0.68, 0.68, 0.4, 0.4, 2, 3,
      );
      const arm = rig.rightArm;
      const shoulder = (arm as unknown as { shoulder: THREE.Vector3 }).shoulder;
      const upper = shoulder.clone().sub(arm.elbowJoint.position).normalize();
      const lower = arm.hand.group.position.clone().sub(arm.elbowJoint.position).normalize();
      const interior = THREE.MathUtils.radToDeg(
        Math.acos(THREE.MathUtils.clamp(upper.dot(lower), -1, 1)),
      );
      expect(interior).toBeGreaterThanOrEqual(180 - ELBOW_MAX_FLEXION_DEGREES - 1e-6);
      expect(interior).toBeLessThanOrEqual(180 + 1e-6);

      const base = handQuaternionFromForearm(arm.elbowJoint.position, arm.hand.group.position, new THREE.Quaternion(), shoulder);
      const parts = wristComponents(
        base.clone().invert().multiply(arm.hand.group.quaternion),
      );
      expect(parts.twist).toBeLessThanOrEqual(WRIST_MAX_TWIST_DEGREES + 1e-3);
      expect(parts.swing).toBeLessThanOrEqual(WRIST_MAX_SWING_DEGREES + 1e-3);
    }
  });
});

describe("handQuaternionFromForearm", () => {
  it("aligns the hand with the forearm instead of world horizontal", () => {
    const elbow = new THREE.Vector3(-0.3, 1.16, 0.08);
    const wrist = new THREE.Vector3(-0.16, 1.27, 0.34);
    const quaternion = handQuaternionFromForearm(elbow, wrist);
    const handForward = new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion);
    const forearmDirection = wrist.clone().sub(elbow).normalize();
    const palmNormal = new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion);

    expect(handForward.dot(forearmDirection)).toBeCloseTo(1, 10);
    expect(Math.abs(palmNormal.dot(forearmDirection))).toBeLessThan(1e-10);
    expect(palmNormal.y).toBeGreaterThan(0);
  });

  it("places the ball over the finger-base contact point after hand rotation", () => {
    const ballCentre = new THREE.Vector3(-0.2, 1.2, 0.36);
    const orientation = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0.35, -0.2, 0.18),
    );
    const wrist = wristPositionForPalmContact(
      ballCentre,
      orientation,
      0.087,
      0.045,
    );
    const reconstructedBallCentre = new THREE.Vector3(0, 0.045, 0.087)
      .applyQuaternion(orientation)
      .add(wrist);

    expect(reconstructedBallCentre.distanceTo(ballCentre)).toBeLessThan(1e-12);
  });
});
