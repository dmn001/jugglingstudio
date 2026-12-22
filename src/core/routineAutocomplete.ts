import { turnPresetsForBallCount } from "./buildFiveUp360";
import { ROUTINE_CAMERA_IDS, type RoutineCameraId } from "./buildRoutineScript";
import { propCountAbove, routineWords, siteswapCount, type RoutineWord } from "./routineWords";

export type AutocompleteItem = {
  /** Text inserted into the script when accepted. */
  insert: string;
  /** Label shown in the popup (defaults to `insert.trim()`). */
  label: string;
  /** Short hint explaining what the option does. */
  hint: string;
  /** Opens this list instead of inserting anything. */
  items?: AutocompleteItem[];
};

export type AutocompleteResult = {
  /** Character offset in the full script where the replacement starts. */
  replaceStart: number;
  /** Character offset in the full script where the replacement ends. */
  replaceEnd: number;
  items: AutocompleteItem[];
  /**
   * Set when the list opened by itself rather than to finish a word being typed. Nothing is
   * chosen until the arrow keys or a click choose it, so Enter still starts a new line.
   */
  passive?: true;
};

const MOVING_CAMERAS = new Set<string>(["orbit", "orbit 2", "drone", "first person", "auto"]);

const CAMERA_HINTS: Readonly<Record<RoutineCameraId | "auto", string>> = {
  "front": "Straight in front",
  "low-front": "Front, slightly low",
  "high-front": "Front-top angle (great for backcrosses)",
  "three-quarter": "Front 3/4 angle",
  "three-quarter-left": "Front 3/4 from the left",
  "three-quarter-right": "Front 3/4 from the right",
  "side": "Side profile",
  "side-left": "Profile from the left",
  "side-right": "Profile from the right",
  "behind-left": "Over-the-shoulder left",
  "behind-right": "Over-the-shoulder right",
  "back": "Behind juggler (great for backcrosses)",
  "wide": "Venue wide establishing shot",
  "orbit": "Slow continuous orbit",
  "orbit-2": "Faster orbit",
  "drone": "Sweeping aerial path",
  "first-person": "Juggler POV",
  "auto": "Resume Auto shot",
};

const CAMERA_OPTIONS: readonly AutocompleteItem[] = [
  ...ROUTINE_CAMERA_IDS.map((id): AutocompleteItem => {
    const label = id.replace(/-/g, " ");
    return { insert: label, label, hint: CAMERA_HINTS[id] };
  }),
  { insert: "auto", label: "auto", hint: CAMERA_HINTS.auto },
];

const LOCATION_OPTIONS: readonly AutocompleteItem[] = [
  { insert: "lawn", label: "lawn", hint: "Open lawn and woods" },
  { insert: "park", label: "park", hint: "Park with a lake" },
  { insert: "gym", label: "gym", hint: "Sports hall" },
  { insert: "conference room", label: "conference room", hint: "Ballroom stage" },
  { insert: "squash court", label: "squash court", hint: "Indoor squash court" },
  { insert: "beach", label: "beach", hint: "Sunset beach" },
  { insert: "rooftop", label: "rooftop", hint: "Dusk city rooftop" },
  { insert: "studio", label: "studio", hint: "Black box studio" },
];

const STYLE_OPTIONS: readonly AutocompleteItem[] = [
  { insert: "normal throws", label: "normal throws", hint: "Ordinary throws again" },
  { insert: "backcrosses", label: "backcrosses", hint: "Behind-the-back throws" },
  { insert: "overheads", label: "overheads", hint: "Overhead throws" },
  { insert: "mills mess", label: "mills mess", hint: "Crossed-arm weave" },
  { insert: "body throws", label: "body throws", hint: "Between the legs, front to back (Alberts)" },
  { insert: "reverse body throws", label: "reverse body throws", hint: "Between the legs, back to front (Treblas)" },
];

const SPIN_OPTIONS: readonly AutocompleteItem[] = [
  { insert: "flats", label: "flats", hint: "No spin" },
  { insert: "singles", label: "singles", hint: "One spin" },
  { insert: "doubles", label: "doubles", hint: "Two spins" },
  { insert: "trebles", label: "trebles", hint: "Three spins" },
  { insert: "quads", label: "quads", hint: "Four spins" },
  { insert: "auto spins", label: "auto spins", hint: "Spins to suit the height" },
];

const SHOWER_OPTIONS: readonly AutocompleteItem[] = [
  { insert: "shower", label: "shower", hint: "Round in a circle" },
  { insert: "shower left", label: "shower left", hint: "The same, led by the left hand" },
  { insert: "half shower", label: "half shower", hint: "One hand throws higher" },
  { insert: "half shower left", label: "half shower left", hint: "The same, led by the left hand" },
];

/** A line can be repeated up to 99 times; these are the usual ones. */
const REPEAT_OPTIONS: readonly AutocompleteItem[] = [2, 3, 4, 5, 10]
  .map(times => ({ insert: `x${times}`, label: `x${times}`, hint: `Do this line ${times} times` }));

const PROP_OPTIONS: readonly AutocompleteItem[] = [
  { insert: "balls", label: "balls", hint: "Switch prop to balls" },
  { insert: "clubs", label: "clubs", hint: "Switch prop to clubs" },
  { insert: "rings", label: "rings", hint: "Switch prop to rings" },
];

/**
 * Popular siteswaps for each number of props, at most ten apiece, the plain pattern first.
 * Every one juggles clear of collisions with each prop (tests/routineWords.test.ts).
 */
export const POPULAR_SITESWAPS: Readonly<Record<number, readonly string[]>> = {
  3: ["3", "441", "531", "423", "51", "45123", "522", "504", "(4x,2)*"],
  4: ["4", "534", "53", "7531", "71", "633", "552", "5551", "741", "(4,4)"],
  5: ["5", "645", "744", "753", "97531", "73", "91", "7562", "(6x,4)*", "123456789"],
  6: ["6", "75", "756", "864", "93", "774", "9555", "b97531", "b1", "(6,6)"],
  7: ["7", "867", "966", "95", "86", "b3", "db97531", "d1", "(8x,6)*", "(8,6)"],
  8: ["8", "978", "b5", "d3", "f1", "(8,8)"],
  9: ["9", "a89", "a8", "b7", "(a,8)"],
};

function siteswapHint(siteswap: string, count: number): string {
  if (siteswap.startsWith("(")) return "Both hands together";
  const values = [...siteswap].map(digit => parseInt(digit, 36));
  if (values.length === 1) return count % 2 === 1 ? "Cascade" : "Fountain";
  if (values.length === 2 && values[1] === 1) return "Shower";
  if (values.length === 2 && values[1] === 3 && count > 3) return "Half shower";
  return `${count} props`;
}

function siteswapOptions(count: number): AutocompleteItem[] {
  return (POPULAR_SITESWAPS[count] ?? []).map(siteswap =>
    ({ insert: siteswap, label: siteswap, hint: siteswapHint(siteswap, count) }));
}

const menu = (label: string, hint: string, items: readonly AutocompleteItem[]): AutocompleteItem =>
  ({ insert: "", label, hint, items: [...items] });

/** The popular patterns for this many props, then a way to the other numbers of props. */
function patternMenu(count: number | undefined): AutocompleteItem[] {
  const others = Object.keys(POPULAR_SITESWAPS).map(Number).filter(other => other !== count)
    .map(other => menu(`${other} props`, `${POPULAR_SITESWAPS[other].slice(1, 4).join(", ")}...`, siteswapOptions(other)));
  if (count === undefined || POPULAR_SITESWAPS[count] === undefined) return others;
  return [...siteswapOptions(count), menu("other numbers", "Collects, then starts again", others)];
}

/** The turns this many props allow: the full ones, then those that keep two props in hand. */
function turnOptions(count: number | undefined): AutocompleteItem[] {
  const full: AutocompleteItem[] = [
    { insert: "360", label: "360", hint: "Full spin turn" },
    { insert: "180", label: "180", hint: "Half spin turn" },
    { insert: "720", label: "720", hint: "Double spin turn" },
    { insert: "2 stage 720", label: "2 stage 720", hint: "Two-stage double spin" },
  ];
  const held = turnPresetsForBallCount(count ?? 0).filter(preset => preset.up !== count).map(preset => {
    const words = `${preset.up} up ${preset.turns * 360}`;
    return { insert: words, label: words, hint: "Two props stay in hand" };
  });
  return [...full, ...held];
}

const LINE_START_OPTIONS: readonly AutocompleteItem[] = [
  { insert: "camera ", label: "camera", hint: "Set camera angle..." },
  { insert: "location ", label: "location", hint: "Set venue..." },
  ...LOCATION_OPTIONS,
  ...PROP_OPTIONS,
  { insert: "stop", label: "stop", hint: "Collect and end routine" },
];

const CAMERA_LABEL_SET = new Set(CAMERA_OPTIONS.map(option => option.label));

function filterOptions(options: readonly AutocompleteItem[], query: string): AutocompleteItem[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (q.length === 0) return [...options];
  const starts: AutocompleteItem[] = [];
  const contains: AutocompleteItem[] = [];
  for (const option of options) {
    const label = option.label.toLowerCase();
    if (label === q) continue;
    if (label.startsWith(q)) starts.push(option);
    else if (label.includes(q)) contains.push(option);
  }
  return [...starts, ...contains];
}

function isCommentPosition(lineBeforeCursor: string): boolean {
  const trimmed = lineBeforeCursor.trimStart();
  return trimmed.startsWith("#") || trimmed.startsWith("//")
    || /(?:^|\s)(?:#|\/\/)/.test(lineBeforeCursor);
}

/** What a blank line can hold, as a short menu that opens into lists. */
function blankLineMenu(count: number | undefined): AutocompleteItem[] {
  const cameras = CAMERA_OPTIONS.map(option => ({ ...option, insert: `camera ${option.insert}` }));
  return [
    menu("pattern", "Popular siteswaps", patternMenu(count)),
    // These change or follow a pattern, so there has to be one above.
    ...(count === undefined ? [] : [
      menu("throw style", "Backcrosses...", STYLE_OPTIONS),
      menu("turn", "360, 180, 720...", turnOptions(count)),
      menu("spins", "Flats, singles, doubles...", SPIN_OPTIONS),
      menu("shower", "Shower or half shower", SHOWER_OPTIONS),
    ]),
    menu("camera", "Change the camera angle", cameras),
    menu("location", "Move to another place", LOCATION_OPTIONS),
    menu("prop", "Balls, clubs or rings", PROP_OPTIONS),
  ];
}

/** Whether a number says how many props there are, as in "5 clubs" or "5 shower", rather than a siteswap. */
function isPropCount(word: RoutineWord, line: string): boolean {
  const words = routineWords(line);
  return word.end - word.start === 1
    && (words[words.findIndex(other => other.start === word.start) + 1]?.kind === "prop"
      || words.some(other => other.kind === "shower"));
}

/** The other choices for a recognised word. */
function choicesFor(word: RoutineWord, line: string, above: number | undefined): readonly AutocompleteItem[] {
  switch (word.kind) {
    case "camera": return CAMERA_OPTIONS;
    case "location": return LOCATION_OPTIONS;
    case "style": return STYLE_OPTIONS;
    case "spin": return SPIN_OPTIONS;
    case "shower": return SHOWER_OPTIONS;
    case "prop": return PROP_OPTIONS;
    case "repeat": return REPEAT_OPTIONS;
    case "turn": return turnOptions(above);
    case "pattern":
      return isPropCount(word, line)
        ? Object.keys(POPULAR_SITESWAPS).map(count => ({ insert: count, label: count, hint: "props" }))
        : patternMenu(siteswapCount(line.slice(word.start, word.end)));
    default: return [];
  }
}

/** The other choices for the word at `cursor`, or the menu for a blank line, after a click there. */
export function routineClickSuggestions(text: string, cursor: number): AutocompleteResult | undefined {
  const lines = text.split("\n");
  const lineIndex = text.slice(0, cursor).split("\n").length - 1;
  const lineStart = text.lastIndexOf("\n", cursor - 1) + 1;
  const line = lines[lineIndex];
  const above = propCountAbove(lines, lineIndex);
  if (line.trim().length === 0) {
    return { replaceStart: cursor, replaceEnd: cursor, items: blankLineMenu(above), passive: true };
  }
  const at = cursor - lineStart;
  const word = routineWords(line).find(candidate => at >= candidate.start && at <= candidate.end);
  if (word === undefined) return undefined;
  const now = line.slice(word.pickStart, word.pickEnd).toLowerCase();
  const items = choicesFor(word, line, above).filter(option => option.label !== now);
  if (items.length === 0) return undefined;
  return { replaceStart: lineStart + word.pickStart, replaceEnd: lineStart + word.pickEnd, items, passive: true };
}

/**
 * Returns contextual routine-script completions at `cursor` (character offset in `text`),
 * or `undefined` when no popup should be shown.
 */
export function routineAutocompleteSuggestions(
  text: string,
  cursor: number,
  maxItems = 20,
): AutocompleteResult | undefined {
  const safeCursor = Math.max(0, Math.min(cursor, text.length));
  const lineStart = text.lastIndexOf("\n", safeCursor - 1) + 1;
  const lineEndRaw = text.indexOf("\n", safeCursor);
  const lineEnd = lineEndRaw === -1 ? text.length : lineEndRaw;
  const before = text.slice(lineStart, safeCursor);
  // Only autocomplete when the cursor is at the end of a token (end of line or before whitespace/comma).
  const afterChar = safeCursor < lineEnd ? text[safeCursor] : "";
  if (afterChar !== "" && !/[\s,]/.test(afterChar)) return undefined;
  if (isCommentPosition(before)) return undefined;

  const lines = text.split("\n");
  const above = propCountAbove(lines, text.slice(0, safeCursor).split("\n").length - 1);
  const passiveAt = (start: number, items: AutocompleteItem[]): AutocompleteResult | undefined =>
    items.length === 0 ? undefined : { replaceStart: start, replaceEnd: safeCursor, items, passive: true };

  // 0. A blank line: everything it could hold.
  if (text.slice(lineStart, lineEnd).trim().length === 0) return passiveAt(safeCursor, blankLineMenu(above));

  // 1. Camera directive: `camera ...`, `cam ...`, `cam: ...`, or inline `, camera ...` / `5 camera ...`
  const cameraMatch = /(?:^|[\s,])(?:camera|cam)(?:\s*:\s*|\s+)([^,@]*)$/i.exec(before);
  if (cameraMatch) {
    const typedRaw = cameraMatch[1];
    const argStart = safeCursor - typedRaw.length;
    const normalized = typedRaw.toLowerCase().replace(/[\s-]+/g, " ").trim();
    const trailingSpace = /\s$/.test(typedRaw);

    // After a complete static camera + space, offer `smooth` (and `@` trigger on inline clauses).
    const isInline = /(?:[\s,])(?:camera|cam)(?:\s*:\s*|\s+)[^,@]*$/i.test(before) && !/^\s*(?:camera|cam)\b/i.test(before);
    if (trailingSpace && CAMERA_LABEL_SET.has(normalized) && !MOVING_CAMERAS.has(normalized)) {
      const modifiers: AutocompleteItem[] = [
        { insert: "smooth", label: "smooth", hint: "Glide smoothly to this angle" },
      ];
      if (isInline) {
        modifiers.push({ insert: "@4", label: "@N", hint: "Cut on catch N of this line" });
      }
      return { replaceStart: safeCursor, replaceEnd: safeCursor, items: modifiers };
    }
    // Typing `smooth` after a static camera (e.g. `camera front sm`).
    const smoothMatch = /^([a-z0-9 -]+?)\s+([a-z]+)$/i.exec(typedRaw);
    if (smoothMatch) {
      const camPart = smoothMatch[1].toLowerCase().replace(/[\s-]+/g, " ").trim();
      const modPart = smoothMatch[2].toLowerCase();
      if (CAMERA_LABEL_SET.has(camPart) && !MOVING_CAMERAS.has(camPart) && "smooth".startsWith(modPart) && modPart !== "smooth") {
        return {
          replaceStart: safeCursor - smoothMatch[2].length,
          replaceEnd: safeCursor,
          items: [{ insert: "smooth", label: "smooth", hint: "Glide smoothly to this angle" }],
        };
      }
    }

    const query = typedRaw.replace(/-/g, " ");
    const matches = filterOptions(CAMERA_OPTIONS, query).slice(0, maxItems);
    if (matches.length === 0) return undefined;
    return { replaceStart: argStart, replaceEnd: safeCursor, items: matches };
  }

  // 2. Location directive: `location ...`, `location: ...`, or inline `360 to ...`
  const locationMatch = /(?:^|[\s,])(?:location(?:\s*:\s*|\s+)|to\s+)([^,@]*)$/i.exec(before);
  if (locationMatch) {
    const typedRaw = locationMatch[1];
    const argStart = safeCursor - typedRaw.length;
    const matches = filterOptions(LOCATION_OPTIONS, typedRaw.replace(/-/g, " ")).slice(0, maxItems);
    if (matches.length === 0) return undefined;
    return { replaceStart: argStart, replaceEnd: safeCursor, items: matches };
  }

  // 3. Inline clause after a comma on a pattern/turn line (e.g. `5, c...` or `5, `)
  const commaMatch = /,\s*([a-z ]*)$/i.exec(before);
  if (commaMatch) {
    const typedRaw = commaMatch[1];
    const argStart = safeCursor - typedRaw.length;
    const clauseOptions: AutocompleteItem[] = [
      { insert: "camera ", label: "camera", hint: "Switch camera on this line..." },
      ...LOCATION_OPTIONS,
    ];
    const matches = filterOptions(clauseOptions, typedRaw).slice(0, maxItems);
    if (matches.length === 0) return undefined;
    return { replaceStart: argStart, replaceEnd: safeCursor, items: matches };
  }

  // 4. First word of a line (only when typing letters, not a siteswap digit/paren).
  const firstWordMatch = /^\s*([a-z][a-z ]*)$/i.exec(before);
  if (firstWordMatch) {
    const typedRaw = firstWordMatch[1];
    const argStart = safeCursor - typedRaw.length;
    const options = above === undefined
      ? LINE_START_OPTIONS
      : [...LINE_START_OPTIONS, ...STYLE_OPTIONS, ...SPIN_OPTIONS, ...SHOWER_OPTIONS];
    const matches = filterOptions(options, typedRaw).slice(0, maxItems);
    if (matches.length === 0) return undefined;
    return { replaceStart: argStart, replaceEnd: safeCursor, items: matches };
  }

  // 5. A siteswap or a turn being typed: the popular ones that begin that way.
  const siteswapMatch = /^\s*([0-9(][0-9a-z(),*]*)$/i.exec(before);
  if (siteswapMatch) {
    const typed = siteswapMatch[1].toLowerCase();
    const patterns = above === undefined
      ? Object.keys(POPULAR_SITESWAPS).flatMap(count => siteswapOptions(Number(count)))
      : [...siteswapOptions(above), ...turnOptions(above)];
    return passiveAt(safeCursor - typed.length,
      patterns.filter(option => option.label.startsWith(typed) && option.label !== typed).slice(0, maxItems));
  }

  // 6. After a turn: where it lands.
  if (/\b(?:180|360|720)\s+$/.test(before)) {
    return passiveAt(safeCursor, [
      menu("repeat", "x2, x3...", REPEAT_OPTIONS),
      ...LOCATION_OPTIONS.map(option => ({ ...option, insert: `to ${option.insert}`, label: `to ${option.label}` })),
    ]);
  }

  // 7. A repeat being typed at the end of a line, or room for one after its last word.
  const repeatMatch = /\S\s+(x\d{0,2})$/i.exec(before);
  if (repeatMatch) {
    const typed = repeatMatch[1].toLowerCase();
    return passiveAt(safeCursor - typed.length, REPEAT_OPTIONS.filter(option => option.label.startsWith(typed) && option.label !== typed));
  }
  if (/\s$/.test(before)) {
    const last = routineWords(before).at(-1);
    if (last && before.slice(last.end).trim().length === 0 && ["style", "spin", "shower"].includes(last.kind)) {
      return passiveAt(safeCursor, [...REPEAT_OPTIONS]);
    }
  }

  // 8. After a siteswap or prop count on a pattern line (e.g. `5 `, `5 back...`, `3 clubs mills...`).
  const afterPatternMatch = /^\s*(\S*[0-9)*]\S*)\s+(?:(?:clubs?|balls?|rings?)\s+)?([a-z][a-z ]*)?$/i.exec(before);
  if (afterPatternMatch && siteswapCount(afterPatternMatch[1]) !== undefined) {
    const typedRaw = afterPatternMatch[2] ?? "";
    if (typedRaw.length === 0) {
      return passiveAt(safeCursor, [
        ...STYLE_OPTIONS,
        menu("spins", "Flats, singles, doubles...", SPIN_OPTIONS),
        menu("repeat", "x2, x3...", REPEAT_OPTIONS),
        menu("camera", "Change half way through", CAMERA_OPTIONS.map(option => ({ ...option, insert: `camera ${option.insert}` }))),
        menu("location", "Move half way through", LOCATION_OPTIONS),
      ]);
    }
    const afterPatternOptions: AutocompleteItem[] = [
      ...STYLE_OPTIONS,
      ...SPIN_OPTIONS,
      ...(/^\d$/.test(afterPatternMatch[1]) ? SHOWER_OPTIONS : []),
      ...PROP_OPTIONS,
      { insert: "camera ", label: "camera", hint: "Switch camera on this line..." },
      ...LOCATION_OPTIONS,
    ];
    const matches = filterOptions(afterPatternOptions, typedRaw).slice(0, maxItems);
    if (matches.length === 0) return undefined;
    return { replaceStart: safeCursor - typedRaw.length, replaceEnd: safeCursor, items: matches };
  }

  return undefined;
}

/** Applies a chosen suggestion to `text`, returning the updated text and new caret position. */
export function applyRoutineAutocomplete(
  text: string,
  result: AutocompleteResult,
  item: AutocompleteItem,
): { text: string; cursor: number } {
  const updated = text.slice(0, result.replaceStart) + item.insert + text.slice(result.replaceEnd);
  return { text: updated, cursor: result.replaceStart + item.insert.length };
}
