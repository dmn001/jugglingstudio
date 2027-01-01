import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { OWN_COLLECTION, patternFromLink, patternLinkName } from "../src/core/patternLink";
import type { ImportedCatalogue } from "../src/simulation/importedMotion";
import { addNestedPatterns } from "../src/simulation/nestedJugglers";

const catalogue: ImportedCatalogue = JSON.parse(readFileSync("public/jugglinglab/catalogue.json", "utf8"));
addNestedPatterns(catalogue);
const { entries } = catalogue;
const own = entries.filter(entry => entry.collection === OWN_COLLECTION);
const named = (name: string) => own.find(entry => entry.name === name)!;

it.each([
  ["Herding Cats", "herding-cats"],
  ["Cat's Cradle", "cats-cradle"],
  ["Are We There Yet?", "are-we-there-yet"],
  ["Flash Mob (may lag your phone)", "flash-mob"],
  ["Schrödinger's Cascade", "schrodingers-cascade"],
  ["London Bridge Is Throwing Down", "london-bridge-is-throwing-down"],
])("links to %s as %s", (name, link) => {
  expect(patternLinkName(named(name))).toBe(link);
  expect(patternFromLink(link, entries)).toBe(named(name));
});

it("gives each of the app's own patterns a link of its own, which leads back to it", () => {
  expect(own.length).toBeGreaterThan(100);
  expect(new Set(own.map(patternLinkName)).size).toBe(own.length);
  for (const entry of own) {
    expect(patternLinkName(entry)).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(patternFromLink(patternLinkName(entry), entries), entry.name).toBe(entry);
  }
});

it("still opens every pattern by its id, and links to Juggling Lab's own by nothing else", () => {
  for (const entry of entries) expect(patternFromLink(entry.id, entries)).toBe(entry);
  for (const entry of entries) if (entry.collection !== OWN_COLLECTION) expect(patternLinkName(entry)).toBe(entry.id);
});

it("knows nothing of a pattern that is not there", () => {
  expect(patternFromLink("some-assembly-required", entries)).toBeUndefined();
  expect(patternFromLink("", entries)).toBeUndefined();
});
