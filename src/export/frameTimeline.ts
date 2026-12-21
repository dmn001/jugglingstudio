/** A routine line's beat span and the seconds one beat takes inside it. */
export type FrameRegion = {
  startBeat: number;
  endBeat: number;
  secondsPerBeat: number;
};

/** Seconds one beat takes at `beat`: the region that owns it, else the fallback. */
export function secondsPerBeatAt(
  beat: number,
  regions: readonly FrameRegion[],
  fallbackSecondsPerBeat: number,
): number {
  const region = regions.find(candidate => beat >= candidate.startBeat && beat < candidate.endBeat);
  return region?.secondsPerBeat ?? fallbackSecondsPerBeat;
}

/**
 * Beats one output frame covers at `beat`. A frame is `1 / frameRate` seconds, and
 * one beat takes `secondsPerBeat` seconds, so the step is `1 / (secondsPerBeat *
 * frameRate)`. Each routine line runs at its own tempo, so a line change re-times
 * the step exactly as live playback does.
 */
export function frameBeatStep(
  beat: number,
  regions: readonly FrameRegion[],
  fallbackSecondsPerBeat: number,
  frameRate: number,
): number {
  return 1 / (secondsPerBeatAt(beat, regions, fallbackSecondsPerBeat) * frameRate);
}

/**
 * Seconds from the routine's start to `beat`, walking each region at its own tempo.
 * This is what places an impact in the exported audio: the same beat a video frame is
 * rendered at, converted with the same per-line timing. Past the last region the total
 * stops growing, so a stray beat can never land beyond the rendered audio.
 */
export function secondsAtBeat(beat: number, regions: readonly FrameRegion[]): number {
  let seconds = 0;
  for (const region of regions) {
    if (beat <= region.startBeat) break;
    const end = Math.min(beat, region.endBeat);
    if (end > region.startBeat) seconds += (end - region.startBeat) * region.secondsPerBeat;
  }
  return seconds;
}

/** Whole seconds a region list holds, for the export progress readout. */
export function regionsDurationSeconds(regions: readonly FrameRegion[]): number {
  return regions.reduce(
    (sum, region) => sum + Math.max(0, region.endBeat - region.startBeat) * region.secondsPerBeat,
    0,
  );
}

/**
 * A pass's own region list: the routine's, with its last line stretched by `tailBeats` so the
 * frame walk can run on past the routine's last beat. That tail is what lets a burned-in list
 * finish - a script's last line ends when the routine ends, so a walk that stopped on that beat
 * would end a frame before its own last trick turned green.
 *
 * The routine's own list is left untouched, because it is what the soundtrack's timing is
 * measured against: stretching it could bring in catches from past the routine's end. The
 * soundtrack is still made as long as the picture, so the place goes on being heard.
 */
export function withSignOffTail(regions: readonly FrameRegion[], tailBeats: number): FrameRegion[] {
  if (regions.length === 0 || !(tailBeats > 0)) return [...regions];
  const last = regions[regions.length - 1];
  return [...regions.slice(0, -1), { ...last, endBeat: last.endBeat + tailBeats }];
}
