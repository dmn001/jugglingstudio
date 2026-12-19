import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { routineCatchWidthCm } from "../src/core/patternCatchWidth";
import {
  applyRoutineAutocomplete,
  POPULAR_SITESWAPS,
  routineAutocompleteSuggestions,
  routineClickSuggestions,
  type AutocompleteItem,
} from "../src/core/routineAutocomplete";
import { isRoutineLineWrong, propCountAbove, routineWords, siteswapCount } from "../src/core/routineWords";
import { findFlightCollision } from "../src/simulation/collisions";
import { setCatchWidth, setPropType } from "../src/simulation/trajectory";

const kinds = (line: string) => routineWords(line).map(word => `${word.kind}:${line.slice(word.start, word.end)}`);
const labels = (items: readonly AutocompleteItem[] | undefined) => items?.map(item => item.label) ?? [];
/** Clicks inside `word` in the script and lists what is offered. */
const clickOn = (script: string, word: string) => routineClickSuggestions(script, script.lastIndexOf(word) + 1);

describe("routine words", () => {
  it("names each part of a line", () => {
    expect(kinds("5 clubs")).toEqual(["pattern:5", "prop:clubs"]);
    expect(kinds("5 reverse body throws singles")).toEqual(["pattern:5", "style:reverse body throws", "spin:singles"]);
    expect(kinds("3 up 360 to squash court")).toEqual(["turn:3 up 360", "location:squash court"]);
    expect(kinds("(6x, 4)* backcrosses x3")).toEqual(["pattern:(6x, 4)*", "style:backcrosses", "repeat:x3"]);
    expect(kinds("5, camera three quarter left smooth @4")).toEqual(["pattern:5", "camera:camera three quarter left smooth", "setting:@4"]);
    expect(kinds("7 club half shower left")).toEqual(["pattern:7", "prop:club", "shower:half shower left"]);
    expect(kinds("645 # 360 backcrosses")).toEqual(["pattern:645"]);
    expect(kinds("backrosses")).toEqual([]);
  });

  it("recognises every line of the shipped routines, and calls none of them wrong", () => {
    const { routines } = JSON.parse(readFileSync("src/routines.json", "utf8")) as { routines: { name: string; script: string[] }[] };
    for (const { name, script } of routines) {
      script.forEach((line, index) => {
        expect(routineWords(line).length, `${name}: ${line}`).toBeGreaterThan(0);
        expect(isRoutineLineWrong(line, propCountAbove(script, index)), `${name}: ${line}`).toBe(false);
      });
    }
  });

  it("calls misspellings and invalid siteswaps wrong", () => {
    for (const line of ["5 backrosses", "camera sideways", "543", "location moon"]) {
      expect(isRoutineLineWrong(line, 5), line).toBe(true);
    }
  });
});

describe("the popular siteswaps on offer", () => {
  it("lists at most ten for each number of props, all of that number", () => {
    for (const [count, siteswaps] of Object.entries(POPULAR_SITESWAPS)) {
      expect(siteswaps.length).toBeLessThanOrEqual(10);
      for (const siteswap of siteswaps) expect(siteswapCount(siteswap), siteswap).toBe(Number(count));
    }
  });

  it.each(["club", "ball", "ring"] as const)("builds every one clear of collisions with a %s", prop => {
    try {
      setPropType(prop);
      for (const [count, siteswaps] of Object.entries(POPULAR_SITESWAPS)) {
        for (const siteswap of siteswaps) {
          const script = `${count} ${prop}\n${count}\n${siteswap}\n${count}`;
          setCatchWidth((routineCatchWidthCm(script, prop) ?? 65) / 100);
          const { schedule, regions, totalBeats } = buildRoutineScript(script);
          for (const event of schedule.events) event.competence = 0.95;
          for (const region of regions) {
            expect(findFlightCollision(schedule, region.startBeat, Math.min(region.endBeat, totalBeats), 60 / region.tempo, false),
              `${siteswap} with ${prop}s`).toBeUndefined();
          }
        }
      }
    } finally {
      setPropType("ball");
      setCatchWidth(0.65);
    }
  }, 300000);
});

describe("routine script menus", () => {
  it("offers everything on a blank line without choosing any of it", () => {
    const result = routineAutocompleteSuggestions("5 clubs\n", 8)!;
    expect(result.passive).toBe(true);
    expect(labels(result.items)).toEqual(["pattern", "throw style", "turn", "spins", "shower", "camera", "location", "prop"]);
    expect(labels(result.items[0].items)).toContain("97531");
    expect(labels(result.items[2].items)).toContain("3 up 360");
    // Nothing to style or turn out of yet.
    expect(labels(routineAutocompleteSuggestions("", 0)!.items)).toEqual(["pattern", "camera", "location", "prop"]);
  });

  it("only offers lines the parser accepts", () => {
    const leaves = (items: readonly AutocompleteItem[]): string[] =>
      items.flatMap(item => item.items ? leaves(item.items) : [item.insert]);
    for (const line of leaves(routineAutocompleteSuggestions("5 clubs\n", 8)!.items)) {
      expect(isRoutineLineWrong(line, 5), line).toBe(false);
    }
    for (const rest of leaves(routineAutocompleteSuggestions("5 ", 2)!.items)) {
      expect(isRoutineLineWrong(`5 ${rest}`, 5), `5 ${rest}`).toBe(false);
    }
    for (const rest of leaves(routineAutocompleteSuggestions("5\n360 ", 6)!.items)) {
      expect(isRoutineLineWrong(`360 ${rest}`, 5), `360 ${rest}`).toBe(false);
    }
  });

  it("offers repeats after a line, and swaps a clicked one", () => {
    for (const script of ["5 backcrosses ", "5 shower ", "5 backcrosses x"]) {
      expect(labels(routineAutocompleteSuggestions(script, script.length)?.items), script).toEqual(["x2", "x3", "x4", "x5", "x10"]);
    }
    const script = "5\n360 x2";
    const result = clickOn(script, "x2")!;
    expect(applyRoutineAutocomplete(script, result, result.items.find(item => item.label === "x10")!).text).toBe("5\n360 x10");
    for (const line of ["5 x3", "360 x2", "5 backcrosses x10"]) expect(isRoutineLineWrong(line, 5), line).toBe(false);
  });

  it("finds a style at the start of a line", () => {
    expect(labels(routineAutocompleteSuggestions("5\nrev", 5)?.items)).toEqual(["reverse body throws"]);
  });

  it("swaps a clicked word for another of its kind", () => {
    const script = "5 clubs\n645 backcrosses, camera side smooth\n360 to beach";
    const pattern = clickOn(script, "645")!;
    expect(labels(pattern.items)).toEqual(expect.arrayContaining(["744", "753", "97531"]));
    expect(labels(pattern.items)).not.toContain("645");
    const swapped = applyRoutineAutocomplete(script, pattern, pattern.items.find(item => item.label === "744")!);
    expect(swapped.text).toBe(script.replace("645", "744"));

    const camera = clickOn(script, "side")!;
    expect(applyRoutineAutocomplete(script, camera, camera.items.find(item => item.label === "wide")!).text)
      .toBe(script.replace("side", "wide"));
    expect(labels(clickOn(script, "backcrosses")?.items)).toContain("body throws");
    expect(labels(clickOn(script, "360")?.items)).toContain("3 up 360");
    expect(labels(clickOn(script, "beach")?.items)).toContain("lawn");
    // Beside a prop or "shower" the number is how many props, not a siteswap.
    for (const line of ["5 clubs", "5 club backcrosses", "5 club shower", "5 shower"]) {
      expect(labels(clickOn(line, "5")?.items), line).toEqual(["3", "4", "6", "7", "8", "9"]);
    }
    for (const [line, word] of [["5", "5"], ["5 backcrosses", "5"], ["645 clubs", "645"]]) {
      expect(labels(clickOn(line, word)?.items), line).toContain("744");
    }
  });
});
