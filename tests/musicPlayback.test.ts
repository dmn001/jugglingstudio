import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JugglingMusic } from "../src/audio/JugglingMusic";
import type { MusicNote } from "../src/audio/musicScore";
import { buildSchedule } from "../src/core/buildSchedule";
import { parseSiteswap } from "../src/core/parseSiteswap";

const state = vi.hoisted(() => ({
  now: 0,
  synths: [] as { disposed: boolean; notes: { note: MusicNote; time: number; speed: number }[]; finish: number[] }[],
}));
vi.mock("../src/audio/MusicSynth", () => ({
  MusicSynth: class {
    record = { disposed: false, notes: [] as { note: MusicNote; time: number; speed: number }[], finish: [] as number[] };
    static prepare() { return true; }
    constructor() { state.synths.push(this.record); }
    setVolume() {}
    dispose() { this.record.disposed = true; }
    play(note: MusicNote, time: number, speed: number) { this.record.notes.push({ note, time, speed }); }
    finish(time: number) { this.record.finish.push(time); }
  },
}));
beforeEach(() => {
  state.now = 0;
  state.synths.length = 0;
  vi.stubGlobal("AudioContext", class {
    state = "running";
    get currentTime() { return state.now; }
  });
});
afterEach(() => vi.unstubAllGlobals());

const schedule = buildSchedule(parseSiteswap("3"), { durationBeats: 40 });
const lines = [{ startBeat: 0, endBeat: 8, tempo: 120 }, { startBeat: 8, endBeat: 24, tempo: 240 }];
function start() {
  const music = new JugglingMusic();
  music.setEnabled(true);
  music.process(schedule, 0, 0, 0.5, lines, 24);
  return music;
}

describe("music transport", () => {
  it("still plays outside a routine when the schedule contains indefinitely held props", () => {
    const music = new JugglingMusic();
    music.setEnabled(true);
    const withHold = { ...schedule, events: [...schedule.events, { ...schedule.events[0], beat: 40, value: 2, catchBeat: Infinity }] };
    music.process(withHold, 0, 0, 0.5);
    expect(state.synths[0].notes.length).toBeGreaterThan(0);
  });

  it("does not duplicate notes across animation frames", () => {
    const music = start();
    const synth = state.synths[0];
    const initial = synth.notes.length;
    expect(initial).toBeGreaterThan(0);
    state.now = 0.01;
    music.process(schedule, 0, 0.02, 0.5, lines, 24);
    expect(synth.notes).toHaveLength(initial);
    expect(state.synths).toHaveLength(1);
  });

  it("cancels queued voices on pause and resumes from the current routine position", () => {
    const music = start();
    music.stop();
    expect(state.synths[0].disposed).toBe(true);
    state.now = 10;
    music.process(schedule, 8, 8, 0.25, lines, 24);
    const resumed = state.synths.at(-1)!;
    expect(resumed.notes.some(n => n.note.beat === 8 && n.time === 10)).toBe(true);
    // Earlier notes come back only if they are still sounding, joined part-way through.
    expect(resumed.notes.every(n => n.note.time >= 4 || n.note.time + n.note.duration > 4)).toBe(true);
  });

  it("restarts the right musical phrase after a backwards seek", () => {
    const music = start();
    state.now = 4;
    music.process(schedule, 0, 8, 0.25, lines, 24);
    const previous = state.synths.at(-1)!;
    state.now = 4.1;
    music.process(schedule, 8, 0, 0.5, lines, 24);
    expect(previous.disposed).toBe(true);
    expect(state.synths.at(-1)!.notes.some(n => n.note.time === 0 && n.time === 4.1)).toBe(true);
  });

  it("schedules the next line cleanly across a tempo change", () => {
    const music = start();
    state.now = 3.95;
    music.process(schedule, 0, 7.9, 0.5, lines, 24);
    expect(state.synths.at(-1)!.notes.some(n => n.note.beat >= 8)).toBe(true);
  });

  it("cancels the old queue when speed or phase changes", () => {
    const music = start();
    state.now = 1;
    music.process(schedule, 0, 2, 0.5, lines, 24, 2);
    expect(state.synths[0].disposed).toBe(true);
    expect(state.synths.at(-1)!.notes.every(n => n.speed === 2)).toBe(true);
    music.setSongPhase("CLIMAX");
    expect(state.synths.at(-1)!.disposed).toBe(true);
    music.process(schedule, 2, 2, 0.5, lines, 24, 2);
    expect(state.synths.at(-1)!.disposed).toBe(false);
  });

  it("finishes at the routine duration and produces nothing beyond it", () => {
    const music = start();
    state.now = 7.95;
    music.process(schedule, 0, 23.8, 0.25, lines, 24);
    expect(state.synths.at(-1)!.finish.at(-1)).toBeCloseTo(8, 10);
    state.now = 8;
    music.process(schedule, 23.8, 24, 0.25, lines, 24);
    expect(state.synths.at(-1)!.disposed).toBe(true);
    const count = state.synths.length;
    music.process(schedule, 24, 25, 0.25, lines, 24);
    expect(state.synths).toHaveLength(count);
  });
});
