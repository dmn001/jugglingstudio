import { throwLook } from "./buildSchedule";
import { findClash } from "./patternFit";
import { slotOfThrow } from "./throwOverrides";
import type { ParsedSiteswap, Schedule, ThrowLanes, ThrowStyle } from "./types";
import { currentPropType, eventDwellBeats, liveFit, outsideColumnWidth, refreshNextStyles, throwReleaseBeat } from "../simulation/trajectory";

/**
 * The lanes a throw may fly in, in metres forward. None goes back, which would put the hands in the torso, and any
 * further is out of the arms' reach: the prop jumps to and from the hand.
 */
const LANES = [0, 0.08, 0.16, 0.24, 0.32];
/** How many layouts of each kind, straight and circling, to try before settling for the best so far: most patterns need a handful. */
const MAX_LAYOUTS = 60;
/**
 * At 95 % no two rounds are quite alike, so a near miss can take a thousand throws to become a hit. This is
 * as long as the page plays a pattern before it starts again; a routine's line is over long before that.
 */
export const WHOLE_RUN_BEATS = 4000;
/** Body throws have to be followed step by step, which is slow, so a pattern with any is checked for less. */
const BODY_THROW_BEATS = 600;
/** Answers already worked out: a routine is laid out many times over while its joins are chosen. */
const settled = new Map<string, { clear: boolean; throwLanes?: ThrowLanes }>();
const MAX_SETTLED = 100;
/**
 * The kinds of layout, in the order they are tried. A column stays straight, as 645's 6 does, if it can. A hand with two
 * in the air sends them up a little further out than they come down, still on the outside, so that they pass side by
 * side. Circling brings them down on the inside, as a reverse throw, so it is only for when neither is clear.
 */
const KINDS = [
  { circling: false, columnGap: 0, most: 1 }, { circling: false, columnGap: 0.2, most: 3 },
  { circling: false, columnGap: 0.28, most: 3 }, { circling: true, columnGap: 0, most: 3 },
] as const;
/** How many more layouts to try for one whose clubs or rings do not brush, once there is one that never drops. */
const MAX_POLISHED = 60;

/** How many steps one layout may take to find. */
const MAX_STEPS = 20_000;

/**
 * The first layout, in order, that keeps every pair of throws off the gaps they are known to collide at.
 * A gap is how many lanes the first is in front of the second.
 */
function findLayout(order: readonly number[], clashing: ReadonlySet<string>): number[] | undefined {
  const lanes: number[] = [];
  let steps = 0;
  const place = (at: number): boolean => {
    if (at === order.length) return true;
    if (++steps > MAX_STEPS) return false;
    const own = order[at];
    for (let lane = 0; lane < LANES.length; lane++) {
      if (order.slice(0, at).some(other => clashing.has(`${own},${other},${lane - lanes[other]}`))) continue;
      lanes[own] = lane;
      if (place(at + 1)) return true;
    }
    return false;
  };
  return place(0) ? lanes : undefined;
}

/**
 * Sets the lanes that keep a pattern's throws clear of each other, at the live settings, if its usual paths
 * do not. Those are chosen to be clear for a while, but a few siteswaps (7571, a8) still collide in the end at
 * 95 %, and so do many with a style or a path given to one throw: an 8 of 867 sent up a column goes up
 * it while another is coming down. A pattern that is clear is left exactly as it is. Throws that collide are
 * moved apart in depth, the ones nobody changed last, and same-hand throws made to circle if that is
 * not enough. Returns whether the pattern now juggles clear, if only for a while; one that cannot keeps
 * its usual paths.
 */
export function settleThrowLanes(pattern: ParsedSiteswap, competences: readonly number[],
  secondsPerBeat: number, style: ThrowStyle, beats = WHOLE_RUN_BEATS): boolean {
  const key = JSON.stringify([pattern.source, pattern.outsideIndexes, pattern.throwOverrides, competences,
    secondsPerBeat, style, beats, currentPropType, liveFit(), outsideColumnWidth]);
  let answer = settled.get(key);
  if (!answer) {
    answer = searchLanes({ ...pattern, throwLanes: undefined }, competences, secondsPerBeat, style, beats);
    if (settled.size >= MAX_SETTLED) settled.delete(settled.keys().next().value!);
    settled.set(key, answer);
  }
  pattern.throwLanes = answer.throwLanes;
  return answer.clear;
}

function searchLanes(pattern: ParsedSiteswap, competences: readonly number[],
  secondsPerBeat: number, style: ThrowStyle, beats: number): { clear: boolean; throwLanes?: ThrowLanes } {
  const styles = [style, ...Object.values(pattern.throwOverrides ?? {}).map(override => override.style)];
  if (styles.includes("albert") || styles.includes("trebla")) beats = Math.min(beats, BODY_THROW_BEATS);
  const shortClash = (candidate: ParsedSiteswap) => findClash(candidate, competences, secondsPerBeat, style);
  const bodyClash = (candidate: ParsedSiteswap) => findClash(candidate, [Math.min(...competences)], secondsPerBeat, style, undefined, true);
  // Perfect throws repeat themselves, so only the least of the competences needs the whole run.
  const longClash = (candidate: ParsedSiteswap) => Math.min(...competences) < 1
    ? findClash(candidate, [Math.min(...competences)], secondsPerBeat, style, beats) : undefined;
  const usualClash = shortClash(pattern);
  const usualRuns = !usualClash && !longClash(pattern);
  if (usualRuns && !bodyClash(pattern)) return { clear: true };
  const length = pattern.values.length;
  // Of an odd length, each throw is made by one hand and then the other.
  const round = length % 2 === 0 ? length : length * 2;
  /** The best layout that is not clear in every way: one that never drops, or else one clear for a while. */
  let runs: ThrowLanes | undefined;
  let nearly: ThrowLanes | undefined;
  /** Layouts looked at for real shapes once there is one that never drops. */
  let polished = 0;
  for (const { circling, columnGap, most } of KINDS) {
    let layouts = 0;
    for (const rounds of [1, 2, 3].slice(0, most)) {
      const places = round * rounds;
      const placeOf = (patternIndex: number) => ((patternIndex % places) + places) % places;
      const changed = (place: number) => Number(pattern.throwOverrides?.[place % length] !== undefined);
      const order = Array.from({ length: places }, (_, place) => place).sort((a, b) => changed(a) - changed(b) || a - b);
      const clashing = new Set<string>();
      while (layouts < MAX_LAYOUTS && polished < MAX_POLISHED) {
        const lanes = findLayout(order, clashing);
        if (!lanes) break;
        layouts++;
        if (runs) polished++;
        const throwLanes = { depths: lanes.map(lane => LANES[lane]), circling, columnGap };
        const candidate = { ...pattern, throwLanes };
        let clash = shortClash(candidate);
        if (!clash) {
          nearly ??= throwLanes;
          const body = bodyClash(candidate);
          // The whole run is slow to look over, so a layout that will not do anyway is only asked about it once.
          clash = body && runs ? body : longClash(candidate);
          if (!clash) {
            if (!body) return { clear: true, throwLanes };
            runs = throwLanes;
            clash = body;
          }
        }
        const [a, b] = clash.map(placeOf);
        // A throw that meets the same throw made a round before moves with it, whatever its lane.
        if (a === b) break;
        clashing.add(`${a},${b},${lanes[a] - lanes[b]}`);
        clashing.add(`${b},${a},${lanes[b] - lanes[a]}`);
      }
    }
  }
  // Clubs that brush are still caught, so paths that only brush are kept as they were.
  if (usualRuns) return { clear: true };
  if (runs) return { clear: true, throwLanes: runs };
  return { clear: !usualClash || nearly !== undefined, throwLanes: usualClash ? nearly : undefined };
}

/**
 * Gives every throw whose carry starts after `beat` the settings of its slot in `pattern`. Throws
 * already in flight, or whose carry is under way, are left completely alone, and so is a throw whose
 * path would change while its prop is on the way to it: the hand would have to catch it elsewhere.
 */
export function stampThrowOverrides(running: Schedule, pattern: ParsedSiteswap, baseStyle: ThrowStyle, beat: number): void {
  for (const events of running.eventsByBall.values()) {
    events.forEach((event, index) => {
      if (event.openingHold) return;
      const slot = slotOfThrow(event, pattern.values.length);
      if (slot === undefined || (!pattern.synchronousPairs && pattern.values[slot] !== event.value)) return;
      event.patternSlot = slot;
      if (beat >= throwReleaseBeat(event) - eventDwellBeats(event)) return;
      const look = throwLook(pattern, event.patternIndex!, event.value, event.sourceHand === event.destinationHand);
      const before = events[index - 1];
      if (before && Boolean(look.outside) !== Boolean(event.outside) && throwReleaseBeat(before) <= beat) return;
      event.style = look.style ?? baseStyle;
      event.customStyle = look.customStyle;
      event.spin = look.spin;
      event.outside = look.outside;
      event.circling = look.circling;
      event.columnGap = look.columnGap;
      // A turn or a style switch may have given the throw a lane of its own, which it keeps.
      event.depthOffset = (event.depthOffset ?? 0) - (event.patternDepth ?? 0) + (look.patternDepth ?? 0);
      event.patternDepth = look.patternDepth;
    });
  }
  refreshNextStyles(running.eventsByBall, beat);
  for (const events of running.eventsByBall.values()) {
    for (let i = 0; i < events.length - 1; i++) {
      if (beat >= throwReleaseBeat(events[i + 1]) - eventDwellBeats(events[i + 1])) continue;
      events[i].nextOutside = events[i + 1].outside ?? false;
      events[i].nextDepthOffset = events[i + 1].depthOffset ?? 0;
    }
  }
}
