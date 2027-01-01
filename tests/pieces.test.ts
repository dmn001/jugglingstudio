import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { expect, it } from "vitest";
import { advance, finish } from "../src/scene/buildSteps";
import { mergeInSteps } from "../src/scene/pieces";

const arrays = (geometry: THREE.BufferGeometry) => ({
  index: geometry.index && Array.from(geometry.index.array),
  attributes: Object.fromEntries(Object.entries(geometry.attributes).map(([name, attribute]) =>
    [name, [attribute.itemSize, attribute.normalized, Array.from(attribute.array)]])),
});

it.each([
  ["with an index", () => [new THREE.BoxGeometry(1, 2, 3), new THREE.SphereGeometry(1, 8, 6), new THREE.PlaneGeometry(2, 2)]],
  ["without one", () => [new THREE.BoxGeometry(1, 2, 3).toNonIndexed(), new THREE.PlaneGeometry(2, 2).toNonIndexed()]],
])("merges geometries %s as three.js does", (_name, parts) => {
  expect(arrays(finish(mergeInSteps(parts())))).toEqual(arrays(mergeGeometries(parts())));
});

it("pauses between parts when its time is up, and ends with the same geometry", () => {
  const parts = [new THREE.BoxGeometry(1, 2, 3), new THREE.SphereGeometry(1, 8, 6)];
  const build = mergeInSteps(parts);
  let pauses = 0;
  let result = advance(build, -Infinity);
  while (!result) {
    pauses += 1;
    result = advance(build, -Infinity);
  }
  expect(pauses).toBeGreaterThanOrEqual(parts.length);
  expect(arrays(result.value)).toEqual(arrays(mergeGeometries(parts)));
});
