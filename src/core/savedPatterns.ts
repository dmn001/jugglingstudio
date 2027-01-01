import { splitSiteswapSequence } from "./splitSiteswapSequence";
import { currentWording, extractThrowOverrides, parseSiteswapWithOverrides } from "./throwOverrides";
import type { ThrowStyle } from "./types";
import { validateSiteswap } from "./validateSiteswap";

export const SAVED_PATTERNS_STORAGE_KEY = "juggling-studio-saved-patterns";
export const SAVED_PATTERNS_SORT_KEY = "juggling-studio-saved-patterns-sort";
export type SavedPatternSort = "newest" | "alpha" | "props";

export type SavedPattern = {
  /** Full pattern text, including any per-throw overrides (e.g. `645 (6 normal single, 5 backcross)`). */
  pattern: string;
  prop: "ball" | "club" | "ring";
  style?: ThrowStyle;
  spins?: string;
};

type MinimalStorage = Pick<Storage, "getItem" | "setItem">;

const VALID_PROPS = new Set(["ball", "club", "ring"]);
const VALID_STYLES = new Set<ThrowStyle>(["standard", "backcross", "overhead", "millsMess", "albert", "trebla"]);

export function savedPatternKey(entry: SavedPattern): string {
  const style = entry.style && entry.style !== "standard" ? entry.style : "standard";
  const spins = entry.prop === "club" && entry.spins && entry.spins !== "auto" ? entry.spins : "auto";
  return `${entry.pattern.trim()}|${entry.prop}|${style}|${spins}`;
}

export function loadSavedPatterns(storage: MinimalStorage | undefined): SavedPattern[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(SAVED_PATTERNS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: SavedPattern[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const pattern = typeof rec.pattern === "string" ? savedText(rec.pattern.trim()) : "";
      const prop = typeof rec.prop === "string" && VALID_PROPS.has(rec.prop)
        ? (rec.prop as SavedPattern["prop"])
        : "club";
      if (!pattern) continue;
      const style = typeof rec.style === "string" && VALID_STYLES.has(rec.style as ThrowStyle) && rec.style !== "standard"
        ? (rec.style as ThrowStyle)
        : undefined;
      const spins = prop === "club" && typeof rec.spins === "string" && rec.spins !== "auto" && rec.spins.length > 0
        ? rec.spins
        : undefined;
      const entry: SavedPattern = { pattern, prop, ...(style ? { style } : {}), ...(spins ? { spins } : {}) };
      const key = savedPatternKey(entry);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
    }
    return out;
  } catch {
    return [];
  }
}

export function saveSavedPatterns(storage: MinimalStorage | undefined, list: readonly SavedPattern[]): void {
  if (!storage) return;
  try {
    storage.setItem(SAVED_PATTERNS_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Ignore quota / private-browsing storage errors.
  }
}

export function toggleSavedPattern(
  list: readonly SavedPattern[],
  entry: SavedPattern,
): { next: SavedPattern[]; saved: boolean } {
  const targetKey = savedPatternKey(entry);
  const exists = list.some(item => savedPatternKey(item) === targetKey);
  if (exists) {
    return { next: list.filter(item => savedPatternKey(item) !== targetKey), saved: false };
  }
  const normalized: SavedPattern = {
    pattern: entry.pattern.trim(),
    prop: entry.prop,
    ...(entry.style && entry.style !== "standard" ? { style: entry.style } : {}),
    ...(entry.prop === "club" && entry.spins && entry.spins !== "auto" ? { spins: entry.spins } : {}),
  };
  return { next: [normalized, ...list], saved: true };
}

export function removeSavedPattern(list: readonly SavedPattern[], key: string): SavedPattern[] {
  return list.filter(item => savedPatternKey(item) !== key);
}

/** One that no longer reads is kept as it is, rather than losing the whole list. */
function savedText(pattern: string): string {
  try {
    return currentWording(pattern);
  } catch {
    return pattern;
  }
}

function propCountOf(patternText: string): number {
  try {
    // Every pattern of a chain has the same number of props.
    const first = extractThrowOverrides(patternText) ? patternText : splitSiteswapSequence(patternText)[0];
    const res = validateSiteswap(parseSiteswapWithOverrides(first));
    return res.valid ? res.ballCount : 0;
  } catch {
    return 0;
  }
}

export function sortSavedPatterns(
  list: readonly SavedPattern[],
  mode: SavedPatternSort,
): SavedPattern[] {
  if (mode === "newest") return [...list];
  if (mode === "alpha") {
    return [...list].sort((a, b) => a.pattern.localeCompare(b.pattern));
  }
  return [...list].sort((a, b) =>
    (propCountOf(a.pattern) - propCountOf(b.pattern)) || a.pattern.localeCompare(b.pattern),
  );
}
