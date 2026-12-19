import { describe, expect, it } from "vitest";
import { blinkAmount } from "../src/scene/ProceduralJuggler";

describe("idle motion", () => {
  it("blinks at irregular but repeatable intervals", () => {
    const starts: number[] = [];
    let closed = false;
    for (let beat = 0; beat < 400; beat += 0.01) {
      const amount = blinkAmount(beat);
      expect(amount).toBeGreaterThanOrEqual(0);
      expect(amount).toBeLessThanOrEqual(1);
      if (amount > 0.5 && !closed) starts.push(beat);
      closed = amount > 0.5;
      expect(blinkAmount(beat)).toBe(amount);
    }
    // Roughly one blink per nine beats on average...
    expect(starts.length).toBeGreaterThan(35);
    expect(starts.length).toBeLessThan(55);
    // ...but not on a fixed period.
    const gaps = starts.slice(1).map((start, index) => start - starts[index]);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeGreaterThan(5);
  });
});
