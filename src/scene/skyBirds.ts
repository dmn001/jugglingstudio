import * as THREE from "three";

/**
 * Birds flying over now and then. Each pass is its own sight: a lone gull, two or three crossing
 * together, a straggling bunch, a line, or once in a while the full V, big birds beating slowly
 * and small ones quickly.
 */

/** The most birds one pass can have. */
const MAX_BIRDS = 18;

export type BirdShape = "alone" | "few" | "bunch" | "line" | "slant" | "vee";

export type BirdPass = {
  shape: BirdShape;
  /** Where each bird sits: across, up and back from the one in front, in metres. */
  places: { x: number; y: number; z: number }[];
  /** Against the usual small bird, about a metre across. */
  size: number;
  /** How far off they pass, against the flock's own distance: one or a few come nearer. */
  near: number;
};

/** How often each kind of pass comes by, in every hundred. */
const SHAPES: readonly [BirdShape, number][] = [["alone", 27], ["few", 28], ["bunch", 18], ["line", 8], ["slant", 9], ["vee", 10]];

/** The kind, number, size and arrangement of the birds in one pass, from its own random numbers. */
export function planBirdPass(random: () => number): BirdPass {
  let pick = random() * 100;
  const shape = SHAPES.find(([, share]) => (pick -= share) < 0)?.[0] ?? "alone";
  const between = (from: number, to: number) => from + random() * (to - from);
  const count = shape === "alone" ? 1
    : shape === "few" ? 2 + Math.floor(random() * 3)
    : shape === "bunch" ? 6 + Math.floor(random() * (MAX_BIRDS - 5))
    : 5 + Math.floor(random() * 9);
  // One or a few can be large, a gull or a heron; a big bunch is of small birds.
  const size = shape === "alone" || shape === "few" ? between(0.9, 2.3) : shape === "bunch" ? between(0.6, 1.1) : between(0.9, 1.6);
  const near = shape === "alone" || shape === "few" ? between(0.55, 0.9) : 1;
  const leaning = random() < 0.5 ? -1 : 1;
  // A V with one arm longer than the other, as real ones are.
  const longArm = between(0.5, 0.75);
  const arms = [0, 0];
  const places: BirdPass["places"] = [];
  for (let index = 0; index < count; index++) {
    if (index === 0) {
      places.push({ x: 0, y: 0, z: 0 });
      continue;
    }
    if (shape === "few") {
      places.push({ x: between(-4.5, 4.5), y: between(-1.6, 1.6), z: -index * between(1.6, 4) });
    } else if (shape === "bunch") {
      places.push(apart(places, () => ({ x: between(-5, 5), y: between(-2.2, 2.2), z: between(-11, 1) })));
    } else if (shape === "line") {
      places.push({ x: between(-0.8, 0.8), y: between(-0.5, 0.5), z: -index * 2.1 + between(-0.5, 0.5) });
    } else {
      const long = shape === "slant" || random() < longArm;
      const rank = ++arms[long ? 0 : 1];
      places.push({
        x: (long ? leaning : -leaning) * rank * between(1.35, 1.8),
        y: between(-0.4, 0.5),
        z: -rank * between(1.25, 1.7),
      });
    }
  }
  return { shape, places: places.map(({ x, y, z }) => ({ x: x * size, y: y * size, z: z * size })), size, near };
}

/** A place clear of the ones already taken, or the last tried where the bunch is full. */
function apart(taken: BirdPass["places"], draw: () => { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  let place = draw();
  for (let attempt = 0; attempt < 12 && taken.some(({ x, y, z }) => Math.hypot(x - place.x, y - place.y, z - place.z) < 1.5); attempt++) place = draw();
  return place;
}

/** Which sky it is. A new one comes with each visit and each pattern, so the same birds do not open every one. */
let sky = Math.floor(Math.random() * 0x7fffffff);

/** Different birds from the next time the scene starts over; the ones flying now are left to it. */
export function changeSky(): void {
  sky = Math.imul(sky, 48271) & 0x7fffffff;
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
  /** Seconds from one pass to the next, and how long a pass takes to cross. */
  cycle?: number;
  crossing?: number;
  /** Seconds into the cycle the flock starts, so two flocks in one sky are not in step. */
  delay?: number;
  /** How high the birds fly, and the nearest and furthest beyond the juggler a pass crosses. */
  height?: number;
  distances?: readonly [number, number];
  /** Tells apart the flocks that share a sky. */
  seed?: number;
};

/**
 * One stream of passes across the sky beyond the juggler from the Front camera. Each picks its
 * own way over: either side first, angled up to 30 degrees towards or away from the camera,
 * nearer or further off, a little higher or lower. The same sky always flies the same passes, so
 * a video and its second view agree.
 */
export function createBirds(options: FlockOptions = {}): { group: THREE.Group; fly: (seconds: number) => void } {
  const {
    cycle = 33, crossing = 13, delay = 0, height = 16, distances = [48, 60], seed = 1,
  } = options;
  const forward = new THREE.Vector3();
  const side = new THREE.Vector3();
  const lead = new THREE.Vector3();
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color: 0x2a2a2c, roughness: 0.8, side: THREE.DoubleSide });
  const wing = new THREE.BufferGeometry();
  wing.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0.12, 0, 0, -0.1, 0.48, 0, -0.06], 3));
  wing.computeVertexNormals();
  const body = new THREE.SphereGeometry(0.06, 6, 4);
  body.scale(0.8, 0.7, 2.2);
  const birds = Array.from({ length: MAX_BIRDS }, () => {
    const bird = new THREE.Group();
    const left = new THREE.Mesh(wing, material);
    left.scale.x = -1;
    const right = new THREE.Mesh(wing, material);
    bird.add(new THREE.Mesh(body, material), left, right);
    group.add(bird);
    return { bird, left, right };
  });
  group.visible = false;
  let skySeed = sky;
  let lastTime = -Infinity;
  let planned: { key: string; pass: BirdPass; angle: number; distance: number; rise: number; phases: number[] } | undefined;
  const fly = (time: number): void => {
    // Only taken up as the scene starts over, so birds in view never change on the spot.
    if (time < lastTime || lastTime === -Infinity) skySeed = sky;
    lastTime = time;
    // Where in the cycle this sky begins: sometimes birds at once, sometimes a while of empty sky.
    const seconds = time + delay + birdRandom(skySeed ^ Math.imul(seed, 7919))() * cycle;
    // Across in `crossing` seconds (thirteen on the lawn), then an empty sky until the next pass.
    const t = (seconds % cycle) / crossing;
    group.visible = t < 1;
    if (!group.visible) return;
    const number = Math.floor(seconds / cycle);
    const key = `${skySeed}:${number}`;
    if (planned?.key !== key) {
      const random = birdRandom(skySeed ^ Math.imul(seed, 7919) ^ Math.imul(number + 1, 104729));
      const pass = planBirdPass(random);
      planned = {
        key, pass,
        // The angle from +x across the camera's view: either way, tilted up to 30 degrees.
        angle: (random() < 0.5 ? 0 : Math.PI) + (random() * 2 - 1) * THREE.MathUtils.degToRad(30),
        distance: THREE.MathUtils.lerp(Math.min(...distances), Math.max(...distances), random()),
        rise: (random() * 2 - 1) * 3,
        phases: pass.places.map(() => random() * Math.PI * 2),
      };
    }
    const { pass, angle, distance, rise, phases } = planned;
    forward.set(Math.cos(angle), 0, Math.sin(angle));
    side.set(-forward.z, 0, forward.x);
    // The path crosses a point straight out beyond the juggler, `distance` metres off.
    // Nearer birds are lower too, so they cross the same part of the picture.
    lead.set(0, (height + rise + Math.sin(t * Math.PI) * 3) * pass.near, -distance * pass.near)
      .addScaledVector(forward, THREE.MathUtils.lerp(-75, 75, t));
    // Birds with no formation to hold wander more.
    const loose = pass.shape === "vee" || pass.shape === "slant" || pass.shape === "line" ? 0.2 : 0.8;
    // A big bird beats its wings slowly.
    const beats = 11 / Math.sqrt(pass.size);
    birds.forEach(({ bird, left, right }, index) => {
      const place = pass.places[index];
      bird.visible = place !== undefined;
      if (!place) return;
      const phase = phases[index];
      bird.position.copy(lead)
        .addScaledVector(forward, place.z + Math.sin(seconds * 0.31 + phase) * loose)
        .addScaledVector(side, place.x + Math.sin(seconds * 0.43 + phase * 2) * loose);
      bird.position.y += place.y + Math.sin(seconds * 0.7 + phase * 3) * loose * 0.5;
      bird.scale.setScalar(pass.size);
      // The body's length runs along z as built, so turn it to face the way it flies.
      bird.rotation.y = Math.atan2(forward.x, forward.z);
      // A few quick beats, then a glide with the wings held up a little.
      const beating = Math.sin(seconds * 0.9 + phase) > -0.2;
      const flap = beating ? Math.sin(seconds * beats + phase * 2) * 0.65 : 0.18;
      left.rotation.z = -flap;
      right.rotation.z = flap;
    });
  };
  return { group, fly };
}
