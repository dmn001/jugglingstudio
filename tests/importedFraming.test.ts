import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { validateImportedClip, type ImportedCatalogue, type ImportedClip } from "../src/simulation/importedMotion";
import { ImportedPerformance } from "../src/scene/ImportedPerformance";

const catalogue: ImportedCatalogue = JSON.parse(readFileSync("public/jugglinglab/catalogue.json", "utf8"));

function load(name: string): { clip: ImportedClip; bounce: boolean } {
  const entry = catalogue.entries.find(e => e.name === name)!;
  const value: unknown = JSON.parse(gunzipSync(readFileSync(`public/jugglinglab/clips/${entry.id}.json.gz`)).toString());
  validateImportedClip(value);
  return { clip: value, bounce: entry.bounce === true };
}

/** Extreme values of one axis across a flat xyz track. */
function extent(values: number[]): [number, number] {
  let min = Infinity, max = -Infinity;
  for (const value of values) { min = Math.min(min, value); max = Math.max(max, value); }
  return [min, max];
}

/**
 * The camera fit is handed `framingPoints` and nothing else, so a pattern that
 * throws higher or wider than the performer boxes used to be framed on the
 * performer alone: 7 rings throws to 2.59 m and a 15-high pass to 10.2 m, while
 * the boxes stop at 2.15 m. A prop's box publishes where that prop actually goes.
 */
describe("imported camera framing", () => {
  it.each([
    "423 (basis of many tricks)",                                  // props inside the performer's box
    "7 rings",                                                     // thrown above the head
    "6 people but 3 people who dont know how to juggle (15-high)",  // thrown ten metres up
    "12 people",                                                   // a wide, deep ring
  ])("covers every prop track of %s, not just the performers", name => {
    const { clip, bounce } = load(name);
    const performance = new ImportedPerformance(clip, bounce);
    const lift = performance.group.position.y;
    const pointExtent = (axis: 0 | 1 | 2) => extent(performance.framingPoints.map(p => [p.x, p.y, p.z][axis]));

    for (const axis of [0, 1, 2] as const) {
      let propMin = Infinity, propMax = -Infinity;
      for (const prop of clip.props) {
        const [min, max] = extent(prop.positions.filter((_, i) => i % 3 === axis));
        propMin = Math.min(propMin, min); propMax = Math.max(propMax, max);
      }
      const [pointMin, pointMax] = pointExtent(axis);
      // Vertical framing meets the ground, so only the throw's height is pinned there.
      if (axis !== 1) expect(pointMin).toBeLessThanOrEqual(propMin);
      expect(pointMax).toBeGreaterThanOrEqual(propMax + (axis === 1 ? lift : 0));
    }

    performance.dispose();
  });
});
