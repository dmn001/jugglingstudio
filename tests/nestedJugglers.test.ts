import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import * as THREE from "three";
import { importedPropSettings, loadImportedClip, sampleImportedMotion, validateImportedClip, type ImportedCatalogue, type ImportedClip } from "../src/simulation/importedMotion";
import {
  DEEPER_V1_ID, DEEPER_V2_ID, JUGGLING_JUGGLERS_ID, JUGGLING_JUGGLERS_V2_ID, OLD_JUGGLING_JUGGLERS_ID, ORIGINAL_JUGGLERS_ID, ORIGINAL_NESTED_ID,
  THROWN_PEOPLE, addNestedJugglers, addNestedPatterns, clipFor,
} from "../src/simulation/nestedJugglers";
import { ImportedPerformance } from "../src/scene/ImportedPerformance";

const clipFile = (id: string) => readFileSync(`public/jugglinglab/clips/${clipFor(id)}.json.gz`);
const bakedClip = (id: string): ImportedClip => ({ ...JSON.parse(gunzipSync(clipFile(id)).toString()), id });
const at = (track: number[], i: number, stride = 3) => new THREE.Vector3().fromArray(track, i * stride);
const readCatalogue = (): ImportedCatalogue => JSON.parse(readFileSync("public/jugglinglab/catalogue.json", "utf8"));
afterEach(() => vi.unstubAllGlobals());

it("is the renamed pattern in the catalogue, and its old link has nothing else behind it", () => {
  const { entries } = readCatalogue();
  expect(entries.find(entry => entry.id === JUGGLING_JUGGLERS_ID)?.name).toBe("Juggler Juggling Jugglers Juggling Jugglers");
  expect(entries.some(entry => entry.id === OLD_JUGGLING_JUGGLERS_ID)).toBe(false);
});

it("lists the patterns made in the app as their own, and only renames the one they come from", () => {
  const before = readCatalogue(), after = readCatalogue();
  addNestedPatterns(after);
  const name = "Juggler Juggling Jugglers Juggling Jugglers";
  before.entries.find(entry => entry.id === JUGGLING_JUGGLERS_ID)!.name = `[3² V1] ${name} V1`;
  expect(after.entries.slice(0, before.entries.length)).toEqual(before.entries);
  const added = after.entries.slice(before.entries.length);
  expect(added.map(entry => [entry.id, entry.name])).toEqual([
    [JUGGLING_JUGGLERS_V2_ID, `[3² V2] ${name} V2`],
    [DEEPER_V1_ID, `[3³ V1] ${name} Juggling Jugglers V1`],
    [DEEPER_V2_ID, `[3³ V2] ${name} Juggling Jugglers V2`],
    [ORIGINAL_NESTED_ID, "[5×4] Juggling Jugglers Juggling Jugglers"],
    ...THROWN_PEOPLE.map(({ id, name }) => [id, name]),
  ]);
  expect(new Set(after.entries.map(entry => entry.id)).size).toBe(after.entries.length);
  for (const entry of added) expect(entry.collection).toBe("Dave's Remastered Collection");
});

it("tags each with how many jugglers its last layer has, which lists V1 and V2 from the fewest to the most", () => {
  const catalogue = readCatalogue();
  addNestedPatterns(catalogue);
  const lastLayer = new Map([["[3² V1]", 3 ** 2], ["[3² V2]", 3 ** 2], ["[3³ V1]", 3 ** 3], ["[3³ V2]", 3 ** 3], ["[5×4]", 5 * 4]]);
  const tagOf = (name: string) => name.slice(0, name.indexOf("]") + 1);
  const tagged = catalogue.entries.filter(entry => lastLayer.has(tagOf(entry.name))).sort((a, b) => a.name.localeCompare(b.name));
  expect(tagged.map(entry => tagOf(entry.name))).toEqual([...lastLayer.keys()]);
  for (const { id, name } of tagged) {
    const { scales } = addNestedJugglers(bakedClip(id)).nested!;
    expect(scales.filter(scale => scale === Math.min(...scales))).toHaveLength(lastLayer.get(tagOf(name))!);
  }
});

it.each([
  [JUGGLING_JUGGLERS_ID, JUGGLING_JUGGLERS_ID, 14, 27],
  [JUGGLING_JUGGLERS_V2_ID, JUGGLING_JUGGLERS_ID, 14, 27],
  [DEEPER_V1_ID, JUGGLING_JUGGLERS_ID, 41, 81],
  [DEEPER_V2_ID, JUGGLING_JUGGLERS_ID, 41, 81],
  [ORIGINAL_NESTED_ID, ORIGINAL_JUGGLERS_ID, 28, 80],
  [ORIGINAL_JUGGLERS_ID, ORIGINAL_JUGGLERS_ID, 8, 20],
])("loads %s from the clip %s, with %i jugglers and %i balls", async (id, file, jugglers, balls) => {
  const fetched = vi.fn().mockResolvedValue(new Response(new Blob([Uint8Array.from(clipFile(id))])));
  vi.stubGlobal("fetch", fetched);
  const loaded = await loadImportedClip(id);
  expect(fetched.mock.calls[0][0]).toContain(`${file}.json.gz`);
  expect([loaded.id, loaded.jugglers.length, loaded.props.length]).toEqual([id, jugglers, balls]);
});

describe.each([
  { name: "first V1", id: JUGGLING_JUGGLERS_ID, first: 5, scales: [[5, 1], [9, 0.25]], ballsEach: 3 },
  { name: "first V2", id: JUGGLING_JUGGLERS_V2_ID, first: 5, scales: [[5, 1], [9, 0.34]], ballsEach: 3 },
  { name: "deeper V1", id: DEEPER_V1_ID, first: 5, scales: [[5, 1], [9, 0.25], [27, 0.08]], ballsEach: 3 },
  { name: "deeper V2", id: DEEPER_V2_ID, first: 5, scales: [[5, 1], [9, 0.34], [27, 0.08]], ballsEach: 3 },
  { name: "original's", id: ORIGINAL_NESTED_ID, first: 8, scales: [[8, 1], [20, 0.1]], ballsEach: 4 },
])("the $name nested pattern", ({ id, first, scales: layers, ballsEach }) => {
  const clip = addNestedJugglers(bakedClip(id));
  const { scales } = clip.nested!;
  const samples = clip.times.length, total = clip.jugglers.length, leaf = total - layers.at(-1)![0];

  it("has its layers at their sizes, and the last juggle the balls", () => {
    validateImportedClip(clip);
    expect(clip.nested!.first).toBe(first);
    expect(scales).toEqual(layers.flatMap(([count, scale]) => Array(count).fill(scale)));
    for (let j = 0; j < total; j++)
      expect(clip.props.filter(prop => prop.owners.some(owner => owner >> 1 === j))).toHaveLength(j < leaf ? 0 : ballsEach);
  });

  it("loops without a jump", () => {
    for (const track of clip.jugglers) expect(at(track, 0, 4).distanceTo(at(track, samples - 1, 4))).toBeLessThan(0.002);
    for (const track of [...clip.hands, ...clip.props.map(prop => prop.positions)])
      expect(at(track, 0).distanceTo(at(track, samples - 1))).toBeLessThan(0.002);
  });

  it("draws everyone at their own size, with their hands on their own balls", () => {
    const performance = new ImportedPerformance(clip);
    expect(performance.jugglers).toHaveLength(first);
    const matrix = new THREE.Matrix4(), size = new THREE.Vector3();
    const crowd = performance.group.children.filter((o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh && o.count === total - first);
    expect(crowd.length).toBeGreaterThan(10);
    for (const time of [0, 1.3, 2.9, 4.4]) {
      performance.update(time);
      const frame = sampleImportedMotion(clip, time);
      for (let j = first; j < total; j++) {
        const body = new THREE.Box3();
        for (const part of crowd) {
          part.getMatrixAt(j - first, matrix);
          part.geometry.computeBoundingBox();
          body.union(part.geometry.boundingBox!.clone().applyMatrix4(matrix));
        }
        const height = body.getSize(size).y / scales[j];
        expect(height).toBeGreaterThan(1.5);
        expect(height).toBeLessThan(2.3);
        const grown = body.expandByScalar(0.12 * scales[j]);
        for (const prop of frame.props) if (prop.owner >> 1 === j) expect(grown.containsPoint(prop.position)).toBe(true);
      }
    }
    performance.dispose();
    expect(importedPropSettings(clip.props[0], 0).radius).toBeCloseTo(0.05 * 1.6 * scales[leaf], 3);
  });
});

describe.each([["first", JUGGLING_JUGGLERS_V2_ID], ["deeper", DEEPER_V2_ID]])("the %s V2 pattern's cascades", (_, id) => {
  const baked = bakedClip(id), clip = addNestedJugglers(baked);
  const { scales } = clip.nested!;
  const samples = clip.times.length, total = clip.jugglers.length;
  /** Who throws each juggler: three each, in order, from the one standing at the bottom. */
  const throwerOf = (j: number) => j < 5 ? 0 : j < 14 ? 2 + Math.floor((j - 5) / 3) : 5 + Math.floor((j - 14) / 3);
  /** Where a juggler is held, from their feet: the thighs of a full-size one, and the palm under a smaller one. */
  const heldAt = (j: number, i: number) => at(clip.jugglers[j], i, 4)
    .add(j < 5 ? new THREE.Vector3(0, 0.5, -0.1) : new THREE.Vector3(0, 0.05 * scales[throwerOf(j)], 0));
  /** The hand a juggler is in at each sample: 0, 1, or -1 in the air. */
  const handsOf = (j: number) => Array.from({ length: samples }, (_, i) =>
    [0, 1].findIndex(side => heldAt(j, i).distanceTo(at(clip.hands[throwerOf(j) * 2 + side], i)) < 1e-6));
  /** The flights that start and end inside the loop: [last held sample, first held sample]. */
  const flightsOf = (hands: number[]) => hands.flatMap((hand, start) => {
    if (hand < 0 || hands[start + 1] !== -1) return [];
    const end = hands.findIndex((next, i) => i > start && next >= 0);
    return end < 0 ? [] : [[start, end]];
  });

  it("leaves the two at the bottom standing where the clip has them", () => {
    for (const j of [0, 1]) for (let i = 0; i < samples; i++)
      expect(at(clip.jugglers[j], i, 4).distanceTo(at(baked.jugglers[j], 0, 4))).toBeLessThan(j ? 0.012 : 1e-9);
  });

  it("throws everyone from hand to hand, from the inside to the outside, never two in one hand", () => {
    const holding = Array.from({ length: samples }, () => new Set<number>());
    for (let j = 2; j < total; j++) {
      const hands = handsOf(j), flights = flightsOf(hands), thrower = throwerOf(j);
      expect(flights.length).toBeGreaterThan(0);
      for (const [start, end] of flights) {
        expect(hands[end]).toBe(1 - hands[start]);
        const out = (i: number) => Math.abs(heldAt(j, i).x - clip.jugglers[thrower][i * 4]);
        expect(out(start)).toBeLessThan(out(end));
      }
      hands.forEach((hand, i) => {
        if (hand < 0) return;
        expect(holding[i].has(thrower * 2 + hand)).toBe(false);
        holding[i].add(thrower * 2 + hand);
      });
    }
  });

  it("lets everyone and every ball in the air fall under real gravity, whatever their thrower is doing", () => {
    const rate = (samples - 1) / clip.duration;
    /** Checks a track wherever it is out of the hands for five samples in a row, and counts those. */
    const falls = (track: number[], stride: number, held: boolean[]) => {
      let checked = 0;
      for (let i = 2; i < samples - 2; i++) {
        if (held.slice(i - 2, i + 3).some(Boolean)) continue;
        const bend = at(track, i - 1, stride).add(at(track, i + 1, stride)).addScaledVector(at(track, i, stride), -2).multiplyScalar(rate ** 2);
        expect(bend.x).toBeCloseTo(0, 5);
        expect(bend.y).toBeCloseTo(-9.8, 5);
        checked += 1;
      }
      return checked;
    };
    for (let j = 2; j < total; j++) expect(falls(clip.jugglers[j], 4, handsOf(j).map(hand => hand >= 0))).toBeGreaterThan(200);
    for (const prop of clip.props) expect(falls(prop.positions, 3, prop.owners.map(owner => owner >= 0))).toBeGreaterThan(100);
  });

  it("throws the full-size jugglers and the nine in one flat plane each", () => {
    for (let j = 2; j < 14; j++)
      for (let i = 0; i < samples; i++) expect(clip.jugglers[j][i * 4 + 2]).toBeCloseTo(clip.jugglers[j < 5 ? 2 : 5][2], 6);
  });

  it("keeps the full-size jugglers, and all nine smaller ones, from passing through each other", () => {
    // At full size a body is about 44 cm across the shoulders and 1.8 m tall.
    for (let a = 2; a < 14; a++) for (let b = a + 1; b < 14; b++) {
      if (scales[a] !== scales[b]) continue;
      const size = scales[a];
      for (let i = 0; i < samples; i++) {
        const x = Math.abs(clip.jugglers[a][i * 4] - clip.jugglers[b][i * 4]);
        const y = Math.abs(clip.jugglers[a][i * 4 + 1] - clip.jugglers[b][i * 4 + 1]);
        if (x <= 0.44 * size && y <= 1.8 * size) expect.fail(`jugglers ${a} and ${b} meet at ${(clip.times[i]).toFixed(2)} s`);
      }
    }
  });
});

it.each([JUGGLING_JUGGLERS_ID, JUGGLING_JUGGLERS_V2_ID, DEEPER_V1_ID, DEEPER_V2_ID])("lays the bottom juggler's palms against the toes of the one on his shoulders in %s", id => {
  const clip = addNestedJugglers(bakedClip(id));
  const performance = new ImportedPerformance(clip), point = new THREE.Vector3(), ray = new THREE.Raycaster();
  const meshes = (root: THREE.Object3D) => { const found: THREE.Mesh[] = []; root.traverse(o => { if (o instanceof THREE.Mesh && o.visible) found.push(o); }); return found; };
  const shoes = meshes(performance.jugglers[0].group).filter(mesh => mesh.name.startsWith("shoe"));
  for (let frame = 0; frame <= 240; frame++) {
    performance.update(frame / 120);
    if (frame % 120) continue;
    performance.group.updateMatrixWorld(true);
    for (const arm of [performance.jugglers[1].leftArm, performance.jugglers[1].rightArm]) {
      let gap = Infinity;
      for (const mesh of meshes(arm.hand.group)) {
        const surface = mesh.geometry.attributes.position;
        for (let i = 0; i < surface.count; i += 4) {
          point.fromBufferAttribute(surface, i).applyMatrix4(mesh.matrixWorld);
          ray.set(new THREE.Vector3(point.x, point.y, 1), new THREE.Vector3(0, 0, -1));
          const shoe = ray.intersectObjects(shoes, false)[0];
          if (shoe) gap = Math.min(gap, point.z - shoe.point.z);
        }
      }
      expect(gap).toBeGreaterThan(-0.002);
      expect(gap).toBeLessThan(0.008);
    }
  }
  performance.dispose();
});

describe.each([
  { name: "first", id: JUGGLING_JUGGLERS_ID, heights: [0.8] },
  { name: "deeper", id: DEEPER_V1_ID, heights: [1, 1] },
])("the $name V1 pattern's loops", ({ id, heights }) => {
  const baked = bakedClip(id), clip = addNestedJugglers(baked);
  const { scales } = clip.nested!;
  const samples = clip.times.length;

  it("keeps the clip's own jugglers where they were, but for the hands of the one at the bottom", () => {
    for (const j of [0, 2, 3, 4]) {
      expect(clip.jugglers[j]).toEqual(baked.jugglers[j]);
      expect(clip.hands.slice(j * 2, j * 2 + 2)).toEqual(baked.hands.slice(j * 2, j * 2 + 2));
    }
  });

  it("throws everyone in a layer equally high, in one flat plane", () => {
    for (let j = 5; j < clip.jugglers.length; j++) {
      const layer = j < 14 ? 0 : 1, thrower = layer ? 5 + Math.floor((j - 14) / 3) : 2 + (j - 5) % 3;
      const seen = (i: number) => at(clip.jugglers[j], i, 4).sub(at(clip.jugglers[thrower], i, 4)).divideScalar(scales[thrower]);
      const depth = seen(0).z;
      for (let i = 0; i < samples; i++) expect(seen(i).z).toBeCloseTo(depth, 6);
      // At the top of a throw the path bends by eight heights over the square of its 0.85 s.
      const top = Array.from({ length: samples - 42 }, (_, i) => i + 21).reduce((a, b) => seen(b).y > seen(a).y ? b : a);
      const bend = 2 * seen(top).y - seen(top - 20).y - seen(top + 20).y;
      expect(bend / (8 * (20 / (0.85 * 120)) ** 2)).toBeCloseTo(heights[layer], 1);
    }
  });
});

it("puts small jugglers on the very paths of the original's balls, on the palms that hold them", () => {
  const baked = bakedClip(ORIGINAL_NESTED_ID), clip = addNestedJugglers(baked);
  expect(clip.jugglers.slice(0, 8)).toEqual(baked.jugglers);
  expect(clip.hands.slice(0, 16)).toEqual(baked.hands);
  baked.props.forEach((ball, index) => {
    for (let i = 0; i < baked.times.length; i++) {
      const palm = at(clip.jugglers[8 + index], i, 4).add(new THREE.Vector3(0, 0.05, 0));
      expect(palm.distanceTo(at(ball.positions, i))).toBeLessThan(1e-9);
    }
  });
});

describe.each(THROWN_PEOPLE)("$name", ({ id, from, scale }) => {
  const baked = bakedClip(from), clip = addNestedJugglers({ ...baked, id });
  const first = baked.jugglers.length, last = clip.times.length - 1;

  it("has a small juggler for every ball, each with three balls of their own", () => {
    validateImportedClip(clip);
    expect(clip.nested).toEqual({ first, scales: [...Array(first).fill(1), ...Array(baked.props.length).fill(scale)] });
    expect(clip.props).toHaveLength(baked.props.length * 3);
    clip.props.forEach((prop, i) => {
      const own = first + Math.floor(i / 3);
      expect(prop.owners.every(owner => owner === -1 || owner >> 1 === own)).toBe(true);
    });
    // The people doing the throwing are left as they were.
    expect(clip.jugglers.slice(0, first)).toEqual(baked.jugglers);
    expect(clip.hands.slice(0, first * 2)).toEqual(baked.hands);
  });

  it("keeps them on the path of the ball they replace", () => {
    baked.props.forEach((prop, i) => {
      const down = importedPropSettings(prop, i).radius;
      for (let s = 0; s <= last; s += 7) {
        const feet = at(clip.jugglers[first + i], s, 4);
        expect(feet.add(new THREE.Vector3(0, down, 0)).distanceTo(at(prop.positions, s))).toBeLessThan(1e-9);
      }
    });
  });

  it("hands over from one to the next without a jump when the loop repeats", () => {
    clip.props.forEach((prop, i) => {
      const next = clip.nextPaths[i];
      expect(at(prop.positions, last).distanceTo(at(clip.props[next].positions, 0))).toBeLessThan(0.003);
      const [me, them] = [first + Math.floor(i / 3), first + Math.floor(next / 3)];
      expect(at(clip.jugglers[me], last, 4).distanceTo(at(clip.jugglers[them], 0, 4))).toBeLessThan(0.003);
      for (const side of [0, 1])
        expect(at(clip.hands[me * 2 + side], last).distanceTo(at(clip.hands[them * 2 + side], 0))).toBeLessThan(0.003);
    });
  });
});
