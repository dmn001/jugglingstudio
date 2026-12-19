import * as THREE from "three";
import { blobs, PLAN_LENGTH, seededRandom, spellAt } from "./parkLife";

/**
 * Life on the rooftop: a ginger tabby that patrols the coping of the back parapet, behind the
 * juggler from the Front camera, stopping to sit, to wash, or to settle down in a loaf for a
 * while; and pigeons along the side parapets, bobbing and pottering about. All worked out from
 * the scene's time, so a routine plays and exports the same every time.
 */
export function createRooftopLife(roof: {
  /** The top of the coping, the back coping's line, and the side copings' lines. */
  copingTop: number;
  backZ: number;
  sideX: number;
  /** How far the cat may walk along the back coping, and the pigeons along the sides. */
  catFrom: number;
  catTo: number;
  sideFrom: number;
  sideTo: number;
}): { group: THREE.Group; update(seconds: number): void } {
  const group = new THREE.Group();
  group.name = "rooftop-life";
  const cat = createCat(roof);
  const pigeons = createPigeons(roof);
  group.add(cat.group, pigeons.group);
  return {
    group,
    update(seconds: number) {
      cat.update(seconds);
      pigeons.update(seconds);
    },
  };
}

// --- The cat ---

type CatDoing = "walk" | "turn" | "sit" | "wash" | "loaf";
type CatSpell = { start: number; end: number; doing: CatDoing; from: number; to: number; facing: 1 | -1 };

const CAT_WALK = 0.42;
const TURN_SECONDS = 0.9;

function planCat(from: number, to: number, seed: number): CatSpell[] {
  const random = seededRandom(seed);
  const plan: CatSpell[] = [];
  let time = -random() * 20;
  let x = THREE.MathUtils.lerp(from, to, 0.3);
  let facing: 1 | -1 = 1;
  const add = (doing: CatDoing, length: number, toX = x) => {
    plan.push({ start: time, end: time + length, doing, from: x, to: toX, facing });
    time += length;
    x = toX;
  };
  while (time < PLAN_LENGTH) {
    // A stroll to somewhere else along the wall, turning round first if it is behind her.
    let target = THREE.MathUtils.lerp(from, to, random());
    if (Math.abs(target - x) < 1.5) target = THREE.MathUtils.clamp(x + (random() < 0.5 ? -2 : 2), from, to);
    const way = target > x ? 1 : -1;
    if (way !== facing) {
      add("turn", TURN_SECONDS);
      facing = way;
      plan[plan.length - 1].facing = facing;
    }
    add("walk", Math.abs(target - x) / CAT_WALK, target);
    // Then a while doing as cats do.
    const roll = random();
    if (roll < 0.35) add("sit", 4 + random() * 8);
    else if (roll < 0.6) {
      add("sit", 1.5 + random() * 2);
      add("wash", 4 + random() * 6);
      add("sit", 1 + random() * 2);
    } else if (roll < 0.85) add("loaf", 15 + random() * 30);
    else add("sit", 2 + random() * 3);
  }
  return plan;
}

/** The cat's pose: one set of numbers per thing she does, eased from one to the next. */
type Pose = {
  /** How high her middle is, and how far her front is tipped up (sitting). */
  height: number;
  pitch: number;
  /** Front and hind legs: swung forward (+) or back, from the hip. */
  front: number;
  hind: number;
  /** One front paw lifted to wash with. */
  paw: number;
  headPitch: number;
  headYaw: number;
  /** The tail: lowered from the base (+; raised when below 0), and curled along it. */
  tailLift: number;
  tailCurl: number;
};

const POSES: Record<Exclude<CatDoing, "walk" | "turn">, Pose> & { stand: Pose } = {
  stand: { height: 0.25, pitch: 0, front: 0, hind: 0, paw: 0, headPitch: 0.05, headYaw: 0, tailLift: -0.9, tailCurl: 0.35 },
  sit: { height: 0.16, pitch: 0.7, front: -0.7, hind: 0.87, paw: 0, headPitch: -0.6, headYaw: 0, tailLift: 1.3, tailCurl: 0.5 },
  wash: { height: 0.16, pitch: 0.7, front: -0.7, hind: 0.87, paw: 1, headPitch: -1.0, headYaw: 0.35, tailLift: 1.3, tailCurl: 0.5 },
  loaf: { height: 0.1, pitch: 0, front: 1.45, hind: -1.45, paw: 0, headPitch: 0.1, headYaw: 0, tailLift: 0.15, tailCurl: 0.9 },
};

function poseOf(doing: CatDoing): Pose {
  return doing === "walk" || doing === "turn" ? POSES.stand : POSES[doing];
}

function mixPose(a: Pose, b: Pose, t: number): Pose {
  const out = { ...a };
  for (const key of Object.keys(a) as (keyof Pose)[]) out[key] = THREE.MathUtils.lerp(a[key], b[key], t);
  return out;
}

const FUR = 0xc9874d, SADDLE = 0xa9672f, PALE = 0xf0d9b5, DARK = 0x8f5a2e;

function createCat(roof: { copingTop: number; backZ: number; catFrom: number; catTo: number }): { group: THREE.Group; update(seconds: number): void } {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const part = (geometry: THREE.BufferGeometry, parent: THREE.Object3D, x = 0, y = 0, z = 0): THREE.Mesh => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const cat = new THREE.Group();
  cat.name = "cat";
  // Her body, +x forward, from its middle: a ginger back, darker along the spine, a pale belly.
  const body = new THREE.Group();
  cat.add(body);
  part(blobs([
    { at: [0, 0, 0], size: [0.2, 0.085, 0.075], colour: FUR },
    { at: [-0.01, 0.012, 0], size: [0.185, 0.076, 0.058], colour: SADDLE },
    { at: [0.02, -0.035, 0], size: [0.16, 0.05, 0.06], colour: PALE },
    { at: [-0.1, 0.01, 0], size: [0.1, 0.08, 0.08], colour: FUR },
  ]), body);
  // Her head, on the neck.
  const head = new THREE.Group();
  head.position.set(0.2, 0.07, 0);
  body.add(head);
  part(blobs([
    { at: [0.04, 0, 0], size: [0.065, 0.06, 0.068], colour: FUR },
    { at: [0.095, -0.022, 0], size: [0.03, 0.025, 0.035], colour: PALE },
    { at: [0.03, 0.055, 0.035], size: [0.022, 0.04, 0.012], colour: FUR, tilt: [0.3, 0, -0.1] },
    { at: [0.03, 0.055, -0.035], size: [0.022, 0.04, 0.012], colour: FUR, tilt: [-0.3, 0, -0.1] },
    { at: [0.093, 0.012, 0.026], size: [0.008, 0.012, 0.012], colour: 0x2f3a18 },
    { at: [0.093, 0.012, -0.026], size: [0.008, 0.012, 0.012], colour: 0x2f3a18 },
    { at: [0.125, -0.015, 0], size: [0.007, 0.006, 0.008], colour: 0xc98a8a },
  ]), head);
  // Four legs, each hung from its hip.
  const legGeometry = blobs([
    { at: [0, -0.1, 0], size: [0.022, 0.11, 0.022], colour: FUR },
    { at: [0.01, -0.205, 0], size: [0.03, 0.014, 0.022], colour: PALE },
  ]);
  const hips = [[0.13, 0.04], [0.13, -0.04], [-0.12, 0.045], [-0.12, -0.045]].map(([x, z]) => {
    const hip = new THREE.Group();
    hip.position.set(x, -0.02, z);
    body.add(hip);
    part(legGeometry, hip);
    return hip;
  });
  // The tail in three joints, so it can curl.
  const tailJoints: THREE.Group[] = [];
  let tailParent: THREE.Object3D = body;
  let tailAt = new THREE.Vector3(-0.19, 0.03, 0);
  for (let joint = 0; joint < 3; joint++) {
    const pivot = new THREE.Group();
    pivot.position.copy(tailAt);
    tailParent.add(pivot);
    part(blobs([{ at: [-0.05, 0, 0], size: [0.055, 0.016, 0.016], colour: joint === 2 ? DARK : FUR }]), pivot);
    tailJoints.push(pivot);
    tailParent = pivot;
    tailAt = new THREE.Vector3(-0.1, 0, 0);
  }

  const plan = planCat(roof.catFrom, roof.catTo, 20261240);
  const update = (seconds: number): void => {
    const time = ((seconds % PLAN_LENGTH) + PLAN_LENGTH) % PLAN_LENGTH;
    const spell = spellAt(plan, time);
    const index = plan.indexOf(spell);
    const u = THREE.MathUtils.clamp((time - spell.start) / (spell.end - spell.start), 0, 1);
    // Eased from what she was doing into this, over half a second.
    const previous = plan[index - 1];
    const ease = THREE.MathUtils.smoothstep(time - spell.start, 0, 0.5);
    const pose = previous ? mixPose(poseOf(previous.doing), poseOf(spell.doing), ease) : poseOf(spell.doing);
    const x = THREE.MathUtils.lerp(spell.from, spell.to, u);
    let yaw = spell.facing === 1 ? 0 : Math.PI;
    if (spell.doing === "turn") yaw = spell.facing === 1 ? Math.PI * (1 - THREE.MathUtils.smoothstep(u, 0, 1)) : Math.PI * THREE.MathUtils.smoothstep(u, 0, 1);
    cat.position.set(x, roof.copingTop, roof.backZ);
    cat.rotation.y = yaw;

    // Sitting tips her up about her haunches, which stay on the stone.
    body.position.set(0, pose.height, 0);
    body.rotation.z = pose.pitch;
    const walking = spell.doing === "walk" || spell.doing === "turn";
    const stride = walking ? seconds * (spell.doing === "walk" ? 6.5 : 4) : 0;
    const swing = walking ? 0.45 : 0;
    // A walk: diagonal pairs of legs together, front and back half a stride apart.
    hips[0].rotation.z = pose.front + swing * Math.sin(stride) + pose.paw * 1.3;
    hips[1].rotation.z = pose.front + swing * Math.sin(stride + Math.PI);
    hips[2].rotation.z = pose.hind + swing * Math.sin(stride + Math.PI);
    hips[3].rotation.z = pose.hind + swing * Math.sin(stride);
    // Her body bobs with each step.
    if (walking) body.position.y += 0.008 * Math.abs(Math.sin(stride));
    // The head: looking about now and then; washing, licking at the lifted paw.
    const glance = 0.5 * Math.sin(seconds * 0.37) * Math.max(0, Math.sin(seconds * 0.13 + 1));
    const lick = spell.doing === "wash" ? 0.18 * Math.sin(seconds * 7) : 0;
    head.rotation.set(0, pose.headYaw + (walking ? 0 : glance), pose.headPitch + lick, "YXZ");
    // The tail swishes slowly, more at the tip.
    const swish = Math.sin(seconds * 1.3);
    tailJoints[0].rotation.set(0.25 * swish, 0, pose.tailLift, "XYZ");
    tailJoints[1].rotation.set(0.35 * swish, 0, pose.tailCurl * 0.6);
    tailJoints[2].rotation.set(0.45 * Math.sin(seconds * 1.3 - 0.8), 0, pose.tailCurl);
  };
  update(0);
  return { group: cat, update };
}

// --- Pigeons ---

type Pottering = { start: number; end: number; from: number; to: number; facing: number; walking: boolean };

function planPigeon(home: number, from: number, to: number, seed: number): Pottering[] {
  const random = seededRandom(seed);
  const plan: Pottering[] = [];
  let time = -random() * 10;
  let along = home;
  let facing = random() < 0.5 ? 0 : Math.PI;
  while (time < PLAN_LENGTH) {
    const still = 1.5 + random() * 6;
    plan.push({ start: time, end: time + still, from: along, to: along, facing, walking: false });
    time += still;
    // A few steps one way or the other along the wall, keeping near its spot.
    if (random() < 0.3) facing = facing === 0 ? Math.PI : 0;
    const way = facing === 0 ? 1 : -1;
    let next = along + way * (0.2 + random() * 0.6);
    if (Math.abs(next - home) > 1.2 || next < from || next > to) {
      facing = facing === 0 ? Math.PI : 0;
      next = along - way * (0.2 + random() * 0.4);
    }
    const walk = Math.abs(next - along) / 0.35;
    plan.push({ start: time, end: time + walk, from: along, to: next, facing, walking: true });
    time += walk;
    along = next;
  }
  return plan;
}

function pigeonBodyGeometry(): THREE.BufferGeometry {
  return blobs([
    { at: [0, 0.085, 0], size: [0.12, 0.065, 0.065], colour: 0x8b909b },
    { at: [-0.04, 0.1, 0], size: [0.08, 0.045, 0.07], colour: 0x9ba0aa },
    { at: [-0.06, 0.1, 0.04], size: [0.035, 0.01, 0.03], colour: 0x4b4f58 },
    { at: [-0.06, 0.1, -0.04], size: [0.035, 0.01, 0.03], colour: 0x4b4f58 },
    { at: [-0.155, 0.095, 0], size: [0.07, 0.012, 0.04], colour: 0x50545e },
    { at: [0.075, 0.12, 0], size: [0.045, 0.045, 0.045], colour: 0x5f7a70 },
    { at: [0.01, 0.025, 0.02], size: [0.006, 0.025, 0.006], colour: 0xc9736f },
    { at: [0.01, 0.025, -0.02], size: [0.006, 0.025, 0.006], colour: 0xc9736f },
  ]);
}

function pigeonHeadGeometry(): THREE.BufferGeometry {
  return blobs([
    { at: [0.02, 0.02, 0], size: [0.032, 0.03, 0.028], colour: 0x6f7480 },
    { at: [0.052, 0.012, 0], size: [0.016, 0.006, 0.006], colour: 0x2a2a2a },
    { at: [0.032, 0.028, 0.02], size: [0.006, 0.006, 0.004], colour: 0xd8832a },
    { at: [0.032, 0.028, -0.02], size: [0.006, 0.006, 0.004], colour: 0xd8832a },
  ]);
}

function createPigeons(roof: { copingTop: number; sideX: number; sideFrom: number; sideTo: number }): { group: THREE.Group; update(seconds: number): void } {
  const group = new THREE.Group();
  // Two on each side wall, at their own spots along it.
  const birds = [[-1, -4.5], [-1, -2.6], [1, -5.2], [1, 2.5]].map(([side, home], index) => ({
    side,
    plan: planPigeon(home, roof.sideFrom, roof.sideTo, 20261250 + index * 431),
  }));
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });
  const bodies = new THREE.InstancedMesh(pigeonBodyGeometry(), material, birds.length);
  const heads = new THREE.InstancedMesh(pigeonHeadGeometry(), material, birds.length);
  for (const mesh of [bodies, heads]) {
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  const place = new THREE.Matrix4();
  const neck = new THREE.Matrix4();
  const head = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const at = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const update = (seconds: number): void => {
    const time = ((seconds % PLAN_LENGTH) + PLAN_LENGTH) % PLAN_LENGTH;
    birds.forEach((bird, index) => {
      const spell = spellAt(bird.plan, time);
      const u = THREE.MathUtils.clamp((time - spell.start) / (spell.end - spell.start), 0, 1);
      // They walk along the wall (the lawn's z), facing along it either way.
      const along = THREE.MathUtils.lerp(spell.from, spell.to, u);
      at.set(bird.side * roof.sideX, roof.copingTop, along);
      rotation.setFromAxisAngle(up, (spell.facing === 0 ? -Math.PI / 2 : Math.PI / 2) + 0.15 * Math.sin(seconds * 0.4 + index));
      place.compose(at, rotation, one);
      bodies.setMatrixAt(index, place);
      // The head bobs with each step, pecks now and then while still.
      const bob = spell.walking ? 0.02 * Math.sin(seconds * 14 + index) : 0;
      const peck = spell.walking ? 0 : Math.max(0, Math.sin(seconds * 1.7 + index * 2.3)) ** 6;
      neck.makeRotationZ(-1.2 * peck).setPosition(0.095 + bob, 0.15, 0);
      heads.setMatrixAt(index, head.multiplyMatrices(place, neck));
    });
    bodies.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
  };
  update(0);
  return { group, update };
}
