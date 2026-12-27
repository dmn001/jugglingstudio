import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { OWN_PATTERN_HEADINGS, UNGROUPED, ownPatternGroup } from "../src/core/ownPatternGroups";
import { addNestedPatterns } from "../src/simulation/nestedJugglers";
import type { ImportedCatalogue } from "../src/simulation/importedMotion";

const catalogue: ImportedCatalogue = JSON.parse(readFileSync("public/jugglinglab/catalogue.json", "utf8"));
addNestedPatterns(catalogue);
const own = catalogue.entries.filter(entry => entry.collection === "Dave's Remastered Collection");

it("gives every pattern in the app's own collection a group, and every group some patterns", () => {
  const under = own.map(entry => OWN_PATTERN_HEADINGS[ownPatternGroup(entry.name)]);
  // A new pattern shows up here until it is given a group in ownPatternGroups.ts.
  expect(own.filter((_, i) => under[i] === UNGROUPED).map(entry => entry.name)).toEqual([]);
  expect(new Set(under)).toEqual(new Set(OWN_PATTERN_HEADINGS.filter(heading => heading !== UNGROUPED)));
});

it("names only patterns that exist, so a renamed one is noticed", () => {
  const source = readFileSync("src/core/ownPatternGroups.ts", "utf8");
  const listed = [...source.slice(0, source.indexOf("/** The heading for patterns")).matchAll(/patterns: \[([\s\S]*?)\]/g)]
    .flatMap(([, list]) => [...list.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(([, name]) => name.replace(/\\"/g, '"')));
  const names = own.map(entry => entry.name);
  expect(listed.length).toBeGreaterThan(50);
  expect(listed.filter(name => !names.includes(name))).toEqual([]);
  expect(new Set(listed).size).toBe(listed.length);
});
