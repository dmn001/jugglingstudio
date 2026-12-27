import { expect, it } from "vitest";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { routineCatchWidthCm } from "../src/core/patternCatchWidth";
import { POPULAR_SITESWAPS } from "../src/core/routineAutocomplete";
import { findFlightCollision } from "../src/simulation/collisions";
import { setCatchWidth, setPropType } from "../src/simulation/trajectory";

/** A test for each siteswap the script box offers, with one kind of prop: a file for each runs side by side. */
export function checkPopularSiteswaps(prop: "ball" | "club" | "ring"): void {
  it.each(Object.entries(POPULAR_SITESWAPS)
    .flatMap(([count, siteswaps]) => siteswaps.map(siteswap => ({ prop, count, siteswap }))),
  )("builds $siteswap clear of collisions with $count $prop props", ({ prop, count, siteswap }) => {
    try {
      setPropType(prop);
      const script = `${count} ${prop}\n${count}\n${siteswap}\n${count}`;
      setCatchWidth((routineCatchWidthCm(script, prop) ?? 65) / 100);
      const { schedule, regions, totalBeats } = buildRoutineScript(script);
      for (const event of schedule.events) event.competence = 0.95;
      for (const region of regions) {
        expect(findFlightCollision(schedule, region.startBeat, Math.min(region.endBeat, totalBeats), 60 / region.tempo, false)).toBeUndefined();
      }
    } finally {
      setPropType("ball");
      setCatchWidth(0.65);
    }
  });
}
