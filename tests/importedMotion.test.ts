import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import * as THREE from "three";
import { importedPropSettings, sampleImportedMotion, validateImportedClip, type ImportedCatalogue, type ImportedClip } from "../src/simulation/importedMotion";
import { ProceduralJuggler } from "../src/scene/ProceduralJuggler";

const catalogue: ImportedCatalogue = JSON.parse(readFileSync("public/jugglinglab/catalogue.json", "utf8"));
function load(id: string): ImportedClip {
  const value: unknown = JSON.parse(gunzipSync(readFileSync(`public/jugglinglab/clips/${id}.json.gz`)).toString());
  validateImportedClip(value); return value;
}
const basic423 = catalogue.entries.find(e => e.name === "423 (basis of many tricks)")!;

it("includes every playable entry in the supplied catalogue without compile failures", () => {
  expect(catalogue.entries).toHaveLength(870);
  expect(new Set(catalogue.entries.map(e => e.id)).size).toBe(870);
  expect(catalogue.entries.filter(e => e.status !== "ready")).toEqual([]);
});

describe("full imported catalogue", () => {
  it.each(catalogue.entries.map(e => [e.name, e.id, e.jugglers, e.props] as const))(
    "%s has finite complete tracks and preserves physical prop identity at loop seams", (_name, id, jugglers, props) => {
      const clip = load(id);
      expect(clip.jugglers.length).toBe(jugglers); expect(clip.props.length).toBe(props);
      const n = clip.times.length;
      clip.props.forEach((p, path) => {
        const end = new THREE.Vector3().fromArray(p.positions, (n - 1) * 3);
        const next = new THREE.Vector3().fromArray(clip.props[clip.nextPaths[path]].positions);
        expect(end.distanceTo(next)).toBeLessThan(0.002);
      });
      for (const time of [-0.001, 0, clip.duration * 0.31, clip.duration, clip.duration * 13 + 0.001]) {
        const frame = sampleImportedMotion(clip, time);
        expect(frame.props.every(p => p.position.toArray().every(Number.isFinite))).toBe(true);
      }
    });
});

it("preserves 423's distinct outside self throw and inside crossing throw", () => {
  const clip = load(basic423.id);
  const high = sampleImportedMotion(clip, 0);
  const low = sampleImportedMotion(clip, 0.5022);
  expect(high.hands[1].x).toBeCloseTo(-0.221282, 5);
  expect(low.hands[1].x).toBeCloseTo(-0.121837, 5);
});

it("aligns 423 hand contact with the imported targets on our human rig", () => {
  const clip = load(basic423.id), rig = new ProceduralJuggler();
  let maxError = 0;
  for (let i = 0; i < 120; i++) {
    const time = clip.duration * i / 120;
    const frame = sampleImportedMotion(clip, time), previous = sampleImportedMotion(clip, time - 1 / 240);
    const [l, r] = frame.hands;
    const lv = l.clone().sub(previous.hands[0]).multiplyScalar(240), rv = r.clone().sub(previous.hands[1]).multiplyScalar(240);
    rig.update(l, r, lv, rv, 0.65, 0.65, 0, 0, time * 2, 3, 0, 0, undefined, undefined, false, undefined, undefined, THREE.MathUtils.clamp((0.85 - Math.min(l.y, r.y)) / 0.65, 0, 1));
    maxError = Math.max(maxError, rig.getBallPositionInHand("left").distanceTo(l), rig.getBallPositionInHand("right").distanceTo(r));
  }
  expect(maxError).toBeLessThan(0.008);
});

it("retains moving bodies, passing and bounce tracks", () => {
  expect(catalogue.entries.some(e => e.jugglers! >= 3)).toBe(true);
  const bounce = load(catalogue.entries.find(e => e.bounce)!.id);
  expect(Math.min(...bounce.props.flatMap(p => p.positions.filter((_, i) => i % 3 === 1)))).toBeLessThan(0.1);
});

it("rejects corrupt timelines, ownership and permutations before playback", () => {
  const clip = load(basic423.id);
  expect(() => validateImportedClip({ ...clip, times: [0, 0] })).toThrow();
  expect(() => validateImportedClip({ ...clip, nextPaths: [0, 0, 0] })).toThrow();
  expect(() => validateImportedClip({ ...clip, jugglers: [[NaN]] })).toThrow();
  expect(() => sampleImportedMotion(clip, Infinity)).toThrow();
});

it("uses source prop diameter and colour", () => {
  expect(importedPropSettings({ type: "ball", mod: "diam=6.35;color=red", positions: [], owners: [] }, 0))
    .toEqual({ radius: 0.03175, colour: "red" });
});
