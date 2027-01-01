import { describe, expect, it } from "vitest";
import {
  AdaptiveResolution,
  ADAPTIVE_START_PIXEL_RATIO,
  cappedDevicePixelRatio,
  isApplePlatform,
  MAX_ADAPTIVE_PIXEL_RATIO,
  MAX_RENDER_PIXELS,
  safeRenderPixelRatio,
  shadowBlurTexels,
} from "../src/scene/renderSizing";

describe("safeRenderPixelRatio", () => {
  it("keeps normal high-DPI windows crisp", () => {
    expect(safeRenderPixelRatio(1280, 720, 2)).toBe(2);
  });

  it("caps maximized high-DPI framebuffers to the GPU pixel budget", () => {
    const ratio = safeRenderPixelRatio(3840, 2160, 2);
    expect(ratio).toBeLessThan(1);
    expect(3840 * 2160 * ratio ** 2).toBeCloseTo(MAX_RENDER_PIXELS, 4);
  });

  it("handles invalid device pixel ratios safely", () => {
    expect(safeRenderPixelRatio(1920, 1080, 0)).toBe(1);
  });
});

/** The user agents the cap has to read, as each browser reports them. */
const MAC_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const IPHONE_AGENT = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1";
const WINDOWS_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const LINUX_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

describe("cappedDevicePixelRatio", () => {
  it("holds a Mac at 1.5 whatever its display asks for", () => {
    expect(cappedDevicePixelRatio(2, MAC_AGENT)).toBe(1.5);
    expect(cappedDevicePixelRatio(3, MAC_AGENT)).toBe(1.5);
  });

  it("holds an iPhone at 1.5 as well", () => {
    expect(cappedDevicePixelRatio(3, IPHONE_AGENT)).toBe(1.5);
  });

  it("leaves other platforms at their own ratio, right up to 2", () => {
    expect(cappedDevicePixelRatio(2, WINDOWS_AGENT)).toBe(2);
    expect(cappedDevicePixelRatio(1, WINDOWS_AGENT)).toBe(1);
  });

  it("only ever lowers a ratio, and treats an unusable one as 1", () => {
    expect(cappedDevicePixelRatio(1, MAC_AGENT)).toBe(1);
    expect(cappedDevicePixelRatio(0, MAC_AGENT)).toBe(1);
    expect(cappedDevicePixelRatio(Number.NaN, WINDOWS_AGENT)).toBe(1);
  });

  it("reads Apple hardware from the user agent and nothing else", () => {
    expect(isApplePlatform(MAC_AGENT)).toBe(true);
    expect(isApplePlatform(IPHONE_AGENT)).toBe(true);
    expect(isApplePlatform(WINDOWS_AGENT)).toBe(false);
    expect(isApplePlatform(LINUX_AGENT)).toBe(false);
  });
});

describe("AdaptiveResolution", () => {
  /** A phone: the frame rate and main-thread busy share at a given ratio and time (ms). */
  type Phone = (ratio: number, t: number) => [fps: number, busy: number];
  /** A GPU that is the limit: a fixed cost a frame plus a cost per pixel, in ms, the main thread waiting. */
  const gpuBound = (fixed: number, perPixel: number): Phone =>
    ratio => [Math.min(60, 1000 / (fixed + perPixel * ratio * ratio)), 0.5];
  const fast: Phone = () => [60, 0.5];

  /** Feeds a reading every 500 ms, as the HUD does, each up to 2% off, and returns every change of ratio. */
  function run(
    adaptive: AdaptiveResolution, phone: Phone, from: number, to: number, loading: (t: number) => boolean = () => false,
  ): { at: number; ratio: number }[] {
    const changes: { at: number; ratio: number }[] = [];
    for (let t = from + 500; t <= to; t += 500) {
      const before = adaptive.ratio;
      const [fps, busy] = phone(before, t);
      adaptive.update(Math.min(60, fps * (1 + 0.02 * Math.sin(t))), busy, t, 60, loading(t));
      if (adaptive.ratio !== before) changes.push({ at: t, ratio: adaptive.ratio });
    }
    return changes;
  }

  it.each<[string, Phone, number, number]>([
    ["a fast phone", fast, 1.5, 1.5],
    ["a CPU-bound phone at 48 fps", () => [48, 0.93], 1.5, 1.5],
    ["a CPU-bound phone at 20 fps", () => [20, 0.97], 1.5, 1.5],
    ["a phone as slow at any ratio", () => [40, 0.5], 1.25, 1.25],
    ["a GPU that manages 1.4", gpuBound(0, 16.7 / 1.4 ** 2), 1.3, 1.45],
    ["a GPU that manages 1", gpuBound(0, 16.7), 0.9, 1.05],
    ["a GPU with a large fixed cost", gpuBound(12, 10), 0.6, 0.75],
    ["a GPU slow even at the floor", gpuBound(0, 200), 0.6, 0.6],
  ])("settles within 10 seconds and does not oscillate: %s", (_name, phone, low, high) => {
    const adaptive = new AdaptiveResolution();
    const changes = run(adaptive, phone, 0, 10_000);
    expect(adaptive.settled).toBe(true);
    expect(adaptive.ratio).toBeGreaterThanOrEqual(low);
    expect(adaptive.ratio).toBeLessThanOrEqual(high);
    expect(changes.length).toBeLessThanOrEqual(5);
    const found = adaptive.ratio;
    // Below the ceiling it is tried again at 20 s, then 80 s, then 5 minutes: out and back each time.
    expect(run(adaptive, phone, 10_000, 130_000).length).toBeLessThanOrEqual(4);
    expect(adaptive.ratio).toBe(found);
  });

  it("reaches the ceiling within 5 seconds on a fast phone, and stays", () => {
    const adaptive = new AdaptiveResolution();
    expect(run(adaptive, fast, 0, 5_000).map(change => change.ratio)).toEqual([MAX_ADAPTIVE_PIXEL_RATIO]);
    expect(run(adaptive, fast, 5_000, 300_000)).toEqual([]);
  });

  it("does not take the warm-up after a load for a slow phone", () => {
    // An A52s takes about 2 seconds after loading the gym to reach 60 fps.
    const adaptive = new AdaptiveResolution();
    const changes = run(adaptive, (_ratio, t) => t <= 2_500 ? [25 + t / 100, 0.6] : [60, 0.5], 0, 8_000);
    expect(changes.map(change => change.ratio)).toEqual([MAX_ADAPTIVE_PIXEL_RATIO]);
    expect(adaptive.settled).toBe(true);
  });

  it("holds the ratio through a dip of 2 seconds", () => {
    const adaptive = new AdaptiveResolution();
    const changes = run(adaptive, (_ratio, t) => t > 20_000 && t <= 22_000 ? [25, 0.5] : [60, 0.5], 0, 60_000);
    expect(changes).toHaveLength(1);
    expect(adaptive.ratio).toBe(1.5);
  });

  it("lowers the ratio for a lasting slowdown, and comes back after it", () => {
    const adaptive = new AdaptiveResolution();
    const hot = gpuBound(0, 16.7);
    const phone: Phone = (ratio, t) => t > 20_000 && t <= 30_000 ? hot(ratio, t) : [60, 0.5];
    run(adaptive, phone, 0, 30_000);
    expect(adaptive.ratio).toBeLessThanOrEqual(1.05);
    run(adaptive, phone, 30_000, 60_000);
    expect(adaptive.ratio).toBe(1.5);
  });

  it("ignores slow readings while locations load, but not ones that keep up", () => {
    const adaptive = new AdaptiveResolution();
    // Every third reading slow, as on an A52s while the other locations are built.
    const phone: Phone = (_ratio, t) => t % 1500 === 0 ? [20, 0.5] : [60, 0.5];
    run(adaptive, () => [20, 0.5], 0, 10_000, () => true);
    expect(adaptive.ratio).toBe(ADAPTIVE_START_PIXEL_RATIO);
    run(adaptive, fast, 10_000, 15_000, () => true);
    expect(adaptive.ratio).toBe(1.5);
    expect(run(adaptive, phone, 15_000, 60_000, () => true)).toEqual([]);
    expect(adaptive.struggling).toBe(false);
  });

  it("finds the ceiling again within 10 seconds of a change to a lighter scene", () => {
    const adaptive = new AdaptiveResolution();
    run(adaptive, gpuBound(0, 16.7), 0, 15_000);
    expect(adaptive.ratio).toBeLessThan(1.1);
    adaptive.restart();
    run(adaptive, fast, 15_000, 25_000);
    expect(adaptive.ratio).toBe(1.5);
    expect(adaptive.settled).toBe(true);
  });

  it.each<[string, Phone, boolean]>([
    ["a fast phone", fast, false],
    ["a sharp picture at 45 fps", () => [45, 0.93], false],
    ["a picture that has to be blurred", gpuBound(0, 30), true],
    ["a frame rate too low at any ratio", () => [15, 0.97], true],
  ])("says whether the phone is struggling: %s", (_name, phone, struggling) => {
    const adaptive = new AdaptiveResolution();
    run(adaptive, phone, 0, 15_000);
    expect(adaptive.struggling).toBe(struggling);
  });

  it("does not call a brief dip struggling", () => {
    const adaptive = new AdaptiveResolution();
    run(adaptive, (_ratio, t) => t > 20_000 ? [15, 0.5] : [60, 0.5], 0, 22_000);
    expect(adaptive.struggling).toBe(false);
  });
});

it("never blurs a shadow by more than an arm's width, however large the ground its map covers", () => {
  // The lawn's map covers 68 m, trees and all, at full resolution and at a phone's.
  for (const width of [8, 14, 22, 38, 50, 68]) {
    for (const pixels of [4096, 1024]) {
      const metres = shadowBlurTexels(width, pixels) * width / pixels;
      expect(metres, `${width} m in ${pixels}`).toBeLessThan(0.08);
      expect(shadowBlurTexels(width, pixels)).toBeGreaterThanOrEqual(1);
    }
  }
  expect(shadowBlurTexels(68, 4096) * 68 / 4096).toBeCloseTo(0.02, 5);
});
