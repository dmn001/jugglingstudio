import type { Hand, SynchronousPair, SynchronousThrow, ThrowEvent } from "./types";
import { handAtBeat } from "./buildSchedule";

/**
 * One beat of a routine that mixes asynchronous and synchronous lines.
 *
 * Every step advances exactly one beat. An asynchronous beat throws from the
 * single hand that owns it (`handAtBeat`); a synchronous beat throws a pair from
 * both hands, and the odd beat that follows it is an empty asynchronous step
 * (`value: 0`). A `hold` step is the half-beat delay a juggler uses to change
 * cadence: the hand catches this beat's ball and keeps it for the next beat
 * instead of throwing, so it can join a synchronous pair. That keeps async and
 * sync on one shared beat grid so a routine can move between them.
 */
export type MixedStep =
  | {
      kind: "async"; value: number; outside?: boolean; hold?: boolean; cross?: boolean; depthOffset?: number;
      /** A fountain line's own throw (see fountainThrowValues). */
      fountain?: boolean;
      /** What a line's own throw settings say about it (see throwLook). */
      look?: Partial<ThrowEvent>;
    }
  | {
      kind: "sync";
      right: SynchronousThrow & { hold?: boolean; look?: Partial<ThrowEvent> };
      left: SynchronousThrow & { hold?: boolean; look?: Partial<ThrowEvent> };
      /** The following async throw happens on the next beat without alternating hands. */
      shortBeat?: boolean;
    };

export type MixedMode = "async" | "sync";

const hands: Hand[] = ["right", "left"];
const other = (hand: Hand): Hand => (hand === "left" ? "right" : "left");
/** In mixed notation x reverses the natural odd/even destination. */
const throwDestination = (hand: Hand, value: number, cross: boolean): Hand =>
  (value % 2 !== 0) !== cross ? other(hand) : hand;
const handBit = (hand: Hand) => (hand === "left" ? 1 : 0);
const modulo = (n: number, d: number) => ((n % d) + d) % d;
const bit = (index: number) => 1n << BigInt(index);

/**
 * Landing slots are indexed by `2 * beatsAhead + hand`, so an asynchronous
 * landing in the left hand on an odd beat and a synchronous landing in the left
 * hand on an even beat are distinct slots. That is what lets one bitset describe
 * both rhythms at once.
 */
export function asyncHandState(values: number[], horizon: number): bigint {
  let state = 0n;
  for (let beat = -horizon; beat < 0; beat += 1) {
    const value = values[modulo(beat, values.length)];
    if (value <= 0) continue;
    const landing = beat + value;
    if (landing < 0) continue;
    state |= bit(2 * landing + handBit(handAtBeat(landing)));
  }
  return state;
}

export function syncState(pairs: SynchronousPair[], horizon: number): bigint {
  let state = 0n;
  for (let beat = -horizon; beat < 0; beat += 2) {
    const pair = pairs[modulo(beat / 2, pairs.length)];
    for (const hand of hands) {
      const specification = pair[hand];
      if (specification.value <= 0) continue;
      const landing = beat + specification.value;
      if (landing < 0) continue;
      const destination = throwDestination(hand, specification.value, specification.cross);
      state |= bit(2 * landing + handBit(destination));
    }
  }
  return state;
}

/** The number of set bits: one pass per prop rather than one per slot of the horizon. */
function popcount(value: bigint): number {
  let count = 0;
  for (let bits = value; bits > 0n; bits &= bits - 1n) count += 1;
  return count;
}

/** A horizon wide enough for every landing of a throw up to `maximumThrow`. */
export function mixedHorizon(maximumThrow: number): number {
  const horizon = Math.max(4, maximumThrow) + 2;
  return horizon % 2 === 0 ? horizon : horizon + 1;
}

/**
 * Advances one landing state by a single beat, exactly as the search does. It is
 * used to carry the running state across a pattern block, so a block that stops
 * mid-cycle still hands the next connection its true landing state.
 */
export function applyStep(state: bigint, step: MixedStep, parity: number): bigint {
  let next = state >> 2n;
  if (step.kind === "async") {
    if (step.hold) {
      // The held ball is available to this hand on the next beat.
      next |= bit(handBit(handAtBeat(parity)));
      return next;
    }
    if (step.value > 0) {
      const destination = throwDestination(handAtBeat(parity), step.value, step.cross ?? false);
      next |= bit(2 * (step.value - 1) + handBit(destination));
    }
    return next;
  }
  for (const hand of hands) {
    const specification = step[hand];
    if (specification.value > 0) {
      const destination = throwDestination(hand, specification.value, specification.cross);
      next |= bit(2 * (specification.value - 1) + handBit(destination));
    }
  }
  return next;
}

type SearchNode = {
  state: bigint;
  parity: number;
  mode: MixedMode;
  parent?: string;
  step?: MixedStep;
};

/**
 * Search results already found, keyed by everything a search reads. A routine that
 * repairs a collision rebuilds itself with one join changed, so every other join's
 * bridge is asked for again with the same states: remembering them keeps each
 * attempt at the cost of the one join that changed.
 */
const connectionCache = new Map<string, MixedStep[] | undefined>();
const CONNECTION_CACHE_SIZE = 4000;

/**
 * How far the search looks for a hybrid exit that uses odd pair throws before it
 * settles for even ones. Odd values widen every pair step considerably, so at high
 * object counts an exhaustive search could take minutes; the hybrid exits it exists
 * for are short and are found inside this (out of nine-ball (a,8) the search meets
 * one after about 110,000 nodes, out of seven-ball (8,6) after about 8,000).
 */
const ODD_EXIT_NODE_LIMIT = 120_000;

type ConnectOptions = {
  startMode: MixedMode;
  startParity: number;
  allowSwitch: boolean;
  maximumThrow: number;
  /** Ceiling for a synchronous throw, which a bridge may stagger to any value. */
  maximumSync: number;
  /** The target's own pairs, tried first so a bridge reuses them when it can. */
  preferPairs?: SynchronousPair[];
  /**
   * The order asynchronous throw values are tried in. The search keeps the first
   * shortest bridge it meets, so another order turns up another bridge of the same
   * length: a routine whose first bridge collides can try those.
   */
  order?: "ascending" | "descending";
  /** Asynchronous throw values the bridge may not use, for another bridge of the same kind. */
  forbidden?: number[];
};

/**
 * Breadth-first search for the shortest run of beats that turns one landing
 * state into another. A pure async connection can never land a prop in the left
 * hand on an even beat, so a connection into a synchronous line has to throw at
 * least one synchronous pair itself; the search discovers those extra throws
 * rather than having them written by hand.
 *
 * A bridge re-times one rhythm into the other the way a juggler does: its pair
 * throws stay even, a prop that lands on the odd beat inside a sync run is held to
 * move it onto the pair grid (the half-beat delay), and no quick-pass 1s are used,
 * so the change of cadence reads as re-timing rather than a flick of short throws.
 */
export function connectMixed(start: bigint, goal: bigint, options: ConnectOptions): MixedStep[] | undefined {
  const key = [start, goal, options.startMode, options.startParity, options.allowSwitch, options.maximumThrow,
    options.maximumSync, JSON.stringify(options.preferPairs ?? []), options.order ?? "", (options.forbidden ?? []).join(",")]
    .join("|");
  if (connectionCache.has(key)) {
    const cached = connectionCache.get(key);
    return cached === undefined ? undefined : cached.map(step => structuredClone(step));
  }
  const exitsToAsync = options.allowSwitch && options.startMode === "sync";
  const found = (exitsToAsync ? searchConnection(start, goal, options, true, ODD_EXIT_NODE_LIMIT) : undefined) ??
    searchConnection(start, goal, options, false, 4_000_000);
  if (connectionCache.size >= CONNECTION_CACHE_SIZE) connectionCache.delete(connectionCache.keys().next().value!);
  connectionCache.set(key, found?.map(step => structuredClone(step)));
  return found;
}

function searchConnection(
  start: bigint,
  goal: bigint,
  options: ConnectOptions,
  oddExitThrows: boolean,
  limit: number,
): MixedStep[] | undefined {
  const { startMode, startParity, allowSwitch, maximumThrow, maximumSync, preferPairs } = options;
  const asyncValues = Array.from({ length: maximumThrow - 1 }, (_, index) => index + 2);
  if (options.order === "descending") asyncValues.reverse();
  const allowedAsyncValues = asyncValues.filter(value => !(options.forbidden ?? []).includes(value));
  const landingBit = (value: number, destinationBit: number) =>
    value > 0 ? bit(2 * (value - 1) + destinationBit) : 0n;
  const keyOf = (state: bigint, parity: number, mode: MixedMode) => `${state}:${parity}:${mode}`;
  const goalCount = popcount(goal);
  const exitsToAsync = oddExitThrows && allowSwitch && startMode === "sync";

  const queue: string[] = [];
  const nodes = new Map<string, SearchNode>();
  const push = (key: string, node: SearchNode): void => {
    if (nodes.has(key)) return;
    nodes.set(key, node);
    queue.push(key);
  };
  push(keyOf(start, startParity, startMode), { state: start, parity: startParity, mode: startMode });

  for (let cursor = 0; cursor < queue.length && nodes.size < limit; cursor += 1) {
    const key = queue[cursor];
    const node = nodes.get(key)!;
    if (node.state === goal && node.parity === 0) {
      const steps: MixedStep[] = [];
      for (let current = key as string | undefined; current !== undefined;) {
        const walk = nodes.get(current);
        if (walk === undefined) break;
        if (walk.step !== undefined) steps.push(walk.step);
        current = walk.parent;
      }
      return steps.reverse();
    }

    const steps: MixedStep[] = [];
    /** Hybrid exit pairs: the next beat is asynchronous and keeps this beat's hand. */
    const shortBeats: MixedStep[] = [];
    if (node.mode === "async") {
      const hand = handAtBeat(node.parity);
      const hasProp = (node.state & bit(handBit(hand))) !== 0n;
      if (hasProp) {
        for (const value of allowedAsyncValues) {
          steps.push({ kind: "async", value });
        }
        // The half-beat delay a juggler uses to change cadence: hold this beat's
        // ball rather than throwing it, so the hand can pair up on the next beat.
        if (node.parity === 1) steps.push({ kind: "async", value: 0, hold: true });
      } else {
        steps.push({ kind: "async", value: 0 });
      }
    } else if (node.parity === 0) {
      // A synchronous beat: both hands throw, and a hand holding a prop must.
      const choices = hands.map((hand) => {
        const hasProp = (node.state & bit(handBit(hand))) !== 0n;
        if (!hasProp) return [{ value: 0, cross: false, hand }];
        const throwChoices: { value: number; cross: boolean; hand: Hand }[] = [];
        // A bridge keeps the pair rhythm even: both hands throw their own kind of
        // even throw, or a hand holds its prop, so the change of cadence stays
        // readable instead of staggering a hand off the beat.
        // On the way out to an asynchronous line the pairs may also throw odd values:
        // that is how the hybrid exit re-times the props onto the one-hand-per-beat
        // grid, as (7,4)(4,6x)(5,1x)! does out of (6x,4)*.
        const step = exitsToAsync ? 1 : 2;
        for (let value = 2; value <= maximumSync; value += step) {
          throwChoices.push({ value, cross: false, hand });
          throwChoices.push({ value, cross: true, hand });
        }
        return throwChoices;
      });
      const generated: Extract<MixedStep, { kind: "sync" }>[] = [];
      for (const right of choices[0]) {
        for (const left of choices[1]) {
          generated.push({ kind: "sync", right, left });
        }
      }
      // Prefer the target pattern's own pairs, so a bridge reuses the throws the
      // line is about to juggle whenever the landing state allows it.
      const matches = (step: Extract<MixedStep, { kind: "sync" }>) => (preferPairs ?? []).some(pair =>
        pair.right.value === step.right.value && pair.right.cross === step.right.cross &&
        pair.left.value === step.left.value && pair.left.cross === step.left.cross);
      steps.push(...generated.filter(matches), ...generated.filter(step => !matches(step)));
      // The way out of a synchronous run into an asynchronous one (Aidan's hybrid
      // exit, the ! in (7,4)(4,6x)(5,1x)!): on the last pair one hand throws and the
      // right hand 'throws' a 1x, keeping its prop for one beat instead of throwing it,
      // and the asynchronous throws start on the very next beat, from that hand. The
      // throw beside it may be odd, which is what lands it on the asynchronous grid.
      if (exitsToAsync && (node.state & bit(handBit("right"))) !== 0n) {
        const hold = { value: 1, cross: true, hold: true };
        const leftChoices = (node.state & bit(handBit("left"))) === 0n
          ? [{ value: 0, cross: false }]
          : Array.from({ length: maximumSync - 1 }, (_, index) => index + 2)
            .flatMap(value => [{ value, cross: false }, { value, cross: true }]);
        for (const left of leftChoices) {
          shortBeats.push({ kind: "sync", right: { ...hold }, left, shortBeat: true });
        }
      }
    } else {
      // The odd beat inside a synchronous run carries no pair of its own, but a
      // bridge may hold the prop that lands there (never quick-pass a 1), which is
      // how a stray from the previous rhythm is re-timed onto the pair grid.
      steps.push({ kind: "async", value: 0 });
      const hand = handAtBeat(node.parity);
      if ((node.state & bit(handBit(hand))) !== 0n) {
        steps.push({ kind: "async", value: 2 });
        steps.push({ kind: "async", value: 0, hold: true });
      }
    }

    for (const step of [...steps, ...shortBeats]) {
      const shortBeat = step.kind === "sync" && step.shortBeat === true;
      let next = node.state >> 2n;
      let valid = true;
      const apply = (value: number, destinationBit: number) => {
        const landing = landingBit(value, destinationBit);
        if (landing !== 0n && (next & landing) !== 0n) {
          valid = false;
          return;
        }
        next |= landing;
      };
      if (step.kind === "async" && step.hold) {
        // The half-beat delay: keep this beat's ball so the hand can pair up next
        // beat. Nothing may already be landing in that hand.
        const heldBit = bit(handBit(handAtBeat(node.parity)));
        if ((next & heldBit) !== 0n) valid = false;
        else next |= heldBit;
      } else if (step.kind === "async") {
        const destination = throwDestination(handAtBeat(node.parity), step.value, step.cross ?? false);
        apply(step.value, handBit(destination));
      } else {
        for (const hand of hands) {
          const specification = step[hand];
          apply(specification.value, handBit(throwDestination(hand, specification.value, specification.cross)));
        }
      }
      if (!valid || popcount(next) !== goalCount) continue;
      // A throw of 2 holds that prop in the hand for one more beat, and a hand holds
      // one object at a time: nothing may land there in between.
      for (const hand of hands) {
        const value = step.kind === "async"
          ? (hand === handAtBeat(node.parity) ? step.value : 0)
          : step[hand].value;
        if (value === 2 && (next & bit(handBit(hand))) !== 0n) valid = false;
      }
      if (!valid) continue;

      if (shortBeat) {
        // The pair hands straight over to asynchronous throws on the next beat.
        push(keyOf(next, node.parity, "async"), { state: next, parity: node.parity, mode: "async", parent: key, step });
        continue;
      }
      const nextParity = node.parity ^ 1;
      push(keyOf(next, nextParity, node.mode), { state: next, parity: nextParity, mode: node.mode, parent: key, step });
      // The single async<->sync switch only happens where a pair may start, which is
      // an even beat: the app's asynchronous throws take their hand from the beat
      // parity, so a pattern that began on the other phase could not run into an
      // asynchronous line at all.
      if (allowSwitch && nextParity === 0) {
        const switched: MixedMode = node.mode === "async" ? "sync" : "async";
        push(keyOf(next, nextParity, switched), { state: next, parity: nextParity, mode: switched, parent: key, step });
      }
    }
  }
  return undefined;
}

