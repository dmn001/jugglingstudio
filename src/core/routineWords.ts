/**
 * Finds the words a routine line is made of - its pattern, styles, turns, cameras and the
 * rest - for colouring the script box and for offering others when one is clicked. The parser
 * in buildRoutineScript stays the judge of what is valid; this only names what it recognises.
 */
import { CAMERA_WORD, parseCameraLine, routineLineError, stripRoutineComment } from "./buildRoutineScript";
import { parseSiteswap } from "./parseSiteswap";
import { extractThrowOverrides } from "./throwOverrides";
import { validateSiteswap } from "./validateSiteswap";

export type RoutineWordKind =
  | "pattern" | "shower" | "style" | "spin" | "turn" | "camera" | "location" | "prop" | "repeat" | "setting";

export type RoutineWord = {
  kind: RoutineWordKind;
  /** Where the word starts and ends in its line. */
  start: number;
  end: number;
  /** Where the part another choice replaces starts and ends: a camera's name without "camera". */
  pickStart: number;
  pickEnd: number;
};

/** Kinds that are plain words, in the order they are looked for. */
const WORDS: readonly [RoutineWordKind, RegExp][] = [
  ["setting", /^\s*(?:start|stop|(?:competence|comp|jc)\s*\d{1,3}\s*%?)\s*$/g],
  ["location", /\b(?:squash[\s-]court|squash|sports[\s-]hall|gym|conference[\s-]room|conference|ballroom|lawn|park|sunset\s+beach|beach|rooftop|roof|studio|black[\s-]box)\b/g],
  ["turn", /\b(?:(?:\d+|n)\s*-?\s*up\s+|(?:2|two)[\s-]?stage\s+|staged\s+)?(?:180|360|720)\b/g],
  ["style", /\b(?:backcrosses|backcross|overhead throws|overheads?|mills(?:\s+mess)?|(?:reverse )?body throws?|alberts?|treblas?|(?:normal|standard)(?: throws)?)\b/g],
  ["spin", /\b(?:(?:flats?|singles?|doubles?|triples?|trebles?|quads?|quadruples?|fours?|fives?|quintuples?|auto)(?:\s+spins?)?|no\s+spins?)\b/g],
  ["shower", /\b(?:half[\s-]+)?showers?(?:\s+(?:left|right))?\b/g],
  ["prop", /\b(?:clubs?|balls?|rings?)\b/g],
  ["setting", /@\s*\d+/g],
  ["repeat", /(?<=\s)(?:x\s*\d{1,3}|\d{1,3}\s*x)\s*$/g],
];
const PATTERN_TOKEN = /(?:\([^()]*\))+\*?|[0-9a-z]*\d[0-9a-z]*/g;

/** The number of props a siteswap takes, or undefined when it is not a valid one. */
export function siteswapCount(text: string): number | undefined {
  try {
    const result = validateSiteswap(parseSiteswap(text));
    return result.valid ? result.ballCount : undefined;
  } catch {
    return undefined;
  }
}

/** The recognised words of one script line, in order. Comments are left out. */
export function routineWords(rawLine: string): RoutineWord[] {
  const line = stripRoutineComment(rawLine).toLowerCase();
  const words: RoutineWord[] = [];
  const add = (kind: RoutineWordKind, start: number, end: number, pickStart = start, pickEnd = end) => {
    if (end > start && !words.some(word => start < word.end && end > word.start)) {
      words.push({ kind, start, end, pickStart, pickEnd });
    }
  };

  const camera = /(?:^|[\s,])((?:camera|cam)\s*:?\s+)([^,@]*?)(\s+smooth)?\s*(?=$|,|@)/.exec(line);
  if (camera && CAMERA_WORD.test(camera[1]) && parseCameraLine(camera[1] + camera[2]) !== undefined) {
    const start = line.indexOf(camera[1], camera.index);
    const nameStart = start + camera[1].length;
    const nameEnd = nameStart + camera[2].length;
    add("camera", start, nameEnd + (camera[3]?.length ?? 0), nameStart, nameEnd);
  }
  const overrideSlice = extractThrowOverrides(camera ? line.slice(0, camera.index) : line);
  if (overrideSlice) {
    const rawSpan = line.slice(overrideSlice.start, overrideSlice.end);
    const leadSpaces = rawSpan.length - rawSpan.trimStart().length;
    add("style", overrideSlice.start + leadSpaces, overrideSlice.end);
  }
  for (const [kind, pattern] of WORDS) {
    for (const match of line.matchAll(pattern)) {
      const text = match[0].trim();
      const start = match.index + match[0].indexOf(text);
      add(kind, start, start + text.length);
    }
  }
  for (const match of line.matchAll(PATTERN_TOKEN)) {
    if (siteswapCount(match[0]) !== undefined) add("pattern", match.index, match.index + match[0].length);
  }
  return words.sort((a, b) => a.start - b.start);
}

/** The number of props one line juggles, or undefined for a setting or a turn. */
function lineCount(line: string): number | undefined {
  const words = routineWords(line);
  if (words.some(word => word.kind === "turn")) return undefined;
  const pattern = words.find(word => word.kind === "pattern");
  return pattern && siteswapCount(line.slice(pattern.start, pattern.end));
}

/** The number of props in play above line `lineIndex`, or undefined before the first pattern. */
export function propCountAbove(lines: readonly string[], lineIndex: number): number | undefined {
  for (let index = Math.min(lineIndex, lines.length) - 1; index >= 0; index -= 1) {
    const count = lineCount(lines[index]);
    if (count !== undefined) return count;
  }
  return undefined;
}

/** Line checks already made: a script is checked again on every edit, and most lines stay put. */
const checkedLines = new Map<string, boolean>();

/** Whether the parser refuses a line, given the number of props in play above it. */
export function isRoutineLineWrong(line: string, propCount: number | undefined): boolean {
  const text = stripRoutineComment(line).trim().toLowerCase();
  if (text.length === 0) return false;
  const key = `${propCount ?? ""}|${text}`;
  let wrong = checkedLines.get(key);
  if (wrong === undefined) {
    wrong = routineLineError(text, propCount ?? 3) !== undefined;
    if (checkedLines.size > 2000) checkedLines.clear();
    checkedLines.set(key, wrong);
  }
  return wrong;
}

/** Whether a script line is juggled, rather than only setting a place, a prop or a camera for the lines below it. */
export function isTrickLine(line: string): boolean {
  return routineWords(line).some(({ kind }) => kind === "pattern" || kind === "turn" || kind === "shower" || kind === "style" || kind === "spin");
}
