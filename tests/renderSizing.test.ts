import { describe, expect, it } from "vitest";
import {
  AdaptiveResolution,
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
  /** A frame-rate model: the frame rate and main-thread busy share at a given ratio. */
  type Model = (ratio: number) => [fps: number, busy: number];
  /**
   * Feeds a reading every 500 ms, as the HUD does, from `start` for `ms`, from the model at the
   * ratio in force. Returns when it stopped.
   */
  function run(adaptive: AdaptiveResolution, model: Model, start: number, ms: number): number {
    for (let t = start; t < start + ms; t += 500) {
      const [fps, busy] = model(adaptive.ratio);
      adaptive.update(fps, busy, t, 60);
    }
    return start + ms;
  }
  /** A GPU that is the limit: the frame time grows with the pixels, the main thread waits. */
  const gpuBound = (costAtRatio1: number): Model => ratio => [Math.min(60, 1000 / (costAtRatio1 * ratio * ratio)), 0.5];

  it("steps down after two slow readings, not one", () => {
    const adaptive = new AdaptiveResolution(1.25);
    expect(adaptive.update(30, 0.5, 10_000, 60)).toBe(1.25);
    expect(adaptive.update(30, 0.5, 10_500, 60)).toBeCloseTo(1.05);
  });

  it("does not drop resolution for a single hitch", () => {
    const adaptive = new AdaptiveResolution(1.25);
    adaptive.update(30, 0.5, 10_000, 60);
    adaptive.update(60, 0.5, 10_500, 60);
    adaptive.update(30, 0.5, 11_000, 60);
    expect(adaptive.ratio).toBe(1.25);
  });

  it("does not drop resolution while the main thread is what is slow", () => {
    const adaptive = new AdaptiveResolution(1.25);
    adaptive.update(30, 0.95, 10_000, 60);
    adaptive.update(30, 0.95, 10_500, 60);
    adaptive.update(30, 0.95, 11_000, 60);
    expect(adaptive.ratio).toBe(1.25);
  });

  it("lowers the ratio until a GPU-bound frame keeps up", () => {
    const model = gpuBound(36); // 28 fps at ratio 1
    const adaptive = new AdaptiveResolution(1.25, 0.6, 2);
    run(adaptive, model, 10_000, 60_000);
    expect(model(adaptive.ratio)[0]).toBeGreaterThanOrEqual(60 * AdaptiveResolution.SLOW_SHARE);
    expect(adaptive.ratio).toBeLessThan(0.8);
  });

  it("never goes below its floor", () => {
    const adaptive = new AdaptiveResolution(1.25, 0.6);
    run(adaptive, gpuBound(200), 10_000, 60_000);
    expect(adaptive.ratio).toBe(0.6);
  });

  it("climbs while the frame keeps up, and stops at its ceiling", () => {
    const adaptive = new AdaptiveResolution(1.25, 0.6, 2);
    run(adaptive, () => [60, 0.5], 10_000, 120_000);
    expect(adaptive.ratio).toBe(2);
  });

  it("caps the default phone ceiling at 1.5 to limit heat", () => {
    const adaptive = new AdaptiveResolution();
    run(adaptive, () => [60, 0.5], 10_000, 120_000);
    expect(adaptive.ratio).toBe(MAX_ADAPTIVE_PIXEL_RATIO);
  });

  it("stays sharp when the script holds the frame back whatever the ratio", () => {
    const adaptive = new AdaptiveResolution(1.25, 0.6, 2);
    run(adaptive, () => [45, 0.93], 10_000, 60_000);
    expect(adaptive.ratio).toBe(2);
  });

  it("climbs a script-bound frame only as far as costs a little, in all", () => {
    // The script holds it at 52; past about 1.65 the pixels cost frames as well.
    const model: Model = ratio => [Math.min(52, 140 / (ratio * ratio)), 0.93];
    const adaptive = new AdaptiveResolution(1.25, 0.6, 2);
    run(adaptive, model, 10_000, 120_000);
    expect(model(adaptive.ratio)[0]).toBeGreaterThanOrEqual(52 * AdaptiveResolution.HURT);
    expect(adaptive.ratio).toBeGreaterThanOrEqual(1.5);
  });

  it("waits out the resize before reading the frame rate again", () => {
    const adaptive = new AdaptiveResolution(1.25);
    adaptive.update(30, 0.5, 10_000, 60);
    adaptive.update(30, 0.5, 10_500, 60);
    const after = adaptive.ratio;
    adaptive.update(10, 0.5, 11_000, 60);
    adaptive.update(10, 0.5, 11_400, 60);
    expect(adaptive.ratio).toBe(after);
  });

  it("undoes a step up that proves too slow and holds the ratio a while", () => {
    const model: Model = ratio => [ratio > 1.05 ? 45 : 60, 0.5];
    const adaptive = new AdaptiveResolution(1, 0.6, 2);
    const t = run(adaptive, model, 10_000, 6_000);
    expect(adaptive.ratio).toBe(1);
    const seen: number[] = [];
    for (let at = t; at < t + AdaptiveResolution.HOLD_MS - 6_000; at += 500) {
      const [fps, busy] = model(adaptive.ratio);
      adaptive.update(fps, busy, at, 60);
      seen.push(adaptive.ratio);
    }
    expect(seen.every(ratio => ratio === 1)).toBe(true);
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
