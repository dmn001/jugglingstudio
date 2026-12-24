import * as THREE from "three";
import type { Schedule, ThrowEvent } from "../core/types";
import { BALL_DIAMETER_METRES, EARTH_GRAVITY_METRES_PER_SECOND_SQUARED } from "./physicalModel";
import { beginThrowBeatCache, endThrowBeatCache, cachedLaunchVelocity, eventAtBeat, flightSeconds, isHoldEvent, throwContactBeat, throwReleaseBeat } from "./trajectory";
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
    for (let step = 0; step < steps; step++) {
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
        const normal = positionB.clone().sub(positionA).normalize();
        const velocityA = flightVelocity(a.event, beat, secondsPerBeat, walking);
        const velocityB = flightVelocity(b.event, beat, secondsPerBeat, walking);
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
