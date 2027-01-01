import { markCrossingPairs } from "./crossingPairs";
import { fountainThrowValues, handAtBeat, isOutsideSlot, throwLook } from "./buildSchedule";
import { asyncHandState, applyStep, connectMixed, mixedHorizon, syncState, type MixedMode, type MixedStep } from "./connectMixed";
import { isHoldEvent, throwContactBeat, throwReleaseBeat } from "../simulation/trajectory";
import type { Hand, ParsedSiteswap, Schedule, SynchronousPair, ThrowEvent } from "./types";
import { validateSiteswap } from "./validateSiteswap";

const other = (hand: Hand): Hand => (hand === "left" ? "right" : "left");

/**
 * What one step of extra height costs a bridge, in throws. Height and length both
 * matter: a bridge that is a ladder of much higher throws leaves the frame the line's
 * own throws are framed for, and the lowest bridge can take a long way round (out of
 * (8,6) into a seven cascade the lowest one is twenty beats of shuffled pairs, where
 * one throw a step taller hands straight back with a 1x). So a bridge is chosen by
 * its throws plus this much for every step above the lowest bridge's tallest throw:
 * a taller bridge has to save more than this many throws per step to win.
 */
const BRIDGE_HEIGHT_COST = 4;

const stepValues = (step: MixedStep): number[] =>
  step.kind === "async" ? [step.value] : [step.right.value, step.left.value];

const advanceParity = (parity: number, step: MixedStep): number =>
  step.kind === "sync" && step.shortBeat ? parity : parity ^ 1;

/**
 * The beats one pattern line contributes to the routine. An asynchronous line
 * is one value per beat; a synchronous line is a pair plus the empty beat that
 * follows it, so its block is always an even number of beats.
 */
function blockSteps(
  pattern: ParsedSiteswap,
  mode: MixedMode,
  beatsWanted: number | undefined,
  ballCount: number,
  cyclesPerPattern: number | undefined,
  syncPairs: SynchronousPair[],
): MixedStep[] {
  const beats = beatsWanted ??
    (cyclesPerPattern ?? Math.max(2, Math.floor((ballCount * 2) / pattern.values.length))) * pattern.values.length;
  if (mode === "sync") {
    const pairs = syncPairs;
    const pairCount = Math.ceil(beats / 2);
    const steps: MixedStep[] = [];
    for (let index = 0; index < pairCount; index += 1) {
      const pair = pairs[index % pairs.length];
      // The line may have started on a later pair, but a throw's settings go by its place as written.
      const place = (pattern.synchronousPairs!.indexOf(pairs[0]) + index) * 2;
      const side = (spec: SynchronousPair["left"], offset: number) => ({
        ...spec,
        ...(pattern.throwOverrides ? { look: throwLook(pattern, place + offset, spec.value, !spec.cross) } : {}),
      });
      steps.push({ kind: "sync", right: side(pair.right, 1), left: side(pair.left, 0) });
      steps.push({ kind: "async", value: 0 });
    }
    return steps;
  }
  const wholeCycles = Math.floor(beats / pattern.values.length);
  const values: number[] = [];
  for (let index = 0; index < wholeCycles; index += 1) values.push(...pattern.values);
  for (let index = wholeCycles * pattern.values.length; index < beats; index += 1) {
    values.push(pattern.values[index % pattern.values.length]);
  }
  const fountain = fountainThrowValues(pattern);
  return values.map((value, index) => ({
    kind: "async", value, outside: isOutsideSlot(pattern, index, value),
    ...(fountain.includes(value) ? { fountain: true } : {}),
    ...(pattern.throwOverrides ? { look: throwLook(pattern, index, value, value % 2 === 0) } : {}),
  }));
}

/**
 * Builds a routine whose lines may be asynchronous or synchronous, inserting the
 * extra throws the state search needs to cross between the two rhythms.
 */
export function buildMixedRoutine(
  patterns: ParsedSiteswap[],
  options: {
    cyclesPerPattern?: number;
    throwsPerPattern?: number[];
    durationBeats?: number;
    stopAtEnd?: boolean;
    startFromHeld?: boolean;
    /** Per join: which of that join's alternative bridges to use (0 is the default). */
    bridgeChoices?: number[];
  } = {},
): { schedule: Schedule; patternStartBeats: number[]; bridgeAlternatives: string[][][] } {
  if (patterns.length === 0) throw new Error("No patterns provided.");
  const validations = patterns.map(validateSiteswap);
  if (validations.some((validation) => !validation.valid)) throw new Error("Invalid pattern in routine.");
  const ballCounts = validations.map((validation) => (validation as { ballCount: number }).ballCount);
  const ballCount = ballCounts[0];
  if (ballCounts.some((count) => count !== ballCount)) {
    throw new Error("All patterns in routine must have the same number of objects.");
  }

  // The blanket cap is the widest the search may go: the landing-state horizon is
  // built from it, so it must not shrink. minimumThrow is the patterns' own height,
  // which is the lowest a bridge could possibly be built from.
  const maximumThrow = Math.max(9, ballCount, ...patterns.flatMap((pattern) => pattern.values));
  const minimumThrow = Math.max(2, ballCount, ...patterns.flatMap((pattern) => pattern.values));
  const horizon = mixedHorizon(maximumThrow);

  let currentState = asyncHandState([ballCount], horizon);
  let currentMode: MixedMode = "async";
  let parity = 0;
  const steps: MixedStep[] = [];
  const patternStartBeats: number[] = [];
  /** Per join, each alternative bridge as one entry per beat (see buildContinuousRoutine). */
  const alternativeCounts: string[][][] = [];

  for (const [index, pattern] of patterns.entries()) {
    const mode: MixedMode = pattern.synchronousPairs ? "sync" : "async";
    // A synchronous line may start on any of its pairs. Which pair phase a line
    // begins on is a property of the bridge into it, not of the pattern, so the
    // search is free to enter on whichever phase gives the tidiest change of
    // cadence (and, with it, whichever hand throws the first crossing throw).
    const lineOptions: { pairs: SynchronousPair[]; goal: bigint }[] = mode === "sync"
      ? pattern.synchronousPairs!.map((_, offset) => {
        const pairs = pattern.synchronousPairs!.map((__, step) =>
          pattern.synchronousPairs![(step + offset) % pattern.synchronousPairs!.length]);
        return { pairs, goal: syncState(pairs, horizon) };
      })
      : [{ pairs: [], goal: asyncHandState(pattern.values, horizon) }];

    // Height and length both matter, and they pull against each other: the search
    // returns the shortest bridge in beats, which at a high cap is a ladder of
    // ever-taller throws (entering (6x,4)* from a five-club cascade was 6, 7, 8, 9,
    // the last of them 6.6 m against the cascade's own 2.4 m), while the very
    // lowest bridge can take a long way round. So: find the lowest height that
    // connects at all, then take the fewest throws at that height.
    const bridgeAt = (goal: bigint, pairs: SynchronousPair[], cap: number, order: "ascending" | "descending" = "ascending",
      forbidden: number[] = []) =>
      connectMixed(currentState, goal, {
        forbidden,
        startMode: currentMode,
        startParity: parity,
        allowSwitch: currentMode !== mode,
        maximumThrow: cap,
        maximumSync: cap,
        preferPairs: pairs,
        order,
      });
    const heightAndThrows = (connection: MixedStep[]) => {
      const values = connection.flatMap(stepValues);
      return { tallest: Math.max(...values), throws: values.filter(value => value > 0).length };
    };
    // Every distinct bridge the height caps turn up, for a routine that has to try
    // another one when its first choice puts two props through each other.
    const spare: { option: { pairs: SynchronousPair[]; goal: bigint }; connection: MixedStep[]; tallest: number; throws: number }[] = [];
    const bestBridge = (option: { pairs: SynchronousPair[]; goal: bigint }): MixedStep[] | undefined => {
      const candidates: { connection: MixedStep[]; tallest: number; throws: number }[] = [];
      for (let cap = minimumThrow; cap <= maximumThrow; cap += 1) {
        // A bridge whose tallest throw is this cap costs at least one throw plus its
        // height: once that cannot beat the best so far, no taller cap can either.
        if (candidates.length > 0) {
          const lowest = Math.min(...candidates.map(candidate => candidate.tallest));
          const bestCost = Math.min(...candidates.map(candidate =>
            candidate.throws + BRIDGE_HEIGHT_COST * (candidate.tallest - lowest)));
          if (1 + BRIDGE_HEIGHT_COST * (cap - lowest) >= bestCost) break;
        }
        const candidate = bridgeAt(option.goal, option.pairs, cap);
        if (!candidate) continue;
        candidates.push({ connection: candidate, ...heightAndThrows(candidate) });
        spare.push({ option, connection: candidate, ...heightAndThrows(candidate) });
      }
      const lowestTallest = Math.min(...candidates.map(candidate => candidate.tallest));
      const cost = (candidate: (typeof candidates)[number]) =>
        candidate.throws + BRIDGE_HEIGHT_COST * (candidate.tallest - lowestTallest);
      let chosen: (typeof candidates)[number] | undefined;
      for (const candidate of candidates) {
        if (chosen === undefined || cost(candidate) < cost(chosen) ||
          (cost(candidate) === cost(chosen) && candidate.tallest < chosen.tallest)) {
          chosen = candidate;
        }
      }
      // Nothing connected within the patterns' own height: fall back to the widest
      // search the state horizon supports, so no routine that built before fails now.
      return chosen?.connection ?? bridgeAt(option.goal, option.pairs, maximumThrow);
    };

    let best: { pairs: SynchronousPair[]; goal: bigint; connection: MixedStep[] } | undefined;
    const previousPattern = patterns[index - 1];
    // A half-shower join is the same transition two clubs apart: (6x,4)* is the
    // five-club half shower and (8x,6)* its seven-club sibling, so the entry and the
    // exit are written once with the pair pattern's own throw values lifted into them.
    const entryLift = previousPattern?.source === "5" && pattern.source === "(6x,4)*" ? 0
      : undefined;
    const exitLift = previousPattern?.source === "(6x,4)*" && pattern.source === "5" ? 0
      : undefined;
    const entersHalfShower = entryLift !== undefined &&
      parity === 0 && currentState === asyncHandState([5 + entryLift], horizon);
    // (8x,6)* is the seven-club half shower, and its reference entry is the same idea
    // one sub-rhythm longer: a seven-cascade throw lands seven beats on, which is off
    // the pair grid, so the entry starts two beats earlier than the five-club one and
    // crosses its high throws so every landing still falls on a pair beat.
    const entersSevenBallHalfShower =
      previousPattern?.source === "7" && pattern.source === "(8x,6)*" &&
      parity === 0 && currentState === asyncHandState([7], horizon);
    if (entersHalfShower) {
      // Standard entry: 6x 5 6x 1x, or 8x 7 8x 1x for the seven-club pair. Keep the
      // four throws literal so the hands continue alternating naturally into the
      // first synchronous pair.
      const lift = entryLift!;
      const connection: MixedStep[] = [
        { kind: "async", value: 6 + lift, cross: true, depthOffset: 0.074 },
        { kind: "async", value: 5 + lift },
        { kind: "async", value: 6 + lift, cross: true, depthOffset: 0.074 },
        { kind: "async", value: 1, cross: true, hold: true },
      ];
      let goal = currentState;
      let bridgeParity = parity;
      for (const step of connection) {
        goal = applyStep(goal, step, bridgeParity);
        bridgeParity ^= 1;
      }
      best = { pairs: pattern.synchronousPairs!, goal, connection };
    } else if (entersSevenBallHalfShower) {
      // Reference entry for the seven-club pair, six throws long: two crossing eights
      // and a crossing seven into the first pair, a crossing seven and eight to keep
      // the pair grid, then the crossing one into the pair itself. (A seven-cascade
      // throw lands seven beats on, so the four-throw five-club entry would leave a
      // prop arriving on an off-beat.)
      const connection: MixedStep[] = [
        { kind: "async", value: 8, cross: true, depthOffset: 0.074 },
        { kind: "async", value: 7 },
        { kind: "async", value: 8, cross: true, depthOffset: 0.074 },
        { kind: "async", value: 7 },
        { kind: "async", value: 8, cross: true, depthOffset: 0.074 },
        { kind: "async", value: 1, cross: true, hold: true },
      ];
      let goal = currentState;
      let bridgeParity = parity;
      for (const step of connection) {
        goal = applyStep(goal, step, bridgeParity);
        bridgeParity ^= 1;
      }
      best = { pairs: pattern.synchronousPairs!, goal, connection };
    } else if (
      previousPattern?.source === "(8x,6)*" && pattern.source === "7" &&
      currentState === syncState(previousPattern.synchronousPairs!, horizon)
    ) {
      // Short hand-back out of the pairs, found with the same landing-state model the
      // search uses: two pair rounds and a short one, whose throws are the pair
      // pattern's own crossing throw re-aimed so each prop lands on the next beat of
      // the cascade, alternating hands. No holds and no quick passes, so the change of
      // cadence reads the way the five-club one does.
      const connection: MixedStep[] = [
        { kind: "sync", left: { value: 7, cross: false }, right: { value: 8, cross: true } },
        { kind: "async", value: 0 },
        { kind: "sync", left: { value: 7, cross: false }, right: { value: 8, cross: true } },
        { kind: "async", value: 0 },
        { kind: "sync", left: { value: 7, cross: false }, right: { value: 1, cross: true, hold: true }, shortBeat: true },
      ];
      let goal = currentState;
      let bridgeParity = parity;
      for (const step of connection) {
        goal = applyStep(goal, step, bridgeParity);
        bridgeParity = advanceParity(bridgeParity, step);
      }
      best = { pairs: [], goal, connection };
    } else if (exitLift !== undefined) {
      // Standard hybrid-siteswap exit: (7,4)(4,6x)(5,1x)! or its mirror, with every
      // value two higher for the seven-club pair. The next pair phase decides which
      // hand gets the high throw; the final 1x supplies the first cascade throw.
      const lift = exitLift;
      const high = 7 + lift;
      const self = 4 + lift;
      const crossing = 6 + lift;
      const shortBeatThrow = 5 + lift;
      const previousPairs = previousPattern.synchronousPairs!;
      const firstPhase = currentState === syncState(previousPairs, horizon);
      const connection: MixedStep[] = firstPhase
        ? [
            {
              kind: "sync",
              left: { value: high, cross: false },
              right: { value: self, cross: false },
            },
            { kind: "async", value: 0 },
            {
              kind: "sync",
              left: { value: self, cross: false },
              right: { value: crossing, cross: true },
            },
            { kind: "async", value: 0 },
            {
              kind: "sync",
              left: { value: shortBeatThrow, cross: false },
              right: { value: 1, cross: true, hold: true },
              shortBeat: true,
            },
          ]
        : [
            {
              kind: "sync",
              left: { value: self, cross: false },
              right: { value: high, cross: false },
            },
            { kind: "async", value: 0 },
            {
              kind: "sync",
              left: { value: crossing, cross: true },
              right: { value: self, cross: false },
            },
            { kind: "async", value: 0 },
            {
              kind: "sync",
              left: { value: 1, cross: true, hold: true },
              right: { value: shortBeatThrow, cross: false },
              shortBeat: true,
            },
          ];
      let goal = currentState;
      let bridgeParity = parity;
      for (const step of connection) {
        goal = applyStep(goal, step, bridgeParity);
        bridgeParity = advanceParity(bridgeParity, step);
      }
      best = { pairs: [], goal, connection };
    } else {
      for (const option of lineOptions) {
        const connection = bestBridge(option);
        if (!connection) continue;
        // Prefer the lowest crossing, then the fewest throws at that height.
        const score = heightAndThrows(connection);
        const bestScore = best ? heightAndThrows(best.connection) : undefined;
        if (!best || score.tallest < bestScore!.tallest ||
          (score.tallest === bestScore!.tallest && score.throws < bestScore!.throws)) {
          best = { ...option, connection };
        }
      }
    }
    if (!best) throw new Error(`Could not find a smooth way into pattern ${pattern.source}`);
    // A routine repairing a collision asks for more bridges than the default search
    // meets: the same caps searched with the throws tried tallest first, and with each
    // asynchronous height the default used kept out.
    // Only a join out of an asynchronous line has these: the variants change the
    // asynchronous throws, and an exit out of pairs is already a short hybrid.
    if (options.bridgeChoices !== undefined && currentMode === "async" && lineOptions.length > 0) {
      const defaultTallest = heightAndThrows(best.connection).tallest;
      const asyncUsed = [...new Set(best.connection.flatMap(step =>
        step.kind === "async" && !step.hold && step.value > 2 ? [step.value] : []))];
      for (const option of lineOptions) {
        for (let cap = minimumThrow; cap <= Math.min(maximumThrow, defaultTallest + 2); cap += 1) {
          const candidate = bridgeAt(option.goal, option.pairs, cap, "descending");
          if (candidate) spare.push({ option, connection: candidate, ...heightAndThrows(candidate) });
        }
        // And the same bridge kept off each of the asynchronous heights it used, which
        // is what steps a ladder such as 4 5 6 into a 6 3 6 or an 8 3 4.
        for (const value of asyncUsed) {
          const candidate = bridgeAt(option.goal, option.pairs, Math.min(maximumThrow, defaultTallest + 1), "ascending", [value]);
          if (candidate) spare.push({ option, connection: candidate, ...heightAndThrows(candidate) });
        }
      }
    }
    // The alternatives: the default first, then the other bridges the search found,
    // lowest first and then fewest throws, each at most two throws taller.
    const signature = (steps: MixedStep[]) => JSON.stringify(steps);
    const seen = new Set([signature(best.connection)]);
    const defaultTallest = heightAndThrows(best.connection).tallest;
    const alternatives = [best, ...spare
      .filter(candidate => candidate.tallest <= defaultTallest + 2)
      .sort((a, b) => a.tallest - b.tallest || a.throws - b.throws)
      .filter(candidate => {
        const key = signature(candidate.connection);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map(candidate => ({ ...candidate.option, connection: candidate.connection }))];
    alternativeCounts.push(alternatives.map(alternative => alternative.connection.map(step => step.kind === "async"
      ? (step.hold ? "H" : `${step.value}${step.cross ? "x" : ""}`)
      : `(${step.left.hold ? "H" : step.left.value}${step.left.cross ? "x" : ""},` +
        `${step.right.hold ? "H" : step.right.value}${step.right.cross ? "x" : ""})${step.shortBeat ? "!" : ""}`)));
    best = alternatives[Math.min(options.bridgeChoices?.[index] ?? 0, alternatives.length - 1)];
    const connection = best.connection;
    steps.push(...connection);
    for (const step of connection) parity = advanceParity(parity, step);
    // Recorded after any bridging throws, so a caller can tell where this line's
    // own values begin.
    patternStartBeats.push(steps.length);
    const block = blockSteps(pattern, mode, options.throwsPerPattern?.[index], ballCount, options.cyclesPerPattern, best.pairs);
    steps.push(...block);
    // Carry the true landing state across the block: a block that stops mid-cycle
    // leaves the pattern rotated, and the next connection must start from there.
    let reached = best.goal;
    for (const step of block) {
      reached = applyStep(reached, step, parity);
      parity = advanceParity(parity, step);
    }
    currentState = reached;
    currentMode = mode;
  }

  const durationBeats = options.durationBeats ?? 4096;
  const routineMaxThrow = Math.max(ballCount, ...steps.flatMap(stepValues));
  const startOffset = options.startFromHeld ? 4 : 0;
  const warmupBeats = routineMaxThrow * 4 + patterns[0].values.length * 2;
  const startBeat = options.startFromHeld ? startOffset : -warmupBeats;

  const arrivals = new Map<string, number>();
  const events: ThrowEvent[] = [];
  /** Hands holding a prop, and until when: a hand holds one object at a time. */
  const held: { hand: Hand; until: number; ballId: number }[] = [];
  /** A prop caught on a hold step, waiting for this hand's next throw. */
  const heldInHand = new Map<Hand, number>();
  let nextBallId = 0;
  const arrivalKey = (beat: number, hand: Hand) => `${beat}:${hand}`;

  /** A prop cannot land in a hand that is still holding one (a throw of 2 holds). */
  const checkLanding = (catchBeat: number, destinationHand: Hand): void => {
    const holding = held.findLast(hold => hold.hand === destinationHand && hold.until > catchBeat + 1e-6);
    if (holding) {
      throw new Error(
        `Internal routine error: the ${destinationHand} hand holds ball ${holding.ballId} until beat ${holding.until},` +
        ` so the prop landing at beat ${catchBeat} has nowhere to be.`,
      );
    }
  };

  const emitAsync = (
    beat: number,
    value: number,
    outside: boolean,
    hold = false,
    cross = false,
    depthOffset?: number,
    forcedHand?: Hand,
    fountain = false,
    look?: Partial<ThrowEvent>,
  ): void => {
    const hand = forcedHand ?? handAtBeat(beat);
    const arriving = arrivals.get(arrivalKey(beat, hand));
    if (hold) {
      // The half-beat delay: catch this beat's ball and keep it for this hand's
      // next throw instead of throwing it now. A hold in the opening beats takes a
      // prop the hand is already holding, so it allocates one when none is in flight.
      const ballId = arriving ?? nextBallId++;
      if (arriving !== undefined) arrivals.delete(arrivalKey(beat, hand));
      heldInHand.set(hand, ballId);
      held.push({ hand, until: beat + 1, ballId });
      events.push({
        beat, value: value || 2, sourceHand: hand, destinationHand: hand, ballId, catchBeat: beat + 1,
        hold: true,
        ...(cross ? { cross: true } : {}),
      });
      return;
    }
    if (value === 0) {
      if (arriving !== undefined) {
        throw new Error(`Internal routine error: a prop arrives in the ${hand} hand on empty beat ${beat}.`);
      }
      return;
    }
    const catching = heldInHand.get(hand);
    const ballId = catching ?? arriving ?? nextBallId++;
    if (catching !== undefined) heldInHand.delete(hand);
    const catchBeat = beat + value;
    const destinationHand = (value % 2 !== 0) !== cross ? other(hand) : hand;
    const landing = arrivalKey(catchBeat, destinationHand);
    if (arrivals.has(landing)) throw new Error(`Internal routine error: two props land together at beat ${catchBeat}.`);
    checkLanding(catchBeat, destinationHand);
    arrivals.set(landing, ballId);
    // A throw of 2 keeps the prop in this hand until it lands again.
    if (value === 2) held.push({ hand, until: catchBeat, ballId });
    events.push({
      beat, value, sourceHand: hand, destinationHand, ballId, catchBeat,
      ...(cross ? { cross: true } : {}),
      ...(outside ? { outside: true } : {}),
      ...(fountain ? { fountain: true } : {}),
      ...(depthOffset === undefined ? {} : { depthOffset }),
      ...look,
    });
  };

  const emitSync = (beat: number, step: Extract<MixedStep, { kind: "sync" }>): void => {
    for (const hand of ["right", "left"] as Hand[]) {
      const specification = step[hand];
      const arriving = arrivals.get(arrivalKey(beat, hand));
      if (specification.value <= 0) {
        if (arriving !== undefined) {
          throw new Error(`Internal routine error: a prop arrives in the ${hand} hand on an empty synchronous beat ${beat}.`);
        }
        continue;
      }
      if (specification.hold) {
        const catching = heldInHand.get(hand);
        const ballId = catching ?? arriving ?? nextBallId++;
        if (catching !== undefined) heldInHand.delete(hand);
        if (arriving !== undefined) arrivals.delete(arrivalKey(beat, hand));
        heldInHand.set(hand, ballId);
        held.push({ hand, until: beat + 1, ballId });
        events.push({
          beat,
          value: specification.value,
          sourceHand: hand,
          destinationHand: hand,
          ballId,
          catchBeat: beat + 1,
          cross: specification.cross,
          synchronous: true,
          hold: true,
        });
        continue;
      }
      const catching = heldInHand.get(hand);
      const ballId = catching ?? arriving ?? nextBallId++;
      if (catching !== undefined) heldInHand.delete(hand);
      const destinationHand = (specification.value % 2 !== 0) !== specification.cross
        ? other(hand)
        : hand;
      const catchBeat = beat + specification.value;
      const landing = arrivalKey(catchBeat, destinationHand);
      if (arrivals.has(landing)) throw new Error(`Internal routine error: two props land together at beat ${catchBeat}.`);
      checkLanding(catchBeat, destinationHand);
      arrivals.set(landing, ballId);
      // A throw of 2 keeps the prop in this hand until it lands again.
      if (specification.value === 2) held.push({ hand, until: catchBeat, ballId });
      events.push({
        beat, value: specification.value, sourceHand: hand, destinationHand, ballId,
        catchBeat, cross: specification.cross, synchronous: true,
        ...specification.look,
      });
    }
  };

  // Bridging throws can make the routine longer than durationBeats, which a script
  // sizes from its own throws alone. The tail has to cover every step, or the last
  // line is cut short.
  const lastBeat = Math.max(durationBeats, steps.length) + routineMaxThrow + startOffset;
  const stepParities: number[] = [];
  let emittedParity = 0;
  for (const step of steps) {
    stepParities.push(emittedParity);
    emittedParity = advanceParity(emittedParity, step);
  }

  for (let beat = startBeat; beat <= lastBeat; beat += 1) {
    const routineIndex = beat - startOffset;
    if (options.stopAtEnd && routineIndex >= steps.length) continue;
    const inside = routineIndex >= 0 && routineIndex < steps.length;
    if (!inside) {
      // Warmup ahead of the routine, and the cascade tail when it does not stop.
      const tailParity = routineIndex < 0
        ? beat
        : emittedParity + routineIndex - steps.length;
      emitAsync(beat, ballCount, false, false, false, undefined, handAtBeat(tailParity));
      continue;
    }
    const step = steps[routineIndex];
    if (step.kind === "async") {
      emitAsync(
        beat,
        step.value,
        step.outside ?? false,
        step.hold ?? false,
        step.cross ?? false,
        step.depthOffset,
        handAtBeat(stepParities[routineIndex]),
        step.fountain ?? false,
        step.look,
      );
    }
    else emitSync(beat, step);
  }

  // Every prop the routine throws is one of the pattern's own. A hand that throws with
  // nothing landing in it would take a new one, and the ball-count filter below would
  // then quietly drop that prop's throws, leaving the real props held in the hands.
  if (nextBallId > ballCount) {
    const extra = events.find(event => event.ballId >= ballCount)!;
    throw new Error(`Internal routine error: the ${extra.sourceHand} hand throws at beat ${extra.beat} with no prop in it.`);
  }
  const activeBallIds = new Set(
    events
      .filter((event) => event.beat >= startOffset && event.beat < startOffset + routineMaxThrow * 4 + ballCount * 2)
      .map((event) => event.ballId),
  );
  if (activeBallIds.size !== ballCount) {
    const summary = [...activeBallIds]
      .map((id) => {
        const first = events.find((event) => event.ballId === id)!;
        return `${id}@${first.beat}:${first.sourceHand}:${first.value}`;
      })
      .join(", ");
    throw new Error(`Internal routine error: ball count changed (${activeBallIds.size} instead of ${ballCount}): ${summary}`);
  }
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
      const next = ballEvents[index + 1];
      // A hold keeps its prop until that prop is next thrown, which for the
      // half-beat delay is one beat on rather than the two a value of 2 spans.
      if (isHoldEvent(ballEvents[index])) {
        ballEvents[index].catchBeat = next.beat;
      }
      ballEvents[index].nextValue = next.value;
      ballEvents[index].nextOutside = next.outside ?? false;
      ballEvents[index].nextDestinationHand = next.destinationHand;
      ballEvents[index].nextCross = next.cross ?? false;
      ballEvents[index].nextHold = isHoldEvent(next);
      ballEvents[index].nextSynchronous = next.synchronous ?? false;
      if (ballEvents[index].patternDepth !== undefined || next.patternDepth !== undefined) {
        ballEvents[index].nextDepthOffset = next.depthOffset ?? 0;
      }
    }
  }

  markCrossingPairs(eventsByBall);

  // The synthetic opening holds belong in the event list, but the terminal holds
  // stay out so a collect keeps its own settle.
  const scheduleEvents = [...eventsByBall.values()].flat()
    .filter((event) => Number.isFinite(event.catchBeat))
    .sort((a, b) => a.beat - b.beat);

  clearBusyHands(scheduleEvents);

  return {
    schedule: { ballCount, events: scheduleEvents, eventsByBall },
    patternStartBeats: patternStartBeats.map((beat) => beat + startOffset),
    bridgeAlternatives: alternativeCounts,
  };
}

/**
 * A hand holds one prop at a time, so it has to release its prop before the next
 * one reaches it. A cadence change re-times a hand to throw again within a beat,
 * which is tighter than a throw's ordinary dwell, so the incoming throw's dwell is
 * shortened to clear the hand's own previous release. The clearance is a hand's
 * width of time rather than a hair: two clubs meeting in one hand at the join is
 * exactly what a clearance wide enough only to satisfy the arithmetic looks like.
 * `after` picks the releases that are cleared this way, every one of them by default.
 */
export function clearBusyHands(events: ThrowEvent[], clearanceBeats = 0.35, after: (release: ThrowEvent) => boolean = () => true): void {
  const releasesByHand: Record<Hand, { beat: number; event: ThrowEvent }[]> = { left: [], right: [] };
  for (const event of events) {
    if (isHoldEvent(event)) continue;
    releasesByHand[event.sourceHand].push({ beat: throwReleaseBeat(event), event });
  }
  for (const hand of ["left", "right"] as Hand[]) releasesByHand[hand].sort((a, b) => a.beat - b.beat);
  for (const event of events) {
    if (event.openingHold) continue;
    // The ball's own throw at the catch beat is the same prop, not a previous release.
    const previousRelease = releasesByHand[event.destinationHand]
      .findLast(release => release.beat <= event.catchBeat + 1e-6 && release.event.ballId !== event.ballId);
    if (previousRelease === undefined || !after(previousRelease.event)) continue;
    const clearance = previousRelease.beat + clearanceBeats;
    if (throwContactBeat(event) < clearance) {
      event.dwellBeats = Math.max(0.15, event.catchBeat - clearance);
    }
  }
}
