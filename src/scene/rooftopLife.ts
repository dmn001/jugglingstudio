import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { blobs, PLAN_LENGTH, seededRandom, spellAt } from "./parkLife";

/**
 * Life on the rooftop: a black and white tuxedo cat that patrols the coping of the back parapet, behind the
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
/** Her strides a second, and the share of each that a paw is on the ground. */
const CAT_STEPS = 1.45;
const PLANTED = 0.62;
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

/** The cat's pose: one set of numbers per thing she does, eased from one to the next. Metres and radians. */
type Pose = {
  /** How high her middle is, and how far her front is tipped up (sitting). */
  height: number;
  pitch: number;
  /** Where her front and hind paws stand, ahead of her middle. */
  front: number;
  hind: number;
  /** One front paw lifted to wash with, 0 to 1. */
  paw: number;
  /** Which way her face points, against level. */
  headPitch: number;
  headYaw: number;
  /** The tail: dropped from level at its root (raised when below 0), bent up or down and wrapped round her at each joint. */
  tailRoot: number;
  tailBend: number;
  tailWrap: number;
};

const POSES: Record<Exclude<CatDoing, "walk" | "turn">, Pose> & { stand: Pose } = {
  stand: { height: 0.235, pitch: 0, front: 0.14, hind: -0.15, paw: 0, headPitch: -0.05, headYaw: 0, tailRoot: -0.75, tailBend: -0.13, tailWrap: 0 },
  sit: { height: 0.168, pitch: 0.85, front: 0.12, hind: 0.03, paw: 0, headPitch: 0, headYaw: 0, tailRoot: 0.27, tailBend: 0, tailWrap: 0.8 },
  wash: { height: 0.168, pitch: 0.85, front: 0.12, hind: 0.03, paw: 1, headPitch: -0.4, headYaw: 0.15, tailRoot: 0.27, tailBend: 0, tailWrap: 0.8 },
  loaf: { height: 0.083, pitch: 0.06, front: 0.185, hind: 0.06, paw: 0, headPitch: -0.03, headYaw: 0, tailRoot: 1.15, tailBend: 0, tailWrap: 0.8 },
};

function poseOf(doing: CatDoing): Pose {
  return doing === "walk" || doing === "turn" ? POSES.stand : POSES[doing];
}

function mixPose(a: Pose, b: Pose, t: number): Pose {
  const out = { ...a };
  for (const key of Object.keys(a) as (keyof Pose)[]) out[key] = THREE.MathUtils.lerp(a[key], b[key], t);
  return out;
}

/** Her coat: black, a shade up from true black so its shape still shows at dusk, and white. */
const BLACK = new THREE.Color(0x1f1f24), WHITE = new THREE.Color(0xf4f1ec);
type Fur = (p: THREE.Vector3, out: THREE.Color) => void;

/** Colours a geometry point by point, ready to merge. */
function furred(geometry: THREE.BufferGeometry, fur: Fur | number): THREE.BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  const position = flat.getAttribute("position");
  const colours = new Float32Array(position.count * 3);
  const p = new THREE.Vector3(), out = new THREE.Color();
  for (let i = 0; i < position.count; i++) {
    if (typeof fur === "number") out.set(fur);
    else fur(p.fromBufferAttribute(position, i), out);
    out.toArray(colours, i * 3);
  }
  flat.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  flat.deleteAttribute("uv");
  return flat;
}

/**
 * A smooth skin over oval ribs along a line, each rib [x, y, half height, half width], lying
 * along x. `rings` ribs are drawn between them, so her markings have points enough to show a clean edge.
 */
function skin(ribs: readonly (readonly [number, number, number, number])[], rings: number, sides = 20): THREE.BufferGeometry {
  const line = new THREE.CatmullRomCurve3(ribs.map(([x, y]) => new THREE.Vector3(x, y, 0)));
  const girth = new THREE.CatmullRomCurve3(ribs.map(([, , high, wide]) => new THREE.Vector3(high, wide, 0)));
  const geometry = new THREE.CylinderGeometry(1, 1, 1, sides, rings, true);
  const position = geometry.getAttribute("position");
  const centre = new THREE.Vector3(), size = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    const t = THREE.MathUtils.clamp(0.5 - position.getY(i), 0, 1);
    line.getPoint(t, centre);
    girth.getPoint(t, size);
    position.setXYZ(i, centre.x, centre.y + position.getX(i) * Math.max(0.0005, size.x), position.getZ(i) * Math.max(0.0005, size.y));
  }
  geometry.computeVertexNormals();
  // The seam's two edges are one line of points: they share a normal, or it shows as a crease.
  const normal = geometry.getAttribute("normal");
  const mean = new THREE.Vector3(), other = new THREE.Vector3();
  for (let ring = 0; ring <= rings; ring++) {
    const first = ring * (sides + 1), last = first + sides;
    mean.fromBufferAttribute(normal, first).add(other.fromBufferAttribute(normal, last)).normalize();
    normal.setXYZ(first, mean.x, mean.y, mean.z);
    normal.setXYZ(last, mean.x, mean.y, mean.z);
  }
  return geometry;
}

/** An oval, turned and placed. */
function oval(at: [number, number, number], size: [number, number, number], tilt: [number, number, number] = [0, 0, 0], detail = 12): THREE.BufferGeometry {
  return new THREE.SphereGeometry(1, detail * 2, detail).scale(...size)
    .rotateX(tilt[0]).rotateY(tilt[1]).rotateZ(tilt[2]).translate(...at);
}

/** Her body, +x forward: deep at the chest, tucked at the waist, round over the haunches. */
function catBody(): THREE.BufferGeometry {
  return furred(skin([
    [-0.215, 0.012, 0.004, 0.004], [-0.195, 0.008, 0.05, 0.046], [-0.14, 0.002, 0.079, 0.066], [-0.06, 0, 0.074, 0.062],
    [0.03, -0.004, 0.077, 0.061], [0.11, -0.002, 0.083, 0.06], [0.165, 0.022, 0.07, 0.052], [0.205, 0.055, 0.05, 0.044], [0.235, 0.08, 0.02, 0.02],
  ], 64, 28), (p, out) => {
    // Black over the back and sides, with a white bib running down her chest into a white belly.
    const bib = THREE.MathUtils.smoothstep(p.x, 0.115, 0.15) * (1 - THREE.MathUtils.smoothstep(p.y - (p.x - 0.13) * 0.55, 0.0, 0.016));
    const belly = 1 - THREE.MathUtils.smoothstep(p.y, -0.06, -0.047);
    out.copy(BLACK).lerp(WHITE, Math.max(bib, belly));
  });
}

/** Her head, facing +x: a round skull and cheeks, a short white muzzle, pricked ears, green slit-pupilled eyes and whiskers. */
function catHead(): THREE.BufferGeometry {
  const face: Fur = (p, out) => {
    const side = Math.abs(p.z);
    // A black mask, with white over the muzzle and chin running up to a point between her eyes.
    const blaze = (1 - THREE.MathUtils.smoothstep(side - Math.max(0, 0.034 - p.y) * 0.62 + 0.012, 0, 0.004)) * THREE.MathUtils.smoothstep(p.x, 0.044, 0.05);
    out.copy(BLACK).lerp(WHITE, blaze);
  };
  const parts = [
    furred(oval([0.032, 0.004, 0], [0.056, 0.052, 0.057], [0, 0, 0], 22), face),
    furred(oval([0.05, -0.014, 0], [0.042, 0.032, 0.05], [0, 0, 0], 16), face),
    furred(oval([0.086, -0.021, 0.011], [0.019, 0.014, 0.016]), WHITE.getHex()),
    furred(oval([0.086, -0.021, -0.011], [0.019, 0.014, 0.016]), WHITE.getHex()),
    furred(oval([0.08, -0.034, 0], [0.017, 0.01, 0.014]), WHITE.getHex()),
    furred(oval([0.084, -0.004, 0], [0.018, 0.012, 0.011], [0, 0, -0.35]), face),
    furred(oval([0.1035, -0.011, 0], [0.005, 0.0048, 0.0075]), 0xc07a72),
  ];
  for (const side of [1, -1]) {
    // Ears: flat-fronted cones, pink within.
    const ear = (radius: number, height: number, forward: number) => new THREE.ConeGeometry(radius, height, 14, 3).scale(0.5, 1, 1)
      .translate(forward, height / 2, 0).rotateX(side * 0.34).rotateY(-side * 0.35).translate(0.02, 0.036, side * 0.031);
    parts.push(furred(ear(0.027, 0.056, 0), BLACK.getHex()));
    parts.push(furred(ear(0.018, 0.042, 0.0075), 0xcf9a8c));
    parts.push(furred(oval([0.0765, 0.011, side * 0.0265], [0.0095, 0.0115, 0.0125], [0, -side * 0.42, 0]), 0x2a1d12));
    parts.push(furred(oval([0.0785, 0.011, side * 0.0272], [0.0088, 0.0098, 0.0107], [0, -side * 0.42, 0]), 0xb9c24a));
    parts.push(furred(oval([0.0855, 0.011, side * 0.0293], [0.0024, 0.0088, 0.0032], [0, -side * 0.42, 0], 8), 0x080a06));
    parts.push(furred(oval([0.0872, 0.0152, side * 0.0272], [0.0012, 0.0018, 0.0018], [0, 0, 0], 6), 0xffffff));
    for (const droop of [-0.12, 0.04, 0.2]) {
      parts.push(furred(new THREE.BoxGeometry(0.0008, 0.0008, 0.062).translate(0, 0, 0.031)
        .rotateX(droop).rotateY(-0.45).scale(1, 1, side).translate(0.09, -0.02, side * 0.018), 0xe9e4da));
    }
  }
  return mergeGeometries(parts)!;
}

/** Upper and lower leg lengths, and how high the ankle is off the ground. */
const THIGH = 0.122, SHIN = 0.118, ANKLE = 0.018;

/** A black leg segment hanging from its joint; the lower one ends in a white sock. */
function legSegment(length: number, top: [number, number], end: [number, number], sock: boolean): THREE.BufferGeometry {
  // Built along x and turned to hang down -y.
  const geometry = skin([
    [-0.022, 0, 0.004, 0.004], [-0.004, 0, top[0] * 0.9, top[1] * 0.9], [length * 0.3, 0, top[0], top[1]],
    [length * 0.75, 0, end[0], end[1]], [length, 0, end[0] * 0.95, end[1] * 0.95], [length + 0.012, 0, 0.004, 0.004],
  ], 26, 14);
  geometry.rotateZ(-Math.PI / 2);
  return furred(geometry, (p, out) => {
    out.copy(BLACK);
    if (sock) out.lerp(WHITE, 1 - THREE.MathUtils.smoothstep(p.y, -length * 0.58, -length * 0.52));
  });
}

function createCat(roof: { copingTop: number; backZ: number; catFrom: number; catTo: number }): { group: THREE.Group; update(seconds: number): void } {
  // The sheen of a glossy coat, which also picks a black cat out from the dark city behind her.
  const material = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.6, sheen: 1, sheenColor: 0x6f7690, sheenRoughness: 0.45 });
  const part = (geometry: THREE.BufferGeometry, parent: THREE.Object3D): void => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
  };
  const joint = (parent: THREE.Object3D, x: number, y: number, z: number): THREE.Group => {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    parent.add(group);
    return group;
  };
  const cat = new THREE.Group();
  cat.name = "cat";
  const body = joint(cat, 0, 0, 0);
  part(catBody(), body);
  const head = joint(body, 0.205, 0.088, 0);
  part(catHead(), head);

  // Four legs, front pair first, left then right: each a hip, a knee and a paw.
  const upperFront = legSegment(THIGH, [0.03, 0.022], [0.019, 0.016], false);
  const upperHind = legSegment(THIGH, [0.054, 0.032], [0.022, 0.018], false);
  const lower = legSegment(SHIN, [0.018, 0.016], [0.0125, 0.0125], true);
  const paw = mergeGeometries([
    furred(oval([0.012, -0.004, 0], [0.026, 0.014, 0.018]), WHITE.getHex()),
    ...[-0.009, 0, 0.009].map(z => furred(oval([0.031, -0.006, z], [0.01, 0.009, 0.0055], [0, 0, 0], 6), WHITE.getHex())),
  ])!;
  const legs = ([[0.125, 0.036], [0.125, -0.036], [-0.13, 0.034], [-0.13, -0.034]] as const).map(([x, z], index) => {
    const at = new THREE.Vector2(x, -0.02);
    const hip = joint(body, at.x, at.y, z);
    part(index < 2 ? upperFront : upperHind, hip);
    const knee = joint(hip, 0, -THIGH, 0);
    part(lower, knee);
    const foot = joint(knee, 0, -SHIN, 0);
    part(paw, foot);
    // An elbow bends back, a hind knee forward.
    return { at, hip, knee, foot, bend: index < 2 ? 1 : -1 };
  });

  /** Bends a leg so its ankle is at (x, y) from under her middle, by the two sides of the triangle it makes. */
  const reach = (leg: (typeof legs)[number], x: number, y: number, height: number, pitch: number, footTilt: number): void => {
    const cos = Math.cos(pitch), sin = Math.sin(pitch);
    const dx = x - (leg.at.x * cos - leg.at.y * sin), dy = y - (height + leg.at.x * sin + leg.at.y * cos);
    const span = THREE.MathUtils.clamp(Math.hypot(dx, dy), 0.02, THIGH + SHIN - 0.001);
    const inner = Math.acos(THREE.MathUtils.clamp((THIGH * THIGH + span * span - SHIN * SHIN) / (2 * THIGH * span), -1, 1));
    const fold = Math.PI - Math.acos(THREE.MathUtils.clamp((THIGH * THIGH + SHIN * SHIN - span * span) / (2 * THIGH * SHIN), -1, 1));
    // Angles from hanging straight down, forward being +.
    const upper = Math.atan2(dx, -dy) - leg.bend * inner;
    leg.hip.rotation.z = upper - pitch;
    leg.knee.rotation.z = leg.bend * fold;
    leg.foot.rotation.z = footTilt - upper - leg.bend * fold;
  };

  // The tail in short joints, each tapering into the next, so it curves.
  const tailJoints: THREE.Group[] = [];
  const TAIL = 8, link = 0.038;
  for (let index = 0; index < TAIL; index++) {
    const pivot = index === 0 ? joint(body, -0.196, 0.022, 0) : joint(tailJoints[index - 1], -link, 0, 0);
    const wide = 0.0165 - index * 0.0008, next = wide - 0.0008;
    const tip = index === TAIL - 1;
    part(furred(skin([[0.012, 0, 0.003, 0.003], [0, 0, wide, wide], [-link, 0, next, next], [-link - (tip ? 0.018 : 0.01), 0, 0.003, 0.003]], 12, 12),
      BLACK.getHex()), pivot);
    tailJoints.push(pivot);
  }

  const plan = planCat(roof.catFrom, roof.catTo, 20261240);
  const update = (seconds: number): void => {
    const time = ((seconds % PLAN_LENGTH) + PLAN_LENGTH) % PLAN_LENGTH;
    const spell = spellAt(plan, time);
    const index = plan.indexOf(spell);
    const u = THREE.MathUtils.clamp((time - spell.start) / (spell.end - spell.start), 0, 1);
    // Eased from what she was doing into this, over most of a second.
    const previous = plan[index - 1];
    const ease = THREE.MathUtils.smoothstep(time - spell.start, 0, 0.7);
    const pose = previous ? mixPose(poseOf(previous.doing), poseOf(spell.doing), ease) : poseOf(spell.doing);
    const x = THREE.MathUtils.lerp(spell.from, spell.to, u);
    let yaw = spell.facing === 1 ? 0 : Math.PI;
    if (spell.doing === "turn") yaw = spell.facing === 1 ? Math.PI * (1 - THREE.MathUtils.smoothstep(u, 0, 1)) : Math.PI * THREE.MathUtils.smoothstep(u, 0, 1);
    cat.position.set(x, roof.copingTop, roof.backZ);
    cat.rotation.y = yaw;

    const walking = spell.doing === "walk" || spell.doing === "turn";
    // Steps start and stop with her, at a pace that keeps a planted paw still on the stone.
    const cycle = (time - spell.start) * CAT_STEPS;
    const pace = walking ? Math.min(1, ease, THREE.MathUtils.smoothstep(spell.end - time, 0, 0.3) + 0.15) : 0;
    const stride = spell.doing === "turn" ? 0.03 : CAT_WALK / CAT_STEPS * PLANTED / 2;
    // Breathing, slower and easier to see when she is settled.
    const breath = walking ? 0 : 0.0015 * Math.sin(seconds * 2.1);
    const height = pose.height + breath + pace * 0.004 * Math.sin(cycle * Math.PI * 4);
    body.position.set(0, height, 0);
    body.rotation.z = pose.pitch;
    legs.forEach((leg, i) => {
      // Cats walk hind paw then front paw on one side, then the other: a quarter of the cycle each.
      const at = ((cycle + [0.25, 0.75, 0, 0.5][i]) % 1 + 1) % 1;
      const swing = Math.max(0, (at - PLANTED) / (1 - PLANTED));
      const along = at < PLANTED ? 1 - 2 * at / PLANTED : -1 + 2 * THREE.MathUtils.smoothstep(swing, 0, 1);
      const lift = Math.sin(Math.PI * swing) * 0.035 * pace;
      let footX = (i < 2 ? pose.front : pose.hind) + along * stride * pace;
      let footY = ANKLE + lift, tilt = -lift * 14;
      if (i === 0 && pose.paw > 0) {
        // The paw she is washing, held up at her mouth.
        footX = THREE.MathUtils.lerp(footX, 0.175, pose.paw);
        footY = THREE.MathUtils.lerp(footY, 0.315 + 0.008 * Math.sin(seconds * 7), pose.paw);
        tilt = 0.9 * pose.paw;
      }
      reach(leg, footX, footY, height, pose.pitch, tilt);
    });
    // The head: looking about now and then; washing, licking at the lifted paw.
    const glance = 0.7 * Math.sin(seconds * 0.37) * Math.max(0, Math.sin(seconds * 0.13 + 1));
    const lick = pose.paw * 0.13 * Math.sin(seconds * 7);
    head.rotation.set(0, pose.headYaw + (walking ? 0 : glance), pose.headPitch - pose.pitch + lick, "ZYX");
    // The tail sways as she walks; settled, it lies round her and only its tip flicks.
    const down = pose.tailWrap / POSES.sit.tailWrap, up = 1 - down;
    tailJoints.forEach((pivot, i) => {
      const share = i / (TAIL - 1);
      const sway = Math.sin(seconds * 1.9 - i * 0.5) * up * 0.09;
      const flick = down * share ** 3 * 0.5 * Math.max(0, Math.sin(seconds * 1.1)) * Math.sin(seconds * 3.1);
      // Raised, it bends over the other way towards the tip, like a walking stick.
      const bend = pose.tailBend * (share > 0.6 ? -2.4 : 1);
      // Laid down, two joints drop to the stone, then it levels off and turns forward along her side.
      const level = i === 2 ? -pose.tailRoot * down : 0;
      const wrap = pose.tailWrap * [0, 0, 1, 1, 1, 0.35, 0.1, 0.1][i];
      pivot.rotation.set(0, wrap + sway + flick, i === 0 ? pose.tailRoot - pose.pitch : bend + level, "ZYX");
    });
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
