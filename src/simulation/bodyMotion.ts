import * as THREE from "three";
import type { ThrowEvent } from "../core/types";
import { flightProgress, isBallInHand, sampleThrow, throwContactBeat, throwReleaseBeat } from "./trajectory";

/**
 * Where the juggler goes while juggling. Both ways of moving start where the juggler
 * stands and face the audience throughout: the throws are aimed at where the hands will
 * be, so the pattern travels with the body.
 *
 * "adjust" is a juggler standing to juggle, who shifts a foot or two now and then. "stroll"
 * is one who wanders: walks to somewhere else on the floor, stops there to juggle for a
 * while, and walks on, each leg a different length and pace and each stop a different
 * length. It replaced five looping walks (a figure eight, a circle, forwards and back, side
 * to side and a slow drift round the floor) that never stopped and repeated exactly, which
 * read as a machine rather than a person.
 */
export type MovementPath = "adjust" | "stroll";

let movementPath: MovementPath = "stroll";

export type RoamBounds = { minX: number; maxX: number; minZ: number; maxZ: number };

const DEFAULT_ROAM_BOUNDS: RoamBounds = { minX: -3.8, maxX: 3.8, minZ: -2.2, maxZ: 3.8 };
let roamBounds: RoamBounds = { ...DEFAULT_ROAM_BOUNDS };

/** The floor a strolling juggler keeps to: each location gives its own. */
export function setRoamBounds(bounds: RoamBounds): void {
  roamBounds = { ...bounds };
  // The stroll is planned for the floor it is on, so a new floor is a new stroll.
  strollLegs.length = 0;
  strollRandom = seededRandom(STROLL_SEED);
}

/** A repeatable random number source: the same seed gives the same numbers in [0, 1). */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Selects the path that walkingRoot and walkingFoot follow. */
export function setMovementPath(path: MovementPath): void {
  movementPath = path;
}

export function getMovementPath(): MovementPath {
  return movementPath;
}

/**
 * Stretches of the routine where the juggler stops on the path to stand still,
 * as for a turn: a pirouette is pushed off and spun on planted feet, so a walking
 * juggler slows to a stop before it and walks on once it has settled.
 */
export type MovementPause = { startBeat: number; endBeat: number };

/** How long the walk takes to slow to a stop before a pause, and to pick up after. */
const PAUSE_RAMP_BEATS = 3;
let movementPauses: MovementPause[] = [];

export function setMovementPauses(pauses: MovementPause[]): void {
  // Pauses whose slowing and resuming would overlap are one longer pause, so the
  // walk never runs backwards between them.
  const sorted = pauses.slice().sort((a, b) => a.startBeat - b.startBeat);
  const merged: MovementPause[] = [];
  for (const pause of sorted) {
    const last = merged[merged.length - 1];
    if (last && pause.startBeat - last.endBeat < PAUSE_RAMP_BEATS * 2) {
      last.endBeat = Math.max(last.endBeat, pause.endBeat);
    } else {
      merged.push({ ...pause });
    }
  }
  movementPauses = merged;
}

/**
 * How many beats of walking the pauses have taken out by this beat. The walk eases
 * to a stop over PAUSE_RAMP_BEATS before each pause and back up after it, so the
 * juggler's speed changes smoothly rather than stopping dead.
 */
function pausedBeats(beat: number): number {
  const ramp = PAUSE_RAMP_BEATS;
  // The area under a smoothstep from 0 to u, and the full ramp's.
  const easeIn = (u: number) => u ** 3 - u ** 4 / 2;
  let paused = 0;
  for (const { startBeat, endBeat } of movementPauses) {
    if (beat <= startBeat - ramp) break;
    if (beat < startBeat) {
      paused += ramp * easeIn((beat - startBeat + ramp) / ramp);
    } else if (beat < endBeat) {
      paused += ramp / 2 + (beat - startBeat);
    } else if (beat < endBeat + ramp) {
      const v = (beat - endBeat) / ramp;
      paused += ramp / 2 + (endBeat - startBeat) + ramp * (v - easeIn(v));
    } else {
      paused += ramp + (endBeat - startBeat);
    }
  }
  return paused;
}

/**
 * Where the juggler's root is on the selected path. World-space foot plants are
 * sampled separately from the torso, so stance feet stay fixed rather than sliding.
 */
export function walkingRoot(beat: number, target = new THREE.Vector3()): THREE.Vector3 {
  return pathRoot(beat - pausedBeats(beat), target);
}

function pathRoot(beat: number, target: THREE.Vector3): THREE.Vector3 {
  switch (movementPath) {
    case "adjust":
      return adjustmentRoot(beat, target);
    case "stroll":
    default:
      return strollRoot(beat, target);
  }
}

/** The quintic ease every step and leg moves by: no speed and no acceleration at either end. */
function easeInOut(progress: number): number {
  return progress ** 3 * (10 - 15 * progress + 6 * progress ** 2);
}

/**
 * The stroll: legs across the floor with a stand between them. Each leg goes to a spot
 * picked at random inside the location's floor, a metre and a half to five metres away where there is room,
 * at its own pace, picking up from a standstill, walking steadily and slowing to a stop; each
 * stand is two to seven seconds, or as often barely a pause, so the juggler is on the move most
 * of the time. The sequence is fixed for a given floor, so a routine plays and exports the same
 * every time.
 */
type StrollLeg = { startBeat: number; endBeat: number; from: THREE.Vector3; to: THREE.Vector3 };

const STROLL_SEED = 0x51f3a9c7;
/**
 * The steady pace of a leg in metres a beat, or up to a seventh slower: about 0.4 m/s towards or away
 * from the audience at 130 beats a minute. The juggler faces the audience throughout, so going
 * across is side steps, which are kept shorter for the feet not to cross.
 */
const STROLL_SPEED = 0.2;
const STROLL_SIDE_SPEED = 0.09;
/** Beats taken to get up to that pace, and to stop from it. */
const STROLL_RAMP_BEATS = 5;
const STROLL_SHORTEST = 1.5;
const STROLL_LONGEST = 5;
const strollLegs: StrollLeg[] = [];
let strollRandom = seededRandom(STROLL_SEED);

/** Extends the stroll until it covers the given beat. */
function planStrollUntil(beat: number): void {
  const random = strollRandom;
  while (strollLegs.length === 0 || strollLegs[strollLegs.length - 1].startBeat <= beat) {
    const last = strollLegs[strollLegs.length - 1];
    const from = last ? last.to : new THREE.Vector3();
    // Standing to juggle before setting off: a short settle at the very start, then as often
    // hardly a pause as a stop of a few seconds.
    const stand = !last ? 3 + random() * 3 : random() < 0.5 ? 1 + random() * 2 : 4 + random() * 11;
    const startBeat = (last ? last.endBeat : 0) + stand;
    // Somewhere else on the floor, neither a shuffle nor a march across the whole of it: the
    // nearest to that of a few spots tried.
    const to = new THREE.Vector3();
    const candidate = new THREE.Vector3();
    let bestMiss = Infinity;
    for (let attempt = 0; attempt < 8; attempt++) {
      candidate.set(
        THREE.MathUtils.lerp(roamBounds.minX, roamBounds.maxX, random()),
        0,
        THREE.MathUtils.lerp(roamBounds.minZ, roamBounds.maxZ, random()),
      );
      const distance = candidate.distanceTo(from);
      const miss = Math.max(STROLL_SHORTEST - distance, distance - STROLL_LONGEST, 0);
      if (miss < bestMiss) {
        bestMiss = miss;
        to.copy(candidate);
      }
    }
    const pace = (0.85 + random() * 0.15)
      / Math.hypot((to.x - from.x) / STROLL_SIDE_SPEED, (to.z - from.z) / STROLL_SPEED);
    // Legs walked at the steady pace throughout, and a ramp's worth more for starting and stopping.
    // One too short to reach that pace is all ramp, and slower.
    const duration = Math.max(1 / pace, STROLL_RAMP_BEATS) + STROLL_RAMP_BEATS;
    strollLegs.push({ startBeat, endBeat: startBeat + duration, from, to });
  }
}

function strollRoot(beat: number, target: THREE.Vector3): THREE.Vector3 {
  if (beat <= 0) return target.set(0, 0, 0);
  planStrollUntil(beat);
  // The last leg that has started by this beat.
  let low = 0;
  let high = strollLegs.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (strollLegs[middle].startBeat <= beat) low = middle;
    else high = middle - 1;
  }
  const leg = strollLegs[low];
  if (leg.startBeat > beat) return target.copy(leg.from);
  // Metres gone as if the steady pace were one a beat: the speed rises and falls as a smoothstep.
  const duration = leg.endBeat - leg.startBeat;
  const time = THREE.MathUtils.clamp(beat - leg.startBeat, 0, duration);
  const ramped = (t: number) => {
    const u = Math.min(t / STROLL_RAMP_BEATS, 1);
    return STROLL_RAMP_BEATS * (u ** 3 - u ** 4 / 2) + Math.max(t - STROLL_RAMP_BEATS, 0);
  };
  const whole = duration - STROLL_RAMP_BEATS;
  const gone = time < duration / 2 ? ramped(time) : whole - ramped(duration - time);
  return target.copy(leg.from).lerp(leg.to, gone / whole);
}

/**
 * Small adjustment steps: a juggler standing to juggle does not stay rooted to
 * one spot, but steps a little left, right, forward or back now and then to get
 * under a pattern that has drifted, and stands still in between. Each step is
 * one foot then the other, over the four beats a foot takes to swing, and a step
 * that would wander more than 35 cm from the start goes back towards it instead.
 * The sequence is fixed, so a pattern looks the same every time it is played.
 */
type AdjustmentStep = { startBeat: number; from: THREE.Vector3; to: THREE.Vector3 };

const ADJUSTMENT_STEP_BEATS = 3.5;
const ADJUSTMENT_RANGE = 0.35;
const adjustmentSteps: AdjustmentStep[] = [];
const nextAdjustmentRandom = seededRandom(0x2f6b3c1d);

/** Extends the step sequence until it covers the given beat. */
function planAdjustmentsUntil(beat: number): void {
  while (adjustmentSteps.length === 0 || adjustmentSteps[adjustmentSteps.length - 1].startBeat <= beat) {
    const last = adjustmentSteps[adjustmentSteps.length - 1];
    const from = last ? last.to.clone() : new THREE.Vector3();
    // Several seconds' stillness between steps, longer or shorter each time.
    const startBeat = (last ? last.startBeat + ADJUSTMENT_STEP_BEATS : 0) + 12 + nextAdjustmentRandom() * 16;
    const size = 0.1 + nextAdjustmentRandom() * 0.12;
    const direction = Math.floor(nextAdjustmentRandom() * 4);
    const to = from.clone();
    if (direction === 0) to.x -= size;
    else if (direction === 1) to.x += size;
    else if (direction === 2) to.z += size;
    else to.z -= size;
    if (Math.hypot(to.x, to.z) > ADJUSTMENT_RANGE) {
      // Back towards the start along whichever way it has strayed further.
      to.copy(from);
      if (Math.abs(from.x) >= Math.abs(from.z)) to.x -= Math.sign(from.x) * size;
      else to.z -= Math.sign(from.z) * size;
    }
    adjustmentSteps.push({ startBeat, from, to });
  }
}

function adjustmentRoot(beat: number, target: THREE.Vector3): THREE.Vector3 {
  if (beat <= 0) return target.set(0, 0, 0);
  planAdjustmentsUntil(beat);
  // The last step that has started by this beat.
  let low = 0;
  let high = adjustmentSteps.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (adjustmentSteps[middle].startBeat <= beat) low = middle;
    else high = middle - 1;
  }
  const step = adjustmentSteps[low];
  if (step.startBeat > beat) return target.copy(step.from);
  const progress = THREE.MathUtils.clamp((beat - step.startBeat) / ADJUSTMENT_STEP_BEATS, 0, 1);
  return target.copy(step.from).lerp(step.to, easeInOut(progress));
}

export function walkingFoot(beat: number, side: -1 | 1, target = new THREE.Vector3()): THREE.Vector3 {
  const phase = side < 0 ? 0 : 2;
  const cycle = Math.floor((beat - phase) / 4);
  const startBeat = cycle * 4 + phase;
  const progress = (beat - startBeat) / 4;
  // First 60% is stance; the rest swings to the next planted position.
  const swing = THREE.MathUtils.clamp((progress - 0.6) / 0.4, 0, 1);
  const smooth = swing ** 3 * (10 - 15 * swing + 6 * swing ** 2);
  const plantedFrom = walkingRoot(startBeat + 1.2);
  const plantedTo = walkingRoot(startBeat + 5.2);
  target.copy(plantedFrom).lerp(plantedTo, smooth);
  target.x += side * 0.1625;
  // A foot only lifts as far as it has somewhere to go: one that is staying put
  // while the juggler stands between adjustment steps stays on the ground.
  const lift = THREE.MathUtils.clamp(plantedFrom.distanceTo(plantedTo) / 0.06, 0, 1);
  target.y = Math.sin(Math.PI * swing) ** 2 * 0.045 * lift;
  target.z -= 0.025;
  return target;
}

/** How far the hips sink, in metres, for the legs to reach both feet in a longer stride. */
export function walkingHipDrop(beat: number): number {
  const root = walkingRoot(beat);
  let drop = 0;
  for (const side of [-1, 1] as const) {
    const foot = walkingFoot(beat, side).sub(root);
    // The rig's hip is 0.81 up, 0.13 out and 0.06 back, its ankle 0.12 up and its leg 0.72 long.
    const across = Math.min(Math.hypot(foot.x - side * 0.13, foot.z + 0.06), 0.715);
    drop = Math.max(drop, 0.81 - (foot.y + 0.12 + Math.sqrt(0.715 ** 2 - across ** 2)));
  }
  return Math.min(drop, 0.14);
}

export function sampleWorldThrow(event: ThrowEvent, beat: number, secondsPerBeat: number,
  walking: boolean, target = new THREE.Vector3(), heldCount = 1): THREE.Vector3 {
  sampleThrow(event, beat, secondsPerBeat, target, heldCount);
  if (!walking) return target;
  if (isBallInHand(event, beat)) return target.add(walkingRoot(beat));
  const release = throwReleaseBeat(event);
  const contact = throwContactBeat(event);
  const progress = THREE.MathUtils.clamp(flightProgress(event, beat), 0, 1);
  // A throw is aimed at the future catch location at release. Linear horizontal
  // travel keeps world-space flight ballistic as the juggler changes direction.
  return target.add(walkingRoot(release).lerp(walkingRoot(contact), progress));
}
