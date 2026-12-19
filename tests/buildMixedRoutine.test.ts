import { afterEach, describe, expect, it } from "vitest";
import { buildContinuousRoutine } from "../src/core/buildContinuousRoutine";
import { scheduledTurns } from "../src/core/buildFiveUp360";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { buildSchedule } from "../src/core/buildSchedule";
import { insertTurn } from "../src/core/insertTurn";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { findFlightCollision } from "../src/simulation/collisions";
import {
  eventAtBeat, isHoldEvent, sampleOneThrowPalmTurn, setPropType, throwContactBeat, throwReleaseBeat,
} from "../src/simulation/trajectory";
import type { Hand, Schedule } from "../src/core/types";

afterEach(() => setPropType("ball"));

/** Every prop lands exactly once per (beat, hand), and catch links throw links. */
function expectContinuous(schedule: Schedule): void {
  const slots = new Set<string>();
  for (const event of schedule.events) {
    if (event.openingHold) continue;
    const key = `${event.catchBeat}:${event.destinationHand}`;
    expect(slots.has(key), key).toBe(false);
    slots.add(key);
  }
  for (const events of schedule.eventsByBall.values()) {
    for (let index = 0; index < events.length - 1; index += 1) {
      expect(events[index].catchBeat).toBe(events[index + 1].beat);
      expect(events[index].destinationHand).toBe(events[index + 1].sourceHand);
      expect(events[index].nextCross).toBe(events[index + 1].cross ?? false);
    }
  }
}

describe("mixed async/sync routines", () => {
  it("connects a seven-prop cascade through (8x,6)* and back", () => {
    const patterns = ["7", "(8x,6)*", "7"].map(parseSiteswap);
    const { schedule, patternStartBeats } = buildContinuousRoutine(patterns, {
      throwsPerPattern: [14, 12, 14],
      durationBeats: 128,
      stopAtEnd: true,
      startFromHeld: true,
    });
    expect(schedule.ballCount).toBe(7);
    expect(patternStartBeats).toHaveLength(3);
    expect(schedule.events.some((event) => event.synchronous)).toBe(true);
    expectContinuous(schedule);
    // The synchronous line's own throws are pairs thrown from both hands on even beats.
    for (let beat = patternStartBeats[1]; beat < patternStartBeats[1] + 12; beat += 2) {
      const pair = schedule.events.filter((event) => event.beat === beat);
      expect(pair.map((event) => event.sourceHand).sort()).toEqual(["left", "right"]);
      expect(pair.every((event) => event.synchronous)).toBe(true);
    }
  }, 60000);

  it("runs a three-prop cascade through (4,2x)* and back", () => {
    const patterns = ["3", "(4,2x)*", "3"].map(parseSiteswap);
    const { schedule } = buildContinuousRoutine(patterns, {
      throwsPerPattern: [6, 6, 6],
      durationBeats: 64,
      stopAtEnd: true,
      startFromHeld: true,
    });
    expect(schedule.ballCount).toBe(3);
    expect(schedule.events.some((event) => event.synchronous)).toBe(true);
    expectContinuous(schedule);
  }, 30000);

  it("builds a routine script with a synchronous line between async lines", () => {
    setPropType("club");
    const { schedule, regions, pattern } = buildRoutineScript("club\n7\n(8x,6)*\n7\nstop");
    expect(pattern.source).toBe("7");
    expect(schedule.ballCount).toBe(7);
    // Three pattern lines plus the stop region that every routine ends with.
    const syncRegion = regions.find((region) => region.lineIndex === 2)!;
    expect(syncRegion.style).toBe("standard");
    // Anything past the stop region is the collect.
    expect(regions.filter((region) => region.endBeat !== Infinity)).toHaveLength(3);
    expect(schedule.events.some((event) => event.synchronous)).toBe(true);
    expectContinuous(schedule);
  }, 60000);

  it("uses the standard 6x 5 6x 1x entry and hybrid-siteswap exit", () => {
    setPropType("club");
    const patterns = ["5", "(6x,4)*", "5"].map(parseSiteswap);
    const { schedule, patternStartBeats } = buildContinuousRoutine(patterns, {
      throwsPerPattern: [10, 8, 10],
      durationBeats: 160,
      stopAtEnd: true,
      startFromHeld: true,
    });
    const bridge = schedule.events.filter(event =>
      event.beat >= patternStartBeats[0] + 10 && event.beat < patternStartBeats[1]);
    // Four beats: the standard 6x 5 6x 1x bridge.
    expect(patternStartBeats[1] - (patternStartBeats[0] + 10)).toBe(4);
    expect(bridge.map(event => event.value)).toEqual([6, 5, 6, 1]);
    expect(bridge.map(event => event.cross ?? false)).toEqual([true, false, true, true]);
    expect(bridge.map(event => event.sourceHand)).toEqual(["right", "left", "right", "left"]);
    expect(bridge.map(event => event.destinationHand)).toEqual(["left", "right", "left", "left"]);
    expect(isHoldEvent(bridge.at(-1)!)).toBe(true);
    expect(sampleOneThrowPalmTurn(
      schedule.events.filter(event => event.sourceHand === bridge.at(-1)!.sourceHand),
      bridge.at(-1)!.beat,
    )).toBe(0);
    expect(bridge.filter(event => event.value === 6).every(event => !event.outside)).toBe(true);
    expect(bridge.filter(event => event.value === 6).every(event => event.depthOffset === 0.074)).toBe(true);

    // The same transition works for a routine that opens straight into the pairs.
    const cold = buildRoutineScript("start\n(6x,4)*\nstop");
    expect(cold.schedule.ballCount).toBe(5);
    expect(cold.schedule.events.some(event => event.synchronous)).toBe(true);
    expectContinuous(cold.schedule);

    // The way back is the standard (4,7)(6x,4)(1x,5)! connection.
    const back = schedule.events.filter(event =>
      event.beat >= patternStartBeats[1] + 8 && event.beat < patternStartBeats[2]);
    expect(Math.max(...back.map(event => event.value))).toBe(7);
    const exitHold = back.find(event => event.synchronous && event.value === 1 && event.cross);
    expect(exitHold).toBeDefined();
    expect(isHoldEvent(exitHold!)).toBe(true);
    expect(exitHold!.destinationHand).toBe(exitHold!.sourceHand);
    expect(sampleOneThrowPalmTurn(
      schedule.events.filter(event => event.sourceHand === exitHold!.sourceHand),
      exitHold!.beat,
    )).toBe(0);
    expect(back.filter(event => [5, 7].includes(event.value)).every(event =>
      event.destinationHand !== event.sourceHand)).toBe(true);
    expect(schedule.events.some(event => event.synchronous)).toBe(true);
    expectContinuous(schedule);
  }, 60000);

  it("uses the standard eight-seven reference entry for the seven-club pair", () => {
    setPropType("club");
    // (8x,6)* is (6x,4)* two clubs up, and its entry is hand-authored the same way:
    // 8x 7 8x 7 8x 1x, six beats because a seven-cascade throw lands seven beats on.
    // The point of the literal entry is that no hand is squeezed: the searched bridge
    // used to arrive at a catch a hair after the hand's own release.
    const { schedule, patternStartBeats } = buildContinuousRoutine(["7", "(8x,6)*", "7"].map(parseSiteswap), {
      throwsPerPattern: [14, 12, 14],
      durationBeats: 160,
      stopAtEnd: true,
      startFromHeld: true,
    });
    const bridge = schedule.events.filter(event =>
      event.beat >= patternStartBeats[0] + 14 && event.beat < patternStartBeats[1]);
    expect(patternStartBeats[1] - (patternStartBeats[0] + 14)).toBe(6);
    expect(bridge.map(event => event.value)).toEqual([8, 7, 8, 7, 8, 1]);
    expect(bridge.map(event => event.cross ?? false)).toEqual([true, false, true, false, true, true]);
    expect(bridge.map(event => event.sourceHand)).toEqual(["right", "left", "right", "left", "right", "left"]);
    expect(isHoldEvent(bridge.at(-1)!)).toBe(true);
    expect(bridge.filter(event => event.value === 8).every(event => event.depthOffset === 0.074)).toBe(true);
    // The entry into the pairs needs no shortened catch: every hand lets go of its
    // club before the next one reaches it by the ordinary dwell alone. (The way back
    // out of the pairs still uses the searched bridge, which does shorten catches.)
    const syncLineEnd = patternStartBeats[1] + 5;
    const intoThePairs = schedule.events.filter(event => event.beat <= syncLineEnd);
    expect(intoThePairs.filter(event => event.dwellBeats !== undefined)).toEqual([]);
    // The pairs then resume on their own grid, two throws to a pair beat.
    const pairs = schedule.events.filter(event => event.synchronous);
    expect(pairs.length).toBeGreaterThan(0);
    expect(pairs.every(event => event.beat % 2 === 0)).toBe(true);
  }, 60000);

  it("never lets a prop reach a hand that is still holding one", () => {
    setPropType("club");
    // A cadence change re-times a hand to throw again within a beat, which is
    // tighter than a throw's ordinary dwell. The incoming throw's dwell is shortened
    // to clear the hand's own release, so two props never share a hand.
    const { schedule, regions, totalBeats } = buildRoutineScript("5\n(6x, 4)*\nnormal");
    const sync = regions.find(region => region.lineIndex === 1)!;
    const normal = regions.find(region => region.lineIndex === 2)!;
    const stuck: string[] = [];
    for (let beat = 8; beat <= normal.startBeat + 5; beat += 0.01) {
      const inHand: Record<Hand, number[]> = { left: [], right: [] };
      for (const [ballId, events] of schedule.eventsByBall) {
        const event = eventAtBeat(events, beat);
        if (!event || event.openingHold) continue;
        if (isHoldEvent(event) || beat < throwReleaseBeat(event)) inHand[event.sourceHand].push(ballId);
        else if (beat >= throwContactBeat(event)) inHand[event.destinationHand].push(ballId);
      }
      for (const hand of ["left", "right"] as Hand[]) {
        if (inHand[hand].length > 1) stuck.push(`${hand}@${beat.toFixed(2)}: ${inHand[hand].join(",")}`);
      }
    }
    expect(stuck.slice(0, 5)).toEqual([]);
    for (const competence of [1, 0.95, 0.8, 0.5, 0]) {
      for (const event of schedule.events) event.competence = competence;
      expect(findFlightCollision(
        schedule,
        0,
        totalBeats + 4,
        60 / sync.tempo,
        false,
      ), `collision at ${competence * 100}% competence`).toBeUndefined();
    }
  }, 60000);

  it("throws both sides of each synchronous pair together", () => {
    setPropType("club");
    // Synchronous notation is animated as a genuine pair, without an artificial
    // hand-to-hand release lag at the cadence change.
    const { schedule } = buildContinuousRoutine(["5", "(6x,4)*", "5"].map(parseSiteswap), {
      throwsPerPattern: [10, 8, 10],
      durationBeats: 160,
      stopAtEnd: true,
      startFromHeld: true,
    });
    const pairBeats = [...new Set(schedule.events.filter(event => event.synchronous).map(event => event.beat))]
      .sort((a, b) => a - b)
      .slice(0, 3);
    const releaseGap = (beat: number): number => {
      const hands = new Map(
        schedule.events
          .filter(event => event.beat === beat && !isHoldEvent(event))
          .map(event => [event.sourceHand, throwReleaseBeat(event)] as const),
      );
      return Math.abs((hands.get("left") ?? 0) - (hands.get("right") ?? 0));
    };
    expect(pairBeats.map(releaseGap).every(gap => gap < 0.04)).toBe(true);
  }, 60000);

  it("never lets a hand hold one object while catching another", () => {
    // A hold keeps its prop in the hand until that hand's next throw. Nothing may land
    // there in between: every object is caught and thrown with one object per hand,
    // the routine opening from held props and multiplex throws aside (multiplex is not in yet).
    for (const script of [
      "start\n5 club\n(6x,4)*\n5 club\nstop",
      "start\n3\n(4,2x)*\n3\nstop",
      "start\n7 club\n(8x,6)*\n7 club\nstop",
      "start\n5 club\n5 club 360\n5 club\nstop",
    ]) {
      const { schedule } = buildRoutineScript(script);
      for (const hand of ["left", "right"] as const) {
        const holds = schedule.events.filter(event =>
          event.sourceHand === hand && isHoldEvent(event) &&
          Number.isFinite(event.catchBeat) && !event.openingHold);
        const arrivals = schedule.events.filter(event =>
          event.destinationHand === hand && Number.isFinite(event.catchBeat) && !isHoldEvent(event));
        for (const hold of holds) {
          for (const arrival of arrivals) {
            const inside = arrival.catchBeat > hold.beat + 1e-6 && arrival.catchBeat < hold.catchBeat - 1e-6;
            expect(inside, `${script}: ${hand} holds ball ${hold.ballId} until ${hold.catchBeat}` +
              ` while ball ${arrival.ballId} lands at ${arrival.catchBeat}`).toBe(false);
          }
        }
      }
    }
  }, 60000);

  it("runs a turn after a synchronous line", () => {
    setPropType("club");
    // The turn is inserted while the synchronous pattern is still active, just as the
    // live Run Turn button inserts it, before returning to the normal line.
    const built = buildRoutineScript("7 club\n(8x,6)*\n360\nnormal");
    const turns = scheduledTurns(built.schedule).filter((move) => move.id !== "siteswap");
    expect(turns).toHaveLength(1);
    expect(turns[0].id).toBe("7b-7up-360");
    expect(built.schedule.ballCount).toBe(7);
    // The synchronous section survives, the turn comes after it, and the routine still
    // composes from end to end: every prop lands once per hand-beat, and catch links
    // throw links.
    expect(pairedSyncBeats(built.schedule)).toBeGreaterThanOrEqual(4);
    // Out of a synchronous line the turn's ups go up in synchronous pairs too, so the
    // synchronous section ends with them and nothing synchronous follows the spin.
    const lastSyncBeat = Math.max(
      ...built.schedule.events.filter((event) => event.synchronous).map((event) => event.beat),
    );
    expect(lastSyncBeat).toBeLessThan(turns[0].spinStartBeat);
    const ups = built.schedule.events.filter((event) =>
      event.beat >= turns[0].launchStartBeat && event.beat < turns[0].spinStartBeat);
    expect(ups.length).toBeGreaterThan(0);
    expect(ups.every((event) => event.synchronous)).toBe(true);
    expect(built.regions.some((region) => region.startBeat === turns[0].launchStartBeat)).toBe(true);
    expect(built.regions.find((region) => region.lineIndex === 3)!.startBeat)
      .toBeCloseTo(turns[0].resumeBeat, 10);
    const landings = new Set<string>();
    for (const event of built.schedule.events) {
      // Terminal holds all end at Infinity; they are a collect, not a landing.
      if (event.openingHold || !Number.isFinite(event.catchBeat)) continue;
      const slot = `${event.catchBeat}:${event.destinationHand}`;
      expect(landings.has(slot), slot).toBe(false);
      landings.add(slot);
    }
    for (const events of built.schedule.eventsByBall.values()) {
      for (let index = 0; index < events.length - 1; index += 1) {
        expect(events[index].catchBeat).toBe(events[index + 1].beat);
        expect(events[index].destinationHand).toBe(events[index + 1].sourceHand);
      }
    }
  }, 60000);

  it.each([
    ["(4,2x)*", 3],
    ["(4,4)", 4],
    ["(4x,4x)", 4],
    ["(6,2)", 4],
    ["(6x,4)*", 5],
    ["(6,6)", 6],
    ["(8x,6)*", 7],
  ] as const)("keeps a Run Turn-style entry bridge after synchronous %s", (source, ballCount) => {
    setPropType("club");
    const built = buildRoutineScript(`${ballCount} club\n${source}\n360\nnormal`);
    const move = built.schedule.fiveUp360!;
    const pattern = parseSiteswap(source);
    const window = Math.max(4, pattern.values.length * 2);
    const actual = turnEntrySignature(built.schedule, move.launchStartBeat, window);

    // For (8x,6)*, compare the complete entry signature with every phase
    // at which the live button can be pressed: values, hands, crossings and pair timing.
    if (source === "(8x,6)*") {
      const liveSignatures = Array.from({ length: pattern.values.length * 4 }, (_, offset) => {
        const live = insertTurn(
          buildSchedule(pattern, { durationBeats: 256 }),
          move.id,
          20 + offset,
          move.tempo,
        );
        return turnEntrySignature(live, live.fiveUp360!.launchStartBeat, window);
      });
      expect(liveSignatures.some((signature) => JSON.stringify(signature) === JSON.stringify(actual))).toBe(true);
    }
    expect(actual.every((event) => event.synchronous)).toBe(true);
    for (const events of built.schedule.eventsByBall.values()) {
      for (let index = 0; index < events.length - 1; index += 1) {
        expect(events[index].catchBeat).toBe(events[index + 1].beat);
        expect(events[index].destinationHand).toBe(events[index + 1].sourceHand);
      }
    }
  }, 60000);

  it("leaves a hand empty between its own release and the next catch", () => {
    setPropType("club");
    // A cadence change re-times a hand to throw and catch within a beat, so the
    // incoming throw's dwell is shortened. That clearance has to be a visible gap, not
    // a hair: with a hair the hand never shows as empty and two clubs meet there.
    const { schedule } = buildRoutineScript("7 club\n(8x,6)*\n7 club");
    const releases: Record<Hand, { beat: number; ball: number }[]> = { left: [], right: [] };
    for (const event of schedule.events) {
      if (isHoldEvent(event)) continue;
      releases[event.sourceHand].push({ beat: throwReleaseBeat(event), ball: event.ballId });
    }
    for (const events of Object.values(releases)) events.sort((a, b) => a.beat - b.beat);
    const narrow: string[] = [];
    for (const event of schedule.events) {
      if (event.openingHold || !Number.isFinite(event.catchBeat)) continue;
      const previous = releases[event.destinationHand]
        .findLast(release => release.beat <= event.catchBeat + 1e-6 && release.ball !== event.ballId);
      if (previous === undefined || previous.beat > event.catchBeat) continue;
      // A dwell of 0.15 beats is the shortest the schedule will make, so that is the
      // widest gap the cadence change can leave when the catch follows very closely.
      const reachable = Math.min(0.35, event.catchBeat - 0.15 - previous.beat);
      const gap = throwContactBeat(event) - previous.beat;
      if (gap < reachable - 1e-6) {
        narrow.push(`ball ${event.ballId} into ${event.destinationHand} at ${event.catchBeat}: gap ${gap.toFixed(3)}`);
      }
    }
    expect(narrow.slice(0, 4)).toEqual([]);
  }, 60000);

  it("runs a turn on either side of a synchronous line", () => {
    setPropType("club");
    // A turn before the sync line and a turn after it: both are inserted, in order, and
    // the routine between them is untouched.
    const built = buildRoutineScript("7 club\n360\n(8x,6)*\n360\n7 club");
    const turns = scheduledTurns(built.schedule).filter((move) => move.id !== "siteswap");
    expect(turns).toHaveLength(2);
    expect(turns[1].launchStartBeat).toBeGreaterThan(turns[0].resumeBeat);
    expect(pairedSyncBeats(built.schedule)).toBeGreaterThanOrEqual(4);
    expect(
      built.schedule.events.filter((event) => Number.isNaN(event.beat) || Number.isNaN(event.catchBeat)),
    ).toHaveLength(0);
  }, 60000);

  it("hands the seven-club pairs back with the short three-pair exit", () => {
    setPropType("club");
    // The way back out of the pairs is a hand-authored three-pair bridge, the sibling
    // of the five-club (7,4)(4,6x)(5,1x)!: the pair pattern's own crossing throw, the
    // cascade's own throw, then a held 1x that hands the last prop over. Six beats with
    // no shortened catches, where the search alone only finds a long, hold-based one.
    const { schedule, patternStartBeats } = buildContinuousRoutine(["7", "(8x,6)*", "7"].map(parseSiteswap), {
      throwsPerPattern: [14, 12, 14],
      durationBeats: 160,
      stopAtEnd: true,
      startFromHeld: true,
    });
    const bridge = schedule.events
      .filter(event => event.beat >= patternStartBeats[1] + 12 && event.beat < patternStartBeats[2])
      .sort((a, b) => a.beat - b.beat || a.sourceHand.localeCompare(b.sourceHand));
    // Three pair rounds: three pair beats and the two empty beats between them.
    expect(patternStartBeats[2] - (patternStartBeats[1] + 12)).toBe(5);
    expect(bridge.map(event => event.value)).toEqual([7, 8, 7, 8, 7, 1]);
    expect(bridge.map(event => event.cross ?? false)).toEqual([false, true, false, true, false, true]);
    expect(bridge.map(event => event.sourceHand)).toEqual(["left", "right", "left", "right", "left", "right"]);
    expect(bridge.filter(event => event.synchronous)).toHaveLength(6);
    expect(isHoldEvent(bridge.at(-1)!)).toBe(true);
    // Nothing had to shorten a catch to make the hand-back work.
    expect(schedule.events.filter(event => event.dwellBeats !== undefined)).toEqual([]);
  }, 60000);

  it.each([
    "5 club\n(6x, 4)*\n5 club",
    "7 club\n(8x,6)*\n7 club",
    "7 club\n(8x,6)*\n360\nnormal",
  ])("keeps the join between the pairs and the cascade collision-free: %s", (script) => {
    setPropType("club");
    // The detector is the one playback uses, sampled across every region at that
    // region's own tempo. Perfect juggling has to be clear: the depth lanes are what
    // keep a line's hand-back throws out of the next line's flights.
    const built = buildRoutineScript(script);
    for (const event of built.schedule.events) event.competence = 1;
    const step = 0.25;
    for (const region of built.regions) {
      const end = Number.isFinite(region.endBeat) ? region.endBeat : built.totalBeats;
      for (let beat = region.startBeat; beat < end; beat += step) {
        const hit = findFlightCollision(built.schedule, beat, beat + step, 60 / region.tempo, false);
        expect(hit === undefined, `${script} at beat ${beat.toFixed(2)}`).toBe(true);
      }
    }
  }, 120000);

  it("runs a turn in the asynchronous run before a synchronous line", () => {
    setPropType("club");
    // Same sync line, with and without a turn before it: the turn must not damage
    // the synchronous section.
    const withTurn = buildRoutineScript("5 club\n360\nsingles\n(6x, 4)*");
    const withoutTurn = buildRoutineScript("5 club\nsingles\n(6x, 4)*");
    expect(withTurn.schedule.ballCount).toBe(5);
    expect(withTurn.schedule.turns).toHaveLength(1);
    // Every throw lands: the turn and the sync line still compose.
    expect(
      withTurn.schedule.events.filter((event) => Number.isNaN(event.beat) || Number.isNaN(event.catchBeat)),
    ).toHaveLength(0);
    // The sync line still throws the same number of both-hands pairs as without the turn.
    expect(pairedSyncBeats(withTurn.schedule)).toBeGreaterThanOrEqual(4);
    expect(pairedSyncBeats(withoutTurn.schedule)).toBeGreaterThanOrEqual(4);
  }, 60000);

  it("hands pairs back to a cascade with the hybrid 1x exit", () => {
    // Aidan's sync-to-async switch: on the last pair one hand throws and the other
    // 'throws' a 1x, keeping its prop, and the asynchronous throws start on the next
    // beat. The pairs before it may throw odd values to land every prop on the async
    // grid. Out of (8,6) the search used to find only pairs of even throws, twenty
    // beats of them, and two props collided on the way.
    for (const [pair, cascade] of [["(8,6)", "7"], ["(4,4)", "4"], ["(6,6)", "6"]] as const) {
      const { schedule, patternStartBeats } = buildContinuousRoutine([cascade, pair, cascade].map(parseSiteswap), {
        throwsPerPattern: [10, 12, 10], stopAtEnd: true, startFromHeld: true,
      });
      expectContinuous(schedule);
      const exit = schedule.events.filter(event =>
        event.beat >= patternStartBeats[1] + 12 && event.beat < patternStartBeats[2]);
      expect(exit.some(event => event.synchronous && event.hold && event.value === 1), pair).toBe(true);
      expect(patternStartBeats[2] - (patternStartBeats[1] + 12), pair).toBeLessThanOrEqual(6);
    }
  });
});

type TurnEntryEvent = {
  beat: number;
  value: number;
  sourceHand: Hand;
  destinationHand: Hand;
  cross: boolean;
  synchronous: boolean;
};

/** A phase-independent signature of the throws that lead directly into a turn. */
function turnEntrySignature(schedule: Schedule, launchBeat: number, window: number): TurnEntryEvent[] {
  return schedule.events
    .filter((event) => event.beat >= launchBeat - window && event.beat < launchBeat)
    .sort((a, b) => a.beat - b.beat || a.sourceHand.localeCompare(b.sourceHand))
    .map((event) => ({
      beat: event.beat - launchBeat,
      value: event.value,
      sourceHand: event.sourceHand,
      destinationHand: event.destinationHand,
      cross: event.cross ?? false,
      synchronous: event.synchronous ?? false,
    }));
}

/** Beats where the synchronous line throws its pair from both hands together. */
function pairedSyncBeats(schedule: Schedule): number {
  const byBeat = new Map<number, Set<string>>();
  for (const event of schedule.events) {
    if (!event.synchronous) continue;
    const hands = byBeat.get(event.beat) ?? new Set<string>();
    hands.add(event.sourceHand);
    byBeat.set(event.beat, hands);
  }
  return [...byBeat.values()].filter((hands) => hands.size === 2).length;
}
