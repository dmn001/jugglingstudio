import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { PICKUP_STEP, pickupFootStep, planPickupRoute } from "../src/simulation/pickupWalk";

describe("picking up dropped props", () => {
  const dropped = new Map([
    [4, { position: new THREE.Vector3(3, 0.04, 0) }],
    [1, { position: new THREE.Vector3(-1, 0.04, 1) }],
    [7, { position: new THREE.Vector3(-2.5, 0.04, -2) }],
  ]);

  it("fetches the nearest prop first, then the nearest from there, and walks home last", () => {
    const route = planPickupRoute(new THREE.Vector3(), dropped, new THREE.Vector3());
    expect(route.map(stop => stop.ballId)).toEqual([1, 7, 4, undefined]);
    // The hands take turns.
    expect(route.slice(0, 3).map(stop => stop.hand)).toEqual(["right", "left", "right"]);
    expect(route.at(-1)!.stand.length()).toBe(0);
  });

  it("stops a step short of each prop, with it in front of the hand that takes it", () => {
    const route = planPickupRoute(new THREE.Vector3(), dropped, new THREE.Vector3());
    let from = new THREE.Vector3();
    for (const stop of route.slice(0, 3)) {
      const facing = stop.prop!.clone().setY(0).sub(from).normalize();
      const bodyLeft = new THREE.Vector3(facing.z, 0, -facing.x);
      const offset = stop.prop!.clone().setY(0).sub(stop.stand);
      expect(offset.dot(facing)).toBeCloseTo(0.42, 6);
      // The right hand is on the body's right, the left on its left.
      expect(offset.dot(bodyLeft)).toBeCloseTo(stop.hand === "left" ? 0.2 : -0.2, 6);
      from = stop.stand;
    }
  });

  it("steps each foot forward in turn, never jumping, and never past the end of the leg", () => {
    const length = 3.3;
    for (const phase of [0, 0.5]) {
      let previous = pickupFootStep(0, phase, length).along;
      for (let travelled = 0.01; travelled <= length; travelled += 0.01) {
        const { along, lift } = pickupFootStep(travelled, phase, length);
        expect(along).toBeGreaterThanOrEqual(previous - 1e-9);
        expect(along - previous).toBeLessThan(PICKUP_STEP * 0.2);
        expect(along).toBeLessThanOrEqual(length);
        expect(lift).toBeGreaterThanOrEqual(0);
        previous = along;
      }
    }
    // While one foot is planted, the other is in the air.
    const planted = (travelled: number, phase: number) => pickupFootStep(travelled, phase, 10).lift === 0;
    for (const travelled of [1.1, 1.7, 2.3, 2.9]) expect(planted(travelled, 0) || planted(travelled, 0.5)).toBe(true);
  });
});
