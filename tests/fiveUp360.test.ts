import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  buildFiveUp360,
  buildTurnRoutine,
  samplePirouette,
  sampleScheduledFacing,
  sampleScheduledPirouette,
  turnNetRotation,
  turnPresetForId,
  turnPresets,
  turnPresetsForBallCount,
} from "../src/core/buildFiveUp360";
import { eventAtBeat, eventCatchPosition, isBallInHand, isHoldEvent, sampleThrow, throwContactBeat, throwReleaseBeat } from "../src/simulation/trajectory";
import { findFlightCollision } from "../src/simulation/collisions";

describe("turn catalog", () => {
  it.each([3, 5, 8, 12, 31, 35])("generates the complete seven-move family for %i props", count => {
    expect(turnPresetsForBallCount(count).map(preset => preset.id)).toEqual([
      `${count}b-${count - 2}up-180`,
      `${count}b-${count - 2}up-360`,
      `${count}b-${count - 2}up-720`,
      `${count}b-${count}up-180`,
      `${count}b-${count}up-360`,
      `${count}b-${count}up-720`,
      `${count}b-${count}up-staged-720`,
    ]);
  });
  it("resolves higher-number saved links on demand", () => {
    expect(turnPresetForId("12b-10up-720")).toMatchObject({
      ballCount: 12,
      up: 10,
      turns: 2,
    });
    expect(turnPresetForId("31b-31up-staged-720")?.staged).toBe(true);
  });
  it.each(["12b-10up-360", "12b-12up-staged-720"])(
    "builds a scalable higher-count routine for %s",
    id => {
      const schedule = buildTurnRoutine(id);
      expect(schedule.ballCount).toBe(12);
      expect(schedule.fiveUp360?.windows.length).toBe(
        id.includes("staged") ? 2 : 1,
      );
      expect(schedule.events.some(event => event.value > 9)).toBe(true);
    },
  );
  it.each(turnPresets)("preserves balls, starts right, and leaves time for $id", preset => {
    const schedule = buildTurnRoutine(preset.id);
    const move = schedule.fiveUp360!;
    expect(schedule.ballCount).toBe(preset.ballCount);
    expect(schedule.events.find(e => e.beat >= move.launchStartBeat)!.sourceHand).toBe("right");
    // Every check below runs over thousands of throws. They collect what is wrong and
    // assert once at the end: an expect per throw was most of this file's run time.
    const problems: string[] = [];
    const slots = new Set<string>();
    for (const event of schedule.events) {
      const key = `${event.catchBeat}:${event.destinationHand}`;
      if (slots.has(key)) problems.push(`two catches in one slot ${key}`);
      slots.add(key);
    }
    for (const events of schedule.eventsByBall.values()) for (let i = 0; i < events.length - 1; i++) {
      const [now, next] = [events[i], events[i + 1]];
      if (Math.abs(now.catchBeat - next.beat) >= 5e-11) problems.push(`ball ${now.ballId} caught at ${now.catchBeat}, thrown at ${next.beat}`);
      if (now.destinationHand !== next.sourceHand) problems.push(`ball ${now.ballId} caught by ${now.destinationHand}, thrown by ${next.sourceHand}`);
      if (now.nextCatchBeat !== next.catchBeat) problems.push(`ball ${now.ballId} nextCatchBeat ${now.nextCatchBeat} is not ${next.catchBeat}`);
    }
    for (const competence of [0, 0.95, 1]) {
      for (const event of schedule.events) event.competence = competence;
      for (const window of move.windows) {
        for (const beat of [window.startBeat, (window.startBeat + window.endBeat) / 2, window.endBeat]) {
          const airborne = [...schedule.eventsByBall.values()].filter(events => !isBallInHand(eventAtBeat(events, beat)!, beat));
          if (airborne.length !== window.airborne) problems.push(`${preset.id} at ${beat}: ${airborne.length} airborne, not ${window.airborne}`);
        }
        for (const event of schedule.events) {
          if (isHoldEvent(event)) continue;
          for (const action of [throwReleaseBeat(event), throwContactBeat(event)]) {
            if (!(action <= window.startBeat || action >= window.endBeat)) problems.push(`ball ${event.ballId} acts at ${action}, inside the turn at competence ${competence}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(schedule.events.filter(e => e.beat >= move.resumeBeat).slice(0, 20).every(e => e.value === preset.ballCount)).toBe(true);
  });
  it.each(turnPresets)("has collision-free precise flight through $id", preset => {
    const schedule = buildTurnRoutine(preset.id);
    for (const event of schedule.events) event.competence = 1;
    const collision = findFlightCollision(schedule, 0, schedule.fiveUp360!.resumeBeat + 12, 60 / schedule.fiveUp360!.tempo, false);
    expect(collision && { beat: collision.beat, a: collision.ballA, b: collision.ballB }).toBeUndefined();
  });
  it("lowers the original five-up 360 and allocates a longer double turn", () => {
    const single = buildFiveUp360().fiveUp360!;
    const double = buildTurnRoutine("5b-5up-720").fiveUp360!;
    expect(single.apexHeight).toBeLessThan(4.0);
    expect((single.spinEndBeat - single.spinStartBeat) * 60 / single.tempo).toBeCloseTo(0.43);
    expect((double.spinEndBeat - double.spinStartBeat) * 60 / double.tempo).toBeCloseTo(0.78);
  });
  it.each(["5b-5up-360", "5b-5up-720", "5b-5up-staged-720"])("completes full turns around a fixed supporting foot for %s", id => {
    const move = buildTurnRoutine(id).fiveUp360!;
    const pivot = new THREE.Vector3(0, 0, -0.025);
    for (const window of move.windows) {
      const pose = samplePirouette(move, (window.startBeat + window.endBeat) / 2);
      expect(pose.angle).toBeCloseTo(-window.turns * Math.PI);
      expect(samplePirouette(move, window.endBeat - 1e-6).angle).toBeCloseTo(-window.turns * Math.PI * 2);
      expect(pivot.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), pose.angle).add(pose.offset).distanceTo(pivot)).toBeLessThan(1e-12);
    }
    expect(samplePirouette(move, move.spinEndBeat).offset.length()).toBe(0);
  });
  it("offers a 180 at the full and lowered up count", () => {
    expect(turnPresetForId("5b-5up-180")).toMatchObject({ ballCount: 5, up: 5, turns: 0.5 });
    expect(turnPresetForId("5b-3up-180")).toMatchObject({ ballCount: 5, up: 3, turns: 0.5 });
    expect(turnPresetsForBallCount(5).find(preset => preset.id === "5b-5up-180")?.label).toBe("5-up 180°");
  });
  it("spends half the time of a 360 and leaves the juggler facing the other way", () => {
    const half = buildTurnRoutine("5b-5up-180");
    const move = half.fiveUp360!;
    const seconds = (move.spinEndBeat - move.spinStartBeat) * 60 / move.tempo;
    expect(seconds).toBeCloseTo(0.24);
    expect(samplePirouette(move, move.windows[0].endBeat - 1e-6).angle).toBeCloseTo(-Math.PI);
    expect(turnNetRotation(move)).toBeCloseTo(-Math.PI);
    // The juggler turns half of a circle; the facing carries into every later throw.
    expect(sampleScheduledFacing(half, move.launchStartBeat)).toBeCloseTo(0);
    expect(sampleScheduledFacing(half, (move.spinStartBeat + move.spinEndBeat) / 2)).toBeCloseTo(-Math.PI / 2);
    expect(Math.abs(sampleScheduledFacing(half, move.resumeBeat))).toBeCloseTo(Math.PI);
    expect(sampleScheduledPirouette(half, (move.spinStartBeat + move.spinEndBeat) / 2).angle).toBeCloseTo(-Math.PI / 2);
  });
  it("aims a half turn's airborne throws at the hands on the other side", () => {
    const schedule = buildTurnRoutine("5b-5up-180");
    // The high throws leave before the turn and are caught after it, so their
    // release and catch frames differ by half a circle and they fly a new path.
    const spanning = schedule.events.filter(event => !isHoldEvent(event) &&
      Math.abs((event.catchYaw ?? 0) - (event.yaw ?? 0)) > 1);
    expect(spanning.length).toBeGreaterThan(0);
    for (const event of spanning) expect(Math.abs(event.catchYaw! - event.yaw!)).toBeCloseTo(Math.PI);
    // A whole circle never changes the frame, so nothing spans a 360 or 720.
    for (const id of ["5b-5up-360", "5b-5up-720", "5b-5up-staged-720"]) {
      const full = buildTurnRoutine(id);
      expect(full.events.some(event => !isHoldEvent(event) && Math.abs((event.catchYaw ?? 0) - (event.yaw ?? 0)) > 1e-9)).toBe(false);
    }
  });
  it.each(turnPresets)("flies every throw onto the catch hand's new position for $id", preset => {
    const schedule = buildTurnRoutine(preset.id);
    for (const event of schedule.events) event.competence = 1;
    const axis = new THREE.Vector3(0, 1, 0);
    for (const event of schedule.events) {
      if (isHoldEvent(event)) continue;
      const spb = event.secondsPerBeat ?? 60 / schedule.fiveUp360!.tempo;
      const catchWorld = eventCatchPosition(event).applyAxisAngle(axis, event.catchYaw ?? 0);
      const arriving = sampleThrow(event, throwContactBeat(event) - 1e-4, spb);
      expect(arriving.distanceTo(catchWorld), `${preset.id} ball ${event.ballId}`).toBeLessThan(0.03);
    }
  });
  it.each(["5b-5up-180", "5b-3up-180"])("keeps the in-hand carry on the catch side of %s", id => {
    const schedule = buildTurnRoutine(id);
    const axis = new THREE.Vector3(0, 1, 0);
    for (const event of schedule.events) {
      if (isHoldEvent(event)) continue;
      const spb = event.secondsPerBeat ?? 60 / schedule.fiveUp360!.tempo;
      const catchZ = eventCatchPosition(event).applyAxisAngle(axis, event.catchYaw ?? 0).z;
      if (Math.abs(catchZ) < 0.2) continue;
      // Before the carry was framed, a turned throw's path swept from the catch
      // back across the body to the old front, which drew the crossing lines.
      const contact = throwContactBeat(event);
      for (let beat = contact; beat <= contact + 1.5; beat += 0.25) {
        expect(Math.sign(sampleThrow(event, beat, spb).z), `${id} ball ${event.ballId}`).toBe(Math.sign(catchZ));
      }
    }
  });
  it.each([3, 4, 5, 6, 7, 8, 9])("catches a %i-prop 180's high throws with the opposite hand", count => {
    for (const up of [count, count - 2]) {
      const schedule = buildTurnRoutine(`${count}b-${up}up-180`);
      const high = schedule.events.filter(event => !isHoldEvent(event) && (event.yaw ?? 0) === 0 && Math.abs(event.catchYaw ?? 0) > 1);
      expect(high.length, `${count}b-${up}up-180`).toBeGreaterThan(0);
      // The half-pirouette catches with the other hand, which keeps the cascade's
      // alternating rhythm going. A crossing (same-hand) catch is the niche move.
      for (const event of high) {
        expect(event.destinationHand, `${count}b-${up}up-180 v${event.value}`).not.toBe(event.sourceHand);
      }
    }
  });
  it("leaves the facing alone after a whole circle", () => {
    for (const id of ["5b-5up-360", "5b-5up-720", "5b-5up-staged-720"]) {
      const schedule = buildTurnRoutine(id);
      const move = schedule.fiveUp360!;
      expect(sampleScheduledFacing(schedule, move.resumeBeat)).toBeCloseTo(0);
    }
  });
  it.each(["5b-5up-180", "5b-3up-180"])("stands on its own upright through %s", id => {
    const move = buildTurnRoutine(id).fiveUp360!;
    for (const window of move.windows) {
      const pose = samplePirouette(move, (window.startBeat + window.endBeat) / 2);
      expect(pose.angle).toBeCloseTo(-window.turns * Math.PI);
      expect(pose.offset.length()).toBe(0);
    }
  });
});
