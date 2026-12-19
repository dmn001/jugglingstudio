import { buildSchedule } from "./buildSchedule";
import type { ParsedSiteswap, PatternFit } from "./types";
import { findFlightCollision } from "../simulation/collisions";
import { defaultTempoForSiteswap } from "../simulation/defaultTempo";
import { isHoldEvent, liveFit, setLiveFit, USUAL_FIT } from "../simulation/trajectory";

/** Perfect throws, and the app's default 95%. */
export const CHECKED_COMPETENCES = [1, 0.95];

/** Whether a pattern juggles clear of collisions at the live settings, over 160 beats. */
export function isClear(
  pattern: ParsedSiteswap,
  competences: readonly number[],
  secondsPerBeat = 60 / defaultTempoForSiteswap(pattern.values),
): boolean {
  for (const competence of competences) {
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

/**
 * Crossing spacing moves each throw out by its height, which put a 33 over half a metre
 * from the middle, in the way of the low throws. This holds the tallest to the 6 cm that
 * a 9 moves out by default.
 */
function heldCrossingSpacing(pattern: ParsedSiteswap): number {
  const tallest = Math.max(0, ...pattern.values.filter(value => value % 2 !== 0));
  return tallest > 9 ? Math.floor(60 / (tallest - 3)) / 1000 : USUAL_FIT.crossingSpacing;
}

/**
 * The settings to try for a pattern that collides at the usual ones, in order. They are
 * general, not made for any siteswap: chosen from a search over some 320 siteswaps of 3 to
 * 18 props as the fewest that clear the most, then checked on 150 others. The first three
 * open the pattern out and hold the props a little longer, the second from a wider release.
 */
function presetFits(pattern: ParsedSiteswap): PatternFit[] {
  return [
    { ...USUAL_FIT, patternScale: 1.1, catchWidth: 0.65, releaseWidth: 0.12, dwell: 0.25 },
    { ...USUAL_FIT, patternScale: 1.1, catchWidth: 0.65, releaseWidth: 0.28, dwell: 0.25 },
    { ...USUAL_FIT, patternScale: 0.95, catchWidth: 0.8, releaseWidth: 0.12, dwell: 0.25 },
    { ...USUAL_FIT, patternScale: 0.95, catchWidth: 0.72, crossingSpacing: heldCrossingSpacing(pattern), dwell: -0.25 },
  ];
}

/**
 * The settings a pattern is juggled at: `usual` itself whenever that is clear, and
 * otherwise the first preset that is. A pattern nothing clears at every competence given is
 * `perfect` when something clears it at perfect throws, which it then needs. One that
 * always collides keeps `usual`. The prop type is the live one (see setPropType).
 */
export function patternFit(
  pattern: ParsedSiteswap,
  usual: PatternFit,
  competences: readonly number[] = CHECKED_COMPETENCES,
): { fit: PatternFit; perfect: boolean } {
  const saved = liveFit();
  try {
    setLiveFit(usual);
    // The default tempo follows the dwell, and a preset does not change the tempo.
    const secondsPerBeat = 60 / defaultTempoForSiteswap(pattern.values);
    const fits = [usual, ...presetFits(pattern)];
    const clearing = (levels: readonly number[]) => fits.find(fit => {
      setLiveFit(fit);
      return isClear(pattern, levels, secondsPerBeat);
    });
    const fit = clearing(competences);
    if (fit !== undefined) return { fit, perfect: false };
    const perfectFit = competences.some(level => level < 1) ? clearing([1]) : undefined;
    return { fit: perfectFit ?? usual, perfect: perfectFit !== undefined };
  } finally {
    setLiveFit(saved);
  }
}
