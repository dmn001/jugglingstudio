import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { importedGroundLift, importedPropSettings, type ImportedClip } from "../src/simulation/importedMotion";

const load = (id: string): ImportedClip => JSON.parse(gunzipSync(readFileSync(`public/jugglinglab/clips/${id}.json.gz`)).toString());
it.each(["9c1ae5e48280bedd", "f1e4c691ea25a530", "5762c895e0943f51"])("places %s above the floor without changing source motion", id => {
  const clip = load(id), source = JSON.stringify(clip), lift = importedGroundLift(clip);
  expect(lift).toBeGreaterThan(0.5);
  for (const root of clip.jugglers) for (let i = 1; i < root.length; i += 4) expect(root[i] + lift).toBeGreaterThanOrEqual(-1e-8);
  clip.props.forEach((p, index) => {
    const radius = importedPropSettings(p, index).radius;
    for (let i = 1; i < p.positions.length; i += 3) expect(p.positions[i] + lift - radius).toBeGreaterThanOrEqual(-1e-8);
  });
  expect(JSON.stringify(clip)).toBe(source);
});
it("lets Whack-a-Mole's people go under the ground, out of sight", () => {
  const clip = load("ab586582f05e948f");
  const heights = clip.jugglers.flatMap(root => root.filter((_, i) => i % 4 === 1));
  // A person is 1.8 m tall, and their own balls go up a little above that.
  expect(Math.min(...heights)).toBeLessThan(-2.5);
  expect(importedGroundLift({ ...clip, id: "ab586582f05e948f" })).toBe(0);
});
it("leaves normal passing and floor-corrected bouncing at their original heights", () => {
  expect(importedGroundLift(load("53ec6b58e2a74ede"))).toBeCloseTo(0);
  expect(importedGroundLift(load("ea8d85dec4c1c752"), 0.05)).toBeCloseTo(0);
});
