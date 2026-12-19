import { describe, expect, it } from "vitest";
import {
  renderDrum,
  renderReverbImpulse,
  type DrumKind,
} from "../src/audio/musicSamples";

const SR = 48000;
const DRUMS: DrumKind[] = [
  "kick", "snare", "snare-ghost", "hat", "hat-pedal", "open-hat", "crash", "crash-choke", "splash", "ride",
  "tom-hi", "tom-mid", "tom-floor",
];

function check(data: Float32Array) {
  let peak = 0;
  let finite = true;
  for (const value of data) {
    if (!Number.isFinite(value)) finite = false;
    peak = Math.max(peak, Math.abs(value));
  }
  expect(finite).toBe(true);
  expect(peak).toBeGreaterThan(0.3);
  expect(peak).toBeLessThanOrEqual(1);
  // Every sample fades to silence rather than clicking off.
  expect(Math.abs(data[data.length - 1])).toBeLessThan(1e-3);
}

describe("music samples", () => {
  it.each(DRUMS)("%s renders a clean, repeatable fallback hit", kind => {
    const data = renderDrum(kind, SR, 1);
    check(data);
    expect(data).toEqual(renderDrum(kind, SR, 1));
  });

  it("gives round-robin takes of the same drum slightly different samples", () => {
    expect(renderDrum("hat", SR, 1)).not.toEqual(renderDrum("hat", SR, 2));
  });

  it("makes a decaying stereo drum room reverb tail", () => {
    const [left, right] = renderReverbImpulse(SR, 0.95, 0.58, 0.014, 17);
    expect(left).not.toEqual(right);
    const energy = (data: Float32Array, from: number, to: number) => data.subarray(from, to).reduce((sum, v) => sum + v * v, 0);
    expect(energy(left, 0, Math.floor(SR * 0.25))).toBeGreaterThan(energy(left, Math.floor(SR * 0.7), Math.floor(SR * 0.95)) * 15);
    expect(left.subarray(0, Math.floor(SR * 0.014)).every(v => v === 0)).toBe(true);
  });
});
