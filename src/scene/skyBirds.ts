import * as THREE from "three";
import { BIRDS, birdModel, boundHeight, poseBird, wingPose, type BirdKind, type BirdModel } from "./birdKinds";

/**
 * Birds flying over now and then. Each pass is its own sight: a heron on its own, two or three
 * gulls, swallows chasing about, a straggling lot of crows, a buzzard turning in the air, or once
 * in a while a V of geese. They bank into their turns, rise and dip, and beat or glide as their
 * kind does.
 *
 * Everything follows from the sky's name and the scene's clock, so a routine has the same birds
 * at the same moments every time it is played, rewound or exported.
 */

/** The most birds one pass can have. */
const MAX_BIRDS = 18;

export type BirdShape = "alone" | "few" | "bunch" | "line" | "slant" | "vee";

type Sight = { kind: BirdKind; shape: BirdShape; count: readonly [number, number]; share: number };

/** What can come by, and how often against the others. */
const SIGHTS: readonly Sight[] = [
  { kind: "swallow", shape: "few", count: [2, 6], share: 13 },
  { kind: "starling", shape: "bunch", count: [8, MAX_BIRDS], share: 9 },
  { kind: "starling", shape: "few", count: [1, 4], share: 7 },
  { kind: "pigeon", shape: "few", count: [1, 3], share: 12 },
  { kind: "pigeon", shape: "bunch", count: [5, 11], share: 6 },
  { kind: "gull", shape: "alone", count: [1, 1], share: 12 },
  { kind: "gull", shape: "few", count: [2, 4], share: 10 },
  { kind: "crow", shape: "alone", count: [1, 1], share: 7 },
  { kind: "crow", shape: "few", count: [2, 5], share: 8 },
  { kind: "crow", shape: "bunch", count: [6, 12], share: 3 },
  { kind: "goose", shape: "vee", count: [5, 13], share: 6 },
  { kind: "goose", shape: "slant", count: [4, 9], share: 4 },
  { kind: "goose", shape: "line", count: [3, 7], share: 2 },
  { kind: "heron", shape: "alone", count: [1, 1], share: 5 },
  { kind: "buzzard", shape: "alone", count: [1, 1], share: 5 },
  { kind: "buzzard", shape: "few", count: [2, 2], share: 2 },
];

/** How far off each kind passes, against the flock's own distance: small birds have to be nearer to be seen. */
const NEAR: Record<BirdKind, readonly [number, number]> = {
  swallow: [0.4, 0.55], starling: [0.42, 0.6], pigeon: [0.5, 0.75], gull: [0.55, 0.95],
  crow: [0.6, 0.95], goose: [0.85, 1.05], heron: [0.7, 0.95], buzzard: [0.7, 0.95],
};

/** Half the length of a pass that crosses at the flock's full distance, in metres: out of the picture at both ends. */
const HALF_CROSSING = 75;

type Bird = {
  /** Metres to one side of the leader's line, and above it, and how far behind along it. */
  across: number;
  up: number;
  behind: number;
  phase: number;
  beats: number;
  span: number;
};

export type BirdPass = {
  kind: BirdKind;
  shape: BirdShape;
  birds: Bird[];
  /** Metres a second. */
  speed: number;
  near: number;
  /** The way across from +x, in radians. */
  heading: number;
  /** Metres the way bends to one side by its ends, and how much higher or lower it ends than it starts. */
  bend: number;
  climb: number;
  /** How far it rises over the middle of the way (or dips, below 0). */
  arch: number;
  /** Turns made part way over by one that circles, which side, and how wide. */
  loops: number;
  turning: -1 | 1;
  radius: number;
  distance: number;
  height: number;
  /** Half the crossing, and how long it takes for every bird to be over and gone. */
  half: number;
  seconds: number;
};

/** One pass, from its own random numbers. `usual` is the flock's own height and distance. */
export function planBirdPass(
  random: () => number,
  usual: { height: number; distance: number; kinds?: readonly BirdKind[] } = { height: 16, distance: 54 },
): BirdPass {
  const between = ([from, to]: readonly [number, number]) => from + random() * (to - from);
  const sights = SIGHTS.filter(({ kind }) => usual.kinds?.includes(kind) ?? true);
  let pick = random() * sights.reduce((sum, { share }) => sum + share, 0);
  const { kind, shape, count } = sights.find(({ share }) => (pick -= share) < 0) ?? sights[0];
  const spec = BIRDS[kind];
  const number = count[0] + Math.floor(random() * (count[1] - count[0] + 1));
  const speed = between(spec.speed);
  const near = between(NEAR[kind]);
  const usualSpan = (spec.span[0] + spec.span[1]) / 2;

  const leaning = random() < 0.5 ? -1 : 1;
  // A V with one arm longer than the other, as real ones are.
  const longArm = 0.5 + random() * 0.25;
  const arms = [0, 0];
  const places: { across: number; up: number; behind: number }[] = [];
  /** How far apart they keep, in metres. */
  const room = usualSpan * (kind === "swallow" ? 5 : kind === "starling" ? 2.6 : 2.4);
  for (let index = 0; index < number; index++) {
    if (index === 0) {
      places.push({ across: 0, up: 0, behind: 0 });
    } else if (shape === "few") {
      places.push({ across: between([-1.6, 1.6]) * room, up: between([-0.7, 0.7]) * room, behind: index * between([0.7, 1.7]) * room });
    } else if (shape === "bunch") {
      const spread = Math.cbrt(number) * room * 0.75;
      places.push(apart(places, room * 0.7, () => ({
        across: between([-1, 1]) * spread, up: between([-0.45, 0.45]) * spread, behind: between([-0.4, 2.2]) * spread,
      })));
    } else if (shape === "line") {
      places.push({ across: between([-0.3, 0.3]), up: between([-0.3, 0.3]), behind: index * usualSpan * 1.7 + between([-0.4, 0.4]) });
    } else {
      const long = shape === "slant" || random() < longArm;
      const rank = ++arms[long ? 0 : 1];
      places.push({
        across: (long ? leaning : -leaning) * rank * usualSpan * between([0.85, 1.05]),
        up: between([-0.25, 0.25]),
        behind: rank * usualSpan * between([0.85, 1.1]),
      });
    }
  }
  const birds = places.map(place => {
    const span = between(spec.span);
    // The smaller of a kind beat a little faster.
    return { ...place, phase: random() * Math.PI * 2, span, beats: spec.beats * (usualSpan / span) * between([0.95, 1.05]) };
  });

  const circles = kind === "buzzard" || (kind === "gull" && random() < 0.3);
  const radius = between([8, 13]);
  const loops = circles ? 1 : 0;
  const half = HALF_CROSSING * near;
  const height = (usual.height + between([-2, 4])) * near;
  const steady = kind === "goose" || kind === "heron";
  const tail = Math.max(...birds.map(({ behind }) => behind));
  return {
    kind, shape, birds, speed, near, loops, radius, half, height,
    // Either way across, tilted up to 30 degrees towards or away from the camera.
    heading: (random() < 0.5 ? 0 : Math.PI) + between([-1, 1]) * THREE.MathUtils.degToRad(30),
    bend: between([-1, 1]) * half * (steady ? 0.08 : 0.3),
    climb: between([-1, 1]) * height * (steady ? 0.12 : 0.28),
    arch: between([-0.5, 1]) * height * (steady ? 0.08 : 0.25),
    turning: random() < 0.5 ? -1 : 1,
    distance: usual.distance * near,
    seconds: (half * 2 + loops * Math.PI * 2 * radius + tail) / speed,
  };
}

/** A place clear of the ones already taken, or the last tried where the bunch is full. */
function apart<Place extends { across: number; up: number; behind: number }>(taken: Place[], room: number, draw: () => Place): Place {
  let place = draw();
  const crowded = () => taken.some(({ across, up, behind }) => Math.hypot(across - place.across, up - place.up, behind - place.behind) < room);
  for (let attempt = 0; attempt < 12 && crowded(); attempt++) place = draw();
  return place;
}

/** Where the leader's line is `travelled` metres into the pass, with the way it points there, seen from above. */
function lineAt(pass: BirdPass, travelled: number): { x: number; y: number; z: number; ahead: number } {
  const { half, loops, radius, turning, bend, climb, arch, heading, height, distance } = pass;
  const circling = loops * Math.PI * 2 * radius;
  // Past the circle the way goes on from where it was left.
  const into = Math.min(Math.max(travelled - half, 0), circling);
  const along = travelled - half - into;
  const part = THREE.MathUtils.clamp(along / half, -1.5, 1.5);
  const angle = into / radius;
  let forward = along, across = bend * part * part, ahead = Math.atan2(2 * bend * part, half);
  if (into > 0 && into < circling) {
    forward = Math.sin(angle) * radius;
    across = turning * (1 - Math.cos(angle)) * radius;
    ahead = turning * angle;
  }
  const cos = Math.cos(heading), sin = Math.sin(heading);
  return {
    x: cos * forward - sin * across,
    // One that circles is lifted a little by the warm air it turns in.
    y: height + climb * part + arch * (1 - part * part) + into * 0.05,
    z: -distance + sin * forward + cos * across,
    ahead: heading + ahead,
  };
}

/** Where bird `index` is `seconds` into its pass. */
export function birdPosition(pass: BirdPass, index: number, seconds: number, out: THREE.Vector3): THREE.Vector3 {
  const { across, up, behind, phase } = pass.birds[index];
  const spec = BIRDS[pass.kind];
  const line = lineAt(pass, seconds * pass.speed - behind);
  // Each has its own small swerves; a bird that flits about swerves faster.
  const quick = pass.speed / (10 + spec.swerve * 3);
  const swerve = (Math.sin(seconds * 0.9 * quick + phase) + 0.5 * Math.sin(seconds * 1.7 * quick + phase * 2.3)) * spec.swerve;
  const lift = (Math.sin(seconds * 0.7 * quick + phase * 1.7) + 0.4 * Math.sin(seconds * 1.9 * quick + phase * 0.6)) * spec.swerve * 0.45;
  const aside = across + swerve;
  return out.set(
    line.x - Math.sin(line.ahead) * aside,
    line.y + up + lift + boundHeight(spec, seconds, phase),
    line.z + Math.cos(line.ahead) * aside,
  );
}

/** Which sky it is, from the routine or pattern being juggled. */
let sky = 0;

/** Gives the sky the birds that go with `name`: a routine's script or a pattern always has the same ones. */
export function setSky(name: string): void {
  let hash = 0x811c9dc5;
  for (const char of name.trim()) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193);
  sky = hash >>> 0;
}

function birdRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export type FlockOptions = {
  /** Seconds from the start of one pass's turn to the next. */
  cycle?: number;
  /** How high the birds fly, and the nearest and furthest beyond the juggler a pass crosses. */
  height?: number;
  distances?: readonly [number, number];
  /** Tells apart the flocks that share a sky. */
  seed?: number;
  /** The birds found here; any of them when left out. */
  kinds?: readonly BirdKind[];
};

const models = new Map<BirdKind, BirdModel>();
function modelOf(kind: BirdKind): BirdModel {
  let model = models.get(kind);
  if (!model) models.set(kind, model = birdModel(kind));
  return model;
}

/**
 * One stream of passes across the sky beyond the juggler from the Front camera. A place has a
 * few, out of step, so now and then two lots are over at once. The whole pass is one mesh, its corners
 * worked out afresh each frame, so a big flock costs no more to draw than one bird.
 */
export function createBirds(options: FlockOptions = {}): { group: THREE.Group; fly: (seconds: number) => void } {
  const { cycle = 33, height = 16, distances = [48, 60], seed = 1, kinds } = options;
  const group = new THREE.Group();
  const geometry = new THREE.BufferGeometry();
  const most = MAX_BIRDS * Math.max(...(Object.keys(BIRDS) as BirdKind[]).map(kind => modelOf(kind).corners.length));
  const positions = new Float32Array(most * 3), colours = new Float32Array(most * 3);
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  // Flat shading works out which way each face looks as it is drawn, so no normals are kept.
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 0.85, side: THREE.DoubleSide,
  }));
  mesh.frustumCulled = false;
  group.add(mesh);
  group.visible = false;

  let planned: { key: string; pass: BirdPass; start: number } | undefined;
  const here = new THREE.Vector3(), before = new THREE.Vector3(), after = new THREE.Vector3();
  const placed = new THREE.Matrix4(), turn = new THREE.Quaternion(), size = new THREE.Vector3();
  const facing = new THREE.Euler(0, 0, 0, "YXZ");

  const fly = (time: number): void => {
    const own = sky ^ Math.imul(seed, 7919);
    // Where in the cycle this sky begins: sometimes birds at once, sometimes a while of empty sky.
    const seconds = time + birdRandom(own)() * cycle;
    const number = Math.floor(seconds / cycle);
    const key = `${own}:${number}`;
    if (planned?.key !== key) {
      const random = birdRandom(own ^ Math.imul(number + 1, 104729));
      const pass = planBirdPass(random, { height, distance: THREE.MathUtils.lerp(distances[0], distances[1], random()), kinds });
      // Any time in its turn that leaves room for the whole pass.
      planned = { key, pass, start: random() * Math.max(0, cycle - pass.seconds) };
      const tints = modelOf(pass.kind).colours;
      pass.birds.forEach((_, index) => colours.set(tints, index * tints.length));
      geometry.attributes.color.needsUpdate = true;
      geometry.setDrawRange(0, (pass.birds.length * tints.length) / 3);
    }
    const { pass, start } = planned;
    const into = (seconds % cycle) - start;
    group.visible = into >= 0 && into <= pass.seconds;
    if (!group.visible) return;
    const spec = BIRDS[pass.kind], model = modelOf(pass.kind);
    pass.birds.forEach((bird, index) => {
      birdPosition(pass, index, into, here);
      birdPosition(pass, index, into - 0.15, before);
      birdPosition(pass, index, into + 0.15, after);
      const yaw = Math.atan2(after.x - before.x, after.z - before.z);
      const was = Math.atan2(here.x - before.x, here.z - before.z), will = Math.atan2(after.x - here.x, after.z - here.z);
      const turning = Math.atan2(Math.sin(will - was), Math.cos(will - was)) / 0.15;
      const pitch = Math.atan2(after.y - before.y, Math.hypot(after.x - before.x, after.z - before.z));
      // Leans into a turn as far as its speed and the turn ask, which is what carries it round.
      const bank = THREE.MathUtils.clamp(Math.atan((pass.speed * turning) / 9.81), -1.1, 1.1);
      turn.setFromEuler(facing.set(-pitch * 0.7, yaw, -bank));
      poseBird(model, wingPose(spec, into, bird.phase, bird.beats), placed.compose(here, turn, size.setScalar(bird.span)),
        positions, index * model.corners.length);
    });
    geometry.attributes.position.needsUpdate = true;
  };
  return { group, fly };
}
