import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { addHorizonTrees } from "../src/scene/scenery";

describe("the far tree line", () => {
  it("keeps the sprays of each tree apart, so they do not flicker through each other", () => {
    const leaves: THREE.BufferGeometry[] = [];
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const _ of addHorizonTrees([], leaves, random)) { /* build it all */ }
    expect(leaves.length).toBeGreaterThan(50);
    let closest = Infinity;
    for (const tree of leaves) {
      const at = tree.getAttribute("position");
      const corner = (i: number) => new THREE.Vector3().fromBufferAttribute(at, i);
      // Every spray of a tree faces the same way: how far along that way does each one lie?
      const facing = corner(1).sub(corner(0)).cross(corner(2).sub(corner(0))).normalize();
      const depths = Array.from({ length: at.count / 6 }, (_, card) => corner(card * 6).dot(facing)).sort((a, b) => a - b);
      for (let i = 1; i < depths.length; i++) closest = Math.min(closest, depths[i] - depths[i - 1]);
    }
    expect(closest).toBeGreaterThan(0.1);
  });
});
