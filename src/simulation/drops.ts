import type { ThrowEvent } from "../core/types";
import { isHoldEvent } from "./trajectory";

/**
 * Missed catches. Competence shapes every throw (see trajectory.ts), but a thrown prop is
 * otherwise always caught, so a low setting showed only as wobbly throws until two props
 * happened to meet in the air. Below half competence a catch can now simply be missed: the
 * chance is nothing at 50 % and climbs, gently at first, to about one catch in seven at 0 %.
 * It is decided per throw from the throw itself, so a routine plays and exports the same
 * drops every time at the same setting, and a change to the slider applies from the next
 * throw rather than building up over time.
 */

/** The competence at and above which no catch is ever missed. */
export const MISS_FREE_COMPETENCE = 0.5;

/** The chance of missing one catch at the given competence (0 to 1). */
export function missChance(competence: number): number {
  const clamped = Math.min(Math.max(competence, 0), 1);
  if (clamped >= MISS_FREE_COMPETENCE) return 0;
  const shortfall = (MISS_FREE_COMPETENCE - clamped) / MISS_FREE_COMPETENCE;
  return 0.15 * shortfall * shortfall;
}

/**
 * Whether this throw's catch is missed. An ordinary throw is missed only when it was planned to
 * land out of reach (see skill.ts); the chance here is for the other styles and turns. Holds, the opening props held at the start, and
 * the short handed-across 1s and 2s are never missed: there is no catch to fumble.
 */
export function isMissedCatch(event: ThrowEvent): boolean {
  if (isHoldEvent(event) || event.openingHold || event.value <= 2) return false;
  if (event.landingError) return event.missed === true;
  return missRoll(event) < missChance(event.competence ?? 0.8);
}

/** A number in [0, 1) fixed by the throw, so the same throw is always missed or always caught. */
function missRoll(event: ThrowEvent): number {
  let value = Math.imul(Math.round(event.beat * 8), 0x27d4eb2d) ^ Math.imul(event.ballId + 7, 0x165667b1) ^
    Math.imul(event.value, 0x9e3779b1) ^ 0x5f356495;
  value ^= value >>> 15;
  value = Math.imul(value, 0x2c1b3c6d);
  value ^= value >>> 12;
  value = Math.imul(value, 0x297a2d39);
  value ^= value >>> 15;
  return (value >>> 0) / 4294967296;
}
