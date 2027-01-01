import * as THREE from "three";
import type { Hand, ThrowEvent } from "../core/types";
import { sampleWorldThrow } from "./bodyMotion";
import { collisionVelocities, flightVelocity, sweptSphereContact } from "./collisions";
import type { DropKind } from "./dropPhysics";
import { isMissedCatch } from "./drops";
import { eventAtBeat, isHoldEvent, throwContactBeat, throwReleaseBeat } from "./trajectory";

/**
 * What happens to the other props once one has gone. The juggler throws nothing more, but some
 * props are still in the air: a falling one can knock them out of the sky, and each that comes
 * down has to go into a hand that may already be full. So how many end up on the floor follows
 * from the pattern and the moment, rather than being a set number.
 *
 * Decided from the throws and the attempt, never by chance, so an export shows the same spill.
 */

export type SpilledProp = {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  dropBeat: number;
  /** Knocked in the air, not fumbled, so it can still fall into a hand. */
  knocked?: boolean;
};

/**
 * The chance of catching a prop with a hand already holding this many, in a pattern that has gone
 * wrong. High: a juggler goes on collecting what is left by instinct, and mostly gets it.
 */
const CATCH_CHANCE: Record<DropKind, readonly number[]> = {
  ball: [1, 1, 1, 0.97, 0.85],
  club: [1, 1, 0.97, 0.8, 0.45],
  ring: [1, 1, 1, 0.95, 0.8],
};

export function spillCatchChance(kind: DropKind, held: number): number {
  const chances = CATCH_CHANCE[kind];
  return chances[Math.min(Math.max(held, 0), chances.length - 1)];
}

/** How near two props' centres come before a falling one knocks the other: long clubs and wide rings sooner. */
const KNOCK_DISTANCE: Record<DropKind, number> = { ball: 0.0635, club: 0.12, ring: 0.14 };
/** How near the hand a knocked prop has to fall to be grabbed, and how soon after the knock, in seconds. */
const GRAB_DISTANCE = 0.25;
const GRAB_AFTER_SECONDS = 0.15;
/** The chance of saving a knocked prop that falls by an empty hand: a ball often, a spinning club hardly ever. */
const SAVE_CHANCE: Record<DropKind, number> = { ball: 0.5, club: 0.1, ring: 0.25 };
/** How far a knock throws a prop off its clean bounce, in metres a second, and how fast it can set it spinning. */
const SCATTER: Record<DropKind, { speed: number; spin: number }> = {
  ball: { speed: 0, spin: 0 }, club: { speed: 0.9, spin: 16 }, ring: { speed: 0.4, spin: 7 },
};

/** A number in [0, 1) fixed by the prop, the beat, the attempt and what it is for. */
function roll(ballId: number, beat: number, attempt: number, purpose: number): number {
  let value = Math.imul(ballId + 11, 0x27d4eb2d) ^ Math.imul(Math.round(beat * 16) + 3, 0x165667b1) ^
    Math.imul(attempt + 1, 0x9e3779b1) ^ Math.imul(purpose + 1, 0x5f356495);
  value = Math.imul(value ^ (value >>> 15), 0x2c1b3c6d);
  value = Math.imul(value ^ (value >>> 12), 0x297a2d39);
  return ((value ^ (value >>> 15)) >>> 0) / 4294967296;
}

/**
 * How a prop leaves a knock. Balls bounce cleanly; a club is caught anywhere along its length, so
 * it goes off at an angle, spinning about any axis.
 */
export function scatterKnocked(kind: DropKind, ballId: number, prop: SpilledProp, attempt: number): { velocity: THREE.Vector3; angularVelocity: THREE.Vector3 } {
  const { speed, spin } = SCATTER[kind];
  const some = (purpose: number) => roll(ballId, prop.dropBeat, attempt, purpose) * 2 - 1;
  const velocity = prop.velocity.clone().add(new THREE.Vector3(some(5), some(6) * 0.4, some(7)).multiplyScalar(speed));
  const angularVelocity = new THREE.Vector3(velocity.z, 0, -velocity.x).multiplyScalar(6)
    .add(new THREE.Vector3(some(8), some(9), some(10)).multiplyScalar(spin));
  return { velocity, angularVelocity };
}

export type SpillStep<Prop extends SpilledProp> = {
  eventsByBall: ReadonlyMap<number, ThrowEvent[]>;
  kind: DropKind;
  /** The fallen props where they are at `to`, and where they were at `from`. */
  dropped: ReadonlyMap<number, Prop>;
  before: ReadonlyMap<number, THREE.Vector3>;
  /** Fallen props that are back in a hand. */
  carried: ReadonlyMap<number, Hand>;
  hands: Record<Hand, THREE.Vector3>;
  from: number;
  to: number;
  secondsPerBeat: number;
  walking: boolean;
  attempt: number;
};

/** The flight a prop is on at `beat`, if it was thrown before the first drop and is still up. */
export function flightInProgress(events: ThrowEvent[], beat: number, firstDropBeat: number): ThrowEvent | undefined {
  const event = eventAtBeat(events, beat);
  return event && !isHoldEvent(event) && event.beat <= firstDropBeat && throwReleaseBeat(event) <= beat && throwContactBeat(event) > beat
    ? event : undefined;
}

/**
 * Follows a spill from one frame to the next: the props that fall in that time, and the knocked
 * ones that drop into a hand. A fallen prop that hits one in the air bounces off it.
 */
export function stepSpill<Prop extends SpilledProp>(step: SpillStep<Prop>): {
  fallen: Map<number, SpilledProp>; grabbed: Map<number, Hand>;
} {
  const { eventsByBall, kind, dropped, before, carried, hands, from, to, secondsPerBeat, walking, attempt } = step;
  const fallen = new Map<number, SpilledProp>();
  const grabbed = new Map<number, Hand>();
  const firstDropBeat = Math.min(...[...dropped.values()].map(prop => prop.dropBeat));
  const flying = [...eventsByBall].flatMap(([id, events]) => {
    const event = dropped.has(id) ? undefined : flightInProgress(events, from, firstDropBeat);
    return event ? [{ id, event, end: Math.min(to, throwContactBeat(event)) }] : [];
  });
  const at = (event: ThrowEvent, beat: number) => sampleWorldThrow(event, beat - 1e-6, secondsPerBeat, walking);
  const paths = flying.map(({ event, end }) => ({ start: at(event, from), end: at(event, end) }));
  const knock = (index: number, other: { start: THREE.Vector3; end: THREE.Vector3; velocity: THREE.Vector3 }) => {
    const { id, event, end } = flying[index];
    const fraction = sweptSphereContact(paths[index].start, paths[index].end, other.start, other.end, KNOCK_DISTANCE[kind]);
    if (fraction === undefined) return undefined;
    const beat = THREE.MathUtils.lerp(from, end, fraction);
    const position = paths[index].start.clone().lerp(paths[index].end, fraction);
    const flightVel = flightVelocity(event, beat, secondsPerBeat, walking);
    const normal = other.start.clone().lerp(other.end, fraction).sub(position);
    if (normal.lengthSq() > 1e-12) {
      normal.normalize();
    } else {
      normal.copy(flightVel).sub(other.velocity);
      if (normal.lengthSq() > 1e-12) normal.normalize();
      else normal.set(0, 1, 0);
    }
    const velocities = collisionVelocities(flightVel, other.velocity, normal);
    fallen.set(id, { position, velocity: velocities.a, dropBeat: beat, knocked: true });
    return velocities.b;
  };
  flying.forEach(({ id }, index) => {
    // Knocked by one already falling, or by another still in its own flight.
    for (const [fallenId, prop] of dropped) {
      const start = before.get(fallenId);
      if (!start || carried.has(fallenId) || fallen.has(id)) continue;
      const bounced = knock(index, { start, end: prop.position, velocity: prop.velocity });
      if (bounced) prop.velocity.copy(bounced);
    }
    for (let other = index + 1; other < flying.length && !fallen.has(id); other++) {
      if (fallen.has(flying[other].id)) continue;
      const velocity = flightVelocity(flying[other].event, from, secondsPerBeat, walking);
      const bounced = knock(index, { ...paths[other], velocity });
      if (bounced) {
        const { dropBeat } = fallen.get(id)!;
        fallen.set(flying[other].id, { position: paths[other].start.clone(), velocity: bounced, dropBeat, knocked: true });
      }
    }
  });

  /** How many props a hand is holding at a beat, leaving one out. */
  const heldAt = (hand: Hand, beat: number, except: number) => {
    let held = [...carried.values(), ...grabbed.values()].filter(carrying => carrying === hand).length;
    for (const [id, events] of eventsByBall) {
      if (id === except || dropped.has(id) || fallen.has(id)) continue;
      const event = eventAtBeat(events, beat);
      if (!event) continue;
      if (isHoldEvent(event) || event.beat > firstDropBeat) {
        // A throw due after the drop is never made: the prop stays in the hand that caught it.
        const first = events.find(candidate => candidate.beat > firstDropBeat);
        if ((event.beat > firstDropBeat ? first ?? event : event).sourceHand === hand) held++;
      } else if (beat >= throwContactBeat(event) && event.destinationHand === hand) held++;
    }
    return held;
  };
  for (const { id, event } of flying) {
    const contact = throwContactBeat(event);
    if (contact > to || fallen.has(id) || event.value <= 2) continue;
    const held = heldAt(event.destinationHand, contact, id);
    if (!isMissedCatch(event) && roll(id, event.catchBeat, attempt, 0) < spillCatchChance(kind, held)) continue;
    // Off the edge of a full hand: up a little, on with some of its way, and out to one side.
    const arriving = flightVelocity(event, contact, secondsPerBeat, walking);
    const some = (purpose: number) => roll(id, event.catchBeat, attempt, purpose);
    fallen.set(id, {
      position: at(event, contact),
      velocity: new THREE.Vector3(
        arriving.x * 0.35 + (event.destinationHand === "left" ? 1 : -1) * (0.3 + some(1) * 0.9),
        0.7 + some(2) * 0.9,
        arriving.z * 0.35 + 0.1 + some(3) * 0.8,
      ),
      dropBeat: contact,
    });
  }

  for (const [id, prop] of dropped) {
    if (!prop.knocked || carried.has(id) || prop.velocity.y >= 0 || (to - prop.dropBeat) * secondsPerBeat < GRAB_AFTER_SECONDS) continue;
    for (const hand of ["left", "right"] as const) {
      if (grabbed.has(id) || prop.position.distanceTo(hands[hand]) > GRAB_DISTANCE) continue;
      // One already in a full hand's way is not reached for as well as a planned catch.
      if (roll(id, prop.dropBeat, attempt, 4) < SAVE_CHANCE[kind] * spillCatchChance(kind, heldAt(hand, to, id))) grabbed.set(id, hand);
    }
  }
  return { fallen, grabbed };
}
