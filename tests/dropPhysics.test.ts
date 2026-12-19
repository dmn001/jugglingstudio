import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { isPropAtRest, stepDroppedProp, type DropKind, type DroppedProp } from "../src/simulation/dropPhysics";

/** Drops a prop from a catch height with some spin and runs it for `seconds`, returning it and its track. */
function drop(kind: DropKind, velocity: THREE.Vector3, seconds = 6) {
  const prop: DroppedProp = {
    position: new THREE.Vector3(0, 1.1, 0.3),
    velocity: velocity.clone(),
    angularVelocity: new THREE.Vector3(velocity.z, 0, -velocity.x).multiplyScalar(6),
    // Held upright, as a club or ring is in the hand.
    quaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 0.4, 0.1)),
  };
  const track: { y: number; speed: number; faceUp: number; axisUp: number }[] = [];
  const dt = 1 / 120;
  for (let step = 0; step < seconds / dt; step++) {
    stepDroppedProp(kind, prop, dt);
    track.push({
      y: prop.position.y,
      speed: Math.hypot(prop.velocity.x, prop.velocity.z),
      faceUp: Math.abs(new THREE.Vector3(0, 0, 1).applyQuaternion(prop.quaternion).y),
      axisUp: new THREE.Vector3(0, 1, 0).applyQuaternion(prop.quaternion).y,
    });
  }
  return { prop, track };
}

describe("dropped props", () => {
  it("brings a ball to rest on the floor", () => {
    const { prop, track } = drop("ball", new THREE.Vector3(0.8, 1, 0.4));
    expect(isPropAtRest("ball", prop)).toBe(true);
    expect(Math.min(...track.map(point => point.y))).toBeGreaterThan(0.03);
  });

  it("lays a club flat on its bulb and knob, the handle end a little lower", () => {
    const { prop } = drop("club", new THREE.Vector3(0.9, 1.3, 0.5));
    expect(isPropAtRest("club", prop)).toBe(true);
    const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(prop.quaternion);
    // Near level, tipped a few degrees with the bulb end up.
    expect(axis.y).toBeGreaterThan(0.03);
    expect(axis.y).toBeLessThan(0.12);
    // Its centre sits just above the floor, not standing up and not sunk into it.
    expect(prop.position.y).toBeGreaterThan(0.02);
    expect(prop.position.y).toBeLessThan(0.05);
  });

  it("rolls a ring away on its edge, then lets it fall flat", () => {
    const { prop, track } = drop("ring", new THREE.Vector3(1.6, 0.8, 0.3), 10);
    // While it still has speed on the ground, it is up on its edge.
    // On the floor on its edge (its centre a radius up, not in the air), and still quick.
    const rolling = track.filter(point => point.y > 0.1 && point.y < 0.165 && point.speed > 0.8);
    expect(rolling.length).toBeGreaterThan(10);
    // Past the moment it takes to stand up off the bounce.
    for (const point of rolling.slice(40)) expect(point.faceUp).toBeLessThan(0.3);
    expect(isPropAtRest("ring", prop)).toBe(true);
    expect(prop.position.y).toBeLessThan(0.01);
  });
});
