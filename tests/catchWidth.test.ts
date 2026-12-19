import { afterEach, describe, expect, it } from "vitest";
import { buildSchedule } from "../src/core/buildSchedule";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { patternCatchWidthCm, routineCatchWidthCm } from "../src/core/patternCatchWidth";
import { validateSiteswap } from "../src/core/validateSiteswap";
import { findFlightCollision } from "../src/simulation/collisions";
import { defaultTempoForSiteswap } from "../src/simulation/defaultTempo";
import { defaultCatchWidthCm, isHoldEvent, setCatchWidth, setPropType } from "../src/simulation/trajectory";
import { SWEEP_PATTERNS } from "../scripts/transitionSweep";

/** Whether a pattern juggles clear at a catch width, at 100% and 95%. */
function clearAt(source: string, cm: number, prop: "ball" | "club" | "ring" = "ball", beats = 160): boolean {
  setPropType(prop);
  setCatchWidth(cm / 100);
  const pattern = parseSiteswap(source);
  for (const competence of [1, 0.95]) {
    const schedule = buildSchedule(pattern, { durationBeats: beats + 20 });
    let throwIndex = 0;
    for (const event of schedule.events) {
      event.competence = competence;
      event.patternBallCount = schedule.ballCount;
      if (!isHoldEvent(event) && event.beat >= 0) event.throwIndex = throwIndex++;
    }
    if (findFlightCollision(schedule, 0, beats, 60 / defaultTempoForSiteswap(pattern.values), false)) return false;
  }
  return true;
}

describe("catch width", () => {
  afterEach(() => {
    setCatchWidth(0.65);
    setPropType("ball");
  });

  it("catches balls closer in for the lower counts, and clubs and rings at 65 cm", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map(count => defaultCatchWidthCm("ball", count)))
      .toEqual([42, 42, 42, 42, 50, 53, 55, 65, 65]);
    for (const count of [3, 5, 7]) {
      expect(defaultCatchWidthCm("club", count)).toBe(65);
      expect(defaultCatchWidthCm("ring", count)).toBe(65);
    }
    // The cascades load at exactly those widths.
    setPropType("ball");
    for (const count of [2, 3, 4, 5, 6, 7, 8, 9]) {
      expect(patternCatchWidthCm(parseSiteswap(String(count)), "ball")).toBe(defaultCatchWidthCm("ball", count));
    }
  });

  it("starts 645 with clubs at 50 cm, in any rotation, and other club patterns at 65", () => {
    setPropType("club");
    for (const source of ["645", "456", "564"]) {
      expect(patternCatchWidthCm(parseSiteswap(source), "club"), source).toBe(50);
    }
    for (const source of ["5", "744", "753", "3"]) {
      expect(patternCatchWidthCm(parseSiteswap(source), "club"), source).toBe(65);
    }
  });

  it("opens a pattern that collides at its count's width to the narrowest clear one", () => {
    // In 753 at 50 cm the 3 comes down right over the hand as it throws the 7.
    for (const source of ["753", "7333", "663", "(6,2)", "7746", "(8,4)", "(8,6)"]) {
      const count = (validateSiteswap(parseSiteswap(source)) as { ballCount: number }).ballCount;
      const preferred = defaultCatchWidthCm("ball", count);
      setPropType("ball");
      const width = patternCatchWidthCm(parseSiteswap(source), "ball");
      expect(clearAt(source, preferred), `${source} at ${preferred} cm`).toBe(false);
      expect(width, source).toBeGreaterThan(preferred);
      expect(width, source).toBeLessThanOrEqual(65);
      expect(clearAt(source, width), `${source} at ${width} cm`).toBe(true);
      expect(clearAt(source, width - 1), `${source} at ${width - 1} cm`).toBe(false);
    }
  });

  it("juggles every catalogue pattern of balls clear at the width it loads at", () => {
    const problems: string[] = [];
    for (const [count, sources] of Object.entries(SWEEP_PATTERNS)) {
      for (const source of sources) {
        setPropType("ball");
        const width = patternCatchWidthCm(parseSiteswap(source), "ball");
        // Only where the pattern was clear at the old 65 cm: nothing new collides.
        if (clearAt(source, 65) && !clearAt(source, width)) problems.push(`${count}: ${source} at ${width} cm`);
      }
    }
    expect(problems).toEqual([]);
  }, 120000);

  it("finds the interior clear band for ascending sequentials across balls, clubs, and rings", () => {
    const sequentials = ["423", "45123", "4560123", "645", "67345", "6782345", "678912345", "6789A012345"];
    for (const prop of ["ball", "club", "ring"] as const) {
      for (const source of sequentials) {
        const pattern = parseSiteswap(source);
        const width = patternCatchWidthCm(pattern, prop);
        expect(clearAt(source, width, prop, 400), `${prop} ${source} at ${width} cm`).toBe(true);
      }
    }
    // Routines that include a club line narrowed away from 65 cm honour that ceiling.
    const width = routineCatchWidthCm("5 club\n5\n678912345\n5", "club")!;
    expect(width).toBeLessThan(65);
    expect(clearAt("5", width, "club")).toBe(true);
    expect(clearAt("678912345", width, "club", 400)).toBe(true);
  }, 60000);

  it("opens past 65 cm when a pattern only clears wider (963, 9753, 993, b9753)", () => {
    for (const prop of ["ball", "club", "ring"] as const) {
      for (const source of ["963", "9753", "993", "b9753"]) {
        const width = patternCatchWidthCm(parseSiteswap(source), prop);
        expect(width, `${prop} ${source}`).toBeGreaterThan(65);
        expect(width, `${prop} ${source}`).toBeLessThanOrEqual(80);
        expect(clearAt(source, width, prop, 400), `${prop} ${source} at ${width} cm`).toBe(true);
      }
    }
  }, 60000);

  it("gives a routine the widest width any of its lines needs", () => {
    setPropType("ball");
    expect(routineCatchWidthCm("3 ball\n3\n441\n531", "ball")).toBe(42);
    expect(routineCatchWidthCm("5 ball\n5\n645", "ball")).toBe(50);
    expect(routineCatchWidthCm("5 ball\n5\n753\n5", "ball")).toBe(patternCatchWidthCm(parseSiteswap("753"), "ball"));
    expect(routineCatchWidthCm("5 club\n5\n645", "club")).toBe(65);
    expect(routineCatchWidthCm("", "ball")).toBeUndefined();
  });
});
