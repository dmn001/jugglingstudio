import * as THREE from "three";
import { BALL_RADIUS_METRES, EARTH_GRAVITY_METRES_PER_SECOND_SQUARED } from "./physicalModel";

/**
 * How a dropped prop falls, lands and comes to rest, by kind. A ball bounces and rolls to a
 * stop. A club tumbles as it falls, clatters, and drops flat onto its bulb and knob - the
 * handle end a little lower, as a real club lies - then slides and turns to a stop. A ring
 * that lands moving rolls away on its edge, then wobbles down flat once it slows.
 *
 * Pure, so it can be tested without a renderer. The geometry matches the props JugglingRenderer
 * draws: a club's long axis is its local +y (the bulb's end), a ring's face is its local xy plane.
 */

export type DropKind = "ball" | "club" | "ring";

export type DroppedProp = {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  /** Radians a second about each world axis. */
  angularVelocity: THREE.Vector3;
  quaternion: THREE.Quaternion;
};

/** Where a club touches the floor lying down: the bulb's widest point and the knob. */
const CLUB_BULB = { along: 0.105, radius: 0.045 };
const CLUB_KNOB = { along: -0.295, radius: 0.017 };
/** The tilt of a club lying on the floor, handle end down, and how high its centre sits then. */
const CLUB_REST_TILT = Math.atan2(CLUB_BULB.radius - CLUB_KNOB.radius, CLUB_BULB.along - CLUB_KNOB.along);
const CLUB_REST_HEIGHT = CLUB_BULB.radius - CLUB_BULB.along * Math.tan(CLUB_REST_TILT);
/** The ring's outer radius and half its thickness. */
const RING_RADIUS = 0.16;
const RING_HALF_THICKNESS = 0.004;
/** Below this speed, in metres a second, a rolling ring falls over. */
const RING_ROLL_SPEED = 0.5;

const UP = new THREE.Vector3(0, 1, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

/** How high the prop's centre is when it is on the floor, in its current state. */
function restHeight(kind: DropKind, prop: DroppedProp): number {
  if (kind === "ball") return BALL_RADIUS_METRES;
  if (kind === "club") return CLUB_REST_HEIGHT;
  // A ring stood on its edge is as high as its radius; lying flat, as high as half its thickness.
  const face = AXIS_Z.clone().applyQuaternion(prop.quaternion);
  return RING_HALF_THICKNESS + (RING_RADIUS - RING_HALF_THICKNESS) * Math.sqrt(Math.max(0, 1 - face.y * face.y));
}

/** Turns `prop` towards the orientation where its `axis` (local) points along `target` (world), by `amount`. */
function turnAxisTowards(prop: DroppedProp, axis: THREE.Vector3, target: THREE.Vector3, amount: number): void {
  const current = axis.clone().applyQuaternion(prop.quaternion);
  const align = new THREE.Quaternion().setFromUnitVectors(current, target);
  const goal = align.multiply(prop.quaternion);
  prop.quaternion.slerp(goal, Math.min(1, amount)).normalize();
}

/** Spins the prop by its angular velocity for `dt` seconds. */
function spin(prop: DroppedProp, dt: number): void {
  const rate = prop.angularVelocity.length();
  if (rate < 1e-6) return;
  const turn = new THREE.Quaternion().setFromAxisAngle(prop.angularVelocity.clone().divideScalar(rate), rate * dt);
  prop.quaternion.premultiply(turn).normalize();
}

/** Moves a dropped prop on by `dt` seconds. */
export function stepDroppedProp(kind: DropKind, prop: DroppedProp, dt: number): void {
  prop.position.addScaledVector(prop.velocity, dt);
  prop.position.y -= 0.5 * EARTH_GRAVITY_METRES_PER_SECOND_SQUARED * dt * dt;
  prop.velocity.y -= EARTH_GRAVITY_METRES_PER_SECOND_SQUARED * dt;
  const floor = restHeight(kind, prop);
  const grounded = prop.position.y <= floor;
  if (!grounded) {
    // Tumbling through the air.
    spin(prop, dt);
    return;
  }

  prop.position.y = floor;
  const impact = Math.abs(prop.velocity.y);
  // A hard landing bounces a little and knocks the spin about; a soft one just stops.
  prop.velocity.y = impact > 0.25 ? impact * (kind === "ball" ? 0.18 : 0.12) : 0;
  if (impact > 0.25) prop.angularVelocity.multiplyScalar(0.5);
  const horizontal = new THREE.Vector3(prop.velocity.x, 0, prop.velocity.z);
  const speed = horizontal.length();

  if (kind === "ball") {
    const friction = Math.exp(-12 * dt);
    prop.velocity.x *= friction;
    prop.velocity.z *= friction;
    prop.angularVelocity.multiplyScalar(friction);
    spin(prop, dt);
    return;
  }

  if (kind === "club") {
    // Down flat on bulb and knob, keeping the way it is pointing; it can still turn on the spot.
    const pointing = AXIS_Y.clone().applyQuaternion(prop.quaternion).setY(0);
    if (pointing.lengthSq() < 1e-6) pointing.set(horizontal.x || 1, 0, horizontal.z);
    pointing.normalize();
    const lying = pointing.multiplyScalar(Math.cos(CLUB_REST_TILT)).addScaledVector(UP, Math.sin(CLUB_REST_TILT));
    turnAxisTowards(prop, AXIS_Y, lying, dt * 14);
    const friction = Math.exp(-9 * dt);
    prop.velocity.x *= friction;
    prop.velocity.z *= friction;
    prop.angularVelocity.set(0, prop.angularVelocity.y * Math.exp(-6 * dt), 0);
    spin(prop, dt);
    return;
  }

  // A ring.
  const face = AXIS_Z.clone().applyQuaternion(prop.quaternion);
  if (speed > RING_ROLL_SPEED) {
    // Rolling on its edge: upright, its face across the way it is going, turning like a wheel.
    const across = new THREE.Vector3(-horizontal.z, 0, horizontal.x).normalize();
    if (across.dot(face) < 0) across.negate();
    turnAxisTowards(prop, AXIS_Z, across, dt * 10);
    const friction = Math.exp(-0.9 * dt);
    prop.velocity.x *= friction;
    prop.velocity.z *= friction;
    prop.angularVelocity.set(horizontal.z, 0, -horizontal.x).divideScalar(RING_RADIUS);
  } else {
    // Too slow to stay up: it wobbles down flat and slides to a stop.
    const flat = face.y >= 0 ? UP.clone() : UP.clone().negate();
    turnAxisTowards(prop, AXIS_Z, flat, dt * 5);
    const friction = Math.exp(-8 * dt);
    prop.velocity.x *= friction;
    prop.velocity.z *= friction;
    prop.angularVelocity.multiplyScalar(Math.exp(-8 * dt));
  }
  spin(prop, dt);
}

/** Whether a dropped prop has come to rest: still, and lying as it will stay. */
export function isPropAtRest(kind: DropKind, prop: DroppedProp): boolean {
  if (prop.velocity.lengthSq() > 0.0025 || Math.abs(prop.position.y - restHeight(kind, prop)) > 0.002) return false;
  if (kind === "club") return Math.abs(AXIS_Y.clone().applyQuaternion(prop.quaternion).y - Math.sin(CLUB_REST_TILT)) < 0.02;
  if (kind === "ring") return Math.abs(AXIS_Z.clone().applyQuaternion(prop.quaternion).y) > 0.98;
  return true;
}
