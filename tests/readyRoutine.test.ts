import { describe, expect, it, vi } from "vitest";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { actsToMake, makeReadyRoutine, packRoutine, unpackRoutine } from "../src/core/readyRoutine";
import { RoutineCompiler } from "../src/core/routineCompiler";
import { setPropType } from "../src/simulation/trajectory";

describe("ready-made routines", () => {
  it("come back from their file exactly as they were built, with the same throws shared", () => {
    setPropType("club");
    const built = buildRoutineScript("park\n5 club\n645 body throws, camera side\n360 beach\nnormal");
    const read = unpackRoutine(packRoutine(built));
    expect(read).toStrictEqual(built);
    const places = ({ schedule }: typeof built) =>
      [...schedule.eventsByBall.values()].flat().map(event => schedule.events.indexOf(event));
    expect(places(read)).toEqual(places(built));
  });

  it("are the same as the page's own build", async () => {
    const { data } = await makeReadyRoutine("5 club\n645\nnormal", "club");
    setPropType("club");
    expect(unpackRoutine(data)).toStrictEqual(buildRoutineScript("5 club\n645\nnormal"));
  });

  it("are made for each act, once", () => {
    const file = JSON.stringify([{ name: "a", script: "3 clubs\n5 balls" }, { name: "b", script: "3 clubs" }]);
    expect(actsToMake(file).map(({ script, prop }) => [script, prop])).toEqual([["3 clubs", "club"], ["ball\n5 balls", "ball"]]);
  });

  it("are used when there is one, and built when it cannot be fetched", async () => {
    setPropType("ball");
    const made = buildRoutineScript("3 ball");
    const ready = vi.fn(() => Promise.resolve(made));
    expect(await new RoutineCompiler(ready).compile("3 ball")).toBe(made);
    ready.mockImplementation(() => Promise.reject(new Error("offline")));
    expect((await new RoutineCompiler(ready).compile("3 ball")).schedule.ballCount).toBe(3);
  });
});
