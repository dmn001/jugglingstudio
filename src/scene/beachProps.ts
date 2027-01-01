import * as THREE from "three";
import { sliceUsed, type Build } from "./buildSteps";
import { seededRandom } from "./parkLife";
import { Pieces, placed } from "./pieces";
import { fbm } from "./scenery";

/**
 * What people have put on the beach, and its rocks: a timber pier with a thatched shelter at its
 * end, fishing boats pulled up on the sand, parasols with loungers under them, surfboards stood
 * in the sand and a sandcastle. All of it is still, so it is merged into one mesh for each kind of surface.
 */

type Ground = (x: number, z: number) => number;

export function* createBeachProps(groundAt: Ground): Build<THREE.Group> {
  const group = new THREE.Group();
  group.name = "beach-props";
  const random = seededRandom(20270104);
  const solid = new Pieces(), glow = new Pieces();
  yield* buildPier(solid, glow, random);
  yield "props: pier";
  buildBoat(solid, placed(7.4, groundAt(7.4, -8.4) + 0.02, -8.4, 1.95, 0.05, 0.16), 0x2f7f8f, 0xf1e6cf, 0xc8472f);
  buildBoat(solid, placed(-11.4, groundAt(-11.4, -9.2) + 0.02, -9.2, 1.2, -0.04, -0.17), 0xd9a02f, 0xf1e6cf, 0x2b4f7c);
  yield "props: boats";
  // In pairs along the beach, clear of the open sand round the juggler and of the palms.
  const sets: [number, number, number, number, number][] = [
    [-7.2, -5.6, 0.25, 0xd9482f, 0xf6ecd8], [11.4, -6.6, -0.3, 0x2f7d9c, 0xf6ecd8],
    [-8.2, 9.4, 0.15, 0xf0b03a, 0xf6ecd8], [11.6, 11.8, -0.2, 0xd9482f, 0xf6ecd8], [-13.6, 9.9, 0.1, 0x2f7d9c, 0xf6ecd8],
    [16.6, 9.4, -0.1, 0x3d8f6a, 0xf6ecd8], [-23, -3, 0.2, 0x3d8f6a, 0xf6ecd8], [-29, -4, 0.1, 0xd9482f, 0xf6ecd8], [-36, -3.4, 0, 0xf0b03a, 0xf6ecd8],
    [21, -4, -0.2, 0xf0b03a, 0xf6ecd8], [27, -5, -0.1, 0xd9482f, 0xf6ecd8],
  ];
  for (const [x, z, yaw, colour, pale] of sets) {
    buildParasolSet(solid, x, z, yaw, colour, pale, groundAt, random);
    yield "props: parasol";
  }
  yield "props: parasols";
  const boards: [number, number, number, number, number, number][] = [
    [8.7, -3.1, 0.5, 2.15, 0xf3ead6, 0xd9482f], [9.4, -3.4, 0.35, 2.4, 0x3f9aa8, 0xf3ead6], [10.1, -3.5, 0.2, 2, 0xf0b03a, 0x2b4f7c],
    [-9.7, 3.1, -0.9, 2.3, 0xe8745a, 0xf3ead6], [-10, 2.4, -1.1, 2.1, 0xf3ead6, 0x2f7d9c],
  ];
  for (const [x, z, yaw, length, colour, stripe] of boards) {
    solid.at(placed(x, groundAt(x, z) - 0.28, z, yaw, (random() - 0.5) * 0.1, -0.1));
    const board = new THREE.SphereGeometry(1, 14, 18);
    const points = board.getAttribute("position");
    for (let i = 0; i < points.count; i++) {
      // Fuller below the middle, drawn to a point at the nose, with a little rocker.
      const v = points.getY(i);
      points.setXYZ(i, points.getX(i) * 0.27 * (1 - 0.18 * v), (v + 1) * length / 2, points.getZ(i) * 0.035 + 0.09 * v * v);
    }
    board.computeVertexNormals();
    solid.add(board, p => Math.abs(p.x) < 0.045 || Math.abs(p.y - length * 0.72) < 0.07 ? stripe : colour);
  }
  buildSandcastle(solid, 5.7, groundAt(5.7, -3.9), -3.9, random);
  yield "props: boards";
  group.add(yield* solid.meshInSteps(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide })));
  const lights = glow.mesh(new THREE.MeshBasicMaterial({ vertexColors: true }));
  lights.castShadow = false;
  group.add(lights);
  group.add(yield* createRocks(groundAt));
  return group;
}

/** How high the pier's deck is, over the tallest of the swells. */
const DECK = 1.5;

/** A timber pier running out into the bay, with a thatched shelter on a wider deck at its end. */
function* buildPier(solid: Pieces, glow: Pieces, random: () => number): Build<void> {
  const wood = [0x8f7358, 0x9c7f62, 0x85694f, 0xa58868, 0x7b624b];
  const plank = () => wood[Math.floor(random() * wood.length)];
  const dark = 0x54412f;
  // Along its own -z, from the sand out.
  const pier = placed(-19.5, 0, -3.5, -0.05);
  solid.at(pier);
  glow.at(pier);
  const half = 1.25, length = 44, endHalf = 3.6, endLength = 7.4;
  // Steps up from the sand.
  for (let i = 0; i < 7; i++) solid.box(0, 0.1 + i * (DECK - 0.1) / 7, 2.2 - i * 0.34, half * 2, 0.07, 0.36, plank());
  for (const side of [-1, 1]) solid.box(side * half, DECK / 2 - 0.08, 1.2, 0.08, 0.2, 2.75, dark, [0.54, 0, 0]);
  const deck = (from: number, to: number, width: number) => {
    for (let z = from; z < to; z += 0.24) {
      solid.box((random() - 0.5) * 0.05, DECK + (random() - 0.5) * 0.012, -z - 0.12, width * 2 + random() * 0.08, 0.06, 0.215, plank());
    }
    for (const x of [-width + 0.2, 0, width - 0.2]) solid.box(x, DECK - 0.15, -(from + to) / 2, 0.12, 0.22, to - from, dark);
  };
  deck(0, length, half);
  yield "props: pier deck";
  deck(length, length + endLength, endHalf);
  yield "props: pier end";
  const pile = (x: number, z: number, top: number) => {
    solid.add(new THREE.CylinderGeometry(0.12, 0.14, top + 3.2, 8).translate(x, (top - 3.2) / 2, z), p => p.y < 0.5 ? 0x33302a : p.y > top - 0.1 ? 0xb9a58a : 0x6a5340);
  };
  const rail = (a: [number, number], b: [number, number]) => {
    solid.bar([a[0], DECK + 0.98, a[1]], [b[0], DECK + 0.98, b[1]], 0.045, 0x8a6c50);
    // A rope slung under the handrail.
    for (let i = 0; i < 6; i++) {
      const at = (t: number): [number, number, number] =>
        [THREE.MathUtils.lerp(a[0], b[0], t), DECK + 0.62 - 0.18 * 4 * t * (1 - t), THREE.MathUtils.lerp(a[1], b[1], t)];
      solid.bar(at(i / 6), at((i + 1) / 6), 0.018, 0xc9b48c, 4);
    }
  };
  const lantern = (x: number, z: number) => {
    solid.box(x, DECK + 1.42, z, 0.2, 0.04, 0.2, 0x2e2a26);
    solid.box(x, DECK + 1.12, z, 0.18, 0.04, 0.18, 0x2e2a26);
    glow.box(x, DECK + 1.27, z, 0.13, 0.26, 0.13, 0xffc873);
  };
  const bay = 3.14;
  for (let i = 0; i <= 14; i++) {
    const z = -i * bay;
    for (const side of [-1, 1]) {
      pile(side * half, z, DECK + 1.08);
      if (i < 14) rail([side * half, z], [side * half, z - bay]);
      if (i % 3 === 1) lantern(side * half, z);
    }
    solid.box(0, DECK - 0.32, z, half * 2.3, 0.16, 0.16, dark);
    if (sliceUsed()) yield "props: pier bay";
    if (i > 2) solid.bar([-half, DECK - 0.35, z], [half, -0.9, z], 0.05, dark);
  }
  const near = -length - 0.1, far = -length - endLength + 0.15;
  for (const side of [-1, 1]) {
    for (const z of [near, (near + far) / 2, far]) pile(side * endHalf, z, DECK + 1.08);
    rail([side * endHalf, near], [side * endHalf, (near + far) / 2]);
    rail([side * endHalf, (near + far) / 2], [side * endHalf, far]);
    rail([side * half, near], [side * endHalf, near]);
    lantern(side * endHalf, far);
    lantern(side * endHalf, near);
  }
  pile(0, far, DECK + 1.08);
  rail([-endHalf, far], [0, far]);
  rail([0, far], [endHalf, far]);
  // The shelter: four posts under a deep roof of palm thatch, laid in shaggy courses.
  const middle = (near + far) / 2;
  for (const x of [-1.9, 1.9]) for (const dz of [-1.9, 1.9]) solid.bar([x, DECK, middle + dz], [x, DECK + 2.7, middle + dz], 0.09, 0x6a5340, 8);
  for (const at of [-1.9, 1.9]) {
    solid.box(0, DECK + 2.62, middle + at, 4.6, 0.14, 0.14, dark);
    solid.box(at, DECK + 2.6, middle, 0.14, 0.14, 4.6, dark);
  }
  thatch(solid, 0, DECK + 2.35, middle, 6.1, 6.1, 2.2, random);
  for (const side of [-1, 1]) {
    solid.box(side * 1.55, DECK + 0.45, middle, 0.45, 0.07, 3, 0x9c7f62);
    for (const dz of [-1.2, 1.2]) solid.box(side * 1.55, DECK + 0.22, middle + dz, 0.38, 0.4, 0.09, dark);
  }
  glow.add(new THREE.SphereGeometry(0.17, 12, 8).translate(0, DECK + 2.1, middle), 0xffd591);
  solid.bar([0, DECK + 2.25, middle], [0, DECK + 3.2, middle], 0.012, 0x2e2a26, 4);
}

/** A four-sided roof of thatch from its eaves at `y`, `rise` tall, in courses with ragged lower edges. */
function thatch(solid: Pieces, x: number, y: number, z: number, w: number, d: number, rise: number, random: () => number): void {
  const courses = 9;
  for (let k = 0; k < courses; k++) {
    const low = k / courses, high = Math.min(1, (k + 1.5) / courses);
    const roof = new THREE.CylinderGeometry(1 - high, 1.04 - low, (high - low) * rise, 48, 1, true);
    roof.rotateY(Math.PI / 4);
    const points = roof.getAttribute("position");
    for (let i = 0; i < points.count; i++) {
      // From round to square with softened corners, its lower edge hanging unevenly.
      const px = points.getX(i), pz = points.getZ(i);
      const square = Math.min(1.32, 1 / Math.max(0.001, Math.max(Math.abs(px), Math.abs(pz)) / Math.max(1e-6, Math.hypot(px, pz))));
      const drop = points.getY(i) < 0 ? random() * 0.14 : 0;
      points.setXYZ(i, px * square * w / 2, points.getY(i) - drop, pz * square * d / 2);
    }
    roof.translate(x, y + (low + high) / 2 * rise, z);
    const tones = [0xa98b5a, 0x98794c, 0xb79a68, 0x8a6d45];
    solid.add(roof, (_, triangle) => tones[(triangle * 7 + k * 3) % 4]);
  }
}

/** An open wooden fishing boat, 4.4 m long with its bow along +x, sitting on its keel at y = 0. */
export function buildBoat(solid: Pieces, place: THREE.Matrix4, hull: number, trim: number, band: number): void {
  solid.at(place);
  const stations = 22, ribs = 12;
  const section = (u: number): { x: number; half: number; keel: number; sheer: number } => ({
    x: -2.05 + u * 4.3,
    // Full amidships, a transom at the stern and drawn in to the stem at the bow.
    half: 0.74 * Math.min(1, 0.72 + u * 0.9) * Math.sqrt(Math.max(0, 1 - Math.max(0, (u - 0.42) / 0.58) ** 2.3)),
    keel: 0.03 + 0.3 * Math.max(0, (u - 0.7) / 0.3) ** 2,
    sheer: 0.62 + 0.1 * (1 - u) ** 2 + 0.36 * u * u * u,
  });
  const skin = (inset: number): THREE.BufferGeometry => {
    const points: number[] = [], index: number[] = [];
    for (let i = 0; i <= stations; i++) {
      const s = section(i / stations);
      for (let j = 0; j <= ribs; j++) {
        const side = (j / ribs) * 2 - 1;
        const out = Math.abs(side);
        // Round in the bilge, near upright at the gunwale.
        points.push(s.x, s.keel + inset + (s.sheer - s.keel - inset) * out ** 2.6, Math.sign(side) * Math.max(0, s.half - inset) * Math.sin(out * Math.PI / 2) ** 0.8);
      }
    }
    for (let i = 0; i < stations; i++) for (let j = 0; j < ribs; j++) {
      const a = i * (ribs + 1) + j, b = a + ribs + 1;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(points.length / 3 * 2), 2));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    return geometry;
  };
  solid.add(skin(0), p => p.y < 0.2 ? 0x7c3a2a : p.y > 0.55 + 0.3 * Math.max(0, p.x / 2.2) ** 3 ? band : hull);
  solid.add(skin(0.035), trim);
  // Gunwales along the top edge, and the transom closing the stern.
  for (const side of [-1, 1]) for (let i = 0; i < stations; i++) {
    const a = section(i / stations), b = section((i + 1) / stations);
    solid.bar([a.x, a.sheer, side * a.half], [b.x, b.sheer, side * b.half], 0.035, 0x8a5f3c, 5);
  }
  const stern = section(0);
  solid.box(stern.x + 0.02, stern.sheer / 2 + 0.05, 0, 0.05, stern.sheer - 0.1, stern.half * 1.7, hull);
  for (const u of [0.18, 0.44, 0.68]) {
    const s = section(u);
    solid.box(s.x, 0.46, 0, 0.26, 0.045, s.half * 1.86, 0xa9845c);
  }
  // Oars shipped along the thwarts, and a heap of net in the stern.
  for (const side of [-1, 1]) {
    solid.bar([-1.7, 0.56, side * 0.2], [1.1, 0.53, side * 0.3], 0.024, 0xc9a878, 6);
    solid.box(1.35, 0.53, side * 0.31, 0.55, 0.02, 0.13, 0xd9482f);
  }
  solid.add(new THREE.SphereGeometry(0.36, 10, 6).scale(1.1, 0.5, 1).translate(-1.45, 0.3, 0), (_, triangle) => triangle % 3 ? 0x5f8a80 : 0x47695f);
}

/** A striped parasol with a lounger either side of it, their feet to the sea. */
function buildParasolSet(solid: Pieces, x: number, z: number, yaw: number, colour: number, pale: number, groundAt: Ground, random: () => number): void {
  solid.at(placed(x, groundAt(x, z), z, yaw));
  const lean = (random() - 0.5) * 0.12;
  const top: [number, number, number] = [lean * 2.3, 2.35, -0.12];
  solid.bar([0, -0.2, 0], [top[0], top[1] + 0.12, top[2]], 0.028, 0xe9dcc2, 8);
  const gores = 12;
  const canopy = new THREE.ConeGeometry(1.35, 0.52, gores * 2, 3, true).translate(0, -0.26, 0).toNonIndexed();
  const points = canopy.getAttribute("position");
  for (let i = 0; i < points.count; i++) {
    // Bellied out between its ribs.
    const out = Math.hypot(points.getX(i), points.getZ(i)) / 1.35;
    points.setY(i, points.getY(i) + 0.12 * Math.sin(out * Math.PI));
  }
  canopy.computeVertexNormals();
  const stripe = (cx: number, cz: number) => Math.floor((Math.atan2(cx, cz) / (Math.PI * 2) + 1) * gores + 1e-4) % 2 ? colour : pale;
  const centres = (geometry: THREE.BufferGeometry) => {
    const p = geometry.getAttribute("position");
    return (_: THREE.Vector3, triangle: number) => {
      const i = triangle * 3;
      return stripe(p.getX(i) + p.getX(i + 1) + p.getX(i + 2), p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2));
    };
  };
  const tilt = new THREE.Matrix4().makeRotationZ(-lean).setPosition(...top);
  const valance = new THREE.CylinderGeometry(1.35, 1.37, 0.16, gores * 2, 1, true).translate(0, -0.6, 0).toNonIndexed();
  const canopyColour = centres(canopy.clone()), valanceColour = centres(valance.clone());
  solid.add(canopy.applyMatrix4(tilt), canopyColour);
  solid.add(valance.applyMatrix4(tilt), valanceColour);
  for (const side of [-1, 1]) {
    const cx = side * 0.95;
    const wood = 0xb08a5e;
    for (const edge of [-0.31, 0.31]) solid.box(cx + edge, 0.3, -0.25, 0.05, 0.07, 1.95, wood);
    for (const [ex, ez] of [[-0.29, -1.05], [0.29, -1.05], [-0.29, 0.55], [0.29, 0.55]]) solid.box(cx + ex, 0.1, ez, 0.06, 0.36, 0.06, wood);
    // Cushions: the seat flat, the back raised.
    solid.box(cx, 0.38, -0.55, 0.62, 0.09, 1.3, pale);
    solid.box(cx, 0.61, 0.38, 0.62, 0.09, 0.8, pale, [-0.68, 0, 0]);
    if (random() < 0.7) solid.box(cx, 0.435, -0.6 + random() * 0.2, 0.64, 0.025, 0.75, colour);
    solid.box(cx, 0.87, 0.56, 0.42, 0.09, 0.2, colour, [-0.68, 0, 0]);
  }
  // A low table between them with a drink on it.
  solid.add(new THREE.CylinderGeometry(0.24, 0.24, 0.035, 14).translate(0.02, 0.42, -0.28), 0xb08a5e);
  solid.add(new THREE.CylinderGeometry(0.035, 0.028, 0.14, 8).translate(0.1, 0.51, -0.24), 0xf0b03a);
}

function buildSandcastle(solid: Pieces, x: number, y: number, z: number, random: () => number): void {
  solid.at(placed(x, y, z, 0.5));
  const sand = 0xb8986c;
  solid.add(new THREE.CylinderGeometry(0.42, 0.62, 0.14, 18).translate(0, 0.05, 0), sand);
  const tower = (tx: number, tz: number, radius: number, height: number) => {
    solid.add(new THREE.CylinderGeometry(radius * 0.86, radius, height, 12).translate(tx, 0.1 + height / 2, tz), sand);
    for (let i = 0; i < 6; i++) {
      const angle = i / 6 * Math.PI * 2;
      solid.box(tx + Math.cos(angle) * radius * 0.7, 0.1 + height + 0.015, tz + Math.sin(angle) * radius * 0.7, 0.035, 0.04, 0.035, sand);
    }
  };
  for (const tx of [-0.24, 0.24]) for (const tz of [-0.24, 0.24]) tower(tx, tz, 0.09, 0.22 + random() * 0.04);
  tower(0, 0, 0.13, 0.4);
  for (const at of [-0.24, 0.24]) {
    solid.box(at, 0.18, 0, 0.06, 0.13, 0.36, sand);
    solid.box(0, 0.18, at, 0.36, 0.13, 0.06, sand);
  }
  solid.bar([0, 0.5, 0], [0, 0.74, 0], 0.006, 0x6a5340, 4);
  solid.box(0.065, 0.69, 0, 0.12, 0.08, 0.004, 0xd9482f);
  // The bucket and spade left beside it.
  solid.add(new THREE.CylinderGeometry(0.1, 0.075, 0.17, 14, 1, true).rotateZ(1.35).translate(0.66, 0.09, 0.3), 0x2f7d9c);
  solid.box(-0.6, 0.03, 0.42, 0.42, 0.02, 0.03, 0xf0b03a, [0, 0.6, 0]);
}

/** Groups of rocks along the waterline: [x, z, how many, the size of the biggest]. */
const ROCK_GROUPS = [[13, -13.4, 9, 1.25], [10.2, -11.6, 4, 0.5], [-13.6, -14.6, 7, 0.85], [24, -12.4, 9, 1.5], [36, -12, 10, 2], [-33, -13, 8, 1.1], [-52, -12.6, 7, 1.3]] as const;

/** Weathered rocks: blocks broken along flat faces, worn at the edges, dark and wet at the foot. */
function* createRocks(groundAt: Ground): Build<THREE.Mesh> {
  const random = seededRandom(20270111);
  const rocks = new Pieces();
  const direction = new THREE.Vector3();
  let seed = 100;
  for (const [cx, cz, count, size] of ROCK_GROUPS) {
    for (let k = 0; k < count; k++) {
      const radius = size * (k === 0 ? 1 : 0.22 + 0.55 * random() ** 1.6);
      const out = k === 0 ? 0 : size * (0.8 + random() * 1.7), angle = random() * Math.PI * 2;
      const x = cx + Math.cos(angle) * out * 1.4, z = cz + Math.sin(angle) * out * 0.75;
      const faces = Array.from({ length: 11 }, () => ({
        towards: new THREE.Vector3(random() - 0.5, random() - 0.35, random() - 0.5).normalize(), at: 0.6 + random() * 0.3,
      }));
      const rock = new THREE.IcosahedronGeometry(1, radius > 0.5 ? 9 : 5);
      const points = rock.getAttribute("position");
      seed += 7;
      for (let i = 0; i < points.count; i++) {
        direction.fromBufferAttribute(points, i).normalize();
        let reach = 1;
        for (const face of faces) {
          const facing = direction.dot(face.towards);
          if (facing > 0.05) reach = Math.min(reach, face.at / facing);
        }
        reach += (fbm(direction.x * 2.6 + direction.y * 1.9, direction.z * 2.6 + direction.y * 2.3, seed) - 0.5) * 0.26;
        points.setXYZ(i, direction.x * reach * 1.15, direction.y * reach * 0.82, direction.z * reach);
        if (i % 256 === 255 && sliceUsed()) yield "props: rock shape";
      }
      rock.computeVertexNormals();
      const ground = groundAt(x, z);
      rocks.at(placed(x, ground + radius * 0.22, z, random() * 6.3, (random() - 0.5) * 0.3, (random() - 0.5) * 0.3).scale(new THREE.Vector3(radius, radius, radius)));
      const shades = [0x7d6c62, 0x8b7869, 0x6e6058, 0x95826f];
      const tone = Math.floor(random() * 4);
      const stone = new THREE.Color(), wet = new THREE.Color(0x352f2d);
      rocks.add(rock, p => {
        const grain = fbm(p.x * 5 + p.y * 4, p.z * 5 - p.y * 7, seed + 3);
        const height = ground + radius * (0.22 + p.y);
        stone.setHex(shades[tone]).multiplyScalar(0.62 + grain * 0.8);
        return stone.lerp(wet, 1 - THREE.MathUtils.smoothstep(height + (grain - 0.5) * 0.4, -0.15, 0.35)).getHex();
      });
      yield "props: rock";
    }
  }
  return yield* rocks.meshInSteps(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 }));
}
