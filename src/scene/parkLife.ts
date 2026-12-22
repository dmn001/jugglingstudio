import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * Life on the lawn's meadow: rabbits grazing, sitting up and hopping about, and butterflies
 * over the wildflowers. Everything is worked out from the scene's time alone, from seeded
 * plans, so a routine plays and exports the same every time, whatever the frame rate.
 */
export function createParkLife(
  groundAt: (x: number, z: number) => number,
  lawnRadius: number,
  /** The big tree the giant rabbit hides behind, [x, z]. */
  hidingTree: readonly [number, number],
  /** In the park, with its lake, rather than on the lawn. */
  park = false,
): {
  group: THREE.Group;
  update(seconds: number): void;
  holdGiant(held: boolean): void;
  setLive(live: boolean): void;
  resetGiant(): void;
} {
  const group = new THREE.Group();
  group.name = "park-life";
  const rabbits = createRabbits(groundAt, lawnRadius, hidingTree, park ? PARK_RABBIT_HOMES : RABBIT_HOMES);
  const butterflies = createButterflies(groundAt, lawnRadius);
  group.add(rabbits.group, butterflies.group);
  // The giant rabbit only appears during live play (hidden on routines and exports), and
  // always spends at least its first GIANT_FIRST_HIDE seconds behind its tree from the moment
  // the lawn is shown and ready (never emerging while preloading or right after switching in).
  let held = false;
  let live = true;
  let origin: number | undefined;
  const giantTime = (seconds: number): number => {
    if (held || origin === undefined || seconds < origin) {
      origin = seconds;
      return 0;
    }
    return seconds - origin;
  };
  return {
    group,
    update(seconds: number) {
      rabbits.update(seconds, giantTime(seconds), live);
      butterflies.update(seconds);
    },
    holdGiant(hold: boolean) {
      held = hold;
    },
    setLive(on: boolean) {
      live = on;
    },
    resetGiant() {
      origin = undefined;
    },
  };
}

/** How long the giant rabbit hides behind its tree before it first comes out, in seconds. */
const GIANT_FIRST_HIDE = 10;

/** How long each animal's plan runs before it starts over, in seconds. */
export const PLAN_LENGTH = 3600;

// --- Rabbits ---

/** One stretch of a rabbit's plan: still (grazing or sitting up), or a hop from one spot to the next. */
type Spell = {
  start: number;
  end: number;
  kind: "graze" | "alert" | "hop";
  from: THREE.Vector2;
  to: THREE.Vector2;
  heading: number;
  /** The heading it turns from, during a hop. */
  turnFrom: number;
};

const HOP_SECONDS = 0.3;
const HOP_HEIGHT = 0.13;

/** Where a rabbit lives: a spot on the meadow it never strays far from. */
const RABBIT_HOMES: [number, number][] = [
  // [angle round the juggler (0 is +z, behind the Back camera), distance]
  [Math.PI - 0.35, 20], [Math.PI + 0.5, 23], [Math.PI + 0.12, 27],
  [Math.PI / 2 + 0.25, 21], [-Math.PI / 2 - 0.15, 19], [0.3, 22],
];
/** The same in the park, but for the one that would be in the lake. */
const PARK_RABBIT_HOMES = RABBIT_HOMES.map((home, index): [number, number] => index === 2 ? [Math.PI + 0.95, 24] : home);

function planRabbit(home: THREE.Vector2, seed: number, lawnRadius: number): Spell[] {
  const random = seededRandom(seed);
  const spells: Spell[] = [];
  let time = -random() * 10;
  let at = home.clone().add(new THREE.Vector2(random() - 0.5, random() - 0.5).multiplyScalar(3));
  let heading = random() * Math.PI * 2;
  while (time < PLAN_LENGTH) {
    // Grazing, now and then sitting up to look round, then off in a run of hops.
    const graze = 2 + random() * 7;
    spells.push({ start: time, end: time + graze, kind: "graze", from: at, to: at, heading, turnFrom: heading });
    time += graze;
    if (random() < 0.45) {
      const alert = 1 + random() * 2.5;
      spells.push({ start: time, end: time + alert, kind: "alert", from: at, to: at, heading, turnFrom: heading });
      time += alert;
    }
    const turnFrom = heading;
    // Back towards home when it has wandered, off the mown lawn, else wherever it fancies.
    const fromHome = at.clone().sub(home);
    if (fromHome.length() > 4) heading = Math.atan2(-fromHome.y, -fromHome.x) + (random() - 0.5) * 0.8;
    else heading += (random() - 0.5) * 2.4;
    if (at.length() < lawnRadius + 2) heading = Math.atan2(at.y, at.x) + (random() - 0.5) * 0.8;
    const hops = 1 + Math.floor(random() * 5);
    for (let hop = 0; hop < hops; hop++) {
      const length = 0.35 + random() * 0.35;
      const to = at.clone().add(new THREE.Vector2(Math.cos(heading), Math.sin(heading)).multiplyScalar(length));
      spells.push({ start: time, end: time + HOP_SECONDS, kind: "hop", from: at, to, heading, turnFrom: hop === 0 ? turnFrom : heading });
      time += HOP_SECONDS + 0.04 + random() * 0.08;
      at = to;
    }
  }
  return spells;
}

/** The giant rabbit: ten times the size of the others, its hops longer, higher and slower. */
const GIANT = { scale: 10, hopSeconds: 0.95, hopHeight: 1.25 };

/**
 * The giant rabbit's plan. It starts out of sight behind the big spruce at the wood's edge,
 * now and then sitting up so its ears show over the boughs; after a while it hops out across
 * the path onto the meadow, grazes and looks about, then hops back behind the tree to hide.
 */
function planGiant(tree: THREE.Vector2, seed: number): Spell[] {
  const random = seededRandom(seed);
  const spells: Spell[] = [];
  // Behind the tree as seen from the Front camera, which stands a few metres out from the juggler.
  const away = tree.clone().sub(new THREE.Vector2(0, 8)).normalize();
  const hide = tree.clone().addScaledVector(away, 4.6);
  let time = 0;
  let at = hide.clone();
  let heading = Math.atan2(-away.y, -away.x);
  const still = (kind: "graze" | "alert", length: number) => {
    spells.push({ start: time, end: time + length, kind, from: at, to: at, heading, turnFrom: heading });
    time += length;
  };
  const hopTo = (target: THREE.Vector2) => {
    const way = target.clone().sub(at);
    const hops = Math.max(1, Math.ceil(way.length() / 4.8));
    const turnFrom = heading;
    heading = Math.atan2(way.y, way.x);
    for (let hop = 0; hop < hops; hop++) {
      const to = at.clone().addScaledVector(way, 1 / hops);
      spells.push({ start: time, end: time + GIANT.hopSeconds, kind: "hop", from: at, to, heading, turnFrom: hop === 0 ? turnFrom : heading });
      time += GIANT.hopSeconds + 0.12 + random() * 0.12;
      at = to;
    }
  };
  while (time < PLAN_LENGTH) {
    // Hiding: grazing behind the tree, and once or twice sitting up for a look.
    still("graze", time === 0 ? GIANT_FIRST_HIDE : 16 + random() * 18);
    if (random() < 0.7) {
      still("alert", 2 + random() * 2);
      still("graze", 4 + random() * 6);
    }
    // Out from the tree towards the lawn, to the wood's edge, and no nearer.
    const spot = tree.clone().multiplyScalar(0.64 + random() * 0.08)
      .add(new THREE.Vector2((random() - 0.5) * 6, (random() - 0.5) * 4));
    hopTo(spot);
    still("graze", 6 + random() * 7);
    still("alert", 2 + random() * 2);
    still("graze", 4 + random() * 6);
    hopTo(hide);
  }
  return spells;
}

/** The spell a plan is in at `time`: the last that starts at or before it. */
export function spellAt<T extends { start: number }>(plan: readonly T[], time: number): T {
  let low = 0, high = plan.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (plan[middle].start <= time) low = middle;
    else high = middle - 1;
  }
  return plan[low];
}

/** The rabbit's body (+x forward), from the ground up; the head is separate, so it can nod. */
function rabbitBodyGeometry(): THREE.BufferGeometry {
  const fur = 0x7a6450, belly = 0xb8a68e, tail = 0xf2efe8;
  return blobs([
    { at: [0, 0.12, 0], size: [0.16, 0.11, 0.1], colour: fur },
    { at: [-0.08, 0.11, 0], size: [0.12, 0.11, 0.115], colour: fur },
    { at: [0.02, 0.07, 0], size: [0.12, 0.06, 0.08], colour: belly },
    { at: [-0.19, 0.14, 0], size: [0.04, 0.04, 0.04], colour: tail },
    { at: [-0.05, 0.025, 0.065], size: [0.1, 0.025, 0.035], colour: fur },
    { at: [-0.05, 0.025, -0.065], size: [0.1, 0.025, 0.035], colour: fur },
    { at: [0.1, 0.04, 0.035], size: [0.025, 0.045, 0.022], colour: fur },
    { at: [0.1, 0.04, -0.035], size: [0.025, 0.045, 0.022], colour: fur },
  ]);
}

/** The head, from the neck (+x forward): ears, dark eyes, a pale muzzle. */
function rabbitHeadGeometry(): THREE.BufferGeometry {
  const fur = 0x7a6450, ear = 0x6a5442;
  return blobs([
    { at: [0.05, 0.02, 0], size: [0.075, 0.06, 0.055], colour: fur },
    { at: [0.11, 0.0, 0], size: [0.03, 0.025, 0.03], colour: 0xc9b9a2 },
    { at: [0.075, 0.035, 0.042], size: [0.014, 0.016, 0.01], colour: 0x111111 },
    { at: [0.075, 0.035, -0.042], size: [0.014, 0.016, 0.01], colour: 0x111111 },
    { at: [0.0, 0.12, 0.025], size: [0.024, 0.085, 0.012], colour: ear, tilt: [0.15, 0, -0.35] },
    { at: [0.0, 0.12, -0.025], size: [0.024, 0.085, 0.012], colour: ear, tilt: [-0.15, 0, -0.35] },
  ]);
}

function createRabbits(
  groundAt: (x: number, z: number) => number,
  lawnRadius: number,
  hidingTree: readonly [number, number],
  rabbitHomes: readonly [number, number][],
): { group: THREE.Group; update(seconds: number, giantSeconds?: number, giantVisible?: boolean): void } {
  const group = new THREE.Group();
  const homes = rabbitHomes.map(([angle, distance]) => new THREE.Vector2(Math.sin(angle) * distance, Math.cos(angle) * distance));
  const rabbits = [
    ...homes.map((home, index) => ({ plan: planRabbit(home, 20261210 + index * 977, lawnRadius), scale: 1, hopHeight: HOP_HEIGHT })),
    { plan: planGiant(new THREE.Vector2(...hidingTree), 20261299), scale: GIANT.scale, hopHeight: GIANT.hopHeight },
  ];
  const plans = rabbits.map(rabbit => rabbit.plan);
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  const bodies = new THREE.InstancedMesh(rabbitBodyGeometry(), material, rabbits.length);
  const heads = new THREE.InstancedMesh(rabbitHeadGeometry(), material, rabbits.length);
  for (const mesh of [bodies, heads]) {
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  const body = new THREE.Matrix4();
  const head = new THREE.Matrix4();
  const neck = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, "YZX");
  const position = new THREE.Vector3();
  const size = new THREE.Vector3();
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  /** `giantSeconds`: where the giant (the last of them) is in its own plan (see createParkLife). */
  const update = (seconds: number, giantSeconds = seconds, giantVisible = true): void => {
    plans.forEach((plan, index) => {
      if (index === plans.length - 1 && !giantVisible) {
        bodies.setMatrixAt(index, hidden);
        heads.setMatrixAt(index, hidden);
        return;
      }
      const own = index === plans.length - 1 ? giantSeconds : seconds;
      const time = ((own % PLAN_LENGTH) + PLAN_LENGTH) % PLAN_LENGTH;
      const { scale, hopHeight } = rabbits[index];
      const spell = spellAt(plan, time);
      const u = THREE.MathUtils.clamp((time - spell.start) / (spell.end - spell.start), 0, 1);
      let x = spell.from.x, z = spell.from.y, lift = 0, pitch = 0, heading = spell.heading;
      // The head: down to the grass while grazing, nibbling; up and looking round when alert.
      let nod = -0.55 + 0.08 * Math.sin(seconds * 9 + index);
      let look = 0.25 * Math.sin(seconds * 0.7 + index * 2);
      if (spell.kind === "hop") {
        x = THREE.MathUtils.lerp(spell.from.x, spell.to.x, u);
        z = THREE.MathUtils.lerp(spell.from.y, spell.to.y, u);
        lift = hopHeight * 4 * u * (1 - u);
        // Nose up leaving the ground, nose down landing.
        pitch = 0.35 * Math.cos(u * Math.PI);
        const turn = Math.min(1, u * 3);
        heading = spell.turnFrom + shortestTurn(spell.turnFrom, spell.heading) * turn;
        nod = -0.1;
        look = 0;
      } else if (spell.kind === "alert") {
        // Sits up on its haunches, nose and ears up.
        const rise = Math.min(1, u * 5, (1 - u) * 5);
        pitch = 0.75 * rise;
        nod = -0.35 * rise;
        look = 0.45 * Math.sin(seconds * 1.6 + index);
      }
      // Its plan runs on the lawn's own x and z: +x forward turned to the heading.
      position.set(x, groundAt(x, z) + lift, z);
      rotation.setFromEuler(euler.set(0, -heading, pitch));
      body.compose(position, rotation, size.setScalar(scale));
      neck.makeRotationFromEuler(euler.set(0, look, nod));
      neck.setPosition(0.12, 0.17, 0);
      head.multiplyMatrices(body, neck);
      bodies.setMatrixAt(index, body);
      heads.setMatrixAt(index, head);
    });
    bodies.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { group, update };
}

function shortestTurn(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

// --- Butterflies ---

const BUTTERFLY_COLOURS = [0xf2b13a, 0xffffff, 0xe8733a, 0xf4e46a, 0x8fb4ff, 0xffffff];

function createButterflies(groundAt: (x: number, z: number) => number, lawnRadius: number): { group: THREE.Group; update(seconds: number): void } {
  const group = new THREE.Group();
  const random = seededRandom(20261220);
  const flutterers = BUTTERFLY_COLOURS.map((colour, index) => {
    const angle = Math.PI + (index / BUTTERFLY_COLOURS.length - 0.5) * 2.6 + (random() - 0.5) * 0.3;
    const distance = lawnRadius + 3 + random() * 8;
    return {
      colour,
      centre: new THREE.Vector2(Math.sin(angle) * distance, Math.cos(angle) * distance),
      reach: 1.5 + random() * 2.5,
      speed: [0.11 + random() * 0.06, 0.07 + random() * 0.05, 0.31 + random() * 0.2],
      phase: [random() * 10, random() * 10, random() * 10],
      beat: 9 + random() * 4,
    };
  });
  // A wing on each side of the body, hinged along it (+x forward, wings out along ±z).
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0);
  wingShape.bezierCurveTo(0.03, 0.02, 0.05, 0.05, 0.02, 0.055);
  wingShape.bezierCurveTo(-0.01, 0.05, -0.04, 0.04, -0.03, 0.02);
  wingShape.lineTo(0, 0);
  const wing = new THREE.ShapeGeometry(wingShape);
  wing.rotateX(Math.PI / 2);
  const material = new THREE.MeshStandardMaterial({ roughness: 0.7, side: THREE.DoubleSide });
  const left = new THREE.InstancedMesh(wing, material, flutterers.length);
  const right = new THREE.InstancedMesh(wing.clone().scale(1, 1, -1), material, flutterers.length);
  const colour = new THREE.Color();
  flutterers.forEach((butterfly, index) => {
    colour.setHex(butterfly.colour, THREE.SRGBColorSpace);
    left.setColorAt(index, colour);
    right.setColorAt(index, colour);
  });
  for (const mesh of [left, right]) {
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  const place = new THREE.Matrix4();
  const flap = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  const where = (butterfly: (typeof flutterers)[number], t: number, out: THREE.Vector3) => {
    const [a, b, c] = butterfly.speed;
    const [pa, pb, pc] = butterfly.phase;
    const x = butterfly.centre.x + butterfly.reach * (Math.sin(t * a * 6.28 + pa) + 0.4 * Math.sin(t * c * 6.28 + pc));
    const z = butterfly.centre.y + butterfly.reach * (Math.sin(t * b * 6.28 + pb) + 0.4 * Math.cos(t * c * 5.1 + pa));
    // Bobbing low over the flowers, dipping with each wingbeat.
    const y = groundAt(x, z) + 0.6 + 0.35 * Math.sin(t * 0.43 + pb) + 0.05 * Math.sin(t * butterfly.beat);
    return out.set(x, y, z);
  };
  const ahead = new THREE.Vector3();
  const update = (seconds: number): void => {
    flutterers.forEach((butterfly, index) => {
      where(butterfly, seconds, at);
      where(butterfly, seconds + 0.1, ahead);
      const heading = Math.atan2(-(ahead.z - at.z), ahead.x - at.x);
      rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
      place.compose(at, rotation, one);
      // Wings beating fast, now and then held up while it glides.
      const glide = Math.sin(seconds * 0.9 + index * 1.7) > 0.75;
      const angle = glide ? 0.9 : 0.15 + 1.1 * (0.5 + 0.5 * Math.sin(seconds * butterfly.beat * 2 + index));
      left.setMatrixAt(index, flap.copy(place).multiply(new THREE.Matrix4().makeRotationX(-angle)));
      right.setMatrixAt(index, flap.copy(place).multiply(new THREE.Matrix4().makeRotationX(angle)));
    });
    left.instanceMatrix.needsUpdate = true;
    right.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { group, update };
}

// --- Shared ---

/** Ellipsoids, each in its own colour, joined into one shape. */
export function blobs(parts: readonly { at: [number, number, number]; size: [number, number, number]; colour: number; tilt?: [number, number, number] }[]): THREE.BufferGeometry {
  const colour = new THREE.Color();
  const geometries = parts.map(({ at, size, colour: hex, tilt }) => {
    const geometry = new THREE.SphereGeometry(1, 10, 7);
    geometry.scale(...size);
    if (tilt) geometry.applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(...tilt)));
    geometry.translate(...at);
    colour.setHex(hex, THREE.SRGBColorSpace);
    const colours = new Float32Array(geometry.getAttribute("position").count * 3);
    for (let i = 0; i < colours.length; i += 3) {
      colours[i] = colour.r;
      colours[i + 1] = colour.g;
      colours[i + 2] = colour.b;
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
    return geometry;
  });
  const merged = mergeGeometries(geometries);
  for (const geometry of geometries) geometry.dispose();
  return merged;
}

export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
