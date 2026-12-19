import { afterEach, describe, it, expect } from "vitest";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { validateSiteswap } from "../src/core/validateSiteswap";
import { buildSchedule } from "../src/core/buildSchedule";
import {
  applyThrowStyle, effectiveDwellBeats, eventReleasePosition, eventCatchPosition,
  isHoldEvent, runningThrowStyle, sampleHandTarget, sampleThrow, setPatternScale, setPropType,
  setThrowStyle as setTrajectoryThrowStyle, styleNewThrows, throwReleaseBeat, throwContactBeat,
} from "../src/simulation/trajectory";
import type { Hand, Schedule, ThrowEvent, ThrowStyle } from "../src/core/types";

/** Rebuilds the per-ball nextStyle annotations after a style change. */
function refreshNextStyle(schedule: Schedule): void {
  for (const events of schedule.eventsByBall.values()) {
    for (let i = 0; i < events.length - 1; i++) {
      events[i].nextStyle = events[i + 1].style ?? "standard";
    }
  }
}

function clubSchedule(source: string, style: ThrowStyle): Schedule {
  const schedule = buildSchedule(parseSiteswap(source), { durationBeats: 64 });
  for (const event of schedule.events) event.style = style;
  refreshNextStyle(schedule);
  return schedule;
}

function eventsByHand(schedule: Schedule): Record<Hand, ThrowEvent[]> {
  return {
    left: schedule.events.filter((event) => event.sourceHand === "left"),
    right: schedule.events.filter((event) => event.sourceHand === "right"),
  };
}

function incomingByBeat(schedule: Schedule): Record<Hand, Map<number, ThrowEvent>> {
  const incoming: Record<Hand, Map<number, ThrowEvent>> = { left: new Map(), right: new Map() };
  for (const event of schedule.events) incoming[event.destinationHand].set(event.catchBeat, event);
  return incoming;
}

describe("throw style transitions", () => {
  // These tests move the shared trajectory globals, so put them back for the
  // notation tests that follow.
  afterEach(() => {
    setPropType("ball");
    setTrajectoryThrowStyle("standard");
  });

  it("switches every throw whose carry has not started, and only leaves the stroke in progress", () => {
    setPropType("club");
    setPatternScale(0.82);
    const switchBeat = 8.2;
    const schedule = clubSchedule("3", "standard");
    applyThrowStyle(schedule.events, switchBeat, "backcross");

    const hands = eventsByHand(schedule);
    for (const hand of ["left", "right"] as const) {
      const events = hands[hand];
      const firstAvailable = events.find(
        (event) => switchBeat < throwReleaseBeat(event) - effectiveDwellBeats(event.value),
      );
      expect(firstAvailable).toBeDefined();
      const boundary = events.indexOf(firstAvailable!);
      // Everything before the boundary had already started its stroke and keeps
      // the style it was planned with.
      for (const event of events.slice(0, boundary)) {
        expect(event.style).toBe("standard");
      }
      // From the boundary on every throw of that hand switches together.
      for (const event of events.slice(boundary)) {
        expect(event.style).toBe("backcross");
      }
    }

    // Nothing after the switch is left in the old style unless its stroke had
    // already started, so the pattern is never half transitioned for more than
    // the one carry in progress per hand.
    const stale = schedule.events.filter(
      (event) => event.beat > switchBeat && event.style !== "backcross",
    );
    for (const event of stale) {
      expect(switchBeat).toBeGreaterThanOrEqual(
        throwReleaseBeat(event) - effectiveDwellBeats(event.value),
      );
    }
    expect(stale.length).toBeLessThanOrEqual(2);
  });

  it.each([["standard", "backcross"], ["backcross", "standard"]] as const)(
    "keeps every throw in its own lane when the style switches from %s to %s mid-pattern",
    (from, to) => {
      setPropType("club");
      setPatternScale(0.82);
      const schedule = clubSchedule("3", from);
      applyThrowStyle(schedule.events, 8.2, to);
      refreshNextStyle(schedule);
      setTrajectoryThrowStyle(to);

      const hands = eventsByHand(schedule);
      const incoming = incomingByBeat(schedule);
      let checked = 0;
      for (const event of schedule.events) {
        // Only throws whose whole stroke was planned after the switch.
        if (throwContactBeat(event) < 8.2) continue;
        if (isHoldEvent(event) || event.value < 3) continue;
        const release = eventReleasePosition(event);
        const target = eventCatchPosition(event);
        const sideways = event.style === "backcross" &&
          event.sourceHand !== event.destinationHand;
        if (sideways) {
          // Every backcross is the same sideways, upward throw.
          expect(release.z).toBeLessThan(-0.2);
          expect(Math.abs(release.x)).toBeLessThan(0.2);
          expect(release.y).toBeLessThan(1.2);
          expect(target.z).toBeLessThan(0.3);
          expect(target.y).toBeGreaterThan(release.y);
        } else {
          // Every cascade throw stays in the forward lane.
          expect(release.z).toBeGreaterThan(0);
          expect(target.z).toBeGreaterThan(0);
        }
        // The hand is where its own style says the release should be, so no club
        // ever leaves from a stance that belongs to the other style.
        const wrist = sampleHandTarget(
          event.sourceHand, hands[event.sourceHand], incoming[event.sourceHand],
          throwReleaseBeat(event), 0.5, undefined, 1,
        );
        expect(release.distanceTo(wrist)).toBeLessThan(1e-9);
        checked += 1;
      }
      expect(checked).toBeGreaterThan(3);
    },
  );

  it("keeps a throw's hand path independent of the selected style", () => {
    setPropType("club");
    setPatternScale(0.82);
    const paths: Array<Array<{ x: number; y: number; z: number }>> = [];
    for (const selected of ["standard", "backcross"] as const) {
      const schedule = clubSchedule("3", "backcross");
      applyThrowStyle(schedule.events, 8.2, "standard");
      refreshNextStyle(schedule);
      // The selected style only shapes the resting stance, never a stroke that
      // belongs to a throw of the other style.
      setTrajectoryThrowStyle(selected);
      const hands = eventsByHand(schedule);
      const incoming = incomingByBeat(schedule);
      const samples: Array<{ x: number; y: number; z: number }> = [];
      for (let beat = 8.2; beat <= 12.2; beat += 0.05) {
        for (const hand of ["left", "right"] as const) {
          const target = sampleHandTarget(
            hand, hands[hand], incoming[hand], beat, 0.5, undefined, 1,
          );
          samples.push({ x: target.x, y: target.y, z: target.z });
        }
      }
      paths.push(samples);
    }
    expect(paths[0]).toHaveLength(paths[1].length);
    for (let index = 0; index < paths[0].length; index += 1) {
      const a = paths[0][index];
      const b = paths[1][index];
      expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(1e-9);
    }
  });
});

describe("letter notation and throw styles", () => {
  it("parses db97531 as a valid seven-ball pattern", () => {
    const pattern = parseSiteswap(" DB97531 ");
    expect(pattern.values).toEqual([13,11,9,7,5,3,1]);
    expect(validateSiteswap(pattern)).toMatchObject({ valid: true, ballCount: 7 });
    expect(buildSchedule(pattern).eventsByBall.size).toBe(7);
    expect(parseSiteswap("z").values).toEqual([35]);
    expect(parseSiteswap("(ax,c)").values).toEqual([10,12]);
  });
  const base: ThrowEvent = { beat: 0, catchBeat: 3, value: 3, sourceHand: "right", destinationHand: "left", ballId: 0, competence: 1 };
  it("places the performer's right hand on viewer-left", () => {
    expect(eventReleasePosition(base).x).toBeLessThan(0);
  });
  it("releases a backcross low behind the spine and catches it beside the receiving hand", () => {
    const release = eventReleasePosition({ ...base, style: "backcross" });
    const target = eventCatchPosition({ ...base, style: "backcross" });
    expect(release.z).toBeLessThan(-0.2);
    // The hand travels up the lower back in line with the spine, so the release
    // sits near the midline rather than out beside the throwing hand.
    expect(Math.abs(release.x)).toBeLessThan(0.2);
    expect(release.y).toBeLessThan(1.2);
    expect(target.x).toBeGreaterThan(0.39);
  });
  it("carries a backcross around the torso instead of through it", () => {
    const event: ThrowEvent = { ...base, style: "backcross", nextStyle: "backcross", nextValue: 3, nextDestinationHand: "right", nextCatchBeat: 6 };
    const start = throwContactBeat(event);
    for (let i = 1; i < 100; i++) {
      const p = sampleThrow(event, start + (event.catchBeat - start) * i / 100, 0.45);
      // Torso cross section plus a ball-radius clearance.
      const outside = (p.x / 0.25) ** 2 + ((p.z + 0.04) / 0.18) ** 2;
      expect(outside).toBeGreaterThan(1);
    }
  });
  it("keeps every behind-the-back throw sideways and every cascade throw in the forward lane", () => {
    setPatternScale(0.82);
    // Rule: every throw released behind the back is a sideways throw ...
    const backcross = buildSchedule(parseSiteswap("531"), { durationBeats: 24 });
    for (const event of backcross.events) event.style = "backcross";
    let backcrossThrows = 0;
    for (const event of backcross.events) {
      // Holds and quick passes stay standard, so they are not behind the back.
      if (isHoldEvent(event) || event.value < 3) continue;
      const release = eventReleasePosition(event);
      const target = eventCatchPosition(event);
      expect(release.z).toBeLessThan(-0.2);
      expect(Math.abs(release.x)).toBeLessThan(0.2);
      expect(target.z).toBeLessThan(0.3);
      backcrossThrows += 1;
    }
    expect(backcrossThrows).toBeGreaterThan(0);

    // ... and every normal throw in the normal pattern stays a cascade throw.
    const standard = buildSchedule(parseSiteswap("531"), { durationBeats: 24 });
    for (const event of standard.events) {
      if (isHoldEvent(event)) continue;
      const release = eventReleasePosition(event);
      const target = eventCatchPosition(event);
      // In front of the body, never the sideways release behind the back.
      expect(release.z).toBeGreaterThan(0);
      expect(target.z).toBeGreaterThan(0);
    }
  });

  it("only gives the sideways release to crossing throws of three or more", () => {
    setPatternScale(0.82);
    const event: ThrowEvent = { beat: 0, catchBeat: 2, value: 2, sourceHand: "right", destinationHand: "right", ballId: 0, competence: 1 };
    // A hold and a quick pass are never thrown behind the back.
    for (const candidate of [event, { ...event, value: 1, catchBeat: 1 }]) {
      const release = eventReleasePosition({ ...candidate, style: "backcross" });
      expect(release.z).toBeGreaterThan(0);
    }
    const crossing = { ...event, value: 3, catchBeat: 3, destinationHand: "left" as const, style: "backcross" as const };
    expect(eventReleasePosition(crossing).z).toBeLessThan(-0.2);
    // A crossing backcross is released on the far side of the back, behind the other hip.
    expect(eventReleasePosition(crossing).x).toBeGreaterThan(0);
  });

  it("throws an even backcross as a shoulder throw, from behind the hip on its own side", () => {
    setPatternScale(0.82);
    for (const hand of ["right", "left"] as const) {
      const side = hand === "right" ? -1 : 1;
      const shoulder: ThrowEvent = { beat: 0, catchBeat: 4, value: 4, sourceHand: hand, destinationHand: hand, ballId: 0, competence: 1, style: "backcross" };
      const release = eventReleasePosition(shoulder);
      const landing = eventCatchPosition(shoulder);
      // Released just behind the hip, low, with the elbow in at the side on the throwing
      // hand's side...
      expect(release.z).toBeLessThan(-0.15);
      expect(release.y).toBeLessThan(1.2);
      expect(release.x * side).toBeGreaterThan(0.2);
      expect(release.x * side).toBeLessThan(0.4);
      // ...and caught in front on that same side, in a vertical line: no wider or narrower.
      expect(landing.z).toBeGreaterThan(0.2);
      expect(Math.abs(landing.x - release.x)).toBeLessThan(0.01);
      // On its way it rises past the back of the shoulder and comes over it from behind.
      const spb = 0.3;
      const release0 = throwReleaseBeat(shoulder), contact = throwContactBeat(shoulder);
      let crossed = false;
      for (let step = 0; step <= 40; step++) {
        const point = sampleThrow(shoulder, release0 + (contact - release0) * step / 40, spb);
        expect(Math.hypot(point.x - side * 0.19, point.y - 1.45, point.z)).toBeGreaterThan(0.1);
        if (!crossed && point.z >= 0) {
          crossed = true;
          expect(point.y).toBeGreaterThan(1.6);
          expect(point.x * side).toBeGreaterThan(0.2);
        }
      }
      expect(crossed).toBe(true);
    }
  });

  it.each(["backcross", "overhead"] as const)("keeps %s flight ballistic", style => {
    const event = { ...base, style };
    const spb = 0.45, dt = 0.01, b = throwReleaseBeat(event) + 0.5;
    const a = sampleThrow(event, b-dt/spb, spb), p = sampleThrow(event,b,spb), c = sampleThrow(event,b+dt/spb,spb);
    expect((a.y-2*p.y+c.y)/(dt*dt)).toBeCloseTo(-9.81,5);
    if (style === "overhead") expect(eventReleasePosition(event).y).toBeGreaterThan(1.55);
  });
});

describe("the style a run is being juggled in", () => {
  afterEach(() => {
    setPropType("ball");
    setTrajectoryThrowStyle("standard");
  });

  it("reads the next throw that can still be styled, not the stroke already in progress", () => {
    setPropType("club");
    const schedule = clubSchedule("3", "standard");
    const throws = schedule.events
      .filter(event => Number.isFinite(event.catchBeat))
      .sort((a, b) => a.beat - b.beat);
    const inStroke = throws.find(event => event.beat >= 8)!;
    const nextThrow = throws[throws.indexOf(inStroke) + 1]!;
    // A switch made inside a throw's stroke leaves that throw in the style it was planned
    // with, so it cannot say what the run is being juggled in: the throw after it can.
    applyThrowStyle(schedule.events, throwReleaseBeat(inStroke) - effectiveDwellBeats(inStroke.value) + 0.01, "backcross");
    expect(inStroke.style).toBe("standard");
    expect(nextThrow.style).toBe("backcross");
    expect(runningThrowStyle(schedule.events, inStroke.beat)).toBe("backcross");
  });

  it("has no style to report once the run has no throw left to make", () => {
    setPropType("club");
    const schedule = clubSchedule("3", "standard");
    const last = schedule.events.filter(event => Number.isFinite(event.catchBeat)).at(-1)!;
    expect(runningThrowStyle(schedule.events, last.beat + 0.5)).toBeUndefined();
  });

  it("styles only the throws that have none, leaving the run's own throws alone", () => {
    setPropType("club");
    const schedule = clubSchedule("5", "standard");
    const kept = { ...schedule.events[0], style: "overhead" as ThrowStyle, beat: 40, catchBeat: 45 };
    const inserted: ThrowEvent[] = [
      { ...schedule.events[1], style: undefined, beat: 41, catchBeat: 46 },
      { ...schedule.events[2], style: undefined, beat: 42, catchBeat: 47 },
    ];
    styleNewThrows([kept, ...inserted], "backcross");
    expect(inserted.map(event => event.style)).toEqual(["backcross", "backcross"]);
    expect(kept.style).toBe("overhead");
  });
});

