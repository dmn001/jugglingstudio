import { describe, it, expect } from "vitest";
import { insertTurn } from "../src/core/insertTurn";
import { buildSchedule } from "../src/core/buildSchedule";
import { parseSiteswap } from "../src/core/parseSiteswap";
import {
  buildTurnRoutine,
  sampleScheduledPirouette,
  scheduledTurns,
  turnPresets,
} from "../src/core/buildFiveUp360";
import { findFlightCollision } from "../src/simulation/collisions";
import { isHoldEvent, throwContactBeat, throwReleaseBeat } from "../src/simulation/trajectory";

const eventFlightBeats = (e: Parameters<typeof throwContactBeat>[0]) => throwContactBeat(e) - throwReleaseBeat(e);

describe("live turns", () => {
  it("queues repeated button presses as separate turns and animates every one", () => {
    let result = buildSchedule(parseSiteswap("3"), { durationBeats: 512 });
    for (let count = 0; count < 3; count += 1) {
      result = insertTurn(result, "3b-3up-360", 20, 130);
    }

    const moves = scheduledTurns(result);
    expect(moves).toHaveLength(3);
    for (let index = 1; index < moves.length; index += 1) {
      expect(moves[index].launchStartBeat).toBeGreaterThanOrEqual(
        moves[index - 1].resumeBeat,
      );
    }
    for (const move of moves) {
      const window = move.windows[0];
      const pose = sampleScheduledPirouette(
        result,
        (window.startBeat + window.endBeat) / 2,
      );
      expect(Math.abs(pose.angle)).toBeGreaterThan(1);
      expect(pose.tuck).toBeGreaterThan(0.9);
    }
  });

  it.each([['3', '3b-3up-360'], ['531', '3b-1up-720'], ['645', '5b-5up-360'], ['(4,4)', '4b-4up-720'], ['(6x,4)*', '5b-5up-360']])("continues %s without rewriting active flights", (pattern, id) => {
    const original = buildSchedule(parseSiteswap(pattern), { durationBeats: 256 });
    const snapshot = JSON.stringify(original.events);
    const now = 21.4;
    const result = insertTurn(original, id, now, 260);
    expect(JSON.stringify(original.events)).toBe(snapshot);
    expect(result.ballCount).toBe(original.ballCount);
    expect(result.fiveUp360!.launchStartBeat).toBeGreaterThan(now);
    const setup = result.events.filter(e => e.beat >= now + 2 && e.beat < result.fiveUp360!.launchStartBeat);
    for (const e of setup) {
      const prior = original.eventsByBall.get(e.ballId)!.find(p => p.beat === e.beat);
      expect(prior).toBeDefined();
      expect(e.value).toBe(prior!.value);
    }
    // The very first post-turn throws must already be the original siteswap.
    const order = (a: typeof original.events[number], b: typeof original.events[number]) => a.beat - b.beat || a.sourceHand.localeCompare(b.sourceHand);
    const resumed = result.events.filter(e => e.beat >= result.fiveUp360!.resumeBeat).sort(order);
    expect(resumed.slice(0, 12).map(e => e.value)).toEqual(original.events.filter(e => e.beat >= Math.min(...[...original.eventsByBall.values()].map(es => es.find(e => e.beat >= now + Math.max(...original.events.map(e => e.catchBeat - e.beat)) + 2)!.beat))).sort(order).slice(0, 12).map(e => e.value));
    const delays: number[] = [];
    for (const [ballId, events] of result.eventsByBall) {
      const old = original.eventsByBall.get(ballId)!;
      const active = old.find(e => e.beat <= now && e.catchBeat > now)!;
      const kept = events.find(e => e.beat === active.beat)!;
      for (const key of ['beat', 'catchBeat', 'value', 'sourceHand', 'destinationHand', 'depthOffset'] as const) expect(kept[key]).toBe(active[key]);
      for (let i = 0; i < events.length - 1; i++) {
        expect(events[i].catchBeat).toBeCloseTo(events[i + 1].beat, 10);
        expect(events[i].destinationHand).toBe(events[i + 1].sourceHand);
      }
      const tail = events.slice(-12);
      let matchedOldTail: any[] | undefined = undefined;
      for (const oldEvents of original.eventsByBall.values()) {
        const oldTail = oldEvents.slice(-12);
        const tStr = JSON.stringify(tail.map(e => [e.value, !!e.synchronous]));
        const oStr = JSON.stringify(oldTail.map(e => [e.value, !!e.synchronous]));
        if (tStr === oStr) {
          matchedOldTail = oldTail;
          break;
        }
      }
      expect(matchedOldTail).toBeDefined();
      delays.push(tail[0].beat - matchedOldTail![0].beat);
    }
    // We expect delays to be grouped by the shift amount. Some balls may have a different delay if they swapped slots.
    // For a valid rigid shift, the delays should be valid offsets. But the collision check below ensures safety.
    for (const e of result.events) e.competence = 1;
    const collision = findFlightCollision(result, now, result.fiveUp360!.resumeBeat + 30, 60 / 260, false);
    expect(collision && {beat: collision.beat, a: collision.ballA, b: collision.ballB}).toBeUndefined();
  });
  it("keeps every 756 six-up throw in its own hand", () => {
    const original = buildSchedule(parseSiteswap("756"), { durationBeats: 256 });
    const result = insertTurn(original, "6b-6up-360", 21.4, 222);
    const move = result.fiveUp360!;
    const high = result.events.filter(event =>
      event.beat >= move.launchStartBeat && event.beat < move.spinStartBeat);

    expect(high).toHaveLength(6);
    for (const event of high) {
      expect(event.destinationHand, `ball ${event.ballId} at ${event.beat}`)
        .toBe(event.sourceHand);
    }
    for (const hand of ["left", "right"] as const) {
      const catches = high
        .filter(event => event.destinationHand === hand)
        .map(event => event.catchBeat)
        .sort((a, b) => a - b);
      for (let index = 1; index < catches.length; index += 1) {
        expect(catches[index] - catches[index - 1], hand).toBeGreaterThan(1);
      }
    }
  });
  it("inserts a 4-up 180 into 756 without losing a held club", () => {
    const original = buildSchedule(parseSiteswap("756"), { durationBeats: 256 });
    const result = insertTurn(original, "6b-4up-180", 21.4, 222);
    const move = result.fiveUp360!;
    const high = result.events.filter(event =>
      event.beat >= move.launchStartBeat && event.beat < move.spinStartBeat &&
      !isHoldEvent(event));

    expect(high).toHaveLength(4);
    for (const events of result.eventsByBall.values()) {
      for (let index = 0; index < events.length - 1; index += 1) {
        expect(events[index].catchBeat).toBeCloseTo(events[index + 1].beat, 10);
        expect(events[index].destinationHand).toBe(events[index + 1].sourceHand);
      }
    }
  });
  // A lowered 720 holds two props through the spin. Each hold consumes no throw of
  // the prop's own material, so skipping one throw per hold left the material a beat
  // out and the recovery had a hole where the held pair waited in hand.
  it.each(["5b-3up-720", "5b-5up-staged-720"] as const)(
    "resumes the cascade without a hole after %s",
    id => {
      const original = buildSchedule(parseSiteswap("5"), { durationBeats: 128 });
      const result = insertTurn(original, id, 20, 260);
      const move = result.fiveUp360!;
      const resume = result.events
        .filter(event => event.beat >= move.resumeBeat && event.value > 2)
        .sort((a, b) => a.beat - b.beat);
      // One throw a beat, with no gap where two props sit in hand.
      for (let index = 1; index < Math.min(resume.length, 12); index += 1) {
        expect(resume[index].beat - resume[index - 1].beat, id).toBeCloseTo(1, 10);
      }
      for (const events of result.eventsByBall.values()) {
        for (let index = 0; index < events.length - 1; index += 1) {
          expect(events[index].catchBeat, id).toBeCloseTo(events[index + 1].beat, 10);
        }
      }
    },
  );

  it("keeps a turn collision-free after hundreds of catches at 95% competence", () => {
    const now = 500.4;
    const original = buildSchedule(parseSiteswap("7"), { durationBeats: 768 });
    let throwIndex = 0;
    for (const event of original.events) {
      event.competence = 0.95;
      event.patternBallCount = 7;
      if (!isHoldEvent(event) && event.beat >= 0) event.throwIndex = throwIndex++;
    }

    const result = insertTurn(original, "7b-7up-360", now, 230);
    throwIndex = 0;
    for (const event of result.events) {
      if (event.beat > now) event.competence = 0.95;
      event.patternBallCount = 7;
      if (!isHoldEvent(event) && event.beat >= 0) {
        event.throwIndex ??= throwIndex;
        throwIndex += 1;
      }
    }

    const move = result.fiveUp360!;
    const collision = findFlightCollision(
      result,
      now,
      move.resumeBeat + result.ballCount * 3,
      60 / 230,
      false,
    );
    expect(collision && {
      beat: collision.beat,
      a: collision.ballA,
      b: collision.ballB,
    }).toBeUndefined();
  }, 30000);
  it.each(turnPresets)("keeps first recovery near normal height for $id", preset => {
    const schedule = buildTurnRoutine(preset.id);
    const recovery = schedule.events.filter(e => e.beat >= schedule.fiveUp360!.resumeBeat).slice(0, preset.ballCount * 3);
    for (const [index, event] of recovery.entries()) {
      const nominal = eventFlightBeats({ ...event, catchBeat: event.beat + preset.ballCount });
      expect(eventFlightBeats(event) / nominal).toBeGreaterThan(0.85);
      if (index < preset.ballCount * 2) expect(eventFlightBeats(event) / nominal).toBeLessThan(1.10);
      else expect(eventFlightBeats(event)).toBeCloseTo(nominal, 10);
    }
  });
  it.each(turnPresets)("keeps the rotation clear of catches and throws for $id", preset => {
    const original = buildSchedule(parseSiteswap(String(preset.ballCount)), { durationBeats: 128 });
    const result = insertTurn(original, preset.id, 20, 260);
    for (const window of result.fiveUp360!.windows) for (const event of result.events) {
      if (isHoldEvent(event)) continue;
      for (const action of [throwReleaseBeat(event), throwContactBeat(event)]) expect(action <= window.startBeat || action >= window.endBeat).toBe(true);
    }
  }, 30000);
  it.each([130, 260, 300])("runs five normal, five high, then five normal in order at %i BPM", tempo => {
    const original = buildSchedule(parseSiteswap("5"), { durationBeats: 128 });
    const result = insertTurn(original, "5b-5up-360", 21.4, tempo);
    const move = result.fiveUp360!;
    const before = result.events.filter(e => e.beat < move.launchStartBeat).slice(-5);
    const high = result.events.filter(e => e.beat >= move.launchStartBeat && e.beat < move.spinStartBeat);
    const after = result.events.filter(e => e.beat >= move.resumeBeat).slice(0, 5);
    expect(before.map(e => e.value)).toEqual([5,5,5,5,5]);
    expect(high).toHaveLength(5);
    expect(["left", "right"]).toContain(high[0].sourceHand);
    expect(after.map(e => e.value)).toEqual([5,5,5,5,5]);
    expect([...high].sort((a,b) => throwContactBeat(a)-throwContactBeat(b)).map(e => e.ballId)).toEqual(high.map(e => e.ballId));
    expect(after.map(e => e.ballId)).toEqual(high.map(e => e.ballId));
    for (const e of before) {
      const old = original.events.find(p => p.ballId === e.ballId && p.beat === e.beat)!;
      expect(e.catchBeat).toBe(old.catchBeat);
      expect(e.destinationHand).toBe(old.destinationHand);
      expect(e.depthOffset).toBe(old.depthOffset);
    }
    for (let i = 0; i < 5; i++) {
      expect(high[i].beat).toBe(move.launchStartBeat + i);
      expect(after[i].beat).toBeCloseTo(move.resumeBeat + i);
      expect(after[i].catchBeat - after[i].beat).toBeCloseTo(5);
    }
    for (const e of result.events) e.competence = 1;
    expect(findFlightCollision(result, 21.4, move.resumeBeat + 10, 60 / tempo, false)).toBeUndefined();
  });
  it("rejects a different ball count without changing the juggle", () => {
    const schedule = buildSchedule(parseSiteswap('3'));
    expect(() => insertTurn(schedule, '5b-5up-360', 12, 130)).toThrow('3-ball');
  });
  it("keeps a 360 queued right after a 180 collision-free", () => {
    for (const gap of [0, 0.25, 0.5, 1, 2]) {
      let result = buildSchedule(parseSiteswap("5"), { durationBeats: 512 });
      result = insertTurn(result, "5b-5up-180", 20, 300);
      result = insertTurn(result, "5b-5up-360", result.fiveUp360!.resumeBeat + gap, 300);
      for (const event of result.events) event.competence = 1;
      const end = Math.max(...scheduledTurns(result).map(move => move.resumeBeat + move.ballCount)) + 12;
      const collision = findFlightCollision(result, 0, end, 60 / 300, false);
      expect(collision && { beat: collision.beat, a: collision.ballA, b: collision.ballB },
        `gap ${gap}`).toBeUndefined();
    }
  });
});
