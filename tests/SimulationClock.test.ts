import { describe, expect, it } from "vitest";
import { SimulationClock } from "../src/simulation/SimulationClock";

describe("SimulationClock frame stepping", () => {
  it("advances exactly one 60 fps frame while paused", () => {
    const clock = new SimulationClock();
    clock.tempo = 120;
    clock.speed = 1.5;
    clock.toggle();

    expect(clock.stepFrame()).toBeCloseTo(0.05);
    expect(clock.stepFrame()).toBeCloseTo(0.10);
    expect(clock.playing).toBe(false);
  });

  it("does not frame-step during playback", () => {
    const clock = new SimulationClock();
    clock.beat = 2;

    expect(clock.stepFrame()).toBe(2);
  });
});
