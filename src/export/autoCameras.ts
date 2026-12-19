import { CAMERA_WORD, splitLineClauses, splitSmooth, type RoutineScriptResult } from "../core/buildRoutineScript";
import { splitRoutineActs, type RoutinePropType } from "../core/splitRoutineActs";
import { scheduledTurns } from "../core/buildFiveUp360";
import type { LocationId } from "../scene/locations";
import { buildShotListV2, cutBeatClearOfTurns, seedFromScript } from "./shotListV2";

/**
 * Where a camera sits in one script line: a camera line of its own (`camera side smooth`),
 * or a camera clause at the end of a pattern or turn line (`5, camera side @8`). `start` and
 * `end` span the camera's own text, `camera side smooth`, without the separator or the @N.
 */
type CameraSpan = { start: number; end: number; ownLine: boolean };

function cameraSpan(line: string): CameraSpan | undefined {
  const lower = line.toLowerCase();
  const trimmed = lower.trim();
  if (CAMERA_WORD.test(trimmed)) {
    const start = lower.indexOf(trimmed);
    return { start, end: start + trimmed.length, ownLine: true };
  }
  const { rest, camera } = splitLineClauses(lower);
  if (camera === undefined) return undefined;
  const start = lower.indexOf(camera.text, rest.length);
  return start < 0 ? undefined : { start, end: start + camera.text.length, ownLine: false };
}

/**
 * The script with every camera taken out: camera lines go, and a pattern or turn line keeps
 * its pattern and any location it names but loses its camera clause and that clause's @N.
 */
export function stripCameras(script: string): string {
  const out: string[] = [];
  for (const line of script.split("\n")) {
    const span = cameraSpan(line);
    if (span === undefined) {
      out.push(line);
      continue;
    }
    if (span.ownLine) continue;
    // The separator before the clause (a comma, spaces or both) and the @N after it go too.
    const before = line.slice(0, span.start).replace(/\s*,?\s*$/, "");
    const after = line.slice(span.end).replace(/^\s*(?:@\s*\d+)?/, "");
    out.push(before + after);
  }
  return out.join("\n");
}

/** The number of cameras a script names, on lines of their own or at the end of a line. */
export function countCameras(script: string): number {
  return script.split("\n").filter(line => cameraSpan(line) !== undefined).length;
}

/** Cameras that move by themselves, and so always cut: `smooth` would mean nothing on them. */
const MOVING = /^(?:camera|cam)\s*:?\s*(?:orbit(?:[\s-]*2)?|pov|first[\s-]person|drone|auto)$/i;

/**
 * Every camera made smooth, or, when every camera that can be smooth already is, every
 * `smooth` taken off. Moving cameras (orbit, orbit 2, pov, drone) and `camera auto` are left
 * as they are. Returns the script unchanged when it has no camera that can be smooth.
 */
export function toggleSmoothCameras(script: string): string {
  const lines = script.split("\n");
  const found = lines.map(line => {
    const span = cameraSpan(line);
    if (span === undefined) return undefined;
    const { text, smooth } = splitSmooth(line.slice(span.start, span.end));
    return MOVING.test(text) ? undefined : { span, text, smooth };
  });
  const makeSmooth = found.some(entry => entry !== undefined && !entry.smooth);
  return lines.map((line, index) => {
    const entry = found[index];
    if (entry === undefined) return line;
    const camera = makeSmooth ? `${entry.text} smooth` : entry.text;
    return line.slice(0, entry.span.start) + camera + line.slice(entry.span.end);
  }).join("\n");
}

/** The camera line a V2 angle is written as: `side-right` reads `camera side right`. */
function cameraLine(angleId: string): string {
  return `camera ${angleId.replace(/-/g, " ")}`;
}

/**
 * The script with its cameras replaced by the export's Auto shot V2 edit, written out as
 * camera lines above the lines the edit cuts on, so it can be edited from there. Each act is
 * cut as the export cuts it, with the same seed. `compile` is the routine compiler the export
 * uses; `fallbackLocation` is where lines above any location line are filmed.
 *
 * The edit's corner shot, which opens and closes it in a cramped room (the squash court and the
 * studio), has no camera line, so a routine that opens or closes there is written as `wide`.
 */
export async function autoCameraScript(
  script: string,
  compile: (script: string) => Promise<RoutineScriptResult>,
  prop: RoutinePropType,
  fallbackLocation: LocationId,
): Promise<string> {
  const stripped = stripCameras(script);
  const lines = stripped.split("\n");
  const above = new Map<number, string>();
  const acts = splitRoutineActs(stripped, prop);
  for (let actIdx = 0; actIdx < acts.length; actIdx += 1) {
    const spec = acts[actIdx];
    const compiled = await compile(spec.script);
    const regions = compiled.regions.map(region => ({
      startBeat: region.startBeat,
      endBeat: Math.min(region.endBeat, compiled.totalBeats),
      secondsPerBeat: 60 / region.tempo,
    }));
    const turns = scheduledTurns(compiled.schedule)
      .map(turn => ({ launchStartBeat: turn.launchStartBeat, catchEndBeat: turn.resumeBeat + turn.ballCount }));
    const locationAt = (beat: number): LocationId => {
      const line = compiled.regions.find(region => beat >= region.startBeat && beat < region.endBeat)
        ?? compiled.regions[compiled.regions.length - 1];
      const location = line?.locationSwitch !== undefined && beat >= line.locationSwitch.beat
        ? line.locationSwitch.location
        : line?.location;
      return location ?? fallbackLocation;
    };
    const styleAt = (beat: number) => {
      const line = compiled.regions.find(region => beat >= region.startBeat && beat < region.endBeat)
        ?? compiled.regions[compiled.regions.length - 1];
      return line?.style;
    };
    const preferFrontAt = (beat: number) => {
      const line = compiled.regions.find(region => beat >= region.startBeat && beat < region.endBeat)
        ?? compiled.regions[compiled.regions.length - 1];
      return line?.preferFront === true;
    };
    const synchronousAt = (beat: number) => {
      const line = compiled.regions.find(region => beat >= region.startBeat && beat < region.endBeat)
        ?? compiled.regions[compiled.regions.length - 1];
      return line?.synchronous === true;
    };
    const shots = buildShotListV2({
      regions,
      totalBeats: compiled.totalBeats,
      turns,
      locationAt,
      styleAt,
      preferFrontAt,
      synchronousAt,
      seed: seedFromScript(spec.script) + actIdx * 31,
    });
    for (const shot of shots) {
      // The line the shot cuts on: its start, or after the catches of a turn running into it.
      const region = compiled.regions.find(candidate => candidate.endBeat > candidate.startBeat
        && Math.abs(cutBeatClearOfTurns(candidate.startBeat, turns) - shot.startBeat) < 1e-6);
      const lineIndex = region === undefined ? undefined : spec.lineMap[region.lineIndex];
      if (lineIndex === undefined || lineIndex < 0) continue;
      const id = shot.angle.id === "corner-wide" ? "wide" : shot.angle.id;
      above.set(lineIndex, cameraLine(id));
    }
  }
  const out: string[] = [];
  lines.forEach((line, index) => {
    const camera = above.get(index);
    if (camera !== undefined) out.push(camera);
    out.push(line);
  });
  return out.join("\n");
}
