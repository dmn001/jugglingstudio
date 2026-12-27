import * as THREE from "three";

export function dampingAlpha(deltaSeconds: number, response: number): number {
  return 1 - Math.exp(-Math.max(0, deltaSeconds) * response);
}

/**
 * Near clipping plane for a given camera distance. Depth precision across a large
 * scene (such as the rooftop city) is governed almost entirely by `near`, so raising
 * it as the camera zooms out prevents distant thin surfaces from z-fighting while
 * keeping first-person POV at 5 cm so props passing close to the eyes never clip.
 */
export function cameraNearForDistance(distance: number, isFirstPerson: boolean): number {
  if (isFirstPerson) return 0.05;
  return THREE.MathUtils.clamp(distance * 0.015, 0.05, 4);
}

/**
 * Advances a camera one damped step toward a goal frame by orbiting around the
 * target rather than lerping straight through it. Moving directly from +z to -z
 * (as Front view does after a 180° turn) would otherwise pass through the target
 * and get pinned at OrbitControls' minDistance, zoomed into the top of the pattern.
 */
export function stepOrbitFrameEase(
  position: THREE.Vector3,
  target: THREE.Vector3,
  goalPosition: THREE.Vector3,
  goalTarget: THREE.Vector3,
  alpha: number,
): void {
  const fromOffset = position.clone().sub(target);
  const toOffset = goalPosition.clone().sub(goalTarget);
  const fromDistance = fromOffset.length();
  const toDistance = toOffset.length();

  target.lerp(goalTarget, alpha);

  if (fromDistance < 1e-6 || toDistance < 1e-6) {
    position.lerp(goalPosition, alpha);
    return;
  }

  const fromDir = fromOffset.divideScalar(fromDistance);
  const toDir = toOffset.divideScalar(toDistance);
  let turn: THREE.Quaternion;
  if (fromDir.dot(toDir) < -0.999) {
    const axis = Math.abs(fromDir.y) < 0.99
      ? new THREE.Vector3(0, 1, 0)
      : new THREE.Vector3(1, 0, 0);
    turn = new THREE.Quaternion().setFromAxisAngle(axis, Math.PI);
  } else {
    turn = new THREE.Quaternion().setFromUnitVectors(fromDir, toDir);
  }

  const direction = fromDir
    .applyQuaternion(new THREE.Quaternion().slerp(turn, alpha))
    .normalize();
  const distance = THREE.MathUtils.lerp(fromDistance, toDistance, alpha);
  position.copy(target).addScaledVector(direction, distance);
}

export function applyViewPan(
  forward: THREE.Vector3,
  up: THREE.Vector3,
  yaw: number,
  pitch: number,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  target.copy(forward).normalize().applyAxisAngle(up, yaw);
  const right = target.clone().cross(up).normalize();
  return target.applyAxisAngle(right, pitch).normalize();
}

export type PerspectiveFrame = {
  distance: number;
  targetY: number;
};

export function fitPerspectiveFrame(
  minY: number,
  maxY: number,
  width: number,
  verticalFovDegrees: number,
  aspect: number,
  bottomMargin = 0.025,
  topMargin = 0.12,
): PerspectiveFrame {
  const safeHeight = Math.max(maxY - minY, 0.1);
  const tangent = Math.tan(THREE.MathUtils.degToRad(verticalFovDegrees) / 2);
  const usableVerticalNdc = Math.max(0.2, 2 - bottomMargin - topMargin);
  const usableHorizontalNdc = 1.84;
  const verticalDistance = safeHeight / usableVerticalNdc / tangent;
  const horizontalDistance =
    Math.max(width, 0.1) /
    usableHorizontalNdc /
    tangent /
    Math.max(aspect, 0.1);
  const distance = Math.max(verticalDistance, horizontalDistance);

  // Keep the feet pinned just above the lower edge even when width, rather
  // than height, determines the required camera distance.
  const targetY = minY + (1 - bottomMargin) * distance * tangent;
  return { distance, targetY };
}

export type PointsPerspectiveFrame = PerspectiveFrame & {
  /** Lowest framed height, clamped to the floor under the cast. */
  minY: number;
  /** How far the nearest framed point sits in front of the target plane, in metres. */
  nearOffset: number;
};

/**
 * Fits points that stand at different depths. `fitPerspectiveFrame` measures a
 * pattern as if everything sat at the target's depth, which crops the near side of
 * a deep cast - the closest jugglers of a wide ring project below the bottom edge.
 * This evaluates each point at its own depth instead: the camera moves back until
 * the widest point fits, and the lower edge is pinned to the nearest feet, so a
 * ring is lowered into view rather than cropped.
 *
 * `points` are in world space and `centre` carries the horizontal centre (its y is
 * ignored, so the standing-performer floor below applies). The empty and
 * single-point cases keep the standing-performer floor and apex that the flat fit
 * starts from.
 */
export function fitPerspectiveFramePoints(
  points: THREE.Vector3[],
  centre: THREE.Vector3,
  back: THREE.Vector3,
  verticalFovDegrees: number,
  aspect: number,
  padding = 0,
  bottomMargin = 0.025,
  topMargin = 0.12,
): PointsPerspectiveFrame {
  const tangent = Math.tan(THREE.MathUtils.degToRad(verticalFovDegrees) / 2);
  const usableVerticalNdc = Math.max(0.2, 2 - bottomMargin - topMargin);
  const usableHorizontalFraction = 0.92;
  const forward = back.clone().multiplyScalar(-1);
  const right = forward.cross(new THREE.Vector3(0, 1, 0)).normalize();

  let minY = 0;
  let maxY = 2.15;
  let nearOffset = 0;
  let requiredDistance = 0;
  for (const point of points) {
    const dx = point.x - centre.x;
    const dz = point.z - centre.z;
    // Positive offset is toward the camera, so its depth is `distance - offset`.
    const offset = dx * back.x + (point.y - centre.y) * back.y + dz * back.z;
    minY = Math.min(minY, point.y - padding);
    maxY = Math.max(maxY, point.y + padding);
    nearOffset = Math.max(nearOffset, offset);
    const horizontal = Math.abs(dx * right.x + dz * right.z);
    requiredDistance = Math.max(
      requiredDistance,
      (horizontal + padding) / (tangent * aspect * usableHorizontalFraction) + offset,
    );
  }
  minY = Math.max(0, minY);
  const verticalDistance = (maxY - minY) / usableVerticalNdc / tangent + nearOffset;
  const distance = Math.max(verticalDistance, requiredDistance, 0.1);
  // The nearest feet sit bottomMargin above the bottom edge, and the target only
  // rises for the depth in front of it: that is what lowers a ring into view.
  const targetY = minY + (1 - bottomMargin) * Math.max(0, distance - nearOffset) * tangent;
  return { distance, targetY, minY, nearOffset };
}

/**
 * How far up a camera looking straight down has to be for a crowd to fill the frame. Only what is
 * near the ground is fitted: throws that rise towards the camera may leave the shot for a moment.
 */
export function fitOverheadDistance(
  points: THREE.Vector3[],
  centre: THREE.Vector3,
  verticalFovDegrees: number,
  aspect: number,
): number {
  const tangent = Math.tan(THREE.MathUtils.degToRad(verticalFovDegrees) / 2);
  const crowdHeight = 2.15, usableFraction = 0.84;
  let distance = 0.1;
  for (const point of points) {
    if (point.y > crowdHeight) continue;
    const across = Math.max(Math.abs(point.x - centre.x) / aspect, Math.abs(point.z - centre.z));
    distance = Math.max(distance, across / (tangent * usableFraction) + point.y - centre.y);
  }
  return distance;
}

function minimumJerk(progress: number): number {
  const t = THREE.MathUtils.clamp(progress, 0, 1);
  return 10 * t ** 3 - 15 * t ** 4 + 6 * t ** 5;
}

export function queuedTurnZoomAmount(
  beat: number,
  secondsPerBeat: number,
  queueStartBeat: number,
  queueEndBeat: number,
  transitionSeconds = 0.7,
  /** The zoom back in after the queue is done: a turn's own catch round, say. */
  returnSeconds = transitionSeconds,
): number {
  const transitionBeats = transitionSeconds / Math.max(secondsPerBeat, 0.001);
  const returnBeats = returnSeconds / Math.max(secondsPerBeat, 0.001);
  if (beat < queueStartBeat) {
    return minimumJerk(
      (beat - (queueStartBeat - transitionBeats)) / transitionBeats,
    );
  }
  if (beat <= queueEndBeat) return 1;
  return 1 - minimumJerk((beat - queueEndBeat) / returnBeats);
}

/** The most a POV view may aim below its apex, in the frame's own degrees. */
const MAX_POV_FRAMING_OFFSET_DEGREES = 36;

export function defaultPovForward(
  eye: THREE.Vector3,
  apex: THREE.Vector3,
  verticalFovDegrees: number,
  targetScreenFraction = 0.4,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  const offset = apex.clone().sub(eye);
  const horizontalDistance = Math.max(0.12, Math.hypot(offset.x, offset.z));
  const apexElevation = Math.atan2(offset.y, horizontalDistance);
  // How far below the apex to aim. The default 90-degree view aims 0.4 of itself, or 36
  // degrees, which puts the apex near the top edge and the pattern across the middle.
  // Letting that scale with the field of view aims a wider view further down still - past
  // the height of the pattern itself - which lifts the pattern above the centre and leaves
  // the frame pointing at the ground, so the offset is capped at the designed value.
  const framingOffset = THREE.MathUtils.degToRad(
    Math.min(verticalFovDegrees * targetScreenFraction, MAX_POV_FRAMING_OFFSET_DEGREES),
  );
  const cameraElevation = THREE.MathUtils.clamp(
    apexElevation - framingOffset,
    THREE.MathUtils.degToRad(-10),
    THREE.MathUtils.degToRad(65),
  );
  const yaw = Math.atan2(offset.x, offset.z);
  const horizontalScale = Math.cos(cameraElevation);
  return target.set(
    Math.sin(yaw) * horizontalScale,
    Math.sin(cameraElevation),
    Math.cos(yaw) * horizontalScale,
  ).normalize();
}
