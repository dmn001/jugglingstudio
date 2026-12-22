import { parseSiteswap } from "./parseSiteswap";
import { validateSiteswap } from "./validateSiteswap";
import { CAMERA_WORD, splitLineClauses, splitSmooth, stripRoutineComment } from "./buildRoutineScript";

export type RoutinePropType = "ball" | "club" | "ring";

export interface RoutineActSpec {
  /** Standalone routine script for this act (playable by `buildRoutineScript`). */
  script: string;
  /** Prop type for this act. */
  prop: RoutinePropType;
  /** Maps each line index in `script` to its original line index in the user's full script (-1 for carried-over header lines). */
  lineMap: number[];
}

const PROP_WORD = /\b(clubs?|balls?|rings?)\b/i;
const COMPETENCE_WORD = /\b(competence|comp|jc)\b/i;
const LOCATION_LINE = /^(?:location\s*:?\s*)?(lawn|park|squash(?:\s+court)?|gym|sports\s+hall|conference(?:\s+room)?|ballroom|beach|sunset\s+beach|rooftop|roof|studio|black\s+box)$/i;
const SHOWER_COUNT = /\b([1-9]\d?)\b[\s\S]*\b(?:half\s+)?shower\b/i;
const TURN_LINE = /\b(180|360|720|turn)\b/i;
const LOOK_OR_SETTING_WORDS = /\b(club|clubs|ball|balls|ring|rings|object|objects|backcrosses|backcross|overheads|overhead|mills|mess|reverse|body|alberts?|treblas?|normal|standard|throws|throw|auto|single|singles|double|doubles|triple|triples|treble|trebles|quad|quads|quadruple|quadruples|four|fours|five|fives|quintuple|quintuples|flat|flats|no\s+spins?|spins?|left|right|half|shower)\b/gi;
const REPEAT_SUFFIX = /(?:\s+x(\d+)|\s+(\d+)x|x(\d+)|(\d+)x)$/i;

function propFromWord(word: string | undefined): RoutinePropType | undefined {
  if (!word) return undefined;
  const lower = word.toLowerCase();
  if (lower.startsWith("club")) return "club";
  if (lower.startsWith("ball")) return "ball";
  if (lower.startsWith("ring")) return "ring";
  return undefined;
}

/**
 * Extracts the object count introduced by a pattern line, or `undefined` if the line
 * is a setting, turn, or look-only line that inherits the current count.
 */
function lineObjectCount(rawLine: string): number | undefined {
  const lower = stripRoutineComment(rawLine).trim().toLowerCase();
  if (!lower || lower === "start" || lower === "stop") return undefined;
  if (COMPETENCE_WORD.test(lower) || LOCATION_LINE.test(lower)) return undefined;
  // A camera or location the line names for itself (5, beach @8) is not part of its pattern.
  const withoutRepeat = splitLineClauses(lower.replace(REPEAT_SUFFIX, "").trim()).rest;
  if (TURN_LINE.test(withoutRepeat)) return undefined;

  const showerMatch = SHOWER_COUNT.exec(withoutRepeat);
  if (showerMatch) {
    const n = Number(showerMatch[1]);
    return Number.isInteger(n) && n >= 1 ? n : undefined;
  }

  const candidate = withoutRepeat.replace(LOOK_OR_SETTING_WORDS, "").replace(/\s+/g, "").trim();
  if (!candidate) return undefined;
  const parsed = parseSiteswap(candidate);
  if (!parsed) return undefined;
  const validation = validateSiteswap(parsed);
  return validation.valid ? validation.ballCount : undefined;
}

/**
 * Splits a routine script into sequential acts whenever the object count or prop type
 * changes after at least one pattern line has been seen. Each act collects cleanly and
 * hands off to the next act with its own prop and object count, carrying over active
 * location and competence settings.
 *
 * Single-act scripts (all traditional routines) are returned as a 1-element array with
 * their exact original text unchanged.
 */
export function splitRoutineActs(script: string, defaultProp: RoutinePropType): RoutineActSpec[] {
  const rawLines = script.replace(/\r\n?/g, "\n").split("\n");

  let activeProp: RoutinePropType = defaultProp;
  let activeLocationLine: string | undefined;
  let activeCompetenceLine: string | undefined;
  let activeCameraLine: string | undefined;
  let actBallCount: number | undefined;
  let actHasPattern = false;

  interface MutableAct {
    prop: RoutinePropType;
    lines: string[];
    lineMap: number[];
  }

  const acts: MutableAct[] = [];
  let current: MutableAct = { prop: activeProp, lines: [], lineMap: [] };

  const startNextAct = (nextProp: RoutinePropType) => {
    acts.push(current);
    const headerLines: string[] = [];
    const headerMap: number[] = [];
    if (activeCompetenceLine) {
      headerLines.push(activeCompetenceLine);
      headerMap.push(-1);
    }
    if (activeLocationLine) {
      headerLines.push(activeLocationLine);
      headerMap.push(-1);
    }
    if (activeCameraLine) {
      headerLines.push(activeCameraLine);
      headerMap.push(-1);
    }
    headerLines.push(nextProp);
    headerMap.push(-1);
    current = { prop: nextProp, lines: headerLines, lineMap: headerMap };
    actBallCount = undefined;
    actHasPattern = false;
  };

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const trimmed = stripRoutineComment(raw).trim();
    const lower = trimmed.toLowerCase();

    if (!trimmed) {
      current.lines.push(raw);
      current.lineMap.push(i);
      continue;
    }

    if (lower === "stop") {
      current.lines.push(raw);
      current.lineMap.push(i);
      break;
    }

    if (COMPETENCE_WORD.test(lower)) {
      activeCompetenceLine = trimmed;
      current.lines.push(raw);
      current.lineMap.push(i);
      continue;
    }

    if (LOCATION_LINE.test(lower)) {
      activeLocationLine = trimmed;
      current.lines.push(raw);
      current.lineMap.push(i);
      continue;
    }

    if (CAMERA_WORD.test(lower)) {
      // The next act opens on this camera: a smooth move into it belongs to this act alone.
      activeCameraLine = splitSmooth(trimmed).text;
      current.lines.push(raw);
      current.lineMap.push(i);
      continue;
    }

    const lineProp = propFromWord(PROP_WORD.exec(trimmed)?.[1]);
    const count = lineObjectCount(trimmed);
    const propChanged = lineProp !== undefined && lineProp !== activeProp;
    const countChanged = count !== undefined && actBallCount !== undefined && count !== actBallCount;

    if (actHasPattern && (propChanged || countChanged)) {
      const nextProp = lineProp ?? activeProp;
      activeProp = nextProp;
      startNextAct(nextProp);
    } else if (lineProp !== undefined) {
      activeProp = lineProp;
      current.prop = lineProp;
    }

    // A camera or location on a pattern or turn line holds below it, so it opens the next act
    // too (once this line has opened its own).
    const clauses = splitLineClauses(lower.replace(REPEAT_SUFFIX, "").trim());
    if (clauses.camera !== undefined) activeCameraLine = splitSmooth(clauses.camera.text).text;
    if (clauses.location !== undefined) activeLocationLine = `location ${clauses.location.to.replace("-", " ")}`;

    if (count !== undefined) {
      actBallCount = count;
      actHasPattern = true;
    }

    current.lines.push(raw);
    current.lineMap.push(i);
  }

  acts.push(current);

  // If the script never split, return the exact original script untouched.
  if (acts.length === 1) {
    return [{
      script,
      prop: current.prop,
      lineMap: rawLines.map((_, idx) => idx),
    }];
  }

  // Drop trailing acts that only have settings/blank/comment lines and no actual patterns.
  const nonEmptyActs = acts.filter((act, idx) => idx === 0 || act.lines.some((line, li) => act.lineMap[li] >= 0 && stripRoutineComment(line).trim().length > 0));
  return nonEmptyActs.map(act => ({
    script: act.lines.join("\n"),
    prop: act.prop,
    lineMap: act.lineMap,
  }));
}
