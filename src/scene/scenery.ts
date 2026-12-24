import { finish, sliceUsed, slicing, type Build } from "./buildSteps";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/** How many metres of lawn one copy of the grass texture covers. */
const GRASS_TILE_METRES = 1.2;

/**
 * The lawn: one even grass colour all the way out, with blades drawn into a tiling texture
 * and a matching bump map so the sun picks out the blades close to the camera. Further
 * away the texture's mipmaps average the blades back into a flat, even green.
 *
 * `radius` is the ground disc's radius in metres, which sets how often the texture repeats.
 */
export function createGrassMaterial(radius: number, anisotropy: number): THREE.MeshStandardMaterial {
  const { colour, normal } = grassTextures();
  const repeat = radius * 2 / GRASS_TILE_METRES;
  const map = colour.clone();
  const normalMap = normal.clone();
  for (const texture of [map, normalMap]) {
    texture.repeat.set(repeat, repeat);
    texture.anisotropy = anisotropy;
    texture.needsUpdate = true;
  }
  return new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughness: 0.95,
  });
}

let cachedGrass: { colour: THREE.CanvasTexture; normal: THREE.CanvasTexture } | undefined;

function grassTextures(): { colour: THREE.CanvasTexture; normal: THREE.CanvasTexture } {
  if (!cachedGrass) finish(paintGrassTextures());
  return cachedGrass!;
}

/** Paints the lawn's grass textures into `cachedGrass`, in steps (see buildSteps.ts). */
function* paintGrassTextures(): Build<void> {
  if (cachedGrass) return;
  // 512 texels across 1.2 m is still finer than the screen shows the lawn at the juggler's
  // feet, and a quarter of the cost of 1024.
  const size = 512;
  const random = seededRandom(20261008);

  // Colour: an earthy green underlayer, then thousands of blades, darker ones first so the
  // lighter ones lie on top of them like the upper layer of a lawn.
  const colourCanvas = document.createElement("canvas");
  colourCanvas.width = colourCanvas.height = size;
  // Painted in memory, not on the GPU: its pixels are read back for the normal map, and on a
  // phone that read cost several times the painting.
  const context = colourCanvas.getContext("2d", { willReadFrequently: true })!;
  const base = context.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const mottle = tileNoise(x / 32, y / 32, size / 32) * 0.6 + tileNoise(x / 8, y / 8, size / 8) * 0.4;
      const i = (y * size + x) * 4;
      base.data[i] = (0.22 + mottle * 0.06) * 255;
      base.data[i + 1] = (0.31 + mottle * 0.08) * 255;
      base.data[i + 2] = (0.14 + mottle * 0.03) * 255;
      base.data[i + 3] = 255;
    }
    if (y % 16 === 15 && sliceUsed()) yield "grass: ground rows";
  }
  context.putImageData(base, 0, 0);
  yield "grass: ground";

  context.lineCap = "round";
  const blades = 18000;
  for (let b = 0; b < blades; b++) {
    if (slicing() && b % 256 === 255) {
      // A canvas draws what it is told when its pixels are next wanted, all at once; reading
      // one pixel makes it draw these blades now, in this step, rather than all 18000 later.
      context.getImageData(0, 0, 1, 1);
      if (sliceUsed()) yield "grass: blades";
    }
    const layer = b / blades;
    const x = random() * size, y = random() * size;
    const angle = random() * Math.PI * 2;
    const length = 5 + random() * 11;
    const bend = (random() - 0.5) * length * 0.5;
    const width = 0.7 + random() * 0.8;
    const dx = Math.cos(angle) * length, dy = Math.sin(angle) * length;
    // Lower layers are darker and bluer; the top layer is the sunlit yellow-green.
    const light = 0.75 + layer * 0.45 + (random() - 0.5) * 0.2;
    const dry = random() < 0.015;
    const r = dry ? 0.52 : 0.25 + random() * 0.08;
    const g = dry ? 0.50 : 0.42 + random() * 0.1;
    const bl = dry ? 0.26 : 0.15 + random() * 0.05;
    const style = `rgb(${Math.min(255, r * light * 255) | 0},${Math.min(255, g * light * 255) | 0},${Math.min(255, bl * light * 255) | 0})`;
    // Blades that cross an edge are drawn again on the far side, so the tile wraps cleanly.
    for (const ox of offsetsFor(x, length, size)) for (const oy of offsetsFor(y, length, size)) {
      context.strokeStyle = style;
      context.lineWidth = width;
      context.beginPath();
      context.moveTo(x + ox, y + oy);
      context.quadraticCurveTo(
        x + ox + dx * 0.5 - dy / length * bend, y + oy + dy * 0.5 + dx / length * bend,
        x + ox + dx, y + oy + dy);
      context.stroke();
    }
  }

  context.getImageData(0, 0, 1, 1);
  yield "grass: blades";
  const colour = new THREE.CanvasTexture(colourCanvas);
  colour.colorSpace = THREE.SRGBColorSpace;
  // The bump map reads height from brightness: the lighter blades are the top layer.
  const heights = context.getImageData(0, 0, size, size);
  yield "grass: read";
  const normal = new THREE.CanvasTexture(yield* normalCanvasFromHeight(heights, size, 4));
  for (const texture of [colour, normal]) {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
  }
  cachedGrass = { colour, normal };
}

/** The copies of a stroke needed so one starting near an edge also appears across it. */
function offsetsFor(position: number, reach: number, size: number): number[] {
  const offsets = [0];
  if (position < reach) offsets.push(size);
  if (position > size - reach) offsets.push(-size);
  return offsets;
}

function* normalCanvasFromHeight(heights: ImageData, size: number, strength: number): Build<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  const out = context.createImageData(size, size);
  const at = (x: number, y: number) => heights.data[(((y + size) % size) * size + ((x + size) % size)) * 4 + 1] / 255;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const length = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      out.data[i] = (-dx / length * 0.5 + 0.5) * 255;
      out.data[i + 1] = (dy / length * 0.5 + 0.5) * 255;
      out.data[i + 2] = (1 / length * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
    if (y % 16 === 15 && sliceUsed()) yield "grass: normal rows";
  }
  context.putImageData(out, 0, 0);
  return canvas;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => (state = (state * 1664525 + 1013904223) >>> 0) / 4294967296;
}

function hash(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/** Tileable value noise in [0, 1]: the lattice wraps every `period` cells. */
function tileNoise(x: number, y: number, period: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const w = (i: number) => ((i % period) + period) % period;
  const a = hash(w(ix), w(iy)), b = hash(w(ix + 1), w(iy));
  const c = hash(w(ix), w(iy + 1)), d = hash(w(ix + 1), w(iy + 1));
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** The lawn's radius: level, mown grass out to here, with the meadow and then hills beyond. */
export const LAWN_RADIUS = 16;

/** How far the ground runs, in metres: past the distant tree line, into the haze. */
const TERRAIN_RADIUS = 170;

/** Layered value noise in [0, 1]: smooth at large scale with finer detail on top. */
export function fbm(x: number, z: number, seed: number): number {
  let sum = 0, amplitude = 0.5, frequency = 1, total = 0;
  for (let octave = 0; octave < 4; octave++) {
    sum += amplitude * noise3(x * frequency + seed, seed * 0.37 + octave * 5.1, z * frequency);
    total += amplitude;
    amplitude *= 0.5;
    frequency *= 2.03;
  }
  return sum / total;
}

/** The park lake behind the juggler from the Front camera: its middle, and how far it reaches along x and z. */
const LAKE = { x: 4, z: -44, reachX: 23, reachZ: 18 };
/** The height of its water. */
export const LAKE_LEVEL = -0.6;
/** The little round island in it, which the bandstand stands on. */
export const ISLAND = { x: 8, z: -42, radius: 5.6 };

/** How far out from the middle of the lake a point is: 1 at the water's edge, more on land. The island counts as lake. */
export function lakeEdge(x: number, z: number): number {
  const dx = (x - LAKE.x) / LAKE.reachX, dz = (z - LAKE.z) / LAKE.reachZ;
  const angle = Math.atan2(dz, dx);
  return Math.hypot(dx, dz) / (1 + 0.06 * Math.sin(angle * 3 + 1) + 0.045 * Math.sin(angle * 5 + 2));
}

/** The ground at a point that would be `height` metres up, with the lake and its banks cut into it. */
function withLake(x: number, z: number, height: number): number {
  if (Math.abs(x - LAKE.x) > LAKE.reachX * 1.7 || Math.abs(z - LAKE.z) > LAKE.reachZ * 1.7) return height;
  const edge = lakeEdge(x, z);
  if (edge >= 1.5) return height;
  const bank = LAKE_LEVEL + 0.24 + 0.4 * THREE.MathUtils.smoothstep(edge, 1, 1.5);
  const shore = THREE.MathUtils.lerp(bank, height, THREE.MathUtils.smoothstep(edge, 1.1, 1.5));
  const bed = shore - 1.5 * (1 - THREE.MathUtils.smoothstep(edge, 0.88, 1.05));
  const out = Math.hypot(x - ISLAND.x, z - ISLAND.z);
  return Math.max(bed, LAKE_LEVEL - 1.2 + 1.85 * (1 - THREE.MathUtils.smoothstep(out, ISLAND.radius - 1.4, ISLAND.radius + 1.2)));
}

/**
 * The height of the lawn's ground at a point, in metres. Level mown lawn round the juggler,
 * out to LAWN_RADIUS; beyond it a meadow with a gentle swell, which rises from about 40 m out
 * into rolling hills of 3 to 17 m towards the horizon. One smooth surface, so nothing of the
 * landscape sits below the ground.
 */
export function lawnGroundHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const meadow = THREE.MathUtils.smoothstep(r, LAWN_RADIUS, LAWN_RADIUS + 14);
  const hills = THREE.MathUtils.smoothstep(r, 38, 120);
  const swell = (fbm(x * 0.09, z * 0.09, 11) - 0.5) * 2;
  const roll = fbm(x * 0.018, z * 0.018, 23);
  return meadow * swell * 0.45 + hills * (3 + roll * 14);
}

/** The height of the park's ground at a point: the lawn's, with the lake cut into the meadow. */
export function parkGroundHeight(x: number, z: number): number {
  return withLake(x, z, lawnGroundHeight(x, z));
}

type GroundHeight = typeof lawnGroundHeight;

/**
 * The colour the grass texture is tinted at a point: uniform natural park grass with gentle
 * broad sun/soil patches across the whole field, warming slightly toward the outer meadow
 * without an artificial sharp mown-circle edge around the juggler.
 */
function groundTint(x: number, z: number, r: number, out: THREE.Color): void {
  const meadowMix = THREE.MathUtils.smoothstep(r, 12, 34);
  const patch = fbm(x * 0.05, z * 0.05, 5) - 0.5;
  const fleck = noise3(x * 0.65, 3.1, z * 0.65) - 0.5;
  const meadowR = 1.05 + patch * 0.20 + fleck * 0.06;
  const meadowG = 1.00 + patch * 0.12 + fleck * 0.05;
  const meadowB = 0.78 + patch * 0.06;
  const parkR = 0.98 + patch * 0.12 + fleck * 0.05;
  const parkG = 1.01 + patch * 0.10 + fleck * 0.04;
  const parkB = 0.88 + patch * 0.05;
  out.setRGB(
    THREE.MathUtils.lerp(parkR, meadowR, meadowMix),
    THREE.MathUtils.lerp(parkG, meadowG, meadowMix),
    THREE.MathUtils.lerp(parkB, meadowB, meadowMix),
  );
}

/**
 * The ground: one mesh from the juggler's feet to the horizon, in rings that are close
 * together over the lawn (so the mowing stripes hold their shape) and spread out with
 * distance. The grass texture tiles over it, tinted by groundTint.
 */
export function* createTerrain(anisotropy: number, park = false): Build<THREE.Mesh> {
  const groundAt = park ? parkGroundHeight : lawnGroundHeight;
  const radii: number[] = [];
  for (let r = 0; r <= 20 + 1e-6; r += 0.4) radii.push(r);
  let r = 20;
  // The park's stay close together as far as the lake reaches, for a smooth shore.
  while (park && r < 66) radii.push(r += 0.92);
  while (r < TERRAIN_RADIUS) {
    r = Math.min(TERRAIN_RADIUS, r * 1.055 + 0.3);
    radii.push(r);
  }
  const segments = 192;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colours: number[] = [];
  const indices: number[] = [];
  const tint = new THREE.Color();
  for (const radius of radii) {
    if (sliceUsed()) yield "terrain: rings";
    for (let s = 0; s <= segments; s++) {
      const angle = s / segments * Math.PI * 2;
      const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius;
      const height = groundAt(x, z);
      positions.push(x, height, z);
      // The same mapping as a CircleGeometry of the terrain's radius, which is what
      // createGrassMaterial sizes its tiling for.
      uvs.push(x / (2 * TERRAIN_RADIUS) + 0.5, -z / (2 * TERRAIN_RADIUS) + 0.5);
      groundTint(x, z, radius, tint);
      // Bare, damp earth at the water's edge.
      if (park && height < LAKE_LEVEL + 0.2) tint.lerp(COLOUR.setRGB(1.25, 0.72, 0.8), 1 - THREE.MathUtils.smoothstep(height, LAKE_LEVEL + 0.05, LAKE_LEVEL + 0.2));
      colours.push(tint.r, tint.g, tint.b);
    }
  }
  for (let ring = 0; ring < radii.length - 1; ring++) {
    for (let s = 0; s < segments; s++) {
      const a = ring * (segments + 1) + s;
      const b = a + segments + 1;
      // Nothing under the water: the park's reflection is drawn there (see createLake).
      const dry = (i: number) => !park || positions[i * 3 + 1] > LAKE_LEVEL - 0.06;
      if (dry(a) || dry(b) || dry(a + 1)) indices.push(a, a + 1, b);
      if (dry(b) || dry(a + 1) || dry(b + 1)) indices.push(b, a + 1, b + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  geometry.setIndex(indices);
  yield "terrain: geometry";
  geometry.computeVertexNormals();
  // The lawn is level, so its normals are straight up; this also covers the centre, where the
  // first ring's triangles have no area and would leave a dark speck at the juggler's feet.
  const normals = geometry.getAttribute("normal");
  for (let i = 0; i < normals.count; i++) {
    if (Math.hypot(positions[i * 3], positions[i * 3 + 2]) < LAWN_RADIUS - 1) normals.setXYZ(i, 0, 1, 0);
  }
  yield "terrain: normals";
  yield* paintGrassTextures();
  const material = createGrassMaterial(TERRAIN_RADIUS, anisotropy);
  material.vertexColors = true;
  // Cut off exactly at the water, whichever way its triangles run down into the lake.
  if (park) material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vGroundY;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGroundY = position.y;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vGroundY;")
      .replace("#include <map_fragment>", `if (vGroundY < ${(LAKE_LEVEL - 0.005).toFixed(3)}) discard;\n#include <map_fragment>`);
  };
  const ground = new THREE.Mesh(geometry, material);
  ground.name = "terrain";
  ground.receiveShadow = true;
  return ground;
}

/** Where a tree stands: an angle round the juggler (0 is +z, behind the Back camera) and a distance. */
type Zone = {
  from: number;
  to: number;
  near: number;
  far: number;
  /** How close two trees may stand, in metres. */
  spacing: number;
  count: number;
  /** The species planted here, weighted. */
  mix: [Species, number][];
};

type Species = "spruce" | "scots-pine" | "oak" | "beech" | "birch";

/**
 * The scenery round the lawn: woods grouped by species, as they grow - a spruce and Scots
 * pine wood behind the juggler on one side, oak and beech on the other, a birch copse to the
 * side, oak woodland behind the Back camera and a few lone oaks out on the meadow - then a
 * continuous, simpler tree line on the distant hills. The lawn itself
 * is left open: a hedge and a park bench once stood at its edge, and both read as props set
 * down on the grass rather than as part of the park.
 */
export function* createScenery(clear: (x: number, z: number) => boolean = () => true, park = false): Build<{
  group: THREE.Group;
  /** The park's woods across the lake from the juggler, which it reflects. */
  acrossLake: THREE.Mesh[];
  update(seconds: number): void;
}> {
  const groundAt = park ? parkGroundHeight : lawnGroundHeight;
  const scenery = new THREE.Group();
  scenery.name = "scenery";
  const random = seededRandom(7);

  const trunks: THREE.BufferGeometry[] = [];
  const needles: THREE.BufferGeometry[] = [];
  const leaves: THREE.BufferGeometry[] = [];
  const shadows: THREE.BufferGeometry[] = [];
  const placed: { x: number; z: number; r: number }[] = [];
  const plant = (
    species: Species,
    x: number,
    z: number,
    seed: number,
    into = { trunks, needles, leaves },
    addGroundShadow = true,
  ) => {
    const ground = groundAt(x, z) - 0.25;
    const base = new THREE.Vector3(x, ground, z);
    // Everything this tree adds bends with the wind, more the higher up it is (see addWind).
    const lists = [into.trunks, into.needles, into.leaves];
    const before = lists.map(list => list.length);
    let shadowRadius = 3.2;
    if (species === "spruce") {
      const h = 14 + random() * 8;
      shadowRadius = h * 0.24;
      buildConifer(base, h, seed, random, into.trunks, into.needles);
    } else {
      shadowRadius = buildBroadleaf(
        base,
        BROADLEAF[species],
        seed,
        // Numbers of its own, so a change to how a tree grows never moves the others.
        seededRandom(seed * 31 + 5),
        into.trunks,
        species === "scots-pine" ? into.needles : into.leaves,
      );
    }
    if (addGroundShadow) addTreeGroundShadow(shadows, x, z, shadowRadius, groundAt);
    const parts = lists.flatMap((list, index) => list.slice(before[index]));
    let top = base.y + 1;
    for (const part of parts) {
      part.computeBoundingBox();
      top = Math.max(top, part.boundingBox!.max.y);
    }
    for (const part of parts) setSway(part, base.y, top - base.y);
  };
  // A big old spruce at the edge of the wood, its boughs sweeping the ground: something large
  // could hide behind it (see the giant rabbit in parkLife). Its own numbers, so the woods are
  // as they were.
  const [hideX, hideZ] = HIDING_TREE;
  const hideBase = new THREE.Vector3(hideX, groundAt(hideX, hideZ) - 0.25, hideZ);
  const hideParts = [trunks.length, needles.length];
  buildConifer(hideBase, 21, 4242, seededRandom(4242), trunks, needles, 0.03);
  addTreeGroundShadow(shadows, hideX, hideZ, 4.6, groundAt);
  for (const part of [...trunks.slice(hideParts[0]), ...needles.slice(hideParts[1])]) setSway(part, hideBase.y, 21);
  // Room round it, and a clear way out towards the lawn for the rabbit to come by.
  placed.push({ x: hideX, z: hideZ, r: 6 });
  for (let step = 1; step <= 3; step++) placed.push({ x: hideX * (1 - step * 0.12), z: hideZ * (1 - step * 0.12), r: 4.5 });

  const behind = Math.PI;
  const zones: Zone[] = [
    // Behind the juggler from the Front camera: conifers on the left, oak and beech on the right.
    { from: behind - 1.3, to: behind - 0.15, near: 34, far: 82, spacing: 4.2, count: 44,
      mix: [["spruce", 0.7], ["scots-pine", 0.3]] },
    { from: behind + 0.15, to: behind + 1.4, near: 34, far: 82, spacing: 6, count: 30,
      mix: [["oak", 0.5], ["beech", 0.5]] },
    // A birch copse off to one side, and oak woodland behind the Back camera.
    { from: 1.15, to: 1.95, near: 27, far: 46, spacing: 3.2, count: 14, mix: [["birch", 1]] },
    { from: -0.9, to: 0.75, near: 37, far: 84, spacing: 6, count: 30,
      mix: [["oak", 0.6], ["beech", 0.3], ["birch", 0.1]] },
  ];
  yield "scenery: hiding tree";
  for (const [zoneIndex, zone] of zones.entries()) {
    let planted = 0;
    for (let attempt = 0; attempt < zone.count * 60 && planted < zone.count; attempt++) {
      const angle = THREE.MathUtils.lerp(zone.from, zone.to, random());
      // Thicker towards the wood's middle and back, thinning at its front edge.
      const radius = THREE.MathUtils.lerp(zone.near, zone.far, Math.pow(random(), 0.75));
      const x = Math.sin(angle) * radius, z = Math.cos(angle) * radius;
      if (!clear(x, z) || placed.some(p => Math.hypot(p.x - x, p.z - z) < Math.max(zone.spacing, p.r))) continue;
      const species = pick(zone.mix, random());
      placed.push({ x, z, r: zone.spacing });
      plant(species, x, z, (zoneIndex + 1) * 1000 + planted * 101);
      planted += 1;
      yield "scenery: tree";
    }
  }
  // A few lone trees out on the meadow, either side. They are kept apart from the woods, as
  // the only trees inside the sun's real-time shadow box (see LOCATION_LOOKS).
  const loneTrees: [Species, number, number][] = [
    ["oak", Math.PI / 2 + 0.15, 28], ["oak", -Math.PI / 2 - 0.2, 28],
    ["oak", -Math.PI / 2 + 0.35, 31], ["birch", Math.PI / 2 - 0.3, 26],
  ];
  const lone = { trunks: [] as THREE.BufferGeometry[], needles: [] as THREE.BufferGeometry[], leaves: [] as THREE.BufferGeometry[] };
  for (const [index, [species, angle, radius]] of loneTrees.entries()) {
    plant(species, Math.sin(angle) * radius, Math.cos(angle) * radius, 9000 + index * 37, lone, false);
    yield "scenery: lone tree";
  }

  // Low woodland-edge undergrowth & shrubs tucked around the front line of the trees,
  // filling bare gaps between trunks while keeping the central sky valley and footpaths clear.
  const undergrowthFrom = leaves.length;
  addWoodlandUndergrowth(placed, leaves, shadows, random, clear, groundAt);
  for (const part of leaves.slice(undergrowthFrom)) {
    part.computeBoundingBox();
    const minY = part.boundingBox!.min.y;
    const h = Math.max(1, part.boundingBox!.max.y - minY);
    setSway(part, minY, h * 2.2);
  }
  yield "scenery: undergrowth";

  // Rustic weathered timber post-and-rail fencing tracing the woodland borders behind the path.
  const fenceFrom = trunks.length;
  addParkFence(trunks, clear, random, groundAt);
  for (const part of trunks.slice(fenceFrom)) setSway(part, 0, Infinity);
  yield "scenery: fence";

  // The far tree line does not move: it is too far off for a sway to be seen.
  const horizonFrom = [needles.length, leaves.length];
  yield* addHorizonTrees(needles, leaves, random);
  for (const part of [...needles.slice(horizonFrom[0]), ...leaves.slice(horizonFrom[1])]) {
    setSway(part, 0, Infinity);
    if (sliceUsed()) yield "scenery: horizon sway";
  }
  yield "scenery: horizon";

  const wind = { value: 0 };
  const bark = addWind(barkShading(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96 })), wind, "wind-bark");
  const leafTex = getBroadleafTexture();
  const needleTex = getConiferTexture();
  const broadleafMat = addWind(foliageShading(new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
    map: leafTex,
    alphaTest: FOLIAGE_ALPHA_TEST,
    side: THREE.DoubleSide,
  }), 0.2), wind, "wind-broadleaf");
  const coniferMat = addWind(foliageShading(new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
    map: needleTex,
    alphaTest: FOLIAGE_ALPHA_TEST,
    side: THREE.DoubleSide,
  }), 0.06), wind, "wind-conifer");
  const acrossLake: THREE.Mesh[] = [];
  const across = (part: THREE.BufferGeometry) => park && part.getAttribute("position").getZ(0) < -34;
  for (const [parts, material, casts, skipAo] of [
    [trunks.filter(across), bark, false, false],
    [needles.filter(across), coniferMat, false, true],
    [leaves.filter(across), broadleafMat, false, true],
    [trunks.filter(part => !across(part)), bark, false, false],
    [needles.filter(part => !across(part)), coniferMat, false, true],
    [leaves.filter(part => !across(part)), broadleafMat, false, true],
    [lone.trunks, bark, true, false],
    [lone.leaves, broadleafMat, true, true],
  ] as const) {
    if (!parts.length) continue;
    const mesh = new THREE.Mesh(mergeGeometries(parts), material);
    mesh.receiveShadow = true;
    mesh.castShadow = casts;
    if (skipAo) mesh.userData.skipAo = true;
    scenery.add(mesh);
    if (across(parts[0])) acrossLake.push(mesh);
    for (const part of parts) part.dispose();
    yield "scenery: merge";
  }
  if (shadows.length) {
    const shadowMat = new THREE.MeshBasicMaterial({
      map: getTreeShadowTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    const shadowMesh = new THREE.Mesh(mergeGeometries(shadows), shadowMat);
    shadowMesh.name = "tree-ground-shadows";
    shadowMesh.userData.skipAo = true;
    shadowMesh.renderOrder = 1;
    scenery.add(shadowMesh);
    for (const part of shadows) part.dispose();
  }
  return { group: scenery, acrossLake, update: seconds => { wind.value = seconds; } };
}

/**
 * Lights foliage cards as part of a crown. Their normals already point out of it, so a card seen
 * from behind must not have its normal turned round, as a double-sided material does: that lit
 * half the cards as if the sun were behind them. A card seen edge-on is a dark splinter, so it
 * is not drawn.
 */
export function foliageShading<T extends THREE.MeshStandardMaterial>(material: T, edgeOn: number): T {
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <alphatest_fragment>", `#include <alphatest_fragment>
        vec3 cardFacing = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
        if (abs(dot(cardFacing, normalize(vViewPosition))) < ${edgeOn.toFixed(2)}) discard;`)
      .replace("#include <normal_fragment_begin>", `#include <normal_fragment_begin>
        normal = normalize(vNormal);
        nonPerturbedNormal = normal;`)
      // Daylight comes through leaves, so the side away from the sun is green rather than black.
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * vec3(0.2, 0.2, 0.1);`);
  };
  return material;
}

/** Rough, upright-ridged bark, worked out from the position so it needs no texture. It fades out where it would be too fine to draw. */
function barkShading<T extends THREE.MeshStandardMaterial>(material: T): T {
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vBark;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvBark = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vBark;
        float barkHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float barkNoise(vec3 p) {
          vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(barkHash(i), barkHash(i + vec3(1, 0, 0)), f.x), mix(barkHash(i + vec3(0, 1, 0)), barkHash(i + vec3(1, 1, 0)), f.x), f.y),
            mix(mix(barkHash(i + vec3(0, 0, 1)), barkHash(i + vec3(1, 0, 1)), f.x), mix(barkHash(i + vec3(0, 1, 1)), barkHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec3 barkAt = vBark * vec3(16.0, 2.6, 16.0);
        float ridges = barkNoise(barkAt) * 0.65 + barkNoise(barkAt * 2.3) * 0.35;
        float barkFine = 1.0 - smoothstep(0.35, 1.1, length(fwidth(barkAt)));
        diffuseColor.rgb *= mix(1.0, 0.62 + smoothstep(0.2, 0.75, ridges) * 0.55, barkFine);`);
  };
  return material;
}

/**
 * Gives every vertex its share of the wind: 0 at the tree's foot, rising to 1 at its top, so a
 * trunk barely moves and the crown sways. (`height` Infinity: never moves.)
 */
function setSway(geometry: THREE.BufferGeometry, baseY: number, height: number): void {
  const position = geometry.getAttribute("position");
  const sway = new Float32Array(position.count);
  for (let i = 0; i < position.count; i++) sway[i] = THREE.MathUtils.clamp((position.getY(i) - baseY) / height, 0, 1);
  geometry.setAttribute("sway", new THREE.BufferAttribute(sway, 1));
}

/**
 * Bends a material's vertices in the wind: each tree leaning gently to and fro in slow gusts
 * that roll across the woods. Worked out from the scene's time, so a routine plays and exports
 * the same every time.
 */
export function addWind<T extends THREE.MeshStandardMaterial>(material: T, time: { value: number }, cacheKey = "wind"): T {
  const shading = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    shading.call(material, shader, renderer);
    shader.uniforms.windTime = time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float sway;\nuniform float windTime;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        {
          float lean = sway * sway;
          float gust = 0.55 + 0.45 * sin(windTime * 0.29 + position.x * 0.025 - position.z * 0.018);
          float phase = windTime * 1.15 + position.x * 0.09 + position.z * 0.07;
          transformed.x += lean * gust * (0.14 * sin(phase) + 0.04 * sin(phase * 2.7 + 1.3));
          transformed.z += lean * gust * (0.1 * sin(phase * 0.83 + 0.6));
        }`);
  };
  // The patched shader is its own program, not shared with plain materials.
  material.customProgramCacheKey = () => cacheKey;
  return material;
}

/**
 * `mesh` upside down under the lake's surface, as the water shows it. It is lit as the real one
 * is, so its normals are turned back up.
 */
export function mirroredInLake(mesh: THREE.Mesh): THREE.Mesh {
  const source = mesh.material as THREE.MeshStandardMaterial;
  const material = source.clone();
  material.onBeforeCompile = (shader, renderer) => {
    source.onBeforeCompile.call(source, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace("#include <lights_fragment_begin>", `
      normal = normalize((viewMatrix * vec4(inverseTransformDirection(normal, viewMatrix) * vec3(1.0, -1.0, 1.0), 0.0)).xyz);
      #include <lights_fragment_begin>`);
  };
  material.customProgramCacheKey = () => `lake-${source.customProgramCacheKey()}`;
  const mirrored = new THREE.Mesh(mesh.geometry, material);
  mirrored.scale.y = -1;
  mirrored.position.y = 2 * LAKE_LEVEL;
  mirrored.userData.skipAo = true;
  return mirrored;
}

/** Sun direction on the lawn (matches LOCATION_LOOKS.lawn.key.position = [-3, 7, 4]). */
const LAWN_SUN_DIR = new THREE.Vector3(-3, 7, 4).normalize();
/** Horizontal offset per metre of canopy height for baked woodland ground shadows. */
const SHADOW_SHIFT_X = 3 / 7;
const SHADOW_SHIFT_Z = -4 / 7;

/** A foliage pixel with less alpha than this is not drawn. */
const FOLIAGE_ALPHA_TEST = 0.42;

let broadleafTextureCache: THREE.DataTexture | null | undefined;
let coniferTextureCache: THREE.DataTexture | null | undefined;
let treeShadowTextureCache: THREE.CanvasTexture | null | undefined;

/**
 * A canvas as a foliage texture with mipmaps of its own. Averaging alpha thins leaves out with
 * distance until a far tree is bare, so each smaller copy has its alpha raised until as much of
 * it passes the alpha test as does of the original.
 */
function foliageTexture(canvas: HTMLCanvasElement): THREE.DataTexture {
  const size = canvas.width;
  const source = canvas.getContext("2d")!.getImageData(0, 0, size, size).data;
  const base = new Uint8Array(size * size * 4);
  const mean = [0, 0, 0];
  let solid = 0;
  for (let i = 0; i < source.length; i += 4) {
    if (source[i + 3] < 128) continue;
    solid++;
    for (let c = 0; c < 3; c++) mean[c] += source[i + c];
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Rows run from the bottom up in a data texture. Clear pixels take the mean leaf colour,
      // which would otherwise bleed into the leaves' edges as a dark rim.
      const from = ((size - 1 - y) * size + x) * 4, to = (y * size + x) * 4;
      const clear = source[from + 3] === 0;
      for (let c = 0; c < 3; c++) base[to + c] = clear ? mean[c] / Math.max(1, solid) : source[from + c];
      base[to + 3] = source[from + 3];
    }
  }
  const threshold = FOLIAGE_ALPHA_TEST * 255;
  const covered = (data: Uint8Array, scale: number) => {
    let count = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] * scale >= threshold) count++;
    return count / (data.length / 4);
  };
  const wanted = covered(base, 1);
  const mipmaps = [{ data: base, width: size, height: size }];
  for (let w = size / 2; w >= 1; w /= 2) {
    const above = mipmaps[mipmaps.length - 1].data, aboveW = w * 2;
    const data = new Uint8Array(w * w * 4);
    for (let y = 0; y < w; y++) {
      for (let x = 0; x < w; x++) {
        const at = [0, 4, aboveW * 4, aboveW * 4 + 4].map(offset => (y * 2 * aboveW + x * 2) * 4 + offset);
        const alpha = at.reduce((sum, i) => sum + above[i + 3], 0);
        for (let c = 0; c < 3; c++) {
          data[(y * w + x) * 4 + c] = at.reduce((sum, i) => sum + above[i + c] * (alpha ? above[i + 3] / alpha : 0.25), 0);
        }
        data[(y * w + x) * 4 + 3] = alpha / 4;
      }
    }
    let low = 1, high = 8;
    for (let step = 0; step < 10; step++) {
      const middle = (low + high) / 2;
      if (covered(data, middle) < wanted) low = middle;
      else high = middle;
    }
    for (let i = 3; i < data.length; i += 4) data[i] = Math.min(255, data[i] * high);
    mipmaps.push({ data, width: w, height: w });
  }
  const texture = new THREE.DataTexture(base, size, size);
  texture.mipmaps = mipmaps;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Procedural spray of small leaves on forking twigs, for broadleaf crowns. A card is about two
 * metres across, so a leaf is drawn some 9 cm long. Neutral light-olive values let the vertex
 * colours tint oak, beech and birch.
 */
function getBroadleafTexture(): THREE.DataTexture | null {
  if (broadleafTextureCache !== undefined) return broadleafTextureCache;
  if (typeof document === "undefined") return (broadleafTextureCache = null);
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const rand = seededRandom(4109);
  const centre = size / 2;
  ctx.lineCap = "round";

  type Leaf = { x: number; y: number; angle: number; length: number; depth: number };
  const leaves: Leaf[] = [];
  const twig = (x: number, y: number, angle: number, length: number, width: number, forks: number): void => {
    const steps = Math.max(3, Math.round(length / 15));
    for (let i = 1; i <= steps; i++) {
      const nx = x + Math.cos(angle) * length / steps, ny = y + Math.sin(angle) * length / steps;
      ctx.strokeStyle = "rgb(92, 78, 58)";
      ctx.lineWidth = Math.max(1, width * (1 - i / steps * 0.6));
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(nx, ny);
      ctx.stroke();
      x = nx; y = ny;
      angle += (rand() - 0.5) * 0.34;
      for (const side of [-1, 1]) {
        if (rand() < 0.22) continue;
        leaves.push({ x, y, angle: angle + side * (0.5 + rand() * 0.8), length: 20 + rand() * 13, depth: rand() });
      }
      if (forks > 0 && rand() < 0.36) {
        twig(x, y, angle + (rand() < 0.5 ? -1 : 1) * (0.45 + rand() * 0.5), length * (0.4 + rand() * 0.25), width * 0.6, forks - 1);
      }
    }
  };
  const arms = 7;
  for (let i = 0; i < arms; i++) {
    twig(centre, centre, (i + rand() * 0.7) / arms * Math.PI * 2, 120 + rand() * 105, 4, 2);
  }
  // Leaves deeper in the spray are darker and drawn first.
  leaves.sort((a, b) => a.depth - b.depth);
  for (const { x, y, angle, length, depth } of leaves) {
    if (Math.hypot(x - centre, y - centre) > centre - 28) continue;
    const shade = 0.4 + depth * 0.5 + rand() * 0.16;
    const warm = (rand() - 0.5) * 18;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = `rgb(${Math.round((206 + warm) * shade)}, ${Math.round(222 * shade)}, ${Math.round((182 - warm) * shade)})`;
    const half = length * (0.26 + rand() * 0.08);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(length * 0.25, -half * 1.3, length * 0.7, -half, length, 0);
    ctx.bezierCurveTo(length * 0.7, half, length * 0.25, half * 1.3, 0, 0);
    ctx.fill();
    ctx.restore();
  }
  return (broadleafTextureCache = foliageTexture(canvas));
}

/**
 * Procedural pine/spruce bough alpha texture: branching woody twigs bristling with
 * crisp radiating needle sprays. Oriented with the stem at bottom-centre (v = 0) fanning out
 * toward the ragged bough tip (v = 1).
 */
function getConiferTexture(): THREE.DataTexture | null {
  if (coniferTextureCache !== undefined) return coniferTextureCache;
  if (typeof document === "undefined") return (coniferTextureCache = null);
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size * 2;
  canvas.height = size * 2;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.scale(2, 2);

  const rand = seededRandom(8821);
  const drawShoot = (x0: number, y0: number, x1: number, y1: number, width: number, bright: number) => {
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx);
    // Woody shoot spine.
    ctx.strokeStyle = "rgba(68, 52, 36, 0.95)";
    ctx.lineWidth = Math.max(1.5, width * 0.16);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    // Bristling needles along both sides of the shoot.
    const steps = Math.max(10, Math.round(len * 0.8));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const sx = x0 + dx * t;
      const sy = y0 + dy * t;
      const taper = (1 - t * 0.55) * (0.65 + 0.35 * Math.sin(t * Math.PI));
      for (const side of [-1, 1]) {
        const needleLen = width * taper * (0.7 + rand() * 0.5);
        const spread = angle + side * (0.58 + (rand() - 0.5) * 0.32);
        const shade = bright * (0.72 + t * 0.25 + rand() * 0.2);
        const r = Math.min(255, Math.round(168 * shade));
        const g = Math.min(255, Math.round(212 * shade));
        const b = Math.min(255, Math.round(176 * shade));
        ctx.strokeStyle = `rgb(${r},${g},${b})`;
        ctx.lineWidth = 1.5 + rand() * 0.8;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.cos(spread) * needleLen, sy + Math.sin(spread) * needleLen);
        ctx.stroke();
      }
    }
  };

  // Main central bough from base (128, 246) to tip (128, 16) + 5 pairs of feathered lateral shoots.
  const baseX = size * 0.5;
  const baseY = size * 0.95;
  const tipY = size * 0.08;
  drawShoot(baseX, baseY, baseX + (rand() - 0.5) * 8, tipY, 34, 0.95);
  for (let pair = 0; pair < 5; pair++) {
    const t = 0.16 + pair * 0.155;
    const py = THREE.MathUtils.lerp(baseY, tipY, t);
    const reach = (1 - t * 0.65) * 96;
    for (const side of [-1, 1]) {
      const endX = baseX + side * reach * (0.85 + rand() * 0.25);
      const endY = py - reach * (0.48 + rand() * 0.2);
      drawShoot(baseX, py, endX, endY, 26 * (1 - t * 0.4), 0.85 + t * 0.25);
      // Secondary twiglet for fuller organic bough width.
      const mx = THREE.MathUtils.lerp(baseX, endX, 0.55);
      const my = THREE.MathUtils.lerp(py, endY, 0.55);
      drawShoot(mx, my, mx + side * reach * 0.34, my - reach * 0.32, 18, 1.05);
    }
  }

  return (coniferTextureCache = foliageTexture(canvas));
}

/** Soft radial ground-shadow texture painted once and shared across all woodland trees. */
function getTreeShadowTexture(): THREE.CanvasTexture | null {
  if (treeShadowTextureCache !== undefined) return treeShadowTextureCache;
  if (typeof document === "undefined") return (treeShadowTextureCache = null);
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, "rgba(12, 26, 14, 0.30)");
  grad.addColorStop(0.45, "rgba(12, 26, 14, 0.19)");
  grad.addColorStop(0.78, "rgba(12, 26, 14, 0.06)");
  grad.addColorStop(1.0, "rgba(12, 26, 14, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return (treeShadowTextureCache = texture);
}

/**
 * Projects a soft, terrain-hugging directional shadow patch underneath a woodland tree.
 * All woodland shadows merge into one single draw call so the whole forest feels grounded
 * without expanding the sun's real-time shadow map.
 */
function addTreeGroundShadow(shadows: THREE.BufferGeometry[], x: number, z: number, radius: number, groundAt: GroundHeight): void {
  const cx = x + radius * 0.55 * SHADOW_SHIFT_X;
  const cz = z + radius * 0.55 * SHADOW_SHIFT_Z;
  const rx = radius * 1.15;
  const rz = radius * 1.28;
  const segs = 16;
  const positions: number[] = [];
  const uvs: number[] = [];
  const cy = groundAt(cx, cz) + 0.035;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const x0 = cx + Math.cos(a0) * rx, z0 = cz + Math.sin(a0) * rz;
    const x1 = cx + Math.cos(a1) * rx, z1 = cz + Math.sin(a1) * rz;
    positions.push(
      cx, cy, cz,
      x1, groundAt(x1, z1) + 0.035, z1,
      x0, groundAt(x0, z0) + 0.035, z0,
    );
    uvs.push(
      0.5, 0.5,
      0.5 + Math.cos(a1) * 0.5, 0.5 + Math.sin(a1) * 0.5,
      0.5 + Math.cos(a0) * 0.5, 0.5 + Math.sin(a0) * 0.5,
    );
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  shadows.push(geometry);
}

/**
 * Adds low organic shrubs and bracken clusters along the front edge of the woods so the
 * woodland floor reads as real layered undergrowth rather than bare trunks on mown grass.
 * Merged into `leaves` (zero extra draw calls).
 */
function addWoodlandUndergrowth(
  placedTrees: readonly { x: number; z: number; r: number }[],
  leaves: THREE.BufferGeometry[],
  shadows: THREE.BufferGeometry[],
  random: () => number,
  clear: (x: number, z: number) => boolean,
  groundAt: GroundHeight,
): void {
  const behind = Math.PI;
  // Place shrubs tucked near the front-edge woodland trees (r between 26 and 56 m),
  // strictly outside the open central valley behind the juggler.
  const edgeTrees = placedTrees.filter(tree => {
    const r = Math.hypot(tree.x, tree.z);
    if (r < 25 || r > 58) return false;
    const angle = ((Math.atan2(tree.x, tree.z) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    return Math.abs(angle - behind) > 0.20;
  });

  let added = 0;
  for (let i = 0; i < edgeTrees.length && added < 44; i++) {
    const tree = edgeTrees[i];
    // 1–2 shrubs nestled around the base/flank of every second woodland-edge tree.
    const count = random() < 0.65 ? 1 : 2;
    for (let k = 0; k < count && added < 44; k++) {
      const a = random() * Math.PI * 2;
      const dist = 1.6 + random() * 2.8;
      const x = tree.x + Math.cos(a) * dist;
      const z = tree.z + Math.sin(a) * dist;
      if (Math.hypot(x, z) < 23 || !clear(x, z)) continue;

      const ground = groundAt(x, z) - 0.12;
      const bushH = 1.15 + random() * 1.15;
      const bushW = bushH * (1.25 + random() * 0.45);
      const centre = new THREE.Vector3(x, ground + bushH * 0.52, z);
      const shadeVariant = random();
      const leaf: [number, number, number] = [0.15 + shadeVariant * 0.07, 0.25 + shadeVariant * 0.08, 0.075 + shadeVariant * 0.03];
      const cards = new FoliageCards();
      const crown = { centre, radius: bushW * 0.5, halfHeight: bushH * 0.5 };
      for (let c = 0; c < 4; c++) {
        const at = centre.clone().add(new THREE.Vector3((random() - 0.5) * bushW * 0.6, (random() - 0.6) * bushH * 0.3, (random() - 0.5) * bushW * 0.6));
        leafClump(cards, { centre: at, radius: bushH * (0.42 + random() * 0.16), flatten: 0.85, cards: 9 }, crown, leaf, random);
      }
      leaves.push(cards.geometry());
      addTreeGroundShadow(shadows, x, z, bushW * 0.55, groundAt);
      added++;
    }
  }
}

/**
 * Adds natural stretches of rustic weathered two-rail timber park fencing along the left and
 * right woodland borders behind the gravel footpath. Conforms to terrain height, skips any
 * footpath crossings cleanly, and merges into `trunks` with zero wind sway (0 extra draw calls).
 */
function addParkFence(
  trunks: THREE.BufferGeometry[],
  clear: (x: number, z: number) => boolean,
  random: () => number,
  groundAt: GroundHeight,
): void {
  const runs: [number, number][][] = [
    // Left woodland border behind the rear gravel path (from Front camera).
    [[-38, -32.5], [-28, -27.2], [-18.5, -24.2], [-11.5, -23.0]],
    // Right woodland border behind the rear gravel path (from Front camera).
    [[11.0, -23.0], [18.5, -24.2], [28.0, -27.2], [37.5, -33.5]],
    // Short rustic stretch along the birch-copse edge off to the right.
    [[23.5, 4.5], [25.5, 11.5], [29.5, 18.5]],
  ];

  const postHeight = 1.08;
  const railHeights = [0.44, 0.86];
  const spacing = 2.65;

  const paintTimber = (geometry: THREE.BufferGeometry, seedVal: number) => {
    const tone = 0.84 + seedVal * 0.28;
    paint(geometry, (p, out) => {
      const grain = (noise3(p.x * 5, p.y * 12, p.z * 5) - 0.5) * 0.14;
      // Weathered silver-brown oak timber.
      out.setRGB(0.32 + grain, 0.27 + grain * 0.9, 0.21 + grain * 0.7).multiplyScalar(tone);
    });
  };

  for (const [runIdx, controlPts] of runs.entries()) {
    const curve = new THREE.CatmullRomCurve3(controlPts.map(([x, z]) => new THREE.Vector3(x, 0, z)));
    const count = Math.max(2, Math.round(curve.getLength() / spacing));
    const posts: (THREE.Vector3 | null)[] = [];

    for (let i = 0; i <= count; i++) {
      const pt = curve.getPoint(i / count);
      if (!clear(pt.x, pt.z)) {
        posts.push(null);
        continue;
      }
      const y = groundAt(pt.x, pt.z);
      posts.push(new THREE.Vector3(pt.x, y, pt.z));

      const post = new THREE.BoxGeometry(0.11, postHeight + 0.18, 0.11);
      post.translate(0, (postHeight - 0.18) * 0.5, 0);
      // Slight rustic irregularity so posts look hand-set in soil rather than CAD-perfect.
      post.rotateX((random() - 0.5) * 0.04);
      post.rotateZ((random() - 0.5) * 0.04);
      post.rotateY(random() * 0.25);
      post.translate(pt.x, y, pt.z);
      paintTimber(post, random());
      trunks.push(tidy(post));
    }

    for (let i = 0; i < posts.length - 1; i++) {
      const a = posts[i];
      const b = posts[i + 1];
      if (!a || !b) continue;
      const delta = b.clone().sub(a);
      const len = delta.length();
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const yaw = Math.atan2(delta.x, delta.z);
      const slopePitch = -Math.atan2(delta.y, Math.hypot(delta.x, delta.z));

      for (const rh of railHeights) {
        const rail = new THREE.BoxGeometry(0.055, 0.10, len + 0.04);
        rail.rotateX(slopePitch);
        rail.rotateY(yaw);
        rail.translate(mid.x, mid.y + rh, mid.z);
        paintTimber(rail, (runIdx * 13 + i) % 7 / 7);
        trunks.push(tidy(rail));
      }
    }
  }
}

/** One species from a weighted mix, given a random number in [0, 1). */
function pick(mix: [Species, number][], roll: number): Species {
  const total = mix.reduce((sum, [, weight]) => sum + weight, 0);
  let left = roll * total;
  for (const [species, weight] of mix) {
    left -= weight;
    if (left < 0) return species;
  }
  return mix[mix.length - 1][0];
}

/**
 * The distant tree line: two staggered rows of foliage cards along the far hills, a few to each tree,
 * as a soft woodland ridge fading into the horizon haze.
 */
export function* addHorizonTrees(needles: THREE.BufferGeometry[], leaves: THREE.BufferGeometry[], random: () => number): Build<void> {
  const conifersFrom = Math.PI - 1.4, conifersTo = Math.PI - 0.1;
  // Copses standing out in front on the slopes, then two unbroken rows behind, so the far woods
  // have near and far parts and a skyline that rises and falls.
  for (const [row, ringRadius] of [[2, 102], [0, 122], [1, 136]] as const) {
    const count = Math.round(Math.PI * 2 * ringRadius / 4.0);
    for (let i = 0; i < count; i++) {
      const angle = (i + (row ? 0.5 : 0) + (random() - 0.5) * 0.6) / count * Math.PI * 2;
      const stand = fbm(Math.sin(angle) * 4.5 + row * 9, Math.cos(angle) * 4.5, 61);
      if (row === 2 && stand < 0.52) continue;
      const radius = ringRadius + (random() - 0.5) * (row === 2 ? 16 : 8);
      const x = Math.sin(angle) * radius, z = Math.cos(angle) * radius;
      const ground = lawnGroundHeight(x, z) - 0.5;
      const wrapped = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      const conifer = wrapped > conifersFrom && wrapped < conifersTo ? random() < 0.82 : random() < 0.14;
      const height = (9 + random() * 8) * (0.65 + stand * 0.8);
      const shade = (row === 2 ? 0.62 : 0.72) + random() * 0.5;
      const width = conifer ? height * (0.55 + random() * 0.16) : height * (0.88 + random() * 0.28);
      const centerY = ground + height * (conifer ? 0.5 : 0.54);
      const yaw = random() * Math.PI;
      const baseRgb: [number, number, number] = conifer ? [0.10, 0.21, 0.11] : [0.17, 0.27, 0.10];
      if (!conifer) {
        // A heap of small sprays, so the far woods have a lumpy top rather than one big leaf each.
        const cards = new FoliageCards();
        const centre = new THREE.Vector3(x, ground + height * 0.5, z);
        const inward = new THREE.Vector3(-x, 0, -z).normalize();
        for (let c = 0; c < 9; c++) {
          const across = (c % 3 - 1 + (random() - 0.5) * 0.7) * width * 0.3;
          const up = (Math.floor(c / 3) - 1 + (random() - 0.5) * 0.5) * height * 0.3;
          const size = height * (0.42 + random() * 0.16);
          const at = new THREE.Vector3(centre.x + inward.z * across, centre.y + up, centre.z - inward.x * across);
          // Each a step in front of the last: all in one plane, they flickered through each other as the camera moved.
          at.addScaledVector(inward, c * 0.12);
          cards.add(at, inward, random() * Math.PI * 2, size, size, (p, normal, colour) => {
            normal.set(inward.x * 0.3, 0.82, inward.z * 0.3).normalize();
            const high = THREE.MathUtils.clamp((p.y - ground) / height, 0, 1);
            colour.setRGB(baseRgb[0], baseRgb[1], baseRgb[2]).multiplyScalar(shade * (0.3 + high * 1.05));
          });
        }
        leaves.push(cards.geometry());
      } else for (const cross of [0, Math.PI / 2]) {
        const card = new THREE.PlaneGeometry(width, height);
        card.rotateY(yaw + cross);
        card.translate(x, centerY, z);
        // Aim normals gently upward so distant trees catch uniform sky light without flat seams.
        const nAttr = card.getAttribute("normal");
        for (let k = 0; k < nAttr.count; k++) nAttr.setXYZ(k, 0, 0.82, 0.57);
        paint(card, (p, colour) => {
          const up = THREE.MathUtils.clamp((p.y - ground) / height, 0, 1);
          colour.setRGB(baseRgb[0], baseRgb[1], baseRgb[2]).multiplyScalar(shade * (0.3 + up * 1.05));
        });
        needles.push(tidy(card, true));
      }
      if (sliceUsed()) yield "horizon: tree";
    }
  }
}

const COLOUR = new THREE.Color();

/** Paints every vertex of a geometry, from a function of its position. */
function paint(geometry: THREE.BufferGeometry, colourAt: (p: THREE.Vector3, out: THREE.Color) => void): void {
  const position = geometry.getAttribute("position");
  const colours = new Float32Array(position.count * 3);
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    colourAt(p, COLOUR);
    colours[i * 3] = COLOUR.r; colours[i * 3 + 1] = COLOUR.g; colours[i * 3 + 2] = COLOUR.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
}

/** Only what mergeGeometries needs: position, normal, colour, sway (plus uv for foliage cards). */
function tidy(geometry: THREE.BufferGeometry, keepUv = false): THREE.BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  if (flat !== geometry) geometry.dispose();
  for (const name of Object.keys(flat.attributes)) {
    if (name !== "position" && name !== "normal" && name !== "color" && name !== "sway" && !(keepUv && name === "uv")) {
      flat.deleteAttribute(name);
    }
  }
  return flat;
}

/**
 * A tapering trunk with a subtle root flare at the foot and a gentle lean. `bark` picks its colour:
 * brown, the smooth warm grey of a beech, the white of a birch with dark lenticels, or a Scots pine's orange-brown.
 */
function trunk(base: THREE.Vector3, height: number, radius: number, lean: THREE.Vector3, tone: number,
  bark: Bark = "brown"): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(radius * 0.36, radius, height, 12, 12, true);
  geometry.translate(0, height / 2, 0);
  // Roots spread at the foot, a gentle lean toward the top, and nothing quite round or straight.
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const t = THREE.MathUtils.clamp(y / height, 0, 1);
    const angle = Math.atan2(z, x);
    const foot = Math.pow(Math.max(0, 1 - y / (radius * 4.5)), 2);
    const swell = 1 + foot * (0.6 + 0.3 * Math.cos(angle * 5 + base.x)) + 0.07 * Math.sin(angle * 2 + y * 0.8 + base.z);
    const sweep = Math.sin(t * Math.PI * 1.6 + base.x) * radius * 0.35 * t;
    position.setX(i, x * swell + lean.x * t * t + sweep);
    position.setZ(i, z * swell + lean.z * t * t - sweep * 0.6);
  }
  geometry.translate(base.x, base.y, base.z);
  geometry.computeVertexNormals();
  paint(geometry, (p, out) => {
    const streak = noise3(p.x * 9, p.y * 1.5, p.z * 9);
    if (bark === "birch") {
      // White bark, broken by dark horizontal marks and darker, fissured towards the foot.
      const mark = noise3(p.x * 6, p.y * 14, p.z * 6) > 0.72 ? 0.25 : 1;
      const foot = THREE.MathUtils.clamp((p.y - base.y) / 1.2, 0.35, 1);
      out.setRGB(0.86, 0.85, 0.8).multiplyScalar(mark * foot * (0.9 + streak * 0.15));
    } else if (bark === "grey") {
      out.setRGB(0.23 + streak * 0.07, 0.185 + streak * 0.055, 0.135 + streak * 0.04).multiplyScalar(tone);
    } else if (bark === "pine") {
      // A Scots pine is grey-brown low down and orange where the bark thins higher up.
      const up = THREE.MathUtils.clamp((p.y - base.y) / height, 0, 1);
      out.setRGB(0.24 + up * 0.28, 0.16 + up * 0.1, 0.1 + up * 0.03).multiplyScalar(tone * (0.9 + streak * 0.2));
    } else {
      out.setRGB(0.18 + streak * 0.07, 0.13 + streak * 0.04, 0.09 + streak * 0.03).multiplyScalar(tone);
    }
  });
  return tidy(geometry);
}

type Bark = "brown" | "grey" | "birch" | "pine";

/** Where the big spruce that hides the giant rabbit stands: well out in the wood, off to the left side from the Front camera. */
export const HIDING_TREE: readonly [number, number] = [-46, -40];

/**
 * Sets each vertex's normal to point radially outward from `crownCentre` (blended slightly
 * upward) so layered leaf cards catch sunlight smoothly as one volumetric tree canopy while
 * keeping crisp, jagged leaf silhouettes.
 */
function applyRadialCrownNormals(geometry: THREE.BufferGeometry, crownCentre: THREE.Vector3): void {
  const pos = geometry.getAttribute("position");
  const norm = geometry.getAttribute("normal");
  const dir = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    dir.fromBufferAttribute(pos, i).sub(crownCentre);
    if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
    else dir.normalize();
    dir.y += 0.32;
    dir.normalize();
    norm.setXYZ(i, dir.x, dir.y, dir.z);
  }
}

/**
 * A spruce built from layered whorls of radiating, drooping needle-bough frond cards.
 * Gives feathery conifer silhouettes and open sky gaps at a fraction of the triangles of cones.
 */
function buildConifer(base: THREE.Vector3, height: number, seed: number, random: () => number,
  trunks: THREE.BufferGeometry[], foliage: THREE.BufferGeometry[], lowestBough?: number): void {
  const lean = new THREE.Vector3((random() - 0.5) * 0.25, 0, (random() - 0.5) * 0.25);
  trunks.push(trunk(base, height * 0.88, height * 0.017, lean, 0.85 + random() * 0.2));
  const maxWidth = height * (0.22 + random() * 0.05);
  const whorls = 19 + Math.floor(random() * 4);
  const firstWhorl = height * (lowestBough ?? 0.12 + random() * 0.08);
  const hue = random();
  const baseR = 0.085 + hue * 0.035;
  const baseG = 0.155 + hue * 0.035;
  const baseB = 0.075 + hue * 0.015;
  const crownCentre = new THREE.Vector3(base.x + lean.x * 0.5, base.y + height * 0.55, base.z + lean.z * 0.5);

  for (let w = 0; w < whorls; w++) {
    const along = w / (whorls - 1);
    // Taper bough length steeply toward the spire tip, fuller near the bottom.
    const boughLen = maxWidth * Math.pow(1 - along * 0.84, 0.86) * (0.9 + random() * 0.22);
    const boughW = boughLen * (0.82 + random() * 0.2);
    const y = THREE.MathUtils.lerp(firstWhorl, height * 0.94, along);
    const bend = lean.clone().multiplyScalar((y / (height * 0.88)) ** 2);
    const boughsInWhorl = along > 0.80 ? 5 : 7 + (w % 2);
    const whorlYaw = random() * Math.PI * 2;
    // Alternate boughs hang lower, so the tree is not see-through from the side.
    const droop = (w % 2 ? 0.85 : 0.5) - along * 0.1;

    for (let b = 0; b < boughsInWhorl; b++) {
      const yaw = whorlYaw + (b / boughsInWhorl) * Math.PI * 2 + (random() - 0.5) * 0.35;
      // 2-segment curved frond card: stem attaches at trunk (v=0) and sweeps outward + downward.
      const frond = new THREE.PlaneGeometry(boughW, boughLen, 1, 2);
      frond.translate(0, boughLen * 0.45, 0);
      const pos = frond.getAttribute("position");
      for (let i = 0; i < pos.count; i++) {
        const px = pos.getX(i), py = pos.getY(i);
        const frac = THREE.MathUtils.clamp(py / Math.max(boughLen, 0.01), 0, 1);
        // Arch gently downward along the bough, then curl slightly up at the tip like a real spruce.
        const archZ = -Math.sin(frac * Math.PI) * boughLen * 0.16 + Math.pow(frac, 2.2) * boughLen * 0.08;
        pos.setXYZ(i, px, py, archZ);
      }
      // Pitch outward from trunk (+Y -> horizontal+drooping) and roll slightly so fronds read from side & front.
      frond.rotateX(Math.PI / 2 + droop + (random() - 0.5) * 0.16);
      frond.rotateZ((random() - 0.5) * 0.42);
      frond.rotateY(yaw);
      frond.translate(base.x + bend.x, base.y + y, base.z + bend.z);
      applyRadialCrownNormals(frond, new THREE.Vector3(crownCentre.x, base.y + y - boughLen * 0.7, crownCentre.z));

      const boughTint = 0.88 + random() * 0.22;
      paint(frond, (p, out) => {
        const distOut = Math.hypot(p.x - base.x - bend.x, p.z - base.z - bend.z) / Math.max(boughLen, 0.01);
        const sun = Math.max(0, (p.x - base.x) * LAWN_SUN_DIR.x + (p.z - base.z) * LAWN_SUN_DIR.z) / Math.max(maxWidth, 1);
        const light = (0.42 + along * 0.14 + distOut * 0.5 + sun * 0.1) * boughTint;
        out.setRGB(baseR, baseG, baseB).multiplyScalar(light);
      });
      foliage.push(tidy(frond, true));
    }
  }

  // Pointed spire tuft at the very top of the spruce.
  const spireH = Math.max(1.1, height * 0.14);
  const spireW = spireH * 0.62;
  const topBend = lean.clone();
  for (const cross of [0, Math.PI / 2]) {
    const tip = new THREE.PlaneGeometry(spireW, spireH);
    tip.rotateY(seed + cross);
    tip.translate(base.x + topBend.x, base.y + height - spireH * 0.35, base.z + topBend.z);
    applyRadialCrownNormals(tip, crownCentre);
    paint(tip, (_p, out) => out.setRGB(baseR, baseG, baseB).multiplyScalar(1.02));
    foliage.push(tidy(tip, true));
  }
}

/** Foliage cards gathered into one geometry: a tree has well over a hundred, too many to make one by one. */
class FoliageCards {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly colour: number[] = [];
  private readonly uv: number[] = [];

  /** Adds a card facing `facing`, its corners given their normal and colour by `shade`. */
  add(centre: THREE.Vector3, facing: THREE.Vector3, roll: number, width: number, height: number,
    shade: (p: THREE.Vector3, normal: THREE.Vector3, colour: THREE.Color) => void): void {
    const across = new THREE.Vector3(0, 1, 0).cross(facing);
    if (across.lengthSq() < 1e-4) across.set(1, 0, 0);
    across.normalize().applyAxisAngle(facing, roll);
    const up = facing.clone().cross(across).normalize();
    const p = new THREE.Vector3(), normal = new THREE.Vector3(), colour = new THREE.Color();
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
      p.copy(centre).addScaledVector(across, (u - 0.5) * width).addScaledVector(up, (v - 0.5) * height);
      shade(p, normal, colour);
      this.position.push(p.x, p.y, p.z);
      this.normal.push(normal.x, normal.y, normal.z);
      this.colour.push(colour.r, colour.g, colour.b);
      this.uv.push(u, v);
    }
  }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.colour, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    return geometry;
  }
}

/** A lump of a crown or bush: where it is and how big. */
export type LeafLump = { centre: THREE.Vector3; radius: number };

/**
 * Leaves over the outside of a plant made of `lumps`, for crowns and bushes away from the lawn's own
 * trees: pale, so a material or instance colour gives them their green. Drawn with leafMaterial, over
 * a dark, solid core so no light shows through the middle.
 */
export function leafyLumps(lumps: readonly LeafLump[], cards: number, random: () => number): THREE.BufferGeometry {
  const box = new THREE.Box3();
  for (const { centre, radius } of lumps) box.expandByPoint(centre.clone().addScalar(radius)).expandByPoint(centre.clone().addScalar(-radius));
  const size = box.getSize(new THREE.Vector3());
  const crown = { centre: box.getCenter(new THREE.Vector3()), radius: Math.max(size.x, size.z) / 2, halfHeight: size.y / 2 };
  const into = new FoliageCards();
  for (const { centre, radius } of lumps) leafClump(into, { centre, radius, flatten: 0.9, cards }, crown, [1.7, 1.7, 1.7], random);
  return into.geometry();
}

/** A conifer's drooping boughs in tiers round its stem, about 1.6 m tall at scale 1, for coniferMaterial. */
export function coniferBoughs(random: () => number): THREE.BufferGeometry {
  const position: number[] = [], normal: number[] = [], colour: number[] = [], uv: number[] = [];
  for (const [y, reach, count] of [[0.45, 0.85, 7], [0.75, 0.72, 7], [1.02, 0.56, 6], [1.27, 0.4, 5], [1.48, 0.24, 4]]) {
    const turn = random() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const angle = turn + (i + random() * 0.4) / count * Math.PI * 2;
      const out = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
      const side = new THREE.Vector3(-out.z, 0, out.x);
      const length = reach * (0.85 + random() * 0.3), wide = length * 0.62;
      for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
        const p = out.clone().multiplyScalar(v * length).addScaledVector(side, (u - 0.5) * 2 * wide);
        position.push(p.x, y + 0.16 - v * reach * 0.75 - Math.abs(u - 0.5) * 0.1, p.z);
        const n = out.clone().setY(0.75).normalize();
        normal.push(n.x, n.y, n.z);
        const shade = (0.75 + v * 0.65) * (0.7 + y * 0.35);
        colour.push(shade, shade, shade);
        uv.push(u, v);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colour, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return geometry;
}

/** The leaves' own material, still (no wind). `kind` picks the spray of leaves or the needled bough. */
export function leafMaterial(kind: "broadleaf" | "conifer", colour = 0xffffff): THREE.MeshStandardMaterial {
  const edgeOn = kind === "conifer" ? 0.06 : 0.2;
  const material = foliageShading(new THREE.MeshStandardMaterial({
    color: colour,
    vertexColors: true,
    roughness: 0.88,
    map: kind === "conifer" ? getConiferTexture() : getBroadleafTexture(),
    alphaTest: FOLIAGE_ALPHA_TEST,
    side: THREE.DoubleSide,
  }), edgeOn);
  material.customProgramCacheKey = () => `still-leaves-${edgeOn}`;
  return material;
}

/** Point `i` of `count` spread evenly over a unit sphere. */
function spherePoint(i: number, count: number, turn: number): THREE.Vector3 {
  const y = 1 - (i + 0.5) / count * 2;
  const r = Math.sqrt(1 - y * y), angle = i * 2.399963 + turn;
  return new THREE.Vector3(Math.cos(angle) * r, y, Math.sin(angle) * r);
}

/** One clump of leaves: cards over the surface of a ball, so it is lit as a ball and has no gaps through it. */
type LeafClump = { centre: THREE.Vector3; radius: number; flatten: number; cards: number };

/** Leafs a clump. `crown` is the whole tree's, which shades the clump by where in it the clump sits. */
function leafClump(into: FoliageCards, clump: LeafClump, crown: { centre: THREE.Vector3; radius: number; halfHeight: number },
  leaf: readonly [number, number, number], random: () => number): void {
  const turn = random() * Math.PI * 2;
  const tone = 0.9 + random() * 0.2;
  const inCrown = (p: THREE.Vector3) => Math.hypot(
    (p.x - crown.centre.x) / crown.radius, (p.y - crown.centre.y) / crown.halfHeight, (p.z - crown.centre.z) / crown.radius);
  for (let i = 0; i < clump.cards; i++) {
    const out = spherePoint(i, clump.cards, turn);
    const centre = clump.centre.clone().add(new THREE.Vector3(out.x, out.y * clump.flatten, out.z)
      .multiplyScalar(clump.radius * (0.45 + random() * 0.65)));
    // Nothing is seen of a card deep inside the crown.
    if (inCrown(centre) < 0.42) continue;
    const facing = out.clone().add(new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(1.5)).normalize();
    const size = clump.radius * (1 + random() * 0.45);
    const cardTone = tone * (0.84 + random() * 0.32);
    into.add(centre, facing, random() * Math.PI * 2, size, size, (p, normal, colour) => {
      const fromClump = p.clone().sub(clump.centre).divideScalar(clump.radius);
      const fromCrown = p.clone().sub(crown.centre).divide(new THREE.Vector3(crown.radius, crown.halfHeight, crown.radius));
      normal.copy(fromClump).multiplyScalar(0.45).addScaledVector(fromCrown, 0.4).addScaledVector(facing, 0.3);
      normal.y += 0.35;
      normal.normalize();
      // Less sky reaches the underside of a clump, the foot of the crown and the leaves within it.
      const open = 0.46 + 0.26 * THREE.MathUtils.clamp(fromClump.y * 0.5 + 0.5, 0, 1)
        + 0.24 * THREE.MathUtils.clamp(fromCrown.y * 0.5 + 0.5, 0, 1)
        + 0.24 * THREE.MathUtils.clamp(fromCrown.length(), 0, 1);
      colour.setRGB(leaf[0], leaf[1], leaf[2]).multiplyScalar(open * cardTone);
    });
  }
}

/** A tapering, curved limb from one point to another, bowed towards `via`. */
function limb(from: THREE.Vector3, via: THREE.Vector3, to: THREE.Vector3, radius: number, rgb: readonly [number, number, number]): THREE.BufferGeometry {
  const segments = 5, sides = 6;
  const geometry = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(from, via, to), segments, radius, sides, false);
  const curve = geometry.parameters.path;
  const position = geometry.getAttribute("position");
  const p = new THREE.Vector3();
  for (let ring = 0; ring <= segments; ring++) {
    const centre = curve.getPointAt(ring / segments);
    for (let side = 0; side <= sides; side++) {
      const i = ring * (sides + 1) + side;
      p.fromBufferAttribute(position, i).sub(centre).multiplyScalar(1 - 0.72 * ring / segments).add(centre);
      position.setXYZ(i, p.x, p.y, p.z);
    }
  }
  paint(geometry, (_p, out) => out.setRGB(rgb[0], rgb[1], rgb[2]));
  return tidy(geometry);
}

/** How one kind of broadleaf or flat-crowned pine tree grows: its proportions, leaves and bark. */
type BroadleafSpecies = {
  /** Overall height range, in metres. */
  height: [number, number];
  /** Clear trunk below the crown, as a fraction of the height. */
  trunk: [number, number];
  trunkRadius: number;
  /** The crown's radius, as a fraction of the height. */
  crown: [number, number];
  /** Clumps of leaves round the crown, and how big each is beside it. */
  clumps: [number, number];
  clumpSize: number;
  cardsPerClump: number;
  /** Vertical squash of a clump. */
  flatten: number;
  leaf: [number, number, number];
  bark: Bark;
};

/** The broadleaf trees and Scots pines. Vertex colours multiply the neutral leaf texture. */
const BROADLEAF: Record<Exclude<Species, "spruce">, BroadleafSpecies> = {
  "oak": {
    height: [11, 16], trunk: [0.2, 0.26], trunkRadius: 0.034, crown: [0.35, 0.43],
    clumps: [15, 19], clumpSize: 0.31, cardsPerClump: 21, flatten: 0.6,
    leaf: [0.2, 0.31, 0.085], bark: "brown",
  },
  "beech": {
    height: [13.5, 19], trunk: [0.2, 0.27], trunkRadius: 0.027, crown: [0.27, 0.33],
    clumps: [17, 21], clumpSize: 0.33, cardsPerClump: 18, flatten: 0.66,
    leaf: [0.24, 0.37, 0.1], bark: "grey",
  },
  "birch": {
    height: [12, 17], trunk: [0.24, 0.32], trunkRadius: 0.014, crown: [0.18, 0.23],
    clumps: [14, 18], clumpSize: 0.4, cardsPerClump: 13, flatten: 0.95,
    leaf: [0.3, 0.41, 0.13], bark: "birch",
  },
  "scots-pine": {
    height: [16, 22], trunk: [0.55, 0.64], trunkRadius: 0.02, crown: [0.2, 0.27],
    clumps: [9, 12], clumpSize: 0.42, cardsPerClump: 18, flatten: 0.55,
    leaf: [0.13, 0.205, 0.1], bark: "pine",
  },
};

const LIMB_COLOUR: Record<Bark, readonly [number, number, number]> = {
  brown: [0.17, 0.13, 0.09], grey: [0.23, 0.185, 0.135], birch: [0.55, 0.53, 0.48], pine: [0.4, 0.22, 0.11],
};

/**
 * A broadleaf (or Scots pine) tree: a trunk running up into the crown, limbs reaching to its
 * clumps of leaves. A broadleaf's clumps stand apart in layers, with sky and limbs showing between.
 * Returns an estimated canopy radius for grounding shadow placement.
 */
function buildBroadleaf(base: THREE.Vector3, kind: BroadleafSpecies, seed: number, random: () => number,
  trunks: THREE.BufferGeometry[], foliage: THREE.BufferGeometry[]): number {
  const between = ([low, high]: [number, number]) => low + random() * (high - low);
  // What makes this tree its own: size, spread, lean, how low its crown hangs, its lopsidedness and
  // its green.
  const own = seededRandom(seed * 7919 + 17);
  const vary = (low: number, high: number) => low + own() * (high - low);
  const height = between(kind.height) * vary(0.74, 1.2);
  const lean = new THREE.Vector3((random() - 0.5) * 0.9, 0, (random() - 0.5) * 0.9).multiplyScalar(vary(0.6, 2.8));
  const trunkHeight = height * between(kind.trunk) * (kind.bark === "pine" ? 1 : vary(0.45, 1.15));
  const halfHeight = (height - trunkHeight) / 2;
  const radius = height * between(kind.crown) * vary(0.82, 1.28);
  const heavySide = own() * Math.PI * 2, lopsided = vary(0.05, 0.28), lobes = own() * Math.PI * 2;
  const crown = { centre: new THREE.Vector3(base.x + lean.x, base.y + trunkHeight + halfHeight, base.z + lean.z), radius, halfHeight };
  const trunkTop = trunkHeight + halfHeight * 1.2;
  trunks.push(trunk(base, trunkTop, height * kind.trunkRadius, lean, 0.85 + random() * 0.25, kind.bark));

  // From a yellowish, sunny green to a deep, cooler one, and lighter or darker as a whole.
  const tint = (random() - 0.5) * 0.05;
  const warm = vary(-1, 1), light = vary(0.78, 1.16);
  const leaf: [number, number, number] = [
    (kind.leaf[0] + tint) * light * (1 + warm * 0.24),
    (kind.leaf[1] + tint * 0.7) * light * (1 + warm * 0.03),
    (kind.leaf[2] + tint * 0.3) * light * (1 - warm * 0.2),
  ];
  const cards = new FoliageCards();
  // Some trees are thinner than others.
  const count = Math.round(between(kind.clumps) * vary(0.8, 1.15));
  for (let i = 0; i < count; i++) {
    const out = spherePoint(i, count, seed);
    // Fuller on one side, with a few boughs reaching out past the rest, but none standing clear of the top.
    const angle = Math.atan2(out.z, out.x);
    const reach = Math.min(out.y > 0.6 ? 0.74 : 0.94, (0.66 + random() * 0.24) * (1 + lopsided * Math.cos(angle - heavySide) + 0.12 * Math.sin(angle * 3 + out.y * 4 + lobes)));
    const size = radius * kind.clumpSize * (0.82 + random() * 0.36);
    // The crown is fuller above its middle than a ball is, and narrower at its foot.
    const wide = out.y < -0.3 ? 0.8 : 1;
    const centre = crown.centre.clone().add(new THREE.Vector3(out.x * radius * wide, out.y * halfHeight, out.z * radius * wide).multiplyScalar(reach));
    leafClump(cards, { centre, radius: size, flatten: kind.flatten, cards: kind.cardsPerClump }, crown, leaf, random);
    if (kind.bark !== "pine" || i % 3 === 0) {
      // A limb to each clump, seen through the gaps between them: it leaves the trunk below and rises to it.
      const from = THREE.MathUtils.clamp((centre.y - base.y - Math.hypot(centre.x - base.x, centre.z - base.z) * 0.9) / trunkTop, trunkHeight * 0.85 / trunkTop, 0.9);
      const start = new THREE.Vector3(base.x + lean.x * from * from, base.y + trunkTop * from, base.z + lean.z * from * from);
      const via = start.clone().lerp(centre, 0.5);
      via.y -= start.distanceTo(centre) * 0.1;
      trunks.push(limb(start, via, centre, height * kind.trunkRadius * (kind.bark === "birch" ? 0.42 : 0.5) * (1 - from * 0.5), LIMB_COLOUR[kind.bark]));
    }
  }
  if (kind.bark === "pine") {
    // One clump in the middle, so no sky shows through the heart of the crown.
    leafClump(cards, { centre: crown.centre, radius: radius * 0.75, flatten: halfHeight / radius, cards: 22 },
      { ...crown, radius: radius * 0.5, halfHeight: halfHeight * 0.5 }, [leaf[0] * 0.6, leaf[1] * 0.6, leaf[2] * 0.6], random);
  }
  foliage.push(cards.geometry());
  return radius * 0.95;
}

/**
 * The random values at the eight corners of the cells noise3 was last asked about, each cell in the
 * slot its place gives it. Neighbouring points share a cell, and working the corners out again for
 * each was most of the time the beach took to build.
 */
const NOISE_SLOTS = 8192;
const noiseCells = new Float64Array(NOISE_SLOTS * 3).fill(NaN);
const noiseCorners = new Float64Array(NOISE_SLOTS * 8);

function cornerNoise(a: number, b: number, c: number): number {
  const n = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

/** Smooth 3D value noise in [0, 1]. */
export function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy), w = fz * fz * (3 - 2 * fz);
  const slot = ((Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) >>> 0) % NOISE_SLOTS;
  const cell = slot * 3, h = slot * 8;
  if (noiseCells[cell] !== ix || noiseCells[cell + 1] !== iy || noiseCells[cell + 2] !== iz) {
    noiseCells[cell] = ix;
    noiseCells[cell + 1] = iy;
    noiseCells[cell + 2] = iz;
    // Corner k is one further along x, y and z for each of its bits 1, 2 and 4.
    for (let k = 0; k < 8; k++) noiseCorners[h + k] = cornerNoise(ix + (k & 1), iy + (k >> 1 & 1), iz + (k >> 2));
  }
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  return lerp(
    lerp(lerp(noiseCorners[h], noiseCorners[h + 1], u), lerp(noiseCorners[h + 2], noiseCorners[h + 3], u), v),
    lerp(lerp(noiseCorners[h + 4], noiseCorners[h + 5], u), lerp(noiseCorners[h + 6], noiseCorners[h + 7], u), v),
    w);
}
