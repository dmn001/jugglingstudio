import { describe, expect, it } from "vitest";
import { ambienceTimeline, applauseCues, createAmbienceEvents, planAmbienceEvents, waveCrashCues } from "../src/audio/ambience";
import { waveCycle } from "../src/simulation/waveTiming";
import { LOCATION_IDS } from "../src/scene/locations";

describe("ambient sound", () => {
  it("follows a routine from place to place, including a turn's mid-spin move", () => {
    // Two seconds a beat, so the times are easy to read.
    const secondsAt = (beat: number) => beat * 2;
    const timeline = ambienceTimeline([
      { startBeat: 0 },
      { startBeat: 10, location: "beach" },
      { startBeat: 20, location: "beach", locationSwitch: { beat: 25, location: "rooftop" } },
      { startBeat: 30, location: "rooftop" },
      { startBeat: 40 },
    ], "lawn", secondsAt);
    expect(timeline).toEqual([
      { time: 0, location: "lawn" },
      { time: 20, location: "beach" },
      { time: 50, location: "rooftop" },
      { time: 80, location: "lawn" },
    ]);
    // A routine with no lines is filmed in the picker's own place throughout.
    expect(ambienceTimeline([], "studio", secondsAt)).toEqual([{ time: 0, location: "studio" }]);
  });

  it("spaces each place's occasional sounds out, the same way every time", () => {
    for (const location of LOCATION_IDS) {
      const first = planAmbienceEvents(location, createAmbienceEvents(location, 10, 7), 130);
      const again = planAmbienceEvents(location, createAmbienceEvents(location, 10, 7), 130);
      expect(again).toEqual(first);
      for (const event of first) {
        expect(event.time).toBeGreaterThanOrEqual(10);
        expect(event.time).toBeLessThan(130);
      }
    }
    // The lawn's birds are frequent, a beach's gulls rarer, and a studio has none.
    const count = (location: (typeof LOCATION_IDS)[number]) =>
      planAmbienceEvents(location, createAmbienceEvents(location, 0, 1), 120).length;
    expect(count("lawn")).toBeGreaterThan(count("beach"));
    expect(count("beach")).toBeGreaterThan(0);
    expect(count("studio")).toBe(0);
  });

  it("plans in pieces exactly as it plans in one go, as playback does a moment at a time", () => {
    const whole = planAmbienceEvents("rooftop", createAmbienceEvents("rooftop", 0, 3), 300);
    const state = createAmbienceEvents("rooftop", 0, 3);
    const pieces = [];
    for (let until = 0.5; until <= 300; until += 0.5) pieces.push(...planAmbienceEvents("rooftop", state, until));
    expect(pieces.map(event => event.time)).toEqual(whole.map(event => event.time));
  });
});

describe("applause", () => {
  it("claps each turn once it is caught, bigger for more turns, and the routine at its end", () => {
    const secondsAt = (beat: number) => beat / 2;
    const cues = applauseCues([
      { resumeBeat: 60, ballCount: 5, turns: 2 },
      { resumeBeat: 20, ballCount: 5, turns: 0.5 },
    ], 100, secondsAt);
    expect(cues.map(cue => cue.time)).toEqual([12.5, 32.5, 50]);
    // A 180 is a smaller round than a 720, and the ending the biggest.
    expect(cues[0].strength).toBeLessThan(cues[1].strength);
    expect(cues[2].strength).toBeGreaterThan(cues[1].strength);
    // No end beat, no closing round.
    expect(applauseCues([], undefined, secondsAt)).toEqual([]);
  });
});

describe("wave crashes", () => {
  it("crash in an export just before each wave breaks in the picture, on the continuous clock", () => {
    // The picture is drawn on the environment clock, whatever the tempo: the crash starts
    // 0.9 s before a wave breaks at the waterline.
    const cues = waveCrashCues(88);
    expect(cues.length).toBeGreaterThan(5);
    for (const cue of cues) {
      expect(cue.time).toBeGreaterThan(0);
      expect(cue.time).toBeLessThanOrEqual(88);
      const cycle = waveCycle(cue.time + 0.9);
      expect(Math.abs(cycle - Math.round(cycle))).toBeLessThan(1e-6);
      expect(cue.strength).toBeGreaterThanOrEqual(0.65);
      expect(cue.strength).toBeLessThanOrEqual(1);
    }
    // About one a wave period.
    expect(cues.length).toBeCloseTo(88 / 8.5, -1);
  });

  it("a later act's crashes carry on from where the clock has got to", () => {
    // An act starting 30 s into the clock: its crashes are the same waves as one long run's,
    // moved back by 30 s, so they keep in step with the picture across the act change.
    const whole = waveCrashCues(90);
    const later = waveCrashCues(60, 30);
    expect(later.map(cue => cue.time + 30)).toEqual(
      whole.filter(cue => cue.time > 30).map(cue => expect.closeTo(cue.time, 9)),
    );
  });
});
