import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { colourLoops, shortFrame, shortLength } from "../src/export/shortLength";
import { sampleImportedMotion, validateImportedClip, type ImportedClip } from "../src/simulation/importedMotion";

function load(id: string): ImportedClip {
  const value: unknown = JSON.parse(gunzipSync(readFileSync(`public/jugglinglab/clips/${id}.json.gz`)).toString());
  validateImportedClip(value); return value;
}

/** A permutation made of cycles of the given lengths. */
function cyclesOfLengths(lengths: number[]): number[] {
  const nextPaths: number[] = [];
  let start = 0;
  for (const length of lengths) {
    for (let i = 0; i < length; i += 1) nextPaths[start + i] = start + ((i + 1) % length);
    start += length;
  }
  return nextPaths;
}

describe("colour loops", () => {
  it("is one when every prop keeps its own path", () => {
    expect(colourLoops([0, 1, 2])).toBe(1);
  });

  it("is the cycle's length when the props hand their paths round", () => {
    expect(colourLoops([1, 2, 3, 0])).toBe(4);
    expect(colourLoops([1, 0, 3, 2])).toBe(2);
  });

  it("is the least common multiple of separate cycles", () => {
    expect(colourLoops(cyclesOfLengths([2, 3]))).toBe(6);
    expect(colourLoops(cyclesOfLengths([2, 3, 5, 7, 11, 13, 17, 19]))).toBe(9_699_690);
  });
});

describe("catalogue export length", () => {
  it("is whole colour cycles, so it runs just over the target", () => {
    // 423: every prop keeps its own path, so one loop is already colour-exact.
    expect(shortLength({ duration: 1.5067, nextPaths: [0, 1, 2] }, 30))
      .toEqual({ loops: 20, unitSeconds: 1.5067, seconds: 30.134, colourExact: true });
  });

  it("follows a longer colour cycle past the target", () => {
    // A 24-prop pattern whose props each hand their path round once per period.
    const length = shortLength({ duration: 0.4, nextPaths: cyclesOfLengths([24]) }, 30);
    expect(length.loops).toBe(4);
    expect(length.unitSeconds).toBeCloseTo(9.6, 9);
    expect(length.seconds).toBeCloseTo(38.4, 9);
    expect(length.colourExact).toBe(true);
  });

  it("falls back to the clip's own period when the colour cycle will not fit a Short", () => {
    const length = shortLength({ duration: 1, nextPaths: cyclesOfLengths([500]) }, 30);
    expect(length).toEqual({ loops: 30, unitSeconds: 1, seconds: 30, colourExact: false });
  });
});

describe("the frame grid a catalogue export is written on", () => {
  it("gives a whole number of frames per cycle, moving the frame rate to fit", () => {
    // 423: a 1.5067 s cycle is 90.4 frames at 60 fps, so 90 frames at 59.733 fps.
    const { loops, unitSeconds } = shortLength({ duration: 1.5067, nextPaths: [0, 1, 2] }, 30);
    const frame = shortFrame({ loops, unitSeconds });
    expect(frame.framesPerCycle).toBe(90);
    expect(frame.frameCount).toBe(1800);
    expect(frame.frameRate).toBeCloseTo(59.7333, 3);
    // The file is then an exact whole number of cycles, which is what a player repeats.
    expect(frame.frameCount / frame.frameRate).toBeCloseTo(loops * unitSeconds, 9);
  });

  it("leaves a cycle that already fits the grid at the nominal rate", () => {
    // The 24-prop passing pattern: a 9.6 s cycle is exactly 576 frames.
    const { loops, unitSeconds } = shortLength({ duration: 0.4, nextPaths: cyclesOfLengths([24]) }, 30);
    const frame = shortFrame({ loops, unitSeconds });
    expect(frame.framesPerCycle).toBe(576);
    expect(frame.frameRate).toBeCloseTo(60, 9);
    expect(frame.frameCount).toBe(2304);
  });
});

describe("a 30 s export of a real pattern", () => {
  // 423 (three balls, one path each), "12 people but 6 dont know how to juggle" (24 props that
  // each hand their path round, so the colours need 24 periods to come back) and "12 people".
  it.each(["106579a1647b709c", "b9058ce6dae73282", "bcbd087dad2f1d74"])(
    "%s ends on the frame it started from, colours included",
    id => {
      const clip = load(id);
      const { seconds, colourExact } = shortLength(clip, 30);
      expect(colourExact).toBe(true);
      expect(seconds).toBeGreaterThanOrEqual(30);
      const first = sampleImportedMotion(clip, 0);
      const last = sampleImportedMotion(clip, seconds);
      // Props are indexed by physical prop, so a prop in the same place means the same
      // colour is in the same place.
      first.props.forEach((prop, index) => {
        expect(last.props[index].position.distanceTo(prop.position)).toBeLessThan(1e-6);
      });
      first.hands.forEach((hand, index) => expect(last.hands[index].distanceTo(hand)).toBeLessThan(1e-6));

      // And the movement alone is not enough to come round: cut on one period and the
      // colours are still handed round, which is the swap this rule exists to avoid.
      const { seconds: colourSeconds } = { seconds };
      const movementOnly = Math.ceil(30 / clip.duration) * clip.duration;
      if (movementOnly < colourSeconds) {
        const movement = sampleImportedMotion(clip, movementOnly);
        const moved = movement.props.some((prop, index) =>
          prop.position.distanceTo(first.props[index].position) > 0.05);
        expect(moved).toBe(true);
      }
    },
  );
});

