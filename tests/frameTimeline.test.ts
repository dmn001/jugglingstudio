import { describe, expect, it } from "vitest";
import {
  frameBeatStep,
  regionsDurationSeconds,
  secondsAtBeat,
  secondsPerBeatAt,
  withSignOffTail,
  type FrameRegion,
} from "../src/export/frameTimeline";

// Two lines at different tempos: 120 BPM for ten beats, then 240 BPM for six.
const regions: FrameRegion[] = [
  { startBeat: 0, endBeat: 10, secondsPerBeat: 0.5 },
  { startBeat: 10, endBeat: 16, secondsPerBeat: 0.25 },
];

describe("export frame timeline", () => {
  it("takes the beat duration from the line that owns the beat", () => {
    expect(secondsPerBeatAt(0, regions, 1)).toBe(0.5);
    expect(secondsPerBeatAt(9.999, regions, 1)).toBe(0.5);
    expect(secondsPerBeatAt(10, regions, 1)).toBe(0.25);
    expect(secondsPerBeatAt(15.999, regions, 1)).toBe(0.25);
    // Past the last line, and before the first, fall back to the caller's value.
    expect(secondsPerBeatAt(16, regions, 1)).toBe(1);
    expect(secondsPerBeatAt(-1, regions, 1)).toBe(1);
  });

  it("advances one frame at the owning line's tempo", () => {
    // 0.5 s per beat at 60 fps => one frame covers 1/(0.5*60) beats.
    expect(frameBeatStep(0, regions, 1, 60)).toBeCloseTo(1 / 30, 12);
    expect(frameBeatStep(12, regions, 1, 60)).toBeCloseTo(1 / 15, 12);
  });

  it("takes the number of frames each line's own duration implies", () => {
    // The invariant that ties the step to the progress readout: walking a region
    // must take its duration in seconds times the frame rate.
    for (const region of regions) {
      let beat = region.startBeat;
      let frames = 0;
      while (beat < region.endBeat) {
        beat += frameBeatStep(beat, regions, 1, 60);
        frames += 1;
      }
      const expected = (region.endBeat - region.startBeat) * region.secondsPerBeat * 60;
      expect(Math.abs(frames - expected)).toBeLessThanOrEqual(1);
    }
  });

  it("sums the routine's seconds across a tempo change", () => {
    expect(regionsDurationSeconds(regions)).toBeCloseTo(10 * 0.5 + 6 * 0.25, 12);
  });

  it("converts a beat to seconds across the lines' own tempos", () => {
    expect(secondsAtBeat(0, regions)).toBe(0);
    expect(secondsAtBeat(4, regions)).toBeCloseTo(2, 12);
    expect(secondsAtBeat(10, regions)).toBeCloseTo(5, 12);
    expect(secondsAtBeat(12, regions)).toBeCloseTo(5.5, 12);
    expect(secondsAtBeat(16, regions)).toBeCloseTo(6.5, 12);
    // Past the last line the total stops growing, so a stray beat can never be placed
    // beyond the rendered audio.
    expect(secondsAtBeat(20, regions)).toBeCloseTo(6.5, 12);
  });

  it("reaches the same total as the region duration sum", () => {
    const lastEnd = regions[regions.length - 1].endBeat;
    expect(secondsAtBeat(lastEnd, regions)).toBeCloseTo(regionsDurationSeconds(regions), 12);
  });
});

describe("the sign-off tail a pass walks on", () => {
  it("stretches only the last line, and leaves the routine's own list alone", () => {
    const stretched = withSignOffTail(regions, 4);
    expect(stretched[0]).toEqual(regions[0]);
    expect(stretched[stretched.length - 1].endBeat).toBe(regions[regions.length - 1].endBeat + 4);
    // The list the soundtrack is measured against must be exactly as it was: stretching it would
    // move the last line's catches and lengthen the audio to match.
    expect(regions[regions.length - 1].endBeat).toBe(16);
    expect(regionsDurationSeconds(stretched)).toBeCloseTo(regionsDurationSeconds(regions) + 4 * 0.25, 12);
  });

  it("walks the tail at the last line's own tempo", () => {
    const stretched = withSignOffTail(regions, 4);
    // The last line runs at 240 BPM, so the tail is walked at 0.25 s a beat, not at the
    // fallback's or the first line's tempo.
    expect(secondsPerBeatAt(16, stretched, 9)).toBe(0.25);
    expect(secondsPerBeatAt(19.999, stretched, 9)).toBe(0.25);
    expect(frameBeatStep(17, stretched, 9, 60)).toBeCloseTo(1 / 15, 12);
  });

  it("grows the seconds past the routine's end, which is what places the fade", () => {
    const stretched = withSignOffTail(regions, 4);
    const total = regionsDurationSeconds(regions);
    expect(secondsAtBeat(16, stretched)).toBeCloseTo(total, 12);
    expect(secondsAtBeat(17, stretched) - total).toBeCloseTo(0.25, 12);
    expect(secondsAtBeat(20, stretched) - total).toBeCloseTo(1, 12);
  });

  it("leaves an empty list or a zero tail as it found it", () => {
    expect(withSignOffTail([], 4)).toEqual([]);
    expect(withSignOffTail(regions, 0)).toEqual([...regions]);
  });
});
