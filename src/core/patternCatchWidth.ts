import { buildSchedule } from "./buildSchedule";
import { routinePatterns } from "./buildRoutineScript";
import type { ParsedSiteswap } from "./types";
import { validateSiteswap } from "./validateSiteswap";
import { findFlightCollision } from "../simulation/collisions";
import { defaultTempoForSiteswap } from "../simulation/defaultTempo";
import {
  catchWidth,
  currentPropType,
  defaultCatchWidthCm,
  isHoldEvent,
  setCatchWidth,
  setPropType,
} from "../simulation/trajectory";

type Prop = "ball" | "club" | "ring";

/** The width the props were always caught at, which every pattern was checked clear at. */
const WIDEST_CM = 65;
/** Hard upper fallback (the Catch width slider's max) for patterns that collide up to 65 cm. */
const MAX_FALLBACK_CM = 80;
/** The narrowest catch width the search considers when pulling inward from WIDEST_CM. */
const NARROWEST_CM = 42;
/** Coarse stride used to locate an interior collision-free band before refining its edges. */
const PROBE_STEP_CM = 3;

/**
 * Club patterns that start narrower than the 65 cm clubs are otherwise caught at, by
 * their siteswap in any rotation. 645 juggles clear at 50 cm, and the collision check
 * below still opens it out should that ever change.
 */
const CLUB_PATTERN_WIDTH_CM: Record<string, number> = { "645": 50 };

/** A club pattern's own starting width, when it has one: 456 and 564 are 645 too. */
function clubPatternWidthCm(pattern: ParsedSiteswap): number | undefined {
  if (pattern.synchronousPairs) return undefined;
  const { values } = pattern;
  for (let shift = 0; shift < values.length; shift += 1) {
    const key = [...values.slice(shift), ...values.slice(0, shift)].join("");
    if (key in CLUB_PATTERN_WIDTH_CM) return CLUB_PATTERN_WIDTH_CM[key];
  }
  return undefined;
}

/**
 * Whether a pattern juggles clear of collisions at a catch width, at perfect throws and
 * at the app's default 95%, over the same 160 beats the preset tests check.
 */
function clearAt(pattern: ParsedSiteswap, cm: number): boolean {
  setCatchWidth(cm / 100);
  const secondsPerBeat = 60 / defaultTempoForSiteswap(pattern.values);
  for (const competence of [1, 0.95]) {
    const schedule = buildSchedule(pattern, { durationBeats: 180 });
    let throwIndex = 0;
    for (const event of schedule.events) {
      event.competence = competence;
      event.patternBallCount = schedule.ballCount;
      if (!isHoldEvent(event) && event.beat >= 0) event.throwIndex = throwIndex++;
    }
    if (findFlightCollision(schedule, 0, 160, secondsPerBeat, false)) return false;
  }
  return true;
}

function preferredCatchWidthCm(pattern: ParsedSiteswap, prop: Prop): number {
  const validation = validateSiteswap(pattern);
  if (!validation.valid) return WIDEST_CM;
  return (prop === "club" ? clubPatternWidthCm(pattern) : undefined)
    ?? defaultCatchWidthCm(prop, validation.ballCount);
}

/**
 * Finds a clear catch width inside [minCm, WIDEST_CM) when both the preferred width
 * and WIDEST_CM collide (for example 678912345, where 3 collides with 4 below 53 cm
 * and 5 collides with 6 above 61 cm). Centers within a bounded clear band so 95%
 * competence has margin on both sides.
 */
function interiorClearWidthCm(
  pattern: ParsedSiteswap,
  preferred: number,
  minCm = NARROWEST_CM,
): number | undefined {
  let hit: number | undefined;
  let upperColliding = WIDEST_CM;
  for (let probe = WIDEST_CM - PROBE_STEP_CM; probe >= minCm; probe -= PROBE_STEP_CM) {
    if (probe === preferred) {
      upperColliding = probe;
      continue;
    }
    if (clearAt(pattern, probe)) {
      hit = probe;
      break;
    }
    upperColliding = probe;
  }
  if (hit === undefined) return undefined;

  // Refine the upper edge of the clear band: `hit` is clear, `upperColliding` collides.
  let high = hit;
  let highFail = upperColliding;
  while (highFail - high > 1) {
    const middle = Math.floor((high + highFail) / 2);
    if (clearAt(pattern, middle)) high = middle;
    else highFail = middle;
  }

  // Locate a colliding lower bound, if one exists within [minCm, hit).
  let lowClear = hit;
  let lowFail: number | undefined = preferred < hit && preferred >= minCm - 1 ? preferred : undefined;
  if (lowFail === undefined) {
    for (let probe = hit - PROBE_STEP_CM; probe >= minCm; probe -= PROBE_STEP_CM) {
      if (clearAt(pattern, probe)) {
        lowClear = probe;
      } else {
        lowFail = probe;
        break;
      }
    }
    if (lowFail === undefined && lowClear > minCm && !clearAt(pattern, minCm)) {
      lowFail = minCm;
    }
  }

  // Unbounded below: stay close to the widest end, stepping 1 cm clear of the upper cliff.
  if (lowFail === undefined) return Math.max(minCm, high - 1);

  // Refine the lower edge: `lowFail` collides, `lowClear` is clear.
  let low = lowClear;
  while (low - lowFail > 1) {
    const middle = Math.round((lowFail + low) / 2);
    if (clearAt(pattern, middle)) low = middle;
    else lowFail = middle;
  }
  return Math.round((low + high) / 2);
}

/**
 * Narrowest clear catch width in (WIDEST_CM, MAX_FALLBACK_CM], for patterns such as
 * 963, 9753, 993, and b9753 that collide at 65 cm and clear a few centimetres wider.
 */
function widerClearWidthCm(pattern: ParsedSiteswap): number | undefined {
  if (!clearAt(pattern, MAX_FALLBACK_CM)) return undefined;
  let colliding = WIDEST_CM;
  let clear = MAX_FALLBACK_CM;
  while (clear - colliding > 1) {
    const middle = Math.round((colliding + clear) / 2);
    if (clearAt(pattern, middle)) clear = middle;
    else colliding = middle;
  }
  return clear;
}

/**
 * The catch width, in centimetres, a pattern starts with. Its count's own width
 * (defaultCatchWidthCm) when it juggles clear there, which every cascade and nearly every
 * siteswap does. A few mixed-height patterns need more room: in 753 at 50 cm the 3 comes
 * down right over the hand as it throws the 7. Those open to the narrowest width that is
 * clear, never past the 65 cm everything was always caught at, so narrowing the catch
 * never adds a collision. When both the count's width and 65 cm collide, we pick the
 * centre of an interior clear band if one exists (e.g. 678912345), or open past 65 cm
 * up to MAX_FALLBACK_CM when only a wider catch clears (e.g. 963, 9753, 993, b9753).
 */
export function patternCatchWidthCm(pattern: ParsedSiteswap, prop: Prop): number {
  const validation = validateSiteswap(pattern);
  if (!validation.valid) return WIDEST_CM;
  const preferred = preferredCatchWidthCm(pattern, prop);
  const savedWidth = catchWidth;
  const savedProp = currentPropType;
  setPropType(prop);
  try {
    if (clearAt(pattern, preferred)) return preferred;
    if (preferred < WIDEST_CM && clearAt(pattern, WIDEST_CM)) {
      // Narrowest clear width: the preferred one collides and the widest is clear.
      let colliding = preferred;
      let clear = WIDEST_CM;
      while (clear - colliding > 1) {
        const middle = Math.round((colliding + clear) / 2);
        if (clearAt(pattern, middle)) clear = middle;
        else colliding = middle;
      }
      return clear;
    }
    if (preferred < WIDEST_CM) {
      return interiorClearWidthCm(pattern, preferred, preferred + 1)
        ?? widerClearWidthCm(pattern)
        ?? interiorClearWidthCm(pattern, preferred, NARROWEST_CM)
        ?? preferred;
    }
    // Preferred is already WIDEST_CM (clubs/rings): compare pulling narrower vs opening
    // wider and pick whichever stays closer to 65 cm (e.g. 59 cm for 678912345, 71 cm
    // for 963 instead of a cramped 43 cm).
    const narrower = interiorClearWidthCm(pattern, preferred, NARROWEST_CM);
    const wider = widerClearWidthCm(pattern);
    if (narrower !== undefined && wider !== undefined) {
      return WIDEST_CM - narrower <= wider - WIDEST_CM ? narrower : wider;
    }
    return narrower ?? wider ?? preferred;
  } finally {
    setCatchWidth(savedWidth);
    setPropType(savedProp);
  }
}

/** The catch width for a routine: the widest any of its pattern lines needs, unless a line had to narrow. */
export function routineCatchWidthCm(script: string, prop: Prop): number | undefined {
  const patterns = routinePatterns(script);
  if (patterns.length === 0) return undefined;
  const entries = patterns.map(pattern => ({
    pattern,
    preferred: preferredCatchWidthCm(pattern, prop),
    width: patternCatchWidthCm(pattern, prop),
  }));
  const widest = Math.max(...entries.map(entry => entry.width));
  const narrowed = entries.filter(entry => entry.width < entry.preferred);
  if (narrowed.length === 0) return widest;
  const ceiling = Math.min(...narrowed.map(entry => entry.width));
  if (widest <= ceiling) return widest;
  const savedWidth = catchWidth;
  const savedProp = currentPropType;
  setPropType(prop);
  try {
    return patterns.every(pattern => clearAt(pattern, ceiling)) ? ceiling : widest;
  } finally {
    setCatchWidth(savedWidth);
    setPropType(savedProp);
  }
}
