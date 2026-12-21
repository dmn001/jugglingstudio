import { describe, expect, it } from "vitest";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { collectRoutineSounds, placeFromFrames, scheduleInWindows } from "../src/export/audioTrack";
import { regionsDurationSeconds, type FrameRegion } from "../src/export/frameTimeline";

/** The routine's line spans, built the way an export builds them from the compiled lines. */
function regionsOf(script: string) {
  const routine = buildRoutineScript(script);
  const totalBeats = routine.totalBeats;
  const regions: FrameRegion[] = routine.regions.map(region => ({
    startBeat: region.startBeat,
    endBeat: Math.min(region.endBeat, totalBeats),
    secondsPerBeat: 60 / region.tempo,
  }));
  return { routine, regions, totalSeconds: regionsDurationSeconds(regions) };
}

describe("exported routine sounds", () => {
  const { routine, regions, totalSeconds } = regionsOf("ball\n3\nstop");
  const sounds = collectRoutineSounds(routine.schedule, regions, totalSeconds);

  it("places an impact in time for every release and catch of the routine", () => {
    // Pinned so a change to the schedule or the timing shows up as a failure rather than
    // a subtly different soundtrack.
    expect(sounds.length).toBe(12);
    expect(sounds[0].type).toBe("release");
    expect(sounds[0].time).toBeCloseTo(1.848, 3);
    expect(sounds[sounds.length - 1].time).toBeCloseTo(4.938, 3);
  });

  it("adds no throws or catches when the soundtrack runs on to the end of the picture", () => {
    expect(collectRoutineSounds(routine.schedule, regions, totalSeconds + 1)).toEqual(sounds);
  });

  it("throws nothing new after a drop, and never catches the dropped prop again", () => {
    const { ballId, catchBeat: beat } = routine.schedule.events.filter(event => event.beat >= 0 && event.value === 3)[2];
    const heard = collectRoutineSounds(routine.schedule, regions, totalSeconds, undefined, new Map([[ballId, { dropBeat: beat }]]));
    const all = collectRoutineSounds(routine.schedule, regions, totalSeconds);
    expect(heard.length).toBeGreaterThan(0);
    expect(heard.length).toBeLessThan(all.length);
    const firstMissing = all.findIndex((sound, index) => heard[index]?.time !== sound.time);
    expect(heard.slice(firstMissing).every(sound => sound.type === "catch")).toBe(true);
  });

  it("keeps every impact inside the routine, ordered, and panned to a hand", () => {
    for (let index = 1; index < sounds.length; index += 1) {
      expect(sounds[index].time).toBeGreaterThanOrEqual(sounds[index - 1].time);
    }
    for (const sound of sounds) {
      expect(sound.time).toBeGreaterThanOrEqual(0);
      expect(sound.time).toBeLessThanOrEqual(totalSeconds);
      expect(Math.abs(sound.place as number)).toBe(1);
      expect(sound.intensity).toBeGreaterThan(0);
      expect(sound.intensity).toBeLessThanOrEqual(1);
    }
    // A cascade throws and catches on both sides, so both channels carry sound.
    expect(new Set(sounds.map(sound => sound.place)).size).toBe(2);
  });

  it("follows each line's own tempo when the routine changes speed", () => {
    const twoLines = regionsOf("ball\n3\n531\nstop");
    const timed = collectRoutineSounds(twoLines.routine.schedule, twoLines.regions, twoLines.totalSeconds);
    expect(timed.length).toBeGreaterThan(sounds.length);
    for (const sound of timed) {
      expect(sound.time).toBeGreaterThanOrEqual(0);
      expect(sound.time).toBeLessThanOrEqual(twoLines.totalSeconds);
    }
    // The second line's impacts land after the first line's span ends.
    const firstLineEnd = twoLines.regions[0].endBeat;
    const boundary = twoLines.regions[0].secondsPerBeat * (firstLineEnd - twoLines.regions[0].startBeat);
    expect(timed.some(sound => sound.time > boundary)).toBe(true);
  });
});

describe("exported impacts follow the camera", () => {
  const frames = [
    { seconds: 0, left: 1, right: -1 },
    { seconds: 1, left: 0, right: 0 },
    { seconds: 2, left: -0.5, right: 0.5 },
  ];

  it("reads where each hand is heard from the latest frame at or before the time", () => {
    expect(placeFromFrames(frames, "left", 0.5)).toBe(1);
    expect(placeFromFrames(frames, "right", 0.5)).toBe(-1);
    expect(placeFromFrames(frames, "left", 1)).toBe(0);
    expect(placeFromFrames(frames, "left", 9)).toBe(-0.5);
    expect(placeFromFrames(frames, "left", -1)).toBe(1);
  });

  it("falls back to hard left and right with no frames", () => {
    expect(placeFromFrames([], "left", 1)).toBe(-1);
    expect(placeFromFrames([], "right", 1)).toBe(1);
  });

  it("pans each sound by the hand it belongs to, at its own time", () => {
    const { routine, regions, totalSeconds } = regionsOf("ball\n3\nstop");
    const asked: number[] = [];
    const sounds = collectRoutineSounds(routine.schedule, regions, totalSeconds, (hand, seconds) => {
      asked.push(seconds);
      return hand === "left" ? 0.25 : -0.25;
    });
    expect(sounds.every(sound => Math.abs(sound.place as number) === 0.25)).toBe(true);
    expect(sounds.map(sound => sound.time).sort((a, b) => a - b)).toEqual([...asked].sort((a, b) => a - b));
  });
});

describe("cancelling offline audio", () => {
  it("stops scheduling, progress callbacks, and context.resume once aborted", async () => {
    const controller = new AbortController();
    const suspended: Array<{ at: number; resolve: () => void }> = [];
    let resumes = 0;
    let disconnects = 0;
    const fakeContext = {
      sampleRate: 48000,
      createGain: () => ({
        connect: () => undefined,
        disconnect: () => { disconnects += 1; },
      }),
      suspend: (at: number) => new Promise<void>(resolve => { suspended.push({ at, resolve }); }),
      resume: () => {
        resumes += 1;
        return Promise.resolve();
      },
    } as unknown as OfflineAudioContext;

    const played: number[] = [];
    const progress: number[] = [];
    scheduleInWindows(
      fakeContext,
      {} as AudioNode,
      [{ time: 0.2 }, { time: 1.2 }, { time: 2.2 }],
      3,
      sound => played.push(sound.time),
      fraction => progress.push(fraction),
      controller.signal,
    );

    // Window 0 runs immediately.
    expect(played).toEqual([0.2]);
    expect(progress).toEqual([0]);

    // Window 1 resolves normally before abort.
    suspended[0].resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(played).toEqual([0.2, 1.2]);
    expect(resumes).toBe(1);
    expect(progress.length).toBe(2);

    // Abort before window 2 resolves: no new progress, no new sounds, no context.resume(), buses disconnected.
    controller.abort();
    suspended[1].resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(played).toEqual([0.2, 1.2]);
    expect(progress.length).toBe(2);
    expect(resumes).toBe(1);
    expect(disconnects).toBeGreaterThanOrEqual(2);
  });
});
