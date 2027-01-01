import * as THREE from "three";
import { buildBoat } from "./beachProps";
import { sliceUsed, type Build } from "./buildSteps";
import { blobs, seededRandom } from "./parkLife";
import { Pieces, placed } from "./pieces";
import { addWind, foliageShading, ISLAND, LAKE_LEVEL, lakeEdge, leafMaterial, leafyLumps, parkGroundHeight } from "./scenery";

/**
 * What the park has that the lawn does not: a bandstand on the lake's island, an arched bridge to it, a jetty with
 * rowing boats, a fountain, swans and ducks; and round the lawn flower beds, benches, lamp posts,
 * picnics and a bicycle, with hot-air balloons over the hills. What stands still is merged into two
 * meshes, one of them what the lake reflects.
 */

/** The benches along the paths, facing the juggler, and where along each one somebody sits. */
export const PARK_BENCHES: readonly { x: number; z: number; seats: readonly number[] }[] = [
  { x: -9.6, z: -21.7, seats: [-0.42, 0.3] }, { x: 9.8, z: -21.7, seats: [0.35] },
  { x: -8.2, z: 22.7, seats: [-0.35] }, { x: 9, z: 22.7, seats: [-0.4, 0.38] },
  { x: 20.7, z: -4.4, seats: [-0.3] }, { x: -22.9, z: 4.6, seats: [0.4, -0.35] },
];

/** The flower beds, arcs round the edge of the lawn: from one angle to another round the juggler (0 is +z). */
const BEDS = [
  [Math.PI - 0.72, Math.PI - 0.27], [Math.PI + 0.27, Math.PI + 0.72], [-0.72, -0.27], [0.27, 0.72],
  [Math.PI / 2 - 0.5, Math.PI / 2 - 0.1], [Math.PI / 2 + 0.16, Math.PI / 2 + 0.5],
  [-Math.PI / 2 - 0.5, -Math.PI / 2 - 0.1], [-Math.PI / 2 + 0.1, -Math.PI / 2 + 0.5],
] as const;
const BED_FROM = 15.9, BED_TO = 17.3;

/** Whether a point is on a flower bed or its hedge. */
export function onFlowerBed(x: number, z: number): boolean {
  const out = Math.hypot(x, z);
  if (out < BED_FROM - 0.3 || out > BED_TO + 0.7) return false;
  return BEDS.some(([from, to]) => {
    const past = ((Math.atan2(x, z) - from) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    return past < to - from + 0.03 || past > Math.PI * 2 - 0.03;
  });
}

export function* createParkProps(): Build<{ group: THREE.Group; lakeside: THREE.Mesh[]; update(seconds: number): void }> {
  const group = new THREE.Group();
  group.name = "park-props";
  const random = seededRandom(20270201);
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide });

  const byWater = new Pieces();
  buildBandstand(byWater);
  yield "park: bandstand";
  buildBridge(byWater);
  yield "park: bridge";
  buildJetty(byWater, random);
  yield "park: jetty";
  const wind = { value: 0 };
  const willows = yield* buildWillows(byWater, wind);
  yield "park: willows";
  const lakeside = [yield* byWater.meshInSteps(material), willows];
  group.add(...lakeside);
  yield "park: lakeside";

  const solid = new Pieces();
  for (const { x, z } of PARK_BENCHES) {
    buildBench(solid, x, z);
    yield "park: bench";
  }
  for (const [x, z] of [[-15.6, -22.2], [15.6, -22.2], [-16.5, 23.8], [17, 24], [-23.4, -6.5], [20.8, 6.4], [0, 22.9], [25.6, -40.4]]) {
    buildLamp(solid, x, z);
    yield "park: lamp";
  }
  for (const [x, z, yaw, colour] of [[-8.4, -10.6, 0.5, 0xc23b34], [10.4, 8.6, -0.4, 0x2f62a8], [-11, 9.2, 1.1, 0xd08a2c]]) {
    buildPicnic(solid, x, z, yaw, colour);
    yield "park: picnic";
  }
  buildBicycle(solid, 12.2, -22);
  yield "park: furniture";
  group.add(yield* createFlowerBeds(solid, random));
  group.add(yield* solid.meshInSteps(material));
  yield "park: solids";
  group.add(createLilies(random));
  yield "park: lilies";

  const moving: Moving[] = [];
  for (const create of [createFountain, createWaterfowl, createBalloons]) {
    moving.push(create());
    yield "park: moving part";
  }
  for (const part of moving) group.add(part.group);
  yield "park: moving";
  const update = (seconds: number) => {
    wind.value = seconds;
    for (const part of moving) part.update(seconds);
  };
  update(0);
  return { group, lakeside, update };
}

type Moving = { group: THREE.Object3D; update(seconds: number): void };

// --- By the lake ---

const WHITE = 0xf3efe4;

/** A Victorian bandstand: eight white columns on a stone base under a red bell-shaped roof. */
function buildBandstand(solid: Pieces): void {
  const ground = parkGroundHeight(ISLAND.x, ISLAND.z);
  // Turned so one side, with the steps, faces the bridge.
  solid.at(placed(ISLAND.x, ground, ISLAND.z));
  const sides = 8, wide = 3.2, floor = 0.72, eaves = floor + 3;
  const corner = (k: number, radius: number): [number, number] => {
    const angle = (k + 0.5) / sides * Math.PI * 2;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius];
  };
  const drum = (top: number, bottom: number, height: number, y: number, colour: number) =>
    solid.add(new THREE.CylinderGeometry(top, bottom, height, sides).rotateY(Math.PI / 8).translate(0, y, 0), colour);
  drum(wide + 0.15, wide + 0.3, floor + 0.4, floor / 2 - 0.2, 0xb8a78e);
  drum(wide + 0.3, wide + 0.3, 0.1, floor, 0xd9ccb4);
  for (let step = 0; step < 4; step++) solid.box(wide + 0.25 + step * 0.32, floor - 0.12 - step * 0.18, 0, 0.34, 0.16, 1.7, 0xcdbfa6);
  for (let k = 0; k < sides; k++) {
    const [x, z] = corner(k, wide);
    solid.bar([x, floor, z], [x, eaves, z], 0.07, WHITE, 10);
    solid.box(x, floor + 0.12, z, 0.24, 0.2, 0.24, WHITE);
    solid.box(x, eaves - 0.35, z, 0.22, 0.1, 0.22, 0xc9a24a);
    const [nx, nz] = corner(k + 1, wide);
    solid.bar([x, eaves - 0.05, z], [nx, eaves - 0.05, nz], 0.09, WHITE, 6);
    // Fretwork brackets curving up from each column to the beam.
    for (const [ax, az, bx, bz] of [[x, z, nx, nz], [nx, nz, x, z]]) {
      for (let i = 0; i < 5; i++) {
        const at = (t: number): [number, number, number] => {
          const along = 0.34 * (1 - Math.cos(t * Math.PI / 2));
          return [THREE.MathUtils.lerp(ax, bx, along), eaves - 0.85 + 0.75 * Math.sin(t * Math.PI / 2), THREE.MathUtils.lerp(az, bz, along)];
        };
        solid.bar(at(i / 5), at((i + 1) / 5), 0.028, WHITE, 5);
      }
    }
    // A balustrade on every side but the steps' (the one facing +x).
    if (k !== sides - 1) {
      for (const y of [floor + 0.18, floor + 0.88]) solid.bar([x, y, z], [nx, y, nz], 0.035, WHITE, 6);
      for (let i = 1; i < 12; i++) {
        const px = THREE.MathUtils.lerp(x, nx, i / 12), pz = THREE.MathUtils.lerp(z, nz, i / 12);
        solid.bar([px, floor + 0.18, pz], [px, floor + 0.88, pz], 0.018, WHITE, 5);
      }
    }
    // Bunting looped from column to column.
    const flags = [0xd8483c, 0xf2c14a, 0x3f86c0, 0x55a868];
    for (let i = 0; i < 9; i++) {
      const t = (i + 0.5) / 9;
      const flag = new THREE.BufferGeometry();
      const y = eaves - 0.2 - 0.32 * 4 * t * (1 - t);
      const at = (s: number) => [THREE.MathUtils.lerp(x, nx, s) * 1.03, THREE.MathUtils.lerp(z, nz, s) * 1.03];
      const [ax, az] = at(t - 0.045), [bx, bz] = at(t + 0.045), [mx, mz] = at(t);
      flag.setAttribute("position", new THREE.Float32BufferAttribute([ax, y, az, bx, y, bz, mx, y - 0.2, mz], 3));
      flag.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(6), 2));
      flag.computeVertexNormals();
      solid.add(flag, flags[(i + k) % 4]);
    }
  }
  // The roof, swept up like a bell, its panels seamed in cream, with a lantern and a gilt finial on top.
  const profile = [[wide + 0.75, 0], [wide + 0.7, 0.12], [2.9, 0.46], [2.05, 0.95], [1.35, 1.5], [0.85, 2.05], [0.55, 2.4]];
  const roof = new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), sides).rotateY(Math.PI / 8).toNonIndexed();
  roof.computeVertexNormals();
  solid.add(roof.translate(0, eaves, 0), (_, triangle) => Math.floor(triangle / 2) % (profile.length - 1) === 0 ? WHITE : 0xa8362f);
  for (let k = 0; k < sides; k++) for (let i = 1; i < profile.length - 1; i++) {
    const [ax, az] = corner(k, profile[i][0]), [bx, bz] = corner(k, profile[i + 1][0]);
    solid.bar([ax, eaves + profile[i][1] + 0.02, az], [bx, eaves + profile[i + 1][1] + 0.02, bz], 0.045, 0xf0dfb8, 5);
  }
  drum(0.42, 0.42, 0.42, eaves + 2.55, WHITE);
  solid.add(new THREE.ConeGeometry(0.66, 0.6, sides).rotateY(Math.PI / 8).translate(0, eaves + 3.05, 0), 0xa8362f);
  solid.add(new THREE.SphereGeometry(0.11, 10, 8).translate(0, eaves + 3.42, 0), 0xd9ab3e);
  solid.bar([0, eaves + 3.4, 0], [0, eaves + 3.95, 0], 0.022, 0xd9ab3e, 6);
}

/** An arched footbridge from the island to the shore where the path comes down to the water. */
function buildBridge(solid: Pieces): void {
  const from = ISLAND.x + ISLAND.radius - 1, to = 28;
  const middle = (from + to) / 2, half = (to - from) / 2;
  solid.at(placed(middle, LAKE_LEVEL, ISLAND.z));
  const deck = (x: number) => 0.42 + 1.75 * (1 - (x / half) ** 2);
  const planks = 58, width = 0.95;
  for (let i = 0; i < planks; i++) {
    const x = -half + (i + 0.5) / planks * 2 * half;
    const lean = Math.atan(-2 * 1.75 * x / half ** 2);
    solid.box(x, deck(x), 0, 2 * half / planks * 0.93 / Math.cos(lean), 0.07, width * 2 + 0.1, [0xa98a66, 0x9b7d5b, 0xb59671][i * 7 % 3], [0, 0, lean]);
  }
  const parts = 28;
  for (const side of [-width, width]) {
    for (let i = 0; i < parts; i++) {
      const a = -half + i / parts * 2 * half, b = -half + (i + 1) / parts * 2 * half;
      // The arch under the deck springs from low down at each bank; the handrail follows the deck.
      const arch = (x: number) => -0.25 + 2 * (1 - (x / half) ** 2);
      solid.bar([a, arch(a), side], [b, arch(b), side], 0.1, WHITE, 6);
      solid.bar([a, deck(a) + 1, side], [b, deck(b) + 1, side], 0.05, WHITE, 6);
      solid.bar([a, deck(a) + 0.14, side], [b, deck(b) + 0.14, side], 0.035, WHITE, 5);
      if (i % 2 === 0) solid.box(a, deck(a) + 0.5, side, 0.09, 1.08, 0.09, WHITE);
      // Crossed braces in the panels.
      if (i % 2 === 0) {
        const c = -half + (i + 2) / parts * 2 * half;
        solid.bar([a, deck(a) + 0.16, side], [c, deck(c) + 0.98, side], 0.02, WHITE, 4);
        solid.bar([a, deck(a) + 0.98, side], [c, deck(c) + 0.16, side], 0.02, WHITE, 4);
      }
    }
    for (const end of [-half, half]) {
      solid.box(end, 0.75, side, 0.24, 1.9, 0.24, WHITE);
      solid.add(new THREE.SphereGeometry(0.15, 10, 8).translate(end, 1.8, side), WHITE);
    }
  }
}

/** Where the weeping willows stand, [x, z, size]. */
export const WILLOWS: readonly (readonly [number, number, number])[] = [[-21.5, -47, 1.05], [-13, -63.5, 1.2], [18, -64, 1.1], [30.4, -50.5, 0.95]];

/**
 * Weeping willows on the shore: strands of leaves arching out from the top and trailing down
 * towards the water, swaying at their ends. The trunks go with the other pieces.
 */
function* buildWillows(solid: Pieces, wind: { value: number }): Build<THREE.Mesh> {
  const random = seededRandom(20270215);
  const position: number[] = [], normal: number[] = [], colour: number[] = [], sway: number[] = [];
  const tint = new THREE.Color(), leaf = new THREE.Color(0x6b8a3a), deep = new THREE.Color(0x2c451c);
  for (const [x, z, size] of WILLOWS) {
    const ground = parkGroundHeight(x, z) - 0.15;
    solid.at(placed(x, ground, z).scale(new THREE.Vector3(size, size, size)));
    solid.add(new THREE.CylinderGeometry(0.24, 0.46, 4, 9).translate(0, 1.9, 0), 0x5b4a38);
    for (let k = 0; k < 7; k++) {
      const angle = k / 7 * Math.PI * 2;
      solid.bar([0, 3.6, 0], [Math.cos(angle) * 1.8, 6, Math.sin(angle) * 1.8], 0.08, 0x5b4a38, 5);
    }
    for (let strand = 0; strand < 420; strand++) {
      const angle = random() * Math.PI * 2;
      // Gathered into boughs, which part the curtain here and there.
      const bough = 0.86 + 0.14 * Math.sin(angle * 7 + x);
      const start = Math.sqrt(random()), reach = (0.5 + start * 3.2) * bough;
      const top = 7.3 - 2 * start ** 2 + random() * 0.3, foot = 0.6 + random() * 1.7 + (1 - start) * 1.6;
      const cos = Math.cos(angle), sin = Math.sin(angle), shade = 0.8 + random() * 0.4;
      const leaves = Math.ceil((top - foot) / 0.42);
      const at = (t: number): [number, number, number] => {
        const out = (reach + 0.55 * Math.sin(Math.min(1, t * 2.2) * Math.PI / 2)) * size;
        return [x + cos * out, ground + THREE.MathUtils.lerp(top, foot, t) * size, z + sin * out];
      };
      for (let i = 0; i < leaves; i++) {
        const [ax, ay, az] = at(i / leaves), [bx, by, bz] = at((i + 1.7) / leaves);
        const wide = (0.1 - 0.035 * i / leaves) * size, lean = (random() - 0.5) * 0.14;
        position.push(ax - sin * wide, ay, az + cos * wide, ax + sin * wide, ay + 0.05, az - cos * wide, bx - sin * lean, by, bz + cos * lean);
        tint.copy(deep).lerp(leaf, THREE.MathUtils.clamp(0.25 + start * 0.55 + (i % 2) * 0.2, 0, 1)).multiplyScalar(shade * (0.75 + 0.25 * (i % 3)));
        for (let corner = 0; corner < 3; corner++) {
          normal.push(cos * 0.75, 0.66, sin * 0.75);
          colour.push(tint.r, tint.g, tint.b);
          sway.push(1.7 * (i + (corner === 2 ? 1.7 : 0)) / leaves);
        }
      }
      if (sliceUsed()) yield "park: willow strands";
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colour, 3));
  geometry.setAttribute("sway", new THREE.Float32BufferAttribute(sway, 1));
  const mesh = new THREE.Mesh(geometry, addWind(foliageShading(new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.85, side: THREE.DoubleSide,
  }), 0), wind, "wind-willow"));
  mesh.receiveShadow = true;
  mesh.userData.skipAo = true;
  return mesh;
}

/** A short jetty on the near shore with rowing boats tied up either side. */
function buildJetty(solid: Pieces, random: () => number): void {
  const x = -10.4, from = -27.4, length = 6.4;
  solid.at(placed(x, LAKE_LEVEL, from));
  for (let z = 0; z < length; z += 0.2) solid.box((random() - 0.5) * 0.04, 0.42, -z, 1.5, 0.05, 0.18, [0x97795a, 0x8a6d50, 0xa38565][Math.floor(random() * 3)]);
  for (let z = 0.2; z < length; z += 2) for (const side of [-0.7, 0.7]) solid.bar([side, -1.1, -z], [side, 0.95, -z], 0.07, 0x6a5340, 7);
  const boats = [[-1.75, -3.7, 1.5, 0x2f7f8f, 0xf1e6cf, 0xf1e6cf], [1.8, -4.3, 1.66, 0xb5402f, 0xf1e6cf, 0xf1e6cf], [-3.9, -3, 1.36, 0x3f7a4c, 0xf1e6cf, 0xf0b03a]] as const;
  for (const [bx, bz, yaw, hull, trim, band] of boats) {
    const at = placed(x + bx, LAKE_LEVEL - 0.2, from + bz, yaw);
    buildBoat(solid, at, hull, trim, band);
    // Floorboards, over the water that would otherwise show inside the hull.
    solid.box(-0.1, 0.24, 0, 3.1, 0.03, 1.12, 0xb08a5e);
    solid.box(1.35, 0.27, 0, 0.7, 0.03, 0.7, 0xb08a5e);
  }
}

// --- Round the lawn ---

function buildBench(solid: Pieces, x: number, z: number): void {
  solid.at(placed(x, parkGroundHeight(x, z), z, Math.atan2(-x, -z)));
  const wood = [0x8a5f3a, 0x7d5533, 0x966a43], iron = 0x23302a;
  for (let i = 0; i < 4; i++) solid.box(0, 0.43, 0.2 - i * 0.13, 1.8, 0.035, 0.11, wood[i % 3]);
  for (let i = 0; i < 4; i++) solid.box(0, 0.56 + i * 0.12, -0.29 - i * 0.028, 1.8, 0.1, 0.03, wood[(i + 1) % 3], [-0.22, 0, 0]);
  for (const side of [-0.82, 0.82]) {
    solid.bar([side, 0, 0.24], [side, 0.66, 0.2], 0.026, iron);
    solid.bar([side, 0, -0.36], [side, 0.42, -0.24], 0.026, iron);
    solid.bar([side, 0.42, -0.24], [side, 1, -0.4], 0.026, iron);
    solid.bar([side, 0.66, 0.24], [side, 0.68, -0.32], 0.032, iron);
  }
}

/** An iron lamp post with a glazed lantern. */
function buildLamp(solid: Pieces, x: number, z: number): void {
  solid.at(placed(x, parkGroundHeight(x, z), z));
  const iron = 0x1f2b27;
  solid.add(new THREE.CylinderGeometry(0.1, 0.17, 0.55, 8).translate(0, 0.2, 0), iron);
  solid.bar([0, 0.4, 0], [0, 2.85, 0], 0.045, iron, 8);
  solid.add(new THREE.TorusGeometry(0.075, 0.03, 6, 12).rotateX(Math.PI / 2).translate(0, 1.1, 0), iron);
  solid.bar([-0.28, 2.6, 0], [0.28, 2.6, 0], 0.02, iron, 6);
  solid.add(new THREE.CylinderGeometry(0.19, 0.11, 0.42, 6).translate(0, 3.07, 0), 0xf6ecc8);
  for (let k = 0; k < 6; k++) {
    const angle = k / 6 * Math.PI * 2;
    solid.bar([Math.sin(angle) * 0.115, 2.86, Math.cos(angle) * 0.115], [Math.sin(angle) * 0.195, 3.28, Math.cos(angle) * 0.195], 0.013, iron, 4);
  }
  solid.add(new THREE.ConeGeometry(0.27, 0.24, 6).translate(0, 3.4, 0), iron);
  solid.add(new THREE.SphereGeometry(0.045, 8, 6).translate(0, 3.55, 0), 0xc9a24a);
}

/** A checked blanket on the grass with a hamper, plates and lunch laid out on it. */
function buildPicnic(solid: Pieces, x: number, z: number, yaw: number, colour: number): void {
  solid.at(placed(x, parkGroundHeight(x, z), z, yaw));
  const cells = 14, size = 2.3, cell = size / cells;
  const full = new THREE.Color(colour), pale = new THREE.Color(0xf6f0e2);
  const half = full.clone().lerp(pale, 0.5).getHex();
  for (let i = 0; i < cells; i++) for (let k = 0; k < cells; k++) {
    // Woven gingham: solid where two coloured bands cross, half where one does. Lying on the
    // grass, it rises and falls a little.
    const tone = i % 2 && k % 2 ? colour : i % 2 || k % 2 ? half : pale.getHex();
    const px = (i + 0.5) * cell - size / 2, pz = (k + 0.5) * cell - size / 2;
    solid.box(px, 0.035 + 0.008 * Math.sin(px * 4) * Math.cos(pz * 5), pz, cell, 0.012, cell, tone);
  }
  // The hamper, its lid open.
  const wicker = [0xb5854c, 0xa2743f];
  for (let row = 0; row < 5; row++) solid.box(0.55, 0.075 + row * 0.055, -0.55, 0.62 - (row % 2) * 0.015, 0.053, 0.42 - (row % 2) * 0.015, wicker[row % 2]);
  solid.box(0.55, 0.47, -0.79, 0.62, 0.36, 0.035, wicker[0], [-0.3, 0, 0]);
  solid.box(0.55, 0.34, -0.55, 0.56, 0.02, 0.36, 0xf6f0e2);
  for (const [px, pz, food] of [[-0.45, -0.3, 0xd99a4e], [0.1, 0.45, 0xb8d06a], [-0.55, 0.5, 0xd2564a]] as const) {
    solid.add(new THREE.CylinderGeometry(0.15, 0.11, 0.025, 18).translate(px, 0.06, pz), 0xfbf8f0);
    for (let k = 0; k < 3; k++) solid.add(new THREE.SphereGeometry(0.05, 8, 6).translate(px + Math.cos(k * 2.1) * 0.055, 0.1, pz + Math.sin(k * 2.1) * 0.055), food);
  }
  solid.add(new THREE.CylinderGeometry(0.042, 0.042, 0.2, 10).translate(-0.05, 0.14, -0.1), 0x2f5d3a);
  solid.add(new THREE.CylinderGeometry(0.014, 0.03, 0.11, 8).translate(-0.05, 0.29, -0.1), 0x2f5d3a);
  for (const [px, pz] of [[0.12, 0.02], [-0.2, 0.12]]) solid.add(new THREE.CylinderGeometry(0.035, 0.028, 0.09, 10).translate(px, 0.09, pz), 0xf0c04a);
  solid.add(new THREE.SphereGeometry(0.24, 12, 8).scale(1, 0.42, 0.85).translate(0.75, 0.13, 0.6), colour);
}

/** A town bicycle on its stand, a basket on the front. */
function buildBicycle(solid: Pieces, x: number, z: number): void {
  solid.at(placed(x, parkGroundHeight(x, z), z, 0.35, 0, 0.1));
  const frame = 0x2f8f8a, black = 0x1c1c1c, steel = 0xb9bec2;
  for (const wx of [-0.54, 0.54]) {
    solid.add(new THREE.TorusGeometry(0.33, 0.021, 6, 28).translate(wx, 0.35, 0), black);
    solid.add(new THREE.TorusGeometry(0.305, 0.009, 5, 28).translate(wx, 0.35, 0), steel);
    for (let k = 0; k < 7; k++) {
      const a = k / 7 * Math.PI;
      solid.bar([wx - Math.cos(a) * 0.3, 0.35 - Math.sin(a) * 0.3, 0], [wx + Math.cos(a) * 0.3, 0.35 + Math.sin(a) * 0.3, 0], 0.003, steel, 3);
    }
  }
  const bars: [[number, number, number], [number, number, number], number, number][] = [
    [[-0.54, 0.35, 0], [-0.1, 0.3, 0], 0.016, frame], [[-0.1, 0.3, 0], [-0.24, 0.86, 0], 0.018, frame], [[-0.54, 0.35, 0], [-0.21, 0.76, 0], 0.013, frame],
    [[-0.1, 0.3, 0], [0.36, 0.78, 0], 0.02, frame], [[-0.18, 0.62, 0], [0.38, 0.88, 0], 0.018, frame], [[0.54, 0.35, 0], [0.36, 0.98, 0], 0.018, frame],
    [[0.36, 0.98, -0.27], [0.36, 0.98, 0.27], 0.012, steel], [[0.36, 0.98, -0.27], [0.22, 1, -0.29], 0.018, black], [[0.36, 0.98, 0.27], [0.22, 1, 0.29], 0.018, black],
    [[-0.1, 0.3, 0.02], [-0.22, 0.02, 0.16], 0.01, steel], [[-0.1, 0.3, -0.12], [-0.1, 0.3, 0.12], 0.012, steel],
  ];
  for (const [a, b, radius, colour] of bars) solid.bar(a, b, radius, colour);
  solid.add(new THREE.SphereGeometry(0.13, 10, 6).scale(1.1, 0.35, 0.7).translate(-0.27, 0.9, 0), 0x6a4327);
  solid.box(0.55, 0.93, 0, 0.26, 0.2, 0.34, 0xb5854c);
  for (let k = 0; k < 5; k++) solid.add(new THREE.SphereGeometry(0.055, 7, 5).translate(0.49 + (k % 3) * 0.06, 1.06, -0.1 + k * 0.05), [0xe58fb4, 0xf2d23c, 0xffffff][k % 3]);
}

/** Tulips in bands of colour, a low hedge behind them, and a clipped ball in a pot at each end. */
function* createFlowerBeds(solid: Pieces, random: () => number): Build<THREE.Group> {
  const group = new THREE.Group();
  const schemes = [[0xd6303a, 0xf6d13e, 0xfaf6ee], [0x8a4bb0, 0xf49ac1, 0xfaf6ee], [0xf07a2a, 0xf6d13e, 0xd6303a], [0xf49ac1, 0xfaf6ee, 0x6f62c9]];
  const flowers: { matrix: THREE.Matrix4; colour: number }[] = [];
  const hedge: THREE.Matrix4[] = [];
  const turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const upright = (x: number, y: number, z: number, size: number, tall = size) =>
    new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), turn.setFromAxisAngle(up, random() * Math.PI * 2), new THREE.Vector3(size, tall, size));
  for (const [index, [from, to]] of BEDS.entries()) {
    const scheme = schemes[index % schemes.length];
    // Turned earth, heaped a little, with a stone kerb on the lawn's side.
    const steps = Math.ceil((to - from) * 20);
    for (let k = 0; k < steps; k++) {
      const angle = THREE.MathUtils.lerp(from, to, (k + 0.5) / steps);
      const long = (to - from) / steps;
      const middle = (BED_FROM + BED_TO) / 2;
      const x = Math.sin(angle) * middle, z = Math.cos(angle) * middle;
      solid.at(placed(x, parkGroundHeight(x, z), z, angle));
      solid.box(0, 0.02, 0, long * BED_TO + 0.02, 0.16, BED_TO - BED_FROM, 0x4a3324);
      solid.box(0, 0.06, -(BED_TO - BED_FROM) / 2 - 0.06, long * BED_FROM * 0.95, 0.16, 0.12, 0xc9bda6);
    }
    const rows = 6;
    for (let row = 0; row < rows; row++) {
      const out = BED_FROM + 0.16 + row * (BED_TO - BED_FROM - 0.3) / (rows - 1);
      for (let along = from * out + 0.1; along < to * out; along += 0.19) {
        const angle = along / out + (random() - 0.5) * 0.006, at = out + (random() - 0.5) * 0.09;
        const x = Math.sin(angle) * at, z = Math.cos(angle) * at;
        flowers.push({ matrix: upright(x, parkGroundHeight(x, z) + 0.08, z, 0.9 + random() * 0.25, 0.85 + row * 0.045 + random() * 0.25), colour: scheme[Math.floor(row / 2)] });
      }
    }
    for (let along = from * BED_TO; along <= to * BED_TO; along += 0.36) {
      const angle = along / BED_TO, at = BED_TO + 0.32;
      const x = Math.sin(angle) * at, z = Math.cos(angle) * at;
      hedge.push(upright(x, parkGroundHeight(x, z) + 0.22, z, 0.37, 0.42));
    }
    for (const end of [from - 0.045, to + 0.045]) {
      const x = Math.sin(end) * 16.6, z = Math.cos(end) * 16.6;
      // Not right under the Wide camera, where only their tops would poke into the picture.
      if (z > 15) continue;
      solid.at(placed(x, parkGroundHeight(x, z), z));
      solid.add(new THREE.CylinderGeometry(0.34, 0.24, 0.5, 14).translate(0, 0.24, 0), 0xb8653f);
      solid.add(new THREE.CylinderGeometry(0.38, 0.38, 0.09, 14).translate(0, 0.49, 0), 0xc4714a);
      solid.bar([0, 0.4, 0], [0, 0.85, 0], 0.035, 0x6a5340);
      hedge.push(upright(x, parkGroundHeight(x, z) + 1.12, z, 0.46));
    }
    yield "park: flower bed";
  }
  const stalk = new Pieces();
  stalk.bar([0, 0, 0], [0, 0.34, 0], 0.007, 0x5f8f3e, 4);
  for (const side of [-1, 1]) {
    const leaf = new THREE.PlaneGeometry(0.05, 0.27, 1, 2).translate(0, 0.135, 0).rotateX(0.28).rotateY(side * 1.4);
    stalk.add(leaf, 0x5b8a45);
  }
  // A cup of petals, open at the top.
  const cup = new THREE.LatheGeometry([[0.008, 0], [0.036, 0.02], [0.046, 0.055], [0.036, 0.1]].map(([x, y]) => new THREE.Vector2(x, y)), 6).translate(0, 0.33, 0);
  const plain = new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide });
  const stalkMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
  const tint = new THREE.Color();
  for (const [geometry, material, coloured] of [[stalk.mesh(stalkMaterial).geometry, stalkMaterial, false], [cup, plain, true]] as const) {
    const mesh = new THREE.InstancedMesh(geometry, material, flowers.length);
    flowers.forEach(({ matrix, colour }, i) => {
      mesh.setMatrixAt(i, matrix);
      if (coloured) mesh.setColorAt(i, tint.setHex(colour));
    });
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  const lump = [{ centre: new THREE.Vector3(), radius: 1 }];
  for (const [geometry, material] of [
    [new THREE.IcosahedronGeometry(0.78, 1), new THREE.MeshStandardMaterial({ color: 0xb4b4b4, roughness: 1 })],
    [leafyLumps(lump, 60, random), leafMaterial("broadleaf")],
  ] as const) {
    const mesh = new THREE.InstancedMesh(geometry, material, hedge.length);
    hedge.forEach((matrix, i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, tint.setRGB(0.17, 0.3, 0.1));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.skipAo = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}

// --- On the water ---

/** Lily pads in rafts near the shore, a few in flower. */
function createLilies(random: () => number): THREE.Group {
  const group = new THREE.Group();
  const pads: THREE.Matrix4[] = [], blooms: THREE.Matrix4[] = [];
  for (const [cx, cz] of [[-3.5, -28.5], [14, -30.4], [1.5, -44.5], [-15.6, -40], [17.5, -51.5], [-2, -57]]) {
    for (let k = 0; k < 26; k++) {
      const angle = random() * Math.PI * 2, out = Math.sqrt(random()) * 2.4;
      const x = cx + Math.cos(angle) * out * 1.5, z = cz + Math.sin(angle) * out;
      if (lakeEdge(x, z) > 0.96 || Math.hypot(x - ISLAND.x, z - ISLAND.z) < ISLAND.radius + 0.5) continue;
      const size = 0.17 + random() * 0.2;
      const place = new THREE.Matrix4().makeRotationY(random() * 6.3).scale(new THREE.Vector3(size, size, size)).setPosition(x, LAKE_LEVEL + 0.012 + k * 0.0006, z);
      pads.push(place);
      if (random() < 0.16) blooms.push(new THREE.Matrix4().makeScale(1, 1, 1).setPosition(x, LAKE_LEVEL + 0.03, z));
    }
  }
  const bloom = new THREE.ConeGeometry(0.1, 0.1, 9, 1, true).rotateX(Math.PI).translate(0, 0.05, 0);
  for (const [geometry, colour, places] of [
    [new THREE.CircleGeometry(1, 18, 0.2, Math.PI * 2 - 0.4).rotateX(-Math.PI / 2), 0x4f8a3c, pads], [bloom, 0xf7cfe0, blooms],
  ] as const) {
    const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ color: colour, roughness: 0.6, side: THREE.DoubleSide }), places.length);
    places.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}

const FOUNTAIN = { x: -8, z: -45 };

/** A fountain playing out on the lake: a tall jet with a ring of lower ones falling round it. */
function createFountain(): Moving {
  const drops = 900;
  const random = seededRandom(20270207);
  // Each drop goes up and comes down over and over, from its own moment: how fast up, out, which way.
  const plans = Array.from({ length: drops }, (_, i) => {
    const jet = i < 340;
    return {
      up: jet ? 8.6 + random() * 1.1 : 5.2 + random() * 0.5, out: jet ? random() * 0.5 : 1.75 + random() * 0.3,
      angle: jet ? random() * Math.PI * 2 : (i % 10) / 10 * Math.PI * 2 + (random() - 0.5) * 0.09, offset: random(), size: 0.6 + random() * 0.8,
    };
  });
  const mesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.026, 0),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, emissive: 0x7f959f, transparent: true, opacity: 0.62, depthWrite: false }), drops);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.userData.skipAo = true;
  const matrix = new THREE.Matrix4();
  const update = (seconds: number): void => {
    for (const [i, { up, out, angle, offset, size }] of plans.entries()) {
      const flight = 2 * up / 9.81;
      const t = ((seconds / flight + offset) % 1 + 1) % 1 * flight;
      const speed = up - 9.81 * t;
      // Drawn out along its fall, and breaking up as it comes down.
      const wide = size * (1 + t * 0.6);
      matrix.makeScale(wide, wide * (1.2 + Math.abs(speed) * 0.7), wide);
      matrix.setPosition(FOUNTAIN.x + Math.cos(angle) * out * t, LAKE_LEVEL + up * t - 4.905 * t * t, FOUNTAIN.z + Math.sin(angle) * out * t);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  return { group: mesh, update };
}

/** Swans gliding round the fountain, and a duck leading her ducklings along the near shore. */
function createWaterfowl(): Moving {
  const group = new THREE.Group();
  const white = 0xf7f5ef;
  const swan = blobs([
    { at: [0, 0.16, 0], size: [0.52, 0.2, 0.26], colour: white },
    { at: [-0.42, 0.27, 0], size: [0.24, 0.13, 0.17], colour: white, tilt: [0, 0, -0.45] },
    { at: [-0.05, 0.27, 0.13], size: [0.4, 0.15, 0.11], colour: 0xffffff }, { at: [-0.05, 0.27, -0.13], size: [0.4, 0.15, 0.11], colour: 0xffffff },
    { at: [0.46, 0.36, 0], size: [0.09, 0.2, 0.075], colour: white, tilt: [0, 0, -0.5] },
    { at: [0.5, 0.62, 0], size: [0.058, 0.2, 0.056], colour: white, tilt: [0, 0, 0.22] },
    { at: [0.52, 0.84, 0], size: [0.095, 0.065, 0.058], colour: white, tilt: [0, 0, -0.25] },
    { at: [0.64, 0.8, 0], size: [0.075, 0.026, 0.03], colour: 0xe8792a, tilt: [0, 0, -0.35] },
    { at: [0.575, 0.84, 0], size: [0.03, 0.03, 0.035], colour: 0x1d1a18 },
  ]);
  const duck = blobs([
    { at: [0, 0.07, 0], size: [0.24, 0.1, 0.12], colour: 0x7a5c40 }, { at: [-0.2, 0.12, 0], size: [0.1, 0.05, 0.07], colour: 0x5f4630, tilt: [0, 0, -0.4] },
    { at: [0.18, 0.2, 0], size: [0.06, 0.08, 0.055], colour: 0x86684a }, { at: [0.2, 0.26, 0], size: [0.07, 0.055, 0.052], colour: 0x6d5139 },
    { at: [0.285, 0.245, 0], size: [0.045, 0.014, 0.028], colour: 0xd9902f },
  ]);
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
  // Each a round of its own: [middle x, z, reach x, z, seconds a lap, where it starts, size].
  const swans = [[-8, -44, 7, 6.4, 95, 0, 1.15], [-8, -44, 7, 6.4, 95, 0.045, 1.05], [2.5, -34, -3.4, 2.4, 70, 0.4, 1.15]];
  const ducks = Array.from({ length: 6 }, (_, i) => [1.2, -30.4, 4.6, 1.5, 64, -i * 0.022 - (i ? 0.012 : 0), i ? 0.55 : 1.2]);
  const place = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), size = new THREE.Vector3();
  const flocks = [[swan, swans], [duck, ducks]] as const;
  const meshes = flocks.map(([geometry, laps]) => {
    const mesh = new THREE.InstancedMesh(geometry, material, laps.length);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  });
  const update = (seconds: number): void => {
    flocks.forEach(([, laps], kind) => {
      laps.forEach(([cx, cz, rx, rz, lap, start, scale], i) => {
        const angle = (seconds / lap + start) * Math.PI * 2;
        const sway = 1 + 0.12 * Math.sin(angle * 3);
        at.set(cx + Math.cos(angle) * rx * sway, LAKE_LEVEL - 0.03 + 0.012 * Math.sin(seconds * 1.7 + i * 2), cz + Math.sin(angle) * rz * sway);
        // Facing the way it swims (+x forward).
        turn.setFromAxisAngle(up, Math.atan2(-Math.cos(angle) * rz, -Math.sin(angle) * rx));
        meshes[kind].setMatrixAt(i, place.compose(at, turn, size.setScalar(scale)));
      });
      meshes[kind].instanceMatrix.needsUpdate = true;
    });
  };
  return { group, update };
}

// --- In the sky ---

/** The way the breeze blows the balloons, over the ground. */
const BREEZE = new THREE.Vector3(0.93, 0, -0.37).normalize();
/** How far down the breeze a balloon goes, from as far up it, before it is out of sight and comes round again. */
const BALLOON_REACH = 500;
/**
 * The camera stops seeing before a balloon is out of sight, so past this far off the distances are drawn
 * squeezed together, and the balloon smaller to match. The further of two is still drawn behind.
 */
const BALLOON_SQUEEZED = 190;

/**
 * Hot-air balloons going over on the breeze, all one way and the higher ones faster, as the wind is up
 * there. Each fades into the haze as it leaves, and comes in again from upwind just as faint.
 */
export function createBalloons(): Moving {
  const group = new THREE.Group();
  const kinds = [
    { at: [-27, 47, -128], size: 1.1, colours: [0xd8382f, 0xf7efe0, 0xf2b632] },
    { at: [38, 62, -178], size: 1.05, colours: [0x2c74b8, 0xf7efe0, 0x2c74b8] },
    { at: [-120, 72, -70], size: 1, colours: [0xf08a24, 0x7a3fa0, 0xf5d04a] },
    { at: [70, 54, 140], size: 1.1, colours: [0x2f9a6a, 0xf7efe0, 0xd8382f] },
    // Further up the breeze at first, to follow the others in.
    { at: [-345, 56, -52], size: 1.1, colours: [0xf5d04a, 0xd8382f, 0xf5d04a] },
    { at: [-194, 66, 217], size: 1, colours: [0x7a3fa0, 0xf7efe0, 0x2c74b8] },
    { at: [-452, 84, 29], size: 1.05, colours: [0xf7efe0, 0x2f9a6a, 0xf7efe0] },
  ];
  const haze = new THREE.Color(0xc3d8ea);
  const balloons = kinds.map(({ at, size, colours }) => {
    const pieces = new Pieces();
    const profile = [[0.9, -6.6], [1.5, -5.6], [2.9, -3.6], [4.2, -1.4], [4.85, 0.6], [4.75, 2.2], [4, 3.7], [2.6, 4.8], [1.1, 5.35], [0, 5.45]];
    const gores = 24;
    const envelope = new THREE.LatheGeometry(new THREE.SplineCurve(profile.map(([x, y]) => new THREE.Vector2(Math.max(0, x), y))).getPoints(26), gores);
    const corners = envelope.toNonIndexed().getAttribute("position");
    pieces.add(envelope, (p, triangle) => {
      const mx = corners.getX(triangle * 3) + corners.getX(triangle * 3 + 1) + corners.getX(triangle * 3 + 2);
      const mz = corners.getZ(triangle * 3) + corners.getZ(triangle * 3 + 1) + corners.getZ(triangle * 3 + 2);
      if (Math.abs(p.y - 0.4) < 0.55) return colours[1];
      return colours[Math.floor((Math.atan2(mx, mz) / (Math.PI * 2) + 1) * gores) % 3];
    });
    for (const x of [-0.55, 0.55]) for (const z of [-0.55, 0.55]) pieces.bar([x * 1.3, -6.5, z * 1.3], [x, -8.3, z], 0.03, 0x3a2f26, 4);
    pieces.box(0, -8.75, 0, 1.25, 1, 1.25, 0x9a6b3c);
    pieces.box(0, -8.22, 0, 1.36, 0.14, 1.36, 0x6a4327);
    // Out of the ground haze, which would leave them grey: each has its own, thinner (see update).
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide, fog: false });
    const mesh = pieces.mesh(material);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
    const start = new THREE.Vector3(...at);
    const along = start.dot(BREEZE);
    return { mesh, material, size, along, across: start.addScaledVector(BREEZE, -along), speed: 0.7 + at[1] * 0.008 };
  });
  const update = (seconds: number): void => {
    balloons.forEach(({ mesh, material, size, along, across, speed }, i) => {
      const gone = THREE.MathUtils.euclideanModulo(along + speed * seconds + BALLOON_REACH, BALLOON_REACH * 2) - BALLOON_REACH;
      mesh.position.copy(across).addScaledVector(BREEZE, gone);
      // Sinking a little until the burner is lit, then climbing.
      mesh.position.y += 3 * Math.sin(seconds * 0.037 + i * 2.1) + Math.sin(seconds * 0.083 + i);
      const distance = mesh.position.length();
      const nearer = Math.min(1, (BALLOON_SQUEEZED + (distance - BALLOON_SQUEEZED) * 0.32) / distance);
      mesh.position.multiplyScalar(nearer);
      mesh.scale.setScalar(size * nearer * THREE.MathUtils.smoothstep(BALLOON_REACH - Math.abs(gone), 0, 130));
      mesh.visible = mesh.scale.x > 0.001;
      mesh.rotation.y = i + 0.3 * Math.sin(seconds * 0.009 + i);
      const faint = 1 - Math.exp(-Math.max(0, distance - 190) / 420);
      material.color.setScalar(1 - faint);
      material.emissive.copy(haze).multiplyScalar(faint);
    });
  };
  return { group, update };
}
