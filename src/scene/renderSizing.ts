export const MAX_RENDER_PIXELS = 6_000_000;

/** The most of a window's own ratio a frame is drawn at, on hardware that has the headroom. */
export const MAX_DEVICE_PIXEL_RATIO = 2;

/**
 * Apple displays ask for 2 and up. That is more than this scene needs on the machines that
 * carry them, so an Apple browser is held at 1.5 and keeps the frame rate instead.
 */
export const MAX_APPLE_DEVICE_PIXEL_RATIO = 1.5;

/** Whether the browser is on Apple hardware, from the user agent it reports. */
export function isApplePlatform(userAgent: string): boolean {
  return /iPhone|iPad|iPod|Macintosh|Mac OS X/.test(userAgent);
}

/**
 * The ratio a window asks for. A display's own ratio is only ever lowered, never raised:
 * Apple hardware to 1.5, everything else to 2. An unusable ratio is treated as 1.
 */
export function cappedDevicePixelRatio(devicePixelRatio: number, userAgent: string): number {
  const cap = isApplePlatform(userAgent) ? MAX_APPLE_DEVICE_PIXEL_RATIO : MAX_DEVICE_PIXEL_RATIO;
  return Math.min(Math.max(devicePixelRatio || 1, 1), cap);
}

/**
 * Width of the 3D path lines in CSS pixels. WebGL ignores
 * `LineBasicMaterial.linewidth` and draws a single device pixel instead, so
 * paths are drawn with `Line2`, whose width is in CSS pixels.
 */
export const PATH_LINE_WIDTH_PIXELS = 2;

/**
 * Caps the WebGL backing buffer while preserving CSS-pixel layout. Large,
 * high-DPI windows can otherwise exceed common GPU framebuffer limits.
 */
export function safeRenderPixelRatio(
  width: number,
  height: number,
  devicePixelRatio: number,
): number {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const requested = Math.min(Math.max(devicePixelRatio || 1, 1), MAX_DEVICE_PIXEL_RATIO);
  const budgetRatio = Math.sqrt(MAX_RENDER_PIXELS / (safeWidth * safeHeight));
  return Math.max(0.25, Math.min(requested, budgetRatio));
}

/** The lowest ratio adaptive resolution drops to: soft, but still readable on a phone. */
export const MIN_ADAPTIVE_PIXEL_RATIO = 0.6;

/**
 * The highest ratio adaptive resolution climbs to on a phone or tablet. Higher ratios
 * look almost identical on a phone screen while shading up to 78% more pixels and heating
 * flagship SoCs rapidly.
 */
export const MAX_ADAPTIVE_PIXEL_RATIO = 1.5;

/**
 * Where adaptive resolution starts: low enough that a phone that cannot hold the ceiling does
 * not stutter through the launch, and one step from the ceiling for one that can.
 */
export const ADAPTIVE_START_PIXEL_RATIO = 1.25;

/**
 * Finds the highest ratio, up to a ceiling, that the GPU can draw at the target frame rate, and
 * then holds it. It is fed the measured frame rate a few times a second, with the share of that
 * time the main loop kept the main thread busy, and answers with the ratio cap to draw at.
 *
 * It tries the ceiling first. If that is too slow, the ratio that fits is worked out from the
 * frame times so far, since a GPU-bound frame costs a fixed part plus a part per pixel. Once
 * settled it moves only after several slow readings in a row, and tries the ceiling again later,
 * less often each time it fails.
 *
 * Fewer pixels only help a frame the GPU holds back. When the main thread is busy nearly all the
 * time, or a lower ratio gains next to nothing, the picture stays sharp (on an A52s the sports
 * hall once drew at 52 fps at ratio 0.6 and 45 at 2).
 */
export class AdaptiveResolution {
  /** Below this share of the target, the frame is too slow. */
  static readonly SLOW_SHARE = 0.92;
  /** At or above this share of the time busy, the main thread, not the GPU, holds the frame back. */
  static readonly SCRIPT_BOUND_SHARE = 0.85;
  /** A lower ratio is worth its blur if the frame time falls by this share of the fall in pixels. */
  static readonly WORTHWHILE_GAIN = 0.25;
  /** While script-bound, a higher ratio must keep at least this share of the frame rate. */
  static readonly HURT = 0.9;
  /** Readings skipped after a change of ratio, which still carry the resize. */
  static readonly SKIP_AFTER_CHANGE = 1;
  /** Readings skipped after a change of scene, which carry its loading and shader compiling. */
  static readonly SKIP_AFTER_RESTART = 2;
  /** After that, how many more slow readings are put down to warming up, until one keeps up. */
  static readonly WARM_UP_READINGS = 4;
  /** How many readings a ratio is judged on, and the most when they disagree. */
  static readonly READINGS = 2;
  static readonly MAX_READINGS = 4;
  /** How many slow readings in a row move a settled ratio, so a brief dip does not. */
  static readonly SLOW_READINGS = 6;
  /** How long after settling below the ceiling it is tried again; each failure makes it four times longer. */
  static readonly RETRY_MS = 20_000;
  /** Settled below this ratio, or this frame rate, the phone is struggling with the scene. */
  static readonly STRUGGLING_RATIO = 1;
  static readonly STRUGGLING_FPS = 24;

  /** Whether the ratio has been found and is being held. */
  settled = false;
  private skip = AdaptiveResolution.SKIP_AFTER_RESTART;
  private warmUp = AdaptiveResolution.WARM_UP_READINGS;
  private readings: { fps: number; busyShare: number }[] = [];
  /** The ratio tried before this one in the same search, and the frame rate it gave. */
  private previous: { ratio: number; fps: number } | undefined;
  /** The ceiling has been found too slow, so the search only goes down. */
  private ceilingFailed = false;
  /** The ratio to go back to if trying the ceiling again fails. */
  private retryFrom: number | undefined;
  private retryAt = Infinity;
  private retryDelay = AdaptiveResolution.RETRY_MS;
  /** Settled at a ratio that a lower one did not improve on, so a slow frame is no reason to move. */
  private pixelsDoNotHelp = false;
  private slowReadings = 0;
  private strugglingReadings = 0;

  constructor(
    public ratio = ADAPTIVE_START_PIXEL_RATIO,
    private readonly min = MIN_ADAPTIVE_PIXEL_RATIO,
    private readonly max = MAX_ADAPTIVE_PIXEL_RATIO,
  ) {}

  /** Whether the phone has been too slow for the scene for several readings, at the best ratio found. */
  get struggling(): boolean {
    return this.strugglingReadings >= AdaptiveResolution.SLOW_READINGS;
  }

  /** Searches again, for a new pattern or location. */
  restart(): void {
    this.retryDelay = AdaptiveResolution.RETRY_MS;
    this.search();
    this.skip = AdaptiveResolution.SKIP_AFTER_RESTART;
    this.warmUp = AdaptiveResolution.WARM_UP_READINGS;
  }

  /**
   * Takes one reading at `now` (ms): the frame rate, and the share of the time the main loop
   * kept the main thread busy. While `loading`, a slow reading says nothing about the scene, so
   * only one that keeps up counts. Returns the ratio cap to draw at.
   */
  update(fps: number, busyShare: number, now: number, targetFps: number, loading = false): number {
    if (loading && this.isSlow(fps, targetFps)) {
      this.readings = [];
      this.slowReadings = 0;
      this.skip = Math.max(this.skip, 1);
      return this.ratio;
    }
    if (this.skip > 0) {
      this.skip -= 1;
      return this.ratio;
    }
    if (this.warmUp > 0) {
      const warmingUp = this.isSlow(fps, targetFps);
      this.warmUp = warmingUp ? this.warmUp - 1 : 0;
      if (warmingUp) return this.ratio;
    }
    this.readings.push({ fps, busyShare });
    if (this.settled) this.hold(now, targetFps, loading);
    else if (this.readings.length >= AdaptiveResolution.READINGS) this.judge(now, targetFps);
    return this.ratio;
  }

  /** Judges the ratio being tried, and settles on it or tries the next. */
  private judge(now: number, targetFps: number): void {
    const { fps, busyShare } = this.average();
    const mixed = this.isSlow(fps, targetFps) && this.readings.some(reading => !this.isSlow(reading.fps, targetFps));
    if (mixed && this.readings.length < AdaptiveResolution.MAX_READINGS) return;
    const { previous, ratio } = this;
    const scriptBound = busyShare >= AdaptiveResolution.SCRIPT_BOUND_SHARE;
    const climbed = previous !== undefined && previous.ratio < ratio;

    if (!this.isSlow(fps, targetFps) || (scriptBound && !(climbed && fps < previous.fps * AdaptiveResolution.HURT))) {
      if (ratio >= this.max || this.ceilingFailed) return this.settle(now);
      return this.tryRatio(this.max, fps);
    }
    this.ceilingFailed = true;
    if (this.retryFrom !== undefined) {
      this.retryDelay *= 4;
      this.ratio = this.retryFrom;
      this.skip = AdaptiveResolution.SKIP_AFTER_CHANGE;
      return this.settle(now);
    }
    this.pixelsDoNotHelp = previous !== undefined && !climbed && !this.pixelsHelped(previous, fps);
    if (previous && (this.pixelsDoNotHelp || scriptBound)) {
      this.ratio = previous.ratio;
      this.skip = AdaptiveResolution.SKIP_AFTER_CHANGE;
      return this.settle(now);
    }
    if (ratio <= this.min) return this.settle(now);
    this.tryRatio(Math.max(this.min, this.fittingRatio(fps, targetFps)), fps);
  }

  /** Keeps a settled ratio, until it has been too slow for a while or the ceiling is due another try. */
  private hold(now: number, targetFps: number, loading: boolean): void {
    const { fps, busyShare } = this.readings.at(-1)!;
    this.readings = this.readings.slice(-AdaptiveResolution.READINGS);
    const struggling = fps < AdaptiveResolution.STRUGGLING_FPS || this.ratio < AdaptiveResolution.STRUGGLING_RATIO;
    this.strugglingReadings = struggling ? this.strugglingReadings + 1 : 0;

    const slow = this.isSlow(fps, targetFps);
    const pixelsMayHelp = busyShare < AdaptiveResolution.SCRIPT_BOUND_SHARE && this.ratio > this.min;
    this.slowReadings = slow && pixelsMayHelp && !this.pixelsDoNotHelp ? this.slowReadings + 1 : 0;
    if (this.slowReadings >= AdaptiveResolution.SLOW_READINGS) {
      const readings = this.readings;
      this.search();
      this.ceilingFailed = true;
      this.readings = readings;
      this.judge(now, targetFps);
    } else if (!slow && !loading && now >= this.retryAt) {
      const from = this.ratio;
      this.search();
      this.retryFrom = from;
      this.tryRatio(this.max, fps);
    }
  }

  private search(): void {
    this.settled = false;
    this.pixelsDoNotHelp = false;
    this.readings = [];
    this.previous = undefined;
    this.ceilingFailed = false;
    this.retryFrom = undefined;
    this.slowReadings = 0;
    this.strugglingReadings = 0;
  }

  private settle(now: number): void {
    this.settled = true;
    this.readings = [];
    this.retryAt = this.ratio < this.max ? now + this.retryDelay : Infinity;
  }

  private tryRatio(ratio: number, fps: number): void {
    this.previous = { ratio: this.ratio, fps };
    this.ratio = ratio;
    this.readings = [];
    this.skip = AdaptiveResolution.SKIP_AFTER_CHANGE;
  }

  /** Whether going down from `previous` shortened the frame about as much as fewer pixels should. */
  private pixelsHelped(previous: { ratio: number; fps: number }, fps: number): boolean {
    const timeSaved = 1 - previous.fps / fps;
    const pixelsSaved = 1 - (this.ratio / previous.ratio) ** 2;
    return timeSaved >= pixelsSaved * AdaptiveResolution.WORTHWHILE_GAIN;
  }

  /** The ratio at which the frame should just keep up, always at least a step below this one. */
  private fittingRatio(fps: number, targetFps: number): number {
    const time = 1000 / fps;
    const targetTime = 1000 / targetFps;
    let squared = this.ratio ** 2 * targetTime / time;
    // Two slow frame times tell the cost of a pixel from the cost every frame has.
    if (this.previous && this.isSlow(this.previous.fps, targetFps)) {
      const perPixel = (1000 / this.previous.fps - time) / (this.previous.ratio ** 2 - this.ratio ** 2);
      if (perPixel > 0) squared = this.ratio ** 2 - (time - targetTime) / perPixel;
    }
    return roundRatioDown(Math.min(this.ratio - RATIO_STEP, Math.sqrt(Math.max(0, squared))));
  }

  private isSlow(fps: number, targetFps: number): boolean {
    return fps < targetFps * AdaptiveResolution.SLOW_SHARE;
  }

  private average(): { fps: number; busyShare: number } {
    const mean = (values: number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
    return { fps: mean(this.readings.map(r => r.fps)), busyShare: mean(this.readings.map(r => r.busyShare)) };
  }
}

/** Ratios move in steps, so the canvas is not resized for a change nobody can see. */
const RATIO_STEP = 0.05;

function roundRatioDown(ratio: number): number {
  return Math.floor(ratio * 20 + 1e-6) / 20;
}

/**
 * How far a shadow's edge is blurred, in texels of its map: about 2 cm on the ground, as in
 * sunlight, whatever the map covers. Set in texels alone, a map covering a whole lawn blurred
 * by more than a person's width, and the shadow vanished. At least one texel, which hides the
 * squares, and at most three, past which the few samples show as grain.
 */
export function shadowBlurTexels(widthMetres: number, pixels: number): number {
  return Math.min(3, Math.max(1, 0.02 * pixels / widthMetres));
}
