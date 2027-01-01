import { markCrossingPairs } from "./crossingPairs";
import { resolveOutsideOverride } from "./throwOverrides";
import type { Hand, ParsedSiteswap, Schedule, ThrowEvent } from "./types";
import { validateSiteswap } from "./validateSiteswap";

function modulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

export function handAtBeat(beat: number): Hand {
  return modulo(beat, 2) === 0 ? "right" : "left";
}

// A half-shower alternates two distinct odd heights, possibly written as
// repeated pairs (7373) or with the opposite starting hand (37).
export function halfShowerHighValue(pattern: ParsedSiteswap): number | undefined {
  const [a, b] = pattern.values;
  if (pattern.synchronousPairs || pattern.values.length % 2 !== 0 ||
      a === b || Math.min(a, b) < 3 || a % 2 !== 1 || b % 2 !== 1 ||
      !pattern.values.every((value, index) => value === (index % 2 === 0 ? a : b))) {
    return undefined;
  }
  return Math.max(a, b);
}

/**
 * Whether the throw at `index` of a pattern goes to the outside column: by its
 * position when the pattern names one (outsideIndexes), otherwise by its value.
 */
export function isOutsideSlot(pattern: ParsedSiteswap, index: number, value: number): boolean {
  const slot = pattern.synchronousPairs
    ? modulo(index, pattern.synchronousPairs.length * 2)
    : modulo(index, pattern.values.length);
  const defaultOutside = pattern.outsideIndexes !== undefined
    ? pattern.outsideIndexes.includes(modulo(index, pattern.values.length))
    : outsideThrowValues(pattern).includes(value);
  return resolveOutsideOverride(pattern.throwOverrides?.[slot], defaultOutside);
}

/**
 * Values thrown as fountain throws: every throw of an asynchronous pattern whose
 * throws all stay in their own hand (4, 6, 8, 64, a6). Those lines keep each hand's
 * column apart (see isFountainThrow in trajectory.ts); a lone even throw inside a
 * crossing pattern (the 6 of 756) does not, since its hand is also crossing props.
 */
export function fountainThrowValues(pattern: ParsedSiteswap): number[] {
  if (pattern.synchronousPairs || !pattern.values.every(value => value % 2 === 0)) return [];
  return pattern.values.filter(value => value >= 4);
}

/**
 * Values the pattern throws to the outside column: the high side of a
 * half-shower, and the tallest even throw of a mixed pattern such as 645. Every
 * builder that lays throws out must apply this, so a routine line keeps the same
 * paths as the pattern on its own.
 */
export function outsideThrowValues(pattern: ParsedSiteswap): number[] {
  const high = halfShowerHighValue(pattern);
  const isMixed = pattern.values.some(v => v >= 4 && v % 2 === 0) && pattern.values.some(v => v >= 3 && v % 2 !== 0);
  const tallestEven = isMixed ? Math.max(...pattern.values.filter(v => v % 2 === 0)) : undefined;
  return [
    ...(high === undefined ? [] : [high]),
    ...(tallestEven !== undefined && !stacksOutside(pattern, tallestEven) ? [tallestEven] : []),
  ];
}

/**
 * Whether a hand would have two of these same-hand throws in the air at once. An
 * outside throw back to its own hand rises and falls in one narrow column, so a second
 * one there (663's two 6s, 744's two 4s, 867's 8 thrown again before the last is
 * caught) meets the first on the way up; those stay ordinary same-hand throws, which
 * rise on the inside and fall on the outside, as a fountain's do.
 */
function stacksOutside(pattern: ParsedSiteswap, value: number): boolean {
  // Two periods cover both hands' throws; a throw's next turn from the same hand is
  // the gap to the next of these on a beat of the same parity, one lap on at most.
  const cycle = pattern.values.length * 2;
  const throws = Array.from({ length: cycle }, (_, beat) => beat)
    .filter(beat => pattern.values[beat % pattern.values.length] === value);
  return throws.some(beat => throws.some(other => {
    const gap = modulo(other - beat, cycle) || cycle;
    return gap % 2 === 0 && gap < value;
  }));
}

/** How far forward the pattern has a throw fly, in metres, counted by its patternIndex. */
function throwDepth(pattern: ParsedSiteswap, patternIndex: number, value: number): number {
  const slot = modulo(patternIndex, pattern.values.length);
  // An even throw normally routed to the outside column (like 6 in 645) crosses right
  // through the crossing throws when thrown the normal way; step it 11 cm forward so two 53 cm
  // clubs never clip bodies or handles in the same plane.
  const insideLane = pattern.throwOverrides?.[slot]?.path === "normal" &&
    isOutsideSlot({ ...pattern, throwOverrides: undefined }, slot, value) ? 0.11 : 0;
  const depths = pattern.throwLanes?.depths;
  return insideLane + (depths ? depths[modulo(patternIndex, depths.length)] : 0);
}

/**
 * What a throw's place in the pattern says about it: its path, its lane, and any style and spin of its own.
 * Every builder that lays throws out must apply this, as with isOutsideSlot.
 */
export function throwLook(pattern: ParsedSiteswap, patternIndex: number, value: number, sameHand: boolean): Partial<ThrowEvent> {
  const slot = modulo(patternIndex, pattern.values.length);
  const override = pattern.throwOverrides?.[slot];
  const depth = throwDepth(pattern, patternIndex, value);
  const outside = isOutsideSlot(pattern, slot, value);
  const circling = override?.path === "reverse" || (sameHand && (pattern.throwLanes?.circling || override?.path === "normal"));
  return {
    patternSlot: slot,
    patternIndex,
    ...(outside ? { outside: true } : {}),
    // Normal and reverse both say which side a same-hand throw comes down on, whatever is thrown next. So does a
    // reverse throw that crosses: caught on the outside as well, it met the other hand's in the middle.
    ...(circling ? { circling: true } : {}),
    ...(outside && sameHand && !circling && pattern.throwLanes?.columnGap ? { columnGap: pattern.throwLanes.columnGap } : {}),
    ...(depth !== 0 ? { depthOffset: depth, patternDepth: depth } : {}),
    ...(override?.style ? { style: override.style, customStyle: true as const } : {}),
    ...(override?.spin !== undefined ? { spin: override.spin } : {}),
  };
}

export function buildSchedule(
  pattern: ParsedSiteswap,
  options: {
    warmupBeats?: number;
    durationBeats?: number;
    throwsCount?: number;
    coldStart?: boolean;
  } = {},
): Schedule {
  const validation = validateSiteswap(pattern);
  if (!validation.valid) {
    throw new Error(validation.reason);
  }

  const maxThrow = Math.max(...pattern.values);
  const fountainValues = fountainThrowValues(pattern);

  const warmupBeats = options.warmupBeats ?? Math.max(
    maxThrow * 4 + pattern.values.length * 2,
    maxThrow + pattern.values.length,
  );
  const durationBeats = options.durationBeats ?? 512;
  const finiteRun = options.throwsCount !== undefined;
  const coldStart = options.coldStart ?? finiteRun;
  const synchronous = pattern.synchronousPairs !== undefined;
  // A cold start gives the opening throw to the right hand, so an odd object count
  // holds the extra prop in the right: two right and one left for three clubs, the
  // way a juggler picks up a cascade. Without a cold start the phase is free, so it
  // is centred on zero to keep the warmup symmetric.
  const firstBeat = synchronous
    ? coldStart ? 4 : -Math.ceil(warmupBeats / 2) * 2
    : coldStart ? 4 : -warmupBeats;
  const finalBeat = durationBeats + maxThrow;
  const arrivals = new Map<string, number>();
  const events: ThrowEvent[] = [];
  let nextBallId = 0;

  const appendThrow = (
    beat: number,
    value: number,
    sourceHand: Hand,
    destinationHand: Hand,
    patternIndex: number,
    cross = false,
  ): void => {
    const arrivingBall = arrivals.get(`${beat}:${sourceHand}`);
    if (value === 0) {
      if (arrivingBall !== undefined) {
        throw new Error(`Internal schedule error: a ball arrives in the ${sourceHand} hand on empty beat ${beat}.`);
      }
      return;
    }
    const ballId = arrivingBall ?? nextBallId++;
    const catchBeat = beat + value;
    const catchKey = `${catchBeat}:${destinationHand}`;
    if (arrivals.has(catchKey)) {
      throw new Error(`Internal schedule collision in the ${destinationHand} hand at beat ${catchBeat}.`);
    }
    arrivals.set(catchKey, ballId);
    events.push({
      beat,
      value,
      sourceHand,
      destinationHand,
      ballId,
      catchBeat,
      ...(cross ? { cross: true } : {}),
      synchronous,
      ...throwLook(pattern, patternIndex, value, sourceHand === destinationHand),
      ...(fountainValues.includes(value) ? { fountain: true } : {}),
    });
  };

  if (pattern.synchronousPairs) {
    for (let beat = firstBeat; beat <= finalBeat; beat += 2) {
      const pairIndex = coldStart ? (beat - firstBeat) / 2 : beat / 2;
      const wrappedPair = modulo(pairIndex, pattern.synchronousPairs.length);
      const pair = pattern.synchronousPairs[wrappedPair];
      for (const [handOffset, sourceHand, specification] of [
        [1, "right", pair.right],
        [0, "left", pair.left],
      ] as const) {
        if (options.throwsCount !== undefined && events.length >= options.throwsCount) break;
        const destinationHand = specification.cross
          ? sourceHand === "left" ? "right" : "left"
          : sourceHand;
        appendThrow(
          beat,
          specification.value,
          sourceHand,
          destinationHand,
          pairIndex * 2 + handOffset,
          specification.cross,
        );
      }
      if (options.throwsCount !== undefined && events.length >= options.throwsCount) break;
    }
  } else {
    for (let beat = firstBeat; beat <= finalBeat; beat += 1) {
      if (options.throwsCount !== undefined && events.length >= options.throwsCount) break;
      const patternBeat = coldStart ? beat - firstBeat : beat;
      const value = pattern.values[modulo(patternBeat, pattern.values.length)];
      appendThrow(beat, value, handAtBeat(beat), handAtBeat(beat + value), patternBeat);
    }
  }

  const activeBallIds = new Set(
    events
      .filter((event) => event.beat >= 0 && event.beat < maxThrow + pattern.values.length)
      .map((event) => event.ballId),
  );

  if (!coldStart && activeBallIds.size !== validation.ballCount) {
    throw new Error(
      `Internal schedule error: expected ${validation.ballCount} balls, found ${activeBallIds.size}.`,
    );
  }

  const remappedIds = new Map();
  if (coldStart) {
    // If throwsCount is set, some balls may not have been thrown.
    // However, the allocated ballIds are guaranteed to be 0..N.
    for (let i = 0; i < validation.ballCount; i++) remappedIds.set(i, i);
  } else {
    [...activeBallIds].sort((a, b) => a - b).forEach((id, index) => remappedIds.set(id, index));
  }

  const stableEvents = events
    .filter((event) => remappedIds.has(event.ballId))
    .map((event) => ({ ...event, ballId: remappedIds.get(event.ballId)! }));
  const eventsByBall = new Map<number, ThrowEvent[]>();

  for (let ballId = 0; ballId < validation.ballCount; ballId += 1) {
    eventsByBall.set(ballId, []);
  }
  for (const event of stableEvents) {
    eventsByBall.get(event.ballId)!.push(event);
  }
  for (const ballEvents of eventsByBall.values()) {
    if (coldStart && ballEvents.length > 0) {
      const first = ballEvents[0];
      ballEvents.unshift({
        beat: 0,
        value: 2,
        sourceHand: first.sourceHand,
        destinationHand: first.sourceHand,
        ballId: first.ballId,
        catchBeat: first.beat,
      });
    } else if (coldStart && ballEvents.length === 0) {
      const ballId = [...eventsByBall.entries()].find(
        ([, candidate]) => candidate === ballEvents,
      )![0];
      const hand = synchronous
        ? ballId % 2 === 0 ? "left" : "right"
        : handAtBeat(firstBeat + ballId);
      ballEvents.push({
        beat: 0,
        value: 2,
        sourceHand: hand,
        destinationHand: hand,
        ballId,
        catchBeat: Infinity,
      });
    }
    if (finiteRun && ballEvents.some((event) => event.value !== 2 || event.cross)) {
      const last = ballEvents[ballEvents.length - 1];
      ballEvents.push({
        beat: last.catchBeat,
        value: 2,
        sourceHand: last.destinationHand,
        destinationHand: last.destinationHand,
        ballId: last.ballId,
        catchBeat: Infinity,
      });
    }
    for (let index = 0; index < ballEvents.length - 1; index += 1) {
      ballEvents[index].nextValue = ballEvents[index + 1].value;
      ballEvents[index].nextOutside = ballEvents[index + 1].outside ?? false;
      ballEvents[index].nextDestinationHand =
        ballEvents[index + 1].destinationHand;
      ballEvents[index].nextCross = ballEvents[index + 1].cross;
      if (ballEvents[index + 1].style !== undefined) {
        ballEvents[index].nextStyle = ballEvents[index + 1].style;
      }
      if (ballEvents[index].depthOffset !== undefined || ballEvents[index + 1].depthOffset !== undefined) {
        ballEvents[index].nextDepthOffset = ballEvents[index + 1].depthOffset ?? 0;
      }
    }
  }

  markCrossingPairs(eventsByBall);
  return {
    ballCount: validation.ballCount,
    events: stableEvents,
    eventsByBall,
  };
}
