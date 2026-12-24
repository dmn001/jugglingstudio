import { afterEach, describe, expect, it } from "vitest";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { buildSchedule } from "../src/core/buildSchedule";
import { scheduledTurns, turnPresetsForBallCount } from "../src/core/buildFiveUp360";
import { insertTurn } from "../src/core/insertTurn";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { validateSiteswap } from "../src/core/validateSiteswap";
import { defaultTempoForSiteswap } from "../src/simulation/defaultTempo";
import {
  eventAtBeat, isHoldEvent, setDwellAdjustment, setPropType, throwContactBeat, throwReleaseBeat,
} from "../src/simulation/trajectory";
import type { Hand, Schedule } from "../src/core/types";

afterEach(() => {
  setPropType("ball");
  setDwellAdjustment(0);
});

/**
 * Beats in [from, to] where one hand holds two props: a prop handed back before the
 * hand has released what it is carrying. This is the renderer's own in-hand test, so
 * a beat reported here is a beat that shows two clubs in one hand.
 */
function sharedHandBeats(schedule: Schedule, from: number, to: number): string[] {
  const shared: string[] = [];
  for (let beat = from; beat <= to; beat += 0.05) {
    const held: Record<Hand, number[]> = { left: [], right: [] };
    for (const [ballId, events] of schedule.eventsByBall) {
      const event = eventAtBeat(events, beat);
      if (event === undefined || event.openingHold) continue;
      if (isHoldEvent(event) || beat < throwReleaseBeat(event)) held[event.sourceHand].push(ballId);
      else if (beat >= throwContactBeat(event)) held[event.destinationHand].push(ballId);
    }
    for (const hand of ["left", "right"] as const) {
      if (held[hand].length > 1) shared.push(`${hand}@${beat.toFixed(2)}: ${held[hand].join(",")}`);
    }
  }
  return shared;
}

/** A turn and the round it hands back over: the beats a shared hand must never show. */
function turnWindow(schedule: Schedule): { from: number; to: number } {
  const move = scheduledTurns(schedule).filter(turn => turn.id !== "siteswap").at(-1)!;
  return { from: move.launchStartBeat, to: move.resumeBeat + move.ballCount * 2 };
}

describe("turn hand clearance", () => {
  const patterns = ["(8x,6)*", "(6x,4)*", "(4,2x)*", "531", "756", "3", "5"] as const;
  /** The routines the shipped catalog exercises, plus a mixed one. */
  const turnRoutines = [
    "7 club\n(8x,6)*\n360\nnormal",
    "7 club\n(8x,6)*\n5 up 360\nnormal",
    "7 club\n(8x,6)*\n720\nnormal",
    "7 club\n(8x,6)*\n2 stage 720\nnormal",
    "5 club\n5 360\nnormal",
    "5 club\n5-up 180\n3-up 180\n5-up 360\n3-up 360\n5-up 720\n3-up 720\n2 stage 720\nnormal",
    "7 club\n5-up 360\nflats\nsingles\ndoubles\ntrebles\nbackcrosses\n360 x2\nnormal",
  ];

  /**
   * A turn below a synchronous line can hand back into that line's own pattern, which
   * is what the Run Turn button does: the routine then reads exactly like the live
   * splice, with the pairs still coming at the same beats.
   */
  it("hands a trailing turn back into the synchronous pattern itself", () => {
    setPropType("club");
    for (const script of ["7 club\n(8x,6)*\n360", "7 club\n(8x,6)*\n360\n(8x,6)*"]) {
      const { schedule } = buildRoutineScript(script);
      const move = scheduledTurns(schedule).filter(turn => turn.id !== "siteswap").at(-1)!;
      const resumed = schedule.events
        .filter(event => event.beat >= move.resumeBeat && event.beat < move.resumeBeat + 4)
        .sort((a, b) => a.beat - b.beat || a.ballId - b.ballId);
      expect(resumed.length, script).toBeGreaterThan(0);
      expect(resumed.every(event => event.synchronous), script).toBe(true);
    }
  }, 60000);

  it.each([0, 0.2, 0.5].flatMap(dwell => patterns.map(source => ({ dwell, source }))))(
    "never shares a hand when the live button turns $source at any phase (dwell $dwell)", ({ dwell, source }) => {
      setPropType("club");
      setDwellAdjustment(dwell);
      const parsed = parseSiteswap(source);
      const validation = validateSiteswap(parsed);
      expect(validation.valid, source).toBe(true);
      if (!validation.valid) return;
      const tempo = defaultTempoForSiteswap(parsed.values);
      const preset = turnPresetsForBallCount(validation.ballCount)
        .find(candidate => candidate.up === validation.ballCount && candidate.turns === 1)!;
      for (const now of [18, 19.4, 21, 23.7, 26]) {
        const schedule = insertTurn(buildSchedule(parsed, { durationBeats: 512 }), preset.id, now, tempo);
        const window = turnWindow(schedule);
        const shared = sharedHandBeats(schedule, window.from, window.to);
        expect(shared.slice(0, 4), `${source} at ${now} (${preset.id})`).toEqual([]);
      }
    });

  it.each([0, 0.2].flatMap(dwell => turnRoutines.map(script => ({ dwell, script }))))(
    "never shares a hand through a routine's turns (dwell $dwell): $script", ({ dwell, script }) => {
      setPropType("club");
      setDwellAdjustment(dwell);
      const { schedule } = buildRoutineScript(script);
      for (const move of scheduledTurns(schedule).filter(turn => turn.id !== "siteswap")) {
        const shared = sharedHandBeats(schedule, move.launchStartBeat, move.resumeBeat + move.ballCount * 2);
        expect(shared.slice(0, 4), `${JSON.stringify(script)} turn ${move.id}@${move.launchStartBeat}`).toEqual([]);
      }
    });

  /**
   * The Dwell slider at its maximum (+0.5 beats) shortens every catch by half a
   * beat, and two situations still take two clubs in one hand there: a chain of 720s,
   * and a two-stage 720 straight after a synchronous line. Both are the turn's own
   * margins - the spins are long enough that the launch and its set-up throws crowd -
   * rather than the hand-back this file covers: at the default Dwell and at +0.2 every
   * routine below, and every live turn, is clear. Recorded here so the extent is
   * visible rather than assumed fixed.
   */
  const crowded: Record<string, string[]> = {
    [turnRoutines[3]]: ["7b-7up-staged-720: 24"],
    [turnRoutines[5]]: ["5b-5up-720: 15", "5b-3up-720: 15", "5b-5up-staged-720: 12"],
  };
  it.each(turnRoutines)("crowds a hand at the dwell slider's maximum only where it is known to: %j", script => {
    setPropType("club");
    setDwellAdjustment(0.5);
    const { schedule } = buildRoutineScript(script);
    const found = scheduledTurns(schedule).filter(turn => turn.id !== "siteswap").flatMap(move => {
      const shared = sharedHandBeats(schedule, move.launchStartBeat, move.resumeBeat + move.ballCount * 2);
      return shared.length > 0 ? [`${move.id}: ${shared.length}`] : [];
    });
    expect(found).toEqual(crowded[script] ?? []);
  });
});
