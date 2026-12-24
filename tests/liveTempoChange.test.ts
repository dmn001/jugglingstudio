import { afterEach, describe, expect, it } from "vitest";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { buildSchedule } from "../src/core/buildSchedule";
import type { ThrowEvent, ThrowStyle } from "../src/core/types";
import { findFlightCollision, separateStyleSwitch } from "../src/simulation/collisions";
import { defaultTempoForSiteswap } from "../src/simulation/defaultTempo";
import { SimulationClock, TEMPO_EASE_BPM_PER_BEAT } from "../src/simulation/SimulationClock";
import {
  applyPatternScale, applyThrowStyle, defaultCatchWidthCm, isHoldEvent, landingBeat, planTempo, refreshNextStyles, setCatchWidth, setPatternScale,
  setPropType, setThrowStyle, eventAtBeat, sampleThrow, throwContactBeat, throwReleaseBeat,
} from "../src/simulation/trajectory";

// The app's default pattern widths (main.ts): backcrosses are thrown wider.
const width = (style: ThrowStyle) => (style === "backcross" ? 1.15 : 0.82);

/**
 * A pattern juggled in one style and switched part-way through, as the style menu does it:
 * the new style and its own width from the switch on, and its own default tempo once the props
 * already thrown have landed. The tempo goes through the app's clock.
 */
function switchedLive(
  source: string, prop: "ball" | "club", from: ThrowStyle, to: ThrowStyle,
  switchBeat: number, competence: number, tempoScale = 1, separate = true,
) {
  setPropType(prop);
  setPatternScale(width(from));
  setThrowStyle(from);
  const pattern = parseSiteswap(source);
  // At the catch width the app loads a cascade at.
  setCatchWidth(defaultCatchWidthCm(prop, pattern.values[0]) / 100);
  const schedule = buildSchedule(pattern, { durationBeats: 80 });
  const before = defaultTempoForSiteswap(pattern.values, from);
  const after = defaultTempoForSiteswap(pattern.values, to) * tempoScale;

  let throwIndex = 0;
  for (const event of schedule.events) {
    event.patternScale = width(from);
    event.competence = competence;
    event.patternBallCount = schedule.ballCount;
    event.style = from;
    if (!isHoldEvent(event) && event.beat >= 0) event.throwIndex = throwIndex++;
    // The renderer stamps a throw's tempo as it is thrown, so at the switch only the
    // throws already made have one.
    if (event.beat < switchBeat) event.secondsPerBeat = 60 / before;
  }
  refreshNextStyles(schedule.eventsByBall);
  // The switch, as the renderer makes it: a prop in the air keeps the catch it was thrown for.
  applyThrowStyle(schedule.events, switchBeat, to);
  refreshNextStyles(schedule.eventsByBall, switchBeat);
  setThrowStyle(to);
  const clock = new SimulationClock();
  clock.tempo = before;
  clock.beat = switchBeat;
  clock.easeTempoTo(after, landingBeat(schedule.events, switchBeat));
  planTempo(schedule.events, switchBeat, 60 / before, clock.tempoChanges);
  applyPatternScale(schedule.events, switchBeat, width(to));
  setPatternScale(width(to));
  if (separate) separateStyleSwitch(schedule, switchBeat, 60 / after);
  for (const event of schedule.events) event.secondsPerBeat ??= 60 / before;
  return { schedule, secondsPerBeat: 60 / after, clock };
}

describe("SimulationClock tempo easing", () => {
  it("moves towards a new tempo as the beats play, and a set tempo stops it", () => {
    const clock = new SimulationClock();
    clock.tempo = 285;
    clock.toggle();
    clock.easeTempoTo(245);
    expect(clock.tempo).toBe(285);
    expect(clock.targetTempo).toBe(245);
    const start = clock.beat;
    while (clock.tempo > 245) clock.stepFrame();
    // 40 BPM at the easing rate, give or take the last frame.
    expect(clock.beat - start).toBeCloseTo(40 / TEMPO_EASE_BPM_PER_BEAT, 0);
    expect(clock.targetTempo).toBe(245);

    clock.easeTempoTo(300);
    clock.tempo = 200;
    expect(clock.targetTempo).toBe(200);
    clock.stepFrame();
    expect(clock.tempo).toBe(200);
  });
});

describe("the clock's tempo changes", () => {
  it("waits for the beat it is given, and then moves by a little at a time", () => {
    const clock = new SimulationClock();
    clock.tempo = 180;
    clock.toggle();
    clock.easeTempoTo(200, 6);
    while (clock.beat < 5.9) clock.stepFrame();
    expect(clock.tempo).toBe(180);
    while (clock.beat < 7) clock.stepFrame();
    expect(clock.tempo).toBeGreaterThan(185);
    expect(clock.tempo).toBeLessThan(195);
    while (clock.beat < 9) clock.stepFrame();
    expect(clock.tempo).toBe(200);
  });

  it("keeps the changes throws were already made for when the slider moves again", () => {
    const clock = new SimulationClock();
    clock.tempo = 180;
    clock.toggle();
    clock.easeTempoTo(220, 4);
    clock.easeTempoTo(150, 6);
    const early = clock.tempoChanges.filter(change => change.beat < 6);
    expect(early.length).toBeGreaterThan(3);
    expect(early.every((change, index) => index === 0 || change.secondsPerBeat < early[index - 1].secondsPerBeat)).toBe(true);
    expect(clock.targetTempo).toBe(150);
  });

  it("starts again at the tempo it was heading to", () => {
    const clock = new SimulationClock();
    clock.tempo = 180;
    clock.easeTempoTo(150, 6);
    clock.reset();
    expect(clock.tempo).toBe(150);
    expect(clock.tempoChanges).toEqual([]);
  });
});

describe("changing style or tempo while juggling", () => {
  // Clubs in the air sped up or slowed down with the slider, at up to 1.6 times gravity.
  it.each([
    ["the slider up", "standard", 1.3], ["the slider down", "standard", 0.7], ["to backcrosses", "backcross", 1],
  ] as const)("lets every prop fall under gravity: %s", (_, to, scale) => {
    for (const [prop, source] of [["club", "5"], ["ball", "7"], ["club", "744"]] as const) {
      const { schedule, clock } = switchedLive(source, prop, "standard", to, 20.35, 1, scale, false);
      clock.toggle();
      const heights = new Map<ThrowEvent, number[]>();
      const flights: ThrowEvent[] = [];
      while (clock.beat < 60) {
        clock.stepFrame();
        for (const events of schedule.eventsByBall.values()) {
          const event = eventAtBeat(events, clock.beat);
          if (!event || isHoldEvent(event) || clock.beat < throwReleaseBeat(event) || clock.beat > throwContactBeat(event)) continue;
          const seen = heights.get(event) ?? [];
          if (seen.length === 0) flights.push(event);
          heights.set(event, seen);
          seen.push(sampleThrow(event, clock.beat, 60 / clock.tempo).y);
          const [a, b, c] = seen.slice(-3);
          if (c !== undefined) expect((2 * b - a - c) * 3600, `${source} at beat ${clock.beat}`).toBeCloseTo(9.81, 1);
        }
      }
      expect(flights.length).toBeGreaterThan(20);
      expect(clock.tempo).toBe(clock.targetTempo);
    }
  });

  afterEach(() => {
    setCatchWidth(0.65);
    setPropType("ball");
    setPatternScale(0.82);
    setThrowStyle("standard");
  });

  const counts = ["3", "4", "5", "6", "7", "8", "9"];
  const switches: [ThrowStyle, ThrowStyle][] = [
    ["standard", "backcross"], ["backcross", "standard"],
    ["standard", "overhead"], ["overhead", "standard"],
    ["overhead", "backcross"], ["backcross", "overhead"],
  ];

  for (const prop of ["club", "ball"] as const) {
    it.each(counts)(`switches %s ${prop}s between styles without a collision at 100% and 95%`, source => {
      const problems: string[] = [];
      for (const [from, to] of switches) {
        for (const competence of [1, 0.95]) {
          // The switch can land anywhere in a beat.
          for (const phase of [0, 0.25, 0.5, 0.75]) {
            const { schedule, secondsPerBeat } = switchedLive(source, prop, from, to, 20 + phase, competence);
            const collision = findFlightCollision(schedule, 14, 50, secondsPerBeat, false);
            if (collision) problems.push(`${from} to ${to} at ${competence}, switched at ${20 + phase}: beat ${collision.beat.toFixed(2)}`);
          }
        }
      }
      expect(problems).toEqual([]);
    });

    it.each(counts)(`keeps %s ${prop}s apart when the tempo slider jumps 30% either way`, source => {
      const problems: string[] = [];
      for (const style of ["standard", "backcross", "overhead"] as const) {
        for (const scale of [0.7, 1.3]) {
          for (const competence of [1, 0.95]) {
            const { schedule, secondsPerBeat } = switchedLive(source, prop, style, style, 20.25, competence, scale);
            const collision = findFlightCollision(schedule, 14, 50, secondsPerBeat, false);
            if (collision) problems.push(`${style} at ${scale}x and ${competence}: beat ${collision.beat.toFixed(2)}`);
          }
        }
      }
      expect(problems).toEqual([]);
    });
  }
});
