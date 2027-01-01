import { fountainThrowValues, handAtBeat, isOutsideSlot } from "./buildSchedule";
import { buildMixedRoutine } from "./buildMixedRoutine";
import type { ParsedSiteswap, Schedule, ThrowEvent, ThrowOverride } from "./types";
import { validateSiteswap } from "./validateSiteswap";

function modulo(value: number, divisor: number): number {
  return ((value % divisor) + divisor) % divisor;
}

/**
 * The throws a beat offers, in the order a search tries them: lowest first, or the
 * crossing ones first when the pattern's own throws cross.
 */
function throwOrder(maximumThrow: number, crossingFirst: boolean): number[] {
  const values = Array.from({ length: maximumThrow }, (_, index) => index + 1);
  if (!crossingFirst) return values;
  return [...values.filter(value => value % 2 === 1), ...values.filter(value => value % 2 === 0)];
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

function connectStates(start: bigint, goal: bigint, maximumThrow: number, crossingFirst = false): number[] {
  if (start === goal) return [];
  const queue = [start];
  const parent = new Map<bigint, { state: bigint; value: number }>();
  parent.set(start, { state: start, value: -1 });

  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const state = queue[cursor];
    const ballAvailable = (state & 1n) !== 0n;
    const shifted = state >> 1n;
    const candidates = ballAvailable ? throwOrder(maximumThrow, crossingFirst) : [0];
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

/**
 * The shortest connection whose throw count has a given parity, or undefined when
 * the state graph has none. A block's own hand follows the parity of the beat it
 * starts on, so this is how a line asks for its first throw to be one hand's: a
 * named shower starts on the right hand the way the siteswap box cold-starts a
 * pattern, and the bridge pays for it with one extra throw. The search keeps a
 * state at both parities, because a connection of the required length can loop a
 * pattern cycle where a shorter one cannot.
 */
function connectStatesWithParity(
  start: bigint,
  goal: bigint,
  maximumThrow: number,
  parity: number,
  crossingFirst = false,
): number[] | undefined {
  type Node = { state: bigint; parity: number };
  const keyOf = (node: Node) => `${node.state}:${node.parity}`;
  const startNode: Node = { state: start, parity: 0 };
  if (start === goal && parity === 0) return [];
  const queue: Node[] = [startNode];
  const parent = new Map<string, { from: Node; value: number }>();
  parent.set(keyOf(startNode), { from: startNode, value: -1 });

  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const node = queue[cursor];
    const ballAvailable = (node.state & 1n) !== 0n;
    const shifted = node.state >> 1n;
    const candidates = ballAvailable ? throwOrder(maximumThrow, crossingFirst) : [0];
    for (const value of candidates) {
      const landingBit = value > 0 ? 1n << BigInt(value - 1) : 0n;
      if (landingBit !== 0n && (shifted & landingBit) !== 0n) continue;
      const next: Node = { state: shifted | landingBit, parity: (node.parity + 1) % 2 };
      if (parent.has(keyOf(next))) continue;
      parent.set(keyOf(next), { from: node, value });
      if (next.state === goal && next.parity === parity) {
        const connection: number[] = [];
        let current = next;
        while (keyOf(current) !== keyOf(startNode)) {
          const step = parent.get(keyOf(current))!;
          connection.push(step.value);
          current = step.from;
        }
        return connection.reverse();
      }
      queue.push(next);
    }
  }
  return undefined;
}

/**
 * Every connection of exactly `length` throws from one state to another, in the
 * search's own order (lower throws first at each beat). A routine that finds its
 * first-choice bridge puts two props through each other can try the others, so this
 * is capped: the caller only ever needs a handful of alternatives.
 */
function connectionsOfLength(
  start: bigint,
  goal: bigint,
  maximumThrow: number,
  length: number,
  limit: number,
  /** Only throws this allows, when set. */
  allowed?: (value: number) => boolean,
): number[][] {
  const found: number[][] = [];
  const choices = (state: bigint) => allowed === undefined
    ? throwChoices(state, maximumThrow)
    : throwChoices(state, maximumThrow).filter(allowed);
  // Whether `goal` is reachable from a state in exactly `remaining` throws.
  const reachable = new Map<string, boolean>();
  const canReach = (state: bigint, remaining: number): boolean => {
    if (remaining === 0) return state === goal;
    const key = `${state}:${remaining}`;
    const known = reachable.get(key);
    if (known !== undefined) return known;
    let result = false;
    for (const value of choices(state)) {
      if (canReach(advanceState(state, value), remaining - 1)) { result = true; break; }
    }
    reachable.set(key, result);
    return result;
  };
  const walk = (state: bigint, path: number[]): void => {
    if (found.length >= limit) return;
    if (path.length === length) {
      if (state === goal) found.push([...path]);
      return;
    }
    for (const value of choices(state)) {
      const next = advanceState(state, value);
      if (!canReach(next, length - path.length - 1)) continue;
      path.push(value);
      walk(next, path);
      path.pop();
      if (found.length >= limit) return;
    }
  };
  walk(start, []);
  return found;
}

/** The throws a beat allows: nothing on an empty hand, any free landing otherwise. */
function throwChoices(state: bigint, maximumThrow: number): number[] {
  if ((state & 1n) === 0n) return [0];
  const shifted = state >> 1n;
  const choices: number[] = [];
  for (let value = 1; value <= maximumThrow; value += 1) {
    if ((shifted & (1n << BigInt(value - 1))) === 0n) choices.push(value);
  }
  return choices;
}

/** A turn thrown straight out of a two-throw shower (see showerTurnBridges). */
export type ShowerTurn = {
  /** Props held through the spin: one in each hand (2) or none (0). */
  held: 0 | 2;
};

/** One way to throw a shower turn: its throws, and where its holds begin. */
type ShowerTurnBridge = { values: number[]; holdIndex: number; outside: boolean[] };

/** How many shower-turn candidates the walk keeps, best first (see showerTurnBridges). */
const MAX_TURN_CANDIDATES = 512;

/**
 * The throws that take a two-throw shower (51, 73, b3, 91, d1) through a turn and
 * into the next line, the way a juggler does it. The shower carries on as it is -
 * its tall throws may go higher, never lower - and then the turn: from there on
 * nothing is thrown low. Every prop goes up high as it reaches a hand (a hand that
 * has nothing to throw waits empty, a hand may hold its prop), until all the ups the
 * turn asks for are in the air and one prop is left in each hand (or none, for a
 * full-up turn); the juggler spins, and only after that does the next line start. No
 * 1 or 3 is thrown once the turn has begun.
 *
 * The turn is the shower's own throws, raised, so that it lands the next line ready to
 * go: 5 club shower / 5 up 360 is the tall hand's 10 on its own beat, the feed hand's
 * 10s as the shower's tall throws reach it, and then the shower again the beat those
 * land - not a club carried through the spin while the other hand does the work, and
 * not the ups coming down as a ladder. Where the next line is a cascade the ups do
 * step down instead, because a cascade wants its props arriving one beat apart.
 *
 * The search runs beat by beat for the fewest beats that throw exactly the turn's
 * number of ups, leave the holds possible and reach the next line through a bridge
 * after the turn, and up to two beats more. Ranked first by the way on after the spin:
 * no low throws there either, then no throw of its own (the next line starts at once),
 * then by how few props wait in a hand inside the turn, then by ups at least as tall as
 * the shower's tall throw, then by the tall hand throwing the taller ups, then by the
 * shortest turn, and last by the lowest ups.
 */
function showerTurnBridges(
  start: bigint,
  goal: bigint,
  maximumThrow: number,
  ballCount: number,
  previous: ParsedSiteswap,
  routineValues: number[],
  turn: ShowerTurn,
  pinnedParity?: number,
): ShowerTurnBridge[] {
  if (previous.synchronousPairs || previous.values.length !== 2 || previous.values[0] === previous.values[1]) return [];
  const tall = Math.max(...previous.values);
  const low = Math.min(...previous.values);
  const tallIndex = routineValues.lastIndexOf(tall);
  if (tallIndex < 0) return [];
  const offset = routineValues.length;
  const tallAt = (index: number) => (offset + index) % 2 === tallIndex % 2;
  const bit = (index: number) => 1n << BigInt(index);
  const holds = turn.held === 2 ? [2, 2] : [0, 0];
  const ups = turn.held === 2 ? ballCount - 2 : ballCount;
  // An up is above the cascade; the tall hand's may go a little above its own tall throw.
  const lowestUp = ballCount + 1;
  const highestUp = Math.max(tall, lowestUp) + 4;

  type Step = { value: number; up: boolean };
  type Candidate = ShowerTurnBridge & { score: number[] };
  /** The best ways the walk found, ranked: the first is the turn the builder picks. */
  const best: Candidate[] = [];
  /** The first ways the walk met, in the walk's own order: the retries if the first collides. */
  const first: Candidate[] = [];
  /** True when the first score ranks ahead of the second, term by term. */
  const better = (a: number[], b: number[]) =>
    a.reduce((order, value, index) => order || value - b[index], 0) < 0;
  /**
   * Keep the best candidates, not just the first ones met: the walk prunes a second way
   * to the same landing state (see below), so it offers only one throw per state, and the
   * ranking - not the walk's order - has to decide which turn that is. The walk's own
   * order is kept as well, because those differ from each other in the ways a retry after
   * a collision needs.
   */
  const keep = (candidate: Candidate): void => {
    if (first.length < MAX_BRIDGE_ALTERNATIVES - 1) first.push(candidate);
    if (best.length < MAX_TURN_CANDIDATES) {
      best.push(candidate);
      return;
    }
    let worst = 0;
    for (let index = 1; index < best.length; index += 1) {
      if (better(best[worst].score, best[index].score)) worst = index;
    }
    if (better(candidate.score, best[worst].score)) best[worst] = candidate;
  };
  let firstLength: number | undefined;
  for (let length = 1; length <= 16; length += 1) {
    // Ups as tall as the shower's own may take a beat or two longer, so those lengths
    // compete with the shortest too.
    if (firstLength !== undefined && length > firstLength + 2) break;
    let visited = 0;
    // Two ways to the same landing state at the same beat, with the turn at the same
    // point, lead to the same endings: the first way there is kept, so the walk offers
    // the throws in the order the ranking likes them (see below).
    const seen = new Set<string>();
    const walk = (state: bigint, steps: Step[], inTurn: boolean, upCount: number): void => {
      if (visited > 300_000) return;
      visited += 1;
      const index = steps.length;
      const key = `${state}:${index}:${inTurn}:${upCount}`;
      if (seen.has(key)) return;
      seen.add(key);
      // Not enough beats left to throw the rest of the ups.
      if (ups - upCount > length - index) return;
      if (index === length) {
        if (upCount !== ups || !inTurn) return;
        let after = state;
        for (const hold of holds) {
          const hasProp = (after & 1n) !== 0n;
          if (hasProp !== (hold > 0)) return;
          const shifted = after >> 1n;
          if (hold > 0 && (shifted & bit(hold - 1)) !== 0n) return;
          after = hold > 0 ? shifted | bit(hold - 1) : shifted;
        }
        // A line pinned to start on the right hand keeps that after the spin, so a
        // shower does not come out of the turn on the other side.
        const bridgeParity = pinnedParity === undefined
          ? undefined
          : ((pinnedParity - index - holds.length) % 2 + 2) % 2;
        // The way on after the spin, searched twice: once with the search's own order, which
        // keeps the next line as tight as it can, and once crossing-first, which keeps the
        // turn's own throws crossing. The ranking chooses between them.
        const bridges: number[][] = [];
        for (const crossingFirst of [false, true]) {
          let found: number[] | undefined;
          try {
            found = bridgeParity === undefined
              ? connectStates(after, goal, maximumThrow, crossingFirst)
              : connectStatesWithParity(after, goal, maximumThrow, bridgeParity, crossingFirst);
          } catch {
            continue;
          }
          const key = found?.join(" ");
          if (found !== undefined && found.length <= 8 && !bridges.some(bridge => bridge.join(" ") === key)) {
            bridges.push(found);
          }
        }
        const values = steps.map(step => step.value);
        const waits = steps.filter(step => step.up && step.value === 2).length;
        // An up is meant to go higher than the shower: count the ones that do not.
        const short = steps.filter(step => step.up && step.value > 2 && step.value < tall).length;
        const upSteps = steps.map((step, at) => ({ ...step, at })).filter(step => step.up && step.value > 2);
        const feedUp = Math.max(0, ...upSteps.filter(step => !tallAt(step.at)).map(step => step.value));
        // The tall hand throws the taller ups, up the outside column as its tall throws
        // went; a turn where the low hand's ups out-top the tall hand's reads as the low
        // hand doing the trick.
        const shape = upSteps.filter(step => tallAt(step.at) && step.value < feedUp).length;
        const upHeight = steps.filter(step => step.up && step.value > 2).reduce((sum, step) => sum + step.value, 0);
        for (const bridge of bridges) {
          const all = [...values, ...holds, ...bridge];
          // Every throw in the transition goes the way the shower's own throws go: a shower's
          // tall throws and its low ones both cross, so a prop that comes back to the hand
          // that threw it (an even value) reads as a cascade instead. Counted over the turn's
          // own throws and the throws that hand the next line back.
          const transition = [
            ...steps.map((step, at) => ({ value: step.value, at })),
            ...bridge.map((value, at) => ({ value, at: values.length + holds.length + at })),
          ].filter(entry => entry.value > 2);
          const sameHand = transition.filter(entry =>
            entry.value % 2 !== (tallAt(entry.at) ? tall : low) % 2).length;
          // How much of the way on after the spin is thrown rather than waited: a bridge
          // throw is a prop that is not the next line's, so the next line starts late.
          const bridgeThrows = bridge.filter(value => value > 2).length;
          // And the way on after the spin is best without low throws either.
          const lowAfter = bridge.filter(value => value === 1 || (value > 2 && value < ballCount)).length;
          keep({
            values: all,
            holdIndex: values.length,
            // The tall hand's crossing throws keep the shower's outside path.
            outside: all.map((value, at) => at < values.length && tallAt(at) && value % 2 === 1 && value > 2),
            score: [sameHand, lowAfter, bridgeThrows, waits, short, shape, values.length + bridge.length, upHeight],
          });
        }
        return;
      }
      const hasProp = (state & 1n) !== 0n;
      const shifted = state >> 1n;
      const tryStep = (value: number, up: boolean) => {
        if (value > 0 && (shifted & bit(value - 1)) !== 0n) return;
        // The holds' own landings, two beats after they begin, must stay free.
        const landing = index + value;
        if (value > 0 && turn.held === 2 && (landing === length + 2 || landing === length + 3)) return;
        // Nothing may land while the hands are empty for a full-up spin.
        if (value > 0 && turn.held === 0 && (landing === length || landing === length + 1)) return;
        const upsNow = upCount + (up && value > 2 ? 1 : 0);
        if (upsNow > ups) return;
        walk(value > 0 ? shifted | bit(value - 1) : shifted, [...steps, { value, up }], inTurn || up, upsNow);
      };
      // The turn: a hand with a prop holds it or sends up it high - never low. The hold
      // comes first, and the shower's own throws last, because a prop a hand keeps for a
      // beat or two is what lines the ups up with the line after: the walk meets that way
      // before the state pruning can bury it (see keep).
      if (hasProp) {
        tryStep(2, true);
        const raised = Math.max(tall, lowestUp);
        for (let value = raised; value <= highestUp; value += 1) tryStep(value, true);
        for (let value = lowestUp; value < raised; value += 1) tryStep(value, true);
      } else if (steps.length > 0) {
        tryStep(0, true);
      }
      // Still the shower: its own throws, the tall one possibly higher.
      if (!inTurn && hasProp) {
        if (tallAt(index)) for (let value = tall; value <= tall + 4; value += 1) tryStep(value, false);
        else tryStep(low, false);
      }
    };
    walk(start, [], false, 0);
    if (best.length > 0 && firstLength === undefined) firstLength = length;
  }
  // No turn lands the next line on its pinned hand: throw it the plain way instead.
  if (best.length === 0 && pinnedParity !== undefined) {
    return showerTurnBridges(start, goal, maximumThrow, ballCount, previous, routineValues, turn);
  }
  best.sort((a, b) => a.score.reduce((order, value, index) => order || value - b.score[index], 0));
  // The pick, then the walk's own order for the retries: a second way to the same landing
  // state was pruned, so the ranking's next-best may be the same turn over again.
  const seenValues = new Set<string>();
  return [...best.slice(0, 1), ...first]
    .filter((candidate) => {
      const key = candidate.values.join(" ");
      if (seenValues.has(key)) return false;
      seenValues.add(key);
      return true;
    })
    .slice(0, MAX_BRIDGE_ALTERNATIVES)
    .map(({ values, holdIndex, outside }) => ({ values, holdIndex, outside }));
}

/**
 * A turn out of a two-throw shower (51, 73, b3, 91, d1) thrown the way a juggler throws
 * it: the shower runs as it is up to the turn, then the hand that throws the shower's
 * tall throws sends the turn's ups, one on each of its beats, a little higher than its
 * shower throw and crossing as its shower throws do, while the other hand keeps feeding
 * it with the shower's own low throw. Once the ups are all in the air the juggler spins
 * (empty-handed for a full-up turn, one prop in each hand otherwise) and the next line
 * carries on, on the same hand it would have without the turn.
 *
 * 5 club shower / 5 up 360 / 5 club shower is 9 1 9 1 then b 1 b 1 b 1 b 1 b - five
 * 11s from the right hand, the left passing its 1s across - the spin, and 1 9 1 9 on.
 *
 * Returns the turns ranked best first, or nothing when the shower cannot be thrown this
 * way, and showerTurnBridges' search is used instead.
 */
function tallHandShowerTurns(
  start: bigint,
  goal: bigint,
  maximumThrow: number,
  ballCount: number,
  previous: ParsedSiteswap,
  routineValues: number[],
  turn: ShowerTurn,
  pinnedParity: number | undefined,
  next: ParsedSiteswap,
): ShowerTurnBridge[] {
  if (previous.synchronousPairs || previous.values.length !== 2 || previous.values[0] === previous.values[1]) return [];
  const tall = Math.max(...previous.values);
  const low = Math.min(...previous.values);
  const tallIndex = routineValues.lastIndexOf(tall);
  if (tallIndex < 0) return [];
  const offset = routineValues.length;
  const tallAt = (index: number) => (offset + index) % 2 === tallIndex % 2;
  const bit = (index: number) => 1n << BigInt(index);
  const holds = turn.held === 2 ? [2, 2] : [0, 0];
  const ups = turn.held === 2 ? ballCount - 2 : ballCount;
  if (ups < 1) return [];
  // Higher than the shower's own tall throw, and odd so they cross as it does.
  const upValues = [tall + 2, tall + 4, tall + 6].map(value => value % 2 === tall % 2 ? value : value + 1);
  const nextValues = new Set(next.values);
  // After the spin: holds, waits and the next line's own throws, never a low or even one.
  const clean = (value: number) => value === 0 || value === 2 || nextValues.has(value) ||
    (value > ballCount && value % 2 === 1);

  const exits = new Map<string, number[] | undefined>();
  const exitOf = (after: bigint, parity: number | undefined): number[] | undefined => {
    const key = `${after}:${parity}`;
    if (exits.has(key)) return exits.get(key);
    let exit: number[] | undefined;
    for (let length = 0; length <= 10 && exit === undefined; length += 1) {
      if (parity !== undefined && length % 2 !== parity) continue;
      const ways = connectionsOfLength(after, goal, Math.max(maximumThrow, ...upValues), length, 40, clean);
      if (ways.length > 0) exit = ways.reduce((a, b) => Math.max(0, ...b) < Math.max(0, ...a) ? b : a);
    }
    exits.set(key, exit);
    return exit;
  };

  type Step = { value: number; up: boolean };
  const found: (ShowerTurnBridge & { score: number[] })[] = [];
  const maxSteps = 2 * ups + 6;
  const walk = (state: bigint, steps: Step[], upCount: number): void => {
    if (found.length >= 64) return;
    const index = steps.length;
    // The ups must all still be in the air when the spin begins.
    const upLandings = steps.map((step, at) => step.up ? at + step.value : Infinity);
    if (upLandings.some(landing => landing !== Infinity && landing < index + holds.length)) return;
    // With the ups thrown, the spin may begin, after the feed hand's last pass or two.
    const spin = (): void => {
      let after = state;
      for (const hold of holds) {
        const hasProp = (after & 1n) !== 0n;
        if (hasProp !== (hold > 0)) return;
        const shifted = after >> 1n;
        if (hold > 0 && (shifted & bit(hold - 1)) !== 0n) return;
        after = hold > 0 ? shifted | bit(hold - 1) : shifted;
      }
      const exitParity = pinnedParity === undefined
        ? undefined
        : ((pinnedParity - index - holds.length) % 2 + 2) % 2;
      const exit = exitOf(after, exitParity);
      if (exit === undefined) return;
      const values = steps.map(step => step.value);
      const upThrows = steps.filter(step => step.up).map(step => step.value);
      const firstUp = steps.findIndex(step => step.up);
      const waits = steps.filter(step => !step.up && step.value === 2).length;
      found.push({
        values: [...values, ...holds, ...exit],
        holdIndex: values.length,
        outside: [...values, ...holds, ...exit].map((value, at) => at < values.length && tallAt(at) && value > 2),
        score: [
          waits,
          firstUp,
          new Set(upThrows).size,
          Math.max(...upThrows),
          exit.filter(value => value > 2).length,
          exit.length,
        ],
      });
    };
    if (upCount === ups) spin();
    if (index >= maxSteps) return;
    const hasProp = (state & 1n) !== 0n;
    const shifted = state >> 1n;
    const tryStep = (value: number, up: boolean) => {
      if (value > 0 && (shifted & bit(value - 1)) !== 0n) return;
      walk(value > 0 ? shifted | bit(value - 1) : shifted, [...steps, { value, up }], upCount + (up ? 1 : 0));
    };
    const started = upCount > 0;
    if (!hasProp) {
      tryStep(0, false);
    } else if (tallAt(index)) {
      if (upCount < ups) for (const value of upValues) tryStep(value, true);
      // The shower may run a beat or two into the turn's line before the ups begin.
      if (!started && index < 4) tryStep(tall, false);
      if (started) tryStep(2, false);
    } else {
      tryStep(low, false);
      tryStep(2, false);
    }
  };
  walk(start, [], 0);
  found.sort((a, b) => a.score.reduce((order, value, index) => order || value - b.score[index], 0));
  return found.slice(0, MAX_BRIDGE_ALTERNATIVES).map(({ values, holdIndex, outside }) => ({ values, holdIndex, outside }));
}

/**
 * How many alternatives a join offers. The first is always the connection the
 * builder picks on its own, so a routine that never asks for another is unchanged.
 */
const MAX_BRIDGE_ALTERNATIVES = 16;

/**
 * The bridges a join may use, best first: the one the search picks, then the other
 * connections of the same length, lowest tallest throw first, then those one pair of
 * throws longer. A quick pass (a 1) is kept out of the alternatives, and so is a
 * bridge taller than the default one by more than two, so an alternative never
 * climbs a ladder the default did not.
 */
function bridgeAlternatives(
  start: bigint,
  goal: bigint,
  maximumThrow: number,
  primary: number[],
): number[][] {
  const tallest = (values: number[]) => Math.max(0, ...values);
  const ceiling = tallest(primary) + 2;
  const key = (values: number[]) => values.join(",");
  const seen = new Set([key(primary)]);
  const others: number[][] = [];
  for (const length of [primary.length, primary.length + 2]) {
    for (const candidate of connectionsOfLength(start, goal, Math.min(maximumThrow, ceiling), length, 400)) {
      if (seen.has(key(candidate))) continue;
      if (candidate.includes(1) && !primary.includes(1)) continue;
      seen.add(key(candidate));
      others.push(candidate);
    }
  }
  // Lowest tallest throw first, then the fewest distinct heights (a bridge that
  // steps evenly reads as one move rather than a scatter of throws).
  const shortestLength = primary.length;
  others.sort((a, b) =>
    (a.length - shortestLength) - (b.length - shortestLength) ||
    tallest(a) - tallest(b) ||
    new Set(a).size - new Set(b).size);
  return [primary, ...others.slice(0, MAX_BRIDGE_ALTERNATIVES - 1)];
}

/**
 * One beat of the landing state, the same step the connection search takes: a throw
 * of `value` lands `value - 1` beats after the next beat.
 */
function advanceState(state: bigint, value: number): bigint {
  const landingBit = value > 0 ? 1n << BigInt(value - 1) : 0n;
  return (state >> 1n) | landingBit;
}

export function buildContinuousRoutine(
  patterns: ParsedSiteswap[],
  options: {
    cyclesPerPattern?: number;
    throwsPerPattern?: number[];
    durationBeats?: number,
    stopAtEnd?: boolean,
    startFromHeld?: boolean,
    /** Per pattern: its first throw must be thrown by the right hand. */
    startOnRight?: (boolean | undefined)[],
    /**
     * Per join (the bridge into each pattern, then the one out of the last): which
     * of that join's alternatives to use. Unset or 0 is the builder's own choice.
     */
    bridgeChoices?: number[],
    /**
     * Per pattern: the bridge into it throws a turn straight out of the shower line
     * before it (see showerTurnBridges).
     */
    showerTurns?: (ShowerTurn | undefined)[],
  } = {},
): {
  schedule: Schedule,
  patternStartBeats: number[],
  bridgeAlternatives: string[][][],
  /** Per pattern: the beat a shower turn's holds begin on, if its bridge throws one. */
  showerTurnHolds: (number | undefined)[],
} {
  if (patterns.length === 0) throw new Error("No patterns provided.");
  // A routine that names a synchronous line needs the shared async/sync beat
  // grid, so it is built by buildMixedRoutine. Async-only routines keep the
  // original one-value-per-beat builder untouched.
  if (patterns.some((pattern) => pattern.synchronousPairs)) {
    // Shower turns are thrown by the asynchronous builder only; a routine with a
    // synchronous line turns the template way.
    return { ...buildMixedRoutine(patterns, options), showerTurnHolds: [] };
  }
  const validations = patterns.map(validateSiteswap);
  const ballCounts = validations.map(validation => validation.valid ? validation.ballCount : undefined);
  if (ballCounts.some(count => count === undefined)) throw new Error("Invalid pattern in routine.");

  const ballCount = ballCounts[0]!;
  if (ballCounts.some(count => count !== ballCount)) {
    throw new Error("All patterns in routine must have the same number of objects.");
  }

  const routineValues: number[] = [];
  // Whether each slot is thrown to the outside column, so a routine line keeps
  // the same paths as that pattern on its own (645 throws its 6s outside).
  const outsideSlots: boolean[] = [];
  const depthOffsetSlots: (number | undefined)[] = [];
  const slotIndexes: (number | undefined)[] = [];
  const overrideSlots: (ThrowOverride | undefined)[] = [];
  /** Whether each slot is a fountain line's own throw (see fountainThrowValues). */
  const fountainSlots: boolean[] = [];
  const patternStartBeats: number[] = [];

  const maximumThrow = Math.max(9, ballCount, ...patterns.flatMap(p => p.values));
  const cascadeState = periodicState([ballCount]);
  let currentState = cascadeState;
  /** Per join, each alternative bridge as one entry per beat (see bridgeAlternatives). */
  const alternativeCounts: string[][][] = [];
  /** Per pattern: the routine slot where a shower turn's holds begin (see showerTurnBridges). */
  const showerTurnHolds: (number | undefined)[] = [];

  for (const [patternIndex, pattern] of patterns.entries()) {
    const targetState = periodicState(pattern.values);
    // A named round pattern starts its first throw on the right hand, exactly as the
    // siteswap box cold-starts it, so the tall throw it writes first is the right
    // hand's and the left-handed mirror is the left hand's. The bridge pays for that
    // with one extra throw; when the state graph has no bridge of that length, the
    // plain one is used rather than failing the routine.
    const pinnedParity = options.startOnRight?.[patternIndex] === true
      ? routineValues.length % 2
      : undefined;
    try {
      const primary = (pinnedParity === undefined
        ? undefined
        : connectStatesWithParity(currentState, targetState, maximumThrow, pinnedParity))
        ?? connectStates(currentState, targetState, maximumThrow);
      const choice = options.bridgeChoices?.[patternIndex] ?? 0;
      const previous = patterns[patternIndex - 1];
      const showerTurn = options.showerTurns?.[patternIndex];
      // The turn thrown from the shower's tall hand; the general search only when the
      // shower cannot be thrown that way.
      const tallHandTurns = showerTurn !== undefined && previous !== undefined
        ? tallHandShowerTurns(currentState, targetState, maximumThrow, ballCount, previous, routineValues, showerTurn, pinnedParity, pattern)
        : [];
      const turnBridges = showerTurn !== undefined && previous !== undefined
        ? tallHandTurns.length > 0
          ? tallHandTurns
          : showerTurnBridges(currentState, targetState, maximumThrow, ballCount, previous, routineValues, showerTurn, pinnedParity)
        : [];
      if (turnBridges.length > 0) {
        // The turn's own bridge: its alternatives are its other ways of being thrown.
        alternativeCounts.push(turnBridges.map(bridge => bridge.values.map(String)));
        const bridge = turnBridges[Math.min(choice, turnBridges.length - 1)];
        showerTurnHolds[patternIndex] = routineValues.length + bridge.holdIndex;
        routineValues.push(...bridge.values);
        outsideSlots.push(...bridge.outside);
        depthOffsetSlots.push(...bridge.outside.map(() => undefined));
        slotIndexes.push(...bridge.outside.map(() => undefined));
        overrideSlots.push(...bridge.outside.map(() => undefined));
        fountainSlots.push(...bridge.values.map(() => false));
      } else {
        const alternatives = bridgeAlternatives(currentState, targetState, maximumThrow, primary);
        alternativeCounts.push(alternatives.map(values => values.map(String)));
        const connectionIn = alternatives[Math.min(choice, alternatives.length - 1)];
        routineValues.push(...connectionIn);
        outsideSlots.push(...connectionIn.map(() => false));
        depthOffsetSlots.push(...connectionIn.map(() => undefined));
        slotIndexes.push(...connectionIn.map(() => undefined));
        overrideSlots.push(...connectionIn.map(() => undefined));
        fountainSlots.push(...connectionIn.map(() => false));
      }
    } catch (e) {
      throw new Error(`Could not find a smooth way into pattern ${pattern.source}`);
    }
    // Recorded after any bridging throws so a caller can tell where this
    // pattern's own values begin.
    patternStartBeats.push(routineValues.length);
    const cycles = options.cyclesPerPattern ?? Math.max(2, Math.floor((ballCount * 2) / pattern.values.length));
    const throwsWanted = options.throwsPerPattern?.[patternIndex];
    const block: number[] = [];
    if (throwsWanted === undefined) {
      for (let i = 0; i < cycles; i++) {
        block.push(...pattern.values);
      }
    } else {
      const wholeCycles = Math.floor(throwsWanted / pattern.values.length);
      for (let i = 0; i < wholeCycles; i++) {
        block.push(...pattern.values);
      }
      for (let i = wholeCycles * pattern.values.length; i < throwsWanted; i++) {
        block.push(pattern.values[i % pattern.values.length]);
      }
    }
    routineValues.push(...block);
    outsideSlots.push(...block.map((value, index) => isOutsideSlot(pattern, index, value)));
    depthOffsetSlots.push(...block.map((value, index) => {
      const ov = pattern.throwOverrides?.[index % pattern.values.length];
      if (ov?.path !== "inside") return undefined;
      return isOutsideSlot({ ...pattern, throwOverrides: undefined }, index, value) ? 0.11 : undefined;
    }));
    slotIndexes.push(...block.map((_, index) => index % pattern.values.length));
    overrideSlots.push(...block.map((_, index) => pattern.throwOverrides?.[index % pattern.values.length]));
    const fountainValues = fountainThrowValues(pattern);
    fountainSlots.push(...block.map(value => fountainValues.includes(value)));
    // Carry the true landing state across the block. A turn eats some of the next
    // line's throws, so that line's block is not a whole number of cycles and stops
    // the pattern rotated: the next connection has to start from there, exactly as
    // the mixed builder does, or the join throws two props onto one beat.
    currentState = block.reduce(advanceState, targetState);
  }

  try {
    const primary = connectStates(currentState, cascadeState, maximumThrow);
    const choice = options.bridgeChoices?.[patterns.length] ?? 0;
    const alternatives = bridgeAlternatives(currentState, cascadeState, maximumThrow, primary);
    alternativeCounts.push(alternatives.map(values => values.map(String)));
    const connectionOut = alternatives[Math.min(choice, alternatives.length - 1)];
    routineValues.push(...connectionOut);
    outsideSlots.push(...connectionOut.map(() => false));
    depthOffsetSlots.push(...connectionOut.map(() => undefined));
    slotIndexes.push(...connectionOut.map(() => undefined));
    overrideSlots.push(...connectionOut.map(() => undefined));
    fountainSlots.push(...connectionOut.map(() => false));
  } catch (e) {
    alternativeCounts.push([[]]);
  }

  const durationBeats = options.durationBeats ?? 4096;
  const routineMaxThrow = Math.max(ballCount, ...routineValues);
  const warmupBeats = routineMaxThrow * 4 + patterns[0].values.length * 2;
  const arrivals = new Map<number, number>();
  const events: ThrowEvent[] = [];
  let nextBallId = 0;

  // A `start` routine settles for a few beats before the first throw. The count is
  // even so that throw comes from the right hand: a cold start then holds the extra
  // props in the right - two right, one left for three clubs - like a juggler
  // picking up a cascade.
  const startOffset = options.startFromHeld ? 4 : 0;
  const startBeat = options.startFromHeld ? startOffset : -warmupBeats;

  // A routine that stops at its end runs every throw it was given: the caller's
  // duration counts the lines' own throws, and a long bridge (a shower turn's) must
  // not cut the last line short.
  const lastBeat = Math.max(durationBeats, options.stopAtEnd ? routineValues.length : 0) + routineMaxThrow + startOffset;
  for (let beat = startBeat; beat <= lastBeat; beat += 1) {
    const routineIndex = options.startFromHeld ? beat - startOffset : beat;
    const pastEnd = routineIndex >= 0 && routineIndex >= routineValues.length;
    const arrivingBall = arrivals.get(beat);

    if (options.stopAtEnd && pastEnd) {
      continue;
    }

    const value = pastEnd ? ballCount : (routineIndex >= 0 ? routineValues[routineIndex] : ballCount);
    const outside = !pastEnd && routineIndex >= 0 && outsideSlots[routineIndex] === true;
    const depthOffset = !pastEnd && routineIndex >= 0 ? depthOffsetSlots[routineIndex] : undefined;
    const fountain = !pastEnd && routineIndex >= 0 && fountainSlots[routineIndex] === true;
    const slot = !pastEnd && routineIndex >= 0 ? slotIndexes[routineIndex] : undefined;
    const override = !pastEnd && routineIndex >= 0 ? overrideSlots[routineIndex] : undefined;

    if (value === 0) {
      if (arrivingBall !== undefined) throw new Error(`Internal transition collision on empty beat ${beat}.`);
      continue;
    }
    const ballId = arrivingBall ?? nextBallId++;
    const catchBeat = beat + value;
    if (arrivals.has(catchBeat)) throw new Error(`Internal transition collision at beat ${catchBeat}.`);
    arrivals.set(catchBeat, ballId);
    events.push({
      beat,
      value,
      sourceHand: handAtBeat(beat),
      destinationHand: handAtBeat(catchBeat),
      ballId,
      catchBeat,
      ...(slot !== undefined ? { patternSlot: slot } : {}),
      ...(outside ? { outside: true } : {}),
      ...(depthOffset !== undefined ? { depthOffset } : {}),
      ...(fountain ? { fountain: true } : {}),
      ...(override?.style ? { style: override.style, customStyle: true as const } : {}),
      ...(override?.spin !== undefined ? { spin: override.spin } : {}),
    });
  }

  // Every prop the routine throws is one of the pattern's own: a hand that throws with
  // nothing landing in it would take a new one, which the filter below would drop.
  if (nextBallId > ballCount) {
    const extra = events.find(event => event.ballId >= ballCount)!;
    throw new Error(`Internal transition error: the ${extra.sourceHand} hand throws at beat ${extra.beat} with no prop in it.`);
  }
  const activeBallIds = new Set(
    events
      .filter((event) => event.beat >= startOffset && event.beat < routineMaxThrow + patterns[0].values.length + startOffset)
      .map((event) => event.ballId),
  );
  if (activeBallIds.size !== ballCount) throw new Error("Internal transition error: ball count changed.");
  const remappedIds = new Map<number, number>();
  [...activeBallIds].sort((a, b) => a - b).forEach((id, index) => remappedIds.set(id, index));
  const stableEvents = events
    .filter((event) => remappedIds.has(event.ballId))
    .map((event) => ({ ...event, ballId: remappedIds.get(event.ballId)! }));

  const eventsByBall = new Map<number, ThrowEvent[]>();
  for (let ballId = 0; ballId < ballCount; ballId += 1) eventsByBall.set(ballId, []);
  for (const event of stableEvents) eventsByBall.get(event.ballId)!.push(event);
  for (const ballEvents of eventsByBall.values()) {
    if (options.startFromHeld && ballEvents.length > 0) {
      const first = ballEvents[0];
      ballEvents.unshift({
        beat: 0,
        value: 2,
        sourceHand: first.sourceHand,
        destinationHand: first.sourceHand,
        ballId: first.ballId,
        catchBeat: first.beat,
        openingHold: true,
      });
    }
    if (ballEvents.length > 0) {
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
      ballEvents[index].nextDestinationHand = ballEvents[index + 1].destinationHand;
      if (ballEvents[index].depthOffset !== undefined || ballEvents[index + 1].depthOffset !== undefined) {
        ballEvents[index].nextDepthOffset = ballEvents[index + 1].depthOffset ?? 0;
      }
    }
  }

  // The synthetic opening holds belong in the event list: the renderer builds its
  // per-hand lists from here, and the arm needs the held prop to swing out of the
  // rest pose into the first throw. Terminal holds stay out, so a collect keeps its
  // own settle.
  const scheduleEvents = [...eventsByBall.values()].flat()
    .filter(event => Number.isFinite(event.catchBeat))
    .sort((a, b) => a.beat - b.beat);

  return { schedule: { ballCount, events: scheduleEvents, eventsByBall },
    // Beat space, so callers can compare these directly with event beats.
    patternStartBeats: patternStartBeats.map(beat => beat + startOffset),
    bridgeAlternatives: alternativeCounts,
    showerTurnHolds: showerTurnHolds.map(slot => slot === undefined ? undefined : slot + startOffset) };
}
