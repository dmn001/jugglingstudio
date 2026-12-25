import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import * as THREE from "three";
import { importedPropSettings, sampleImportedMotion, validateImportedClip, type ImportedCatalogue, type ImportedClip } from "../src/simulation/importedMotion";
import { JUGGLING_JUGGLERS_ID, OLD_JUGGLING_JUGGLERS_ID, nestJugglers } from "../src/simulation/nestedJugglers";
import { ImportedPerformance } from "../src/scene/ImportedPerformance";

const baked: ImportedClip = JSON.parse(gunzipSync(readFileSync(`public/jugglinglab/clips/${JUGGLING_JUGGLERS_ID}.json.gz`)).toString());
const clip = nestJugglers(baked);
const { first, scale } = clip.miniatures!;
const samples = clip.times.length;
const at = (track: number[], i: number, stride = 3) => new THREE.Vector3().fromArray(track, i * stride);
/** The thrown juggler whose hands a ball of the baked clip is in. */
const throwerOf = (ball: number) => Math.max(...baked.props[ball].owners) >> 1;

it("is the renamed pattern in the catalogue, and its old link has nothing else behind it", () => {
  const { entries }: ImportedCatalogue = JSON.parse(readFileSync("public/jugglinglab/catalogue.json", "utf8"));
  expect(entries.find(entry => entry.id === JUGGLING_JUGGLERS_ID)?.name).toBe("Juggler Juggling Jugglers Juggling Jugglers");
  expect(entries.some(entry => entry.id === OLD_JUGGLING_JUGGLERS_ID)).toBe(false);
});

it("bakes to what nesting expects: even samples, thrown jugglers facing forward, props that keep their path", () => {
  const step = baked.duration / (samples - 1);
  baked.times.forEach((time, i) => expect(time).toBeCloseTo(i * step, 6));
  for (const j of [2, 3, 4]) expect(baked.jugglers[j].every((v, i) => i % 4 !== 3 || v === 0)).toBe(true);
  expect(baked.nextPaths).toEqual(baked.props.map((_, i) => i));
});

it("turns the 9 balls into 9 miniature jugglers with 3 balls each", () => {
  validateImportedClip(clip);
  expect(clip.jugglers).toHaveLength(14);
  expect(clip.props).toHaveLength(27);
  for (let m = first; m < 14; m++)
    expect(clip.props.filter(prop => prop.owners.some(owner => owner >> 1 === m))).toHaveLength(3);
  // The five full-size jugglers are untouched.
  expect(clip.jugglers.slice(0, first)).toEqual(baked.jugglers);
  expect(clip.hands.slice(0, first * 2)).toEqual(baked.hands);
});

it("stands each miniature on the palm that holds it", () => {
  baked.props.forEach((ball, index) => ball.owners.forEach((owner, i) => {
    if (owner < 0) return;
    const gap = at(clip.jugglers[first + index], i, 4).distanceTo(at(baked.hands[owner], i));
    expect(gap).toBeLessThan(0.06);
  }));
});

it("loops without a jump", () => {
  for (const track of clip.jugglers) expect(at(track, 0, 4).distanceTo(at(track, samples - 1, 4))).toBeLessThan(0.002);
  for (const track of [...clip.hands, ...clip.props.map(prop => prop.positions)])
    expect(at(track, 0).distanceTo(at(track, samples - 1))).toBeLessThan(0.002);
});

it("throws every miniature equally high, in one flat plane", () => {
  baked.props.forEach((ball, index) => {
    const feet = clip.jugglers[first + index], thrower = clip.jugglers[throwerOf(index)];
    const seen = (i: number) => at(feet, i, 4).sub(at(thrower, i, 4));
    for (let i = 0; i < samples; i++) expect(feet[i * 4 + 2]).toBeCloseTo(0, 6);
    let throws = 0;
    for (let start = 0; start < samples - 1; start++) {
      if (ball.owners[start] < 0 || ball.owners[start + 1] >= 0) continue;
      const end = ball.owners.findIndex((owner, i) => i > start && owner >= 0);
      if (end < 0) continue; // This one lands in the next loop.
      let rise = 0;
      for (let i = start; i <= end; i++) {
        const flight = (i - start) / (end - start);
        rise = Math.max(rise, seen(i).y - THREE.MathUtils.lerp(seen(start).y, seen(end).y, flight));
      }
      expect(rise).toBeCloseTo(0.8, 2);
      throws += 1;
    }
    expect(throws).toBeGreaterThanOrEqual(3);
  });
});

it("keeps the miniatures of one thrower from passing through each other", () => {
  // Bodies are about 11 cm across the shoulders at this size, and 45 cm tall.
  for (let a = 0; a < 9; a++) for (let b = a + 1; b < 9; b++) {
    if (throwerOf(a) !== throwerOf(b)) continue;
    for (let i = 0; i < samples; i++) {
      const gap = at(clip.jugglers[first + a], i, 4).sub(at(clip.jugglers[first + b], i, 4));
      const apart = Math.abs(gap.x) > 0.11 || Math.abs(gap.y) > 0.45;
      expect(apart, `miniatures ${a} and ${b} at ${(i / 120).toFixed(2)} s`).toBe(true);
    }
  }
});

it("draws the miniatures small, with their hands on their own balls", () => {
  const performance = new ImportedPerformance(clip);
  expect(performance.jugglers).toHaveLength(first);
  const matrix = new THREE.Matrix4(), size = new THREE.Vector3();
  const crowd = performance.group.children.filter((o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh && o.count === 9);
  expect(crowd.length).toBeGreaterThan(10);
  for (const time of [0, 1.3, 2.9, 4.4]) {
    performance.update(time);
    const frame = sampleImportedMotion(clip, time);
    for (let m = 0; m < 9; m++) {
      const body = new THREE.Box3();
      for (const part of crowd) {
        part.getMatrixAt(m, matrix);
        part.geometry.computeBoundingBox();
        body.union(part.geometry.boundingBox!.clone().applyMatrix4(matrix));
      }
      expect(body.getSize(size).y).toBeLessThan(2 * scale);
      const grown = body.expandByScalar(0.03);
      for (const prop of frame.props) if (prop.owner >> 1 === first + m) expect(grown.containsPoint(prop.position)).toBe(true);
    }
  }
  performance.dispose();
  expect(importedPropSettings(clip.props[0], 0).radius).toBeLessThan(0.025);
});
