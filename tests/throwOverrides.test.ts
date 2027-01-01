import { afterEach, describe, expect, it } from "vitest";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { buildSchedule } from "../src/core/buildSchedule";
import { turnPresetsForBallCount } from "../src/core/buildFiveUp360";
import { insertTurn } from "../src/core/insertTurn";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { CHECKED_COMPETENCES, patternFit } from "../src/core/patternFit";
import {
  formatPatternWithOverrides,
  minimalAsyncPeriod,
  parseSiteswapWithOverrides,
  replaceLineThrowOverrides,
  slotOfThrow,
  splitOverrides,
  splitPatternForConfig,
  unsplitOverrides,
  withRunningOverrides,
} from "../src/core/throwOverrides";
import {
  canonicalRotation,
  defaultTempoForPattern,
  defaultTempoForSiteswap,
  saveCustomSettings,
} from "../src/simulation/defaultTempo";
import { applyThrowStyle, setPropType, USUAL_FIT } from "../src/simulation/trajectory";

afterEach(() => {
  setPropType("ball");
});

describe("per-slot throw overrides", () => {
  it("parses parenthesized and natural-language 'with' phrasing identically", () => {
    const a = parseSiteswapWithOverrides("645 (6s inside single, 5s backcross double)");
    const b = parseSiteswapWithOverrides("645 with 6's inside singles, 5 as backcrosses doubles");
    expect(a.throwOverrides).toEqual({
      0: { path: "inside", spin: 1 },
      2: { style: "backcross", spin: 2 },
    });
    expect(b.throwOverrides).toEqual(a.throwOverrides);
  });

  it("supports different throws for the same siteswap number via #slot", () => {
    const parsed = parseSiteswapWithOverrides("5551 (5s double, #2 backcross)");
    expect(parsed.throwOverrides).toEqual({
      0: { spin: 2 },
      1: { spin: 2, style: "backcross" },
      2: { spin: 2 },
    });
    expect(formatPatternWithOverrides("5551", parsed, parsed.throwOverrides)).toBe(
      "5551 (5 double, #2 backcross)",
    );
  });

  it("parses overrides on synchronous siteswaps without clashing with sync parens", () => {
    const parsed = parseSiteswapWithOverrides("(6x,4)* (6x single, 4 backcross)");
    expect(parsed.synchronousPairs?.length).toBe(2);
    expect(parsed.throwOverrides?.[0]).toEqual({ spin: 1 });
    expect(parsed.throwOverrides?.[1]).toEqual({ style: "backcross" });
  });

  it("stamps per-slot style, spin, outside, and patternSlot onto scheduled events and preserves customStyle", () => {
    const parsed = parseSiteswapWithOverrides("645 (6s inside single, 5s backcross)");
    const schedule = buildSchedule(parsed, { durationBeats: 40 });
    const sixes = schedule.events.filter(e => e.beat >= 0 && e.value === 6);
    const fives = schedule.events.filter(e => e.beat >= 0 && e.value === 5);
    const fours = schedule.events.filter(e => e.beat >= 0 && e.value === 4);

    expect(sixes.length).toBeGreaterThan(0);
    expect(sixes.every(e => e.spin === 1 && !e.outside && e.patternSlot === 0)).toBe(true);
    expect(fives.every(e => e.style === "backcross" && e.customStyle && e.patternSlot === 2)).toBe(true);
    expect(fours.every(e => e.style === undefined && e.patternSlot === 1)).toBe(true);

    // Pattern-wide style picker must not overwrite custom per-slot styles.
    applyThrowStyle(schedule.events, -Infinity, "overhead");
    expect(fives.every(e => e.style === "backcross")).toBe(true);
    expect(fours.every(e => e.style === "overhead")).toBe(true);
  });

  it("clears 645 with 6s inside at USUAL_FIT via a forward depth lane for balls and clubs", () => {
    const inside645 = parseSiteswapWithOverrides("645 (6s inside)");
    for (const prop of ["ball", "club"] as const) {
      setPropType(prop);
      const result = patternFit(inside645, USUAL_FIT, CHECKED_COMPETENCES, "standard");
      expect(result.perfect).toBe(false);
      expect(result.fit).toEqual(USUAL_FIT);
    }
  });

  it("compiles routine scripts with per-throw overrides, #slot targets, and standalone roof location", () => {
    const script = [
      "roof",
      "clubs",
      "645 (6s inside single, 5s backcross), camera side",
      "744 with 4s double, #2 backcross",
    ].join("\n");
    const result = buildRoutineScript(script);
    expect(result.regions[0].location).toBe("rooftop");
    expect(result.regions[0].cameraSwitch?.camera).toBe("side");
    const firstLineEvents = result.schedule.events.filter(
      e => e.beat >= result.regions[0].startBeat && e.beat < result.regions[0].endBeat,
    );
    expect(firstLineEvents.some(e => e.value === 6 && e.spin === 1 && !e.outside)).toBe(true);
    expect(firstLineEvents.some(e => e.value === 5 && e.style === "backcross")).toBe(true);
  });

  it("updates routine script lines cleanly without clobbering cameras or comments", () => {
    const parsed = parseSiteswapWithOverrides("645");
    const updated = replaceLineThrowOverrides(
      "645, camera side # keep comment",
      parsed,
      { 0: { path: "inside", spin: 1 }, 2: { style: "backcross" } },
    );
    expect(updated).toBe("645 (6 inside single, 5 backcross), camera side # keep comment");
  });

  it("splits compact patterns into per-prop / per-hand tiles and unsplits back cleanly", () => {
    expect(splitPatternForConfig(parseSiteswapWithOverrides("5"))).toBe("55555");
    expect(splitPatternForConfig(parseSiteswapWithOverrides("3"))).toBe("333");
    expect(splitPatternForConfig(parseSiteswapWithOverrides("645"))).toBe("645645");
    expect(minimalAsyncPeriod("55555")).toBe("5");
    expect(minimalAsyncPeriod("645645")).toBe("645");
    expect(minimalAsyncPeriod("645")).toBeUndefined();
  });

  it("blends default tempo proportionally across per-slot styles for both uniform and mixed patterns", () => {
    setPropType("club");
    const std5 = defaultTempoForPattern(parseSiteswapWithOverrides("55555"), "standard");
    const oneBc = defaultTempoForPattern(parseSiteswapWithOverrides("55555 (#1 backcross)"), "standard");
    const threeBc = defaultTempoForPattern(parseSiteswapWithOverrides("55555 (#1 backcross, #2 backcross, #3 backcross)"), "standard");
    const allBc = defaultTempoForPattern(parseSiteswapWithOverrides("55555 (5s backcross)"), "standard");
    expect(std5).toBe(180);
    expect(oneBc).toBe(175);
    expect(threeBc).toBe(165);
    expect(allBc).toBe(155);

    const std645 = defaultTempoForPattern(parseSiteswapWithOverrides("645"), "standard");
    const mix645 = defaultTempoForPattern(parseSiteswapWithOverrides("645 (5s backcross)"), "standard");
    const bc645 = defaultTempoForPattern(parseSiteswapWithOverrides("645"), "backcross");
    expect(mix645).toBeLessThan(std645);
    expect(mix645).toBeGreaterThan(bc645);
  });
});

describe("keeping throw settings", () => {
  it.each([
    ["(4,4)(4x,4x)", { 0: { style: "backcross" }, 1: { style: "backcross" } }, "(#1 backcross, #2 backcross)"],
    ["(4,4)(4x,4x)", { 0: { spin: 2 }, 1: { spin: 2 }, 2: { spin: 1 }, 3: { spin: 1 } }, "(#1 double, #2 double, 4x single)"],
    ["(4,4)(4x,4x)", { 0: { spin: 2 }, 1: { spin: 2 }, 2: { spin: 2 }, 3: { spin: 2 } }, "(4 double)"],
    ["(4,4)(4x,4x)", { 2: { spin: 1 }, 3: { spin: 1 } }, "(4x single)"],
    ["(4,4)(4x,4x)", { 0: { spin: 2 }, 1: { spin: 2, style: "backcross" }, 2: { path: "outside" } }, undefined],
  ] as const)("writes %s with %j so that it reads back the same", (source, overrides, text) => {
    const line = formatPatternWithOverrides(source, parseSiteswap(source), overrides);
    if (text) expect(line).toBe(`${source} ${text}`);
    expect(parseSiteswapWithOverrides(line).throwOverrides).toEqual(overrides);
  });

  it("gives each repeat of a split pattern the settings of the throw it repeats", () => {
    const pattern = parseSiteswapWithOverrides("744 (#2 backcross)");
    const split = parseSiteswap("744744");
    split.throwOverrides = splitOverrides(pattern, split);
    expect(split.throwOverrides).toEqual({ 1: { style: "backcross" }, 4: { style: "backcross" } });
    expect(unsplitOverrides(split, parseSiteswap("744"))).toEqual(pattern.throwOverrides);
  });

  it("keeps only the settings every repeat shares when collapsing a split pattern", () => {
    const split = parseSiteswapWithOverrides("55555 (5 double, #2 backcross)");
    expect(unsplitOverrides(split, parseSiteswap("5"))).toEqual({ 0: { spin: 2 } });
  });

  it("reloads the running settings for the pattern shown, and whatever else was typed as it is", () => {
    const running = "645 (6 inside single, 5 backcross)";
    expect(withRunningOverrides(" 645 ", running)).toBe(running);
    expect(withRunningOverrides("744", running)).toBe("744");
    expect(withRunningOverrides("645 (4 double)", running)).toBe("645 (4 double)");
    expect(withRunningOverrides("5, 645", "5, 645")).toBe("5, 645");
  });

  it.each(turnPresetsForBallCount(5).map(preset => preset.id))("knows which throw is which after %s", id => {
    const before = buildSchedule(parseSiteswap("5"), { durationBeats: 400 });
    const after = insertTurn(before, id, 20, 180);
    const later = after.events.filter(event => event.beat > 200 && event.beat < 300);
    expect(later.length).toBeGreaterThan(50);
    const slots = later.map(event => slotOfThrow(event, 5)!);
    expect(slots.every(slot => Number.isInteger(slot) && slot >= 0 && slot < 5)).toBe(true);
    // One after another, in the pattern's own order.
    expect(slots.every((slot, i) => i === 0 || slot === (slots[i - 1] + 1) % 5)).toBe(true);
  });
});

describe("code review bug fix regressions", () => {
  it("encodes high throws in base-36 and avoids NaN when custom settings are saved", () => {
    expect(canonicalRotation([10, 2])).toBe("2a");
    expect(canonicalRotation([1, 0, 2])).toBe("021");
    saveCustomSettings("3", { tempo: 140, patternScale: "82" });
    const estimated = defaultTempoForSiteswap([7, 4, 4, 1]);
    expect(Number.isFinite(estimated)).toBe(true);
    expect(estimated).toBeGreaterThanOrEqual(40);
  });
});
