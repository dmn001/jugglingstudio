/** One line of a routine, with how far back the camera has to stand to fit its throws. */
export type ZoomLine = {
  start: number;
  end: number;
  secondsPerBeat: number;
  /** The beat its last throw is caught, which is often in the line after it. */
  lastCatch: number;
  distance: number;
};

export type RoutineZoom = {
  /** The line whose fit most of the routine is framed on. */
  usual: number;
  /** The stretches that need a wider shot, in seconds, each framed on the widest of its lines. */
  wide: { from: number; to: number; line: number }[];
  /** Where each line starts, to turn a beat into seconds. */
  starts: { beat: number; seconds: number; secondsPerBeat: number }[];
};

/** How long the camera takes to move out or back in. */
const MOVE_SECONDS = 1.4;
/** Less time than this between two wide stretches is spent wide, not on going in and out again. */
const SHORTEST_CLOSE_SECONDS = 6;
/** A smaller step than this is not worth moving the camera for. */
const SMALLEST_ZOOM = 1.2;
/** What going out and back once a minute costs, as the share of size it has to win back over that minute. */
const ZOOM_COST = 0.08;

function secondsAt(starts: RoutineZoom["starts"], beat: number): number {
  const line = starts.findLast(entry => entry.beat <= beat) ?? starts[0];
  return line.seconds + (beat - line.beat) * line.secondsPerBeat;
}

/**
 * Where a routine's camera stands close and where it goes out for its high throws. One fit for the
 * whole routine left the juggler small throughout for the sake of a line or two, and a fit for each
 * line moved the camera every few seconds. So each line's fit is tried as the usual one, going out
 * for the lines it does not hold, and the best trade of a larger juggler for fewer moves is taken.
 * Where no move is worth it, the widest line's fit holds throughout.
 */
export function planRoutineZoom(lines: ZoomLine[]): RoutineZoom {
  let total = 0;
  const starts = lines.map(line => {
    const entry = { beat: line.start, seconds: total, secondsPerBeat: line.secondsPerBeat };
    total += (line.end - line.start) * line.secondsPerBeat;
    return entry;
  });
  const wider = (a: number, b: number) => lines[b].distance > lines[a].distance ? b : a;
  const widest = lines.map((_, index) => index).reduce(wider);
  let best: RoutineZoom = { usual: widest, wide: [], starts };
  let bestScore = 0;
  lines.forEach(({ distance: near }, usual) => {
    const wide: RoutineZoom["wide"] = [];
    lines.forEach((line, index) => {
      if (line.distance <= near * 1.001) return;
      const from = starts[index].seconds;
      const to = secondsAt(starts, line.lastCatch);
      const last = wide.at(-1);
      if (last && from - last.to < SHORTEST_CLOSE_SECONDS) {
        last.to = Math.max(last.to, to);
        last.line = wider(last.line, index);
      } else wide.push({ from: from < SHORTEST_CLOSE_SECONDS ? -Infinity : from, to, line: index });
    });
    const last = wide.at(-1);
    if (last && total - last.to < SHORTEST_CLOSE_SECONDS) last.to = Infinity;
    // How much larger than on the one wide fit the juggler is, over the whole routine.
    const larger = (index: number) => Math.log(lines[widest].distance / lines[index].distance);
    const score = wide.reduce((sum, { from, to, line }) =>
      sum - (Math.min(to, total) - Math.max(from, 0)) / total * (larger(usual) - larger(line)), larger(usual)) -
      ZOOM_COST * wide.length * 60 / total;
    if (score > bestScore && wide.every(({ line }) => lines[line].distance >= near * SMALLEST_ZOOM)) {
      best = { usual, wide, starts };
      bestScore = score;
    }
  });
  return best;
}

/** How far out the camera is at a beat: 0 on the usual fit, 1 on the fit of `line`. */
export function routineZoomAt(zoom: RoutineZoom, beat: number): { line: number; amount: number } {
  const seconds = secondsAt(zoom.starts, beat);
  for (const { from, to, line } of zoom.wide) {
    if (seconds <= from - MOVE_SECONDS || seconds >= to + MOVE_SECONDS) continue;
    // Out by the time the first high throw goes up, and back once the last has come down.
    const t = Math.min(1, seconds < from ? 1 - (from - seconds) / MOVE_SECONDS : seconds > to ? 1 - (seconds - to) / MOVE_SECONDS : 1);
    return { line, amount: t * t * t * (t * (6 * t - 15) + 10) };
  }
  return { line: zoom.usual, amount: 0 };
}
