import { afterEach, describe, expect, it, vi } from "vitest";
import { AmbiencePlayer } from "../src/audio/ambience";
import { collectSoundEvents, JugglingAudio } from "../src/audio/JugglingAudio";
import {
  isMusicTheme,
  JugglingMusic,
  MUSIC_THEME_IDS,
} from "../src/audio/JugglingMusic";
import { buildSchedule } from "../src/core/buildSchedule";
import { parseSiteswap } from "../src/core/parseSiteswap";

describe("collectSoundEvents", () => {
  it("emits separate release and catch sounds", () => {
    const schedule = buildSchedule(parseSiteswap("3"), {
      durationBeats: 20,
    });
    const sounds = collectSoundEvents(schedule, 0, 3, 1 / 3);
    expect(sounds.some((sound) => sound.type === "release")).toBe(true);
    expect(sounds.some((sound) => sound.type === "catch")).toBe(true);
    expect(
      sounds.every(
        (sound) => sound.intensity >= 0.12 && sound.intensity <= 1,
      ),
    ).toBe(true);
  });

  it("does not make artificial throw sounds for holds", () => {
    const schedule = buildSchedule(parseSiteswap("42"), {
      durationBeats: 20,
    });
    const sounds = collectSoundEvents(schedule, 0, 8, 1 / 3);
    expect(sounds.every((sound) => sound.event.value !== 2)).toBe(true);
  });

  it("emits release and catch sounds for a synchronous 2x", () => {
    const schedule = buildSchedule(parseSiteswap("(4,2x)*"), {
      durationBeats: 20,
    });
    const sounds = collectSoundEvents(schedule, 0, 10, 1 / 3);
    expect(
      sounds.some((sound) => sound.event.value === 2 && sound.event.cross),
    ).toBe(true);
  });
});

describe("procedural music themes", () => {
  it("exposes the active music preset", () => {
    expect(MUSIC_THEME_IDS).toEqual(["impact"]);
    expect(MUSIC_THEME_IDS.every(theme => isMusicTheme(theme))).toBe(true);
    expect(isMusicTheme("unknown-theme")).toBe(false);
  });
});

describe("background audio suspension", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("suspends JugglingAudio, JugglingMusic, and AmbiencePlayer when backgrounded and resumes on return", async () => {
    const contexts: { state: AudioContextState; suspends: number; resumes: number }[] = [];
    vi.stubGlobal("AudioContext", class {
      state: AudioContextState = "running";
      sampleRate = 48000;
      currentTime = 0;
      destination = {};
      suspends = 0;
      resumes = 0;
      constructor() { contexts.push(this); }
      createGain() { return { gain: { value: 1, setTargetAtTime() {} }, connect() {} }; }
      createBuffer(_ch: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
      async suspend() { this.suspends += 1; this.state = "suspended"; }
      async resume() { this.resumes += 1; this.state = "running"; }
    });

    const audio = new JugglingAudio();
    const music = new JugglingMusic();
    music.setEnabled(true);
    const ambience = new AmbiencePlayer();
    await audio.unlock();
    await music.unlock();
    await ambience.unlock();
    expect(contexts).toHaveLength(3);

    audio.setBackgrounded(true);
    music.setBackgrounded(true);
    ambience.setBackgrounded(true);
    expect(contexts.every(ctx => ctx.state === "suspended" && ctx.suspends === 1)).toBe(true);

    // Calling unlock() while hidden must not resume playback.
    await audio.unlock();
    await music.unlock();
    await ambience.unlock();
    expect(contexts.every(ctx => ctx.state === "suspended")).toBe(true);

    audio.setBackgrounded(false);
    music.setBackgrounded(false);
    ambience.setBackgrounded(false);
    expect(contexts.every(ctx => ctx.state === "running" && ctx.resumes === 1)).toBe(true);
  });
});
