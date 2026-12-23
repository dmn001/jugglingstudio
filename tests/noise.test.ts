import { expect, it } from "vitest";
import { noise3 } from "../src/scene/scenery";

/** The noise worked out from scratch, with nothing remembered between points. */
function plainNoise(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const ease = (f: number) => f * f * (3 - 2 * f);
  const u = ease(x - ix), v = ease(y - iy), w = ease(z - iz);
  const corner = (a: number, b: number, c: number) => {
    const n = Math.sin((ix + a) * 127.1 + (iy + b) * 311.7 + (iz + c) * 74.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const face = (c: number) => lerp(lerp(corner(0, 0, c), corner(1, 0, c), u), lerp(corner(0, 1, c), corner(1, 1, c), u), v);
  return lerp(face(0), face(1), w);
}

it("gives the same noise from remembered cells as worked out afresh, wherever it is asked", () => {
  // Far more cells than there are slots, on both sides of zero, so cells push each other out; twice, to use them again.
  let different = 0;
  for (let round = 0; round < 2; round++) for (let i = 0; i < 60_000; i++) {
    const x = Math.sin(i * 12.9898) * 90, y = Math.sin(i * 0.37) * 6, z = Math.cos(i * 78.233) * 90;
    if (noise3(x, y, z) !== plainNoise(x, y, z)) different++;
  }
  expect(different).toBe(0);
});
