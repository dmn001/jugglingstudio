import { markCrossingPairs } from "./crossingPairs";
import type { Hand, ParsedSiteswap, SynchronousPair, SynchronousThrow, ThrowEvent } from "./types";
import { parseSiteswap } from "./parseSiteswap";
import { validateSiteswap } from "./validateSiteswap";
import type { TransitionRoutine } from "./buildTransitionRoutine";

const hands: Hand[] = ["right", "left"];
const other = (hand: Hand): Hand => hand === "left" ? "right" : "left";
const mod = (n: number, d: number) => ((n % d) + d) % d;

export function buildSyncTransitionRoutine(pattern: ParsedSiteswap, options: {
  targetCycles?: number; transitionBeat?: number; durationBeats?: number;
}): TransitionRoutine {
  const validation = validateSiteswap(pattern);
  if (!validation.valid) throw new Error(validation.reason);
  const count = validation.ballCount;
  if (count < 1 || count > 9) throw new Error("Transition routines support one to nine balls.");
  // Throw values are single base-36 characters: nine props are based on (ax,8)*.
  const digit = (value: number) => value.toString(36);
  const baseSource = count % 2 === 0 ? `(${digit(count)},${digit(count)})` : `(${digit(count + 1)}x,${digit(count - 1)})*`;
  const base = parseSiteswap(baseSource).synchronousPairs!;
  const target = pattern.synchronousPairs!;
  const horizon = Math.max(5, ...pattern.values.map(v => v / 2));
  const mask = (1 << horizon) - 1;
  const bit = (hand: Hand, slot: number) => 1 << (slot + (hand === "left" ? horizon : 0));
  const stateOf = (pairs: SynchronousPair[]) => {
    let state = 0;
    for (let tick = -horizon; tick < 0; tick++) {
      const pair = pairs[mod(tick, pairs.length)];
      for (const hand of hands) {
        const spec = pair[hand];
        const arrival = tick + spec.value / 2;
        if (spec.value > 0 && arrival >= 0) state |= bit(spec.cross ? other(hand) : hand, arrival);
      }
    }
    return state;
  };
  const connect = (start: number, goal: number): SynchronousPair[] => {
    if (start === goal) return [];
    const queue = [start];
    const parents = new Map<number, { state: number; pair: SynchronousPair }>();
    const choices = (state: number, hand: Hand): SynchronousThrow[] => {
      if (!(state & bit(hand, 0))) return [{ value: 0, cross: false }];
      return Array.from({ length: horizon }, (_, i) => [
        { value: (i + 1) * 2, cross: false }, { value: (i + 1) * 2, cross: true },
      ]).flat();
    };
    const seen = new Set([start]);
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const state = queue[cursor];
      const shifted = ((state & mask) >>> 1) | (((state >>> horizon) >>> 1) << horizon);
      for (const right of choices(state, "right")) for (const left of choices(state, "left")) {
        const pair = { right, left };
        let next = shifted;
        let valid = true;
        for (const hand of hands) {
          const spec = pair[hand];
          if (!spec.value) continue;
          const landing = bit(spec.cross ? other(hand) : hand, spec.value / 2 - 1);
          if (next & landing) { valid = false; break; }
          next |= landing;
        }
        if (!valid || seen.has(next)) continue;
        seen.add(next);
        parents.set(next, { state, pair });
        if (next === goal) {
          const result: SynchronousPair[] = [];
          for (let current = goal; current !== start;) {
            const parent = parents.get(current)!;
            result.push(parent.pair);
            current = parent.state;
          }
          return result.reverse();
        }
        queue.push(next);
      }
    }
    throw new Error("No synchronous connection found within the supported throw range.");
  };
  const incoming = connect(stateOf(base), stateOf(target));
  const outgoing = connect(stateOf(target), stateOf(base));
  const cycles = options.targetCycles ?? 4;
  const transition = Math.ceil((options.transitionBeat ?? 8) / (base.length * 2)) * base.length;
  const block = Array.from({ length: cycles }, () => target).flat();
  const routine = [...incoming, ...block, ...outgoing];
  const arrivals = new Map<string, number>();
  const events: ThrowEvent[] = [];
  let nextId = 0;
  const warmup = Math.ceil(horizon * 4 / base.length) * base.length;
  for (let tick = -warmup; tick <= (options.durationBeats ?? 4096) / 2 + horizon; tick++) {
    const index = tick - transition;
    const pair = index >= 0 && index < routine.length ? routine[index]
      : base[mod(index >= routine.length ? index - routine.length : tick, base.length)];
    for (const hand of hands) {
      const spec = pair[hand];
      const key = `${tick * 2}:${hand}`;
      const arriving = arrivals.get(key);
      if (spec.value === 0) {
        if (arriving !== undefined) throw new Error("Transition has an arrival at an empty hand.");
        continue;
      }
      const ballId = arriving ?? nextId++;
      const destinationHand = spec.cross ? other(hand) : hand;
      const catchBeat = tick * 2 + spec.value;
      const landing = `${catchBeat}:${destinationHand}`;
      if (arrivals.has(landing)) throw new Error("Transition has a landing collision.");
      arrivals.set(landing, ballId);
      events.push({ beat: tick * 2, value: spec.value, sourceHand: hand, destinationHand,
        ballId, catchBeat, cross: spec.cross, synchronous: true });
    }
  }
  const ids = [...new Set(events.filter(e => e.beat >= 0 && e.beat < horizon * 4).map(e => e.ballId))];
  if (ids.length !== count) throw new Error("Transition changed the number of balls.");
  const remap = new Map(ids.map((id, index) => [id, index]));
  const stable = events.filter(e => remap.has(e.ballId)).map(e => ({ ...e, ballId: remap.get(e.ballId)! }));
  const eventsByBall = new Map<number, ThrowEvent[]>();
  for (let id = 0; id < count; id++) eventsByBall.set(id, []);
  for (const event of stable) eventsByBall.get(event.ballId)!.push(event);
  for (const ballEvents of eventsByBall.values()) for (let i = 0; i < ballEvents.length - 1; i++) {
    const next = ballEvents[i + 1];
    ballEvents[i].nextValue = next.value;
    ballEvents[i].nextDestinationHand = next.destinationHand;
    ballEvents[i].nextCross = next.cross;
  }
  markCrossingPairs(eventsByBall);
  return {
    schedule: { ballCount: count, events: stable, eventsByBall },
    connectionIn: incoming.flatMap(p => [p.right.value, p.left.value]),
    connectionOut: outgoing.flatMap(p => [p.right.value, p.left.value]),
    targetValues: pattern.values, baselineSource: baseSource,
    targetStartBeat: (transition + incoming.length) * 2,
    targetEndBeat: (transition + incoming.length + block.length) * 2,
  };
}
