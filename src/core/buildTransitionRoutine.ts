import { buildSyncTransitionRoutine } from "./buildSyncTransitionRoutine";
import type { ParsedSiteswap, Schedule, ThrowEvent } from "./types";
import { halfShowerHighValue, handAtBeat } from "./buildSchedule";
import { validateSiteswap } from "./validateSiteswap";

/**
 * The highest throw value this builder accepts. A pattern typed into the app can never
 * exceed 35 (`z`), because the notation gives each throw one base-36 character, but a
 * turn's high throws are synthesised and run above the prop count: a 360 needs
 * `count + 2`, a 720 `count + 4`, and the two-stage 720 `count + 6`. The ceiling is set
 * by the widest of those at the highest turn count, so every move in the catalogue can
 * still be built.
 */
const MAX_ROUTINE_THROW = 41;

function modulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

function periodicState(values: number[]): bigint {
  const maximum = Math.max(...values);
  let state = 0n;
  for (let beat = -maximum; beat < 0; beat += 1) {
    const value = values[modulo(beat, values.length)];
    const landing = beat + value;
    if (value > 0 && landing >= 0) state |= 1n << BigInt(landing);
  }
  return state;
}

function connectStates(start: bigint, goal: bigint, maximumThrow: number): number[] {
  if (start === goal) return [];
  const queue = [start];
  const parent = new Map<bigint, { state: bigint; value: number }>();
  parent.set(start, { state: start, value: -1 });

  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const state = queue[cursor];
    const ballAvailable = (state & 1n) !== 0n;
    const shifted = state >> 1n;
    const candidates = ballAvailable
      ? Array.from({ length: maximumThrow }, (_, index) => index + 1)
      : [0];
    for (const value of candidates) {
      const landingBit = value > 0 ? 1n << BigInt(value - 1) : 0n;
      if (landingBit !== 0n && (shifted & landingBit) !== 0n) continue;
      const next = shifted | landingBit;
      if (parent.has(next)) continue;
      parent.set(next, { state, value });
      if (next === goal) {
        const connection: number[] = [];
        let current = goal;
        while (current !== start) {
          const step = parent.get(current)!;
          connection.push(step.value);
          current = step.state;
        }
        return connection.reverse();
      }
      queue.push(next);
    }
  }
  throw new Error("No legal siteswap connection was found within the supported throw range.");
}

function rotations(values: number[]): number[][] {
  return values.map((_, index) =>
    values.slice(index).concat(values.slice(0, index)),
  );
}

export type TransitionRoutine = {
  schedule: Schedule;
  baselineSource?: string;
  connectionIn: number[];
  targetValues: number[];
  connectionOut: number[];
  targetStartBeat: number;
  targetEndBeat: number;
};

export function buildTransitionRoutine(
  pattern: ParsedSiteswap,
  options: { targetCycles?: number; transitionBeat?: number; durationBeats?: number } = {},
): TransitionRoutine {
  if (pattern.synchronousPairs) {
    return buildSyncTransitionRoutine(pattern, options);
  }
  if (Math.max(...pattern.values) > MAX_ROUTINE_THROW) throw new Error(`Return routines support throw values up to ${MAX_ROUTINE_THROW}.`);
  const validation = validateSiteswap(pattern);
  if (!validation.valid) throw new Error(validation.reason);
  if (validation.ballCount < 1) {
    throw new Error("Transition routines require at least one ball.");
  }

  const outsideValue = halfShowerHighValue(pattern);
  const isMixed = pattern.values.some(v => v >= 4 && v % 2 === 0) && pattern.values.some(v => v >= 3 && v % 2 !== 0);
  const maxEven = isMixed ? Math.max(...pattern.values.filter(v => v % 2 === 0)) : -1;

  const cascadeValue = validation.ballCount;
  const cascadeState = periodicState([cascadeValue]);
  const maximumThrow = Math.max(9, cascadeValue, ...pattern.values);
  let best:
    | { values: number[]; state: bigint; incoming: number[]; outgoing: number[] }
    | undefined;
  for (const values of rotations(pattern.values)) {
    const state = periodicState(values);
    const incoming = connectStates(cascadeState, state, maximumThrow);
    const outgoing = connectStates(state, cascadeState, maximumThrow);
    if (!best || incoming.length + outgoing.length < best.incoming.length + best.outgoing.length) {
      best = { values, state, incoming, outgoing };
    }
  }
  if (!best) throw new Error("Unable to construct this transition routine.");

  const targetCycles = options.targetCycles ?? 4;
  const transitionBeat = options.transitionBeat ?? 8;
  const targetBlock = Array.from({ length: targetCycles }, () => best.values).flat();
  const routineValues = best.incoming.concat(targetBlock, best.outgoing);
  const targetStartBeat = transitionBeat + best.incoming.length;
  const targetEndBeat = targetStartBeat + targetBlock.length;
  const durationBeats = options.durationBeats ?? 4096;
  const warmupBeats = maximumThrow * 4 + pattern.values.length * 2;
  const arrivals = new Map<number, number>();
  const events: ThrowEvent[] = [];
  let nextBallId = 0;

  for (let beat = -warmupBeats; beat <= durationBeats + maximumThrow; beat += 1) {
    const routineIndex = beat - transitionBeat;
    const value = routineIndex >= 0 && routineIndex < routineValues.length
      ? routineValues[routineIndex]
      : cascadeValue;
    const arrivingBall = arrivals.get(beat);
    if (value === 0) {
      if (arrivingBall !== undefined) {
        throw new Error(`Internal transition collision on empty beat ${beat}.`);
      }
      continue;
    }
    const ballId = arrivingBall ?? nextBallId++;
    const catchBeat = beat + value;
    if (arrivals.has(catchBeat)) {
      throw new Error(`Internal transition collision at beat ${catchBeat}.`);
    }
    arrivals.set(catchBeat, ballId);
    events.push({
      beat,
      value,
      sourceHand: handAtBeat(beat),
      destinationHand: handAtBeat(catchBeat),
      ballId,
      catchBeat,
      ...(beat >= targetStartBeat && beat < targetEndBeat && (value === outsideValue || (isMixed && value === maxEven))
        ? { outside: true } : {}),
    });
  }

  const activeBallIds = new Set(
    events
      .filter((event) => event.beat >= 0 && event.beat < maximumThrow + pattern.values.length)
      .map((event) => event.ballId),
  );
  if (activeBallIds.size !== validation.ballCount) {
    throw new Error("Internal transition error: the routine changed the number of balls.");
  }
  const remappedIds = new Map<number, number>();
  [...activeBallIds].sort((a, b) => a - b).forEach((id, index) => remappedIds.set(id, index));
  const stableEvents = events
    .filter((event) => remappedIds.has(event.ballId))
    .map((event) => ({ ...event, ballId: remappedIds.get(event.ballId)! }));
  const eventsByBall = new Map<number, ThrowEvent[]>();
  for (let ballId = 0; ballId < validation.ballCount; ballId += 1) eventsByBall.set(ballId, []);
  for (const event of stableEvents) eventsByBall.get(event.ballId)!.push(event);
  for (const ballEvents of eventsByBall.values()) {
    for (let index = 0; index < ballEvents.length - 1; index += 1) {
      ballEvents[index].nextValue = ballEvents[index + 1].value;
      ballEvents[index].nextOutside = ballEvents[index + 1].outside ?? false;
      ballEvents[index].nextDestinationHand = ballEvents[index + 1].destinationHand;
    }
  }

  return {
    schedule: { ballCount: validation.ballCount, events: stableEvents, eventsByBall },
    connectionIn: best.incoming,
    targetValues: best.values,
    connectionOut: best.outgoing,
    targetStartBeat,
    targetEndBeat,
  };
}
