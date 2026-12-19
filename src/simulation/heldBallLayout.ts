import * as THREE from "three";
import { BALL_DIAMETER_METRES } from "./physicalModel";

export function heldBallOffsets(count: number): THREE.Vector3[] {
  if (count <= 0) return [];
  const spacing = BALL_DIAMETER_METRES * 1.04;
  const half = spacing / 2;
  const triangleHeight = spacing * Math.sqrt(3) / 2;
  const tetraDepth = spacing * Math.sqrt(2 / 3);

  const compact = [
    new THREE.Vector3(-half, 0, 0),
    new THREE.Vector3(half, 0, 0),
    // Three balls lie flat in the palm plane rather than balancing one above
    // the other two. A fourth uses depth-supported tetrahedral packing.
    new THREE.Vector3(0, 0, triangleHeight),
    new THREE.Vector3(0, tetraDepth, triangleHeight / 3),
  ];
  if (count === 1) return [new THREE.Vector3()];
  if (count === 2) return compact.slice(0, 2);
  if (count <= 4) return compact.slice(0, count);

  if (count === 5) {
    return compact.concat(
      new THREE.Vector3(0, spacing * 0.3, triangleHeight + spacing),
    );
  }

  return Array.from({ length: count }, (_, index) => {
    const row = Math.floor(Math.sqrt(index));
    const column = index - row * row;
    return new THREE.Vector3(
      (column - row / 2) * spacing,
      row * triangleHeight,
      0,
    );
  });
}

/** Storage slots in release order: exposed/top balls leave before supported balls. */
export function heldBallReleaseSlotOrder(count: number): number[] {
  if (count === 4) return [3, 0, 1, 2];
  if (count === 5) return [4, 3, 0, 1, 2];
  return Array.from({ length: count }, (_, index) => index);
}
