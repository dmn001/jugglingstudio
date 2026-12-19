/**
 * A baked clip is periodic; its props are not. Every prop shows a time-shifted copy of the
 * same motion and hands its path round after each period, so the *movement* repeats after
 * one period while the *colours* only return after the whole cycle - 24 periods for a
 * 24-prop passing pattern, 1 for a three-ball cascade.
 */

/** Beyond this the cycle is longer than any Short by a wide margin; it only has to keep
 * growing without overflowing. */
const CYCLE_CAP = 1e9;

/** YouTube's own limit for a Short. A colour cycle longer than this cannot be a Short. */
const MAX_SHORT_SECONDS = 180;

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** Loops after which every prop is showing the path it started on, colours included. */
export function colourLoops(nextPaths: readonly number[]): number {
  const seen = new Uint8Array(nextPaths.length);
  let loops = 1;
  for (let start = 0; start < nextPaths.length; start += 1) {
    if (seen[start]) continue;
    let length = 0;
    let slot = start;
    while (slot >= 0 && slot < nextPaths.length && !seen[slot]) {
      seen[slot] = 1;
      length += 1;
      slot = nextPaths[slot];
    }
    if (length > 0) loops = Math.min(CYCLE_CAP, (loops / gcd(loops, length)) * length);
  }
  return loops;
}

/**
 * The length a catalogue export runs for: whole colour cycles of the pattern that reach the
 * duration picker's target, so the file ends where every prop is back where it started and a
 * player can repeat it without the colours swapping places at the seam. It therefore runs
 * just over the target rather than just under it, and it can run further over for a pattern
 * whose props take many periods to come round.
 *
 * A pattern whose colour cycle would not fit in a Short at all - some of the hundreds-of-prop
 * patterns take hours - falls back to one period, which still loops the movement exactly and
 * lets the colours hand over.
 */
export function shortLength(
  clip: { duration: number; nextPaths: readonly number[] },
  targetSeconds: number,
): { loops: number; unitSeconds: number; seconds: number; colourExact: boolean } {
  const cycleSeconds = colourLoops(clip.nextPaths) * clip.duration;
  const colourExact = cycleSeconds <= MAX_SHORT_SECONDS;
  const unitSeconds = colourExact ? cycleSeconds : clip.duration;
  const loops = Math.max(1, Math.ceil(targetSeconds / unitSeconds));
  return { loops, unitSeconds, seconds: loops * unitSeconds, colourExact };
}

/**
 * The frame grid a catalogue export is written on. Whole frames per cycle, so every cycle is
 * the same frames and the grid cannot drift against the pattern by a fraction of a frame each
 * time round: the file is then an exact whole number of cycles, and a player repeating it has
 * nothing to correct. The frame rate is the nominal one moved by well under a percent to make
 * that fit - 423's 1.5067 s cycle becomes 90 frames at 59.73 fps - which is why an export
 * reports the rate it actually used.
 */
export function shortFrame(
  length: { loops: number; unitSeconds: number },
  nominalFrameRate = 60,
): { frameRate: number; framesPerCycle: number; frameCount: number } {
  const framesPerCycle = Math.max(1, Math.round(length.unitSeconds * nominalFrameRate));
  return {
    frameRate: framesPerCycle / length.unitSeconds,
    framesPerCycle,
    frameCount: framesPerCycle * length.loops,
  };
}
