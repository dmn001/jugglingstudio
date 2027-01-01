import * as THREE from "three";
import type { Schedule, ThrowEvent } from "../core/types";
import { BALL_DIAMETER_METRES, EARTH_GRAVITY_METRES_PER_SECOND_SQUARED } from "./physicalModel";
import { beginThrowBeatCache, endThrowBeatCache, cachedLaunchVelocity, eventAtBeat, flightSeconds, freeFlight, isHoldEvent, throwContactBeat, throwReleaseBeat } from "./trajectory";
import { sampleWorldThrow, walkingRoot } from "./bodyMotion";

export type FlightCollision = {
  beat: number;
  ballA: number; ballB: number;
  positionA: THREE.Vector3; positionB: THREE.Vector3;
  velocityA: THREE.Vector3; velocityB: THREE.Vector3;
};

export function sweptSphereContact(a0: THREE.Vector3, a1: THREE.Vector3,
  b0: THREE.Vector3, b1: THREE.Vector3, diameter = BALL_DIAMETER_METRES): number | undefined {
  const relative = b0.clone().sub(a0);
  const travel = b1.clone().sub(b0).sub(a1.clone().sub(a0));
  const c = relative.lengthSq() - diameter ** 2;
  if (c <= 0) return relative.dot(travel) < 0 ? 0 : undefined;
  const a = travel.lengthSq();
  if (a < 1e-14) return undefined;
  const b = 2 * relative.dot(travel);
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return undefined;
  const t = (-b - Math.sqrt(discriminant)) / (2 * a);
  return t >= 0 && t <= 1 ? t : undefined;
}

export function collisionVelocities(a: THREE.Vector3, b: THREE.Vector3, normal: THREE.Vector3) {
  const closing = b.clone().sub(a).dot(normal);
  const impulse = Math.max(0, -(1 + 0.25) * closing / 2);
  return { a: a.clone().addScaledVector(normal, -impulse), b: b.clone().addScaledVector(normal, impulse) };
}

/** A prop's world velocity part way through its flight. */
export function flightVelocity(event: ThrowEvent, beat: number, spb: number, walking: boolean) {
  const tempo = event.secondsPerBeat ?? spb;
  const velocity = cachedLaunchVelocity(event, tempo);
  velocity.y -= EARTH_GRAVITY_METRES_PER_SECOND_SQUARED * flightSeconds(event, beat, tempo);
  if (walking) velocity.add(walkingRoot(throwContactBeat(event)).sub(walkingRoot(throwReleaseBeat(event)))
    .divideScalar(flightSeconds(event, throwContactBeat(event), tempo)));
  return velocity;
}

/** A sweep of fewer steps than this, such as the one for each frame drawn, just takes them all. */
const FEW_STEPS = 16;
/** Added to a prop's width when looking for near passes, far more than rounding can come to. */
const NEAR_PASS_MARGIN_METRES = 1e-4;

/**
 * Which steps of a sweep could have a collision in them. Props in free fall all drop alike, so one moves
 * past another in a straight line, and when the two are within touching distance, if they ever are, can be
 * worked out at once. A pair that is not both in free fall at one tempo is stepped through all the while.
 */
function stepsToCheck(balls: [number, ThrowEvent[]][], startBeat: number, endBeat: number, steps: number,
  secondsPerBeat: number): Uint8Array {
  const wanted = new Uint8Array(steps);
  const stepSize = (endBeat - startBeat) / steps;
  const flights: { id: number; release: number; contact: number; free: ReturnType<typeof freeFlight> }[] = [];
  for (const [id, events] of balls) for (const event of events) {
    // A throw leaves and lands well within a beat of the ones it is written for; most are nowhere near.
    if (event.beat + (event.staggerBeats ?? 0) - 1 > endBeat || event.catchBeat + 1 < startBeat || isHoldEvent(event)) continue;
    const release = throwReleaseBeat(event), contact = throwContactBeat(event);
    if (release < endBeat && contact > startBeat) flights.push({ id, release, contact, free: freeFlight(event, secondsPerBeat) });
  }
  flights.sort((a, b) => a.release - b.release);
  const want = (from: number, to: number) => {
    const first = Math.max(0, Math.floor((from - startBeat) / stepSize) - 1);
    wanted.fill(1, first, Math.max(first, Math.min(steps, Math.ceil((to - startBeat) / stepSize) + 1)));
  };
  for (let i = 0; i < flights.length; i++) for (let j = i + 1; j < flights.length; j++) {
    const a = flights[i], b = flights[j];
    if (b.release >= a.contact) break;
    if (a.id === b.id) continue;
    const from = Math.max(b.release, startBeat), to = Math.min(a.contact, b.contact, endBeat);
    if (to <= from) continue;
    if (!a.free || !b.free || a.free.secondsPerBeat !== b.free.secondsPerBeat) {
      want(from, to);
      continue;
    }
    // Where b is from a, and how fast that changes, in seconds from the beat they are first both in the air.
    const spb = a.free.secondsPerBeat, ta = (from - a.release) * spb, tb = (from - b.release) * spb;
    const gravity = EARTH_GRAVITY_METRES_PER_SECOND_SQUARED;
    const vx = b.free.velocity.x - a.free.velocity.x, vz = b.free.velocity.z - a.free.velocity.z;
    const vy = b.free.velocity.y - a.free.velocity.y - gravity * (tb - ta);
    const x = b.free.start.x - a.free.start.x + b.free.velocity.x * tb - a.free.velocity.x * ta;
    const z = b.free.start.z - a.free.start.z + b.free.velocity.z * tb - a.free.velocity.z * ta;
    const y = b.free.start.y - a.free.start.y + b.free.velocity.y * tb - a.free.velocity.y * ta - gravity / 2 * (tb * tb - ta * ta);
    const reach = BALL_DIAMETER_METRES + NEAR_PASS_MARGIN_METRES;
    const speedSquared = vx * vx + vy * vy + vz * vz, closing = x * vx + y * vy + z * vz;
    const apart = x * x + y * y + z * z - reach * reach;
    if (speedSquared < 1e-9) {
      if (apart <= 0.01) want(from, to);
      continue;
    }
    const discriminant = closing * closing - speedSquared * apart;
    if (discriminant < 0) continue;
    const root = Math.sqrt(discriminant);
    const near = from + (-closing - root) / speedSquared / spb, far = from + (-closing + root) / speedSquared / spb;
    if (far >= from && near <= to) want(Math.max(near, from), Math.min(far, to));
  }
  return wanted;
}

export function findFlightCollision(schedule: Schedule, startBeat: number, endBeat: number,
  secondsPerBeat: number, walking: boolean, excluded = new Set<number>()): FlightCollision | undefined {
  if (endBeat <= startBeat) return;
  const steps = Math.max(1, Math.ceil((endBeat - startBeat) * secondsPerBeat * 120));
  const stepSize = (endBeat - startBeat) / steps;
  const balls = [...schedule.eventsByBall.entries()].filter(([id]) => !excluded.has(id));
  // A sweep asks each event for its release and contact beat on every step, so
  // they are worked out once per event for the duration of the sweep.
  const active: { id: number; event: ThrowEvent }[] = [];
  const stepStart: (THREE.Vector3 | undefined)[] = [];
  const stepEnd: (THREE.Vector3 | undefined)[] = [];
  beginThrowBeatCache();
  try {
    const wanted = walking || steps < FEW_STEPS ? undefined : stepsToCheck(balls, startBeat, endBeat, steps, secondsPerBeat);
    for (let step = 0; step < steps; step++) {
      if (wanted && !wanted[step]) continue;
      const begin = startBeat + step * stepSize;
      const end = begin + stepSize;
      // Filled in place each step: a sweep takes thousands of steps, and building a fresh
      // array of fresh objects on each was a good part of its time.
      active.length = 0;
      const middle = (begin + end) / 2;
      for (const [id, events] of balls) {
        const event = eventAtBeat(events, middle);
        if (event && !isHoldEvent(event) && throwReleaseBeat(event) < end && throwContactBeat(event) > begin) {
          active.push({ id, event });
        }
      }
      if (active.length < 2) continue;
      let first: FlightCollision | undefined;
      // Where each prop is at the two ends of the step, worked out once per prop rather than
      // once per pair: most pairs are in flight for the whole step and share both samples.
      // They are shared, so they are read here and never changed.
      for (let i = 0; i < active.length; i++) {
        stepStart[i] = undefined;
        stepEnd[i] = undefined;
      }
      const sampleAt = (index: number, beat: number, ends: (THREE.Vector3 | undefined)[], whole: boolean) => {
        if (!whole) return sampleWorldThrow(active[index].event, beat, secondsPerBeat, walking);
        return ends[index] ??= sampleWorldThrow(active[index].event, beat, secondsPerBeat, walking);
      };
      for (let i = 0; i < active.length; i++) for (let j = i + 1; j < active.length; j++) {
        const a = active[i], b = active[j];
        const from = Math.max(begin, throwReleaseBeat(a.event), throwReleaseBeat(b.event));
        const to = Math.min(end, throwContactBeat(a.event), throwContactBeat(b.event));
        if (to <= from) continue;
        const a0 = sampleAt(i, from, stepStart, from === begin);
        const a1 = sampleAt(i, to - 1e-9, stepEnd, to === end);
        const b0 = sampleAt(j, from, stepStart, from === begin);
        const b1 = sampleAt(j, to - 1e-9, stepEnd, to === end);
        const fraction = sweptSphereContact(a0, a1, b0, b1);
        if (fraction === undefined) continue;
        const beat = THREE.MathUtils.lerp(from, to, fraction);
        const positionA = a0.clone().lerp(a1, fraction), positionB = b0.clone().lerp(b1, fraction);
        const velocityA = flightVelocity(a.event, beat, secondsPerBeat, walking);
        const velocityB = flightVelocity(b.event, beat, secondsPerBeat, walking);
        const normal = positionB.clone().sub(positionA);
        if (normal.lengthSq() > 1e-12) {
          normal.normalize();
        } else {
          // Exact coincident contact: fall back to the closing velocity direction so a head-on hit is not dropped.
          normal.copy(velocityA).sub(velocityB);
          if (normal.lengthSq() > 1e-12) normal.normalize();
          else normal.set(0, 1, 0);
        }
        if (velocityB.clone().sub(velocityA).dot(normal) > -0.1) continue;
        const response = collisionVelocities(velocityA, velocityB, normal);
        if (!first || beat < first.beat) first = {
          beat, ballA: a.id, ballB: b.id, positionA, positionB,
          velocityA: response.a, velocityB: response.b,
        };
      }
      if (first) return first;
    }
  } finally {
    endThrowBeatCache();
  }
}

/** Depth lanes a throw can move to when a style switch would put it through another, nearest first. */
const SWITCH_LANES = [0.074, -0.074, 0.148, -0.148];

/**
 * Keeps the throws around a live style switch apart. The first throws in the new style fly
 * a different arc from the old style's throws still in the air - an overhead throw leaves
 * from above the head, a backcross lands wider - and can catch one up near the top: six
 * and eight balls from overheads to normal throws, nine to backcrosses. While a sweep of
 * the switch finds a collision, the later of the two throws, one not yet released, moves
 * a lane forward or back, as a routine's line joins do. Flights already in the air never
 * move, and a switch that is already clear is left exactly as it was. The sweep runs long
 * enough for props that finish a throw in the old style first (refreshNextStyles).
 */
export function separateStyleSwitch(schedule: Schedule, beat: number, secondsPerBeat: number,
  walking = false, beats = 32): void {
  const tried = new Map<ThrowEvent, number>();
  for (let attempt = 0; attempt < 16; attempt++) {
    const collision = findFlightCollision(schedule, beat, beat + beats, secondsPerBeat, walking);
    if (!collision) return;
    const movable = [collision.ballA, collision.ballB]
      .map(ballId => eventAtBeat(schedule.eventsByBall.get(ballId) ?? [], collision.beat))
      .filter((event): event is ThrowEvent => event !== undefined && !isHoldEvent(event) && throwReleaseBeat(event) > beat)
      .sort((a, b) => throwReleaseBeat(b) - throwReleaseBeat(a));
    const event = movable.find(candidate => (tried.get(candidate) ?? -1) < SWITCH_LANES.length - 1);
    if (!event) return;
    const lane = (tried.get(event) ?? -1) + 1;
    const original = (event.depthOffset ?? 0) - (lane > 0 ? SWITCH_LANES[lane - 1] : 0);
    tried.set(event, lane);
    event.depthOffset = original + SWITCH_LANES[lane];
    // The throw before it on the same prop carries it to the new lane.
    const events = schedule.eventsByBall.get(event.ballId) ?? [];
    const index = events.indexOf(event);
    if (index > 0) events[index - 1].nextDepthOffset = event.depthOffset;
  }
}
