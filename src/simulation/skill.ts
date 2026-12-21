import { scheduledTurnStands } from "../core/buildFiveUp360";
import type { Schedule, ThrowEvent } from "../core/types";
import { isHoldEvent, throwContactBeat } from "./trajectory";

/**
 * Skill below the usual 95 %. Mostly good throws, with a stray now and then: the arm reaches
 * wide for it, the next throw from that catch is a little worse, and the pattern settles again
 * or falls apart. At 95 % and above nothing here applies, and the throws are as they always were.
 *
 * Every throw's landing error is worked out from the throw itself and stored on it, never decided
 * during a frame, so pausing, rewinding, live play and exports all show the same run. Only
 * ordinary throws take part: turns and the other styles keep the older error model.
 */

export type SkillLevel = { level: 1 | 2 | 3 | 4 | 5; name: string; percent: number };

export const SKILL_LEVELS: readonly SkillLevel[] = [
  { level: 1, name: "Beginner", percent: 25 },
  { level: 2, name: "Shaky", percent: 50 },
  { level: 3, name: "Average", percent: 75 },
  { level: 4, name: "Solid", percent: 95 },
  { level: 5, name: "Perfect", percent: 100 },
];

/** The skill at and above which throws carry no planned strays. */
const STEADY_COMPETENCE = 0.95;

/** The level a percentage belongs to: an older link or routine line can hold any number. */
export function skillLevelFor(percent: number): SkillLevel {
  if (percent >= 100) return SKILL_LEVELS[4];
  if (percent >= 95) return SKILL_LEVELS[3];
  if (percent >= 63) return SKILL_LEVELS[2];
  if (percent >= 38) return SKILL_LEVELS[1];
  return SKILL_LEVELS[0];
}

/** Distances in metres. */
type Wobble = {
  /** Usual spread of a 3's landing point. */
  base: number;
  /** One stray in about this many throws. */
  every: number;
  /** How far off a stray lands, least and most. */
  stray: readonly [number, number];
  /** The share of a catch's error that is added to the spread of that prop's next throw. */
  carry: number;
  /** Beyond this the hand cannot reach. */
  reach: number;
};

const WOBBLE: Record<1 | 2 | 3, Wobble> = {
  3: { base: 0.03, every: 9, stray: [0.18, 0.27], carry: 0.3, reach: 0.5 },
  2: { base: 0.05, every: 5, stray: [0.22, 0.34], carry: 0.5, reach: 0.43 },
  1: { base: 0.13, every: 2, stray: [0.26, 0.42], carry: 0.9, reach: 0.36 },
};

/** The first beats are left without a stray, so a run gets going before it is tested. */
const SETTLED_BEATS = 4;

/** A number in [0, 1) fixed by the throw, the attempt and what it is for. */
function roll(a: number, b: number, run: number, purpose: number): number {
  let value = Math.imul(Math.round(a * 8) + 101, 0x27d4eb2d) ^ Math.imul(b + 7, 0x165667b1) ^
    Math.imul(run + 1, 0x9e3779b1) ^ Math.imul(purpose + 1, 0x5f356495);
  value = Math.imul(value ^ (value >>> 15), 0x2c1b3c6d);
  value = Math.imul(value ^ (value >>> 12), 0x297a2d39);
  return ((value ^ (value >>> 15)) >>> 0) / 4294967296;
}

/** Whether a throw takes its error from the plan rather than from the older model. */
function takesWobble(event: ThrowEvent, stands: readonly { startBeat: number; endBeat: number }[]): boolean {
  if (isHoldEvent(event) || event.openingHold || event.value < 3) return false;
  if (event.style !== undefined && event.style !== "standard") return false;
  return !stands.some(stand => event.catchBeat > stand.startBeat && event.beat < stand.endBeat);
}

/** Takes the planned errors off every throw after `fromBeat`. */
export function clearWobble(schedule: Schedule, fromBeat: number): void {
  for (const events of schedule.eventsByBall.values()) {
    for (let index = 0; index < events.length; index++) {
      const event = events[index];
      if (event.beat <= fromBeat) continue;
      delete event.landingError;
      delete event.missed;
      if (index > 0) {
        delete events[index - 1].nextLandingError;
        delete events[index - 1].nextCompetence;
      }
    }
  }
}

/**
 * Plans the landing error of every throw after `fromBeat` at the given skill. Throws up to then
 * keep what they have, and the trouble they were in carries on into the ones planned here.
 * `run` tells one attempt from the next, so picking up after a drop does not replay the drop.
 */
export function planWobble(schedule: Schedule, competence: number, fromBeat: number, run: number): void {
  clearWobble(schedule, fromBeat);
  if (competence >= STEADY_COMPETENCE) return;
  const wobble = WOBBLE[skillLevelFor(competence * 100).level as 1 | 2 | 3];
  const stands = scheduledTurnStands(schedule);
  const previous = new Map<number, ThrowEvent>();
  let count = 0;
  for (const event of [...schedule.events].sort((a, b) => a.beat - b.beat || a.ballId - b.ballId)) {
    const before = previous.get(event.ballId);
    previous.set(event.ballId, event);
    const takes = takesWobble(event, stands);
    const slot = count % wobble.every;
    const group = Math.floor(count / wobble.every);
    if (takes && event.beat >= SETTLED_BEATS) count++;
    if (event.beat <= fromBeat) continue;
    if (takes) {
      const stray = event.beat >= SETTLED_BEATS &&
        slot === Math.floor(roll(group, 0, run, 0) * wobble.every);
      event.competence = STEADY_COMPETENCE;
      event.landingError = landingError(event, before?.landingError, wobble, stray, run);
      const { x, y, z } = event.landingError;
      if (event.beat >= 0 && Math.hypot(x, y, z) > wobble.reach) event.missed = true;
    }
    if (before) {
      before.nextLandingError = event.landingError;
      before.nextCompetence = event.competence;
    }
  }
}

function landingError(event: ThrowEvent, trouble: ThrowEvent["landingError"], wobble: Wobble,
  stray: boolean, run: number): { x: number; y: number; z: number } {
  const chance = (purpose: number) => roll(event.beat, event.ballId, run, purpose);
  // Three rolls together: mostly near the middle, seldom far out.
  const spread = (purpose: number) => (chance(purpose) + chance(purpose + 1) + chance(purpose + 2) - 1.5) * 1.15;
  // A higher throw is harder to place, and more props leave less time to put one right.
  const height = (1 + 0.12 * Math.min(event.value - 3, 8)) * (1 + 0.2 * Math.max(0, (event.patternBallCount ?? 3) - 5));
  let size = (wobble.base + (trouble ? Math.hypot(trouble.x, trouble.y, trouble.z) * wobble.carry : 0)) * height;
  // The first few throws come from settled hands.
  size *= Math.min(1, Math.max(0.25, event.beat / SETTLED_BEATS));
  const error = { x: spread(1) * size, y: spread(4) * size * 0.6, z: spread(7) * size * 0.8 + size * 0.2 };
  if (stray) {
    const far = (wobble.stray[0] + chance(10) * (wobble.stray[1] - wobble.stray[0])) * (0.9 + 0.1 * height);
    // Mostly out to the catching side and forward, where a hand can go after it and where the
    // other props are not.
    const outward = event.destinationHand === "left" ? 1 : -1;
    const angle = (chance(11) * 110 - 25) * Math.PI / 180;
    error.x += outward * Math.cos(angle) * far;
    error.z += Math.sin(angle) * far;
    error.y += (chance(12) - 0.5) * far * 0.4;
  }
  return error;
}

/** Reaches shorter than this are made with the arm alone. */
const LEAN_FROM = 0.08;

/**
 * How far the body leans after wide throws at this beat, in metres of reach to the juggler's left
 * (`side`) and front (`forward`). It eases in as the prop comes down and out after the catch.
 */
export function wobbleLean(events: readonly ThrowEvent[], beat: number, lastThrowBeat = Infinity): { side: number; forward: number } {
  const lean = { side: 0, forward: 0 };
  for (const event of events) {
    if (!event.landingError || event.beat > lastThrowBeat || event.beat > beat || event.catchBeat < beat - 3) continue;
    const contact = throwContactBeat(event);
    const weight = beat < contact ? ease(1 - (contact - beat) / 1.3) : ease(1 - (beat - contact) / 1.6);
    const { x, z } = event.landingError;
    const distance = Math.hypot(x, z);
    if (weight <= 0 || distance <= LEAN_FROM) continue;
    const share = weight * (distance - LEAN_FROM) / distance;
    lean.side += x * share;
    lean.forward += z * share;
  }
  return lean;
}

function ease(t: number): number {
  const clamped = Math.min(Math.max(t, 0), 1);
  return clamped * clamped * (3 - 2 * clamped);
}
