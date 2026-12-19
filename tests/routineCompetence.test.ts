import { describe, expect, it } from "vitest";
import { buildRoutineScript, routineCompetence } from "../src/core/buildRoutineScript";
import { findFlightCollision } from "../src/simulation/collisions";
import { setPropType } from "../src/simulation/trajectory";

describe("a routine's own competence", () => {
  it("reads a competence line as a percentage, the last one winning", () => {
    expect(routineCompetence("z club\nflats")).toBeUndefined();
    expect(routineCompetence("competence 100\nz club\nflats")).toBe(100);
    expect(routineCompetence("Competence 80%\n5 club\ncompetence 90")).toBe(90);
    // The shorthand: jc for juggler competence, or comp.
    expect(routineCompetence("jc 100\nz club\nflats")).toBe(100);
    expect(routineCompetence("JC100\nz club")).toBe(100);
    expect(routineCompetence("comp 95%\n5 club")).toBe(95);
    expect(buildRoutineScript("jc 100\n5 club\nbackcrosses").lineCount).toBe(2);
    expect(() => buildRoutineScript("jc high\n5 club")).toThrow(/as in jc 100/);
  });

  it("reads overheads as overhead throws", () => {
    setPropType("club");
    for (const line of ["5 overheads", "5 overhead", "5 overhead throws"]) {
      expect(buildRoutineScript(`5 club\n${line}`).regions.map(region => region.style), line).toEqual(["standard", "overhead"]);
    }
    expect(buildRoutineScript("5 club\noverheads\nnormal").regions.map(region => region.style)).toEqual(["standard", "overhead", "standard"]);
    setPropType("ball");
  });

  it("builds a routine with a competence line as if the line were not there", () => {
    const plain = buildRoutineScript("5 club\nbackcrosses\nnormal");
    const withCompetence = buildRoutineScript("competence 100\n5 club\nbackcrosses\nnormal");
    expect(withCompetence.lineCount).toBe(plain.lineCount);
    expect(withCompetence.totalBeats).toBe(plain.totalBeats);
    expect(withCompetence.schedule.events.length).toBe(plain.schedule.events.length);
  });

  it("names the line when the competence is not a percentage", () => {
    expect(() => buildRoutineScript("competence 150\n5 club")).toThrow(/competence 150/);
    expect(() => buildRoutineScript("competence high\n5 club")).toThrow(/Competence must be a percentage/);
  });

  it("builds routine_help.txt's z club flats example, clear at perfect throws", () => {
    setPropType("club");
    const script = "competence 100\nz club\nflats";
    expect(routineCompetence(script)).toBe(100);
    const { schedule, regions, totalBeats } = buildRoutineScript(script);
    expect(schedule.ballCount).toBe(35);
    expect(regions.length).toBeGreaterThan(0);
    for (const event of schedule.events) {
      event.competence = 1;
      event.patternBallCount = schedule.ballCount;
    }
    expect(findFlightCollision(schedule, 0, totalBeats, 60 / regions[0].tempo, false)).toBeUndefined();
    setPropType("ball");
  }, 60000);
});
