import * as THREE from "three";

export const UPPER_ARM_LENGTH = 0.34;
export const FOREARM_LENGTH = 0.33;
/** Largest elbow travel along its solution circle in one update, in metres. */
const MAX_ELBOW_STEP = 0.03;
/** Human joint limits. Poses are clamped to these, never beyond. */
export const ELBOW_MAX_FLEXION_DEGREES = 145;
export const WRIST_MAX_TWIST_DEGREES = 90;
export const WRIST_MAX_SWING_DEGREES = 70;

const ELBOW_MAX_FLEXION = THREE.MathUtils.degToRad(ELBOW_MAX_FLEXION_DEGREES);
const WRIST_MAX_TWIST = THREE.MathUtils.degToRad(WRIST_MAX_TWIST_DEGREES);
const WRIST_MAX_SWING = THREE.MathUtils.degToRad(WRIST_MAX_SWING_DEGREES);

/**
 * Closest the wrist may come to the shoulder. Below this the elbow would have
 * to fold past its flexion limit, which is what previously let the solver tuck
 * the hand into the ribs.
 */
export const MINIMUM_REACH = Math.sqrt(
  UPPER_ARM_LENGTH ** 2 + FOREARM_LENGTH ** 2 -
  2 * UPPER_ARM_LENGTH * FOREARM_LENGTH * Math.cos(Math.PI - ELBOW_MAX_FLEXION),
);

/**
 * Clamps a rotation to an angle limit without changing its axis.
 */
function clampRotationAngle(
  rotation: THREE.Quaternion,
  maxAngle: number,
): THREE.Quaternion {
  const angle = 2 * Math.acos(
    THREE.MathUtils.clamp(Math.abs(rotation.w), 0, 1),
  );
  if (angle <= maxAngle || angle < 1e-6) return rotation;
  const axis = new THREE.Vector3(rotation.x, rotation.y, rotation.z);
  if (rotation.w < 0) axis.multiplyScalar(-1);
  if (axis.lengthSq() < 1e-12) return rotation;
  return new THREE.Quaternion().setFromAxisAngle(axis.normalize(), maxAngle);
}

/**
 * Limits a hand rotation expressed relative to the forearm to the wrist's range
 * of motion. The forearm direction is the relative frame's +Z, so rotation
 * about Z is pronation/supination and the remainder is flexion, extension and
 * deviation. Without this a club grip asks for about 140 degrees of pronation.
 */
export function limitWristRotation(
  relative: THREE.Quaternion,
  target = new THREE.Quaternion(),
): THREE.Quaternion {
  const signed = relative.w < 0
    ? new THREE.Quaternion(-relative.x, -relative.y, -relative.z, -relative.w)
    : relative.clone();
  const projection = signed.z;
  const twist = Math.hypot(projection, signed.w) < 1e-6
    ? new THREE.Quaternion()
    : new THREE.Quaternion(0, 0, projection, signed.w).normalize();
  const swing = signed.clone().multiply(twist.clone().invert()).normalize();
  return target
    .copy(clampRotationAngle(swing, WRIST_MAX_SWING))
    .multiply(clampRotationAngle(twist, WRIST_MAX_TWIST))
    .normalize();
}

export type ArmSolution = {
  elbow: THREE.Vector3;
  wrist: THREE.Vector3;
  reachable: boolean;
};

/**
 * Builds the hand frame from a palm reference. Local +Z follows the forearm and
 * +Y is the palm normal, so the hand, wrist and a held club stay collinear. The
 * reference is projected perpendicular to the forearm to give the palm normal,
 * and `fallback` covers the pose where the reference is parallel to the forearm.
 */
function handFrameFromReference(
  reference: THREE.Vector3,
  fallback: THREE.Vector3,
  forward: THREE.Vector3,
  target = new THREE.Quaternion(),
): THREE.Quaternion {
  const palm = reference.clone().addScaledVector(forward, -reference.dot(forward));
  if (palm.lengthSq() < 1e-8) {
    palm.copy(fallback).addScaledVector(forward, -fallback.dot(forward));
  }
  if (palm.lengthSq() < 1e-8) palm.set(0, 0, forward.y >= 0 ? -1 : 1);
  palm.normalize();
  return target.setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(
      new THREE.Vector3().crossVectors(palm, forward).normalize(),
      palm,
      forward,
    ),
  );
}

/**
 * The way the palm faces through a swing in the front-to-back plane: the forearm's
 * direction turned a quarter turn forward and up within that plane. It is square to the
 * forearm however the arm swings, so it never runs along it.
 */
export function swingPalm(forearm: THREE.Vector3, side: number, target = new THREE.Vector3()): THREE.Vector3 {
  target.set(0, forearm.z, -forearm.y);
  if (target.lengthSq() < 1e-6) return target.set(-side, 0, 0);
  return target.normalize();
}

export function handQuaternionFromForearm(
  elbow: THREE.Vector3,
  wrist: THREE.Vector3,
  target = new THREE.Quaternion(),
  shoulder?: THREE.Vector3,
  shoulderSwing?: { side: number; weight: number; invertPalm?: boolean },
): THREE.Quaternion {
  const forward = wrist.clone().sub(elbow).normalize();

  // The palm reference is body-up, which is the grip every front throw and catch
  // uses. Once the hand is behind the shoulder plane it is crossing the lower
  // back, where body-up has no roll because the forearm hangs close to vertical;
  // the upper arm gives the palm a stable direction there, and it points up and
  // back in exactly that pose. A body-up frame whipped the hand and the club
  // round by 180 degrees in the middle of a backcross carry.
  const reference = new THREE.Vector3(0, 1, 0);
  if (shoulder) {
    reference.lerp(
      shoulder.clone().sub(elbow).normalize(),
      THREE.MathUtils.smoothstep(shoulder.z - wrist.z, 0.15, 0.35),
    );
  }
  // A shoulder throw swings a nearly straight arm back past the hip on its own side, so the
  // upper arm points along the forearm and gives no roll either, and body-up runs along the
  // forearm where the arm hangs straight down. The palm instead faces the way the arm is
  // swinging: square to the forearm in the front-to-back plane, so forward with the arm
  // hanging and up with it reaching forward to catch, which is the ordinary catching grip.
  if (shoulderSwing && shoulderSwing.weight > 0) {
    const palmDir = swingPalm(forward, shoulderSwing.side);
    if (shoulderSwing.invertPalm) palmDir.multiplyScalar(-1);
    reference.lerp(palmDir, THREE.MathUtils.clamp(shoulderSwing.weight, 0, 1));
  }
  const fallback = new THREE.Vector3(0, 0, forward.y >= 0 ? -1 : 1);
  return handFrameFromReference(reference, fallback, forward, target);
}

export function wristPositionForPalmContact(
  ballCentre: THREE.Vector3,
  handOrientation: THREE.Quaternion,
  palmCentreForward: number,
  ballCentreAbovePalm: number,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  const wristToBall = new THREE.Vector3(
    0,
    ballCentreAbovePalm,
    palmCentreForward,
  ).applyQuaternion(handOrientation);
  return target.copy(ballCentre).sub(wristToBall);
}

export function solveAnatomicalArm(
  shoulder: THREE.Vector3,
  requestedWrist: THREE.Vector3,
  side: -1 | 1,
  previousElbow?: THREE.Vector3,
  elbowOpenness = 0,
  keepElbowLow = 0,
  overheadStyle = 0,
  /** How far the overhead elbow opens out from straight ahead (0 = in front of the shoulder). */
  overheadElbowOut = 0.3,
  millsOver = 0,
): ArmSolution {
  const shoulderToTarget = requestedWrist.clone().sub(shoulder);
  const requestedDistance = shoulderToTarget.length();
  // The elbow itself may not fold past its flexion limit, so the wrist can
  // never be pulled closer to the shoulder than that limit allows.
  const minimumReach = MINIMUM_REACH;
  const maximumReach = UPPER_ARM_LENGTH + FOREARM_LENGTH - 0.001;
  const distance = THREE.MathUtils.clamp(
    requestedDistance,
    minimumReach,
    maximumReach,
  );
  const direction =
    requestedDistance > 1e-8
      ? shoulderToTarget.multiplyScalar(1 / requestedDistance)
      : new THREE.Vector3(0, -1, 0);
  const wrist = shoulder.clone().addScaledVector(direction, distance);
  const along =
    (UPPER_ARM_LENGTH ** 2 - FOREARM_LENGTH ** 2 + distance ** 2) /
    (2 * distance);
  const circleRadius = Math.sqrt(
    Math.max(UPPER_ARM_LENGTH ** 2 - along ** 2, 0),
  );
  const circleCentre = shoulder.clone().addScaledVector(direction, along);

  // A relaxed juggling arm hangs down and slightly forward/outward from the
  // shoulder. We use a pole vector whose forward/backward tilt depends on the
  // hand's reach, ensuring elbows stay forward for normal throws but tuck 
  // safely backwards for backcrosses to prevent flipping.
  const reachZ = requestedWrist.z - shoulder.z;
  const preferredZ = THREE.MathUtils.lerp(-1.0, 0.2, THREE.MathUtils.smoothstep(reachZ, -0.1, 0.3));
  const preferredDirection = new THREE.Vector3(
    side * 0.05,
    -1.0,
    preferredZ,
  );
  const preferredBend = preferredDirection
    .addScaledVector(direction, -preferredDirection.dot(direction))
    .normalize();

  if (preferredBend.lengthSq() < 1e-8) {
    preferredBend.set(-side, 0, 0);
  }

  const bendDirection = preferredBend.clone();
  if (elbowOpenness > 0) {
    // Club throws keep the elbow slightly flared from the torso to give the 
    // forearm a clearer catching angle without changing limb length.
    const outwardZ = THREE.MathUtils.lerp(-0.5, 0.3, THREE.MathUtils.smoothstep(reachZ, -0.1, 0.3));
    const outwardPole = new THREE.Vector3(side * 0.3, -1.0, outwardZ);
    outwardPole.addScaledVector(direction, -outwardPole.dot(direction));
    if (outwardPole.lengthSq() > 1e-8) {
      bendDirection.lerp(
        outwardPole.normalize(),
        0.36 * THREE.MathUtils.clamp(elbowOpenness, 0, 1),
      ).normalize();
    }
  }
  if (millsOver > 0) {
    // In Mills Mess the crossed-over arm stays relaxed below the shoulder (never chicken-winged
    // above horizontal) while bringing the elbow gently forward to clear the lower forearm.
    const overPole = new THREE.Vector3(side * 0.10, -1.0, 0.25);
    overPole.addScaledVector(direction, -overPole.dot(direction));
    if (overPole.lengthSq() > 1e-8) {
      bendDirection.lerp(overPole.normalize(), 0.55 * THREE.MathUtils.clamp(millsOver, 0, 1)).normalize();
    }
  }
  // High throws need abducted shoulders; rear reaches need an elbow pole
  // outside and behind the ribs. The narrow standard track can select the
  // opposite IK branch when a backcross passes behind the shoulder.
  const overhead = THREE.MathUtils.smoothstep(requestedWrist.y - shoulder.y, 0.08, 0.36) * (1 - THREE.MathUtils.clamp(millsOver, 0, 1));
  // Only a hand that is genuinely behind the shoulder plane counts as a rear
  // reach; a half-applied rear pole raises the elbow while the hand is still in
  // front of the chest.
  const behind = THREE.MathUtils.smoothstep(shoulder.z - requestedWrist.z, 0.1, 0.26);
  // An overhead pattern cradles the ball below a raised elbow, so its hand sits
  // only a little above the shoulder and the reach test above would under-rate it.
  // The selected style asks for the abducted pose outright across the whole
  // stroke, and it also has to release the narrow track that would tuck the elbow
  // back in beside the ribs.
  const style = THREE.MathUtils.clamp(overheadStyle, 0, 1);
  const abducted = Math.max(overhead, behind, style);
  // The reach-driven poses (a high or rear hand) and the overhead throw style
  // each carry their own weight. Folded into one, a part-blended overhead style
  // also switched on the raised, flared elbow of a high reach while the hand was
  // only at shoulder height, and the elbow rose above the shoulder on the way
  // from an overhead catch down to a backcross.
  const reachWeight = Math.max(overhead, behind);
  const poseWeight = abducted;

  // Safely constrain the elbow to stay tucked near the body's X coordinate,
  // falling back to the pure pole vector for extreme reaches to prevent inversion.
  const xAxisInBendPlane = new THREE.Vector3(1, 0, 0).addScaledVector(direction, -direction.x);
  const xProjectionLength = xAxisInBendPlane.length();
  if (circleRadius > 1e-4 && xProjectionLength > 1e-4) {
    xAxisInBendPlane.multiplyScalar(1 / xProjectionLength);
    const aroundArmAxis = new THREE.Vector3().crossVectors(direction, xAxisInBendPlane).normalize();
    const desiredElbowX = shoulder.x + side * THREE.MathUtils.lerp(0.015, 0.085, THREE.MathUtils.clamp(elbowOpenness, 0, 1));
    const targetCosine = (desiredElbowX - circleCentre.x) / (circleRadius * xProjectionLength);

    // Release the narrow track for overhead and behind-the-back poses. The
    // tucked-elbow track and the rear pole vector contradict each other there,
    // and the solver would flick between the two IK branches. A backcross keeps
    // the elbow low outright, so the track is dropped entirely.
    const constraintWeight = keepElbowLow || millsOver > 0 ? 0 : (1 - abducted) *
      (1 - THREE.MathUtils.smoothstep(Math.abs(targetCosine), 0.7, 1.0));
    if (constraintWeight > 0) {
      const cosine = THREE.MathUtils.clamp(targetCosine, -1, 1);
      const sine = Math.sqrt(Math.max(1 - cosine ** 2, 0));
      const optionA = xAxisInBendPlane.clone().multiplyScalar(cosine).addScaledVector(aroundArmAxis, sine);
      const optionB = xAxisInBendPlane.clone().multiplyScalar(cosine).addScaledVector(aroundArmAxis, -sine);

      const bestOption = optionA.dot(bendDirection) >= optionB.dot(bendDirection) ? optionA : optionB;
      bendDirection.lerp(bestOption, constraintWeight).normalize();
    }
  }

  if (keepElbowLow > 0 || poseWeight > 0) {
    // A backcross wind-up drops the upper arm to hang beside the ribs, then
    // pivots the elbow to an L so the hand carries the club down past the hip.
    // Further behind, the elbow moves out behind the ribs for the release.
    // Swinging it wide or lifting it folds the forearm across the chest.
    const lowPole = new THREE.Vector3(-side * 0.10, -1.0, -0.30)
      .lerp(new THREE.Vector3(-side * 0.20, -0.80, -0.30), behind);
    // Overhead throws hold the upper arm up and out so the elbow rises above the
    // cradled hand, with the forearm coming forward and inward under the ball: the
    // elbow is the high point of the arm while the ball is caught, and the hand
    // drives up past it on the throw. A mostly downward pole instead drives the
    // elbow in front of the chest, which reads as a tucked-in throw.
    const highPole = new THREE.Vector3(side * 1.0, 0.9, 0.20)
      .lerp(new THREE.Vector3(side * 0.30, -0.30, -0.86), behind);
    // The overhead throw style is juggled with the elbows in: the upper arm is
    // raised forward, so the elbow sits in front of the chest, below and a
    // little outside the hand, and the forearm stands upright under the prop.
    // Swinging the elbow out beside the shoulder instead reads as flapping.
    // Forward under the hand only once the hand is up by the neck. Below the
    // shoulder the arm itself points forward and down, a forward pole is then
    // nearly along the arm, and what is left of it points up: the elbow jumped
    // above the shoulder part way through a carry into an overhead throw.
    const lift = THREE.MathUtils.smoothstep(requestedWrist.y - shoulder.y, -0.1, 0.12);
    const stylePole = new THREE.Vector3(side * overheadElbowOut, -1.0, -0.1)
      .lerp(new THREE.Vector3(side * overheadElbowOut, -0.45, 1.0), lift)
      .normalize();
    highPole.normalize().multiplyScalar(reachWeight * (1 - style)).addScaledVector(stylePole, style);
    if (highPole.lengthSq() < 1e-8) highPole.copy(stylePole);
    highPole.normalize();

    const pole = highPole.lerp(lowPole, keepElbowLow);
    pole.addScaledVector(direction, -pole.dot(direction));
    if (pole.lengthSq() > 1e-8) {
      bendDirection.lerp(pole.normalize(), Math.max(keepElbowLow, poseWeight)).normalize();
    }
  }

  if (previousElbow && circleRadius > 0.01) {
    const previousBend = previousElbow.clone().sub(circleCentre);
    previousBend.addScaledVector(direction, -previousBend.dot(direction));
    // Always steer the elbow from its previous position along the solution
    // circle, large pose changes included: switched off for those, it let
    // the elbow jump to the opposite branch inside a single frame.
    if (previousBend.lengthSq() > 1e-8) {
      previousBend.normalize();
      const angle = Math.atan2(direction.dot(new THREE.Vector3().crossVectors(previousBend, bendDirection)), previousBend.dot(bendDirection));
      // Follow the solution circle in small steps, so a large pose change
      // steers the elbow around the circle instead of flipping it to the far
      // branch: the elbow may not travel more than MAX_ELBOW_STEP per update.
      const maxAngle = THREE.MathUtils.clamp(MAX_ELBOW_STEP / circleRadius, 0, Math.PI);
      bendDirection.copy(previousBend.applyAxisAngle(direction, THREE.MathUtils.clamp(angle, -maxAngle, maxAngle)));
    }
  }
  if (keepElbowLow > 0) {
    const behindBound = circleRadius > 1e-4
      ? (requestedWrist.z - circleCentre.z) / circleRadius
      : 0;
    const clampedBend = bendDirection.clone();
    clampedBend.y = Math.min(clampedBend.y, 0);
    if (side * clampedBend.x < 0) clampedBend.x = 0;
    clampedBend.z = Math.min(
      clampedBend.z,
      THREE.MathUtils.clamp(behindBound, -1, 1),
    );
    if (clampedBend.lengthSq() < 1e-6) {
      clampedBend.set(-side, 0, THREE.MathUtils.clamp(behindBound, -1, 1));
    }
    clampedBend.normalize();
    bendDirection.lerp(clampedBend, keepElbowLow).normalize();
  }
  const elbow = circleCentre.clone().addScaledVector(
    bendDirection,
    circleRadius,
  );

  return {
    elbow,
    wrist,
    reachable:
      requestedDistance >= minimumReach && requestedDistance <= maximumReach,
  };
}
