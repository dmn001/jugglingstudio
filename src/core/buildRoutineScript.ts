import { buildContinuousRoutine, type ShowerTurn } from "./buildContinuousRoutine";
import { clearBusyHands } from "./buildMixedRoutine";
import { insertTurn, separateTransitionFlights } from "./insertTurn";
import {
  buildTurnRoutine,
  scheduledTurns,
  stampScheduleFacing,
  turnPresetForId,
  turnPresetsForBallCount,
  type FiveUp360,
  type TurnPreset,
} from "./buildFiveUp360";
import { parseSiteswap } from "./parseSiteswap";
import { extractThrowOverrides, parseThrowOverrideClauses } from "./throwOverrides";
import { CHECKED_COMPETENCES, patternFit, withoutOverrides } from "./patternFit";
import { settleThrowLanes } from "./throwLanes";
import { validateSiteswap } from "./validateSiteswap";
import { defaultTempoForPattern, defaultTempoForSiteswap } from "../simulation/defaultTempo";
import { effectiveDwellBeats, eventReleasePosition, eventVelocity, isHoldEvent, liveFit, setLiveFit } from "../simulation/trajectory";
import { findFlightCollision, separateStyleSwitch } from "../simulation/collisions";
import type { Hand, ParsedSiteswap, Schedule, PatternFit, ThrowEvent, ThrowStyle } from "./types";

/**
 * One stretch of the routine timeline. Pattern regions carry the line's own
 * throws, turn regions carry the rotation between two lines.
 */
export type RoutineRegion = {
  lineIndex: number;
  startBeat: number;
  endBeat: number;
  /** Style used for the region's tempo and pattern width. */
  style: ThrowStyle;
  /** True for tricks (mixed siteswaps, Mills Mess) that read poorly from a pure side view. */
  preferFront?: true;
  /** True for synchronous patterns, whose symmetry reads best straight from the front. */
  synchronous?: true;
  /** Spin count for the region's throws; unset means auto. */
  spin?: number;
  tempo: number;
  /**
   * The location the region is filmed in, set by the last location line above it;
   * unset means the Location picker's own choice.
   */
  location?: RoutineLocationId;
  /**
   * A turn line that names a location (360 lawn) moves the routine there mid-spin, while
   * the props are up: from this beat on the region is filmed in that location, and so is
   * every line below it until another location changes it.
   */
  locationSwitch?: { beat: number; location: RoutineLocationId };
  /**
   * The camera the region is exported from, set by the last camera line above it; unset
   * means the export's own camera choice.
   */
  camera?: RoutineCameraId;
  /** The camera in force was reached with a smooth move (camera side smooth), not a cut. */
  cameraSmooth?: true;
  /**
   * A pattern or turn line that names a camera of its own (5 backcrosses, camera side) cuts
   * to it part way through: half way through a pattern line, mid-spin in a turn. Unset
   * `camera` here is `camera auto`, the export's own choice again. The camera then holds for
   * every line below until another camera changes it.
   */
  cameraSwitch?: RoutineCameraSwitch;
};

/** A cut a line asks for part way through itself; `midSpin` when a turn line takes it in the air. */
export type RoutineCameraSwitch = { beat: number; camera?: RoutineCameraId; midSpin?: true; smooth?: true };

export type RoutineScriptResult = {
  schedule: Schedule;
  regions: RoutineRegion[];
  totalBeats: number;
  /** Number of pattern lines the script declared. */
  lineCount: number;
  /** First pattern line's siteswap, for callers that track the current pattern. */
  pattern: ParsedSiteswap;
};

type RoutineLine = {
  kind: "pattern";
  lineIndex: number;
  style: ThrowStyle;
  /** Spin count this line's throws ask for; unset means auto. */
  spin?: number;
  pattern: ParsedSiteswap;
  /** Index into the routine builder's pattern list. */
  startIndex: number;
  /** The pattern's own first throw is the right hand's (a named round pattern). */
  startOnRight?: boolean;
  /** Throws of its own the line shows. */
  visible: number;
  /** Material throws the line contributes, including the ones a turn replaces. */
  throws: number;
  /** Cascade throws laid after this line for the turns after it to replace: see assignThrows. */
  turnCascade?: number;
  /** Bridging throws the builder inserted before this line to change state. */
  bridge: number;
  /** The location in force for this line; unset means the Location picker's. */
  location?: RoutineLocationId;
  /** The camera in force for this line; unset means the export's own choice. */
  camera?: RoutineCameraId;
  /** The camera in force was reached with a smooth move rather than a cut. */
  cameraSmooth?: true;
  /** The camera the line itself names (5 backcrosses, camera side), taken on a catch or half way. */
  cameraSwitch?: LineSwitch<RoutineCameraId | "auto">;
  /** The location the line itself names (5, beach @8), moved to on a catch or half way. */
  locationSwitch?: LineSwitch<RoutineLocationId>;
};

/** A camera or location a line names for itself: the catch it is taken on, or unset for half way. */
export type LineSwitch<T> = { to: T; at?: number; smooth?: true };

type RoutineTurn = {
  kind: "turn";
  lineIndex: number;
  /** The style being turned in, or the turn line's own style word. */
  style: ThrowStyle;
  /** Spin count this turn's high throws ask for; unset means auto. */
  spin?: number;
  presetId: string;
  tempo: number;
  /** Material throws the turn's own set-up throws replace. */
  eaten: number;
  /**
   * The turn is thrown out of and back into a cascade of its own: see assignThrows.
   */
  inCascade?: true;
  /**
   * Set when the turn comes straight out of a two-throw shower line: the props held
   * through the spin (see showerTurnBridges). The turn is then thrown as the shower
   * itself, raised, rather than spliced in as a template.
   */
  showerHeld?: 0 | 2;
  /** The location in force for this turn; unset means the Location picker's. */
  location?: RoutineLocationId;
  /** The location the turn moves to mid-spin, when its line names one (360 lawn). */
  switchTo?: RoutineLocationId;
  /** The camera in force for this turn; unset means the export's own choice. */
  camera?: RoutineCameraId;
  /** The camera in force was reached with a smooth move rather than a cut. */
  cameraSmooth?: true;
  /** The camera the turn line itself names (360, camera orbit), taken mid-spin. */
  cameraSwitch?: LineSwitch<RoutineCameraId | "auto">;
};

type RoutineSegment = RoutineLine | RoutineTurn;

/** The base pattern for a number of objects: the asynchronous cascade. */
function basePattern(ballCount: number): ParsedSiteswap {
  // Base-36, so ten objects is "a" rather than a two-throw "10".
  return parseSiteswap(Math.max(1, ballCount).toString(36));
}

/** Ball count of a pattern already in the routine, or the three-prop default. */
function ballCountOf(pattern: ParsedSiteswap): number {
  const validation = validateSiteswap(pattern);
  return validation.valid ? validation.ballCount : 3;
}

/** The style words for body throws. Jugglers call them Alberts, and the reverse ones Treblas. */
const BODY_THROW_WORDS = /\b(?:body throws?|alberts?)\b/;
const REVERSE_BODY_THROW_WORDS = /\b(?:reverse body throws?|treblas?)\b/;

/** Spin words a line can carry, and the turns each asks for (singular keys). */
const SPIN_WORDS: Record<string, number> = {
  flat: 0,
  single: 1,
  double: 2,
  triple: 3,
  treble: 3,
  quad: 4,
  quadruple: 4,
  four: 4,
  quintuple: 5,
  five: 5,
};
// "single", "singles" and "single spins" all mean the same, and "auto" alone is
// auto spins. Word boundaries keep the words clear of siteswap digits and letters.
const SPIN_PATTERN = /\b(flats?|singles?|doubles?|triples?|trebles?|quads?|quadruples?|fours?|fives?|quintuples?|auto)\b(?:\s+spins?)?|\bno\s+spins?\b/;
// "competence 100", or the shorthand "jc 100" or "comp 100", with or without a "%":
// the juggler competence for the whole routine.
const COMPETENCE_WORD = /^(?:competence|comp|jc)(?![a-z])/;
const COMPETENCE_PATTERN = /^(?:competence|comp|jc)\s*(\d{1,3})\s*%?$/;

/** Strips `# ...` or `// ...` comments from a routine script line. */
export function stripRoutineComment(line: string): string {
  return line.replace(/(?:#(?!\d+\b)|\/\/).*$/, "");
}

/**
 * The competence a script asks for with a `competence 100` line, as a percentage, or
 * undefined when it leaves the slider alone. The last such line wins. A routine of very
 * high throws (z club flats) only stays clear at perfect throws, and this lets it say so.
 */
export function routineCompetence(script: string): number | undefined {
  let percent: number | undefined;
  for (const line of script.split("\n")) {
    const match = COMPETENCE_PATTERN.exec(stripRoutineComment(line).trim().toLowerCase());
    if (match && Number(match[1]) <= 100) percent = Number(match[1]);
  }
  return percent;
}

export type RoutineLocationId =
  | "lawn" | "park" | "squash-court" | "sports-hall" | "conference-room" | "beach" | "rooftop" | "studio";

const LOCATION_WORD = /^location(?![a-z])/;
const LOCATION_ALIASES: Readonly<Record<string, RoutineLocationId>> = {
  "lawn": "lawn",
  "park": "park",
  "squash": "squash-court",
  "squash court": "squash-court",
  "squash-court": "squash-court",
  "gym": "sports-hall",
  "sports hall": "sports-hall",
  "sports-hall": "sports-hall",
  "conference": "conference-room",
  "conference room": "conference-room",
  "conference-room": "conference-room",
  "ballroom": "conference-room",
  "beach": "beach",
  "sunset beach": "beach",
  "rooftop": "rooftop",
  "roof": "rooftop",
  "studio": "studio",
  "black box": "studio",
  "black-box": "studio",
};

/**
 * A camera a routine line can name: the camera views, and the angles of the Auto shot V2 edit.
 * A camera line holds from the line below it until another camera line changes it.
 */
export const ROUTINE_CAMERA_IDS = [
  "front", "back", "side", "three-quarter", "wide", "orbit", "orbit-2", "first-person", "drone",
  "low-front", "high-front", "three-quarter-left", "three-quarter-right",
  "side-left", "side-right", "behind-left", "behind-right",
] as const;
export type RoutineCameraId = typeof ROUTINE_CAMERA_IDS[number];

/** `camera side`, `cam: orbit 2`: the word, then the camera. */
export const CAMERA_WORD = /^(?:camera|cam)(?![a-z])/;
const CAMERA_ALIASES: Readonly<Record<string, RoutineCameraId>> = {
  "pov": "first-person",
  "3/4": "three-quarter",
  "orbit2": "orbit-2",
};

/**
 * The camera a camera line names, `"auto"` for `camera auto` (the export's own choice again),
 * or undefined when the line is not a camera line or names no camera this knows.
 */
export function parseCameraLine(rawLine: string): RoutineCameraId | "auto" | undefined {
  const line = rawLine.trim().toLowerCase();
  if (!CAMERA_WORD.test(line)) return undefined;
  const rest = line.replace(/^(?:camera|cam)\s*:?\s*/, "").trim().replace(/[\s-]+/g, "-");
  if (rest === "auto") return "auto";
  if ((ROUTINE_CAMERA_IDS as readonly string[]).includes(rest)) return rest as RoutineCameraId;
  return CAMERA_ALIASES[rest];
}

/**
 * A camera or a location named at the end of a pattern or turn line, either or both, each with
 * the catch it is taken on: `5 backcrosses, camera side @8`, `5, beach`, `360 lawn`. The
 * comma is optional. The camera's text is left for parseCameraLine to read or refuse.
 */
const CAMERA_CLAUSE = /(?:\s*,\s*|\s+)((?:camera|cam)(?![a-z])[^,@]*?)\s*(?:@\s*(\d+))?\s*$/;
const LOCATION_CLAUSE = /(?:\s*,\s*|\s+)(?:(?:to|location)\s*:?\s*)?(squash[\s-]court|squash|sports[\s-]hall|gym|conference[\s-]room|conference|ballroom|lawn|park|sunset\s+beach|beach|rooftop|roof|studio|black[\s-]box)\s*(?:@\s*(\d+))?\s*$/;
export type LineClauses = {
  rest: string;
  camera?: { text: string; at?: number };
  location?: LineSwitch<RoutineLocationId>;
};
export function splitLineClauses(line: string): LineClauses {
  const clauses: LineClauses = { rest: line };
  for (let found = true; found;) {
    found = false;
    const camera = clauses.camera === undefined ? CAMERA_CLAUSE.exec(clauses.rest) : null;
    if (camera && camera.index > 0) {
      clauses.camera = { text: camera[1].trim(), ...(camera[2] === undefined ? {} : { at: Number(camera[2]) }) };
      clauses.rest = clauses.rest.slice(0, camera.index).trim();
      found = true;
      continue;
    }
    const place = clauses.location === undefined ? LOCATION_CLAUSE.exec(clauses.rest) : null;
    const location = place ? LOCATION_ALIASES[place[1].replace(/\s+/g, " ")] : undefined;
    if (place && place.index > 0 && location !== undefined) {
      clauses.location = { to: location, ...(place[2] === undefined ? {} : { at: Number(place[2]) }) };
      clauses.rest = clauses.rest.slice(0, place.index).trim();
      found = true;
    }
  }
  return clauses;
}

/**
 * A camera's text without a trailing `smooth`, and whether it had one: `camera side smooth`
 * moves the camera to the side over four catches rather than cutting there.
 */
export function splitSmooth(text: string): { text: string; smooth: boolean } {
  const match = /\s+smooth$/i.exec(text.trim());
  return match ? { text: text.trim().slice(0, match.index), smooth: true } : { text: text.trim(), smooth: false };
}

function cameraSwitchAt(beat: number, own: LineSwitch<RoutineCameraId | "auto">, midSpin = false): RoutineCameraSwitch {
  return {
    beat,
    ...(own.to === "auto" ? {} : { camera: own.to }),
    ...(midSpin ? { midSpin: true as const } : {}),
    ...(own.smooth ? { smooth: true as const } : {}),
  };
}

/** The turn a line names, for the object count the routine has: 360, 5 up 360, 2 stage 720. */
function findTurnPreset(cleanLine: string, ballCount: number): TurnPreset | undefined {
  let turnPreset = turnPresetForId(cleanLine) ||
    turnPresetsForBallCount(ballCount).find((preset) =>
      preset.label.toLowerCase() === cleanLine || preset.label.toLowerCase() === `${cleanLine}°`);
  // "3 up 360" and "3up 360" are the same as the label's "3-up 360".
  // `n` is the object count established by the preceding pattern, so "n up"
  // names the full-count preset and "n-2 up" names the lowered preset.
  if (!turnPreset) {
    const normalised = cleanLine
      .replace(/\bn\s*-\s*2\s*-?\s*up\b/g, `${ballCount - 2}-up`)
      .replace(/\bn\s*-?\s*up\b/g, `${ballCount}-up`)
      .replace(/\b(\d+)\s*-?\s*up\b/g, "$1-up");
    turnPreset = turnPresetsForBallCount(ballCount).find((preset) =>
      preset.label.toLowerCase() === normalised || preset.label.toLowerCase() === `${normalised}°`);
  }
  // Word boundaries prevent siteswaps that happen to contain "180", "360", or "720"
  // (such as 57201 or 9360) from being hijacked as turn commands.
  if (!turnPreset && (/\b(?:180|360|720)\b/.test(cleanLine) || /\bturn\b/.test(cleanLine))) {
    const turnCount = /\b720\b/.test(cleanLine) ? "720" : /\b180\b/.test(cleanLine) ? "180" : "360";
    const available = turnPresetsForBallCount(ballCount);
    // "2 stage 720", "two-stage 720" and "staged 720" all mean the two-stage move.
    const staged = /\b(?:2|two)[\s-]?stage\b|\bstaged\b/.test(cleanLine);
    turnPreset = (staged ? available.find((preset) => preset.staged) : undefined) ||
      available.find((preset) => preset.id.includes(turnCount) && preset.up === ballCount && !preset.staged) ||
      available.find((preset) => preset.id.includes(turnCount) && !preset.staged) || available[0];
  }
  return turnPreset;
}

/**
 * Where a turn moves the routine to a location its line names: half way through its first
 * spin, with the props up and the juggler side-on or facing away, so the venue changes
 * behind the turn rather than in the middle of the juggling.
 */
function midSpinBeat(move: FiveUp360): number {
  const window = move.windows[0];
  return window === undefined ? (move.spinStartBeat + move.spinEndBeat) / 2 : (window.startBeat + window.endBeat) / 2;
}

/**
 * A line's name without the camera or location it names, for the trick list: `360 lawn` reads
 * 360, and `5 backcrosses, camera side @8` reads 5 backcrosses.
 */
export function withoutLineSettings(text: string): string {
  const { rest } = splitLineClauses(text.toLowerCase());
  return text.slice(0, rest.length).trim();
}

function parseLocationLine(rawLine: string): RoutineLocationId | undefined {
  const line = rawLine.trim().toLowerCase();
  if (LOCATION_WORD.test(line)) {
    const rest = line.replace(/^location\s*:?\s*/, "").replace(/\s+/g, " ").trim();
    return Object.hasOwn(LOCATION_ALIASES, rest) ? LOCATION_ALIASES[rest] : undefined;
  }
  const normalized = line.replace(/\s+/g, " ");
  return Object.hasOwn(LOCATION_ALIASES, normalized) ? LOCATION_ALIASES[normalized] : undefined;
}

/**
 * The location a routine opens in: the one set by a `location: conference room` (or
 * `gym`, `squash court`, `lawn`) line above the first pattern line, or undefined when
 * the routine opens in the Location picker's own choice. A location line further down
 * changes the location from the line below it on (see RoutineRegion.location).
 */
export function routineLocation(script: string): RoutineLocationId | undefined {
  try {
    return parseScript(script).segments[0]?.location;
  } catch {
    return undefined;
  }
}

// "x3" or "3x" after whitespace at the end of a line (plus a bare "x3" so it reports
// a helpful repeat error instead of a siteswap error, without hijacking "5x" or "5x1").
export const REPEAT_PATTERN = /(?:^x\s*(\d{1,3})|\s+(?:x\s*(\d{1,3})|(\d{1,3})\s*x))$/i;
/** A line may be repeated up to this many times, so a typo cannot build for ever. */
const MAX_REPEAT = 99;

/**
 * The two-throw siteswap a named round pattern asks for: an N-object shower is
 * (2N-1) 1 and its half shower is (2N-3) 3, the shapes the catalogue names
 * "shower" and "half-shower" (51, 71, 91 and 53, 73). The taller throw comes from
 * the right hand unless the line says left, and the lower value is written first
 * so the left hand makes it: "5 ball shower left" is 19, the mirror of 91. A line
 * that names neither hand keeps the side of the shower before it (`leftBefore`), so
 * "5 club shower left / 360 / 5 club shower" stays a left-handed shower throughout.
 *
 * At three objects the half shower's two heights meet at the cascade's own 3, so the
 * three-ball half shower is the cascade with one hand's throws going over the top:
 * 33, the tall hand's 3s on the outside column and the other hand's underneath.
 */
function namedShowerPattern(line: string, ballCount: number, leftBefore = false): ParsedSiteswap | undefined {
  const phrase = /\b(half[\s-]+)?showers?\b/.exec(line);
  if (phrase === null) return undefined;
  const half = phrase[1] !== undefined;
  const rest = line.replace(phrase[0], " ").replace(/\s+/g, " ").trim();
  const count = /\b(\d{1,3})\b/.exec(rest);
  const objects = count === null ? ballCount : Number(count[0]);
  const high = objects * 2 - (half ? 3 : 1);
  const low = half ? 3 : 1;
  if (high < low) {
    throw new Error(`No ${objects}-object half shower: a half shower needs at least three objects.`);
  }
  // Beside "shower" only the object count and the hand may stand. Anything else is
  // left to the ordinary parser, whose error names the line.
  const other = rest
    .replace(count?.[0] ?? "", " ")
    .replace(/\b(left|right)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (other.length > 0) return undefined;
  const highThrow = high.toString(36);
  const lowThrow = low.toString(36);
  const left = /\bleft\b/.test(rest) || (leftBefore && !/\bright\b/.test(rest));
  const pattern = parseSiteswap(left ? `${lowThrow}${highThrow}` : `${highThrow}${lowThrow}`);
  // Equal heights: the tall hand is told apart by its path over the top.
  return high === low ? { ...pattern, outsideIndexes: [left ? 1 : 0] } : pattern;
}

function parseScript(script: string): {
  segments: RoutineSegment[];
  isStop: boolean;
  isStart: boolean;
  stopLineIndex: number;
} {
  const lines = script
    .split("\n")
    .map((text, lineIndex) => ({ text: stripRoutineComment(text).trim().toLowerCase(), lineIndex }))
    .filter((line) => line.text.length > 0)
    // A trailing "x3" or "3x" repeats the line three times, so 360 x10 is ten turns
    // in a row. The copies keep the line index, so the script highlights that line
    // for every repeat of it.
    .flatMap(({ text, lineIndex }) => {
      const repeat = REPEAT_PATTERN.exec(text);
      if (repeat === null) return [{ text, lineIndex }];
      const count = Number(repeat[1] ?? repeat[2] ?? repeat[3]);
      const repeated = text.slice(0, repeat.index).trim();
      if (repeated.length === 0) throw new Error(`Repeat needs a line to repeat: ${text}`);
      if (count < 1 || count > MAX_REPEAT) {
        throw new Error(`Repeat count must be 1 to ${MAX_REPEAT}: ${text}`);
      }
      return Array.from({ length: count }, () => ({ text: repeated, lineIndex }));
    });
  const segments: RoutineSegment[] = [];
  let isStop = false;
  let isStart = false;
  let stopLineIndex = -1;
  let patternCount = 0;
  /** Whether the last named shower was left-handed, for a later one that names no hand. */
  let showerLeft = false;
  // The style reads like a juggler reads the script: a line without a style word
  // carries on with the previous one, so a 360 after backcrosses is thrown from
  // behind the back until a line asks for normal throws again. A routine that
  // never names a style is normal throws, whatever the style selector says.
  let style: ThrowStyle = "standard";
  /** The location set by the last location line so far; unset is the picker's own. */
  let location: RoutineLocationId | undefined;
  /** The camera set by the last camera line so far; unset is the export's own choice. */
  let camera: RoutineCameraId | undefined;
  /** Whether the camera in force was reached with a smooth move. */
  let cameraSmooth = false;
  const smoothFlag = (): { cameraSmooth?: true } => (cameraSmooth ? { cameraSmooth: true } : {});

  for (const { text: line, lineIndex } of lines) {
    if (line === "stop") {
      isStop = true;
      stopLineIndex = lineIndex;
      break; // Anything after stop is ignored.
    }
    if (line === "start") {
      isStart = true;
      continue;
    }
    // A competence line is a setting for the app, which reads it with routineCompetence;
    // it adds no throws.
    if (COMPETENCE_WORD.test(line)) {
      const match = COMPETENCE_PATTERN.exec(line);
      if (!match || Number(match[1]) > 100) {
        throw new Error(`Competence must be a percentage from 0 to 100, as in jc 100 or competence 100: ${line}`);
      }
      continue;
    }
    // A location line adds no throws: it sets the location for every line below it,
    // until another location line changes it, so a routine can move venue between
    // sections. Lines above the first location line keep the Location picker's own.
    if (LOCATION_WORD.test(line) || parseLocationLine(line) !== undefined) {
      const parsed = parseLocationLine(line);
      if (parsed === undefined) {
        throw new Error(`Unknown location in routine (use lawn, park, squash court, gym, conference room, beach, rooftop or studio): ${line}`);
      }
      location = parsed;
      continue;
    }
    // A camera line adds no throws either: it sets the camera an export films every line
    // below it from, until another camera line changes it; `camera auto` hands back to the
    // export's own choice.
    if (CAMERA_WORD.test(line)) {
      const { text: cameraText, smooth } = splitSmooth(line);
      const parsed = parseCameraLine(cameraText);
      if (parsed === undefined) {
        throw new Error(`Unknown camera in routine (use ${ROUTINE_CAMERA_IDS.join(", ")}, pov or auto): ${line}`);
      }
      camera = parsed === "auto" ? undefined : parsed;
      cameraSmooth = smooth;
      continue;
    }

    // A line carries a siteswap, a turn, or nothing but settings. Settings without
    // a siteswap apply to the lines that follow: "club", "backcrosses",
    // "single spins". A prop word also selects the prop for the whole routine,
    // which main.ts picks up before it builds.
    // A pattern or turn line may name a camera or a location of its own, taken part way through
    // the line: on the catch its @ names, or half way (mid-spin in a turn). Either then holds
    // for the lines below, as if written on a line of its own.
    const clauses = splitLineClauses(line);
    let inlineCamera: LineSwitch<RoutineCameraId | "auto"> | undefined;
    if (clauses.camera !== undefined) {
      const { text: cameraText, smooth } = splitSmooth(clauses.camera.text);
      const named = parseCameraLine(cameraText);
      if (named === undefined) {
        throw new Error(`Unknown camera in routine (use ${ROUTINE_CAMERA_IDS.join(", ")}, pov or auto): ${line}`);
      }
      inlineCamera = {
        to: named,
        ...(clauses.camera.at === undefined ? {} : { at: clauses.camera.at }),
        ...(smooth ? { smooth: true as const } : {}),
      };
    }
    const inlineLocation = clauses.location;
    for (const own of [inlineCamera, inlineLocation]) {
      if (own?.at !== undefined && own.at < 1) throw new Error(`A catch number starts at @1: ${line}`);
    }
    /** A pattern segment, marked with the line's own camera and location, which hold below it. */
    const withSettings = (segment: RoutineLine): RoutineLine => {
      if (inlineCamera !== undefined) {
        camera = inlineCamera.to === "auto" ? undefined : inlineCamera.to;
        cameraSmooth = inlineCamera.smooth === true;
      }
      if (inlineLocation !== undefined) location = inlineLocation.to;
      return {
        ...segment,
        ...(inlineCamera === undefined ? {} : { cameraSwitch: inlineCamera }),
        ...(inlineLocation === undefined ? {} : { locationSwitch: inlineLocation }),
      };
    };
    const extractedOverrides = extractThrowOverrides(clauses.rest);
    const lineWithoutOverrides = extractedOverrides ? extractedOverrides.withoutOverrides : clauses.rest;
    let cleanLine = lineWithoutOverrides.replace(/\b(club|clubs|ball|balls|ring|rings|object|objects)\b/g, "");
    let spin: number | undefined;
    // A line that names only a look repeats the pattern in force, so a routine
    // reads as sections: 7 / flats / singles / doubles. A prop word on its own is a
    // setting only, and adds no throws.
    let lookOnly = false;
    // "normal" ("normal throws", "standard") on its own is not just another look:
    // it means normal juggling again, the base cascade, so a line can leave a
    // synchronous or backcross section and come back to the ordinary pattern.
    let normalLook = false;
    const spinMatch = SPIN_PATTERN.exec(cleanLine);
    if (spinMatch) {
      lookOnly = true;
      // "no spins" is flat, the rest are looked up by their singular spelling,
      // and "auto" (or "auto spins") leaves the count to the value family.
      const word = spinMatch[0].startsWith("no ") ? "flat" : spinMatch[1].replace(/s$/, "");
      spin = word === "auto" ? undefined : SPIN_WORDS[word];
      cleanLine = cleanLine.replace(spinMatch[0], "");
    }
    if (cleanLine.includes("backcross")) {
      lookOnly = true;
      style = "backcross";
      cleanLine = cleanLine.replace(/backcrosses|backcross/g, "");
    } else if (cleanLine.includes("overhead")) {
      lookOnly = true;
      style = "overhead";
      cleanLine = cleanLine.replace(/overhead throws|overheads|overhead/g, "");
    } else if (/\bmills(?:\s+mess)?\b/.test(cleanLine)) {
      lookOnly = true;
      style = "millsMess";
      cleanLine = cleanLine.replace(/\bmills(?:\s+mess)?\b/g, "");
    } else if (REVERSE_BODY_THROW_WORDS.test(cleanLine)) {
      // Before the plain body throws, whose words it contains.
      lookOnly = true;
      style = "trebla";
      cleanLine = cleanLine.replace(REVERSE_BODY_THROW_WORDS, "");
    } else if (BODY_THROW_WORDS.test(cleanLine)) {
      lookOnly = true;
      style = "albert";
      cleanLine = cleanLine.replace(BODY_THROW_WORDS, "");
    } else if (cleanLine.includes("normal") || cleanLine.includes("standard")) {
      lookOnly = true;
      normalLook = true;
      style = "standard";
      cleanLine = cleanLine.replace(/normal throws|normal|standard throws|standard/g, "");
    }
    cleanLine = cleanLine.replace(/\s+/g, " ").trim();
    // Anything still saying spins is a phrase the parser does not know, and saying
    // so beats the siteswap error that would follow.
    if (/\bspins?\b/.test(cleanLine)) {
      throw new Error(`Unknown spin in routine: ${line}`);
    }
    const previous = segments.filter((segment) => segment.kind === "pattern").at(-1);
    if (cleanLine.length === 0) {
      if (!lookOnly) {
        if (inlineCamera !== undefined || inlineLocation !== undefined) {
          throw new Error(`A camera or location goes on a line of its own, or on a pattern or turn line: ${line}`);
        }
        continue;
      }
      if (!previous) throw new Error(`A look on its own needs a pattern before it: ${line}`);
      // A look on its own repeats the pattern in force, so a routine reads as
      // sections: 7 / flats / singles / doubles is one cascade in four looks.
      // "normal" is the exception: it is the base cascade again, so a line can step
      // back from a synchronous pattern to ordinary juggling.
      const pattern = normalLook ? basePattern(ballCountOf(previous.pattern)) : previous.pattern;
      segments.push(withSettings({ kind: "pattern", lineIndex, style, spin, pattern, startIndex: patternCount++, visible: 0, throws: 0, bridge: 0, location, camera, ...smoothFlag() }));
      continue;
    }

    let ballCount = 3;
    if (previous) {
      const validation = validateSiteswap(previous.pattern);
      if (validation.valid) ballCount = validation.ballCount;
    }

    // A named round pattern supplies its own two-throw siteswap: "5 ball shower"
    // builds 91 and "5 ball half shower" builds 73, either left-handed when the
    // line says so. Without an object count the line keeps the routine's own.
    const namedShower = namedShowerPattern(cleanLine, ballCount, showerLeft);
    if (namedShower !== undefined) {
      showerLeft = namedShower.values[0] < namedShower.values[1] ||
        (namedShower.outsideIndexes?.[0] ?? 0) === 1;
      segments.push(withSettings({
        kind: "pattern", lineIndex, style, spin, pattern: namedShower,
        startIndex: patternCount++, startOnRight: true, visible: 0, throws: 0, bridge: 0, location, camera, ...smoothFlag(),
      }));
      continue;
    }

    const turnPreset = findTurnPreset(cleanLine, ballCount);

    if (turnPreset) {
      if (!previous) throw new Error("Turn cannot be the first item in a routine.");
      // A turn takes its own camera and location mid-spin, while the props are up.
      if (inlineCamera?.at !== undefined || inlineLocation?.at !== undefined) {
        throw new Error(`A turn changes camera and location mid-spin, so it takes no catch number: ${line}`);
      }
      const switchTo = inlineLocation?.to;
      // Turning in the style already running keeps the arm, the release and the
      // club flight in a backcross turn consistent.
      const tempo = defaultTempoForSiteswap(previous.pattern.values, style);
      const template = buildTurnRoutine(turnPreset.id, tempo);
      const move = template.fiveUp360!;
      // Material throws the turn replaces, less the extra recovery throws it brings
      // back for props it held: those come out of thin air, so the following line
      // still shows its full run of catches.
      let eaten = 0;
      for (const events of template.eventsByBall.values()) {
        const tail = events.filter((event) => event.beat >= move.launchStartBeat);
        const boundary = tail.findIndex((event) => event.beat >= move.resumeBeat);
        const count = boundary < 0 ? tail.length : boundary;
        eaten += count - (tail.slice(0, count).some(isHoldEvent) ? 1 : 0);
      }
      // Straight out of a two-throw shower (51, 73, b3, 91, d1), a full turn is thrown
      // as the shower itself: see showerTurnBridges. A 180 and the two-stage 720 keep
      // the template, whose catches they need.
      const last = segments.at(-1);
      const showerHeld = last?.kind === "pattern" && !last.pattern.synchronousPairs &&
        last.pattern.values.length === 2 && last.pattern.values[0] !== last.pattern.values[1] &&
        turnPreset.turns !== 0.5 && !turnPreset.staged && (turnPreset.up === turnPreset.ballCount - 2 || turnPreset.up === turnPreset.ballCount)
        ? (turnPreset.up === turnPreset.ballCount ? 0 : 2) as 0 | 2
        : undefined;
      segments.push({
        kind: "turn", lineIndex, style, spin, presetId: turnPreset.id, tempo, location, camera, ...smoothFlag(),
        ...(switchTo === undefined ? {} : { switchTo }),
        ...(inlineCamera === undefined ? {} : { cameraSwitch: inlineCamera }),
        // A shower turn's throws are the shower's own, so the next line keeps all of its.
        eaten: showerHeld === undefined ? eaten : 0,
        ...(showerHeld === undefined ? {} : { showerHeld }),
      });
      // The lines below the turn are filmed where it took the routine, from its camera.
      if (switchTo !== undefined) location = switchTo;
      if (inlineCamera !== undefined) {
        camera = inlineCamera.to === "auto" ? undefined : inlineCamera.to;
        cameraSmooth = inlineCamera.smooth === true;
      }
      continue;
    }

    let pattern: ParsedSiteswap;
    try {
      pattern = parseSiteswap(cleanLine);
    } catch (error) {
      throw new Error(`Line ${lineIndex + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (extractedOverrides) {
      const overrides = parseThrowOverrideClauses(extractedOverrides.overrideText, pattern);
      if (!overrides) {
        throw new Error(`Line ${lineIndex + 1}: Could not read throw settings "${extractedOverrides.overrideText}"`);
      }
      pattern.throwOverrides = overrides;
    }
    const validation = validateSiteswap(pattern);
    if (!validation.valid) {
      // A line left holding a word is nearly always a misspelled style or setting
      // ("backrosses" for "backcrosses") rather than a base-36 siteswap of those
      // letters, so say so instead of only reporting the average it gave away.
      const word = /[a-z]{4,}/.exec(cleanLine)?.[0];
      const hint = word === undefined
        ? ""
        : ` "${word}" reads as a word, not a siteswap: check the spelling before treating it as throws.`;
      throw new Error(`Invalid pattern in routine: ${line} - ${validation.reason}${hint}`);
    }
    segments.push(withSettings({ kind: "pattern", lineIndex, style, spin, pattern, startIndex: patternCount++, visible: 0, throws: 0, bridge: 0, location, camera, ...smoothFlag() }));
  }

  return { segments, isStop, isStart, stopLineIndex };
}

/**
 * The hand that throws a two-throw shower's tall throw in the stretch before a turn,
 * or undefined when the line is not a shower of that kind.
 */
function showerTallHand(schedule: Schedule, pattern: ParsedSiteswap, from: number, to: number): Hand | undefined {
  if (pattern.synchronousPairs || pattern.values.length !== 2) return undefined;
  const [first, second] = pattern.values;
  if (first === second) return undefined;
  const tall = Math.max(first, second);
  return schedule.events.findLast(event =>
    event.beat >= from - 1e-6 && event.beat < to - 1e-6 && event.value === tall && Number.isFinite(event.catchBeat))
    ?.sourceHand;
}

/** Keep every physical action outside the spin: see buildTurnRoutine. */
const SHOWER_TURN_RELEASE_MARGIN = 0.26;
const SHOWER_TURN_CATCH_MARGIN = 0.08;
/**
 * Beats between the spin ending and the first prop caught after it: the hands have to
 * come out of the spin and reach for it, or the prop is taken by a hand still turning.
 */
const SHOWER_TURN_SETTLE = 0.3;
/** How long each kind of turn takes, in seconds (see buildTurnRoutine). */
const SPIN_SECONDS: Record<number, number> = { 0.5: 0.24, 1: 0.43, 2: 0.78 };

/**
 * Makes the time for a turn thrown straight out of a shower (see showerTurnBridges).
 * The builder laid its throws out on the beat: the shower, raised, until every prop
 * but the held ones is up, then the holds at `holdBeat`. Here the holds are drawn out
 * for as long as the spin takes - everything from the middle of the holds on moves
 * later by that much, so the props in the air fly longer and higher - and the spin is
 * named as a turn, so the juggler pirouettes and the camera and facing follow it.
 */
function throwShowerTurn(
  schedule: Schedule,
  segment: RoutineTurn,
  held: 0 | 2,
  holdBeat: number,
  launchBeat: number,
): { move: FiveUp360; stretchAt: number; delta: number } {
  const preset = turnPresetForId(segment.presetId)!;
  const secondsPerBeat = 60 / segment.tempo;
  const dwell = effectiveDwellBeats(preset.ballCount);
  const spinBeats = SPIN_SECONDS[preset.turns] / secondsPerBeat;
  const lastUp = holdBeat - 1;
  // With a prop in each hand the spin waits for the second one to be caught; with
  // empty hands it only waits for the last up to leave.
  const spinStart = held === 2
    ? Math.max(lastUp + SHOWER_TURN_RELEASE_MARGIN, holdBeat + 1 - dwell + SHOWER_TURN_CATCH_MARGIN)
    : lastUp + SHOWER_TURN_RELEASE_MARGIN;
  const spinEnd = spinStart + spinBeats;
  // The first throw after the holds is two beats after they begin; with empty hands
  // the prop it throws has to be caught after the spin too.
  const resumeNeeded = held === 2
    ? spinEnd + SHOWER_TURN_SETTLE
    : spinEnd + SHOWER_TURN_SETTLE + dwell;
  const delta = Math.max(0, resumeNeeded - (holdBeat + 2));
  const stretchAt = held === 2 ? holdBeat + 1.5 : holdBeat + 1;
  if (delta > 0) {
    const later = (beat: number) => beat >= stretchAt - 1e-9 ? beat + delta : beat;
    for (const events of schedule.eventsByBall.values()) {
      for (const event of events) {
        event.beat = later(event.beat);
        if (Number.isFinite(event.catchBeat)) event.catchBeat = later(event.catchBeat);
        if (event.nextCatchBeat !== undefined && Number.isFinite(event.nextCatchBeat)) {
          event.nextCatchBeat = later(event.nextCatchBeat);
        }
      }
    }
    schedule.events.sort((a, b) => a.beat - b.beat || a.ballId - b.ballId);
  }
  const resumeBeat = holdBeat + 2 + delta;
  const apexHeight = Math.max(...schedule.events
    .filter(event => event.beat >= launchBeat - 1e-6 && event.beat < resumeBeat && Number.isFinite(event.catchBeat) && !isHoldEvent(event))
    .map(event => {
      const velocity = eventVelocity({ ...event, competence: 1 }, secondsPerBeat, false);
      return eventReleasePosition(event).y + Math.max(0, velocity.y) ** 2 / (2 * 9.81);
    }));
  const move: FiveUp360 = {
    id: preset.id, label: `${preset.ballCount} balls × ${preset.label}`, ballCount: preset.ballCount,
    up: preset.up, turns: preset.turns, tempo: segment.tempo, apexHeight,
    launchStartBeat: launchBeat, spinStartBeat: spinStart, spinEndBeat: spinEnd, resumeBeat,
    windows: [{ startBeat: spinStart, endBeat: spinEnd, turns: preset.turns, airborne: preset.up }],
  };
  schedule.turns = [...scheduledTurns(schedule), move];
  schedule.fiveUp360 = move;
  stampScheduleFacing(schedule);
  return { move, stretchAt, delta };
}

/** Whether a pattern is the plain cascade (or fountain) of this many props. */
function isCascade(pattern: ParsedSiteswap, ballCount: number): boolean {
  return !pattern.synchronousPairs && pattern.values.every(value => value === ballCount);
}

/**
 * Give every line its own catches, plus the throws a following turn replaces.
 * A turn's set-up throws take the slots of the following line's first throws,
 * so that line needs that many extra throws to still show a full run of its own.
 *
 * A turn into anything but a cascade takes them from a cascade laid for it instead.
 * Thrown from the next line's material, each prop had to stay up until that pattern
 * threw it again: a 360 from five clubs into 97531 went 13 metres up. A turn out of a
 * synchronous line is thrown from that line and only lands in a cascade; one out of a
 * two-throw pattern keeps that pattern's own shape.
 */
function assignThrows(segments: RoutineSegment[]): void {
  const lines = segments.filter((segment): segment is RoutineLine => segment.kind === "pattern");
  if (lines.length === 0) throw new Error("No standard patterns found in routine.");
  const firstValidation = validateSiteswap(lines[0].pattern);
  const ballCount = firstValidation.valid ? firstValidation.ballCount : 0;
  let pending = 0;
  let previousLine: RoutineLine | undefined;
  for (const [index, segment] of segments.entries()) {
    if (segment.kind === "turn") {
      const nextLine = segments.slice(index + 1).find((later): later is RoutineLine => later.kind === "pattern");
      if (previousLine && nextLine && !isCascade(nextLine.pattern, ballCount) &&
        !previousLine.pattern.synchronousPairs && previousLine.pattern.values.length !== 2) {
        segment.inCascade = true;
        previousLine.turnCascade = (previousLine.turnCascade ?? 0) + segment.eaten;
      } else if (previousLine?.pattern.synchronousPairs && nextLine && !nextLine.pattern.synchronousPairs && !isCascade(nextLine.pattern, ballCount)) {
        // The turn is thrown out of the synchronous line, and lands in a round of cascade.
        previousLine.turnCascade = ballCount;
        pending += segment.eaten;
      } else {
        pending += segment.eaten;
      }
      continue;
    }
    previousLine = segment;
    const cycles = Math.max(2, Math.floor((ballCount * 2) / segment.pattern.values.length));
    segment.visible = cycles * segment.pattern.values.length;
    segment.throws = segment.visible + wholeCycles(segment, pending);
    pending = 0;
  }
  if (pending > 0) {
    // A turn at the end of the routine has no following line to take the
    // template's first recovery throw from, so its last line keeps one more throw
    // per ball.
    const trailingTurns = segments
      .slice(segments.findLastIndex(segment => segment.kind === "pattern") + 1)
      .filter(segment => segment.kind === "turn").length;
    lines.at(-1)!.throws += wholeCycles(lines.at(-1)!, pending + trailingTurns * ballCount);
  }
}

/**
 * A synchronous line is built in whole cycles of its pattern, so the throws a turn takes
 * from it come in whole cycles too: five eaten throws from (6x,4)* after a five-club turn
 * left the line ending part-way through (6x,4)(4,6x), and every hand after it out of step
 * with the props landing in it - the cascade after it came out as one club passed between
 * the hands while the others were held.
 */
function wholeCycles(line: RoutineLine, throws: number): number {
  const period = line.pattern.values.length;
  return line.pattern.synchronousPairs ? Math.ceil(throws / period) * period : throws;
}

/** What is wrong with one script line, read on its own below a pattern of `propCount` props. */
export function routineLineError(line: string, propCount: number): string | undefined {
  try {
    parseScript(`${propCount.toString(36)}\n${line}`);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * The script line a failed build blames, when the message is the siteswap error.
 * The caller matches this back to the editor so it can mark the line itself.
 */
export function invalidPatternLine(message: string): string | undefined {
  return /^Invalid pattern in routine: (.*?) - /.exec(message)?.[1];
}

/**
 * Every 0-based line index in `script` blamed by a routine build error message.
 * Covers `Line N:` errors (siteswap parse errors, `@catch` bounds), `Invalid pattern in
 * routine: <line> - ...`, setting/repeat errors ending in `: <line>`, first-line turn errors,
 * and `Could not find a smooth way into pattern <source>`.
 */
export function routineErrorLineIndices(script: string, message: string): number[] {
  const rawLines = script.split("\n");
  const normalized = rawLines.map((line, index) => ({
    index,
    text: stripRoutineComment(line).trim().toLowerCase(),
  }));

  const explicitLine = /^Line (\d+)\b/i.exec(message);
  if (explicitLine) {
    const index = Number(explicitLine[1]) - 1;
    return index >= 0 && index < rawLines.length ? [index] : [];
  }

  const blamedPattern = invalidPatternLine(message);
  if (blamedPattern !== undefined) {
    return normalized.filter(entry => entry.text === blamedPattern).map(entry => entry.index);
  }

  const transitionTarget = /^Could not find a smooth way into pattern (\S+)/.exec(message)?.[1]?.toLowerCase();
  if (transitionTarget !== undefined) {
    return normalized
      .filter(entry => entry.text === transitionTarget || entry.text.split(/\s+/).includes(transitionTarget))
      .map(entry => entry.index);
  }

  if (/^Turn cannot be the first item in a routine\./.test(message)) {
    const firstTurn = normalized.find(entry => /\b(?:180|360|720|turn)\b/.test(entry.text));
    return firstTurn ? [firstTurn.index] : [];
  }

  const trailingLine = /:\s+(.+)$/.exec(message)?.[1]?.trim().toLowerCase();
  if (trailingLine !== undefined) {
    const matches = normalized.filter(entry => entry.text === trailingLine).map(entry => entry.index);
    if (matches.length > 0) return matches;
  }

  return [];
}

/**
 * The patterns a script's lines juggle, each once, read without building the routine, so
 * the page can set up for it before it compiles. Empty for a script that does not read.
 */
export function routinePatterns(script: string): ParsedSiteswap[] {
  try {
    const patterns = new Map<string, ParsedSiteswap>();
    for (const segment of parseScript(script).segments) {
      if (segment.kind === "pattern") patterns.set(segment.pattern.source, segment.pattern);
    }
    return [...patterns.values()];
  } catch {
    return [];
  }
}

/**
 * Builds a routine from a script. The script alone decides the look: a line
 * names its style and spin, and unstated styles carry on from the line before.
 */
export function buildRoutineScript(script: string): RoutineScriptResult {
  const usual = buildBridgedRoutine(script);
  const competence = routineCompetence(script);
  const competences = competence === 100 ? [1] : CHECKED_COMPETENCES;
  if (collidingRegions(usual, competences).size === 0) return usual;
  // Bridges only mend the joins. A line whose siteswap collides by itself is given
  // settings of its own that clear it, and the other lines keep the usual ones.
  const fits = lineFits(script, competences, competence === undefined);
  const builds = fits.size > 0 ? [usual, buildBridgedRoutine(script, fits)] : [usual];
  // Compared as they will play: the one that collides least, then the one that needs the
  // fewest perfect throws.
  const scored = builds.map(build => {
    if (competence === undefined) perfectCollidingRegions(build);
    return {
      build,
      colliding: collidingRegions(build, competences).size,
      perfect: build.schedule.events.filter(event => event.perfect).length,
    };
  });
  const best = scored.sort((a, b) => a.colliding - b.colliding || a.perfect - b.perfect)[0];
  if (best.colliding > 0) separateCollidingRegions(best.build, competences);
  return best.build;
}

/** How long before a line the throws that can meet its first ones are made, in beats. */
const JOIN_BEATS = 12;

/**
 * Moves throws of a routine that still collide, whatever its bridges and settings, into lanes of their own, as a turn
 * or a change of style put into a running pattern does. Each line lays out its own throws, so the last of one can
 * meet the first of the next. Kept only if fewer stretches collide for it.
 */
function separateCollidingRegions(result: RoutineScriptResult, competences: readonly number[]): void {
  const { schedule, regions, totalBeats } = result;
  const before = schedule.events.map(event => ({ event, depthOffset: event.depthOffset, nextDepthOffset: event.nextDepthOffset }));
  const collidingBefore = collidingRegions(result, competences).size;
  for (let pass = 0; pass < 3; pass++) {
    const colliding = collidingRegions(result, competences);
    if (colliding.size === 0) return;
    atCheckedCompetences(schedule, () => {
      for (const index of colliding) {
        const { startBeat, endBeat, tempo } = regions[index];
        const from = Math.max(0, startBeat - JOIN_BEATS);
        separateStyleSwitch(schedule, from, 60 / tempo, false, Math.min(endBeat, totalBeats) - from);
      }
    }, competences);
  }
  if (collidingRegions(result, competences).size < collidingBefore) return;
  for (const { event, depthOffset, nextDepthOffset } of before) Object.assign(event, { depthOffset, nextDepthOffset });
}

/**
 * Gives perfect throws to the stretches of a routine that still collide at 95% but not at
 * 100%, as where two lines meet. The props already in the air there need them too, which can
 * reach into the stretch before, so it is checked again until nothing new collides.
 */
function perfectCollidingRegions(result: RoutineScriptResult): void {
  const { schedule, regions } = result;
  const done = collidingRegions(result, [1]);
  for (;;) {
    const colliding = [...collidingRegions(result, CHECKED_COMPETENCES)].filter(index => !done.has(index));
    if (colliding.length === 0) return;
    for (const index of colliding) {
      done.add(index);
      const { startBeat, endBeat } = regions[index];
      for (const event of schedule.events) {
        if (event.beat < endBeat && event.catchBeat > startBeat) event.perfect = true;
      }
    }
  }
}

/** What a line whose siteswap collides by itself is juggled with instead. */
type LineFit = { fit?: PatternFit; perfect: boolean };

/**
 * The lines that need settings of their own, by their line index in the script. Only a
 * script that sets no competence lets a line have perfect throws the others do not.
 */
function lineFits(script: string, competences: readonly number[], allowPerfect: boolean): Map<number, LineFit> {
  const usual = liveFit();
  const bySource = new Map<string, LineFit>();
  const fits = new Map<number, LineFit>();
  for (const segment of parseScript(script).segments) {
    if (segment.kind !== "pattern" || (segment.style !== "standard" && segment.style !== "millsMess")) continue;
    const key = `${segment.style} ${segment.pattern.source}`;
    let line = bySource.get(key);
    if (line === undefined) {
      const { fit, perfect } = patternFit(withoutOverrides(segment.pattern), usual, competences, segment.style);
      line = { fit: fit === usual ? undefined : fit, perfect: perfect && allowPerfect };
      bySource.set(key, line);
    }
    if (line.fit !== undefined || line.perfect) fits.set(segment.lineIndex, line);
  }
  return fits;
}

/** Builds a routine, trying other bridges wherever the first choice puts props through each other. */
function buildBridgedRoutine(script: string, fits?: Map<number, LineFit>): RoutineScriptResult {
  // An empty list of choices is every join's own first choice, and asks the builders
  // to list each join's alternatives as well.
  const first = buildRoutineAttempt(script, [], fits);
  let attempt = first;
  let hit = routineCollision(attempt.result, 0);
  if (hit === undefined) return first.result;
  // The builder's own bridge puts two props through each other somewhere. Each join
  // offers other legal bridges: try them at the join the collision belongs to, and
  // keep the first routine that flies clean. A collision further on means the join
  // before it is now clean, so the search moves on to the next join. A join that runs
  // out of alternatives goes back to its first choice, since its bridge was not what
  // collided, and the search carries on past that collision to the joins after it.
  const choices = first.joinBeats.map(() => 0);
  const exhausted = new Set<number>();
  /** Per join, the alternatives still to try, most promising first. */
  const queues = new Map<number, number[]>();
  let skipBefore = 0;
  for (let tries = 0; hit !== undefined && tries < MAX_BRIDGE_ATTEMPTS; tries++) {
    const beat = hit;
    // The join whose bridge is the last one thrown before the collision, or the one
    // before it once that has run out: a bridge decides which prop is where for the
    // whole line after it, so the line's own end can depend on it.
    const owner = attempt.joinBeats.findLastIndex(joinBeat => joinBeat <= beat + 1e-6);
    const join = [owner, owner - 1].find(index => index >= 0 && !exhausted.has(index)) ?? -1;
    const lookPast = () => {
      skipBefore = beat + 1e-3;
      hit = routineCollision(attempt.result, skipBefore);
    };
    if (join < 0) {
      lookPast();
      continue;
    }
    if (!queues.has(join)) queues.set(join, promisingAlternatives(attempt, join, beat));
    const next = queues.get(join)!.shift();
    if (next !== undefined) {
      choices[join] = next;
    } else {
      exhausted.add(join);
      if (choices[join] === 0) {
        lookPast();
        continue;
      }
      choices[join] = 0;
    }
    try {
      attempt = buildRoutineAttempt(script, choices, fits);
    } catch {
      // An alternative that cannot be built (a turn with no room, say) is skipped.
      continue;
    }
    hit = routineCollision(attempt.result, skipBefore);
  }
  if (hit === undefined && skipBefore === 0) return attempt.result;
  // Some collision could not be bridged away. Keep whichever build collides in fewer
  // lines, the builder's own choice when they tie.
  return collidingRegions(attempt.result).size < collidingRegions(first.result).size ? attempt.result : first.result;
}

/**
 * The alternatives worth trying at a join for a collision at `beat`, most promising
 * first. A bridge that throws exactly what the first choice threw up to the collision
 * cannot change it, so only those that part from the first choice by then are kept,
 * the earliest to part first: the throws that collided are usually the bridge's own.
 */
function promisingAlternatives(attempt: ReturnType<typeof buildRoutineAttempt>, join: number, beat: number): number[] {
  const options = attempt.alternatives[join] ?? [];
  const primary = options[0] ?? [];
  const joinBeat = attempt.joinBeats[join];
  const parting = (option: string[]) => {
    const length = Math.min(option.length, primary.length);
    const index = option.slice(0, length).findIndex((entry, step) => entry !== primary[step]);
    return index < 0 ? length : index;
  };
  return options
    .map((option, index) => ({ index, parts: parting(option) }))
    .filter(({ index, parts }) => index > 0 && joinBeat + parts <= beat + 1)
    .sort((a, b) => a.parts - b.parts || a.index - b.index)
    .map(({ index }) => index);
}

/** How many alternative bridges a routine build may try before settling. */
const MAX_BRIDGE_ATTEMPTS = 24;

/**
 * Runs `check` at perfect throws and at the app's default 95% competence. A routine
 * whose throws reach 13 is only held to perfect throws: nobody juggles that high a
 * little off and stays clear, unless `levels` says otherwise. A line given perfect throws
 * always has them. The events' own competence is put back afterwards.
 */
function atCheckedCompetences(schedule: Schedule, check: (competence: number) => void, levels?: readonly number[]): void {
  const tallest = Math.max(0, ...schedule.events.filter(event => Number.isFinite(event.catchBeat)).map(event => event.value));
  const competences = levels ?? (tallest >= 13 ? [1] : CHECKED_COMPETENCES);
  const saved = schedule.events.map(event => [event.competence, event.patternBallCount] as const);
  try {
    for (const competence of competences) {
      for (const event of schedule.events) {
        event.competence = event.perfect ? 1 : competence;
        event.patternBallCount = schedule.ballCount;
      }
      check(competence);
    }
  } finally {
    schedule.events.forEach((event, index) => {
      const [competence, patternBallCount] = saved[index];
      if (competence === undefined) delete event.competence; else event.competence = competence;
      if (patternBallCount === undefined) delete event.patternBallCount; else event.patternBallCount = patternBallCount;
    });
  }
}

/** The beat of the first flight collision at or after `fromBeat`, if any. */
function routineCollision(result: RoutineScriptResult, fromBeat: number): number | undefined {
  const { schedule, regions, totalBeats } = result;
  let first: number | undefined;
  atCheckedCompetences(schedule, () => {
    for (const region of regions) {
      const end = Number.isFinite(region.endBeat) ? region.endBeat : totalBeats;
      if (end <= fromBeat) continue;
      if (first !== undefined && region.startBeat >= first) break;
      const collision = findFlightCollision(schedule, Math.max(region.startBeat, fromBeat), end, 60 / region.tempo, false);
      if (collision !== undefined) {
        first = Math.min(first ?? Infinity, collision.beat);
        break;
      }
    }
  });
  return first;
}

/** Which of a routine's regions have a collision in them, by index. */
function collidingRegions(result: RoutineScriptResult, competences?: readonly number[]): Set<number> {
  const { schedule, regions, totalBeats } = result;
  const colliding = new Set<number>();
  atCheckedCompetences(schedule, () => {
    regions.forEach((region, index) => {
      if (colliding.has(index)) return;
      const end = Number.isFinite(region.endBeat) ? region.endBeat : totalBeats;
      if (findFlightCollision(schedule, region.startBeat, end, 60 / region.tempo, false)) colliding.add(index);
    });
  }, competences);
  return colliding;
}

/** As long as any line is checked for, which is far longer than one lasts. */
const LINE_BEATS = 160;

/** Keeps the throws of each line with settings of its own clear of each other, at the line's fit and tempo. */
function settleLines(lines: readonly RoutineLine[], fits?: Map<number, LineFit>): void {
  const usual = liveFit();
  try {
    for (const { pattern, style, lineIndex } of lines) {
      if (!pattern.throwOverrides) continue;
      setLiveFit(fits?.get(lineIndex)?.fit ?? usual);
      settleThrowLanes(pattern, CHECKED_COMPETENCES, 60 / defaultTempoForPattern(pattern, style), style, LINE_BEATS);
    }
  } finally {
    setLiveFit(usual);
  }
}

function buildRoutineAttempt(script: string, bridgeChoices: number[], fits?: Map<number, LineFit>): {
  result: RoutineScriptResult;
  /** Where each join's bridge begins, in the final timeline. */
  joinBeats: number[];
  /** Per join, each alternative bridge as one entry per beat; the first is the default. */
  alternatives: string[][][];
} {
  const { segments, stopLineIndex } = parseScript(script);
  // A turn after a synchronous line is allowed. A continuation of that pattern below
  // gives insertTurn the same bridge material as the live Run Turn button.
  const lines = segments.filter((segment): segment is RoutineLine => segment.kind === "pattern");
  assignThrows(segments);
  settleLines(lines, fits);

  const firstValidation = validateSiteswap(lines[0].pattern);
  const ballCount = firstValidation.valid ? firstValidation.ballCount : 0;
  const maximumThrow = Math.max(ballCount, ...lines.flatMap((line) => line.pattern.values));
  // Run Turn keeps the active pattern going while it finds one cut per prop and a
  // matching set of return slots. Give a synchronous line the same continuation when
  // a turn follows it, so the turn is spliced into synchronous throws rather than into
  // the pre-built bridge to the next routine line. A whole number of pattern periods
  // keeps the phase unchanged when that later bridge begins.
  const synchronousTurnPadding = (pattern: ParsedSiteswap): number => {
    const requiredBeats = maximumThrow + 2 + ballCount * 4;
    const period = pattern.values.length;
    return Math.ceil(requiredBeats / period) * period;
  };
  const buildPatterns: ParsedSiteswap[] = [];
  const throwsPerPattern: number[] = [];
  const startOnRight: (boolean | undefined)[] = [];
  /** Lines whose bridge throws a turn straight out of the shower before it. */
  const showerTurns: (ShowerTurn | undefined)[] = [];
  for (const [index, segment] of segments.entries()) {
    if (segment.kind !== "pattern") continue;
    segment.startIndex = buildPatterns.length;
    buildPatterns.push(segment.pattern);
    throwsPerPattern.push(segment.throws);
    startOnRight.push(segment.startOnRight);
    const turnBefore = segments[index - 1];
    showerTurns.push(turnBefore?.kind === "turn" && turnBefore.showerHeld !== undefined
      ? { held: turnBefore.showerHeld }
      : undefined);
    if (segment.pattern.synchronousPairs && segments[index + 1]?.kind === "turn") {
      buildPatterns.push(segment.pattern);
      throwsPerPattern.push(synchronousTurnPadding(segment.pattern));
      startOnRight.push(undefined);
      showerTurns.push(undefined);
    }
    if (segment.turnCascade !== undefined) {
      buildPatterns.push(parseSiteswap(ballCount.toString(36)));
      throwsPerPattern.push(segment.turnCascade);
      startOnRight.push(undefined);
      showerTurns.push(undefined);
    }
  }

  const totalThrows = throwsPerPattern.reduce((sum, throws) => sum + throws, 0);
  const routine = buildContinuousRoutine(buildPatterns, {
    throwsPerPattern,
    startOnRight,
    showerTurns,
    durationBeats: totalThrows,
    stopAtEnd: true,
    startFromHeld: true,
    bridgeChoices,
  });
  // Beat space, and already past each pattern's bridging throws.
  const starts = routine.patternStartBeats;
  // Where each join's bridging throws begin: right after the previous pattern's own
  // throws, and for the exit, after the last one's.
  // Where each shower turn's holds begin, per pattern, in the same beat space.
  const showerHolds = [...routine.showerTurnHolds];
  const joinBeats = [...starts.map((_start, index) => index === 0
    ? 0
    : starts[index - 1] + throwsPerPattern[index - 1]),
  starts.at(-1)! + throwsPerPattern.at(-1)!];
  lines.forEach((line, index) => {
    line.bridge = index === 0
      ? 0
      : starts[line.startIndex] - (starts[lines[index - 1].startIndex] + lines[index - 1].throws);
  });

  let schedule = routine.schedule;
  const turnBeats: { launchBeat: number; resumeBeat: number; usesPatternBuffer: boolean; switchBeat: number }[] = [];
  // Where the previous line's own throws start, in the current timeline.
  let lineStartBeat = starts[0];
  let previousPattern = lines[0];
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index];
    const previous = segments[index - 1];
    if (segment.kind === "pattern") {
      lineStartBeat = previous?.kind === "turn" && !turnBeats.at(-1)!.usesPatternBuffer
        ? turnBeats.at(-1)!.resumeBeat
        : starts[segment.startIndex];
      previousPattern = segment;
      continue;
    }
    // A turn straight out of a shower was thrown by the builder as the shower itself;
    // here it only needs the time for the spin, and to be named a turn.
    const turnFollowing = segments[index + 1];
    const showerHold = segment.showerHeld !== undefined && turnFollowing?.kind === "pattern"
      ? showerHolds[turnFollowing.startIndex]
      : undefined;
    if (segment.showerHeld !== undefined && showerHold !== undefined && turnFollowing?.kind === "pattern") {
      const { move, stretchAt, delta } = throwShowerTurn(
        schedule, segment, segment.showerHeld, showerHold, joinBeats[turnFollowing.startIndex]);
      if (delta > 0) {
        for (let patternIndex = 0; patternIndex < starts.length; patternIndex++) {
          if (starts[patternIndex] >= stretchAt) starts[patternIndex] += delta;
        }
        for (let joinIndex = 0; joinIndex < joinBeats.length; joinIndex++) {
          if (joinBeats[joinIndex] >= stretchAt) joinBeats[joinIndex] += delta;
        }
        showerHolds.forEach((hold, holdIndex) => {
          if (hold !== undefined && hold >= stretchAt) showerHolds[holdIndex] = hold + delta;
        });
      }
      turnBeats.push({ launchBeat: move.launchStartBeat, resumeBeat: move.resumeBeat, usesPatternBuffer: false, switchBeat: midSpinBeat(move) });
      continue;
    }
    // The turn starts on the throw right after the previous line's own throws,
    // so that line keeps every one of its catches.
    let launchBeat = turnBeats.at(-1)?.resumeBeat ?? 0;
    if (previous.kind === "pattern") {
      if (previous.pattern.synchronousPairs) {
        // This is the same instant as pressing Run Turn after the line's requested
        // cycles. The hidden continuation above supplies the button's bridge throws.
        launchBeat = lineStartBeat + previous.visible;
      } else if (segment.inCascade) {
        launchBeat = starts[previous.startIndex + 1];
      } else {
        const following = segments
          .slice(index + 1)
          .find((candidate): candidate is RoutineLine => candidate.kind === "pattern");
        // Any bridging throws the builder inserted still belong to the previous line.
        const tail = schedule.events
          .filter((event) => Number.isFinite(event.catchBeat) && event.beat >= lineStartBeat - 1e-6)
          .sort((a, b) => a.beat - b.beat);
        const boundary = tail[previous.visible + (following?.bridge ?? 0)];
        if (!boundary) throw new Error("Wait for the pattern to settle before turning.");
        launchBeat = boundary.beat;
      }
    }
    // The turn launches on the line boundary the routine just worked out, so what is
    // still in the air there is only the line before it: pass that wait rather than
    // letting the cut look-ahead take the longest flight anywhere in the routine, which
    // a tall bridging throw from an earlier line inflates past the material the props
    // have left to hand the turn back to. That is what makes a turn after a synchronous
    // line possible at all.
    const afterSynchronousPattern = previousPattern.pattern.synchronousPairs !== undefined;
    const followingPattern = segments
      .slice(index + 1)
      .find((candidate): candidate is RoutineLine => candidate.kind === "pattern");
    // A turn with no pattern line below it hands back into the synchronous pattern
    // itself, exactly as the Run Turn button does: there is no later line to return to.
    const returnAtBeat = afterSynchronousPattern && followingPattern !== undefined && segments[index + 1]?.kind !== "turn"
      ? starts[previousPattern.turnCascade === undefined ? followingPattern.startIndex : previousPattern.startIndex + 2]
      : undefined;
    const airborneWait = Math.max(0, ...schedule.events
      .filter((event) => Number.isFinite(event.catchBeat) && event.beat < launchBeat && event.catchBeat > launchBeat)
      .map((event) => event.catchBeat - launchBeat));
    // Out of a (half) shower the ups keep the pattern's shape: the hand that threw
    // tall throws the taller ups. Any two-throw pattern with a tall and a low throw
    // (73, 91, b3, d1 and their left-handed mirrors) counts.
    const tallHand = previous.kind === "pattern" ? showerTallHand(schedule, previous.pattern, lineStartBeat, launchBeat) : undefined;
    schedule = insertTurn(schedule, segment.presetId, launchBeat, segment.tempo, afterSynchronousPattern
      // Match the Run Turn button exactly: its generic splice chooses the lead, cut and
      // return slots from the still-running synchronous pattern.
      ? { settleBeats: 0, returnAtBeat }
      : { settleBeats: 0, boundaryLead: airborneWait + 2, tallHand, inCascade: segment.inCascade });
    const move = scheduledTurns(schedule).at(-1)!;
    turnBeats.push({
      launchBeat: move.launchStartBeat,
      resumeBeat: move.resumeBeat,
      usesPatternBuffer: afterSynchronousPattern && returnAtBeat === undefined,
      switchBeat: midSpinBeat(move),
    });
    const shift = schedule.routineShift ?? 0;
    if (shift) {
      for (let patternIndex = 0; patternIndex < starts.length; patternIndex++) {
        if (starts[patternIndex] > launchBeat) starts[patternIndex] += shift;
      }
      for (let joinIndex = 0; joinIndex < joinBeats.length; joinIndex++) {
        if (joinBeats[joinIndex] > launchBeat) joinBeats[joinIndex] += shift;
      }
      showerHolds.forEach((hold, holdIndex) => {
        if (hold !== undefined && hold > launchBeat) showerHolds[holdIndex] = hold + shift;
      });
    }
  }

  const regions: RoutineRegion[] = [];
  let turnCursor = 0;
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index];
    const previous = segments[index - 1];
    const turnTiming = segment.kind === "turn" ? turnBeats[turnCursor] : undefined;
    const startBeat = segment.kind === "turn"
      ? turnBeats[turnCursor++].launchBeat
      : previous?.kind === "turn"
        ? turnBeats[turnCursor - 1].usesPatternBuffer
          ? starts[segment.startIndex]
          : turnBeats[turnCursor - 1].resumeBeat
        : starts[segment.startIndex];
    regions.push({
      lineIndex: segment.lineIndex,
      startBeat,
      endBeat: Infinity,
      style: segment.style,
      ...(segment.kind === "pattern" && (
        segment.style === "millsMess" ||
        new Set(segment.pattern.values).size > 1
      ) ? { preferFront: true as const } : {}),
      ...(segment.kind === "pattern" && segment.pattern.synchronousPairs !== undefined
        ? { synchronous: true as const }
        : {}),
      spin: segment.spin,
      tempo: segment.kind === "turn"
        ? segment.tempo
        : defaultTempoForPattern(segment.pattern, segment.style),
      location: segment.location,
      ...(segment.camera === undefined ? {} : { camera: segment.camera }),
      ...(segment.cameraSmooth ? { cameraSmooth: true as const } : {}),
      ...(segment.kind === "turn" && segment.switchTo !== undefined && turnTiming !== undefined
        ? { locationSwitch: { beat: turnTiming.switchBeat, location: segment.switchTo } }
        : {}),
      ...(segment.kind === "turn" && segment.cameraSwitch !== undefined && turnTiming !== undefined
        ? { cameraSwitch: cameraSwitchAt(turnTiming.switchBeat, segment.cameraSwitch, true) }
        : {}),
    });
  }
  for (let index = 0; index < regions.length - 1; index++) {
    regions[index].endBeat = regions[index + 1].startBeat;
  }
  // A `start` line holds the props for a moment before the first throw: the first
  // line owns those beats, so its tempo, width and stance are already in force.
  if (regions.length > 0 && regions[0].startBeat > 0) regions[0].startBeat = 0;

  const lastCatch = Math.max(
    ...schedule.events.filter((event) => Number.isFinite(event.catchBeat)).map((event) => event.catchBeat),
  );
  // Every routine is a routine: it opens from held props and ends by collecting, so
  // `start` and `stop` are assumed rather than required.
  const totalBeats = lastCatch + 1;
  if (regions.length > 0) regions[regions.length - 1].endBeat = totalBeats;
  // A pattern line's own camera and location are taken on the catch its @ names, counted from
  // the line's start, or half way through it, once its span is known.
  segments.forEach((segment, index) => {
    if (segment.kind !== "pattern") return;
    const region = regions[index];
    const beatOf = (own: LineSwitch<unknown>): number => {
      if (own.at === undefined) return (region.startBeat + region.endBeat) / 2;
      const catches = schedule.events
        .map((event) => event.catchBeat)
        .filter((beat) => Number.isFinite(beat) && beat >= region.startBeat && beat < region.endBeat)
        .sort((a, b) => a - b);
      if (own.at > catches.length) {
        throw new Error(`Line ${segment.lineIndex + 1} has ${catches.length} catches, so it has no catch @${own.at}`);
      }
      return catches[own.at - 1];
    };
    if (segment.cameraSwitch !== undefined) {
      region.cameraSwitch = cameraSwitchAt(beatOf(segment.cameraSwitch), segment.cameraSwitch);
    }
    if (segment.locationSwitch !== undefined) {
      region.locationSwitch = { beat: beatOf(segment.locationSwitch), location: segment.locationSwitch.to };
    }
  });
  if (stopLineIndex !== -1) {
    const last = regions.at(-1);
    const lastCamera = last?.cameraSwitch !== undefined ? last.cameraSwitch.camera : last?.camera;
    regions.push({
      lineIndex: stopLineIndex,
      startBeat: totalBeats,
      endBeat: Infinity,
      style: last?.style ?? "standard",
      spin: last?.spin,
      tempo: last?.tempo ?? 130,
      location: last?.locationSwitch?.location ?? last?.location,
      ...(lastCamera === undefined ? {} : { camera: lastCamera }),
    });
  }

  for (const event of schedule.events) {
    const region = regions.findLast((candidate) => event.beat >= candidate.startBeat) ?? regions[0];
    const inside = region !== undefined && event.beat < region.endBeat;
    if (!inside) {
      event.style = "standard";
      event.spin = undefined;
    } else {
      if (event.style === undefined) event.style = region.style;
      // Spin words belong to their line: a line that names none keeps auto spins,
      // which the Club spins selector can still override.
      if (event.spin === undefined) event.spin = region.spin;
    }
    const own = inside ? fits?.get(region.lineIndex) : undefined;
    if (own?.fit) event.fit = own.fit;
    if (own?.perfect) event.perfect = true;
  }
  // The arm's carry reads nextStyle, so every ball has to know the style of its
  // own next throw: a club caught out of the turn's backcross up-throws is carried
  // up normally, not from behind the back. JugglingRenderer.setThrowStyle keeps
  // these links on a live style change; a scripted routine sets styles itself.
  for (const ballEvents of schedule.eventsByBall.values()) {
    for (let index = 0; index < ballEvents.length - 1; index += 1) {
      ballEvents[index].nextStyle = ballEvents[index + 1].style ?? "standard";
      if (fits !== undefined) ballEvents[index].nextFit = ballEvents[index + 1].fit;
    }
  }
  // The outside column is a property of one pattern, so a line must not reach
  // forward into the next line's outside throws: doing so pulled the entering
  // ball's catch across the following line's own throw, which the collision
  // model reads as a clash at the boundary.
  const sameRegion = (beat: number, other: number) => regions.some(region =>
    beat >= region.startBeat && beat < region.endBeat && other >= region.startBeat && other < region.endBeat);
  for (const ballEvents of schedule.eventsByBall.values()) {
    for (let index = 0; index < ballEvents.length - 1; index += 1) {
      if (!sameRegion(ballEvents[index].beat, ballEvents[index + 1].beat)) ballEvents[index].nextOutside = false;
    }
  }
  // A hand whose last throw went to the outside column takes its next prop on the
  // inside, as it does all through a half shower. Where the half shower ends - into
  // the next line, a turn or the collect - the prop landing after the last outside
  // throw has no outside throw of its own to follow, and caught on the outside it came
  // down through the prop the hand had just sent up from there (75 and 97 at the end
  // of their lines). A hand that has since thrown from the inside keeps the outside
  // catch, clear of that throw.
  const releasesByHand = new Map<Hand, ThrowEvent[]>([["left", []], ["right", []]]);
  for (const event of schedule.events) {
    if (Number.isFinite(event.catchBeat) && !isHoldEvent(event)) releasesByHand.get(event.sourceHand)!.push(event);
  }
  for (const releases of releasesByHand.values()) releases.sort((a, b) => a.beat - b.beat);
  for (const event of schedule.events) {
    if (!Number.isFinite(event.catchBeat) || event.nextOutside || isHoldEvent(event)) continue;
    const last = releasesByHand.get(event.destinationHand)!.findLast(release => release.beat < event.catchBeat - 1e-6);
    // Within one line only, for the same reason as nextOutside above.
    if (last?.outside && last.beat > event.beat && sameRegion(event.beat, last.beat)) event.catchInside = true;
  }
  // Each line has its own tempo, and a throw keeps the tempo of the line it was
  // thrown in: the renderer stamps this as playback reaches each event, so the
  // build-time flight checks below have to agree with it.
  // The clock plays the first line that holds a beat, which matters where a turn runs over a short
  // line after it and their beats overlap.
  const secondsPerBeatAt = (beat: number) => {
    const region = regions.find(candidate => beat >= candidate.startBeat && beat < candidate.endBeat);
    return region && 60 / region.tempo;
  };
  // It takes each tempo at a line's first beat, whatever is in the air.
  const tempoChanges = [...new Set(regions.flatMap(region => [region.startBeat, region.endBeat]))]
    .sort((a, b) => a - b)
    .flatMap(beat => {
      const secondsPerBeat = secondsPerBeatAt(beat);
      return secondsPerBeat === undefined ? [] : [{ beat, secondsPerBeat }];
    })
    .filter((change, index, all) => change.secondsPerBeat !== all[index - 1]?.secondsPerBeat);
  for (const event of schedule.events) {
    const secondsPerBeat = secondsPerBeatAt(event.beat);
    if (secondsPerBeat !== undefined) event.secondsPerBeat = event.lineSecondsPerBeat = secondsPerBeat;
    if (isHoldEvent(event) || !Number.isFinite(event.catchBeat)) continue;
    const during = tempoChanges.filter(change => change.beat > event.beat && change.beat < event.catchBeat);
    if (during.length > 0) event.tempoChanges = during;
  }
  // A turn's throws come down into the line after it. Where that line is synchronous, its hands
  // throw a beat sooner than the turn left them time for: a club landed while the hand was
  // still throwing the one before it, up to 1.1 m away, and jumped that far to reach it.
  // The wait is long enough to come back up from a body throw or round from a backcross.
  clearBusyHands(schedule.events.filter(event => Number.isFinite(event.catchBeat)), 0.6, release => release.synchronous === true);
  // Entering a new pattern changes which ball is where, so a line's throws would
  // otherwise pass straight through the previous line's airborne clubs. Give them
  // their own depth lanes, exactly as a live turn does for its own transition. The
  // flights that meet at a join are the previous line's own hand-back throws - the
  // ones still in the air when the new line starts - together with the new line's
  // opening throws, so the lanes cover exactly those and nothing that has already
  // landed. Reaching back a fixed multiple of the ballistic length instead swept in
  // throws the previous line had collected long before the boundary, and moving
  // those put two of the nine-club backcrosses on one path.
  // Each join is a start: every line's first beat, and the collect's bridge after
  // the last line, whose throws also meet the last line's own.
  const joinStarts: { start: number; tempo: number }[] = [];
  for (const line of lines) {
    const region = regions.find(candidate => candidate.lineIndex === line.lineIndex);
    if (region) joinStarts.push({ start: region.startBeat, tempo: region.tempo });
  }
  const exitStart = joinBeats.at(-1)!;
  const exitRegion = regions.findLast(region => region.startBeat <= exitStart);
  if (exitRegion !== undefined && exitStart > (joinStarts.at(-1)?.start ?? 0) && exitStart < totalBeats) {
    joinStarts.push({ start: exitStart, tempo: exitRegion.tempo });
  }
  for (const { start: lineStart, tempo } of joinStarts) {
    const meetsAtJoin = (event: ThrowEvent) =>
      (event.beat >= lineStart && event.beat <= lineStart + 14) ||
      (event.beat < lineStart && !isHoldEvent(event) &&
        Number.isFinite(event.catchBeat) && event.catchBeat >= lineStart - 1e-6);
    const adjustable = new Map<number, ThrowEvent[]>();
    let windowStart = lineStart;
    for (const [ballId, ballEvents] of schedule.eventsByBall) {
      const slice = ballEvents.filter(meetsAtJoin);
      // Every prop needs an entry: a synchronous line can leave one out of the
      // window, and the lane search indexes the map by prop.
      adjustable.set(ballId, slice);
      if (slice.length > 0) windowStart = Math.min(windowStart, slice[0].beat);
    }
    separateTransitionFlights(schedule.eventsByBall, adjustable, windowStart, lineStart + 14, 60 / tempo, [1, 0.95]);
  }

  return {
    result: { schedule, regions, totalBeats, lineCount: lines.length, pattern: lines[0].pattern },
    joinBeats,
    alternatives: routine.bridgeAlternatives,
  };
}
