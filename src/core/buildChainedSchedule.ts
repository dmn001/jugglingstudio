import { buildSchedule } from "./buildSchedule";
import type { Hand, ParsedSiteswap, Schedule, ThrowEvent } from "./types";
import { validateSiteswap } from "./validateSiteswap";

const otherHand = (hand: Hand): Hand => (hand === "left" ? "right" : "left");

export function buildChainedSchedule(
  patterns: ParsedSiteswap[],
  options: { cyclesPerPattern?: number } = {}
): Schedule {
  if (patterns.length === 0) {
    throw new Error("No patterns provided to chain.");
  }

  const validations = patterns.map((p) => validateSiteswap(p));
  const ballCount = validations[0].valid ? validations[0].ballCount : 0;
  for (const validation of validations) {
    if (!validation.valid) throw new Error(validation.reason);
    if (validation.ballCount !== ballCount) {
      throw new Error(`All chained patterns must have the same number of balls. Found ${ballCount} and ${validation.ballCount}.`);
    }
  }

  const cycles = options.cyclesPerPattern ?? 4;
  let currentBeatOffset = 0;
  const chainedEvents: ThrowEvent[] = [];
  /** Which hand each ball is currently resting in after the previous pattern. */
  const restingHand = new Map<number, Hand>();
  /** When each ball finishes landing in its resting hand. */
  const restingBeat = new Map<number, number>();

  for (let i = 0; i < patterns.length; i++) {
    const pattern = patterns[i];
    const validation = validations[i];
    if (!validation.valid) continue;

    const isSync = pattern.synchronousPairs !== undefined;
    const throwsPerCycle = isSync ? pattern.synchronousPairs!.length * 2 : pattern.values.length;
    const throwsCount = throwsPerCycle * cycles;

    const schedule = buildSchedule(pattern, { coldStart: true, throwsCount });

    let maxBeat = 0;
    for (const event of schedule.events) {
      if (event.beat > maxBeat && (event.value !== 2 || event.cross)) {
         maxBeat = event.beat;
      }
      if (event.catchBeat !== Infinity && event.catchBeat > maxBeat) {
         maxBeat = event.catchBeat;
      }
    }

    const realThrows = schedule.events.filter(e => e.value !== 2 || e.cross);
    // Determine which hand each local ballId starts from in this pattern.
    const firstHandByLocal = new Map<number, Hand>();
    for (const e of realThrows) {
      if (!firstHandByLocal.has(e.ballId)) firstHandByLocal.set(e.ballId, e.sourceHand);
    }

    // Remap local ballIds to physical ballIds already resting in the matching hand so
    // props never teleport across the body between chained patterns.
    let flipHands = false;
    const remap = new Map<number, number>();
    if (i === 0) {
      for (let id = 0; id < ballCount; id++) remap.set(id, id);
    } else {
      const available: Record<Hand, number[]> = { left: [], right: [] };
      for (let id = 0; id < ballCount; id++) {
        const hand = restingHand.get(id) ?? (id % 2 === 0 ? "right" : "left");
        available[hand].push(id);
      }
      const neededRight = [...firstHandByLocal.values()].filter(h => h === "right").length;
      const neededLeft = [...firstHandByLocal.values()].filter(h => h === "left").length;
      // For an async pattern whose starting hand counts are the mirror of the resting
      // hands, starting one beat later naturally swaps hands with zero extra throws.
      if (!isSync && neededRight !== available.right.length &&
          neededRight === available.left.length && neededLeft === available.right.length) {
        flipHands = true;
      }
      const unmatched: number[] = [];
      for (const [localId, rawHand] of firstHandByLocal) {
        const wanted = flipHands ? otherHand(rawHand) : rawHand;
        const match = available[wanted].shift();
        if (match !== undefined) remap.set(localId, match);
        else unmatched.push(localId);
      }
      const remaining = [...available.right, ...available.left];
      let nextPassBeat = currentBeatOffset;
      for (const localId of unmatched) {
        const physicalId = remaining.shift()!;
        remap.set(localId, physicalId);
        // Physically pass the mismatched prop across during the pause between patterns.
        const fromHand = restingHand.get(physicalId) ?? (physicalId % 2 === 0 ? "right" : "left");
        const toHand = flipHands ? otherHand(firstHandByLocal.get(localId)!) : firstHandByLocal.get(localId)!;
        const passBeat = Math.max(nextPassBeat, (restingBeat.get(physicalId) ?? currentBeatOffset) + 1);
        chainedEvents.push({
          beat: passBeat,
          value: 1,
          sourceHand: fromHand,
          destinationHand: toHand,
          ballId: physicalId,
          catchBeat: passBeat + 1,
        });
        nextPassBeat = passBeat + 2;
      }
      if (unmatched.length > 0 && currentBeatOffset < nextPassBeat) {
        currentBeatOffset = nextPassBeat;
      }
    }

    const beatShift = currentBeatOffset + (flipHands ? 1 : 0);
    for (const e of realThrows) {
      const ballId = remap.get(e.ballId) ?? e.ballId;
      const sourceHand = flipHands ? otherHand(e.sourceHand) : e.sourceHand;
      const destinationHand = flipHands ? otherHand(e.destinationHand) : e.destinationHand;
      const catchBeat = e.catchBeat + beatShift;
      chainedEvents.push({
        ...e,
        ballId,
        sourceHand,
        destinationHand,
        beat: e.beat + beatShift,
        catchBeat,
      });
      restingHand.set(ballId, destinationHand);
      restingBeat.set(ballId, catchBeat);
    }

    currentBeatOffset = beatShift + maxBeat + 4;
  }

  const eventsByBall = new Map<number, ThrowEvent[]>();
  for (let ballId = 0; ballId < ballCount; ballId++) {
    eventsByBall.set(ballId, []);
  }
  for (const event of chainedEvents) {
    eventsByBall.get(event.ballId)!.push(event);
  }

  for (const [ballId, ballEvents] of eventsByBall) {
    const first = ballEvents[0];
    if (first) {
       ballEvents.unshift({
         beat: 0,
         value: 2,
         sourceHand: first.sourceHand,
         destinationHand: first.sourceHand,
         ballId: first.ballId,
         catchBeat: first.beat,
       });
    } else {
       ballEvents.push({
         beat: 0,
         value: 2,
         sourceHand: (ballId % 2 === 0 ? "right" : "left"),
         destinationHand: (ballId % 2 === 0 ? "right" : "left"),
         ballId: ballId,
         catchBeat: Infinity,
       });
    }

    const last = ballEvents[ballEvents.length - 1];
    if (last && last.catchBeat !== Infinity) {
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
      ballEvents[index].nextCross = ballEvents[index + 1].cross;
    }
  }

  const allEvents: ThrowEvent[] = [];
  for (const events of eventsByBall.values()) {
    allEvents.push(...events);
  }
  allEvents.sort((a, b) => a.beat - b.beat);

  return {
    ballCount,
    events: allEvents,
    eventsByBall
  };
}
