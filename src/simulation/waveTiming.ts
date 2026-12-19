/**
 * When the beach's waves break, shared by the picture (the breakers and swash in locations.ts)
 * and the sound (the crashes in ambience.ts), so a crash is heard as its wave breaks on screen.
 * Time here is the scene's own: the beat the stage is drawn at times its seconds per beat.
 */

/** Seconds between one wave reaching the beach and the next, and the swells' length, in metres. */
export const WAVE_PERIOD = 8.5;
export const WAVELENGTH = 15;

/**
 * How far through the waves the beach is at `seconds`: a whole number each time a wave breaks
 * at the waterline (its crest two metres out), and the wave's own number below that.
 */
export function waveCycle(seconds: number): number {
  return seconds / WAVE_PERIOD + 2 / WAVELENGTH;
}

/** A repeatable number in [0, 1) for each wave: how far it runs up the sand, and how loud it is. */
export function waveSize(wave: number): number {
  const n = Math.sin(wave * 127.1 + 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * Where the swash is at `seconds`: the wave running up the sand now, how far through its run up
 * and back it is (`u`, 0 as it breaks at the waterline), how far up the beach its middle has
 * got in metres (`run`, below 0 as it draws back past the waterline), and how frothy it is.
 */
export function swashRun(seconds: number): { wave: number; u: number; run: number; froth: number } {
  const cycle = waveCycle(seconds);
  const wave = Math.floor(cycle);
  const u = cycle - wave;
  const reach = 1.4 + 1.4 * waveSize(wave);
  const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
  const easeInOut = (t: number) => t * t * (3 - 2 * t);
  const run = u < 0.2 ? reach * easeOut(u / 0.2)
    : u < 0.88 ? reach * (1 - easeInOut((u - 0.2) / 0.68))
      : -0.45 * Math.sin(Math.PI * (u - 0.88) / 0.12);
  // The foam is thick as the water rushes up, and thins as it drains away.
  const froth = u < 0.2 ? 1 : Math.max(0.15, 1 - (u - 0.2) * 1.3);
  return { wave, u, run, froth };
}

/** How far up the beach from the waterline the swash's edge is at `x` and `seconds`, in metres. */
export function swashEdge(x: number, seconds: number): number {
  const { wave, run } = swashRun(seconds);
  // Each wave's edge wanders along the beach in its own way.
  const wander = 0.6 * Math.sin(x * 0.13 + wave * 1.7) + 0.3 * Math.sin(x * 0.41 + wave * 2.9) + 0.15 * Math.sin(x * 1.3 + wave);
  return Math.max(-0.6, run + wander * Math.min(1, Math.abs(run) / 0.8 + 0.2));
}
