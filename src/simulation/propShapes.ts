import * as THREE from "three";
import type { Schedule, ThrowEvent } from "../core/types";
import { flightVelocity } from "./collisions";
import { sampleWorldThrow } from "./bodyMotion";
import { clubFlightAxis, clubFlightPlaneNormal, clubFlightTurns, sampleClubFlightOrientation } from "./clubSwing";
import { eventAtBeat, flightProgress, isHoldEvent, throwContactBeat, throwReleaseBeat } from "./trajectory";

/**
 * Clubs and rings meeting in the air by their real shapes. Patterns are planned with props as
 * small balls about their centres (see collisions.ts), which leaves clean clubs and rings clear of
 * each other too. A throw that goes astray is another matter: its handle can catch a club whose
 * middle it misses by a long way. So this looks only at pairs with such a throw in them.
 */

/** A club's radius along its length from knob to base, in metres from its middle: see createPX3Club. */
const CLUB_PROFILE = [
  [-0.312, 0.012], [-0.295, 0.017], [-0.27, 0.009], [-0.08, 0.014], [-0.062, 0.014], [0, 0.027],
  [0.075, 0.043], [0.105, 0.045], [0.165, 0.04], [0.217, 0.033],
] as const;
const CLUB_FROM = CLUB_PROFILE[0][0];
const CLUB_TO = CLUB_PROFILE[CLUB_PROFILE.length - 1][0];
const RING_OUTER_RADIUS = 0.16;
/** How hard each is to set spinning: the square of its radius of gyration, in square metres. */
const GYRATION: Record<"club" | "ring", number> = { club: 0.018, ring: 0.0105 };
/** How much of the speed they meet at comes back. */
const BOUNCE = 0.25;
/**
 * The least change of speed that counts as a knock, in metres a second. A club brushed more lightly
 * than this still comes down within reach. Rings only ever meet flat, never fast, but are light and
 * go through each other to look at, so less will do.
 */
const KNOCK_SPEED: Record<"club" | "ring", number> = { club: 1, ring: 0.4 };
/** Tested at the same moments whatever the frame rate, so an export has the clashes playback had. */
const STEPS_PER_BEAT = 128;

export type PropPose = { position: THREE.Vector3; quaternion: THREE.Quaternion };
export type Touch = { point: THREE.Vector3; /** From the first prop towards the second. */ normal: THREE.Vector3 };

export function clubRadius(along: number): number {
  for (let index = 1; index < CLUB_PROFILE.length; index++) {
    const [to, radius] = CLUB_PROFILE[index];
    const [from, before] = CLUB_PROFILE[index - 1];
    if (along <= to) return THREE.MathUtils.lerp(before, radius, THREE.MathUtils.clamp((along - from) / (to - from), 0, 1));
  }
  return CLUB_PROFILE[CLUB_PROFILE.length - 1][1];
}

const axisOf = (pose: PropPose, axis: "y" | "z") =>
  new THREE.Vector3(0, axis === "y" ? 1 : 0, axis === "z" ? 1 : 0).applyQuaternion(pose.quaternion);

/** Points along a club close enough together that nothing slips between them, and its radius at each. */
const CLUB_STATIONS = Array.from({ length: 23 }, (_, index) => {
  const along = THREE.MathUtils.lerp(CLUB_FROM, CLUB_TO, index / 22);
  return { along, radius: clubRadius(along) };
});

/** Where two clubs touch, if they do: the place they are deepest into each other along their lengths. */
export function clubsTouch(a: PropPose, b: PropPose): Touch | undefined {
  const between = a.position.clone().sub(b.position);
  if (between.lengthSq() > 0.66 ** 2) return undefined;
  const u = axisOf(a, "y"), v = axisOf(b, "y");
  let gap = 0;
  let touch: Touch | undefined;
  const onA = new THREE.Vector3(), normal = new THREE.Vector3();
  for (const { along, radius } of CLUB_STATIONS) {
    onA.copy(a.position).addScaledVector(u, along);
    const t = THREE.MathUtils.clamp(normal.copy(onA).sub(b.position).dot(v), CLUB_FROM, CLUB_TO);
    normal.copy(b.position).addScaledVector(v, t).sub(onA);
    const distance = normal.length();
    const apart = distance - radius - clubRadius(t);
    if (apart > gap || distance < 1e-6) continue;
    gap = apart;
    const away = normal.clone().divideScalar(distance);
    touch = { point: onA.clone().addScaledVector(away, radius), normal: away };
  }
  return touch;
}

/** Two rings side by side touch when one goes through the flat of the other: any overlap crosses a rim. */
export function ringsTouch(a: PropPose, b: PropPose, a0: PropPose, b0: PropPose): Touch | undefined {
  const axis = axisOf(a, "z");
  const now = b.position.clone().sub(a.position), before = b0.position.clone().sub(a0.position);
  const side = now.dot(axis), sideBefore = before.dot(axis);
  if (Math.sign(side) === Math.sign(sideBefore)) return undefined;
  const flat = now.addScaledVector(axis, -side);
  const apart = flat.length();
  if (apart >= 2 * RING_OUTER_RADIUS) return undefined;
  const normal = axis.multiplyScalar(Math.sign(sideBefore) || 1);
  // The rims cross at two places level with the middle of the overlap; the upper one is taken.
  const across = apart < 1e-6 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3().crossVectors(normal, flat).normalize();
  if (across.y < 0) across.negate();
  const point = a.position.clone().addScaledVector(flat, 0.5)
    .addScaledVector(across, Math.sqrt(RING_OUTER_RADIUS ** 2 - (apart / 2) ** 2));
  return { point, normal };
}

export type KnockedProp = PropPose & { ballId: number; velocity: THREE.Vector3; angularVelocity: THREE.Vector3 };
export type ShapeCollision = { beat: number; props: [KnockedProp, KnockedProp] };

/** Gives both props their motion after a knock; false, and no change, for a brush. Struck off-centre, a prop is spun more and pushed less. */
export function knockApart(kind: "club" | "ring", a: KnockedProp, b: KnockedProp, { point, normal }: Touch): boolean {
  const armA = point.clone().sub(a.position), armB = point.clone().sub(b.position);
  const speedAt = (prop: KnockedProp, arm: THREE.Vector3) => prop.velocity.clone().add(prop.angularVelocity.clone().cross(arm));
  const closing = speedAt(b, armB).sub(speedAt(a, armA)).dot(normal);
  const turnA = armA.cross(normal), turnB = armB.cross(normal);
  const push = -(1 + BOUNCE) * closing / (2 + (turnA.lengthSq() + turnB.lengthSq()) / GYRATION[kind]);
  if (push < KNOCK_SPEED[kind]) return false;
  a.velocity.addScaledVector(normal, -push);
  b.velocity.addScaledVector(normal, push);
  a.angularVelocity.addScaledVector(turnA, -push / GYRATION[kind]);
  b.angularVelocity.addScaledVector(turnB, push / GYRATION[kind]);
  return true;
}

/**
 * The first time after `startBeat`, up to `endBeat`, that a stray club or ring touches another in
 * the air. `turnedAt` gives the way a prop is turned part way through its flight.
 */
export function findShapeCollision(schedule: Schedule, startBeat: number, endBeat: number, secondsPerBeat: number,
  walking: boolean, kind: "club" | "ring",
  turnedAt: (event: ThrowEvent, beat: number) => THREE.Quaternion | undefined): ShapeCollision | undefined {
  const stepBeats = 1 / STEPS_PER_BEAT;
  const inTheAir = (event: ThrowEvent, beat: number) => throwReleaseBeat(event) < beat - stepBeats && throwContactBeat(event) > beat;
  for (let step = Math.floor(startBeat * STEPS_PER_BEAT) + 1; step <= endBeat * STEPS_PER_BEAT; step++) {
    const beat = step * stepBeats;
    const flying: { event: ThrowEvent; position: THREE.Vector3 }[] = [];
    for (const events of schedule.eventsByBall.values()) {
      const event = eventAtBeat(events, beat);
      if (event && !isHoldEvent(event) && inTheAir(event, beat)) {
        flying.push({ event, position: sampleWorldThrow(event, beat, secondsPerBeat, walking) });
      }
    }
    for (let i = 0; i < flying.length; i++) for (let j = i + 1; j < flying.length; j++) {
      const pair = [flying[i], flying[j]] as const;
      if (!pair[0].event.landingError && !pair[1].event.landingError) continue;
      if (pair[0].position.distanceToSquared(pair[1].position) > 0.66 ** 2) continue;
      const poses = pair.map(({ event, position }) => ({ position, quaternion: turnedAt(event, beat) }));
      const before = pair.map(({ event }) => ({
        position: sampleWorldThrow(event, beat - stepBeats, secondsPerBeat, walking), quaternion: turnedAt(event, beat - stepBeats),
      }));
      if (![...poses, ...before].every((pose): pose is PropPose => pose.quaternion !== undefined)) continue;
      const [a, b] = poses as PropPose[], [a0, b0] = before as PropPose[];
      const touch = kind === "club" ? clubsTouch(a, b) : ringsTouch(a, b, a0, b0);
      if (!touch) continue;
      const moving = (index: 0 | 1, pose: PropPose, from: PropPose): KnockedProp => ({
        ...pose, ballId: pair[index].event.ballId,
        velocity: flightVelocity(pair[index].event, beat, secondsPerBeat, walking),
        angularVelocity: spinBetween(from.quaternion, pose.quaternion, stepBeats * secondsPerBeat),
      });
      const props: [KnockedProp, KnockedProp] = [moving(0, a, a0), moving(1, b, b0)];
      if (knockApart(kind, ...props, touch)) return { beat, props };
    }
  }
}

function spinBetween(from: THREE.Quaternion, to: THREE.Quaternion, seconds: number): THREE.Vector3 {
  const turn = to.clone().multiply(from.clone().invert());
  if (turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
  const axis = new THREE.Vector3(turn.x, turn.y, turn.z);
  const sine = axis.length();
  return sine < 1e-9 ? axis.set(0, 0, 0) : axis.multiplyScalar(2 * Math.atan2(sine, turn.w) / sine / seconds);
}

/** How far forward a club is tipped, and out to its hand's side, as an ordinary throw lets it go; it lands the same way. */
const CLUB_TIP = { inside: { forward: 0.96, out: 0.3 }, outside: { forward: 0.8, out: 0.89 } } as const;
const CLUB_AXIS = new THREE.Vector3(0, 1, 0);
/** How close to one plane two rings fly when they are drawn through each other. */
const RING_THICKNESS_METRES = 0.012;
/** How often flights are looked at: a club's width is a lot less than it moves between two beats, but it turns slowly. */
const CLEAN_STEPS_PER_BEAT = 16;

/** The way a club is turned part way through an ordinary throw, near enough without the arms: see JugglingRenderer. */
function cleanClubTurn(event: ThrowEvent, beat: number): THREE.Quaternion {
  const lean = (hand: "left" | "right") => {
    const { forward, out } = CLUB_TIP[event.outside ? "outside" : "inside"];
    const side = Math.sin(out) * (hand === "left" ? 1 : -1);
    const axis = new THREE.Vector3(side, Math.cos(out) * Math.cos(forward), Math.cos(out) * Math.sin(forward));
    return new THREE.Quaternion().setFromUnitVectors(CLUB_AXIS, axis);
  };
  const plane = clubFlightPlaneNormal(clubFlightAxis("standard", event.value, event.sourceHand, event.destinationHand));
  return sampleClubFlightOrientation(lean(event.sourceHand), lean(event.destinationHand), plane, flightProgress(event, beat),
    clubFlightTurns(event.value, "standard", event.patternBallCount, event.spin));
}

/**
 * The first time two clubs or rings thrown the ordinary way go through each other by their real shapes, though their
 * middles pass clear. Only to choose how a pattern is laid out: in a run it is no drop, as the props are planned by their middles.
 */
export function findBodyClash(schedule: Schedule, startBeat: number, endBeat: number, secondsPerBeat: number,
  kind: "club" | "ring"): { beat: number; ballA: number; ballB: number } | undefined {
  const reach = (kind === "club" ? CLUB_TO - CLUB_FROM : 2 * RING_OUTER_RADIUS) ** 2;
  const flights = [...schedule.eventsByBall.values()].map(events => events
    .filter(event => !isHoldEvent(event) && event.value >= 3 && (event.style ?? "standard") === "standard" && Number.isFinite(event.catchBeat))
    .map(event => ({ event, from: throwReleaseBeat(event), to: throwContactBeat(event) }))
    .filter(({ from, to }) => to > startBeat && from < endBeat));
  const at = flights.map(() => 0);
  for (let step = Math.ceil(startBeat * CLEAN_STEPS_PER_BEAT); step <= endBeat * CLEAN_STEPS_PER_BEAT; step++) {
    const beat = step / CLEAN_STEPS_PER_BEAT;
    const flying: { event: ThrowEvent; position: THREE.Vector3; turn?: THREE.Quaternion }[] = [];
    flights.forEach((own, ball) => {
      while (at[ball] < own.length && own[at[ball]].to <= beat) at[ball]++;
      const flight = own[at[ball]];
      if (flight && flight.from < beat) flying.push({ event: flight.event, position: sampleWorldThrow(flight.event, beat, secondsPerBeat, false) });
    });
    for (let i = 0; i < flying.length; i++) for (let j = i + 1; j < flying.length; j++) {
      const a = flying[i], b = flying[j];
      if (a.position.distanceToSquared(b.position) > reach) continue;
      const touching = kind === "club"
        ? clubsTouch({ position: a.position, quaternion: a.turn ??= cleanClubTurn(a.event, beat) },
          { position: b.position, quaternion: b.turn ??= cleanClubTurn(b.event, beat) })
        : Math.abs(a.position.x - b.position.x) < RING_THICKNESS_METRES;
      if (touching) return { beat, ballA: a.event.ballId, ballB: b.event.ballId };
    }
  }
  return undefined;
}
