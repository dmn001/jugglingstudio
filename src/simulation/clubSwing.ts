import * as THREE from "three";
import type { Hand, ThrowStyle } from "../core/types";

export type SpinOverride = "auto" | 0 | 1 | 2 | 3 | 4 | 5;
let globalSpinOverride: SpinOverride = "auto";

export function setGlobalSpinOverride(spins: SpinOverride) {
  globalSpinOverride = spins;
}

export function clubFlightTurns(
  throwValue: number,
  style?: ThrowStyle,
  patternBallCount?: number,
  spinOverride?: number,
): number {
  // A routine line can ask for its own spin count; otherwise the Club spins
  // selector, and then the throw value's family, decide.
  if (spinOverride !== undefined) {
    return spinOverride;
  }
  if (globalSpinOverride !== "auto") {
    return globalSpinOverride;
  }

  // 1 is a quick throw, it should be a flat (0 spins).
  if (throwValue <= 1) {
    return 0;
  }
  // Standard odd-number cascade throws: 3 = single, 5 = double, 7 = triple.
  // Even/custom values use the nearest lower whole-spin family.
  const spins = Math.max(1, Math.floor(throwValue / 2));
  // A five-object backcross leaves from behind the back and wraps the club at
  // least twice, and a taller throw keeps adding rotation with its extra flight
  // time: a five-up turn's seven-height clubs spin like any other 7.
  return style === "backcross" && patternBallCount === 5 ? Math.max(2, spins) : spins;
}

/**
 * The axis a club's flight plane sweeps about.
 *
 * A backcross releases low and behind the spine and travels across the back, so
 * it sweeps in the plane of the performer's back and spins the opposite way to a
 * standard tumble. Holds and quick passes stay standard, and a same-hand throw
 * never crosses, so those keep the frontal release-to-catch plane.
 *
 * An overhead throw keeps that plane but tumbles the other way. A standard
 * throw tips the club's body back towards the juggler; an overhead one is
 * pressed up from the club leaning back over the shoulder, so its body tips
 * forward over the top, away from the juggler, and comes down to be caught
 * leaning back again.
 *
 * A shoulder throw, an even backcross back to the same hand, tumbles that same way. The
 * club hangs fat end down from the hand behind the hip, the forearm swings it forward and
 * up, so the fat end trails back and up and carries on over the top towards the front, in
 * a sagittal-plane arc beside the body. Spun the cascade way it went round backwards.
 */
export function clubFlightAxis(
  style: ThrowStyle | undefined,
  value: number,
  sourceHand: Hand,
  destinationHand: Hand,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  const backcross = value >= 3 && style === "backcross" && sourceHand !== destinationHand;
  // The sign is what sets the spin direction: a right-hand backcross unwinds the
  // other way from a standard tumble, and the left hand mirrors it.
  if (backcross) return target.set(sourceHand === "right" ? 1 : -1, 0, 0);
  const shoulder = value >= 3 && style === "backcross" && sourceHand === destinationHand;
  const albert = value >= 3 && style === "albert";
  return target.set(0, 0, value >= 3 && (style === "overhead" || shoulder || albert) ? -1 : 1);
}

export function clubFlightPlaneNormal(
  awayFromBody: THREE.Vector3,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  const forward = awayFromBody.clone();
  forward.y = 0;
  if (forward.lengthSq() < 1e-8) forward.set(0, 0, 1);
  forward.normalize();
  return target.crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
}

function localAxisInPlane(
  orientation: THREE.Quaternion,
  planeNormal: THREE.Vector3,
  localAxis: THREE.Vector3,
): THREE.Vector3 {
  const axis = localAxis.clone().applyQuaternion(orientation);
  axis.addScaledVector(planeNormal, -axis.dot(planeNormal));
  if (axis.lengthSq() < 1e-8) axis.set(0, 1, 0);
  return axis.normalize();
}

export function sampleClubFlightOrientation(
  release: THREE.Quaternion,
  catchOrientation: THREE.Quaternion,
  planeNormal: THREE.Vector3,
  progress: number,
  turns: number,
  target = new THREE.Quaternion(),
  forcePositiveCorrection = false,
): THREE.Quaternion {
  return samplePlanarFlightOrientation(
    release,
    catchOrientation,
    planeNormal,
    new THREE.Vector3(0, 1, 0),
    progress,
    turns,
    target,
    forcePositiveCorrection,
  );
}

function samplePlanarFlightOrientation(
  release: THREE.Quaternion,
  catchOrientation: THREE.Quaternion,
  planeNormal: THREE.Vector3,
  localAxis: THREE.Vector3,
  progress: number,
  turns: number,
  target: THREE.Quaternion,
  forcePositiveCorrection = false,
): THREE.Quaternion {
  const t = THREE.MathUtils.clamp(progress, 0, 1);
  const normal = planeNormal.clone().normalize();
  const releaseAxis = localAxisInPlane(release, normal, localAxis);
  const catchAxis = localAxisInPlane(catchOrientation, normal, localAxis);
  let correction = Math.atan2(
    normal.dot(new THREE.Vector3().crossVectors(releaseAxis, catchAxis)),
    THREE.MathUtils.clamp(releaseAxis.dot(catchAxis), -1, 1),
  );

  if (forcePositiveCorrection && correction < 0) {
    correction += Math.PI * 2;
  }

  // For flats (0 turns), we want the club to fly horizontally in the flight plane.
  // They stay horizontal throughout (fat end to the left)
  // rather than easing from the vertical hand pose.
  let flatTilt = 0;
  if (turns === 0) {
    // Tilt -90 degrees around the flight plane normal to lie flat with the fat end pointing left
    flatTilt = -Math.PI / 2;
  }

  // To prevent the club from violently twisting into the catching hand's mirrored grip at the end of the flight,
  // we separate the rotation into two parts:
  // 1. A flip-free tumble around the flight plane normal.
  // 2. A smooth interpolation of the club's local twist (around its Y axis) to match the hands at both ends.

  const startBase = new THREE.Quaternion().setFromUnitVectors(localAxis, releaseAxis);
  const endSpin = new THREE.Quaternion().setFromAxisAngle(normal, turns * Math.PI * 2 + correction);
  const endBase = startBase.clone().premultiply(endSpin);

  // Extract the twist around local Y required to match the exact release and catch orientations
  const twist0Quat = startBase.clone().invert().premultiply(release);
  const twist1Quat = endBase.clone().invert().premultiply(catchOrientation);

  // Convert quaternions (which only represent Y-axis rotations here) to angles
  const angle0 = 2 * Math.atan2(twist0Quat.y, twist0Quat.w);
  const angle1 = 2 * Math.atan2(twist1Quat.y, twist1Quat.w);

  let deltaTwist = (angle1 - angle0) % (Math.PI * 2);
  if (deltaTwist > Math.PI) deltaTwist -= Math.PI * 2;
  if (deltaTwist < -Math.PI) deltaTwist += Math.PI * 2;

  // Interpolate tumble and twist
  const angle = (turns * Math.PI * 2 + correction) * t + flatTilt;
  const spin = new THREE.Quaternion().setFromAxisAngle(normal, angle);
  const base = startBase.clone().premultiply(spin);

  const twistAngle = angle0 + deltaTwist * t;
  const twist = new THREE.Quaternion().setFromAxisAngle(localAxis, twistAngle);

  target.copy(twist).premultiply(base).normalize();

  // Blend the out-of-plane tilt at the edges so we perfectly match the hand IK
  // without canceling the club's natural spin.
  if (turns > 0) {
    if (t < 0.15) {
      const alpha = t / 0.15;
      const ease = alpha * alpha * (3 - 2 * alpha);
      // At t=0 (ease=0), we want the full out-of-plane tilt of the release grip.
      // The planar orientation at t=0 is (base * twist(angle0)). We want to rotate THAT to `release`.
      const pureTwist0 = new THREE.Quaternion().setFromAxisAngle(localAxis, angle0);
      const t0Planar = pureTwist0.premultiply(startBase).normalize();
      const tiltToRelease = release.clone().multiply(t0Planar.invert());

      // Slerp the tilt from full tilt (ease=0) to zero tilt (ease=1)
      const currentTilt = new THREE.Quaternion().slerp(tiltToRelease, 1 - ease);
      target.premultiply(currentTilt).normalize();
    } else if (t > 0.85) {
      const alpha = (t - 0.85) / 0.15;
      const ease = alpha * alpha * (3 - 2 * alpha);

      const pureTwist1 = new THREE.Quaternion().setFromAxisAngle(localAxis, angle1);
      const t1Planar = pureTwist1.premultiply(endBase).normalize();
      const tiltToCatch = catchOrientation.clone().multiply(t1Planar.invert());

      const currentTilt = new THREE.Quaternion().slerp(tiltToCatch, ease);
      target.premultiply(currentTilt).normalize();
    }
  }

  return target;
}

export function sampleRingFlightOrientation(
  release: THREE.Quaternion,
  progress: number,
  turns: number,
  target = new THREE.Quaternion(),
): THREE.Quaternion {
  // The torus geometry is rotated so its face normal points along local X
  // (sideways). Spin around X like a wheel on its axle so the ring keeps
  // facing the same direction for the entire flight.
  const angle =
    THREE.MathUtils.clamp(progress, 0, 1) * turns * Math.PI * 2;
  return target
    .copy(release)
    .multiply(
      new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(1, 0, 0),
        angle,
      ),
    )
    .normalize();
}
