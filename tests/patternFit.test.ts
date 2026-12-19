import { afterEach, describe, expect, it } from "vitest";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { patternCatchWidthCm } from "../src/core/patternCatchWidth";
import { CHECKED_COMPETENCES, isClear, patternFit } from "../src/core/patternFit";
import { findFlightCollision } from "../src/simulation/collisions";
import { defaultTempoForSiteswap } from "../src/simulation/defaultTempo";
import { liveFit, setLiveFit, setPropType, USUAL_FIT } from "../src/simulation/trajectory";

type Prop = "ball" | "club" | "ring";

function usualFit(source: string, prop: Prop) {
  setPropType(prop);
  return { ...USUAL_FIT, catchWidth: patternCatchWidthCm(parseSiteswap(source), prop) / 100 };
}

/** The lines of a routine with a collision in them as it plays at the default 95%. */
function collidingLines(script: string): number[] {
  const { schedule, regions } = buildRoutineScript(script);
  for (const event of schedule.events) {
    event.competence = event.perfect ? 1 : 0.95;
    event.patternBallCount = schedule.ballCount;
  }
  return regions
    .filter(region => Number.isFinite(region.endBeat) &&
      findFlightCollision(schedule, region.startBeat, region.endBeat, 60 / region.tempo, false))
    .map(region => region.lineIndex);
}

describe("settings for siteswaps that collide", () => {
  afterEach(() => {
    setLiveFit(USUAL_FIT);
    setPropType("ball");
  });

  it("leaves a pattern that is already clear exactly as it was", () => {
    for (const prop of ["ball", "club", "ring"] as const) {
      for (const source of ["3", "441", "5", "753", "645", "97531", "7", "9", "b97531", "(6x,4)*"]) {
        const usual = usualFit(source, prop);
        const { fit, perfect } = patternFit(parseSiteswap(source), usual);
        expect(fit, `${prop} ${source}`).toBe(usual);
        expect(perfect, `${prop} ${source}`).toBe(false);
      }
    }
  }, 60000);

  it("clears patterns that collide even at perfect throws", () => {
    for (const prop of ["ball", "club"] as const) {
      for (const source of ["xvtrpnljhfdb97531", "dd4", "ee5", "g", "g8", "ic", "jh", "kkb", "ii9", "me"]) {
        const pattern = parseSiteswap(source);
        const usual = usualFit(source, prop);
        const secondsPerBeat = 60 / defaultTempoForSiteswap(pattern.values);
        setLiveFit(usual);
        expect(isClear(pattern, [1]), `${prop} ${source} before`).toBe(false);
        const { fit, perfect } = patternFit(pattern, usual);
        expect(liveFit(), "the live settings are put back").toEqual(usual);
        setLiveFit(fit);
        expect(isClear(pattern, perfect ? [1] : CHECKED_COMPETENCES, secondsPerBeat), `${prop} ${source} after`).toBe(true);
        setLiveFit(USUAL_FIT);
      }
    }
  }, 60000);

  it("gives perfect throws only to a pattern nothing clears at 95%", () => {
    const usual = usualFit("e", "ball");
    expect(patternFit(parseSiteswap("e"), usual)).toEqual({ fit: usual, perfect: true });
    // Already at perfect throws, there is nothing to change.
    expect(patternFit(parseSiteswap("e"), usual, [1])).toEqual({ fit: usual, perfect: false });
  }, 60000);

  it("gives a routine's lines their own settings and leaves the others alone", () => {
    setPropType("ball");
    expect(collidingLines("g ball\ng\nie\ng")).toEqual([]);
    // A line, or the join beside it, that only perfect throws clear.
    expect(collidingLines("9 ball\n9\n5d\n9")).toEqual([]);
    const { schedule } = buildRoutineScript("5 ball\n5\n744\n5");
    expect(schedule.events.some(event => event.fit !== undefined || event.perfect)).toBe(false);
  }, 60000);

  it("lets a script's own competence hold for every line", () => {
    setPropType("ball");
    expect(buildRoutineScript("e ball\ne").schedule.events.some(event => event.perfect)).toBe(true);
    for (const line of ["jc 90", "jc 100"]) {
      expect(buildRoutineScript(`${line}\ne ball\ne`).schedule.events.some(event => event.perfect), line).toBe(false);
    }
  }, 60000);

  it("moves only a Mills Mess that collides into deeper lanes", () => {
    for (const prop of ["ball", "club", "ring"] as const) {
      for (const [source, clear] of [["3", true], ["5", true], ["441", true], ["6", prop === "club"], ["8", false], ["7", prop !== "club"]] as const) {
        const pattern = parseSiteswap(source);
        const usual = usualFit(source, prop);
        const { fit, perfect } = patternFit(pattern, usual, CHECKED_COMPETENCES, "millsMess");
        expect(perfect, `${prop} ${source}`).toBe(false);
        if (clear) {
          expect(fit, `${prop} ${source}`).toBe(usual);
          continue;
        }
        const secondsPerBeat = 60 / defaultTempoForSiteswap(pattern.values, "millsMess");
        expect({ ...fit, millsDepth: undefined }, `${prop} ${source}`).toEqual({ ...usual, millsDepth: undefined });
        setLiveFit(usual);
        expect(isClear(pattern, CHECKED_COMPETENCES, secondsPerBeat, "millsMess"), `${prop} ${source} before`).toBe(false);
        setLiveFit(fit);
        expect(isClear(pattern, CHECKED_COMPETENCES, secondsPerBeat, "millsMess"), `${prop} ${source} after`).toBe(true);
        setLiveFit(USUAL_FIT);
      }
    }
  }, 60000);

  it("gives a routine's Mills Mess lines a depth of their own", () => {
    const script = "9 ball\n9\n9 mills mess\n9 normal throws";
    expect(collidingLines(script)).toEqual([]);
    const { schedule } = buildRoutineScript(script);
    expect(schedule.events.some(event => event.style === "millsMess" && event.fit?.millsDepth)).toBe(true);
    expect(schedule.events.some(event => event.style === "standard" && event.fit)).toBe(false);
  }, 60000);
});
