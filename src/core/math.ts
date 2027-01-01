/** Shared deterministic PRNGs, easing curves, and text utilities. */

/** Mulberry32 PRNG returning values in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 32-bit LCG PRNG (Numerical Recipes constants) returning values in [0, 1). */
export function lcgRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Quintic minimum-jerk ease in [0, 1] with zero velocity and acceleration at both ends. */
export function minimumJerk(progress: number): number {
  const t = Math.min(Math.max(progress, 0), 1);
  return 10 * t ** 3 - 15 * t ** 4 + 6 * t ** 5;
}

/** Escapes HTML special characters for safe interpolation into markup or attributes. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
