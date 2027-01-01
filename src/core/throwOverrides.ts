import type { ParsedSiteswap, ThrowEvent, ThrowOverride, ThrowStyle } from "./types";
import { parseSiteswap } from "./parseSiteswap";
import { validateSiteswap } from "./validateSiteswap";

export type PatternSlotInfo = {
  slot: number;
  value: number;
  cross?: boolean;
  label: string;
  /** Whether it goes back to the hand that threw it, as only then can it go up and down in a column. */
  sameHand: boolean;
};

/** Enumerates the addressable throw slots of an async or sync pattern. */
export function patternSlots(pattern: ParsedSiteswap): PatternSlotInfo[] {
  if (pattern.synchronousPairs) {
    const slots: PatternSlotInfo[] = [];
    pattern.synchronousPairs.forEach((pair, pairIndex) => {
      const lVal = pair.left.value;
      const rVal = pair.right.value;
      slots.push({
        slot: pairIndex * 2,
        value: lVal,
        cross: pair.left.cross,
        label: lVal.toString(36) + (pair.left.cross ? "x" : ""),
        sameHand: !pair.left.cross,
      });
      slots.push({
        slot: pairIndex * 2 + 1,
        value: rVal,
        cross: pair.right.cross,
        label: rVal.toString(36) + (pair.right.cross ? "x" : ""),
        sameHand: !pair.right.cross,
      });
    });
    return slots;
  }
  return pattern.values.map((value, slot) => ({
    slot,
    value,
    label: value.toString(36),
    sameHand: value % 2 === 0,
  }));
}

type SingleThrowStyle = Exclude<ThrowStyle, "millsMess">;

const SPIN_ALIASES: Record<string, number> = {
  flat: 0,
  flats: 0,
  single: 1,
  singles: 1,
  "1x": 1,
  double: 2,
  doubles: 2,
  "2x": 2,
  triple: 3,
  triples: 3,
  treble: 3,
  trebles: 3,
  "3x": 3,
  quad: 4,
  quads: 4,
  quadruple: 4,
  quadruples: 4,
  four: 4,
  fours: 4,
  "4x": 4,
  quintuple: 5,
  quintuples: 5,
  five: 5,
  fives: 5,
  "5x": 5,
};

const SPIN_NAMES: Record<number, string> = {
  0: "flat",
  1: "single",
  2: "double",
  3: "triple",
  4: "quad",
  5: "quintuple",
};

const STYLE_NAMES: Record<SingleThrowStyle, string> = {
  standard: "standard",
  backcross: "backcross",
  overhead: "overhead",
  albert: "albert",
  trebla: "trebla",
};

const FILLER_WORDS = new Set([
  "as", "in", "on", "the", "a", "an", "with", "are", "is", "be",
  "thrown", "throw", "throws", "spin", "spins", "side", "from", "to",
]);

/** A throw's settings as written. Before there were three paths, "outside" meant whichever of the other two the throw can do. */
type WrittenOverride = Omit<ThrowOverride, "path"> & { path?: ThrowOverride["path"] | "outside" };

/** What is written, for one throw; undefined for a column asked of a throw that crosses. */
function forSlot(written: WrittenOverride, slot: PatternSlotInfo): ThrowOverride | undefined {
  const { path, ...rest } = written;
  if (path === undefined) return rest;
  if (path === "outside") return { ...rest, path: slot.sameHand ? "column" : "reverse" };
  return path === "column" && !slot.sameHand ? undefined : { ...rest, path };
}

/** Parses a modifier phrase ("normal singles", "backcrosses doubles", "reverse") into a throw's settings. */
function parseModifierWords(raw: string): WrittenOverride | undefined {
  let text = raw.toLowerCase().replace(/[:]/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return undefined;

  const override: WrittenOverride = {};

  // Multi-word phrases first so single-word tokens don't partially consume them.
  if (/\bno\s+spins?\b/.test(text)) {
    override.spin = 0;
    text = text.replace(/\bno\s+spins?\b/g, " ");
  }
  if (/\breverse\s+body(?:\s+throws?)?\b/.test(text)) {
    override.style = "trebla";
    text = text.replace(/\breverse\s+body(?:\s+throws?)?\b/g, " ");
  } else if (/\bbody(?:\s+throws?)?\b/.test(text)) {
    override.style = "albert";
    text = text.replace(/\bbody(?:\s+throws?)?\b/g, " ");
  }

  // "Normal throws" is a style, as on a routine line; "normal" alone is a path.
  if (/\bnormal\s+throws?\b/.test(text)) {
    override.style = "standard";
    text = text.replace(/\bnormal\s+throws?\b/g, " ");
  }
  text = text.replace(/\breverse\s+cascades?\b/g, "reverse");

  const tokens = text.trim().split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    if (FILLER_WORDS.has(token)) continue;
    if (token === "normal" || token === "inside") {
      override.path = "normal";
      continue;
    }
    if (token === "reverse" || token === "column" || token === "outside") {
      override.path = token;
      continue;
    }
    if (token === "backcross" || token === "backcrosses" || token === "bc") {
      override.style = "backcross";
      continue;
    }
    if (token === "overhead" || token === "overheads") {
      override.style = "overhead";
      continue;
    }
    if (token === "albert" || token === "alberts") {
      override.style = "albert";
      continue;
    }
    if (token === "trebla" || token === "treblas") {
      override.style = "trebla";
      continue;
    }
    if (token === "standard") {
      override.style = "standard";
      continue;
    }
    if (Object.hasOwn(SPIN_ALIASES, token)) {
      override.spin = SPIN_ALIASES[token];
      continue;
    }
    // Unrecognised token inside a throw-override clause -> reject so typos surface clearly.
    return undefined;
  }

  return override.style !== undefined || override.spin !== undefined || override.path !== undefined
    ? override
    : undefined;
}

/**
 * Parses one or more comma/semicolon/`and`-separated throw override clauses against `pattern`,
 * e.g. `6s single normal, 5s backcross` or `6's normal singles, 5 as backcrosses doubles` or
 * `5s double, #2 backcross`.
 *
 * Value targets apply first, then explicit `#slot` targets override specific slots.
 */
export function parseThrowOverrideClauses(
  rawText: string,
  pattern: ParsedSiteswap,
): Record<number, ThrowOverride> | undefined {
  const trimmed = rawText.trim();
  if (!trimmed) return undefined;

  const slots = patternSlots(pattern);
  const rawClauses = trimmed
    .split(/\s*(?:,|;|\band\b)\s*/i)
    .map(part => part.trim())
    .filter(Boolean);
  if (rawClauses.length === 0) return undefined;

  const valueOverrides = new Map<number, ThrowOverride>();
  const slotOverrides = new Map<number, ThrowOverride>();

  for (const clause of rawClauses) {
    // Strip optional leading "all" / "the".
    const cleaned = clause.replace(/^(?:all|the)\s+/i, "").trim();

    // 1. Positional slot target: "#2 backcross" or "slot 2 backcross"
    const slotMatch = /^(?:#|slot\s*)(\d+)\b\s*(.*)$/i.exec(cleaned);
    if (slotMatch) {
      const slotIndex = Number.parseInt(slotMatch[1], 10) - 1;
      if (slotIndex < 0 || slotIndex >= slots.length) return undefined;
      const written = parseModifierWords(slotMatch[2]);
      const mod = written && forSlot(written, slots[slotIndex]);
      if (!mod) return undefined;
      slotOverrides.set(slotIndex, { ...slotOverrides.get(slotIndex), ...mod });
      continue;
    }

    // 2. Value target: "6", "6s", "6's", "6x", "6xs", "6x's", "as", "a's"
    const valueMatch = /^([0-9a-z])(x)?(?:'?s)?\b\s+(.+)$/i.exec(cleaned);
    if (!valueMatch) return undefined;

    const digit = valueMatch[1].toLowerCase();
    const wantCross = valueMatch[2] !== undefined;
    const value = Number.parseInt(digit, 36);
    if (!Number.isFinite(value)) return undefined;

    const matching = slots.filter(s =>
      s.value === value && (!wantCross || s.cross === true),
    );
    if (matching.length === 0) return undefined;

    const written = parseModifierWords(valueMatch[3]);
    if (!written || !matching.some(s => forSlot(written, s))) return undefined;

    for (const s of matching) {
      // A 4 also names every 4x, which a column leaves alone.
      const mod = forSlot(written, s);
      if (!mod) continue;
      valueOverrides.set(s.slot, { ...valueOverrides.get(s.slot), ...mod });
    }
  }

  const merged: Record<number, ThrowOverride> = {};
  for (const s of slots) {
    const base = valueOverrides.get(s.slot);
    const specific = slotOverrides.get(s.slot);
    if (base || specific) {
      merged[s.slot] = { ...base, ...specific };
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

/** Checks whether a string is a valid siteswap token (async or sync). */
function isValidSiteswapToken(token: string): boolean {
  try {
    return validateSiteswap(parseSiteswap(token)).valid;
  } catch {
    return false;
  }
}

export type ExtractedOverrides = {
  /** Input text with the override wrapper removed (pattern and any other line words remain). */
  withoutOverrides: string;
  /** Raw text inside `(...)`, `{...}`, or after `with ...`. */
  overrideText: string;
  /** Start/end character offsets of the override clause in the original string. */
  start: number;
  end: number;
};

/**
 * Extracts a per-throw override clause from a pattern input or routine line:
 * - `645 (6s single normal, 5s backcross)`
 * - `645 {6s single normal, 5s backcross}`
 * - `645 with 6's normal singles, 5 as backcrosses doubles`
 *
 * Returns undefined if no override clause is present (never touches valid sync siteswaps like `(6x,4)*`).
 */
export function extractThrowOverrides(input: string): ExtractedOverrides | undefined {
  // 1. Parenthesized or braced group: `(...)` or `{...}` that is NOT a sync siteswap pair.
  const SYNC_PAIR_INNER = /^[0-9a-z]x?\s*,\s*[0-9a-z]x?$/i;
  const groupPattern = /(\s*)(?:\(([^()]+)\)|\{([^{}]+)\})/g;
  for (const match of input.matchAll(groupPattern)) {
    const full = match[0];
    const inner = (match[2] ?? match[3] ?? "").trim();
    if (!inner) continue;
    // Skip sync siteswap pairs like `(6x,4)` or `(4x,2)` (whether or not `*` follows).
    if (match[2] !== undefined && (SYNC_PAIR_INNER.test(inner) || isValidSiteswapToken(`(${inner})`))) continue;
    // Must look like it starts with a target (`#1`, `6`, `6s`, `6's`, `6x`, `all 6s`, etc.) followed by a space + modifier.
    if (!/^(?:(?:all|the)\s+)?(?:#\d+|slot\s*\d+|[0-9a-z]x?(?:'?s)?)\s+\S/i.test(inner)) continue;
    const start = match.index;
    const end = start + full.length;
    const withoutOverrides = (input.slice(0, start) + input.slice(end)).replace(/\s+/g, " ").trim();
    return { withoutOverrides, overrideText: inner, start, end };
  }

  // 2. Natural-language `with ...` clause: `645 with 6's normal singles, 5 as backcrosses`
  const withMatch = /\s+\bwith\b\s+(.+)$/i.exec(input);
  if (withMatch) {
    const start = withMatch.index;
    const overrideText = withMatch[1].trim();
    if (overrideText) {
      const withoutOverrides = input.slice(0, start).trim();
      return { withoutOverrides, overrideText, start, end: input.length };
    }
  }

  return undefined;
}

/** Parses a siteswap string that may also carry per-throw overrides, e.g. `645 (6s single, 5s backcross)`. */
export function parseSiteswapWithOverrides(input: string): ParsedSiteswap {
  const extracted = extractThrowOverrides(input.trim());
  if (!extracted) return parseSiteswap(input);
  const pattern = parseSiteswap(extracted.withoutOverrides);
  const overrides = parseThrowOverrideClauses(extracted.overrideText, pattern);
  if (!overrides) {
    throw new Error(`Could not read throw settings: "${extracted.overrideText}"`);
  }
  pattern.throwOverrides = overrides;
  return pattern;
}

function formatSingleOverride(override: ThrowOverride): string {
  const parts: string[] = [];
  if (override.path) parts.push(override.path);
  if (override.style) parts.push(STYLE_NAMES[override.style]);
  if (override.spin !== undefined) parts.push(SPIN_NAMES[override.spin] ?? `${override.spin}x`);
  return parts.join(" ");
}

function overrideEqual(a: ThrowOverride | undefined, b: ThrowOverride | undefined): boolean {
  return (a?.style === b?.style) && (a?.spin === b?.spin) && (a?.path === b?.path);
}

/**
 * Formats per-slot overrides into clean canonical clauses:
 * - Groups identical overrides across all slots of a value (`6s single normal`, `5s backcross`).
 * - Emits `#n` only when individual slots of a repeated value differ (`5s double, #2 backcross`), or
 *   when a plain sync throw has a crossing twin set differently: `4` also names every `4x`.
 */
export function formatThrowOverrides(
  pattern: ParsedSiteswap,
  overrides: Record<number, ThrowOverride> | undefined,
): string {
  if (!overrides) return "";
  const slots = patternSlots(pattern);
  const clauses: string[] = [];
  const handled = new Set<number>();

  // Group slots by label (e.g. "6", "5", "6x").
  const byLabel = new Map<string, PatternSlotInfo[]>();
  for (const s of slots) {
    const list = byLabel.get(s.label) ?? [];
    list.push(s);
    byLabel.set(s.label, list);
  }

  for (const [label, group] of byLabel) {
    if (group.every(s => handled.has(s.slot))) continue;
    const crossing = byLabel.get(`${label}x`);
    if (crossing && !label.endsWith("x")) {
      const both = [...group, ...crossing];
      const sameThroughout = both.every(s => overrideEqual(overrides[s.slot], overrides[group[0].slot]));
      for (const s of sameThroughout ? both : group) handled.add(s.slot);
      for (const s of sameThroughout ? group.slice(0, 1) : group) {
        const text = formatSingleOverride(overrides[s.slot] ?? {});
        if (text) clauses.push(`${sameThroughout ? label : `#${s.slot + 1}`} ${text}`);
      }
      continue;
    }

    const groupOverrides = group.map(s => overrides[s.slot]);
    if (groupOverrides.every(o => !o || (!o.style && o.spin === undefined && !o.path))) continue;

    // If every slot in this value group has the exact same override, emit a single value clause.
    if (groupOverrides.every(o => overrideEqual(o, groupOverrides[0]))) {
      const text = formatSingleOverride(groupOverrides[0]!);
      if (text) clauses.push(`${label} ${text}`);
      for (const s of group) handled.add(s.slot);
      continue;
    }

    // Check if there's a common shared property across all slots in the group (e.g. all 5 double, #2 backcross).
    const shared: ThrowOverride = {};
    if (groupOverrides.every(o => o?.path && o.path === groupOverrides[0]?.path)) shared.path = groupOverrides[0]!.path;
    if (groupOverrides.every(o => o?.style && o.style === groupOverrides[0]?.style)) shared.style = groupOverrides[0]!.style;
    if (groupOverrides.every(o => o?.spin !== undefined && o.spin === groupOverrides[0]?.spin)) shared.spin = groupOverrides[0]!.spin;

    const sharedText = formatSingleOverride(shared);
    if (sharedText) {
      clauses.push(`${label} ${sharedText}`);
    }

    for (const s of group) {
      const o = overrides[s.slot];
      if (!o) continue;
      const diff: ThrowOverride = {};
      if (o.path && o.path !== shared.path) diff.path = o.path;
      if (o.style && o.style !== shared.style) diff.style = o.style;
      if (o.spin !== undefined && o.spin !== shared.spin) diff.spin = o.spin;
      const diffText = formatSingleOverride(diff);
      if (diffText) clauses.push(`#${s.slot + 1} ${diffText}`);
      handled.add(s.slot);
    }
  }

  return clauses.length > 0 ? `(${clauses.join(", ")})` : "";
}

/** Formats a base siteswap string together with its per-slot overrides. */
export function formatPatternWithOverrides(
  basePattern: string,
  pattern: ParsedSiteswap,
  overrides: Record<number, ThrowOverride> | undefined,
): string {
  const formatted = formatThrowOverrides(pattern, overrides);
  return formatted ? `${basePattern} ${formatted}` : basePattern;
}

/** Updates (or inserts/removes) the override clause on a single routine script line, preserving cameras/locations/repeats. */
export function replaceLineThrowOverrides(
  rawLine: string,
  pattern: ParsedSiteswap,
  overrides: Record<number, ThrowOverride> | undefined,
): string {
  const formatted = formatThrowOverrides(pattern, overrides);
  const extracted = extractThrowOverrides(rawLine);
  if (extracted) {
    const before = rawLine.slice(0, extracted.start).trimEnd();
    const after = rawLine.slice(extracted.end);
    return formatted ? `${before} ${formatted}${after}` : `${before}${after}`;
  }
  if (!formatted) return rawLine;
  // Insert right after the pattern token (or before any comma / comment).
  const commentMatch = /(?:#(?!\d+\b)|\/\/)/.exec(rawLine);
  const commentIdx = commentMatch ? commentMatch.index : -1;
  const head = commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine;
  const tail = commentIdx >= 0 ? rawLine.slice(commentIdx) : "";
  const commaIdx = head.indexOf(",");
  if (commaIdx >= 0) {
    return `${head.slice(0, commaIdx).trimEnd()} ${formatted}${head.slice(commaIdx)}${tail}`;
  }
  return `${head.trimEnd()} ${formatted}${tail ? " " + tail : ""}`;
}

/** Whether a throw goes up on the outside: reverse and column do, normal does not, and unset takes the fallback. */
export function resolveOutsideOverride(
  override: ThrowOverride | undefined,
  defaultOutside: boolean,
): boolean {
  return override?.path === undefined ? defaultOutside : override.path !== "normal";
}

export function cleanOverride(override: ThrowOverride): ThrowOverride | undefined {
  const next: ThrowOverride = {};
  if (override.style) next.style = override.style;
  if (override.spin !== undefined) next.spin = override.spin;
  if (override.path) next.path = override.path;
  return next.style || next.spin !== undefined || next.path ? next : undefined;
}

/**
 * If an async siteswap string is an exact repetition of a shorter period (e.g. "55555" -> "5",
 * "645645" -> "645"), returns that minimal base; otherwise undefined.
 */
export function minimalAsyncPeriod(source: string): string | undefined {
  const clean = source.trim();
  if (clean.length < 2 || clean.includes("(")) return undefined;
  for (let len = 1; len <= clean.length / 2; len++) {
    if (clean.length % len !== 0) continue;
    const unit = clean.slice(0, len);
    if (unit.repeat(clean.length / len) === clean) return unit;
  }
  return undefined;
}

/** Which slot of a pattern with `slotCount` slots a throw is, whether that is the pattern it was built from or its split form. */
export function slotOfThrow(event: ThrowEvent, slotCount: number): number | undefined {
  if (event.patternIndex === undefined) return undefined;
  return ((event.patternIndex % slotCount) + slotCount) % slotCount;
}

/** The overrides of a pattern once split into repeats of itself: each repeat takes the same ones. */
export function splitOverrides(pattern: ParsedSiteswap, split: ParsedSiteswap): Record<number, ThrowOverride> {
  const next: Record<number, ThrowOverride> = {};
  for (let slot = 0; slot < split.values.length; slot++) {
    const override = pattern.throwOverrides?.[slot % pattern.values.length];
    if (override) next[slot] = { ...override };
  }
  return next;
}

/** The overrides of a split pattern once collapsed: each setting that every repeat agrees on. */
export function unsplitOverrides(pattern: ParsedSiteswap, collapsed: ParsedSiteswap): Record<number, ThrowOverride> {
  const next: Record<number, ThrowOverride> = {};
  const period = collapsed.values.length;
  for (let slot = 0; slot < period; slot++) {
    const shared: ThrowOverride = { ...pattern.throwOverrides?.[slot] };
    for (let twin = slot + period; twin < pattern.values.length; twin += period) {
      const other = pattern.throwOverrides?.[twin];
      if (other?.style !== shared.style) delete shared.style;
      if (other?.spin !== shared.spin) delete shared.spin;
      if (other?.path !== shared.path) delete shared.path;
    }
    const cleaned = cleanOverride(shared);
    if (cleaned) next[slot] = cleaned;
  }
  return next;
}

/** A pattern's text with its throw settings written the current way: links and saved patterns may still say inside or outside. */
export function currentWording(text: string): string {
  const extracted = extractThrowOverrides(text);
  if (!extracted || !/\b(?:inside|outside)\b/i.test(extracted.overrideText)) return text;
  const pattern = parseSiteswapWithOverrides(text);
  return formatPatternWithOverrides(extracted.withoutOverrides, pattern, pattern.throwOverrides);
}

/** What to reload for the text in the Siteswap box, which shows the running pattern without its overrides. */
export function withRunningOverrides(typed: string, running: string): string {
  const text = typed.trim();
  return extractThrowOverrides(running)?.withoutOverrides === text ? running : text;
}

/**
 * Expands a compact async siteswap into individually configurable throw tiles:
 * - Single-throw patterns (e.g. "5" with 5 props -> "55555") split to one tile per prop.
 * - Odd-period multi-throw patterns (e.g. "645" -> "645645") double to separate left/right hands.
 */
export function splitPatternForConfig(pattern: ParsedSiteswap): string | undefined {
  if (pattern.synchronousPairs) return undefined;
  const source = pattern.source.trim();
  const len = pattern.values.length;
  if (len === 0) return undefined;
  const validation = validateSiteswap(pattern);
  if (!validation.valid) return undefined;
  if (len === 1 && validation.ballCount > 1 && validation.ballCount <= 12) {
    return source.repeat(validation.ballCount);
  }
  if (len > 1 && len % 2 === 1 && len * 2 <= 12) {
    return source.repeat(2);
  }
  return undefined;
}
