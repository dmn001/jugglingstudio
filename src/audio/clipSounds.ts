import type { ImportedClip } from "../simulation/importedMotion";
import { BALL_MASS_KILOGRAMS } from "../simulation/physicalModel";

/** How hard an impact sounds (0.12 to 1) for a prop moving at `speed` metres a second. */
export function intensityFromSpeed(speed: number): number {
  const momentum = BALL_MASS_KILOGRAMS * speed;
  return Math.min(Math.max(momentum / 0.52, 0.12), 1);
}

/** One sound a Juggling Lab clip makes in a loop. */
export type ClipSoundEvent = {
  type: "catch" | "release" | "bounce";
  /** Seconds into the loop, in (0, duration]. */
  time: number;
  intensity: number;
  /** Where it happens, in the clip's own coordinates (metres, y up). */
  position: { x: number; y: number; z: number };
};

/** A prop must be falling at least this fast (m/s) for a turn upwards to count as a bounce. */
const BOUNCE_MIN_FALL_SPEED = 0.5;

/**
 * Every catch, release and bounce in one loop of a clip, in time order. A prop's owner going
 * from no hand (-1) to a hand is a catch, and the reverse is a release. A free prop can only
 * start rising again by bouncing, so a prop in the air whose fall turns upwards is a bounce.
 */
export function clipSoundEvents(clip: ImportedClip): ClipSoundEvent[] {
  const n = clip.times.length;
  const events: ClipSoundEvent[] = [];
  clip.props.forEach((prop, path) => {
    // The sample after the last continues on the path this one hands over to: the last
    // sample of a loop is the first of the next.
    const next = clip.props[clip.nextPaths[path]];
    const owner = (i: number) => (i < n ? prop.owners[i] : next.owners[i - n + 1]);
    const point = (i: number) => {
      const track = i < n ? prop.positions : next.positions;
      const at = (i < n ? i : i - n + 1) * 3;
      return { x: track[at], y: track[at + 1], z: track[at + 2] };
    };
    const time = (i: number) => (i < n ? clip.times[i] : clip.duration + clip.times[i - n + 1]);
    const speed = (from: number, to: number) => {
      const a = point(from), b = point(to);
      return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / (time(to) - time(from));
    };
    for (let i = 1; i < n; i += 1) {
      const before = owner(i - 1), now = owner(i);
      if (before === -1 && now >= 0) {
        // Its speed as it flew in, from the last two samples in the air.
        events.push({ type: "catch", time: time(i), intensity: intensityFromSpeed(i >= 2 ? speed(i - 2, i - 1) : speed(i - 1, i)), position: point(i) });
      } else if (before >= 0 && now === -1) {
        events.push({ type: "release", time: time(i), intensity: intensityFromSpeed(speed(i, i + 1)), position: point(i - 1) });
      } else if (before === -1 && now === -1 && owner(i + 1) === -1) {
        const fall = (point(i).y - point(i - 1).y) / (time(i) - time(i - 1));
        const rise = point(i + 1).y - point(i).y;
        if (fall < -BOUNCE_MIN_FALL_SPEED && rise >= 0) {
          events.push({ type: "bounce", time: time(i), intensity: intensityFromSpeed(-fall), position: point(i) });
        }
      }
    }
  });
  return events.sort((a, b) => a.time - b.time);
}

/**
 * The events of a looping clip that fall in the playback window (from, to], in seconds since
 * playback started, each with its own playback time.
 */
export function clipSoundsBetween(
  events: readonly ClipSoundEvent[],
  duration: number,
  fromSeconds: number,
  toSeconds: number,
): { event: ClipSoundEvent; time: number }[] {
  const found: { event: ClipSoundEvent; time: number }[] = [];
  if (!(toSeconds > fromSeconds) || !(duration > 0)) return found;
  // An event at a loop's very end (time = duration) is also the next loop's start, so loops
  // are counted from the one that can still reach the window.
  for (let loop = Math.floor(fromSeconds / duration) - 1; loop * duration < toSeconds; loop += 1) {
    for (const event of events) {
      const time = loop * duration + event.time;
      if (time > fromSeconds && time <= toSeconds) found.push({ event, time });
    }
  }
  return found;
}
