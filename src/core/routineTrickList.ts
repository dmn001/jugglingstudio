import { REPEAT_PATTERN, stripRoutineComment, withoutLineSettings } from "./buildRoutineScript";

/**
 * One script line as the trick list shows it: its name, how many of its repeats have started,
 * and whether the line itself has finished.
 */
export type TrickEntry = {
  lineIndex: number;
  name: string;
  repeats: boolean;
  played: number;
  /** The beat the line's last repeat lands on. */
  landsAt: number;
  done: boolean;
};

/**
 * How each trick on show is drawn, from the latest back: its size, as a share of the list's own
 * text, and its opacity. The list is as long as this, so older tricks shrink, fade and then leave.
 */
export const TRICK_LIST_STEPS: readonly { size: number; opacity: number }[] = [
  { size: 1.25, opacity: 1 },
  { size: 1, opacity: 1 },
  { size: 0.92, opacity: 0.9 },
  { size: 0.88, opacity: 0.78 },
  { size: 0.84, opacity: 0.64 },
  { size: 0.8, opacity: 0.5 },
];

/** How long the little jump a trick makes as it lands lasts, and how far it grows. */
export const LANDED_POP_SECONDS = 0.35;
const LANDED_POP_GROWTH = 0.3;

/** A trick's size `seconds` after it landed, as a share of its usual one. The stage's CSS matches it. */
export function landedPopScale(seconds: number): number {
  if (seconds <= 0 || seconds >= LANDED_POP_SECONDS) return 1;
  return 1 + LANDED_POP_GROWTH * Math.sin(Math.PI * seconds / LANDED_POP_SECONDS);
}

/** The beat spans a line's name is read against: a compiled region, or the stage's own lines. */
export type TrickRegion = { lineIndex: number; startBeat: number; endBeat: number };

/**
 * The routine's tricks so far at a beat, in the order they were juggled: a line's name appears
 * once that line starts. The consecutive regions of one script line are its repeats, so they read as
 * a single trick whose count climbs as each repeat starts - a `360 x10` line reads 360 x1,
 * 360 x2, and so on. A line is done once its last repeat has landed, which is when the list turns
 * it green.
 *
 * A line ends at its own last region's end beat, which for a script's final line is the routine's
 * own last beat: a caller that stops rendering *on* that beat therefore never shows the green.
 * That is why an export pass runs on past it - see SIGN_OFF_SECONDS in export/burnedInOverlay.
 */
export function trickEntriesAt(
  beat: number,
  lines: readonly string[],
  regions: readonly TrickRegion[],
  turnResumes: ReadonlyMap<number, number>,
): TrickEntry[] {
  const entries: TrickEntry[] = [];
  for (let index = 0; index < regions.length;) {
    const lineIndex = regions[index].lineIndex;
    // The regions of one script line are its repeats, and they are consecutive.
    let end = index;
    while (end < regions.length && regions[end].lineIndex === lineIndex) end += 1;
    const first = regions[index];
    // Regions are in beat order, so the first line that has not started ends the list.
    // The beat has to move past a line's first beat: a routine parked at its own start
    // is paused on beat zero, and an empty list is right there - nothing has started.
    if (beat <= first.startBeat) break;
    let started = 0;
    for (let repeat = index; repeat < end; repeat += 1) {
      if (beat < regions[repeat].startBeat) break;
      started += 1;
    }
    // The line has landed once its last repeat has, so the trick turns green at the end
    // of the line rather than at the end of each repeat. A turn ends at its resume beat
    // instead: a routine that finishes on turns hands the recovery throws to the last
    // turn's region, which otherwise runs to the end of the timeline.
    const last = regions[end - 1];
    const resume = turnResumes.get(Math.round(last.startBeat * 1000));
    const text = stripRoutineComment(lines[lineIndex] ?? "").trim();
    // A line that changes venue or camera (360 lawn, 5, camera side) is still just its trick.
    const name = withoutLineSettings(text.replace(REPEAT_PATTERN, "").trim());
    // `start` and `stop` are commands, not tricks: a written stop runs to the end of the
    // timeline, so listing it would keep the list from ever turning green.
    if (name.length > 0 && !/^(start|stop)$/i.test(name)) {
      const landsAt = resume === undefined ? last.endBeat : Math.min(resume, last.endBeat);
      entries.push({
        lineIndex,
        name,
        repeats: REPEAT_PATTERN.test(text),
        played: started,
        landsAt,
        done: beat >= landsAt,
      });
    }
    index = end;
  }
  return entries;
}
