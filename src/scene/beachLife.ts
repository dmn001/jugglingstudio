import { EARTH_GRAVITY_METRES_PER_SECOND_SQUARED } from "../simulation/physicalModel";
import * as THREE from "three";
import { swashEdge } from "../simulation/waveTiming";
import { blobs, PLAN_LENGTH, seededRandom, spellAt } from "./parkLife";

/**
 * Life on the beach at sunset: a pod of dolphins passing across the bay, arching through the
 * water and now and then leaping; small sandpipers chasing the swash up and down the wet
 * sand; and crabs scuttling about above the tideline. All worked out from the scene's time,
 * so a routine plays and exports the same every time.
 */
export function createBeachLife(options: {
  /** The sea's surface, and where it meets the sand, in the beach's own space. */
  seaLevel: number;
  waterlineZ: number;
  groundAt: (x: number, z: number) => number;
}): { group: THREE.Group; update(seconds: number): void } {
  const group = new THREE.Group();
  group.name = "beach-life";
  const parts = [createDolphins(options.seaLevel), createSandpipers(options.waterlineZ, options.groundAt), createCrabs(options.groundAt)];
  for (const part of parts) group.add(part.group);
  return { group, update: seconds => { for (const part of parts) part.update(seconds); } };
}

function dynamic(mesh: THREE.InstancedMesh, shadows = false): THREE.InstancedMesh {
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = shadows;
  mesh.receiveShadow = shadows;
  return mesh;
}

const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

/** A number in [0, 1) fixed by two whole numbers. */
function hash(a: number, b: number): number {
  const n = Math.sin(a * 127.1 + b * 311.7 + 17.3) * 43758.5453;
  return n - Math.floor(n);
}

// --- Dolphins ---

/** How long one pass of the pod takes, and how long the bay is empty after it, in seconds. */
const POD_PASS = 70;
const POD_GAP = 25;
const POD_SPEED = 3.4;
const POD_SIZE = 4;

/** A bottlenose dolphin, +x forward, centred on its middle. */
function dolphinGeometry(): THREE.BufferGeometry {
  const back = 0x5b6470, belly = 0xb7bcc2;
  return blobs([
    { at: [0, 0, 0], size: [1.05, 0.23, 0.24], colour: back },
    { at: [0.1, -0.09, 0], size: [0.85, 0.14, 0.19], colour: belly },
    { at: [1.08, -0.06, 0], size: [0.2, 0.06, 0.065], colour: back },
    { at: [-0.05, 0.27, 0], size: [0.2, 0.2, 0.025], colour: back, tilt: [0, 0, -0.55] },
    { at: [-1.1, 0.02, 0], size: [0.13, 0.025, 0.34], colour: back },
    { at: [0.42, -0.13, 0.2], size: [0.16, 0.02, 0.08], colour: back, tilt: [0.5, 0, -0.3] },
    { at: [0.42, -0.13, -0.2], size: [0.16, 0.02, 0.08], colour: back, tilt: [-0.5, 0, -0.3] },
  ]);
}

function createDolphins(seaLevel: number): { group: THREE.Group; update(seconds: number): void } {
  const group = new THREE.Group();
  const bodies = dynamic(new THREE.InstancedMesh(dolphinGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.1 }), POD_SIZE));
  const splashGeometry = new THREE.SphereGeometry(1, 10, 6);
  const splashes = dynamic(new THREE.InstancedMesh(splashGeometry, new THREE.MeshStandardMaterial({ color: 0xf4ece4, roughness: 0.9, emissive: 0x5a4a44 }), POD_SIZE));
  group.add(bodies, splashes);

  const place = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, "YZX");
  const at = new THREE.Vector3();
  const size = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const update = (seconds: number): void => {
    const cycle = POD_PASS + POD_GAP;
    const pass = Math.floor(seconds / cycle);
    const into = seconds - pass * cycle;
    // Each pass crosses the bay the other way, at its own distance out.
    const direction = pass % 2 === 0 ? 1 : -1;
    const lane = -52 - 30 * hash(pass, 1);
    for (let index = 0; index < POD_SIZE; index++) {
      bodies.setMatrixAt(index, HIDDEN);
      splashes.setMatrixAt(index, HIDDEN);
      if (into > POD_PASS) continue;
      const x = direction * (-POD_SPEED * POD_PASS / 2 + POD_SPEED * into - index * 2.6 + (index % 2) * 1.2);
      const z = lane + (index % 2 === 0 ? -1.6 : 1.6) * (0.6 + index * 0.25);
      // Each surfaces in its own rhythm, arching up through the water and down again.
      const period = 2.8 + hash(index, 2) * 1.4;
      const local = into + hash(index, 3) * period;
      const breath = Math.floor(local / period);
      const v = local / period - breath;
      const leap = hash(pass * 31 + index, breath) > 0.86;
      const depth = 1.25;
      const height = leap ? 1.5 : 0.1;
      // A leap rises and falls under gravity; the others only roll through the surface.
      const airborne = 2 * Math.sqrt(2 * (depth + height) / EARTH_GRAVITY_METRES_PER_SECOND_SQUARED);
      const span = leap ? airborne / period : 0.36;
      if (v < span) {
        const w = v / span;
        const arch = leap ? 4 * w * (1 - w) : Math.sin(Math.PI * w);
        const slope = leap ? 4 - 8 * w : Math.PI * Math.cos(Math.PI * w);
        const y = seaLevel - depth + (depth + height) * arch;
        const climb = ((depth + height) * slope) / (span * period);
        const pitch = Math.atan2(climb, POD_SPEED);
        at.set(x, y, z);
        rotation.setFromEuler(euler.set(0, direction === 1 ? 0 : Math.PI, pitch));
        bodies.setMatrixAt(index, place.compose(at, rotation, one));
      }
      // A burst of spray where it goes back in, bigger after a leap.
      const after = (v - span) * period;
      if (after >= 0 && after < 0.6) {
        const grow = Math.sin(Math.PI * after / 0.6) * (leap ? 1 : 0.45);
        at.set(x, seaLevel, z);
        size.set(0.7 * grow + 0.01, 0.35 * grow + 0.01, 0.5 * grow + 0.01);
        splashes.setMatrixAt(index, place.compose(at, rotation.identity(), size));
      }
    }
    bodies.instanceMatrix.needsUpdate = true;
    splashes.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { group, update };
}

// --- Sandpipers ---

const SANDPIPERS = 16;

function sandpiperBodyGeometry(): THREE.BufferGeometry {
  return blobs([
    { at: [0, 0.1, 0], size: [0.085, 0.045, 0.045], colour: 0x8f7c66 },
    { at: [0.01, 0.085, 0], size: [0.07, 0.035, 0.04], colour: 0xf0ece4 },
    { at: [-0.085, 0.105, 0], size: [0.04, 0.012, 0.025], colour: 0x5e5246 },
    { at: [0, 0.04, 0.014], size: [0.004, 0.04, 0.004], colour: 0x1d1d1d },
    { at: [0, 0.04, -0.014], size: [0.004, 0.04, 0.004], colour: 0x1d1d1d },
  ]);
}

function sandpiperHeadGeometry(): THREE.BufferGeometry {
  return blobs([
    { at: [0.025, 0.02, 0], size: [0.03, 0.028, 0.026], colour: 0x9a8670 },
    { at: [0.068, 0.012, 0], size: [0.03, 0.004, 0.004], colour: 0x1d1d1d },
  ]);
}

function createSandpipers(waterlineZ: number, groundAt: (x: number, z: number) => number): { group: THREE.Group; update(seconds: number): void } {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const bodies = dynamic(new THREE.InstancedMesh(sandpiperBodyGeometry(), material, SANDPIPERS), true);
  const heads = dynamic(new THREE.InstancedMesh(sandpiperHeadGeometry(), material, SANDPIPERS), true);
  group.add(bodies, heads);
  // Two little flocks along the water, one either side of the juggler from the Front view.
  const birds = Array.from({ length: SANDPIPERS }, (_, index) => ({
    x: index < 10 ? -6.5 - index * 1.3 + hash(index, 7) * 0.8 : 6.5 + (index - 10) * 1.4 + hash(index, 7) * 0.8,
    gap: 0.35 + hash(index, 8) * 0.5,
    wander: hash(index, 9) * 10,
  }));
  /** Where a bird is: just above the water's edge, keeping a step ahead of it. */
  const where = (bird: (typeof birds)[number], seconds: number, out: THREE.Vector3) => {
    const x = bird.x + 0.6 * Math.sin(seconds * 0.11 + bird.wander);
    const z = waterlineZ + Math.max(swashEdge(x, seconds), -0.2) + bird.gap;
    return out.set(x, groundAt(x, z), z);
  };
  const at = new THREE.Vector3();
  const next = new THREE.Vector3();
  const place = new THREE.Matrix4();
  const neck = new THREE.Matrix4();
  const head = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  const update = (seconds: number): void => {
    birds.forEach((bird, index) => {
      where(bird, seconds, at);
      where(bird, seconds + 0.08, next);
      const speed = next.distanceTo(at) / 0.08;
      // Running: facing the way it goes, bobbing on its quick little legs. Standing: facing the
      // sea, probing the wet sand.
      const running = speed > 0.15;
      const heading = running ? Math.atan2(-(next.z - at.z), next.x - at.x) : Math.PI / 2 + Math.sin(seconds * 0.3 + index) * 0.6;
      at.y += running ? 0.012 * Math.abs(Math.sin(seconds * 28 + index)) : 0;
      rotation.setFromAxisAngle(up, heading);
      place.compose(at, rotation, one);
      bodies.setMatrixAt(index, place);
      const probe = running ? 0 : Math.max(0, Math.sin(seconds * 3.1 + index * 1.7)) ** 3;
      neck.makeRotationZ(-1.1 * probe).setPosition(0.07, 0.11, 0);
      heads.setMatrixAt(index, head.multiplyMatrices(place, neck));
    });
    bodies.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { group, update };
}

// --- Crabs ---

/** Where the crabs live: a spot on the sand above the swash each, [x, z]. */
const CRAB_HOMES: [number, number][] = [
  [-5.5, -8.2], [-2.2, -8.6], [2.6, -8.0], [5.4, -8.5], [8.8, -8.1], [-9.6, -8.4],
  [-13.5, -8.0], [-17.2, -8.7], [-21, -8.2], [-25.5, -8.5], [12.4, -8.6], [16.1, -8.1],
  [0.4, -9.0], [-7.8, -7.6], [20.5, -8.4], [-30, -8.1],
];

type Scuttle = { start: number; end: number; from: THREE.Vector2; to: THREE.Vector2; facing: number; moving: boolean };

function planCrab(home: THREE.Vector2, seed: number): Scuttle[] {
  const random = seededRandom(seed);
  const plan: Scuttle[] = [];
  let time = -random() * 5;
  let at = home.clone();
  let facing = (random() - 0.5) * 0.8;
  while (time < PLAN_LENGTH) {
    const still = 1 + random() * 5;
    plan.push({ start: time, end: time + still, from: at, to: at, facing, moving: false });
    time += still;
    // Off sideways, as crabs go, back towards home if it has strayed.
    facing += (random() - 0.5) * 0.6;
    let side = random() < 0.5 ? 1 : -1;
    // Its own left-right, along the beach when it faces the sea (see the turn in createCrabs).
    const sideways = new THREE.Vector2(Math.cos(facing), -Math.sin(facing));
    if (at.clone().addScaledVector(sideways, side).distanceTo(home) > at.distanceTo(home) && at.distanceTo(home) > 1.5) side = -side;
    const length = 0.3 + random() * 1.1;
    const to = at.clone().addScaledVector(sideways, side * length);
    to.y = THREE.MathUtils.clamp(to.y, -9.2, -7.4);
    const going = length / 0.75;
    plan.push({ start: time, end: time + going, from: at, to, facing, moving: true });
    time += going;
    at = to;
  }
  return plan;
}

function crabGeometry(): THREE.BufferGeometry {
  const shell = 0xc77a45, leg = 0xa65f36;
  const legs = [-1, 1].flatMap(side => [-0.045, -0.015, 0.015, 0.045].map(along => ({
    at: [along, 0.02, side * 0.085] as [number, number, number],
    size: [0.008, 0.008, 0.05] as [number, number, number],
    colour: leg,
    tilt: [side * 0.5, 0, 0] as [number, number, number],
  })));
  return blobs([
    { at: [0, 0.045, 0], size: [0.065, 0.03, 0.085], colour: shell },
    { at: [0.07, 0.04, 0.05], size: [0.03, 0.018, 0.022], colour: 0xe0a070 },
    { at: [0.07, 0.04, -0.05], size: [0.03, 0.018, 0.022], colour: 0xe0a070 },
    { at: [0.055, 0.08, 0.018], size: [0.006, 0.014, 0.006], colour: 0x1a1a1a },
    { at: [0.055, 0.08, -0.018], size: [0.006, 0.014, 0.006], colour: 0x1a1a1a },
    ...legs,
  ]);
}

function createCrabs(groundAt: (x: number, z: number) => number): { group: THREE.Group; update(seconds: number): void } {
  const group = new THREE.Group();
  const homes = CRAB_HOMES.map(([x, z]) => new THREE.Vector2(x, z));
  const plans = homes.map((home, index) => planCrab(home, 20261230 + index * 613));
  const crabs = dynamic(new THREE.InstancedMesh(crabGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), homes.length), true);
  group.add(crabs);
  const place = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const at = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const update = (seconds: number): void => {
    const time = ((seconds % PLAN_LENGTH) + PLAN_LENGTH) % PLAN_LENGTH;
    plans.forEach((plan, index) => {
      const spell = spellAt(plan, time);
      const u = THREE.MathUtils.clamp((time - spell.start) / (spell.end - spell.start), 0, 1);
      const x = THREE.MathUtils.lerp(spell.from.x, spell.to.x, u);
      const z = THREE.MathUtils.lerp(spell.from.y, spell.to.y, u);
      // Facing the sea (-z, turned by `facing`); a quick jitter as its legs scurry.
      const jitter = spell.moving ? 0.006 * Math.sin(seconds * 45 + index) : 0;
      at.set(x, groundAt(x, z) + jitter, z);
      rotation.setFromAxisAngle(up, Math.PI / 2 + spell.facing);
      crabs.setMatrixAt(index, place.compose(at, rotation, one));
    });
    crabs.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { group, update };
}
