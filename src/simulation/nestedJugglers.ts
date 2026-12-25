import type { ImportedClip } from "./importedMotion";

/** "Juggler Juggling Jugglers Juggling Jugglers" in Dave's Remastered Collection. */
export const JUGGLING_JUGGLERS_ID = "c81874ed213e5dcd";
/** Its id when it was plain "Juggling Jugglers". Links to that still open it. */
export const OLD_JUGGLING_JUGGLERS_ID = "ee0df542dad3eaef";

/** The performers in that clip who are juggled themselves, and so juggle miniatures here. */
const THROWN_JUGGLERS = [2, 3, 4];
const MINIATURE_SCALE = 0.25;
/** At true scale a miniature's ball is a few pixels wide, so it is drawn this much bigger. */
const BALL_OVERSIZE = 1.6;
/** How high (metres) a miniature is thrown: enough to pass over the head of the one coming down. */
const THROW_HEIGHT = 0.8;
/**
 * How late in a throw it moves across: 1 is steady all the way, more goes up steeper first. This
 * much puts the crossing where one miniature is near its highest and the other is landing.
 */
const CROSS_LATE = 1.4;
/**
 * How far each miniature runs behind the last, in samples, so they do not all throw at once. Their
 * hands and balls pass a few centimetres apart, and some other values let them touch.
 */
const STAGGER_SAMPLES = 93;

/**
 * Where a ball of the baked clip goes, with every throw made the same even arc. The baked throws
 * are uneven and low, because the juggler making them is rising and falling at the time, so each
 * arc here is drawn from hand to hand as that juggler sees it.
 */
function evenThrows(ball: ImportedClip["props"][number], thrower: readonly number[]): number[] {
  const period = ball.owners.length - 1; // The last sample is the first of the next loop.
  const wrap = (i: number) => ((i % period) + period) % period;
  const held = (i: number) => ball.owners[wrap(i)] >= 0;
  /** The ball's place on one axis, from the thrower's feet. */
  const seen = (i: number, axis: number) => ball.positions[wrap(i) * 3 + axis] - thrower[wrap(i) * 4 + axis];
  return ball.owners.flatMap((_, i) => {
    if (held(i)) return ball.positions.slice(i * 3, i * 3 + 3);
    let before = 1, after = 1;
    while (!held(i - before)) before += 1;
    while (!held(i + after)) after += 1;
    const flight = before / (before + after);
    const across = flight ** CROSS_LATE;
    const between = (axis: number, share: number) =>
      thrower[i * 4 + axis] + seen(i - before, axis) * (1 - share) + seen(i + after, axis) * share;
    return [between(0, across), between(1, flight) + 4 * THROW_HEIGHT * flight * (1 - flight), between(2, flight)];
  });
}

/**
 * Replaces every ball the thrown jugglers juggle with a miniature juggler standing on their palm.
 * Each miniature repeats the movement of the juggler throwing it, balls and all, at a quarter of
 * the size. Juggling Lab cannot resize a juggler, so this layer is added when the clip is loaded.
 *
 * Expects what that clip has: evenly spaced samples, thrown jugglers who face forward throughout,
 * and props that end each loop on their own path.
 */
export function nestJugglers(clip: ImportedClip): ImportedClip {
  const samples = clip.times.length, period = samples - 1;
  const jugglers = [...clip.jugglers], hands = [...clip.hands];
  const props: ImportedClip["props"] = [];

  clip.props.forEach((ball, index) => {
    const thrower = THROWN_JUGGLERS.find(j => ball.owners.some(owner => owner >> 1 === j))!;
    const radius = 0.05;
    const feet = evenThrows(ball, clip.jugglers[thrower]).map((value, i) => i % 3 === 1 ? value - radius : value);
    const shift = index * STAGGER_SAMPLES;
    const source = (i: number) => (i + shift) % period;
    /** A track of the thrower's, shrunk around the miniature's feet. */
    const shrink = (track: readonly number[]) => feet.map((foot, i) => {
      const axis = i % 3, from = source((i - axis) / 3);
      return foot + MINIATURE_SCALE * (track[from * 3 + axis] - clip.jugglers[thrower][from * 4 + axis]);
    });

    const miniature = jugglers.length;
    jugglers.push(clip.times.flatMap((_, i) => [feet[i * 3], feet[i * 3 + 1], feet[i * 3 + 2], 0]));
    hands.push(shrink(clip.hands[thrower * 2]), shrink(clip.hands[thrower * 2 + 1]));
    for (const own of clip.props) {
      if (!own.owners.some(owner => owner >> 1 === thrower)) continue;
      props.push({
        type: "ball",
        mod: own.mod!.replace(/diam=([\d.]+)/, (_, diameter) => `diam=${Number(diameter) * MINIATURE_SCALE * BALL_OVERSIZE}`),
        positions: shrink(own.positions),
        owners: own.owners.map((_, i) => {
          const owner = own.owners[source(i)];
          return owner < 0 ? -1 : miniature * 2 + (owner % 2);
        }),
      });
    }
  });

  return {
    ...clip, jugglers, hands, props, nextPaths: props.map((_, i) => i),
    miniatures: { first: clip.jugglers.length, scale: MINIATURE_SCALE },
  };
}
