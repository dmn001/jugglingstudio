import { finish, sliceUsed, type Build } from "./buildSteps";
import { leafMaterial, leafyLumps } from "./scenery";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * The city round the rooftop: a stretch of Manhattan at dusk, drawn in code like the rest of
 * the scene. A grid of one-way avenues and cross streets with pavements, lane markings,
 * crossings, street lamps pooling light on the road, street trees and traffic, parked and
 * moving. Along every block a continuous street wall of buildings on 25-foot lots: brick and
 * stone walk-ups and apartment blocks with shopfronts at their feet, cornices, fire escapes
 * and timber water tanks on their roofs, and glass and stone towers that step back as they
 * rise, tallest downtown, behind the juggler.
 *
 * Everything that repeats is one draw: one mesh per kind of wall (each building tinted by its
 * vertex colours), and instanced lamps, trees, tanks, fire escapes and cars.
 */

/** Our own building, under the roof deck: its footprint, centred on the origin, and its top. */
export type HomeBuilding = { width: number; depth: number; top: number };

export type City = {
  group: THREE.Group;
  /** Moves the traffic and blinks the aircraft light, from the scene's time in seconds. */
  update(seconds: number): void;
};

/** Storey heights, in metres: an apartment block's, an office tower's, and the shopfront storey's. */
const STOREY = 3.2;
const TOWER_STOREY = 3.8;
const SHOP = 4.5;
/** A cross street and an avenue: roadway and each pavement, in metres. */
const STREET = { road: 11, walk: 3.5 };
const AVENUE = { road: 22, walk: 4 };
/** A Manhattan block, shortened end to end to fit more of them in sight. */
const BLOCK_DEPTH = 43;
const BLOCK_LENGTH = 120;
const STREET_PITCH = BLOCK_DEPTH + STREET.road + 2 * STREET.walk;
const AVENUE_PITCH = BLOCK_LENGTH + AVENUE.road + 2 * AVENUE.walk;
/** A city lot is 25 feet wide; buildings take one to four. */
const LOT = 7.62;
/** How far out the city is built; past this the haze has it (see the rooftop's fog). */
const REACH = 360;
/**
 * How far out the small things go: fire escapes, water tanks, roof plant, trees, parked cars
 * and signals. Further out they are lost in the haze, and only the buildings, streets, lamps
 * and moving lights are drawn.
 */
const DETAIL = 230;
/** How far out buildings have parapets, piers, brackets and roof plant of their own. */
const CLOSE = 170;

/** A car's length, and how hard cars speed up and brake, in metres and metres per second squared. */
const CAR_LENGTH = 4.5;
const ACCELERATION = 2.2;
const BRAKING = 4;
/** The traffic is stepped this often, in seconds, and warms up for this long before it is first drawn. */
const TRAFFIC_STEP = 0.1;
const TRAFFIC_WARM_UP = 60;
/** A jump further ahead than this, in seconds, starts the traffic again rather than stepping to it. */
const TRAFFIC_LEAP = 20;
/** How much faster than the base cruising speeds the cars drive. */
const TRAFFIC_PACE = 1.3;

/**
 * One cycle of the signals at a crossroads, in seconds: the avenue's green, amber and a
 * moment of red all round, then the street's.
 */
const AVENUE_GREEN = 30;
const STREET_GREEN = 20;
const AMBER = 3;
const ALL_RED = 2.5;
const SIGNAL_CYCLE = AVENUE_GREEN + STREET_GREEN + 2 * (AMBER + ALL_RED);
type Signal = "red" | "amber" | "green";

function wrapCycle(seconds: number): number {
  return ((seconds % SIGNAL_CYCLE) + SIGNAL_CYCLE) % SIGNAL_CYCLE;
}

/** The light an avenue's or a street's traffic sees, `t` seconds into a crossroads' cycle. */
export function signalAt(t: number, onAvenue: boolean): Signal {
  if (onAvenue) return t < AVENUE_GREEN ? "green" : t < AVENUE_GREEN + AMBER ? "amber" : "red";
  const s = t - (AVENUE_GREEN + AMBER + ALL_RED);
  return s >= 0 && s < STREET_GREEN ? "green" : s >= STREET_GREEN && s < STREET_GREEN + AMBER ? "amber" : "red";
}

/** The pictures the walls are cut from, and how much wall one copy covers. */
type Tile = { width: number; height: number; cells: number };
const MASONRY_TILE: Tile = { width: 16 * 1.7, height: 16 * STOREY, cells: 16 };
const GLASS_TILE: Tile = { width: 16 * 1.5, height: 16 * TOWER_STOREY, cells: 16 };
const SHOP_TILE: Tile = { width: 32, height: SHOP, cells: 32 };
/** A spot of plain wall in each picture, for roofs, undersides and blank party walls. */
const MASONRY_PLAIN = [2 / 1024, 2 / 1024] as const;
const GLASS_PLAIN = [6 / 1024, 3 / 1024] as const;
const SHOP_PLAIN = [4 / 1024, 0.5] as const;

/** Which of a building's walls show windows: +x, -x, +z and -z. */
type Walls = { east: boolean; west: boolean; north: boolean; south: boolean };
const ALL_WALLS: Walls = { east: true, west: true, north: true, south: true };

function srgb(hex: number): THREE.Color {
  return new THREE.Color().setHex(hex, THREE.SRGBColorSpace);
}

const BRICK = [0xa0594a, 0x7c4a3d, 0x8a6650, 0xd9cbb2, 0xb3aea8, 0xe8e2d6, 0x9b7b62].map(srgb);
const GLASS = [0xc4d8ff, 0xb8e8dc, 0xf0d8b8, 0xd8dde6, 0x9fb4cc].map(srgb);
const ROOFING = [0x3a3a3c, 0x67645f, 0x9fa1a3, 0x55524e].map(srgb);
const CAR_PAINT = [0x1b1d22, 0x6b6f75, 0xd9dadb, 0x2b3a55, 0x5a1f1f, 0x3a3d40, 0x8d8f93].map(srgb);
const TAXI = srgb(0xf2b51a);

export function* createCity(anisotropy: number, street: number, home: HomeBuilding): Build<City> {
  const group = new THREE.Group();
  group.name = "city";
  const random = seededRandom(20261130);
  // The finer detail draws its own numbers, so adding to it never moves the buildings.
  const detail = seededRandom(20261222);

  const masonry: THREE.BufferGeometry[] = [];
  const glass: THREE.BufferGeometry[] = [];
  const shops: THREE.BufferGeometry[] = [];
  const solid: THREE.BufferGeometry[] = [];
  const crowns: THREE.BufferGeometry[] = [];
  const tanks: THREE.Matrix4[] = [];
  const escapes: [THREE.Matrix4[], THREE.Matrix4[]] = [[], []];

  const avenues: number[] = [];
  for (let j = -3; j <= 3; j++) avenues.push(-60 + j * AVENUE_PITCH);
  const streets: number[] = [];
  // The first cross street runs along the front of our own building.
  const firstStreet = home.depth / 2 + STREET.walk + STREET.road / 2;
  for (let k = -6; k <= 6; k++) streets.push(firstStreet + k * STREET_PITCH);
  const inReach = (x: number, z: number, margin = 0) => Math.hypot(x, z) < REACH - margin;
  const inDetail = (x: number, z: number) => Math.hypot(x, z) < DETAIL;

  /** A box from `y0` up to `y1`, centred on (x, z). */
  const box = (w: number, y0: number, y1: number, d: number, x: number, z: number): THREE.BoxGeometry => {
    const geometry = new THREE.BoxGeometry(w, y1 - y0, d);
    geometry.translate(x, (y0 + y1) / 2, z);
    return geometry;
  };
  const addSolid = (geometry: THREE.BufferGeometry, colour: THREE.Color): void => {
    solid.push(tinted(geometry, colour));
  };
  /** Something that shines by its own light: a crown, a doorway, a skylight. */
  const addGlow = (geometry: THREE.BufferGeometry, hex: number): void => {
    crowns.push(tinted(geometry, srgb(hex)));
  };

  /** A storefront storey along the foot of a building, its shops facing the streets it fronts. */
  const shopfront = (w: number, d: number, x: number, z: number, walls: Walls, colour: THREE.Color): void => {
    const geometry = new THREE.BoxGeometry(w, SHOP, d);
    mapFacade(geometry, w, SHOP, d, SHOP_TILE, Math.floor(random() * SHOP_TILE.cells), 0, walls, SHOP_PLAIN);
    geometry.translate(x, street + SHOP / 2, z);
    shops.push(tinted(geometry, colour.clone().lerp(new THREE.Color(1, 1, 1), 0.35)));
  };

  /** A wall of windows from `y0` to `y1`. */
  const facade = (
    w: number, y0: number, y1: number, d: number, x: number, z: number,
    walls: Walls, colour: THREE.Color, stone: boolean,
  ): void => {
    const geometry = new THREE.BoxGeometry(w, y1 - y0, d);
    const tile = stone ? MASONRY_TILE : GLASS_TILE;
    mapFacade(geometry, w, y1 - y0, d, tile, Math.floor(random() * tile.cells), Math.floor(random() * tile.cells), walls, stone ? MASONRY_PLAIN : GLASS_PLAIN);
    geometry.translate(x, (y0 + y1) / 2, z);
    (stone ? masonry : glass).push(tinted(geometry, colour));
  };

  /** A flat roof inside its parapet, and the plant that stands on it. `wall` is the building's own colour. */
  const roof = (w: number, d: number, x: number, z: number, top: number, clutter: boolean, wall: THREE.Color): void => {
    addSolid(box(w - 0.5, top, top + 0.1, d - 0.5, x, z), ROOFING[Math.floor(random() * ROOFING.length)]);
    const near = Math.hypot(x, z) < CLOSE;
    if (near) {
      // The parapet, a wall right round with a paler coping on it.
      const coping = wall.clone().lerp(new THREE.Color(0.75, 0.72, 0.68), 0.5);
      for (const [pw, pd, px, pz] of [
        [w, 0.35, x, z + d / 2 - 0.175], [w, 0.35, x, z - d / 2 + 0.175],
        [0.35, d - 0.7, x + w / 2 - 0.175, z], [0.35, d - 0.7, x - w / 2 + 0.175, z],
      ]) {
        addSolid(box(pw, top - 0.02, top + 0.95, pd, px, pz), wall);
        addSolid(box(pw + 0.12, top + 0.95, top + 1.07, pd + 0.12, px, pz), coping);
      }
    }
    if (!clutter) return;
    const spot = (from = random) => [x + (from() - 0.5) * Math.max(0, w - 5), z + (from() - 0.5) * Math.max(0, d - 5)];
    const [bx, bz] = spot();
    // The stair head: a hut with a flat cap, and a lit doorway on many.
    addSolid(box(3, top, top + 2.8, 3.6, bx, bz), wall.clone().multiplyScalar(0.75));
    addSolid(box(3.4, top + 2.8, top + 3, 4, bx, bz), srgb(0x4b4a4a));
    if (near && detail() < 0.5) addGlow(box(0.9, top + 0.1, top + 2, 0.06, bx, bz + 1.82), 0xffc27a);
    for (let unit = Math.floor(random() * 3); unit > 0; unit--) {
      const [ux, uz] = spot();
      addSolid(box(1.4, top, top + 1.1, 1, ux, uz), srgb(0xa4a6a8));
    }
    if (!near) return;
    // Air conditioners on their stands, a run of ducting, a vent or two, an aerial and a skylight.
    for (let unit = 1 + Math.floor(detail() * 3); unit > 0; unit--) {
      const [ux, uz] = spot(detail);
      addSolid(box(1.9, top + 0.35, top + 1.6, 1.5, ux, uz), srgb(0x8f9294));
      addSolid(new THREE.CylinderGeometry(0.55, 0.55, 0.12, 12).translate(ux, top + 1.66, uz), srgb(0x2b2d30));
    }
    const [dx, dz] = spot(detail);
    const run = Math.min(w * 0.4, 7);
    addSolid(box(run, top + 0.4, top + 1, 0.7, THREE.MathUtils.clamp(dx, x - w / 2 + run / 2 + 1, x + w / 2 - run / 2 - 1), dz), srgb(0x9da0a2));
    for (let vent = Math.floor(detail() * 4); vent > 0; vent--) {
      const [vx, vz] = spot(detail);
      addSolid(new THREE.CylinderGeometry(0.16, 0.16, 1.5, 7).translate(vx, top + 0.75, vz), srgb(0x6f7274));
      addSolid(new THREE.ConeGeometry(0.32, 0.3, 8).translate(vx, top + 1.65, vz), srgb(0x6f7274));
    }
    if (detail() < 0.4) {
      const [ax, az] = spot(detail);
      addSolid(box(0.07, top, top + 4.6, 0.07, ax, az), srgb(0x3a3c3e));
      for (const [h, length] of [[4.4, 1.5], [4, 1.9], [3.6, 2.3]]) addSolid(box(length, top + h, top + h + 0.05, 0.05, ax, az), srgb(0x3a3c3e));
    }
    if (detail() < 0.35) {
      const [gx, gz] = spot(detail);
      addSolid(box(2.6, top, top + 0.55, 1.8, gx, gz), srgb(0x5a5753));
      addGlow(box(2.3, top + 0.55, top + 0.62, 1.5, gx, gz), 0xd99a55);
    }
  };

  /**
   * Upright piers standing proud of a wall between its bays, front and back and on any side in
   * `walls`, so the light and the eye find some depth in it. `every` is how many bays apart.
   */
  const piers = (
    w: number, y0: number, y1: number, d: number, x: number, z: number, walls: Walls,
    tile: Tile, every: number, wide: number, deep: number, colour: THREE.Color,
  ): void => {
    const lines = (length: number) => {
      const bays = Math.max(1, Math.round((length / tile.width) * tile.cells));
      const at: number[] = [];
      for (let bay = 0; bay < bays; bay += every) at.push(-length / 2 + bay / bays * length);
      at.push(length / 2);
      return at;
    };
    for (const along of lines(w)) {
      const px = x + THREE.MathUtils.clamp(along, -w / 2 + wide / 2, w / 2 - wide / 2);
      if (walls.north) addSolid(box(wide, y0, y1, deep, px, z + d / 2 + deep / 2 - 0.02), colour);
      if (walls.south) addSolid(box(wide, y0, y1, deep, px, z - d / 2 - deep / 2 + 0.02), colour);
    }
    for (const along of lines(d)) {
      const pz = z + THREE.MathUtils.clamp(along, -d / 2 + wide / 2, d / 2 - wide / 2);
      if (walls.east) addSolid(box(deep, y0, y1, wide, x + w / 2 + deep / 2 - 0.02, pz), colour);
      if (walls.west) addSolid(box(deep, y0, y1, wide, x - w / 2 - deep / 2 + 0.02, pz), colour);
    }
  };

  /**
   * An apartment block or walk-up on a lot: shops at street level, a belt course over them,
   * brick or stone storeys, a cornice, and on many a fire escape and a water tank.
   */
  const walkUp = (
    x0: number, x1: number, z0: number, z1: number, front: 1 | -1,
    corner: { east: boolean; west: boolean }, floors: number, plain = false,
  ): void => {
    const w = x1 - x0, d = z1 - z0, x = (x0 + x1) / 2, z = (z0 + z1) / 2;
    const colour = BRICK[Math.floor(random() * BRICK.length)];
    const top = street + SHOP + floors * STOREY;
    // Shops along the street front, and round the corner on a corner lot. Windows all round, so
    // where a side stands above its neighbour it is brick and windows rather than a blank slab.
    shopfront(w, d, x, z, { ...corner, north: front === 1, south: front === -1 }, colour);
    facade(w, street + SHOP, top, d, x, z, ALL_WALLS, colour, true);
    const trim = colour.clone().multiplyScalar(0.82);
    addSolid(box(w + 0.3, street + SHOP, street + SHOP + 0.4, d + 0.3, x, z), trim);
    // The cornice stops just under the facade's top, so the two never share a face and flicker.
    if (random() < 0.7) addSolid(box(w + 0.8, top - 0.7, top - 0.05, d + 0.8, x, z), trim);
    const near = inDetail(x, z);
    roof(w, d, x, z, top, !plain && near && floors >= 4, colour);
    if (plain || !near) return;
    if (Math.hypot(x, z) < CLOSE) {
      const walls: Walls = { ...corner, north: true, south: true };
      const style = detail();
      if (style < 0.4) {
        // Piers from the shops to the cornice.
        piers(w, street + SHOP + 0.4, top - 0.7, d, x, z, walls, MASONRY_TILE, 2 + Math.floor(detail() * 2), 0.42, 0.22, colour.clone().multiplyScalar(0.94));
      } else if (style < 0.8) {
        // Stone courses every few storeys, and stone corners.
        const stone = colour.clone().lerp(new THREE.Color(0.7, 0.66, 0.58), 0.55);
        const every = 2 + Math.floor(detail() * 3);
        for (let floor = every; floor < floors - 1; floor += every) {
          const y = street + SHOP + floor * STOREY;
          addSolid(box(w + 0.24, y - 0.14, y + 0.14, d + 0.24, x, z), stone);
        }
        piers(w, street + SHOP + 0.4, top - 0.7, d, x, z, walls, MASONRY_TILE, 99, 0.6, 0.1, stone);
      }
      if (style < 0.8) {
        // A deeper cornice carried on brackets, on the street front.
        const face = front === 1 ? z1 : z0;
        addSolid(box(w + 1.1, top - 0.28, top + 0.02, 0.9, x, face + front * 0.4), trim);
        for (let at = x0 + 0.5; at < x1; at += 1.3) addSolid(box(0.28, top - 1.15, top - 0.28, 0.55, at, face + front * 0.3), trim);
      }
    }
    if (floors >= 6 && w >= LOT * 0.9 && random() < 0.45) {
      tanks.push(new THREE.Matrix4().makeRotationY(random() * Math.PI).setPosition(
        x + (random() - 0.5) * Math.max(0, w - 4), top + 0.1, z + (random() - 0.5) * Math.max(0, d - 4)));
    }
    // A fire escape down the street front, a platform at every floor and stairs between.
    if (floors >= 4 && floors <= 15 && w >= LOT * 0.9 && random() < 0.55) {
      const along = x + (random() - 0.5) * Math.max(0, w - 4.5);
      const face = front === 1 ? z1 : z0;
      for (let floor = 0; floor < floors; floor++) {
        const at = new THREE.Matrix4().makeRotationY(front === 1 ? 0 : Math.PI)
          .setPosition(along, street + SHOP + floor * STOREY + 0.02, face);
        escapes[floor % 2].push(at);
      }
    }
    // Now and then a sidewalk shed, as round a building under repair.
    if (random() < 0.08) {
      const face = front === 1 ? z1 + 1.5 : z0 - 1.5;
      addSolid(box(w, street + 3, street + 3.35, 2.8, x, face), srgb(0x2f4a36));
      for (let post = x0 + 0.3; post < x1; post += 2.4) {
        addSolid(box(0.12, street + 0.15, street + 3, 0.12, post, face + front * 1.3), srgb(0x2f4a36));
      }
    }
  };

  /** A tower on a podium, stepping back as it rises: glass, or stone in the older manner. */
  const tallest = { x: 0, z: 0, top: -Infinity };
  /** The tops of the towers' masts, for the red lamps on them. */
  const masts: THREE.Vector3[] = [];
  const tower = (x0: number, x1: number, z0: number, z1: number, walls: Walls, downtown: number): void => {
    const w = x1 - x0, d = z1 - z0, x = (x0 + x1) / 2, z = (z0 + z1) / 2;
    const stone = random() < 0.3;
    const colour = stone ? BRICK[3 + Math.floor(random() * 4)] : GLASS[Math.floor(random() * GLASS.length)];
    const podiumColour = BRICK[3 + Math.floor(random() * 4)];
    shopfront(w, d, x, z, walls, podiumColour);
    const podium = street + SHOP + (2 + Math.floor(random() * 5)) * STOREY;
    facade(w, street + SHOP, podium, d, x, z, ALL_WALLS, podiumColour, true);
    addSolid(box(w + 0.6, podium - 0.6, podium - 0.05, d + 0.6, x, z), podiumColour.clone().multiplyScalar(0.8));
    roof(w, d, x, z, podium, false, podiumColour);
    const frame = stone ? colour.clone().multiplyScalar(0.95) : srgb([0x59616b, 0x3c4148, 0x776b5c][Math.floor(detail() * 3)]);
    const every = stone ? 2 : 4;
    const floors = 26 + Math.floor(random() * 22 + downtown * random() * 32);
    const storey = stone ? STOREY : TOWER_STOREY;
    const tiers = 1 + Math.floor(random() * 3);
    let inset = 3 + random() * 3;
    let bottom = podium;
    let tw = w, td = d;
    for (let tier = 0; tier < tiers; tier++) {
      tw = Math.max(10, w - inset * 2);
      td = Math.max(10, d - inset * 2);
      const tierFloors = Math.max(4, Math.round(floors * (tier === 0 ? (tiers === 1 ? 1 : 0.6) : 0.4 / (tiers - 1))));
      const top = bottom + tierFloors * storey;
      facade(tw, bottom, top, td, x, z, ALL_WALLS, colour, stone);
      roof(tw, td, x, z, top, false, frame);
      // Stone towers rise in piers; glass ones carry thin fins, with a louvred plant floor part way up.
      piers(tw, bottom, top + (stone ? 1.2 : 0.3), td, x, z, ALL_WALLS, stone ? MASONRY_TILE : GLASS_TILE, every, stone ? 0.6 : 0.16, stone ? 0.4 : 0.3, frame);
      if (!stone && tierFloors > 14) {
        const y = bottom + Math.round(tierFloors * (0.45 + detail() * 0.2)) * storey;
        addSolid(box(tw + 0.2, y, y + storey * 1.5, td + 0.2, x, z), srgb(0x23262b));
      }
      bottom = top;
      inset += 2 + random() * 2;
    }
    // The top: a stone tower steps in to a lit lantern under a copper spire; a glass one has its plant
    // behind a screen, a mast, and on some a band of light round the crown.
    let peak = bottom + 5;
    const lit = !stone && random() < 0.4;
    if (stone) {
      const side = Math.min(tw, td);
      addSolid(box(side * 0.74, bottom, bottom + 4.5, side * 0.74, x, z), colour);
      piers(side * 0.74, bottom, bottom + 5.2, side * 0.74, x, z, ALL_WALLS, MASONRY_TILE, 2, 0.5, 0.3, colour);
      addGlow(box(side * 0.5, bottom + 4.5, bottom + 7.5, side * 0.5, x, z), 0xe8a45c);
      piers(side * 0.5, bottom + 4.5, bottom + 7.8, side * 0.5, x, z, ALL_WALLS, MASONRY_TILE, 1, 0.55, 0.3, colour);
      const rise = side * (0.45 + detail() * 0.5);
      const copper = srgb(detail() < 0.6 ? 0x4f8a78 : 0x5b5f66);
      addSolid(new THREE.ConeGeometry(side * 0.43, rise, 4).rotateY(Math.PI / 4).translate(x, bottom + 7.8 + rise / 2, z), copper);
      addSolid(new THREE.CylinderGeometry(0.05, 0.22, 7, 6).translate(x, bottom + 7.8 + rise + 3, z), copper);
      peak = bottom + 7.8 + rise + 6;
    } else {
      addSolid(box(tw * 0.55, bottom, bottom + 5, td * 0.55, x, z), srgb(0x2b2d31));
      piers(tw * 0.8, bottom, bottom + 6, td * 0.8, x, z, ALL_WALLS, GLASS_TILE, 1, 0.12, 0.5, frame);
      addSolid(new THREE.CylinderGeometry(0.08, 0.3, 14, 6).translate(x + tw * 0.15, bottom + 12, z), srgb(0x2b2d31));
    }
    if (lit) addGlow(box(tw + 0.3, bottom - 1.6, bottom - 0.9, td + 0.3, x, z), 0xbfd6ff);
    masts.push(stone ? new THREE.Vector3(x, peak + 0.4, z) : new THREE.Vector3(x + tw * 0.15, bottom + 19.3, z));
    if (peak > tallest.top) Object.assign(tallest, { x, z, top: peak });
  };

  // The blocks, avenue by avenue and street by street.
  const homeHalfW = home.width / 2, homeHalfD = home.depth / 2;
  for (let j = 0; j < avenues.length - 1; j++) {
    const bx0 = avenues[j] + AVENUE.road / 2 + AVENUE.walk;
    const bx1 = avenues[j + 1] - AVENUE.road / 2 - AVENUE.walk;
    for (let k = 0; k < streets.length - 1; k++) {
      const bz0 = streets[k] + STREET.road / 2 + STREET.walk;
      const bz1 = streets[k + 1] - STREET.road / 2 - STREET.walk;
      const cx = (bx0 + bx1) / 2, cz = (bz0 + bz1) / 2;
      if (!inReach(Math.max(Math.abs(cx) - BLOCK_LENGTH / 2, 0), Math.max(Math.abs(cz) - BLOCK_DEPTH / 2, 0))) continue;
      const ours = bx0 < 0 && bx1 > 0 && bz0 < 0 && bz1 > 0;
      const downtown = THREE.MathUtils.clamp(-cz / 220, 0, 1);
      const distance = Math.hypot(cx, cz);

      // A tower site across the whole depth of the block, more of them downtown.
      const sites: [number, number][] = [];
      if (!ours && random() < (distance < 100 ? 0 : 0.3 + 0.45 * downtown)) {
        const width = 30 + random() * 26;
        const start = bx0 + random() * (BLOCK_LENGTH - width);
        sites.push([start, start + width]);
      }
      for (const [s0, s1] of sites) {
        tower(s0, s1, bz0, bz1, { east: s1 >= bx1 - 0.01, west: s0 <= bx0 + 0.01, north: true, south: true }, downtown);
      }

      // Rows of lots back to back, one row facing each street.
      const middle = bz0 + BLOCK_DEPTH / 2;
      for (const front of [1, -1] as const) {
        const z0 = front === 1 ? middle : bz0, z1 = front === 1 ? bz1 : middle;
        const cuts = [bx0, ...sites.flat(), bx1];
        // Our own building takes its own lot; the block is cut round it.
        const homeRow = ours && front === 1;
        if (homeRow) cuts.push(-homeHalfW, homeHalfW);
        cuts.sort((a, b) => a - b);
        for (let c = 0; c < cuts.length - 1; c++) {
          const s0 = cuts[c], s1 = cuts[c + 1];
          if (sites.some(([a, b]) => s0 >= a - 0.01 && s1 <= b + 0.01)) continue;
          if (homeRow && s0 >= -homeHalfW - 0.01 && s1 <= homeHalfW + 0.01) {
            // Behind our building, a low extension fills the rest of its lot.
            walkUp(s0, s1, z0, -homeHalfD, front, { east: false, west: false }, 2, true);
            continue;
          }
          for (let x0 = s0; x0 < s1 - 0.5;) {
            let width = LOT * (1 + Math.floor(random() * 4));
            if (s1 - (x0 + width) < LOT * 0.8) width = s1 - x0;
            const x1 = x0 + width;
            const lx = (x0 + x1) / 2, lz = (z0 + z1) / 2;
            if (inReach(lx, lz, 10)) {
              // Close round our roof the blocks stay below it, so the skyline shows over them.
              const near = Math.hypot(lx, lz) < 90;
              const pick = random();
              let floors = pick < 0.4 ? 4 + Math.floor(random() * 3) : pick < 0.8 ? 8 + Math.floor(random() * 6) : 14 + Math.floor(random() * 8);
              if (near) floors = Math.min(floors, 14);
              walkUp(x0, x1, z0, z1, front, { east: x1 >= bx1 - 0.01, west: x0 <= bx0 + 0.01 }, floors);
            }
            x0 = x1;
            if (sliceUsed()) yield "city: lot";
          }
        }
      }
    }
    yield "city: block";
  }

  // Our own building, under the deck: stone over shops, with a cornice under the parapet.
  yield "city: blocks";
  const homeColour = srgb(0xd4c6ae);
  shopfront(home.width, home.depth, 0, 0, { east: false, west: false, north: true, south: false }, homeColour);
  facade(home.width, street + SHOP, home.top, home.depth, 0, 0, ALL_WALLS, homeColour, true);
  addSolid(box(home.width + 0.3, street + SHOP, street + SHOP + 0.4, home.depth + 0.3, 0, 0), homeColour.clone().multiplyScalar(0.82));
  addSolid(box(home.width + 0.8, home.top - 0.7, home.top - 0.05, home.depth + 0.8, 0, 0), homeColour.clone().multiplyScalar(0.82));

  // A mast and a blinking red light on the tallest tower.
  let beacon: THREE.Mesh | undefined;
  if (tallest.top > -Infinity) {
    addSolid(new THREE.CylinderGeometry(0.25, 0.45, 18, 6).translate(tallest.x, tallest.top + 9, tallest.z), srgb(0x2b2d31));
    beacon = new THREE.Mesh(new THREE.SphereGeometry(0.9, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff3a2a, fog: false }));
    beacon.position.set(tallest.x, tallest.top + 18.4, tallest.z);
    group.add(beacon);
  }
  // Smaller ones on the other masts, each coming up and dying away in its own time.
  const mastLamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.55, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3a2a, fog: false }), masts.length);
  mastLamps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mastLamps.frustumCulled = false;
  group.add(mastLamps);
  const mastPlace = new THREE.Matrix4();
  const blinkMasts = (seconds: number): void => {
    masts.forEach((at, index) => {
      const size = THREE.MathUtils.smoothstep(Math.sin(seconds * 1.9 + index * 2.3), -0.35, 0.5);
      mastLamps.setMatrixAt(index, mastPlace.makeScale(size, size, size).setPosition(at));
    });
    mastLamps.instanceMatrix.needsUpdate = true;
  };

  // The walls, each kind one mesh.
  yield "city: home";
  const masonryLook = yield* wallTextures(paintMasonry, 1024, 1024, anisotropy);
  yield "city: masonry";
  const glassLook = yield* wallTextures(paintGlass, 1024, 1024, anisotropy);
  yield "city: glass";
  const shopLook = yield* wallTextures(paintShops, 1024, 160, anisotropy);
  yield "city: shops";
  addMerged(group, masonry, new THREE.MeshStandardMaterial({ ...masonryLook, emissive: 0xffffff, emissiveIntensity: 1.25, roughness: 0.88, vertexColors: true }));
  const glassMaterial = new THREE.MeshStandardMaterial({ ...glassLook, emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.28, metalness: 0.55, vertexColors: true });
  glassMaterial.onBeforeCompile = duskReflection;
  addMerged(group, glass, glassMaterial);
  addMerged(group, shops, new THREE.MeshStandardMaterial({ ...shopLook, emissive: 0xffffff, emissiveIntensity: 1.4, roughness: 0.6, vertexColors: true }));
  addMerged(group, crowns, new THREE.MeshBasicMaterial({ vertexColors: true }));

  // Roofs, cornices, belt courses, plant and the like, each in its own colour.
  yield "city: facades";
  const solidMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  addMerged(group, solid, solidMaterial);

  // Water tanks and fire escapes, instanced.
  addInstances(group, waterTankGeometry(), solidMaterial, tanks);
  for (const flight of [0, 1] as const) {
    addInstances(group, fireEscapeGeometry(flight === 0 ? 1 : -1), solidMaterial, escapes[flight]);
  }

  // --- The streets ---
  // Asphalt under everything, and a raised pavement round each block.
  yield "city: solids";
  const size = REACH * 2 + 80;
  const roadTexture = canvasTexture(paintAsphalt(), anisotropy, true);
  roadTexture.repeat.set(size / 8, size / 8);
  const road = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ map: roadTexture, roughness: 0.95 }));
  road.rotation.x = -Math.PI / 2;
  road.position.y = street;
  group.add(road);

  yield "city: road";
  const pavements: THREE.BufferGeometry[] = [];
  const marks = new QuadWriter();
  const lamps: THREE.Matrix4[] = [];
  const trees: THREE.Matrix4[] = [];
  const parked: { at: THREE.Matrix4; taxi: boolean }[] = [];
  const kerb = 0.15;
  for (let j = 0; j < avenues.length - 1; j++) {
    for (let k = 0; k < streets.length - 1; k++) {
      const x0 = avenues[j] + AVENUE.road / 2, x1 = avenues[j + 1] - AVENUE.road / 2;
      const z0 = streets[k] + STREET.road / 2, z1 = streets[k + 1] - STREET.road / 2;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      if (!inReach(Math.max(Math.abs(cx) - (x1 - x0) / 2, 0), Math.max(Math.abs(cz) - (z1 - z0) / 2, 0))) continue;
      const pavement = box(x1 - x0, street, street + kerb, z1 - z0, cx, cz);
      planarUV(pavement, 1.5);
      pavements.push(pavement);
    }
  }
  const nearStreet = (z: number, gap: number) => streets.some(s => Math.abs(z - s) < STREET.road / 2 + gap);
  const nearAvenue = (x: number, gap: number) => avenues.some(a => Math.abs(x - a) < AVENUE.road / 2 + gap);
  const markY = street + 0.02;

  for (const ax of avenues) {
    if (Math.abs(ax) > REACH) continue;
    // Lane lines, dashed, between the four running lanes.
    for (const lane of [-4, 0, 4]) {
      for (let z = -REACH; z < REACH; z += 9) {
        if (!nearStreet(z, 2) && !nearStreet(z + 3, 2) && inReach(ax, z)) marks.flat(ax + lane, markY, z + 1.5, 0.15, 3);
      }
    }
    // Lamps both sides, and cars parked along both kerbs.
    for (const side of [-1, 1]) {
      for (let z = -REACH + 6; z < REACH; z += 30) {
        if (nearStreet(z, 4) || !inReach(ax, z)) continue;
        lamps.push(new THREE.Matrix4().makeRotationY(side === 1 ? Math.PI : 0).setPosition(ax + side * (AVENUE.road / 2 + 0.5), street + kerb, z));
      }
      for (let z = -REACH; z < REACH; z += 6.5) {
        if (nearStreet(z, 5) || !inDetail(ax, z) || random() > 0.55) continue;
        const flip = random() < 0.5 ? 0 : Math.PI;
        parked.push({ at: new THREE.Matrix4().makeRotationY(Math.PI / 2 + flip).setPosition(ax + side * 9.4, street, z + (random() - 0.5)), taxi: random() < 0.12 });
      }
    }
  }
  for (const sz of streets) {
    if (Math.abs(sz) > REACH) continue;
    for (let x = -REACH; x < REACH; x += 9) {
      if (!nearAvenue(x, 2) && !nearAvenue(x + 3, 2) && inReach(x, sz)) marks.flat(x + 1.5, markY, sz, 3, 0.15);
    }
    for (const side of [-1, 1]) {
      for (let x = -REACH + 10; x < REACH; x += 28) {
        if (nearAvenue(x, 5) || !inReach(x, sz)) continue;
        lamps.push(new THREE.Matrix4().makeRotationY(side === 1 ? Math.PI / 2 : -Math.PI / 2).setPosition(x, street + kerb, sz + side * (STREET.road / 2 + 0.5)));
      }
      for (let x = -REACH + 3; x < REACH; x += 8) {
        if (nearAvenue(x, 4) || !inDetail(x, sz) || random() > 0.45) continue;
        // Kept clear of the lamps.
        if (Math.abs(((x - (-REACH + 10)) % 28 + 28) % 28) < 3) continue;
        trees.push(new THREE.Matrix4().makeRotationY(random() * Math.PI * 2)
          .scale(new THREE.Vector3(1, 1, 1).multiplyScalar(0.8 + random() * 0.45))
          .setPosition(x, street + kerb, sz + side * (STREET.road / 2 + 1.3)));
      }
      for (let x = -REACH; x < REACH; x += 6.5) {
        if (nearAvenue(x, 5) || !inDetail(x, sz) || random() > 0.6) continue;
        const flip = random() < 0.5 ? 0 : Math.PI;
        parked.push({ at: new THREE.Matrix4().makeRotationY(flip).setPosition(x + (random() - 0.5), street, sz + side * 4.3), taxi: random() < 0.08 });
      }
    }
  }
  // Zebra crossings on every side of every crossroads.
  for (const ax of avenues) {
    for (const sz of streets) {
      if (!inReach(ax, sz, -20)) continue;
      for (const side of [-1, 1]) {
        // Across the avenue.
        const cz = sz + side * (STREET.road / 2 + 2);
        for (let x = ax - AVENUE.road / 2 + 0.6; x < ax + AVENUE.road / 2; x += 1.2) marks.flat(x, markY, cz, 0.6, 3);
        // Across the street.
        const cx = ax + side * (AVENUE.road / 2 + 2);
        for (let z = sz - STREET.road / 2 + 0.6; z < sz + STREET.road / 2; z += 1.2) marks.flat(cx, markY, z, 3, 0.6);
      }
    }
  }
  yield "city: streets";
  const paving = canvasTexture(paintPaving(), anisotropy, true);
  addMerged(group, pavements, new THREE.MeshStandardMaterial({ map: paving, roughness: 0.9 }));
  yield "city: pavements";
  const markMesh = new THREE.Mesh(marks.geometry(), new THREE.MeshStandardMaterial({
    color: 0xcfcbbf, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
  group.add(markMesh);

  // Street lamps: cobra heads on tall poles, each laying a pool of sodium-warm light.
  addInstances(group, lampPoleGeometry(), new THREE.MeshStandardMaterial({ color: 0x3b403c, roughness: 0.6, metalness: 0.5 }), lamps);
  addInstances(group, new THREE.BoxGeometry(0.75, 0.16, 0.38).translate(2.1, 8.3, 0), new THREE.MeshBasicMaterial({ color: 0xffd9a0 }), lamps);
  const poolGeometry = new THREE.PlaneGeometry(15, 15).rotateX(-Math.PI / 2).translate(1.6, 0.06, 0);
  addInstances(group, poolGeometry, new THREE.MeshBasicMaterial({
    map: poolTexture(), color: 0xffb070, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false,
  }), lamps);

  // Street trees.
  addInstances(group, new THREE.CylinderGeometry(0.1, 0.14, 2.8, 5).translate(0, 1.4, 0), new THREE.MeshStandardMaterial({ color: 0x3a2f27, roughness: 0.9 }), trees);
  const leafRandom = seededRandom(20261226);
  const lumps = [0, 1, 2, 3, 4].map(i => ({
    centre: new THREE.Vector3(Math.cos(i * 1.57) * (i ? 0.9 : 0), 4 + (i ? leafRandom() * 0.6 : 0.8), Math.sin(i * 1.57) * (i ? 0.9 : 0)),
    radius: 1.05 + leafRandom() * 0.3,
  }));
  const leaves = addInstances(group, leafyLumps(lumps, 14, leafRandom), leafMaterial("broadleaf"), trees);
  leaves.userData.skipAo = true;
  trees.forEach((_, index) => leaves.setColorAt(index, srgb([0x4a6f40, 0x5a7d48, 0x436548, 0x6b8455][index % 4])));
  addInstances(group, new THREE.IcosahedronGeometry(1.35, 1).scale(1, 0.8, 1).translate(0, 4.2, 0),
    new THREE.MeshStandardMaterial({ color: 0x141f12, roughness: 0.95 }), trees);

  // Parked cars along the kerbs.
  yield "city: street furniture";
  const carBody = carGeometry();
  const carLights = carLightGeometry();
  const bodyMaterial = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.4, vertexColors: true });
  const lightMaterial = new THREE.MeshBasicMaterial({ vertexColors: true });
  const parkedBodies = addInstances(group, carBody, bodyMaterial, parked.map(car => car.at));
  parked.forEach((car, index) => parkedBodies.setColorAt(index, car.taxi ? TAXI : CAR_PAINT[Math.floor(random() * CAR_PAINT.length)]));

  // The traffic: one-way avenues and streets, alternating in direction as Manhattan's do. Every
  // crossroads has signals, and the cars follow one another, stop for a red, and keep out of a
  // crossroads they could not get across. The traffic is stepped at a fixed rate from a fixed
  // layout a minute before the moment it is first drawn at, so queues have formed by then, and
  // played forward from there it comes out the same however the frames fall: a routine plays
  // and exports the same every time. A jump back, or far ahead, starts it again the same way.
  /** `box`: how far past the stop line the far side of the crossroads is. `signal`: its light, this step. */
  yield "city: parked cars";
  type Stop = { u: number; box: number; avenue: number; street: number; onAvenue: boolean; signal: Signal };
  type Car = { u: number; start: number; previous: number; v: number; next: number; taxi: boolean };
  type Lane = { along: "x" | "z"; at: number; direction: 1 | -1; speed: number; stops: Stop[]; cars: Car[] };
  const span = REACH * 2;
  const wrap = (u: number) => ((u % span) + span) % span;
  /** How far along a lane, in its direction of travel, a point on its road is. */
  const progress = (direction: 1 | -1, s: number) => wrap(direction === 1 ? s + REACH : REACH - s);
  const avenueDirection = new Map<number, 1 | -1>();
  const lanes: Lane[] = [];
  const allStops: Stop[] = [];
  avenues.forEach((ax, j) => {
    if (Math.abs(ax) >= REACH) return;
    const direction = j % 2 === 0 ? 1 : -1;
    avenueDirection.set(ax, direction);
    const stops: Stop[] = streets.filter(sz => Math.abs(sz) < REACH).map(sz => ({
      u: wrap(progress(direction, sz) - STREET.road / 2 - 4.5), box: STREET.road + 9,
      avenue: ax, street: sz, onAvenue: true, signal: "red",
    }));
    allStops.push(...stops);
    for (const lane of [-6, -2, 2, 6]) lanes.push({ along: "z", at: ax + lane, direction, speed: (9 + random() * 4) * TRAFFIC_PACE, stops, cars: [] });
  });
  streets.forEach((sz, k) => {
    if (Math.abs(sz) >= REACH) return;
    const direction = k % 2 === 0 ? 1 : -1;
    const stops: Stop[] = avenues.filter(ax => Math.abs(ax) < REACH).map(ax => ({
      u: wrap(progress(direction, ax) - AVENUE.road / 2 - 4.5), box: AVENUE.road + 9,
      avenue: ax, street: sz, onAvenue: false, signal: "red",
    }));
    allStops.push(...stops);
    for (const lane of [-1.5, 1.5]) lanes.push({ along: "x", at: sz + lane, direction, speed: (8 + random() * 3) * TRAFFIC_PACE, stops, cars: [] });
  });
  const moving: { lane: Lane; car: Car }[] = [];
  for (const lane of lanes) {
    for (let u = random() * 20; u < span - 12; u += 11 + random() * 34) {
      const car: Car = { u, start: u, previous: u, v: 0, next: 0, taxi: random() < 0.4 };
      lane.cars.push(car);
      moving.push({ lane, car });
    }
  }

  /** The light facing a road's traffic at a crossroads, `seconds` into the scene. */
  const light = (avenue: number, crossStreet: number, onAvenue: boolean, seconds: number): Signal => {
    // Offset up each avenue, so a green rolls along it at about the traffic's speed.
    const offset = (avenueDirection.get(avenue) ?? 1) * -crossStreet / 11 + avenue * 0.07;
    return signalAt(wrapCycle(seconds + offset), onAvenue);
  };

  const step = (seconds: number): void => {
    for (const stop of allStops) stop.signal = light(stop.avenue, stop.street, stop.onAvenue, seconds);
    for (const lane of lanes) {
      const { cars } = lane;
      cars.forEach((car, index) => {
        let limit = lane.speed;
        const lead = cars.length > 1 ? cars[(index + 1) % cars.length] : undefined;
        const ahead = lead ? wrap(lead.u - car.u) : span;
        // Room to the car in front, braking in time.
        if (lead) {
          const gap = ahead - CAR_LENGTH - 2;
          limit = Math.min(limit, Math.sqrt(Math.max(0, 2 * BRAKING * gap)), Math.max(0, gap / TRAFFIC_STEP));
        }
        for (const stop of lane.stops) {
          const distance = wrap(stop.u - car.u - CAR_LENGTH / 2);
          if (distance > 70) continue;
          // A red, or an amber too late to stop for, is a line not to cross; and so is a green
          // with the far side blocked, so no one is left stuck across the crossroads.
          const late = stop.signal === "amber" && distance < (car.v * car.v) / (2 * BRAKING) + 1;
          const blocked = lead !== undefined && lead.v < 4 &&
            ahead - distance - CAR_LENGTH / 2 < stop.box + CAR_LENGTH + 2;
          if ((stop.signal === "green" || late) && !blocked) continue;
          const room = distance - 0.3;
          limit = Math.min(limit, Math.sqrt(Math.max(0, 2 * BRAKING * room)), Math.max(0, room / TRAFFIC_STEP));
        }
        car.next = Math.min(limit, car.v + ACCELERATION * TRAFFIC_STEP);
      });
    }
    for (const { car } of moving) {
      car.previous = car.u;
      car.v = car.next;
      car.u = wrap(car.u + car.v * TRAFFIC_STEP);
    }
  };
  /** The traffic has been stepped up to this step's time (steps counted whole, so times never drift). */
  let stepped = 0;
  const restart = (seconds: number): void => {
    for (const { lane, car } of moving) {
      car.u = car.previous = car.start;
      car.v = lane.speed * 0.8;
    }
    stepped = Math.floor((seconds - TRAFFIC_WARM_UP) / TRAFFIC_STEP);
  };
  restart(0);

  yield "city: traffic";
  const movingBodies = new THREE.InstancedMesh(carBody, bodyMaterial, moving.length);
  const movingLights = new THREE.InstancedMesh(carLights, lightMaterial, moving.length);
  moving.forEach(({ car }, index) => movingBodies.setColorAt(index, car.taxi ? TAXI : CAR_PAINT[Math.floor(random() * CAR_PAINT.length)]));
  for (const mesh of [movingBodies, movingLights]) {
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  // The signal heads: one on the far corner facing each road's traffic, with its lamps.
  // `fx`, `fz`: the way the head faces, back down the road at the traffic coming.
  yield "city: moving cars";
  const heads: { x: number; z: number; fx: number; fz: number; avenue: number; street: number; onAvenue: boolean }[] = [];
  for (const ax of avenues) {
    for (const [k, sz] of streets.entries()) {
      if (!inReach(ax, sz, REACH - DETAIL)) continue;
      const d = avenueDirection.get(ax) ?? 1;
      const e = k % 2 === 0 ? 1 : -1;
      heads.push({ x: ax - d * (AVENUE.road / 2 + 0.6), z: sz + d * (STREET.road / 2 + 1), fx: 0, fz: -d, avenue: ax, street: sz, onAvenue: true });
      heads.push({ x: ax + e * (AVENUE.road / 2 + 1), z: sz - e * (STREET.road / 2 + 0.6), fx: -e, fz: 0, avenue: ax, street: sz, onAvenue: false });
    }
  }
  const signalParts: THREE.BufferGeometry[] = [];
  for (const head of heads) {
    signalParts.push(tinted(box(0.14, street + kerb, street + 4.6, 0.14, head.x, head.z), srgb(0x2c3a2e)));
    signalParts.push(tinted(box(0.4, street + 3.55, street + 4.7, 0.4, head.x, head.z), srgb(0x1e2620)));
  }
  addMerged(group, signalParts, solidMaterial);
  const lampColours: Record<Signal, number> = { red: 0xff2a1e, amber: 0xffb020, green: 0x3dffa0 };
  const lampHeights: Record<Signal, number> = { red: 4.45, amber: 4.12, green: 3.79 };
  const lampMeshes = (["red", "amber", "green"] as const).map(signal => {
    const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.17, 8, 6), new THREE.MeshBasicMaterial({ color: lampColours[signal] }), Math.max(1, heads.length));
    mesh.count = heads.length;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    group.add(mesh);
    return { signal, mesh };
  });
  // Each lamp sits proud of the head's face, towards the traffic it faces.
  const lampAt = (head: (typeof heads)[number], signal: Signal) =>
    new THREE.Vector3(head.x + head.fx * 0.21, street + lampHeights[signal], head.z + head.fz * 0.21);

  const place = new THREE.Matrix4();
  const turn = new THREE.Matrix4();
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  const moveTraffic = (seconds: number): void => {
    // Back in time, or far ahead: start again, warming up just before this moment.
    if (seconds < (stepped - 1) * TRAFFIC_STEP - 1e-6 || seconds > stepped * TRAFFIC_STEP + TRAFFIC_LEAP) restart(seconds);
    while (stepped * TRAFFIC_STEP < seconds) {
      step(stepped * TRAFFIC_STEP);
      stepped += 1;
    }
    // Between the last two steps.
    const share = THREE.MathUtils.clamp(1 - (stepped * TRAFFIC_STEP - seconds) / TRAFFIC_STEP, 0, 1);
    moving.forEach(({ lane, car }, index) => {
      let moved = car.u - car.previous;
      if (moved < -span / 2) moved += span;
      const u = wrap(car.previous + moved * share);
      const s = lane.direction === 1 ? u - REACH : REACH - u;
      // Cars run along their own +x.
      if (lane.along === "z") {
        turn.makeRotationY(lane.direction === 1 ? -Math.PI / 2 : Math.PI / 2);
        place.copy(turn).setPosition(lane.at, street, s);
      } else {
        turn.makeRotationY(lane.direction === 1 ? 0 : Math.PI);
        place.copy(turn).setPosition(s, street, lane.at);
      }
      // Out past the haze they are folded away rather than drawn.
      if (!inReach(place.elements[12], place.elements[14])) place.copy(hidden);
      movingBodies.setMatrixAt(index, place);
      movingLights.setMatrixAt(index, place);
    });
    movingBodies.instanceMatrix.needsUpdate = true;
    movingLights.instanceMatrix.needsUpdate = true;
    heads.forEach((head, index) => {
      const showing = light(head.avenue, head.street, head.onAvenue, seconds);
      for (const { signal, mesh } of lampMeshes) {
        mesh.setMatrixAt(index, signal === showing ? place.makeTranslation(lampAt(head, signal)) : hidden);
      }
    });
    for (const { mesh } of lampMeshes) mesh.instanceMatrix.needsUpdate = true;
  };
  yield "city: signals";
  // The traffic's warm-up run (see restart), a few seconds of it a step.
  for (let seconds = -TRAFFIC_WARM_UP; seconds < 0; seconds += 3) {
    moveTraffic(seconds);
    yield "city: traffic";
  }
  moveTraffic(0);

  group.traverse(node => {
    node.castShadow = false;
    node.receiveShadow = false;
  });

  return {
    group,
    update(seconds: number) {
      moveTraffic(seconds);
      if (beacon) beacon.visible = seconds % 2.4 < 1.2;
      blinkMasts(seconds);
    },
  };
}

/**
 * The evening sky mirrored in a glass wall: the sunset's orange low in the way it lies (-z), dusk
 * blue the other way, darkening overhead. Each pane is set a little out of true, so the reflection
 * breaks from pane to pane as a real curtain wall's does.
 */
function duskReflection(shader: { fragmentShader: string }): void {
  shader.fragmentShader = shader.fragmentShader.replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        {
          vec2 paneAt = vMapUv * ${GLASS_TILE.cells.toFixed(1)};
          vec2 pane = floor(paneAt);
          vec2 tilt = fract(sin(vec2(dot(pane, vec2(127.1, 311.7)), dot(pane, vec2(269.5, 183.3)))) * 43758.5453) - 0.5;
          vec3 toEye = normalize(vViewPosition);
          vec3 paneNormal = normalize(normal + vec3(tilt * 0.07, 0.0));
          vec3 mirrored = inverseTransformDirection(reflect(-toEye, paneNormal), viewMatrix);
          float sunset = smoothstep(-0.35, 0.95, -mirrored.z);
          vec3 low = mix(vec3(0.13, 0.12, 0.27), vec3(1.0, 0.4, 0.13), sunset);
          vec3 high = mix(vec3(0.025, 0.04, 0.14), vec3(0.16, 0.12, 0.24), sunset);
          vec3 sky = mix(low, high, smoothstep(0.0, 0.6, mirrored.y));
          // Below the skyline it is other buildings that are mirrored.
          sky = mix(sky, vec3(0.03, 0.03, 0.05), smoothstep(0.02, -0.12, mirrored.y));
          float facing = 1.0 - clamp(dot(paneNormal, toEye), 0.0, 1.0);
          float glazed = step(0.25, fract(paneAt.y));
          totalEmissiveRadiance += sky * mix(vec3(1.0), vColor.rgb, 0.4) * (0.3 + 0.7 * facing * facing * facing) * glazed * 0.8;
        }`);
}

/**
 * Maps a box's four walls onto a wall picture by the metre, so every building has bays and
 * storeys of the same size whatever its own, shifted by whole bays so no two match. Walls not
 * in `walls`, the roof and the underside are pinned to a spot of plain wall.
 */
function mapFacade(
  box: THREE.BoxGeometry, w: number, h: number, d: number, tile: Tile,
  shiftU: number, shiftV: number, walls: Walls, plain: readonly [number, number],
): void {
  const uv = box.getAttribute("uv") as THREE.BufferAttribute;
  const bays = (metres: number, size: number) => Math.max(1, Math.round((metres / size) * tile.cells)) / tile.cells;
  // BoxGeometry's faces in order, four corners each: +x, -x, +y, -y, +z, -z.
  const showing = [walls.east, walls.west, false, false, walls.north, walls.south];
  for (let face = 0; face < 6; face++) {
    for (let corner = 0; corner < 4; corner++) {
      const i = face * 4 + corner;
      if (!showing[face]) {
        uv.setXY(i, plain[0], plain[1]);
        continue;
      }
      uv.setXY(
        i,
        bays(face < 2 ? d : w, tile.width) * uv.getX(i) + shiftU / tile.cells,
        bays(h, tile.height) * uv.getY(i) + shiftV / tile.cells,
      );
    }
  }
  uv.needsUpdate = true;
}

/** Texture coordinates from a geometry's own x and z, one copy of the picture every `metres`. */
function planarUV(geometry: THREE.BufferGeometry, metres: number): void {
  const position = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i++) uv.setXY(i, position.getX(i) / metres, position.getZ(i) / metres);
  uv.needsUpdate = true;
}

/** Gives every vertex of `geometry` the one colour. */
function tinted(geometry: THREE.BufferGeometry, colour: THREE.Color): THREE.BufferGeometry {
  const count = geometry.getAttribute("position").count;
  const colours = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colours[i * 3] = colour.r;
    colours[i * 3 + 1] = colour.g;
    colours[i * 3 + 2] = colour.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  return geometry;
}

function addMerged(group: THREE.Group, parts: THREE.BufferGeometry[], material: THREE.Material): void {
  if (parts.length === 0) return;
  group.add(new THREE.Mesh(mergeGeometries(parts), material));
  for (const part of parts) part.dispose();
  parts.length = 0;
}

function addInstances(group: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, places: readonly THREE.Matrix4[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, places.length));
  mesh.count = places.length;
  places.forEach((at, index) => mesh.setMatrixAt(index, at));
  mesh.computeBoundingSphere();
  group.add(mesh);
  return mesh;
}

/** Joins boxes, each in its own colour, into one shape. */
function colouredBoxes(parts: readonly { size: [number, number, number]; at: [number, number, number]; colour: number; turn?: number }[]): THREE.BufferGeometry {
  const geometries = parts.map(({ size, at, colour, turn }) => {
    const geometry = new THREE.BoxGeometry(...size);
    if (turn) geometry.rotateZ(turn);
    geometry.translate(...at);
    return tinted(geometry, srgb(colour));
  });
  const merged = mergeGeometries(geometries);
  for (const geometry of geometries) geometry.dispose();
  return merged;
}

/** A timber water tank with a conical roof, on a steel stand. */
function waterTankGeometry(): THREE.BufferGeometry {
  const steel = srgb(0x2c2a28), timber = srgb(0x6e5843), cap = srgb(0x3d3530);
  const parts: THREE.BufferGeometry[] = [];
  for (const [lx, lz] of [[-1.1, -1.1], [-1.1, 1.1], [1.1, -1.1], [1.1, 1.1]]) {
    parts.push(tinted(new THREE.BoxGeometry(0.18, 2.4, 0.18).translate(lx, 1.2, lz), steel));
  }
  parts.push(tinted(new THREE.BoxGeometry(3, 0.18, 3).translate(0, 2.49, 0), steel));
  parts.push(tinted(new THREE.CylinderGeometry(1.55, 1.62, 3.6, 12).translate(0, 4.38, 0), timber));
  for (const y of [3.2, 4.4, 5.6]) parts.push(tinted(new THREE.CylinderGeometry(1.64, 1.64, 0.08, 12, 1, true).translate(0, y, 0), steel));
  parts.push(tinted(new THREE.ConeGeometry(1.75, 1.1, 12).translate(0, 6.73, 0), cap));
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}

/** One floor of a fire escape: a railed platform and the stairs up to the next, rising to `rise`'s side. */
function fireEscapeGeometry(rise: 1 | -1): THREE.BufferGeometry {
  const iron = 0x18191b;
  const length = Math.hypot(2.6, STOREY);
  // Few parts, as there are hundreds of floors of them: the railing is a top and a middle rail.
  return colouredBoxes([
    { size: [3.4, 0.06, 1.1], at: [0, 0.03, 0.55], colour: iron },
    { size: [3.4, 0.05, 0.05], at: [0, 1.0, 1.08], colour: iron },
    { size: [3.4, 0.04, 0.04], at: [0, 0.5, 1.08], colour: iron },
    { size: [length, 0.05, 0.5], at: [0, STOREY / 2, 0.45], colour: iron, turn: rise * Math.atan2(STOREY, 2.6) },
  ]);
}

/** A street lamp's pole and its arm out over the road (+x). */
function lampPoleGeometry(): THREE.BufferGeometry {
  const pole = new THREE.CylinderGeometry(0.08, 0.13, 8.5, 6).translate(0, 4.25, 0);
  const arm = new THREE.BoxGeometry(2.2, 0.1, 0.1).translate(1.05, 8.4, 0);
  const base = new THREE.CylinderGeometry(0.2, 0.24, 0.9, 6).translate(0, 0.45, 0);
  const merged = mergeGeometries([pole.toNonIndexed(), arm.toNonIndexed(), base.toNonIndexed()]);
  for (const part of [pole, arm, base]) part.dispose();
  return merged;
}

/** A car's body and cabin, facing +x; the cabin darkened by its glass, under each car's own paint. */
function carGeometry(): THREE.BufferGeometry {
  return colouredBoxes([
    { size: [4.5, 0.75, 1.8], at: [0, 0.62, 0], colour: 0xffffff },
    { size: [2.3, 0.6, 1.6], at: [-0.25, 1.28, 0], colour: 0x5a5a5a },
  ]);
}

/**
 * A car's headlamps (white, at +x) and tail lights (red): one strip each end, as from high up
 * the pair of lamps cannot be told apart.
 */
function carLightGeometry(): THREE.BufferGeometry {
  return colouredBoxes([
    { size: [0.04, 0.16, 1.6], at: [2.26, 0.7, 0], colour: 0xfff4dc },
    { size: [0.04, 0.14, 1.6], at: [-2.26, 0.75, 0], colour: 0xff2a1a },
  ]);
}

/** Flat quads lying on the ground, written straight into one geometry. */
class QuadWriter {
  private readonly positions: number[] = [];

  /** A rectangle `sx` by `sz` centred on (x, y, z). */
  flat(x: number, y: number, z: number, sx: number, sz: number): void {
    const hx = sx / 2, hz = sz / 2;
    this.positions.push(
      x - hx, y, z - hz, x - hx, y, z + hz, x + hx, y, z + hz,
      x - hx, y, z - hz, x + hx, y, z + hz, x + hx, y, z - hz,
    );
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    const normals = new Float32Array(this.positions.length);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    return geometry;
  }
}

// --- The pictures, all painted in code ---

/** Paints a wall picture and its lit windows, in steps (see buildSteps.ts). */
type Painter = (colour: CanvasRenderingContext2D, glow: CanvasRenderingContext2D, width: number, height: number) => Build<void>;

/** A wall picture and its lit windows, painted together, as a material's map and emissive map. */
function* wallTextures(paint: Painter, width: number, height: number, anisotropy: number): Build<{ map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture }> {
  const colour = document.createElement("canvas");
  const glow = document.createElement("canvas");
  colour.width = glow.width = width;
  colour.height = glow.height = height;
  const glowContext = glow.getContext("2d")!;
  glowContext.fillStyle = "#000";
  glowContext.fillRect(0, 0, width, height);
  yield* paint(colour.getContext("2d")!, glowContext, width, height);
  return { map: canvasTexture(colour, anisotropy, true), emissiveMap: canvasTexture(glow, anisotropy, true) };
}

function canvasTexture(canvas: HTMLCanvasElement, anisotropy: number, colour: boolean): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = anisotropy;
  return texture;
}

/** Fills a canvas with grain: each pixel `base` give or take `spread`, in its own warmth. */
function* grain(context: CanvasRenderingContext2D, width: number, height: number, random: () => number, base: number, spread: number, warmth: [number, number, number], courses = 0): Build<void> {
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    const course = courses > 0 && y % courses === 0 ? 10 : 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const value = base + (random() - 0.5) * spread + course;
      image.data[i] = value * warmth[0];
      image.data[i + 1] = value * warmth[1];
      image.data[i + 2] = value * warmth[2];
      image.data[i + 3] = 255;
    }
    if (y % 16 === 15 && sliceUsed()) yield "city: grain rows";
  }
  context.putImageData(image, 0, 0);
}

/**
 * Brick or stone with punched windows, sixteen bays by sixteen storeys, pale so each building's
 * own colour tints it: lintels and sills, white sashes, blinds half down, the odd air
 * conditioner in a window, and about a third of the windows lit, mostly warm.
 */
const paintMasonry: Painter = function* (paint, lit, width, height) {
  const random = seededRandom(20261131);
  const shades = seededRandom(20261223);
  yield* grain(paint, width, height, random, 200, 26, [1, 0.98, 0.95], 3);
  const cell = width / MASONRY_TILE.cells;
  for (let row = 0; row < MASONRY_TILE.cells; row++) {
    for (let column = 0; column < MASONRY_TILE.cells; column++) {
      const x0 = column * cell, y0 = row * cell;
      const wx = x0 + cell * 0.24, wy = y0 + cell * 0.22, ww = cell * 0.52, wh = cell * 0.52;
      paint.fillStyle = "#e4ddd2";
      paint.fillRect(x0 + cell * 0.21, y0 + cell * 0.16, cell * 0.58, cell * 0.06);
      paint.fillRect(x0 + cell * 0.21, wy + wh, cell * 0.58, cell * 0.045);
      paint.fillStyle = "#1a1f27";
      paint.fillRect(wx, wy, ww, wh);
      // The glass, set back in the wall: the evening sky in its lower half, the reveal's shade above.
      const pane = paint.createLinearGradient(0, wy, 0, wy + wh);
      pane.addColorStop(0, "#0c0f15");
      pane.addColorStop(0.25, "#1f2733");
      pane.addColorStop(1, ["#3a475a", "#4a4a5c", "#2b3442"][Math.floor(shades() * 3)]);
      paint.fillStyle = pane;
      paint.fillRect(wx, wy, ww, wh);
      const blind = random() < 0.35 ? 0.2 + random() * 0.45 : 0;
      if (blind > 0) {
        paint.fillStyle = ["#b9ad98", "#a39c90", "#c7bfae"][Math.floor(random() * 3)];
        paint.fillRect(wx, wy, ww, wh * blind);
      }
      const roll = random();
      if (roll < 0.38) {
        const level = 0.35 + random() * 0.55;
        const kind = random();
        const [r, g, b] = kind < 0.84 ? [255, 190 + random() * 35, 115 + random() * 45] : kind < 0.96 ? [215, 225, 255] : [120, 150, 255];
        lit.fillStyle = `rgb(${Math.round(r * level)},${Math.round(g * level)},${Math.round(b * level)})`;
        lit.fillRect(wx, wy, ww, wh);
        // A room rather than a lit card: brightest round its lamp, dim in the corners, a curtain or two.
        const lampX = wx + ww * (0.25 + shades() * 0.5), lampY = wy + wh * (0.15 + shades() * 0.35);
        const falloff = lit.createRadialGradient(lampX, lampY, 0, lampX, lampY, wh * 0.95);
        falloff.addColorStop(0, "rgba(0,0,0,0)");
        falloff.addColorStop(1, `rgba(30,8,0,${(0.5 + shades() * 0.35).toFixed(2)})`);
        lit.fillStyle = falloff;
        lit.fillRect(wx, wy, ww, wh);
        if (shades() < 0.45) {
          lit.fillStyle = "rgba(40,16,4,0.55)";
          lit.fillRect(wx, wy, ww * 0.2, wh);
          lit.fillRect(wx + ww * 0.8, wy, ww * 0.2, wh);
        }
        if (shades() < 0.3) {
          // Something on the sill, or someone.
          lit.fillStyle = "rgba(10,4,2,0.85)";
          lit.fillRect(wx + ww * (0.15 + shades() * 0.5), wy + wh * 0.68, ww * 0.18, wh * 0.32);
        }
        if (blind > 0) {
          // Light through the blind is soft and dim.
          lit.fillStyle = `rgba(0,0,0,0.7)`;
          lit.fillRect(wx, wy, ww, wh * blind);
        }
      }
      // The sash: a white frame and its meeting rail.
      paint.strokeStyle = "#d8d3c8";
      paint.lineWidth = 2;
      paint.strokeRect(wx + 1, wy + 1, ww - 2, wh - 2);
      paint.fillStyle = "#d8d3c8";
      paint.fillRect(wx, wy + wh * 0.48, ww, 2);
      lit.fillStyle = "#000";
      lit.fillRect(wx, wy + wh * 0.48, ww, 2);
      if (random() < 0.12) {
        paint.fillStyle = "#a9aba9";
        paint.fillRect(wx + ww * 0.15, wy + wh * 0.62, ww * 0.7, wh * 0.3);
        lit.fillRect(wx + ww * 0.15, wy + wh * 0.62, ww * 0.7, wh * 0.3);
      }
    }
    if (sliceUsed()) yield "city: masonry row";
  }
};

/**
 * A glass curtain wall: panes between aluminium mullions, a dark spandrel at each floor, the
 * glass lighter at the top where it catches the sky, and offices lit in runs along a floor.
 */
const paintGlass: Painter = function* (paint, lit, width) {
  const random = seededRandom(20261132);
  const shades = seededRandom(20261224);
  const cell = width / GLASS_TILE.cells;
  for (let row = 0; row < GLASS_TILE.cells; row++) {
    const floorLit = random() < 0.6 ? 0.2 + random() * 0.7 : random() * 0.1;
    let on = random() < floorLit;
    for (let column = 0; column < GLASS_TILE.cells; column++) {
      if (random() < 0.3) on = random() < floorLit;
      const x0 = column * cell, y0 = row * cell;
      const pane = cell * 0.75;
      const shade = 0.85 + random() * 0.3;
      const gradient = paint.createLinearGradient(0, y0, 0, y0 + pane);
      gradient.addColorStop(0, `rgb(${Math.round(70 * shade)},${Math.round(89 * shade)},${Math.round(110 * shade)})`);
      gradient.addColorStop(1, `rgb(${Math.round(38 * shade)},${Math.round(50 * shade)},${Math.round(63 * shade)})`);
      paint.fillStyle = gradient;
      paint.fillRect(x0, y0, cell, pane);
      paint.fillStyle = "#2a2f36";
      paint.fillRect(x0, y0 + pane, cell, cell - pane);
      if (on) {
        const level = 0.3 + random() * 0.4;
        const [r, g, b] = random() < 0.45 ? [214, 226, 255] : [255, 214, 158];
        lit.fillStyle = `rgb(${Math.round(r * level)},${Math.round(g * level)},${Math.round(b * level)})`;
        lit.fillRect(x0, y0, cell, pane);
        // The ceiling's light fittings, brighter along the top of the pane.
        lit.fillStyle = `rgb(${Math.round(r * Math.min(1, level + 0.3))},${Math.round(g * Math.min(1, level + 0.3))},${Math.round(b * Math.min(1, level + 0.3))})`;
        lit.fillRect(x0, y0 + 3, cell, 3);
        // The room falls away into shade below, with desks, screens and people against it.
        const room = lit.createLinearGradient(0, y0 + pane * 0.25, 0, y0 + pane);
        room.addColorStop(0, "rgba(8,6,10,0)");
        room.addColorStop(1, "rgba(8,6,10,0.72)");
        lit.fillStyle = room;
        lit.fillRect(x0, y0, cell, pane);
        lit.fillStyle = "rgba(6,5,8,0.8)";
        for (let thing = 0; thing < 3; thing++) {
          const tall = pane * (0.12 + shades() * 0.26);
          lit.fillRect(x0 + shades() * cell * 0.8, y0 + pane - tall, cell * (0.08 + shades() * 0.2), tall);
        }
      }
      paint.fillStyle = "#8a95a2";
      paint.fillRect(x0, y0, 2, cell);
      paint.fillRect(x0, y0, cell, 2);
      paint.fillRect(x0, y0 + pane - 1, cell, 2);
      lit.fillStyle = "#000";
      lit.fillRect(x0, y0, 2, cell);
      lit.fillRect(x0, y0, cell, 2);
    }
    if (sliceUsed()) yield "city: glass row";
  }
};

/**
 * A run of shopfronts 32 m long and one storey high: stone piers, a sign over each shop,
 * some with an awning, and behind the glass a lit shop, a dark one, a lobby, or a steel
 * shutter pulled down for the night.
 */
const paintShops: Painter = function* (paint, lit, width, height) {
  const random = seededRandom(20261133);
  const perMetre = width / SHOP_TILE.width;
  yield* grain(paint, width, height, random, 205, 20, [1, 0.98, 0.95]);
  const neon = ["#ff4a3a", "#ffe08a", "#7ad7ff", "#9dff8a", "#ff8ad8", "#ffffff"];
  let x = 0;
  while (x < width - 1) {
    let bay = Math.round((4 + random() * 3.5) * perMetre);
    if (width - (x + bay) < 3.5 * perMetre) bay = width - x;
    const pier = Math.round(0.45 * perMetre);
    const left = x + pier, inner = bay - pier;
    const signTop = 2, signBottom = Math.round(height * 0.2);
    const kick = Math.round(height * 0.92);
    // The sign.
    paint.fillStyle = ["#24211e", "#5e1c1a", "#1c3f2a", "#1b2742", "#111111", "#3b2a1a"][Math.floor(random() * 6)];
    paint.fillRect(left, signTop, inner, signBottom - signTop);
    if (random() < 0.75) {
      const letterColour = neon[Math.floor(random() * neon.length)];
      const letters = 4 + Math.floor(random() * 9);
      const letterW = Math.min(inner * 0.8 / letters, 14);
      const start = left + (inner - letters * letterW) / 2;
      for (let letter = 0; letter < letters; letter++) {
        if (random() < 0.12) continue;
        const lx = start + letter * letterW + letterW * 0.15, ly = signTop + (signBottom - signTop) * 0.25;
        const lh = (signBottom - signTop) * 0.5;
        paint.fillStyle = letterColour;
        paint.fillRect(lx, ly, letterW * 0.7, lh);
        lit.fillStyle = letterColour;
        lit.fillRect(lx, ly, letterW * 0.7, lh);
      }
    }
    let glassTop = signBottom + 2;
    if (random() < 0.3) {
      // An awning in stripes, its underside in shadow.
      const awning = ["#7a1d1d", "#1d4a2d", "#1d2a4a", "#4a3a1d"][Math.floor(random() * 4)];
      paint.fillStyle = awning;
      paint.fillRect(left, glassTop, inner, Math.round(height * 0.12));
      paint.fillStyle = "rgba(255,255,255,0.18)";
      for (let stripe = left; stripe < left + inner; stripe += 12) paint.fillRect(stripe, glassTop, 6, Math.round(height * 0.12));
      glassTop += Math.round(height * 0.12);
      paint.fillStyle = "rgba(0,0,0,0.35)";
      paint.fillRect(left, glassTop, inner, 6);
      glassTop += 6;
    }
    const kind = random();
    const glassH = kick - glassTop;
    if (kind < 0.5) {
      // A lit shop: warm light, shelves and goods, and a door to one side.
      const warm = random();
      const base: [number, number, number] = warm < 0.7 ? [255, 214, 160] : [225, 238, 255];
      const level = 0.6 + random() * 0.35;
      paint.fillStyle = `rgb(${Math.round(base[0] * 0.55)},${Math.round(base[1] * 0.5)},${Math.round(base[2] * 0.45)})`;
      paint.fillRect(left, glassTop, inner, glassH);
      lit.fillStyle = `rgb(${Math.round(base[0] * level)},${Math.round(base[1] * level)},${Math.round(base[2] * level)})`;
      lit.fillRect(left, glassTop, inner, glassH);
      for (let shelf = glassTop + glassH * 0.3; shelf < kick - 4; shelf += glassH * 0.22) {
        for (let item = left + 3; item < left + inner - 3; item += 4 + random() * 6) {
          const tone = `rgba(${Math.round(random() * 120)},${Math.round(random() * 90)},${Math.round(random() * 80)},0.75)`;
          lit.fillStyle = tone;
          lit.fillRect(item, shelf - 6, 3, 6);
        }
        lit.fillStyle = "rgba(0,0,0,0.5)";
        lit.fillRect(left, shelf, inner, 2);
      }
      const door = left + (random() < 0.5 ? 2 : inner - 1.2 * perMetre - 2);
      paint.fillStyle = "#2a2622";
      paint.fillRect(door, glassTop, 1.2 * perMetre, glassH);
      lit.fillStyle = "rgba(0,0,0,0.4)";
      lit.fillRect(door, glassTop, 1.2 * perMetre, glassH);
    } else if (kind < 0.7) {
      // A steel shutter, ribbed, with a tag sprayed on it.
      paint.fillStyle = "#6c6d70";
      paint.fillRect(left, glassTop, inner, kick - glassTop + 1);
      paint.fillStyle = "#55565a";
      for (let rib = glassTop; rib < kick; rib += 3) paint.fillRect(left, rib, inner, 1);
      if (random() < 0.6) {
        paint.fillStyle = neon[Math.floor(random() * 4)];
        paint.globalAlpha = 0.55;
        paint.fillRect(left + inner * (0.2 + random() * 0.3), glassTop + glassH * 0.4, inner * 0.3, glassH * 0.2);
        paint.globalAlpha = 1;
      }
    } else if (kind < 0.82) {
      // A closed shop: dark glass catching the street's light.
      paint.fillStyle = "#1a1e24";
      paint.fillRect(left, glassTop, inner, glassH);
      paint.fillStyle = "rgba(255,210,150,0.12)";
      paint.fillRect(left, glassTop + glassH * 0.6, inner, glassH * 0.4);
    } else {
      // A lobby: brass-framed glass doors and a bright, pale hall.
      paint.fillStyle = "#cfc6b6";
      paint.fillRect(left, glassTop, inner, glassH);
      lit.fillStyle = "rgb(250,236,210)";
      lit.fillRect(left, glassTop, inner, glassH);
      paint.fillStyle = "#8f7440";
      lit.fillStyle = "#000";
      for (let frame = left; frame < left + inner; frame += 1.1 * perMetre) {
        paint.fillRect(frame, glassTop, 2, glassH);
        lit.fillRect(frame, glassTop, 2, glassH);
      }
    }
    // Window frames and the kick plate.
    paint.fillStyle = "#1c1b1a";
    paint.fillRect(left, glassTop, inner, 2);
    paint.fillRect(left, kick, inner, height - kick);
    lit.fillStyle = "#000";
    lit.fillRect(left, kick, inner, height - kick);
    lit.fillRect(x, 0, pier, height);
    x += bay;
  }
};

/** Asphalt: dark and grainy, patched here and there, with a few cracks. */
function paintAsphalt(): HTMLCanvasElement {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  const random = seededRandom(20261134);
  finish(grain(context, size, size, random, 62, 22, [1, 1, 1.03]));
  for (let patch = 0; patch < 6; patch++) {
    const x = random() * size, y = random() * size, r = 18 + random() * 40;
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      const blot = context.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      const tone = random() < 0.5 ? "30,30,32" : "95,95,98";
      blot.addColorStop(0, `rgba(${tone},0.25)`);
      blot.addColorStop(1, `rgba(${tone},0)`);
      context.fillStyle = blot;
      context.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    }
  }
  context.strokeStyle = "rgba(20,20,22,0.6)";
  context.lineWidth = 1;
  for (let crack = 0; crack < 5; crack++) {
    let x = random() * size, y = random() * size;
    context.beginPath();
    context.moveTo(x, y);
    for (let step = 0; step < 8; step++) {
      x += (random() - 0.5) * 24;
      y += (random() - 0.5) * 24;
      context.lineTo(x, y);
    }
    context.stroke();
  }
  return canvas;
}

/** A pavement flag, 1.5 m square: pale concrete with its joint and old gum spots. */
function paintPaving(): HTMLCanvasElement {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  const random = seededRandom(20261135);
  finish(grain(context, size, size, random, 150, 22, [1, 0.99, 0.97]));
  context.fillStyle = "rgba(40,40,40,0.35)";
  for (let spot = 0; spot < 7; spot++) {
    context.beginPath();
    context.arc(random() * size, random() * size, 1 + random() * 1.6, 0, Math.PI * 2);
    context.fill();
  }
  context.fillStyle = "rgb(92,92,92)";
  context.fillRect(0, 0, size, 2);
  context.fillRect(0, 0, 2, size);
  return canvas;
}

/** A soft round pool of light, for under the street lamps. */
function poolTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.35, "rgba(255,255,255,0.55)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
