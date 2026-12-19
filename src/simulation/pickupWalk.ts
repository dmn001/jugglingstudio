import * as THREE from "three";

/**
 * The walk a juggler takes to pick up dropped props before the routine starts again: which
 * props in what order and where to stand for each, and how the feet step along the way. Pure,
 * so it can be tested without a renderer; JugglingRenderer drives the walk itself.
 */

/** One stop on the walk: a prop to pick up (with the hand that takes it), or the way home. */
export type PickupStop = { ballId: number | undefined; stand: THREE.Vector3; prop?: THREE.Vector3; hand: "left" | "right" };

/** How fast the juggler walks to fetch dropped props, in metres a second: an unhurried stroll. */
export const PICKUP_WALK_SPEED = 1.1;
/** How long bending down for a prop and straightening up again takes, in seconds. */
export const PICKUP_BEND_SECONDS = 1.6;
/** How far one foot lands ahead of the other while fetching props, in metres. */
export const PICKUP_STEP = 0.5;

/**
 * The stops on a walk to pick up dropped props: each prop, nearest first from wherever the
 * last one was, taken alternately in the right and left hand, with the juggler stopping a
 * step short of it so it lies in front of that hand; and last the spot the routine starts
 * from, which has no prop.
 */
export function planPickupRoute(
  start: THREE.Vector3,
  dropped: ReadonlyMap<number, { position: THREE.Vector3 }>,
  home: THREE.Vector3,
): PickupStop[] {
  const left = [...dropped.entries()].map(([ballId, ball]) => ({ ballId, at: ball.position.clone().setY(0) }));
  const route: PickupStop[] = [];
  const here = start.clone().setY(0);
  while (left.length > 0) {
    left.sort((a, b) => a.at.distanceTo(here) - b.at.distanceTo(here));
    const next = left.shift()!;
    const hand: "left" | "right" = route.length % 2 === 0 ? "right" : "left";
    const approach = next.at.clone().sub(here);
    if (approach.lengthSq() < 1e-6) approach.set(0, 0, 1);
    approach.normalize();
    // The body's left (its +x) when facing along the approach; the right hand is the other way.
    const bodyLeft = new THREE.Vector3(approach.z, 0, -approach.x);
    const stand = next.at.clone()
      .addScaledVector(approach, -0.42)
      .addScaledVector(bodyLeft, hand === "left" ? -0.2 : 0.2);
    route.push({ ballId: next.ballId, stand, prop: dropped.get(next.ballId)!.position.clone(), hand });
    here.copy(stand);
  }
  route.push({ ballId: undefined, stand: home.clone().setY(0), hand: "right" });
  return route;
}

/**
 * Where one foot is along a straight walk of `length` metres once the body has gone
 * `travelled` of it: planted for half its cycle while the body passes over it, then swung a
 * stride forwards, lifted at the middle of the swing. `phase` is 0 for one foot and 0.5 for
 * the other, so they take turns.
 */
export function pickupFootStep(travelled: number, phase: number, length: number): { along: number; lift: number } {
  const stride = PICKUP_STEP * 2;
  const cycle = (travelled + PICKUP_STEP / 2) / stride + phase;
  const count = Math.floor(cycle);
  const within = cycle - count;
  const planted = (count - phase) * stride;
  if (within < 0.5) return { along: THREE.MathUtils.clamp(planted, 0, length), lift: 0 };
  const swing = (within - 0.5) / 0.5;
  const eased = swing * swing * (3 - 2 * swing);
  return {
    along: THREE.MathUtils.clamp(planted + stride * eased, 0, length),
    lift: Math.sin(Math.PI * swing) * 0.07,
  };
}
