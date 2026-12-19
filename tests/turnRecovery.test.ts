import { describe, expect, it, afterEach } from "vitest";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { scheduledTurns } from "../src/core/buildFiveUp360";
import { eventAtBeat, isBallInHand, setPropType, throwReleaseBeat } from "../src/simulation/trajectory";

afterEach(() => setPropType("ball"));

/**
 * Every prop must stay on one continuous chain: the throw it is caught from hands
 * it straight to its own next throw, in the hand that caught it. A break here is a
 * prop that freezes mid-air, teleports between hands, or is parked in a hand.
 */
function chainBreaks(script: string): string[] {
  setPropType("club");
  const { schedule } = buildRoutineScript(script);
  const breaks: string[] = [];
  for (const [ballId, events] of schedule.eventsByBall) {
    for (let index = 0; index < events.length - 1; index += 1) {
      const current = events[index];
      const next = events[index + 1];
      if (next.beat < current.beat) breaks.push(`b${ballId} out of order ${current.beat} then ${next.beat}`);
      if (Number.isFinite(current.catchBeat) && Math.abs(current.catchBeat - next.beat) > 1e-6) {
        breaks.push(`b${ballId} flight from ${current.beat} lands ${current.catchBeat} but next throw is ${next.beat}`);
      }
      if (current.destinationHand !== next.sourceHand) {
        breaks.push(`b${ballId} lands ${current.beat} in ${current.destinationHand} but thrown ${next.beat} from ${next.sourceHand}`);
      }
    }
  }
  return breaks;
}

/** Props held in each hand, beat by beat, using the renderer's own in-hand test. */
function heldByHand(schedule: ReturnType<typeof buildRoutineScript>["schedule"], beat: number) {
  const count = { left: 0, right: 0 };
  let total = 0;
  for (const events of schedule.eventsByBall.values()) {
    const event = eventAtBeat(events, beat);
    if (!event || !isBallInHand(event, beat)) continue;
    const hand = beat < throwReleaseBeat(event) ? event.sourceHand : event.destinationHand;
    count[hand] += 1;
    total += 1;
  }
  return { count, total };
}

describe("turn recovery chains", () => {
  const counts = [3, 4, 5, 6, 7, 8, 9];

  it.each(counts)("hands the two-stage 720 (%i props) straight back to the pattern", count => {
    expect(chainBreaks(`${count} club\n2 stage 720\nnormal`)).toEqual([]);
  });

  it.each(counts)("hands a 720-then-two-stage chain (%i props) straight back", count => {
    for (const up of [count - 2, count]) {
      expect(chainBreaks(`${count} club\n${up}-up 720\n2 stage 720\nnormal`)).toEqual([]);
    }
  });

  it.each(counts)("hands the 720s (%i props) straight back", count => {
    for (const up of [count - 2, count]) {
      expect(chainBreaks(`${count} club\n${up}-up 720\nnormal`)).toEqual([]);
    }
  });

  it.each(counts)("hands the 180s (%i props) straight back", count => {
    for (const up of [count - 2, count]) {
      expect(chainBreaks(`${count} club\n${up}-up 180\nnormal`)).toEqual([]);
    }
  }, 60000);

  it("keeps every club on one chain through the shipped turn routines", () => {
    const shipped = [
      "5 club\n5-up 180\n3-up 180\n5-up 360\n3-up 360\n5-up 720\n3-up 720\n2 stage 720\nnormal",
      "7 club\n5-up 360\nflats\nsingles\ndoubles\ntrebles\nbackcrosses\n360 x2\nnormal",
      "9 club\n360\nflats\nsingles\ndoubles\ntrebles\nquads\nbackcrosses\n360\nnormal",
    ];
    for (const script of shipped) expect(chainBreaks(script)).toEqual([]);
  }, 60000);

  it("does not park clubs in one hand after the two-stage 720", () => {
    const script = "5 club\n5-up 180\n3-up 180\n5-up 360\n3-up 360\n5-up 720\n3-up 720\n2 stage 720\nnormal";
    const { schedule } = buildRoutineScript(script);
    const move = scheduledTurns(schedule).at(-1)!;
    // The two-stage hold is the last time two props share the turn; from the end of
    // that spin every hand carries at most one club again.
    const holdEnd = move.windows.at(-1)!.endBeat;
    for (let beat = Math.ceil(holdEnd); beat <= Math.ceil(move.resumeBeat) + 10; beat += 1) {
      const held = heldByHand(schedule, beat);
      expect(held.count.left, `left hand at beat ${beat}`).toBeLessThanOrEqual(1);
      expect(held.count.right, `right hand at beat ${beat}`).toBeLessThanOrEqual(1);
      expect(held.total, `both hands at beat ${beat}`).toBeLessThanOrEqual(2);
    }
  });
});
