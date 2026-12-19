import { afterEach, describe, expect, it } from "vitest";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { buildSchedule } from "../src/core/buildSchedule";
import type { ThrowStyle } from "../src/core/types";
import { findFlightCollision, separateStyleSwitch } from "../src/simulation/collisions";
import { defaultTempoForSiteswap } from "../src/simulation/defaultTempo";
import { SimulationClock, TEMPO_EASE_BPM_PER_BEAT } from "../src/simulation/SimulationClock";
import {
  applyPatternScale, applyThrowStyle, defaultCatchWidthCm, isHoldEvent, refreshNextStyles, setCatchWidth, setPatternScale,
  setPropType, setThrowStyle,
} from "../src/simulation/trajectory";

// The app's default pattern widths (main.ts): backcrosses are thrown wider.
const width = (style: ThrowStyle) => (style === "backcross" ? 1.15 : 0.82);

/**
 * A pattern juggled in one style and switched part-way through, as the style menu does it:
 * the new style, its own width and its own default tempo all from the switch on. The tempo
 * goes through the app's clock, so each throw takes the tempo the clock had when it was
 * thrown, as the renderer records it.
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

  // The tempo at every frame, played from the start at 60 frames a second.
  const clock = new SimulationClock();
  clock.tempo = before;
  clock.toggle();
  const tempoAt: { beat: number; tempo: number }[] = [{ beat: 0, tempo: before }];
  let eased = false;
  while (clock.beat < 80) {
    if (!eased && clock.beat >= switchBeat) {
      clock.easeTempoTo(after);
      eased = true;
    }
    tempoAt.push({ beat: clock.stepFrame(), tempo: clock.tempo });
  }

  const tempoAtBeat = (beat: number) => (tempoAt.find(entry => entry.beat >= beat) ?? tempoAt[tempoAt.length - 1]).tempo;
  let throwIndex = 0;
  for (const event of schedule.events) {
    event.patternScale = width(from);
    event.competence = competence;
    event.patternBallCount = schedule.ballCount;
    event.style = from;
    if (!isHoldEvent(event) && event.beat >= 0) event.throwIndex = throwIndex++;
    // The renderer stamps a throw's tempo as it is thrown, so at the switch only the
    // throws already made have one.
    if (event.beat < switchBeat) event.secondsPerBeat = 60 / tempoAtBeat(event.beat);
  }
  refreshNextStyles(schedule.eventsByBall);
  // The switch, as the renderer makes it: a prop in the air keeps the catch it was thrown for.
  applyThrowStyle(schedule.events, switchBeat, to);
  refreshNextStyles(schedule.eventsByBall, switchBeat);
  setThrowStyle(to);
  applyPatternScale(schedule.events, switchBeat, width(to));
  setPatternScale(width(to));
  // Planned at the new style's tempo, as the renderer plans it, then played at the eased one.
  if (separate) separateStyleSwitch(schedule, switchBeat, 60 / after);
  for (const event of schedule.events) event.secondsPerBeat ??= 60 / tempoAtBeat(event.beat);
  return { schedule, secondsPerBeat: 60 / after };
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

describe("changing style or tempo while juggling", () => {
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
