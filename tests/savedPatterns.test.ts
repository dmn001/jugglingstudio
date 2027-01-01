import { describe, expect, it } from "vitest";
import {
  loadSavedPatterns,
  removeSavedPattern,
  saveSavedPatterns,
  savedPatternKey,
  sortSavedPatterns,
  toggleSavedPattern,
  type SavedPattern,
} from "../src/core/savedPatterns";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
  };
}

describe("saved patterns store", () => {
  it("toggles, deduplicates, persists, and removes customized siteswaps", () => {
    const storage = memoryStorage();
    const entry: SavedPattern = {
      pattern: "645 (6s inside single, 5s backcross)",
      prop: "club",
      style: "standard",
      spins: "auto",
    };

    const first = toggleSavedPattern([], entry);
    expect(first.saved).toBe(true);
    expect(first.next).toHaveLength(1);
    expect(first.next[0]).toEqual({ pattern: "645 (6s inside single, 5s backcross)", prop: "club" });

    saveSavedPatterns(storage, first.next);
    const reloaded = loadSavedPatterns(storage);
    expect(reloaded).toEqual(first.next);

    // Toggling the same entry again removes it.
    const second = toggleSavedPattern(reloaded, entry);
    expect(second.saved).toBe(false);
    expect(second.next).toHaveLength(0);

    // Removing by key works cleanly.
    const withTwo = toggleSavedPattern(first.next, { pattern: "55555 (#1 backcross)", prop: "club" }).next;
    expect(withTwo).toHaveLength(2);
    const remaining = removeSavedPattern(withTwo, savedPatternKey(entry));
    expect(remaining).toHaveLength(1);
    expect(remaining[0].pattern).toBe("55555 (#1 backcross)");
  });

  it("sorts saved patterns by newest, alpha, or prop count", () => {
    const items: SavedPattern[] = [
      { pattern: "744 (4 double)", prop: "club" },
      { pattern: "423 (4 backcross)", prop: "club" },
      { pattern: "645 (6 inside)", prop: "club" },
    ];
    expect(sortSavedPatterns(items, "newest").map(i => i.pattern)).toEqual([
      "744 (4 double)", "423 (4 backcross)", "645 (6 inside)",
    ]);
    expect(sortSavedPatterns(items, "alpha").map(i => i.pattern)).toEqual([
      "423 (4 backcross)", "645 (6 inside)", "744 (4 double)",
    ]);
    expect(sortSavedPatterns(items, "props").map(i => i.pattern)).toEqual([
      "423 (4 backcross)", "645 (6 inside)", "744 (4 double)",
    ]);
  });

  it("sorts a chain by its number of props", () => {
    const items: SavedPattern[] = [{ pattern: "5, 645", prop: "ball" }, { pattern: "3", prop: "ball" }, { pattern: "7", prop: "ball" }];
    expect(sortSavedPatterns(items, "props").map(i => i.pattern)).toEqual(["3", "5, 645", "7"]);
  });
});
