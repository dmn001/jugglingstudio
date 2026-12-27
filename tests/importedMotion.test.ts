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
  expect(catalogue.entries).toHaveLength(897);
  expect(new Set(catalogue.entries.map(e => e.id)).size).toBe(897);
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

it.each([
  ["Pyramid Scheme", 12, 60], ["Grand Chain", 12, 36], ["Carousel", 8, 40],
  ["Lighthouse", 9, 27], ["Mexican Wave", 12, 36], ["Crossroads", 7, 21],
  ["Snakes and Ladders", 8, 44], ["Seven-Pointed Star", 7, 49], ["Guard of Honour", 11, 83],
  ["Cogwheels", 12, 36], ["Ballroom Waltz", 8, 24], ["Pipe Organ", 9, 59], ["Assembly Line", 8, 30],
  ["Hot Potato", 12, 1], ["Passing Without a Partner", 1, 3], ["Solar System", 5, 22], ["Ten-Pin Bowling", 12, 31],
  ["Jugglenaut", 11, 33], ["Claw and Order", 35, 105], ["Winging It", 13, 39], ["On Porpoise", 9, 29],
  ["Traffic Jam Session", 13, 39], ["Shell Company", 10, 30], ["Gene Pool", 14, 42], ["Arc Rivals", 14, 112],
  ["Daylight Robbery", 4, 3], ["The Gravity of the Situation", 3, 9],
] as const)("%s keeps its balls apart in the air and its people out of each other's way", (name, jugglers, props) => {
  const entry = catalogue.entries.find(e => e.name === name && e.collection === "Dave's Remastered Collection")!;
  expect([entry.jugglers, entry.props]).toEqual([jugglers, props]);
  const clip = load(entry.id);
  let balls = Infinity, people = Infinity;
  for (let s = 0; s < clip.times.length; s += 2) {
    const flying = clip.props.filter(p => p.owners[s] < 0).map(p => p.positions.slice(3 * s, 3 * s + 3));
    flying.forEach((a, i) => flying.slice(i + 1).forEach(b => { balls = Math.min(balls, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])); }));
    const feet = clip.jugglers.map(j => j.slice(4 * s, 4 * s + 3));
    feet.forEach((a, i) => feet.slice(i + 1).forEach(b => { people = Math.min(people, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])); }));
  }
  expect(balls).toBeGreaterThan(2 * importedPropSettings(clip.props[0], 0).radius);
  expect(people).toBeGreaterThan(0.85);
});

it("rolls the bowling ball flat along the ground, clear of the pins' feet", () => {
  const clip = load(catalogue.entries.find(e => e.name === "Ten-Pin Bowling")!.id);
  const ball = clip.props.find(p => importedPropSettings(p, 0).radius > 0.1)!;
  let rolling = 0, gap = Infinity;
  clip.times.forEach((time, s) => {
    const [x, y, z] = ball.positions.slice(3 * s, 3 * s + 3);
    // It is bowled at the start of the loop and picked up at 1.925 s.
    if (time < 1.92) { rolling++; expect(y).toBeCloseTo(0.11, 3); }
    if (y < 1.9) for (const pin of clip.jugglers.slice(0, 10)) gap = Math.min(gap, Math.hypot(x - pin[4 * s], z - pin[4 * s + 2]));
  });
  expect(rolling).toBeGreaterThan(200);
  expect(gap).toBeGreaterThan(0.35);
});

it("lands the rocket where it took off, its boosters together and before the core", () => {
  const { jugglers, times } = load(catalogue.entries.find(e => e.name === "Jugglenaut")!.id);
  const height = (who: number) => times.map((_, s) => jugglers[who][4 * s + 1]);
  const landed = (who: number) => times[height(who).findLastIndex(y => y > 0.05)];
  // The core's lowest juggler, then each booster's.
  const [core, left, right] = [0, 4, 6];
  for (const who of [core, left, right]) {
    expect(height(who)[0]).toBeCloseTo(0, 2);
    expect(height(who).at(-1)).toBeCloseTo(0, 2);
  }
  expect(Math.max(...height(core))).toBeGreaterThan(8);
  expect(landed(left)).toBeCloseTo(landed(right), 5);
  expect(landed(left)).toBeLessThan(landed(core) - 1);
});

it("juggles under the gravity of the Moon, Earth and Jupiter at once", () => {
  const { props, times } = load(catalogue.entries.find(e => e.name === "The Gravity of the Situation")!.id);
  [1.62, 9.81, 24.79].forEach((gravity, world) => {
    // The free fall between three even samples of one of its balls, wherever it is in the air.
    const falls = props.slice(3 * world, 3 * world + 3).flatMap(({ positions, owners }) => times.flatMap((time, s) => {
      const before = time - times[s - 1], after = times[s + 1] - time;
      if (!(Math.abs(before - after) < 1e-6) || before < 0.004 || [s - 1, s, s + 1].some(i => owners[i] >= 0)) return [];
      return [(2 * positions[3 * s + 1] - positions[3 * s - 2] - positions[3 * s + 4]) / before ** 2];
    })).sort((a, b) => a - b);
    expect(falls.length).toBeGreaterThan(100);
    expect(Math.abs(falls[falls.length >> 1] - gravity)).toBeLessThan(0.3);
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
