import * as THREE from "three";

/**
 * The kinds of bird that fly over: how each is built and how it beats its wings. Sizes, speeds
 * and wingbeats are near the real birds', with the smallest drawn a little large so they can be
 * seen at all.
 */

export type BirdKind = "swallow" | "starling" | "pigeon" | "gull" | "crow" | "goose" | "heron" | "buzzard";

/** One place along a wing: how far out (1 is the tip), and its front and back edges, in spans. */
type WingStation = readonly [out: number, front: number, back: number];

export type BirdSpec = {
  /** Wing tip to wing tip, in metres: the smallest and largest of the kind. */
  span: readonly [number, number];
  /** Metres a second, slowest and fastest. */
  speed: readonly [number, number];
  /** Wingbeats a second, for one of middling size. */
  beats: number;
  /** How far the wings swing either side of level, in radians, and how high they are held in a glide. */
  swing: number;
  held: number;
  /** The share of the time it beats its wings, and how many seconds a spell of beating and gliding takes. */
  beating: number;
  spell: number;
  /** Closes its wings between bursts and bounds along, rising and falling by this many metres. */
  bound?: number;
  /** How far it swerves about its way, in metres. */
  swerve: number;
  /** The wing's outline from the body to the tip, bending at the wrist. */
  wing: readonly WingStation[];
  wrist: number;
  /** The body from beak to tail: how far along (in spans, forwards positive), and how thick. */
  body: readonly (readonly [along: number, radius: number])[];
  /** The tail's length and width at its end, in spans, and how deep its fork is. */
  tail: readonly [length: number, width: number, fork: number];
  colours: { body: number; head: number; wing: number; tip: number };
};

export const BIRDS: Record<BirdKind, BirdSpec> = {
  swallow: {
    span: [0.42, 0.5], speed: [10, 15], beats: 6, swing: 0.75, held: 0.05, beating: 0.55, spell: 1.5, swerve: 2.6,
    wing: [[0, 0.09, -0.06], [0.4, 0.12, 0], [0.75, 0.03, -0.06], [1, -0.16, -0.18]], wrist: 0.4,
    body: [[0.2, 0.005], [0.15, 0.04], [0.03, 0.05], [-0.16, 0.012]], tail: [0.2, 0.13, 0.12],
    colours: { body: 0x35332f, head: 0x1c2230, wing: 0x1c2230, tip: 0x14161c },
  },
  starling: {
    span: [0.4, 0.48], speed: [12, 17], beats: 8, swing: 0.8, held: 0.05, beating: 0.65, spell: 0.95, bound: 0.35, swerve: 0.9,
    wing: [[0, 0.13, -0.11], [0.45, 0.13, -0.07], [1, -0.05, -0.12]], wrist: 0.45,
    body: [[0.31, 0.004], [0.24, 0.045], [0.06, 0.07], [-0.18, 0.025]], tail: [0.13, 0.08, 0],
    colours: { body: 0x25222a, head: 0x1d1b22, wing: 0x2d2826, tip: 0x1f1c1c },
  },
  pigeon: {
    span: [0.62, 0.72], speed: [13, 18], beats: 5.5, swing: 0.8, held: 0.28, beating: 0.85, spell: 3.5, swerve: 0.7,
    wing: [[0, 0.12, -0.12], [0.42, 0.15, -0.08], [0.8, 0.02, -0.12], [1, -0.12, -0.15]], wrist: 0.42,
    body: [[0.29, 0.004], [0.23, 0.04], [0.06, 0.085], [-0.2, 0.035]], tail: [0.17, 0.16, 0],
    colours: { body: 0x7c828d, head: 0x4a5560, wing: 0x9298a2, tip: 0x3d4149 },
  },
  gull: {
    span: [1.25, 1.55], speed: [8, 12], beats: 2.7, swing: 0.5, held: 0.12, beating: 0.5, spell: 6, swerve: 1.6,
    wing: [[0, 0.075, -0.07], [0.42, 0.13, -0.03], [0.78, 0.05, -0.05], [1, -0.08, -0.1]], wrist: 0.42,
    body: [[0.23, 0.004], [0.18, 0.03], [0.04, 0.052], [-0.15, 0.018]], tail: [0.11, 0.1, 0],
    colours: { body: 0xe9ebea, head: 0xf1f1ee, wing: 0xb4bbc1, tip: 0x23262a },
  },
  crow: {
    span: [0.9, 1.05], speed: [9, 13], beats: 3.6, swing: 0.6, held: 0.1, beating: 0.92, spell: 7, swerve: 0.9,
    wing: [[0, 0.12, -0.13], [0.45, 0.14, -0.11], [0.85, 0.05, -0.15], [1, -0.06, -0.15]], wrist: 0.45,
    body: [[0.27, 0.006], [0.2, 0.038], [0.04, 0.065], [-0.17, 0.028]], tail: [0.17, 0.15, -0.03],
    colours: { body: 0x17181b, head: 0x131417, wing: 0x1c1d21, tip: 0x101113 },
  },
  goose: {
    span: [1.5, 1.75], speed: [14, 18], beats: 3.4, swing: 0.5, held: 0.05, beating: 1, spell: 9, swerve: 0.25,
    wing: [[0, 0.1, -0.1], [0.42, 0.12, -0.06], [0.8, 0.02, -0.09], [1, -0.09, -0.12]], wrist: 0.42,
    // A long neck stretched out in front.
    body: [[0.4, 0.004], [0.36, 0.022], [0.2, 0.02], [0.08, 0.065], [-0.16, 0.03]], tail: [0.07, 0.09, 0],
    colours: { body: 0x7a6b59, head: 0x25211e, wing: 0x63584b, tip: 0x2e2925 },
  },
  heron: {
    span: [1.7, 1.95], speed: [8, 10.5], beats: 2, swing: 0.55, held: -0.05, beating: 0.95, spell: 8, swerve: 0.5,
    wing: [[0, 0.1, -0.13], [0.45, 0.13, -0.12], [0.85, 0.05, -0.14], [1, -0.05, -0.12]], wrist: 0.45,
    // The neck tucked back, a long bill, and the legs trailing well past the tail.
    body: [[0.27, 0.003], [0.18, 0.02], [0.11, 0.045], [-0.1, 0.035], [-0.18, 0.008], [-0.34, 0.006]], tail: [0.02, 0.07, 0],
    colours: { body: 0x9aa1a8, head: 0xc9ccce, wing: 0x7f8891, tip: 0x2b2f35 },
  },
  buzzard: {
    span: [1.15, 1.35], speed: [8, 11], beats: 2.6, swing: 0.45, held: 0.2, beating: 0.12, spell: 9, swerve: 0.5,
    wing: [[0, 0.13, -0.13], [0.45, 0.16, -0.12], [0.85, 0.1, -0.1], [1, 0.02, -0.06]], wrist: 0.45,
    body: [[0.22, 0.005], [0.17, 0.038], [0.04, 0.06], [-0.13, 0.03]], tail: [0.17, 0.25, -0.03],
    colours: { body: 0x5b4532, head: 0x4c3a2b, wing: 0x65503c, tip: 0x2a211a },
  },
};

/** One corner of the model. Wing corners are placed by how far out they are; the rest stay where they are. */
type Corner = { side: -1 | 0 | 1; x: number; y: number; z: number };

export type BirdModel = { corners: Corner[]; colours: Float32Array; wrist: number };

/** Builds a kind's model one span wide, nose towards +z, as plain triangles. */
export function birdModel(kind: BirdKind): BirdModel {
  const { wing, wrist, body, tail, colours } = BIRDS[kind];
  const corners: Corner[] = [];
  const tints: number[] = [];
  const tint = new THREE.Color();
  const triangle = (colour: number, ...points: Corner[]) => {
    tint.setHex(colour);
    for (const point of points) {
      corners.push(point);
      tints.push(tint.r, tint.g, tint.b);
    }
  };
  const fixed = (x: number, y: number, z: number): Corner => ({ side: 0, x, y, z });

  const sides = 5;
  for (let index = 0; index + 1 < body.length; index++) {
    const [z0, r0] = body[index], [z1, r1] = body[index + 1];
    const colour = index < body.length / 2 - 0.5 ? colours.head : colours.body;
    for (let side = 0; side < sides; side++) {
      const from = (side / sides) * Math.PI * 2, to = ((side + 1) / sides) * Math.PI * 2;
      const a = fixed(Math.sin(from) * r0, Math.cos(from) * r0, z0), b = fixed(Math.sin(to) * r0, Math.cos(to) * r0, z0);
      const c = fixed(Math.sin(from) * r1, Math.cos(from) * r1, z1), d = fixed(Math.sin(to) * r1, Math.cos(to) * r1, z1);
      triangle(colour, a, c, b);
      triangle(colour, b, c, d);
    }
  }
  const root = body[body.length - (kind === "heron" ? 3 : 1)][0] + 0.03;
  const [length, width, fork] = tail;
  for (const side of [-1, 1]) {
    triangle(colours.wing, fixed(0, 0, root), fixed((side * width) / 2, 0, root - length), fixed(0, 0, root - length + fork));
  }
  for (const side of [-1, 1] as const) {
    for (let index = 0; index + 1 < wing.length; index++) {
      const [u0, front0, back0] = wing[index], [u1, front1, back1] = wing[index + 1];
      const colour = index === wing.length - 2 ? colours.tip : colours.wing;
      const at = (u: number, z: number): Corner => ({ side, x: u / 2, y: 0, z });
      triangle(colour, at(u0, front0), at(u0, back0), at(u1, front1));
      triangle(colour, at(u1, front1), at(u0, back0), at(u1, back1));
    }
  }
  return { corners, colours: new Float32Array(tints), wrist: wrist / 2 };
}

export type WingPose = { inner: number; outer: number; closed: number };

/**
 * How a bird holds its wings `seconds` into its flight. It beats for a spell and glides for the
 * rest; the hand of the wing follows the arm a little late, so it folds on the way up and
 * reaches out on the way down. One that bounds shuts its wings between bursts.
 */
export function wingPose(spec: BirdSpec, seconds: number, phase: number, beats: number): WingPose {
  const within = (((seconds / spec.spell + phase / (Math.PI * 2)) % 1) + 1) % 1;
  // Into and out of a glide over a moment, not between one frame and the next.
  const ease = 0.12;
  const effort = spec.beating >= 1 ? 1
    : THREE.MathUtils.smoothstep(within, 0, ease) * (1 - THREE.MathUtils.smoothstep(within, spec.beating, Math.min(1, spec.beating + ease)));
  const turn = seconds * beats * Math.PI * 2 + phase * 5;
  // Down faster than up, as a wingbeat is.
  const stroke = Math.sin(turn + 0.35 * Math.sin(turn));
  const hand = Math.sin(turn - 1 + 0.35 * Math.sin(turn - 1));
  const inner = THREE.MathUtils.lerp(spec.held, stroke * spec.swing + 0.08, effort);
  const outer = THREE.MathUtils.lerp(spec.held * 0.3, stroke * spec.swing * 0.7 + hand * spec.swing * 0.75, effort);
  return { inner, outer, closed: spec.bound === undefined ? 0 : 1 - effort };
}

/** How far a bounding bird is above its line: up on each burst of beats, over and down with its wings shut. */
export function boundHeight(spec: BirdSpec, seconds: number, phase: number): number {
  if (spec.bound === undefined) return 0;
  const within = seconds / spec.spell + phase / (Math.PI * 2);
  return spec.bound * Math.sin((within - spec.beating * 0.75) * Math.PI * 2);
}

/** Writes a model's corners, posed and placed, into `positions` from corner `start` on. */
export function poseBird(model: BirdModel, pose: WingPose, placed: THREE.Matrix4, positions: Float32Array, start: number): void {
  const { corners, wrist } = model;
  const m = placed.elements;
  const reach = 1 - pose.closed * 0.78;
  const cosInner = Math.cos(pose.inner), sinInner = Math.sin(pose.inner);
  const cosOuter = Math.cos(pose.outer), sinOuter = Math.sin(pose.outer);
  corners.forEach((corner, index) => {
    let { x, y, z } = corner;
    if (corner.side !== 0) {
      const out = x * reach;
      const arm = Math.min(out, wrist * reach), hand = out - arm;
      // Shut wings lie back along the body.
      z -= pose.closed * x * 0.5;
      y = arm * sinInner + hand * sinOuter;
      x = corner.side * (arm * cosInner + hand * cosOuter);
    }
    const at = (start + index) * 3;
    positions[at] = m[0] * x + m[4] * y + m[8] * z + m[12];
    positions[at + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    positions[at + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  });
}
