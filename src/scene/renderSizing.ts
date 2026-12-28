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
 * Where adaptive resolution starts. Phones ask for 2.5 to 3, and at 2 an A52s draws the lawn
 * at 15 fps; starting low and climbing avoids several seconds of stutter at launch.
 */
export const ADAPTIVE_START_PIXEL_RATIO = 1.25;

/**
 * Holds the frame rate on a GPU that cannot fill the whole screen at full resolution, by
 * changing the ratio the stage is drawn at, and keeps the ratio as high as the frame rate
 * allows. It is fed the measured frame rate a few times a second, with the share of that time
 * the main loop kept the main thread busy, and answers with the ratio cap to draw at.
 *
 * Fewer pixels only help a frame the GPU holds back. When the main thread is busy nearly all
 * the time, the script and the draw calls are what limit the frame, and a blurrier picture buys
 * little (on an A52s the sports hall draws at 52 fps at ratio 0.6 and 45 at 2), so then it
 * does not step down, and instead tries more pixels as long as they cost no more than a little.
 *
 * Steps up are trials: tried after a few steady seconds and undone if the frame turns out
 * slower than the bar, after which stepping up waits a while instead of bouncing.
 */
export class AdaptiveResolution {
  /** Below this share of the target, the frame is too slow. */
  static readonly SLOW_SHARE = 0.92;
  /** At or above this share of the target, the frame is keeping up. */
  static readonly KEEPING_UP_SHARE = 0.97;
  /** At or above this share of the time busy, the main thread, not the GPU, holds the frame back. */
  static readonly SCRIPT_BOUND_SHARE = 0.85;
  static readonly STEP_DOWN = 0.85;
  static readonly STEP_UP = 1.1;
  /** How long the frame rate must hold steady before trying a higher ratio. */
  static readonly STEP_UP_AFTER_MS = 3000;
  /** Readings this soon after a change still carry the resize, so they are skipped. */
  static readonly SETTLE_MS = 1000;
  /** How many settled readings a trial step up is judged on. */
  static readonly TRIAL_READINGS = 2;
  /** While script-bound, a step up may cost the frame rate this share at most. */
  static readonly HURT = 0.95;
  /** How long a step up that was undone keeps the ratio from trying again. */
  static readonly HOLD_MS = 30000;

  private readonly recent: number[] = [];
  private steadySince: number | undefined;
  private lastChangeAt = -Infinity;
  private stepUpBlockedUntil = -Infinity;
  private trial: { from: number; bar: number; readings: number[] } | undefined;
  /**
   * The best frame rate seen while script-bound: the bar more pixels are held to, fixed rather
   * than the step before, so a run of steps that each cost a little cannot add up to a lot.
   */
  private scriptBoundFps = 0;

  constructor(
    public ratio = ADAPTIVE_START_PIXEL_RATIO,
    private readonly min = MIN_ADAPTIVE_PIXEL_RATIO,
    private readonly max = MAX_ADAPTIVE_PIXEL_RATIO,
  ) {}

  /**
   * Takes one reading at `now` (ms): the frame rate, and the share of the time the main loop
   * kept the main thread busy. Returns the ratio cap to draw at.
   */
  update(fps: number, busyShare: number, now: number, targetFps: number): number {
    if (now - this.lastChangeAt < AdaptiveResolution.SETTLE_MS) return this.ratio;
    if (this.trial) return this.judgeTrial(fps, now);

    this.recent.push(fps);
    if (this.recent.length > 2) this.recent.shift();
    const average = this.recent.reduce((sum, value) => sum + value, 0) / this.recent.length;
    const scriptBound = busyShare >= AdaptiveResolution.SCRIPT_BOUND_SHARE;
    this.scriptBoundFps = scriptBound ? Math.max(this.scriptBoundFps, average) : 0;

    const slow = (value: number): boolean => value < targetFps * AdaptiveResolution.SLOW_SHARE;
    if (slow(fps) && !scriptBound) {
      this.steadySince = undefined;
      // Two slow readings in a row, so one hitch (a garbage collection, a texture upload)
      // does not cost resolution.
      if (this.recent.length < 2 || !this.recent.every(slow) || this.ratio <= this.min) return this.ratio;
      return this.change(Math.max(this.min, roundRatio(this.ratio * AdaptiveResolution.STEP_DOWN)), now);
    }

    if (!scriptBound && fps < targetFps * AdaptiveResolution.KEEPING_UP_SHARE) {
      this.steadySince = undefined;
      return this.ratio;
    }
    this.steadySince ??= now;
    if (
      now - this.steadySince < AdaptiveResolution.STEP_UP_AFTER_MS ||
      now < this.stepUpBlockedUntil ||
      this.ratio >= this.max
    ) return this.ratio;
    const bar = scriptBound
      ? this.scriptBoundFps * AdaptiveResolution.HURT
      : targetFps * AdaptiveResolution.KEEPING_UP_SHARE;
    this.trial = { from: this.ratio, bar, readings: [] };
    return this.change(Math.min(this.max, roundRatio(this.ratio * AdaptiveResolution.STEP_UP)), now);
  }

  private judgeTrial(fps: number, now: number): number {
    const trial = this.trial!;
    trial.readings.push(fps);
    if (trial.readings.length < AdaptiveResolution.TRIAL_READINGS) return this.ratio;
    this.trial = undefined;
    const after = trial.readings.reduce((sum, value) => sum + value, 0) / trial.readings.length;
    if (after >= trial.bar) return this.ratio;
    this.stepUpBlockedUntil = now + AdaptiveResolution.HOLD_MS;
    return this.change(trial.from, now);
  }

  private change(ratio: number, now: number): number {
    this.ratio = ratio;
    this.lastChangeAt = now;
    this.steadySince = undefined;
    this.recent.length = 0;
    return ratio;
  }
}

/** Ratios move in steps of 0.05, so the canvas is not resized for a change nobody can see. */
function roundRatio(ratio: number): number {
  return Math.round(ratio * 20) / 20;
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
