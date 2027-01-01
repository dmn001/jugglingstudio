import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Build } from "./buildSteps";
import { seededRandom } from "./parkLife";
import { Pieces, placed } from "./pieces";
import { leafMaterial, leafyLumps } from "./scenery";

/**
 * The rooftop's garden bar: a bar under a planted pergola in one back corner, the stairwell with a
 * water tank on it in the other, sofas round a fire table, planting along the walls,
 * and the glow of all its lamps. Everything stands outside the floor the juggler strolls, and low
 * where the cameras go round. What stands still is merged: one mesh for the solid things, one for
 * what shines, one for the light they throw on the walls and floor, and one for their halos.
 */

export type Roof = { width: number; depth: number; parapet: number };

/** Where people sit, [x, z, height of the seat], all facing the juggler. */
export const ROOFTOP_SEATS: readonly (readonly [number, number, number])[] = [
  [-7.1, -5.05, 0.6], [-4.95, -5.05, 0.6],
  [-8.15, -1.95, 0.42], [-8.15, -0.75, 0.42],
  [8.15, 0.75, 0.42], [8.15, 2.35, 0.42],
  [-7.6, 6.15, 0.45], [7.6, 6.15, 0.45],
];

const FIRE = { x: 6.75, z: 1.5, top: 0.46 };
const STAIRS = { x: 6.9, z: -6.1, width: 3.4, height: 2.7, depth: 3 };
const VENT = { x: 3.55, z: -7.35, top: 1.62 };

const WOOD = [0x94734f, 0x836344, 0xa3825e], DARK_WOOD = 0x4a3020, METAL = 0x25282d;
const WARM = 0xffc988, BRICK = [0x86685a, 0x776052, 0x957868, 0x7c5c50];

export function* createRooftopProps(roof: Roof): Build<{ group: THREE.Group; update(seconds: number): void }> {
  const group = new THREE.Group();
  group.name = "rooftop-props";
  const random = seededRandom(20270301);
  const solid = new Pieces(), glow = new Pieces(), light = new Washes();
  const halos: Halo[] = [];
  const shrubs: THREE.Matrix4[] = [];
  const here = { solid, glow, light, halos, shrubs, random };

  buildWalls(here, roof);
  yield "rooftop: walls";
  buildStairwell(here);
  buildFittings(here, roof);
  yield "rooftop: stairwell";
  buildBar(here);
  yield "rooftop: bar";
  buildLounge(here);
  yield "rooftop: lounge";
  buildPlanting(here, roof);
  yield "rooftop: planters";
  buildFestoons(here, roof);
  yield "rooftop: festoons";

  group.add(yield* solid.meshInSteps(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, side: THREE.DoubleSide })));
  yield "rooftop: solids";
  const shining = yield* glow.meshInSteps(new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  shining.castShadow = false;
  group.add(shining, light.mesh());
  group.add(...plants(shrubs, random));
  yield "rooftop: planting";
  const still = billboards(halos.length);
  halos.forEach(({ at, size, colour, strength }, i) => still.set(i, at, size, colour, strength));
  group.add(still.mesh);

  // Light from behind the juggler, as from all the strings together, so their back is not in the
  // dark and their edges stand out from the city; the bar's lamps; and the fire's.
  const strings = new THREE.PointLight(0xffc890, 7, 20, 1.2);
  strings.position.set(0, 4.3, -5);
  const bar = new THREE.PointLight(0xffb870, 5, 9, 1.5);
  bar.position.set(-6.3, 2.15, -6);
  const fire = new THREE.PointLight(0xff8a3c, 5, 10, 1.5);
  fire.position.set(FIRE.x, 1.05, FIRE.z);
  group.add(strings, bar, fire);

  const moving = [createFire(fire), createSteam()];
  for (const part of moving) group.add(part.mesh);
  yield "rooftop: lights";
  const update = (seconds: number) => { for (const part of moving) part.update(seconds); };
  update(0);
  return { group, update };
}

type Halo = { at: THREE.Vector3; size: number; colour: number; strength: number };
type Here = { solid: Pieces; glow: Pieces; light: Washes; halos: Halo[]; shrubs: THREE.Matrix4[]; random: () => number };
type Moving = { mesh: THREE.Object3D; update(seconds: number): void };

const halo = (halos: Halo[], x: number, y: number, z: number, size: number, colour = WARM, strength = 0.35) =>
  halos.push({ at: new THREE.Vector3(x, y, z), size, colour, strength });

// --- The roof itself ---

/** Bricks in stretcher bond over a wall `width` by `height`, standing a hair proud of it, facing +z from its bottom middle. */
function bricks(width: number, height: number, random: () => number): { geometry: THREE.BufferGeometry; colour: (p: THREE.Vector3, triangle: number) => number } {
  const long = 0.3, high = 0.1, joint = 0.014;
  const position: number[] = [], colours: number[] = [];
  for (let row = 0; row * high < height - 0.02; row++) {
    const y0 = row * high + joint / 2, y1 = Math.min(height, (row + 1) * high) - joint / 2;
    for (let x = -width / 2 - (row % 2) * long / 2; x < width / 2 - 0.02; x += long) {
      const x0 = Math.max(-width / 2, x + joint / 2), x1 = Math.min(width / 2, x + long - joint / 2);
      if (x1 - x0 < 0.02) continue;
      position.push(x0, y0, 0.004, x1, y0, 0.004, x1, y1, 0.004, x0, y0, 0.004, x1, y1, 0.004, x0, y1, 0.004);
      colours.push(BRICK[Math.floor(random() * BRICK.length)]);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(position.length / 3 * 2), 2));
  geometry.computeVertexNormals();
  return { geometry, colour: (_, triangle) => colours[triangle >> 1] };
}

/** The parapet: brick inside, a pale coping along the top, and a line of light tucked under it. */
function buildWalls({ solid, glow, light, random }: Here, roof: Roof): void {
  const halfW = roof.width / 2, halfD = roof.depth / 2;
  const mortar = 0x5a4a42, coping = 0xb4ada2;
  // The walls run down past the deck's edge to the building under it, whose top is at -0.4.
  const height = roof.parapet + 0.4, y = roof.parapet / 2 - 0.2;
  solid.at(new THREE.Matrix4());
  for (const end of [-1, 1]) {
    solid.box(0, y, end * (halfD + 0.15), roof.width + 0.6, height, 0.3, mortar);
    solid.box(0, roof.parapet + 0.035, end * (halfD + 0.15), roof.width + 0.72, 0.07, 0.42, coping);
    solid.box(end * (halfW + 0.15), y, 0, 0.3, height, roof.depth, mortar);
    // Short of the corners, where the back and front copings already lie: two coping tops at
    // one height there flickered.
    solid.box(end * (halfW + 0.15), roof.parapet + 0.035, 0, 0.42, 0.07, roof.depth - 0.12, coping);
  }
  // Faced outside in the building's own stone.
  for (const end of [-1, 1]) {
    solid.box(0, y, end * (halfD + 0.31), roof.width + 0.64, height, 0.02, 0xd4c6ae);
    solid.box(end * (halfW + 0.31), y, 0, 0.02, height, roof.depth + 0.6, 0xd4c6ae);
  }
  for (const [x, z, yaw, long] of [
    [0, -halfD, 0, roof.width], [0, halfD, Math.PI, roof.width], [-halfW, 0, Math.PI / 2, roof.depth], [halfW, 0, -Math.PI / 2, roof.depth],
  ]) {
    const wall = placed(x, 0, z, yaw);
    const { geometry, colour } = bricks(long, roof.parapet, random);
    solid.at(wall).add(geometry, colour);
    glow.at(wall).box(0, roof.parapet - 0.02, 0.03, long - 0.1, 0.022, 0.02, 0xffbe78);
    light.at(wall).down(0, roof.parapet, 0.012, long, 0.85, 0xff9c50, 0.2);
    // And a little of it on the deck along the foot of the wall.
    light.floor(0, 0.012, 0, long, 1.1, 0xff9c50, 0.07);
  }
}

/** The stairwell: brick, with a steel door and its lamp, and on its roof the water tank. */
function buildStairwell({ solid, glow, light, halos, random }: Here): void {
  const { x, z, width, height, depth } = STAIRS;
  const front = z + depth / 2;
  solid.at(new THREE.Matrix4());
  solid.box(x, height / 2, z, width, height, depth, 0x5a4a42);
  solid.box(x, height + 0.06, z, width + 0.3, 0.12, depth + 0.3, 0xb4ada2);
  for (const wall of [placed(x, 0, front), placed(x - width / 2, 0, z, -Math.PI / 2), placed(x + width / 2, 0, z, Math.PI / 2)]) {
    const { geometry, colour } = bricks(wall.elements[0] > 0.5 ? width : depth, height, random);
    solid.at(wall).add(geometry, colour);
  }
  solid.at(new THREE.Matrix4());
  const door = x - 0.4;
  solid.box(door, 1.05, front + 0.02, 1.1, 2.12, 0.07, 0x2a3230);
  solid.box(door, 1.02, front + 0.05, 0.94, 2.02, 0.06, 0x2f6a66);
  solid.box(door, 1.5, front + 0.085, 0.4, 0.55, 0.01, 0x1a2626);
  solid.bar([door + 0.34, 0.95, front + 0.12], [door + 0.34, 1.2, front + 0.12], 0.015, 0xb9bec2);
  // The lamp over it: an enamel shade on a bent arm.
  solid.bar([door, 2.42, front], [door, 2.5, front + 0.24], 0.015, METAL);
  solid.add(new THREE.ConeGeometry(0.17, 0.13, 16, 1, true).translate(door, 2.43, front + 0.24), 0x2f6a66);
  glow.at(new THREE.Matrix4()).add(new THREE.SphereGeometry(0.055, 12, 8).translate(door, 2.36, front + 0.24), 0xffe0b0);
  halo(halos, door, 2.36, front + 0.28, 1.1);
  light.at(new THREE.Matrix4()).pool(door, 0.014, front + 0.9, 1.7, 0xffb468, 0.12);

  // The water tank, as stands on half the roofs in the city: staves and hoops on a timber frame.
  const tz = z - 0.2, foot = height + 0.12, base = foot + 1;
  for (const lx of [-0.75, 0.75]) for (const lz of [-0.75, 0.75]) solid.bar([x + lx, foot, tz + lz], [x + lx * 0.95, base, tz + lz * 0.95], 0.06, 0x4f3a2a);
  for (const side of [-0.73, 0.73]) {
    solid.bar([x - 0.75, foot + 0.1, tz + side], [x + 0.75, base - 0.1, tz + side], 0.03, 0x4f3a2a);
    solid.bar([x + side, foot + 0.1, tz - 0.75], [x + side, base - 0.1, tz + 0.75], 0.03, 0x4f3a2a);
  }
  for (let beam = -1; beam <= 1; beam += 0.5) solid.box(x, base + 0.05, tz + beam, 2.4, 0.1, 0.14, 0x4f3a2a);
  const staves = 32, radius = 1.15, tall = 2.1;
  const tones = [0x8a6242, 0x7b563a, 0x966c4a, 0x70503a];
  solid.add(new THREE.CylinderGeometry(radius * 0.97, radius, tall, staves, 1, true).translate(x, base + 0.1 + tall / 2, tz),
    (_, triangle) => tones[(triangle >> 1) * 7 % 4]);
  for (const hoop of [0.15, 0.4, 0.7, 1.05, 1.45, 1.9]) solid.add(new THREE.TorusGeometry(radius * (1.01 - 0.03 * hoop / tall), 0.018, 5, 40).rotateX(Math.PI / 2).translate(x, base + 0.1 + hoop, tz), 0x33302e);
  solid.add(new THREE.ConeGeometry(radius * 1.12, 0.72, staves, 1).translate(x, base + tall + 0.46, tz), (_, triangle) => triangle % 2 ? 0x4c4440 : 0x443d3a);
  solid.add(new THREE.SphereGeometry(0.07, 8, 6).translate(x, base + tall + 0.84, tz), 0x33302e);
}

/** What is left of the building's own plant: a skylight lit from the flat below, an air conditioner and a vent. */
function buildFittings({ solid, glow, light, halos }: Here, roof: Roof): void {
  const back = -roof.depth / 2;
  solid.at(new THREE.Matrix4());
  glow.at(new THREE.Matrix4());
  solid.box(1.9, 0.17, back + 0.95, 2.1, 0.34, 1.2, 0x55504c);
  glow.box(1.9, 0.345, back + 0.95, 1.9, 0.02, 1, 0xc98a48);
  for (const x of [1.27, 1.9, 2.53]) solid.box(x, 0.365, back + 0.95, 0.04, 0.03, 1.06, METAL);
  solid.box(1.9, 0.365, back + 0.95, 1.96, 0.03, 0.04, METAL);
  halo(halos, 1.9, 0.5, back + 0.95, 2.2, 0xff9c50, 0.12);
  light.at(new THREE.Matrix4()).pool(1.9, 0.013, back + 1.3, 1.9, 0xff9c50, 0.06);
  // The air conditioner on its plinth, louvred, with the fan in its top.
  solid.box(4.4, 0.06, back + 0.75, 1.3, 0.12, 0.95, 0x4a4644);
  solid.box(4.4, 0.55, back + 0.75, 1.2, 0.86, 0.85, 0x9da2a6);
  solid.add(new THREE.CylinderGeometry(0.33, 0.33, 0.03, 20).translate(4.4, 0.99, back + 0.75), METAL);
  for (let louvre = 0; louvre < 6; louvre++) solid.box(4.4, 0.25 + louvre * 0.12, back + 1.18, 1.05, 0.03, 0.02, METAL);
  solid.add(new THREE.CylinderGeometry(0.1, 0.1, VENT.top - 0.15, 12).translate(VENT.x, (VENT.top - 0.15) / 2, VENT.z), 0x9da2a6);
  solid.add(new THREE.ConeGeometry(0.21, 0.17, 12).translate(VENT.x, VENT.top - 0.02, VENT.z), 0x9da2a6);
}

// --- The bar ---

const BAR = { left: -8.1, right: -4.3, z: -5.95 };

function buildBar({ solid, glow, light, halos, shrubs, random }: Here): void {
  const { left, right, z } = BAR, middle = (left + right) / 2, long = right - left;
  solid.at(new THREE.Matrix4());
  glow.at(new THREE.Matrix4());
  light.at(new THREE.Matrix4());
  // The counter: upright slats under a thick top, lit from under its lip.
  solid.box(middle, 0.52, z - 0.05, long - 0.1, 1.04, 0.42, DARK_WOOD);
  const slats = Math.round(long / 0.11);
  for (let k = 0; k < slats; k++) solid.box(left + (k + 0.5) / slats * long, 0.52, z + 0.175, long / slats * 0.8, 0.98, 0.03, WOOD[k * 5 % 3]);
  solid.box(middle, 1.075, z, long + 0.14, 0.07, 0.66, 0x6a4529);
  glow.box(middle, 1.02, z + 0.24, long - 0.1, 0.025, 0.025, 0xffc27a);
  light.down(middle, 1.03, z + 0.2, long, 0.9, 0xff9c50, 0.26);
  light.pool(middle, 0.014, z + 0.8, 2.6, 0xff9c50, 0.12);
  // Bottles in a rack along the wall behind, and glasses and shakers on the counter.
  solid.box(middle, 0.62, -7.75, long - 0.2, 0.05, 0.3, 0x6a4529);
  solid.box(middle, 0.3, -7.75, long - 0.3, 0.6, 0.26, DARK_WOOD);
  const glass = [0x2f6b45, 0xa8672c, 0x7a2c34, 0x3d6c86, 0xc9a24a, 0x8d9aa0];
  const bottle = (x: number, y: number, at: number, colour: number, size: number) => {
    const outline = [[0.036, 0], [0.036, 0.17], [0.013, 0.215], [0.013, 0.29], [0.001, 0.29]].map(([r, up]) => new THREE.Vector2(r * size, up * size));
    solid.add(new THREE.LatheGeometry(outline, 9).translate(x, y, at), colour);
    solid.add(new THREE.CylinderGeometry(0.037 * size, 0.037 * size, 0.07 * size, 9, 1, true).translate(x, y + 0.09 * size, at), 0xe6dcc4);
  };
  for (let k = 0; k < 24; k++) bottle(left + 0.3 + k * (long - 0.6) / 23, 0.645, -7.75, glass[Math.floor(random() * glass.length)], 0.9 + random() * 0.35);
  for (const [k, x] of [-7.8, -7.62, -4.62].entries()) bottle(x, 1.11, z - 0.12, glass[k], 1);
  for (const x of [-7.05, -6.35, -6.2, -5.3, -5.05]) buildGlass(solid, x, 1.11, z + 0.1 * (random() - 0.5), random);
  for (const x of [-7.1, -6.03, -4.95]) buildStool(solid, x, z + 0.9);

  // A pergola over it, planted along the top, with three lamps hung under the beams.
  const front = -5.35, back = -7.72, top = 2.5;
  for (const x of [left - 0.45, right + 0.15]) for (const at of [front, back]) solid.box(x, top / 2, at, 0.11, top, 0.11, WOOD[1]);
  for (const at of [front, back]) solid.box(middle - 0.15, top + 0.07, at, long + 1.1, 0.16, 0.07, WOOD[0]);
  for (let k = 0; k <= 9; k++) solid.box(left - 0.45 + k * (long + 0.6) / 9, top + 0.2, (front + back) / 2, 0.055, 0.12, back - front - 0.55, WOOD[k % 3]);
  for (let k = 0; k < 15; k++) {
    const x = left - 0.4 + random() * (long + 0.5), at = random() < 0.6 ? back + random() * 0.8 : front - random() * 0.4;
    shrubs.push(shrub(x, top + 0.3, at, 0.8 + random() * 0.35, 0.42, random));
  }
  // Trailing down two of the posts.
  for (const [x, at] of [[left - 0.45, back], [right + 0.15, back], [left - 0.45, front]]) for (let k = 0; k < 13; k++) {
    const up = k / 12;
    shrubs.push(shrub(x + (random() - 0.5) * 0.14, 0.3 + up * 2.15, at + (random() - 0.5) * 0.14, 0.2 + up * 0.2 + random() * 0.12, 0.42, random));
  }
  for (let k = 0; k < 22; k++) {
    const x = left - 0.4 + k / 21 * (long + 0.5);
    for (let hang = 0; hang < 1 + Math.floor(random() * 3); hang++) shrubs.push(shrub(x + (random() - 0.5) * 0.08, top + 0.08 - hang * 0.15, front + 0.05, 0.27 - hang * 0.055, 0.3, random));
  }
  for (const x of [-7.3, -6.2, -5.1]) buildPendant({ solid, glow, halos }, x, top, z + 0.05, 0.62);
}

/** A lamp in a basket shade, hung `drop` metres under a beam. */
function buildPendant({ solid, glow, halos }: Pick<Here, "solid" | "glow" | "halos">, x: number, y: number, z: number, drop: number): void {
  solid.bar([x, y, z], [x, y - drop, z], 0.006, METAL, 4);
  solid.add(new THREE.CylinderGeometry(0.05, 0.17, 0.2, 14, 1, true).translate(x, y - drop, z), 0xb5854c);
  glow.add(new THREE.SphereGeometry(0.06, 10, 8).translate(x, y - drop - 0.05, z), 0xffe2b4);
  halo(halos, x, y - drop - 0.05, z, 1.15);
}

/** A tumbler or a cocktail with something in it. */
function buildGlass(solid: Pieces, x: number, y: number, z: number, random: () => number): void {
  const drink = [0xe8752e, 0xd8405a, 0xe9c04a, 0x7fb85a][Math.floor(random() * 4)];
  solid.add(new THREE.CylinderGeometry(0.036, 0.028, 0.09, 10).translate(x, y + 0.045, z), drink);
  solid.add(new THREE.CylinderGeometry(0.039, 0.037, 0.03, 10, 1, true).translate(x, y + 0.105, z), 0xd8e4ea);
}

function buildStool(solid: Pieces, x: number, z: number): void {
  solid.add(new THREE.CylinderGeometry(0.19, 0.18, 0.07, 18).translate(x, 0.565, z), 0x9a4a2c);
  for (let k = 0; k < 4; k++) {
    const angle = (k + 0.5) / 4 * Math.PI * 2, cos = Math.cos(angle), sin = Math.sin(angle);
    solid.bar([x + cos * 0.13, 0.54, z + sin * 0.13], [x + cos * 0.2, 0, z + sin * 0.2], 0.013, METAL);
  }
  solid.add(new THREE.TorusGeometry(0.175, 0.009, 5, 20).rotateX(Math.PI / 2).translate(x, 0.2, z), METAL);
}

// --- Sofas, tables and the fire ---

function buildLounge(here: Here): void {
  const { solid, light, random } = here;
  buildSofa(solid, -8.3, -1.35, Math.PI / 2, 3, 0x3f6d72, [0xd98b3a, 0xe6d8b8]);
  buildSofa(solid, 8.3, 1.55, -Math.PI / 2, 3, 0x8a4b38, [0x2f6a72, 0xe6d8b8]);
  // The left one's table, of crossed planks, with candles and drinks.
  solid.at(placed(-6.9, 0, -1.35));
  for (let k = 0; k < 5; k++) solid.box((k - 2) * 0.145, 0.36, 0, 0.135, 0.045, 1.25, WOOD[k % 3]);
  for (const z of [-0.5, 0.5]) solid.box(0, 0.17, z, 0.6, 0.33, 0.06, DARK_WOOD);
  for (const z of [-0.35, 0.42]) buildGlass(solid, 0.18 * Math.sign(z), 0.385, z, random);
  solid.at(new THREE.Matrix4());
  candle(here, -6.9, 0.385, -1.35);
  candle(here, -6.8, 0.385, -1.2);
  // The fire table: a concrete trough with black stones for the flames to stand in.
  solid.box(FIRE.x, 0.2, FIRE.z, 0.74, 0.4, 1.7, 0x77726c);
  solid.box(FIRE.x, 0.42, FIRE.z, 0.86, 0.06, 1.82, 0x918b84);
  solid.box(FIRE.x, 0.452, FIRE.z, 0.3, 0.012, 1.2, 0x17130f);
  for (let k = 0; k < 34; k++) solid.add(new THREE.IcosahedronGeometry(0.03 + random() * 0.02, 0).translate(FIRE.x + (random() - 0.5) * 0.26, 0.465, FIRE.z + (random() - 0.5) * 1.14), random() < 0.3 ? 0x5c2414 : 0x26201c);
  light.at(new THREE.Matrix4()).pool(FIRE.x, 0.015, FIRE.z, 2.5, 0xff7a30, 0.14);
  buildGlass(solid, FIRE.x + 0.36, 0.45, FIRE.z - 0.75, random);
  buildGlass(solid, FIRE.x + 0.36, 0.45, FIRE.z + 0.78, random);
  // A little table and two chairs in each front corner.
  for (const side of [-1, 1]) {
    const x = side * 6.85, z = 6.35;
    solid.add(new THREE.CylinderGeometry(0.03, 0.2, 0.7, 10).translate(x, 0.35, z), METAL);
    solid.add(new THREE.CylinderGeometry(0.34, 0.34, 0.03, 24).translate(x, 0.715, z), WOOD[2]);
    candle(here, x, 0.73, z);
    buildGlass(solid, x + 0.16, 0.73, z + 0.1, random);
    buildChair(solid, x + side * 0.75, z - 0.2, Math.atan2(-(x + side * 0.75), -(z - 0.2)));
    buildChair(solid, x - side * 0.7, z + 0.35, side * Math.PI / 2);
  }
  // Lanterns on the deck, out of the way of the juggler's feet.
  for (const [x, z] of [[-3.2, -7.4], [-0.5, -7.5], [5.35, -4.1], [-5.95, 0.75], [6.1, -1], [-5.6, 7.1], [5.6, 7.1], [-6.2, 4.3], [6.2, 4.3]]) {
    solid.at(placed(x, 0, z, random() * 1.5));
    for (const y of [0.012, 0.36]) solid.box(0, y, 0, 0.2, 0.024, 0.2, METAL);
    for (const lx of [-0.09, 0.09]) for (const lz of [-0.09, 0.09]) solid.box(lx, 0.18, lz, 0.014, 0.34, 0.014, METAL);
    solid.add(new THREE.ConeGeometry(0.13, 0.09, 4).rotateY(Math.PI / 4).translate(0, 0.415, 0), METAL);
    solid.at(new THREE.Matrix4());
    candle(here, x, 0.03, z, 0.13);
    light.pool(x, 0.013, z, 0.95, 0xffa050, 0.13);
  }
}

/** A candle, its flame and the glow round it. */
function candle({ solid, glow, halos }: Here, x: number, y: number, z: number, tall = 0.07): void {
  solid.add(new THREE.CylinderGeometry(0.032, 0.032, tall, 10).translate(x, y + tall / 2, z), 0xf1e4c8);
  glow.at(new THREE.Matrix4()).add(new THREE.SphereGeometry(0.016, 8, 6).scale(1, 2.1, 1).translate(x, y + tall + 0.035, z), 0xffdf9a);
  halo(halos, x, y + tall + 0.04, z, 0.55, 0xffb060, 0.4);
}

/** An outdoor sofa `long` metres wide, facing +z before its turn, with scatter cushions. */
function buildSofa(solid: Pieces, x: number, z: number, yaw: number, long: number, colour: number, scatter: readonly number[]): void {
  solid.at(placed(x, 0, z, yaw));
  solid.box(0, 0.13, 0, long, 0.12, 0.84, DARK_WOOD);
  for (const lx of [-long / 2 + 0.1, long / 2 - 0.1]) for (const lz of [-0.34, 0.34]) solid.box(lx, 0.04, lz, 0.07, 0.08, 0.07, DARK_WOOD);
  const seats = Math.round(long / 0.95), wide = (long - 0.3) / seats;
  const soft = (w: number, h: number, d: number) => new RoundedBoxGeometry(w, h, d, 2, 0.05);
  for (let k = 0; k < seats; k++) {
    const at = (k - (seats - 1) / 2) * wide;
    solid.add(soft(wide - 0.015, 0.22, 0.74).translate(at, 0.3, 0.05), colour);
    solid.add(soft(wide - 0.02, 0.42, 0.18).rotateX(-0.16).translate(at, 0.58, -0.3), colour);
  }
  for (const end of [-1, 1]) solid.add(soft(0.17, 0.46, 0.84).translate(end * (long / 2 - 0.075), 0.38, 0), colour);
  scatter.forEach((cushion, k) => solid.add(soft(0.38, 0.38, 0.13).rotateZ(0.25).rotateX(-0.35).translate((k ? 1 : -1) * (long / 2 - 0.38), 0.6, -0.12), cushion));
}

function buildChair(solid: Pieces, x: number, z: number, yaw: number): void {
  solid.at(placed(x, 0, z, yaw));
  for (let k = 0; k < 4; k++) solid.box(0, 0.44, -0.16 + k * 0.105, 0.42, 0.02, 0.085, WOOD[k % 3]);
  for (let k = 0; k < 3; k++) solid.box(0, 0.62 + k * 0.11, -0.225 - k * 0.018, 0.42, 0.08, 0.018, WOOD[(k + 1) % 3], [-0.16, 0, 0]);
  for (const side of [-0.2, 0.2]) {
    solid.bar([side, 0, 0.2], [side, 0.44, 0.17], 0.012, METAL);
    solid.bar([side, 0, -0.25], [side, 0.44, -0.18], 0.012, METAL);
    solid.bar([side, 0.44, -0.18], [side, 0.9, -0.27], 0.012, METAL);
  }
  solid.at(new THREE.Matrix4());
}

// --- Plants ---

const shrub = (x: number, y: number, z: number, wide: number, tall: number, random: () => number) => new THREE.Matrix4().compose(
  new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), random() * 6.3), new THREE.Vector3(wide * 0.5, tall * 0.5, wide * 0.5));

/** Long planters along the walls and olive trees in pots, all lower than the cameras go. */
function buildPlanting({ solid, shrubs, random }: Here, roof: Roof): void {
  const halfD = roof.depth / 2;
  const planter = (x: number, z: number, w: number, d: number) => {
    solid.box(x, 0.24, z, w, 0.48, d, 0x4b4540);
    solid.box(x, 0.485, z, w + 0.05, 0.035, d + 0.05, WOOD[1]);
    const long = Math.max(w, d), count = Math.round(long / 0.42);
    for (let k = 0; k < count; k++) {
      const along = ((k + 0.5) / count - 0.5) * (long - 0.2);
      shrubs.push(shrub(x + (w > d ? along : 0), 0.62, z + (w > d ? 0 : along), 0.62 + random() * 0.12, 0.62 + random() * 0.22, random));
      // Flowers standing over the leaves.
      for (let flower = 0; flower < 5; flower++) {
        const fx = x + (w > d ? along : 0) + (random() - 0.5) * 0.4, fz = z + (w > d ? 0 : along) + (random() - 0.5) * 0.4, fy = 0.82 + random() * 0.14;
        solid.add(new THREE.IcosahedronGeometry(0.026, 0).translate(fx, fy, fz), [0xb79ae0, 0xf0ead8, 0xe58fb4][Math.floor(random() * 3)]);
        solid.bar([fx, 0.6, fz], [fx, fy, fz], 0.004, 0x4a6b3a, 3);
      }
    }
  };
  solid.at(new THREE.Matrix4());
  planter(-2.9, halfD - 0.38, 4.6, 0.5);
  planter(2.9, halfD - 0.38, 4.6, 0.5);
  planter(-8.55, 2.3, 0.6, 3.2);
  planter(8.55, -2, 0.6, 2.6);
  for (const [x, z] of [[-8.25, 4.95], [8.25, 4.95], [-3.35, -7.45]]) {
    solid.add(new THREE.CylinderGeometry(0.31, 0.23, 0.55, 18).translate(x, 0.275, z), 0xa85f3e);
    solid.add(new THREE.CylinderGeometry(0.34, 0.34, 0.07, 18).translate(x, 0.54, z), 0xb86c48);
    solid.bar([x, 0.5, z], [x + 0.05, 1.45, z], 0.035, 0x6d5a45);
    for (let k = 0; k < 5; k++) {
      const angle = k / 5 * Math.PI * 2, out = k ? 0.24 : 0;
      shrubs.push(shrub(x + 0.05 + Math.cos(angle) * out, 1.62 + (k % 2) * 0.24, z + Math.sin(angle) * out, 0.72, 0.62, random));
    }
  }
}

/** Every plant on the roof: one leafy clump, placed over and over, with a dark middle so no light shows through. */
function plants(places: readonly THREE.Matrix4[], random: () => number): THREE.InstancedMesh[] {
  const lumps = [0, 1, 2, 3].map(k => ({ centre: new THREE.Vector3(Math.cos(k * 1.6) * 0.3, (k % 2) * 0.25 - 0.1, Math.sin(k * 1.6) * 0.3), radius: 0.68 }));
  const greens = [0x3f6b34, 0x4c7a3c, 0x36602f, 0x5b8344];
  const colour = new THREE.Color();
  return ([
    [new THREE.IcosahedronGeometry(0.72, 1), new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 1 })],
    [leafyLumps(lumps, 26, random), leafMaterial("broadleaf")],
  ] as const).map(([geometry, material]) => {
    const mesh = new THREE.InstancedMesh(geometry, material, places.length);
    places.forEach((matrix, i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, colour.setHex(greens[i * 7 % 4]));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.skipAo = true;
    mesh.computeBoundingSphere();
    return mesh;
  });
}

// --- Light ---

/** Strings of bulbs on poles round the back and both sides, sagging between them; never over the middle, where the props go. */
function buildFestoons({ solid, glow, halos }: Here, roof: Roof): void {
  const halfW = roof.width / 2, halfD = roof.depth / 2, top = 2.95;
  const poles: [number, number][] = [
    [-halfW + 0.25, 6.6], [-halfW + 0.25, 0.9], [-halfW + 0.25, -halfD + 0.25], [-3.6, -halfD + 0.25], [0.6, -halfD + 0.25],
    [STAIRS.x - STAIRS.width / 2 - 0.12, -halfD + 0.25], [halfW - 0.25, -4.3], [halfW - 0.25, 0.9], [halfW - 0.25, 6.6],
  ];
  solid.at(new THREE.Matrix4());
  glow.at(new THREE.Matrix4());
  for (const [x, z] of poles) solid.bar([x, 0, z], [x, top, z], 0.027, METAL, 8);
  for (let run = 0; run + 1 < poles.length; run++) {
    // The run past the stairwell would go through it.
    if (run === 5) continue;
    const from = new THREE.Vector3(poles[run][0], top - 0.03, poles[run][1]), to = new THREE.Vector3(poles[run + 1][0], top - 0.03, poles[run + 1][1]);
    const long = from.distanceTo(to), sag = 0.055 * long;
    const along = (t: number): [number, number, number] => {
      const at = from.clone().lerp(to, t);
      return [at.x, at.y - sag * 4 * t * (1 - t), at.z];
    };
    for (let k = 0; k < 14; k++) solid.bar(along(k / 14), along((k + 1) / 14), 0.007, METAL, 4);
    const bulbs = Math.round(long / 0.5);
    for (let k = 1; k < bulbs; k++) {
      const [x, y, z] = along(k / bulbs);
      solid.add(new THREE.CylinderGeometry(0.014, 0.014, 0.04, 6).translate(x, y - 0.025, z), METAL);
      glow.add(new THREE.SphereGeometry(0.036, 8, 6).scale(1, 1.25, 1).translate(x, y - 0.08, z), 0xffe0ac);
      halo(halos, x, y - 0.08, z, 0.62, WARM, 0.36);
    }
  }
}

/** Light lying on walls and floors: patches that brighten what is under them, fading out to nothing. */
class Washes {
  private readonly position: number[] = [];
  private readonly colour: number[] = [];
  private place = new THREE.Matrix4();

  at(place: THREE.Matrix4): this {
    this.place = place;
    return this;
  }

  private corner(x: number, y: number, z: number, tint: THREE.Color, strength: number): void {
    const p = new THREE.Vector3(x, y, z).applyMatrix4(this.place);
    this.position.push(p.x, p.y, p.z);
    this.colour.push(tint.r * strength, tint.g * strength, tint.b * strength);
  }

  /** A band from full strength along one edge to none along the other, in steps that fall off as light does. */
  private band(edge: (across: number) => [[number, number, number], [number, number, number]], hex: number, strength: number): void {
    const tint = new THREE.Color(hex), steps = 6;
    for (let k = 0; k < steps; k++) {
      const [a, b] = edge(k / steps), [c, d] = edge((k + 1) / steps);
      const near = strength * (1 - k / steps) ** 2, far = strength * (1 - (k + 1) / steps) ** 2;
      for (const [p, s] of [[a, near], [b, near], [d, far], [a, near], [d, far], [c, far]] as const) this.corner(p[0], p[1], p[2], tint, s);
    }
  }

  /** Down a wall facing +z from (x, y), `wide` across. */
  down(x: number, y: number, z: number, wide: number, reach: number, hex: number, strength: number): void {
    this.band(t => [[x - wide / 2, y - t * reach, z], [x + wide / 2, y - t * reach, z]], hex, strength);
  }

  /** Out over the floor (+z) from the foot of a wall. */
  floor(x: number, y: number, z: number, wide: number, reach: number, hex: number, strength: number): void {
    this.band(t => [[x - wide / 2, y, z + t * reach], [x + wide / 2, y, z + t * reach]], hex, strength);
  }

  /** A round pool on the floor. */
  pool(x: number, y: number, z: number, radius: number, hex: number, strength: number): void {
    const tint = new THREE.Color(hex), sides = 28, rings = 5;
    const at = (ring: number, side: number): [number, number, number, number] => {
      const out = ring / rings, angle = side / sides * Math.PI * 2;
      return [x + Math.cos(angle) * out * radius, y, z + Math.sin(angle) * out * radius, strength * (1 - out) ** 2 * (1 + 2 * out)];
    };
    for (let ring = 0; ring < rings; ring++) for (let side = 0; side < sides; side++) {
      const a = at(ring, side), b = at(ring + 1, side), c = at(ring + 1, side + 1), d = at(ring, side + 1);
      for (const [px, py, pz, s] of [a, c, b, a, d, c]) this.corner(px, py, pz, tint, s);
    }
  }

  mesh(): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colour, 3));
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    }));
    mesh.userData.skipAo = true;
    return mesh;
  }
}

let glowTexture: THREE.CanvasTexture | undefined;

/** A soft round blur, white in the middle. */
function softRound(): THREE.CanvasTexture {
  if (glowTexture) return glowTexture;
  const size = 64, canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  const blur = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [at, strength] of [[0, 1], [0.12, 0.62], [0.3, 0.26], [0.6, 0.07], [1, 0]]) blur.addColorStop(at, `rgba(255,255,255,${strength})`);
  context.fillStyle = blur;
  context.fillRect(0, 0, size, size);
  glowTexture = new THREE.CanvasTexture(canvas);
  return glowTexture;
}

/** Soft spots of light that always face the camera, added to what is behind them: halos, and steam lit by the lamps. */
export function billboards(count: number): { mesh: THREE.InstancedMesh; set(i: number, at: THREE.Vector3, size: number, colour: number, strength: number): void } {
  const material = new THREE.MeshBasicMaterial({
    map: softRound(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  });
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>", `
      vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
      mvPosition.xy += position.xy * length(instanceMatrix[0].xyz);
      gl_Position = projectionMatrix * mvPosition;`);
  };
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, count);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.userData.skipAo = true;
  const place = new THREE.Matrix4(), tint = new THREE.Color();
  return {
    mesh,
    set(i, at, size, colour, strength) {
      mesh.setMatrixAt(i, place.makeScale(size, size, size).setPosition(at));
      mesh.setColorAt(i, tint.setHex(colour).multiplyScalar(strength));
    },
  };
}

// --- What moves ---

/** The flames along the fire table, licking up and dying down, and the light they give, which flickers with them. */
function createFire(lamp: THREE.PointLight): Moving {
  const count = 26, random = seededRandom(20270307);
  const flames = Array.from({ length: count }, () => ({ x: (random() - 0.5) * 0.17, z: (random() - 0.5) * 1.1, tall: 0.75 + random() * 0.75, phase: random() * 20, pace: 5 + random() * 4 }));
  const shape = new THREE.LatheGeometry([[0.001, 0], [0.05, 0.05], [0.062, 0.11], [0.05, 0.2], [0.028, 0.3], [0.012, 0.37], [0.001, 0.4]].map(([x, y]) => new THREE.Vector2(x, y)), 7);
  const points = shape.getAttribute("position"), colours: number[] = [];
  const low = new THREE.Color(0x8a2606), high = new THREE.Color(0xff8a22), tint = new THREE.Color();
  for (let i = 0; i < points.count; i++) {
    const up = points.getY(i) / 0.4;
    tint.copy(low).lerp(high, Math.sin(Math.min(1, up * 1.7) * Math.PI)).multiplyScalar(0.62 * (1 - up * 0.7));
    colours.push(tint.r, tint.g, tint.b);
  }
  shape.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  const mesh = new THREE.InstancedMesh(shape, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  }), count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.userData.skipAo = true;
  const base = lamp.intensity;
  const place = new THREE.Matrix4();
  return {
    mesh,
    update(seconds) {
      flames.forEach(({ x, z, tall, phase, pace }, i) => {
        const lick = 0.62 + 0.26 * Math.sin(seconds * pace + phase) + 0.16 * Math.sin(seconds * pace * 1.73 + phase * 2);
        const wide = 0.95 + 0.2 * Math.sin(seconds * pace * 0.8 + phase);
        // Leaning a little, more towards the tip, as it is drawn up.
        place.set(wide, 0.16 * Math.sin(seconds * 2.3 + phase), 0, FIRE.x + x, 0, tall * lick, 0, FIRE.top, 0, 0.16 * Math.sin(seconds * 1.9 + phase * 3), wide, FIRE.z + z, 0, 0, 0, 1);
        mesh.setMatrixAt(i, place);
      });
      mesh.instanceMatrix.needsUpdate = true;
      lamp.intensity = base * (1 + 0.1 * Math.sin(seconds * 7.3) + 0.07 * Math.sin(seconds * 12.7 + 1) + 0.05 * Math.sin(seconds * 3.1));
    },
  };
}

/** Steam drifting up from the vent and thinning away. */
function createSteam(): Moving {
  const count = 16, puffs = billboards(count);
  puffs.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const at = new THREE.Vector3();
  return {
    mesh: puffs.mesh,
    update(seconds) {
      for (let i = 0; i < count; i++) {
        const life = ((seconds / 7 + i / count) % 1 + 1) % 1;
        at.set(VENT.x + life * 0.75 + 0.12 * Math.sin(i * 2.4 + life * 4), VENT.top + 0.05 + life * 2.3, VENT.z + 0.1 * Math.cos(i * 1.7 + life * 3));
        puffs.set(i, at, 0.35 + life * 1.5, 0xc8b8c4, 0.32 * Math.min(1, life * 8) * (1 - life) ** 1.6);
      }
      puffs.mesh.instanceMatrix.needsUpdate = true;
      puffs.mesh.instanceColor!.needsUpdate = true;
    },
  };
}
