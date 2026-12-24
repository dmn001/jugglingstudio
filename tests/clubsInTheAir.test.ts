import { afterEach, describe, expect, it } from "vitest";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { buildSchedule } from "../src/core/buildSchedule";
import { parseSiteswap } from "../src/core/parseSiteswap";
import type { ThrowEvent } from "../src/core/types";
import {
  applyPatternScale, applyThrowStyle, isHoldEvent, refreshNextStyles, sampleThrow, setPatternScale, setPropType, throwContactBeat, throwReleaseBeat,
} from "../src/simulation/trajectory";

afterEach(() => {
  setPropType("ball");
  setPatternScale(0.82);
});

/** Where a throw is at nine moments from hand to hand. */
function path(event: ThrowEvent) {
  const from = throwReleaseBeat(event), to = throwContactBeat(event);
  return Array.from({ length: 9 }, (_, index) => sampleThrow(event, from + (to - from) * index / 8, 0.3).toArray());
}

describe("a prop already in the air", () => {
  it.each(["ball", "club", "ring"] as const)("keeps its path when the pattern changes width: %s", prop => {
    setPropType(prop);
    const { events } = buildSchedule(parseSiteswap("5"), { durationBeats: 40 });
    applyPatternScale(events, -Infinity, 0.82);
    const throws = events.filter(event => !isHoldEvent(event) && Number.isFinite(event.catchBeat));
    const before = new Map(throws.map(event => [event, path(event)]));
    // What a routine line that turns to backcrosses does (main.ts), at 20 beats in.
    setPatternScale(1.15);
    applyPatternScale(events, 20, 1.15);
    const flying = throws.filter(event => throwReleaseBeat(event) <= 20 && throwContactBeat(event) > 20);
    expect(flying.length).toBeGreaterThan(2);
    for (const event of flying) expect(path(event)).toEqual(before.get(event));
    // The throws still to come do take the new width.
    const later = throws.filter(event => event.beat > 22);
    for (const event of later) expect(path(event)).not.toEqual(before.get(event));
  });
});

describe("a prop in the air when the throw style is switched live", () => {
  const styles = ["standard", "backcross", "overhead", "millsMess", "albert", "trebla"] as const;
  // Into and out of Mills Mess, a club on its way down jumped up to 0.8 m to a new catch.
  it.each(["ball", "club", "ring"] as const)("keeps its path, whatever the styles: %s", prop => {
    setPropType(prop);
    for (const pattern of ["3", "4", "5", "531", "7", "(6x,4)*"]) for (const from of styles) for (const to of styles) {
      if (from === to) continue;
      const { events, eventsByBall } = buildSchedule(parseSiteswap(pattern), { durationBeats: 40 });
      for (const event of events) event.style = from;
      refreshNextStyles(eventsByBall);
      const beat = 20.35;
      const flying = events.filter(event => !isHoldEvent(event) && throwReleaseBeat(event) <= beat && throwContactBeat(event) > beat);
      const before = flying.map(path);
      applyThrowStyle(events, beat, to);
      refreshNextStyles(eventsByBall, beat);
      expect(flying.map(path), `${pattern}, ${from} to ${to}`).toEqual(before);
      // Every prop is in the new style by its throw after next.
      for (const ballEvents of eventsByBall.values()) {
        const later = ballEvents.filter(event => event.beat > beat && !isHoldEvent(event)).slice(1);
        expect(later.every(event => event.style === to)).toBe(true);
      }
    }
  });
});

describe("a prop in the air when a routine changes tempo", () => {
  // The clubs still up went on at the new line's tempo: into a half shower they came down at twice
  // the speed gravity gives, and out of it they floated.
  it.each([
    ["5\nhalf shower\n5", "club"], ["5\n5 up 360\nshower\n5", "club"], ["3\nhalf shower\n3", "ball"], ["7\n(8x,6)*\n7", "club"],
  ] as const)("falls as gravity has it: %j", (script, prop) => {
    setPropType(prop);
    const { schedule, regions } = buildRoutineScript(script);
    // The seconds a beat is reached at, as the app plays the lines.
    const secondsAt = (beat: number) => regions.reduce((seconds, region, index) =>
      seconds + Math.max(0, Math.min(beat, index === regions.length - 1 ? Infinity : region.endBeat) - region.startBeat) * 60 / region.tempo, 0);
    let crossing = 0;
    for (const event of schedule.events) {
      if (isHoldEvent(event) || !Number.isFinite(event.catchBeat)) continue;
      const from = throwReleaseBeat(event), to = throwContactBeat(event);
      const change = regions.find(region => region.startBeat > from && region.startBeat < to);
      if (!change || from < 0) continue;
      crossing += 1;
      // Fall from one height to the next over each stretch of three beats, by the clock on the wall.
      const heights = Array.from({ length: 9 }, (_, index) => {
        // The first moments of a body throw ease out of the hand, so the ends are left out.
        const beat = from + (to - from) * (0.15 + index * 0.0875);
        return { seconds: secondsAt(beat), y: sampleThrow(event, beat, event.secondsPerBeat!).y };
      });
      for (let index = 2; index < heights.length; index++) {
        const [a, b, c] = heights.slice(index - 2, index + 1);
        const gravity = -2 * ((c.y - b.y) / (c.seconds - b.seconds) - (b.y - a.y) / (b.seconds - a.seconds)) / (c.seconds - a.seconds);
        expect(gravity, `the ${event.value} thrown at beat ${event.beat}`).toBeCloseTo(9.81, 1);
      }
    }
    expect(crossing).toBeGreaterThan(2);
  });
});

describe("a hand catching the throws of a turn", () => {
  // The club landed while the hand was still throwing the one before it, up to 1.1 m away, and
  // jumped that far to reach it.
  it.each([
    ["6 club cascade into body throws", "6\n6 up 360\n(6x,6x) body throws", 6],
    ["7 club cascade into backcrosses", "7\n7 up 360\n(8x,6)* backcrosses", 7],
    ["5 club cascade into a sync shower", "5\n5 up 360\n(6x,4)*", 5],
  ])("has let go of the last club first: %s", (_, script, count) => {
    setPropType("club");
    const { schedule } = buildRoutineScript(script);
    expect(schedule.ballCount).toBe(count);
    const throws = schedule.events.filter(event => !isHoldEvent(event) && Number.isFinite(event.catchBeat));
    for (const event of throws) event.competence = 1;
    for (const event of throws) {
      const last = throws.findLast(other => other.sourceHand === event.destinationHand && other.ballId !== event.ballId &&
        other.beat < event.catchBeat - 1e-6);
      if (!last?.synchronous) continue;
      expect(throwContactBeat(event) - throwReleaseBeat(last), `the ${event.value} landing at beat ${event.catchBeat}`)
        .toBeGreaterThan(0.5);
    }
  });
});
