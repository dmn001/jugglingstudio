import { buildSchedule } from "./buildSchedule";
import type { MillsDepth, ParsedSiteswap, PatternFit, ThrowStyle } from "./types";
import { findFlightCollision } from "../simulation/collisions";
import { defaultTempoForSiteswap } from "../simulation/defaultTempo";
import { findBodyClash } from "../simulation/propShapes";
import { currentPropType, eventAtBeat, isHoldEvent, liveFit, setLiveFit, USUAL_FIT } from "../simulation/trajectory";

/** Perfect throws, and the app's default 95%. */
export const CHECKED_COMPETENCES = [1, 0.95];

/** A pattern as it is without any throw settings, whose usual paths are known to juggle clear. */
export function withoutOverrides(pattern: ParsedSiteswap): ParsedSiteswap {
  return pattern.throwOverrides ? { ...pattern, throwOverrides: undefined, throwLanes: undefined } : pattern;
}

/** Whether a pattern juggles clear of collisions at the live settings, over 160 beats. */
export function isClear(
  pattern: ParsedSiteswap,
  competences: readonly number[],
  secondsPerBeat?: number,
  style?: ThrowStyle,
): boolean {
  return findClash(pattern, competences, secondsPerBeat, style) === undefined;
}

/** How many beats real club and ring shapes are looked at for: a few rounds show what every round will do. */
const BODY_BEATS = 48;

/** The first two throws of a pattern to collide in its first `beats`, by their patternIndex: by their middles, as a run
 * has it, or with `bodies` two clubs or rings that go through each other by their real shapes. */
export function findClash(
  pattern: ParsedSiteswap,
  competences: readonly number[],
  secondsPerBeat = 60 / defaultTempoForSiteswap(pattern.values),
  style?: ThrowStyle,
  beats = 160,
  bodies = false,
): [number, number] | undefined {
  for (const competence of competences) {
    const schedule = buildSchedule(pattern, { durationBeats: beats + 20 });
    let throwIndex = 0;
    for (const event of schedule.events) {
      event.competence = competence;
      event.patternBallCount = schedule.ballCount;
      if (style !== undefined && event.style === undefined) event.style = style;
      if (!isHoldEvent(event) && event.beat >= 0) event.throwIndex = throwIndex++;
    }
    for (const ballEvents of schedule.eventsByBall.values()) {
      for (let i = 0; i < ballEvents.length - 1; i++) {
        if (ballEvents[i + 1].style !== undefined || style !== undefined) {
          ballEvents[i].nextStyle = ballEvents[i + 1].style ?? style;
        }
      }
    }
    const collision = !bodies ? findFlightCollision(schedule, 0, beats, secondsPerBeat, false)
      : currentPropType === "ball" ? undefined
        : findBodyClash(schedule, 0, Math.min(beats, BODY_BEATS), secondsPerBeat, currentPropType);
    if (!collision) continue;
    const indexOf = (ballId: number) => eventAtBeat(schedule.eventsByBall.get(ballId)!, collision.beat)!.patternIndex!;
    return [indexOf(collision.ballA), indexOf(collision.ballB)];
  }
  return undefined;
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
 * The same for Mills Mess, whose throws meet at any width but have room in front of each other.
 * None moves a throw back, which put the hands in the torso. Chosen from 192 depths over 31
 * siteswaps with each prop, for clear arms as well as props, and checked on 60 others.
 */
const MILLS_DEPTHS: readonly MillsDepth[] = [
  { handLanes: 0.5, slots: [0.08, 0.08, 0] },
  { handLanes: 1.5, slots: [0.04, 0.04, 0.08] },
  { handLanes: 1.5, slots: [0, 0, 0.08] },
  { handLanes: 1, slots: [0.08, 0.12, 0] },
  { handLanes: 1.5, slots: [0.12, 0, 0] },
];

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
  style: "standard" | "millsMess" = "standard",
): { fit: PatternFit; perfect: boolean } {
  const saved = liveFit();
  try {
    setLiveFit(usual);
    // The default tempo follows the dwell, and a preset does not change the tempo.
    const secondsPerBeat = 60 / defaultTempoForSiteswap(pattern.values, style);
    const fits = [usual, ...(style === "millsMess"
      ? MILLS_DEPTHS.map(millsDepth => ({ ...usual, millsDepth }))
      : presetFits(pattern))];
    const clearing = (levels: readonly number[]) => fits.find(fit => {
      setLiveFit(fit);
      return isClear(pattern, levels, secondsPerBeat, style);
    });
    const fit = clearing(competences);
    if (fit !== undefined) return { fit, perfect: false };
    const perfectFit = competences.some(level => level < 1) ? clearing([1]) : undefined;
    return { fit: perfectFit ?? usual, perfect: perfectFit !== undefined };
  } finally {
    setLiveFit(saved);
  }
}
