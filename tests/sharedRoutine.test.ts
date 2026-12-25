import { describe, expect, it } from "vitest";
import { routineLocation } from "../src/core/buildRoutineScript";
import { readSharedRoutine, routineLinkName, sharedRoutineHash } from "../src/core/sharedRoutine";
import { splitRoutineActs } from "../src/core/splitRoutineActs";
import shipped from "../src/routines.json";

/** A link in the format Share first made. */
const firstFormat = (data: unknown) =>
  `#routine=${Buffer.from(JSON.stringify(data)).toString("base64url")}`;

describe("routines shared in a link", () => {
  it("are readable", () => {
    expect(sharedRoutineHash({ script: "5 clubs\n645 backcrosses\n360 x2", prop: "club", location: "lawn" }))
      .toBe("#r=5_clubs~645_backcrosses~360_x2&v=1");
  });

  it("come back exactly as they were sent", () => {
    const scripts = [
      "5 clubs\n\n(6x,4)*\n5, beach @8 # naïve 100% a_b~c & d=e + f?\n\\_ stop.",
      "3 balls\n(4,2x)(2x,4),",
      ...shipped.routines.map(routine => ([] as string[]).concat(routine.script).join("\n")),
    ];
    for (const script of scripts) {
      const hash = sharedRoutineHash({ script, location: "gym" });
      // What a browser does to an address must not change it, and chat apps trip over these.
      expect(new URL(hash, "https://example.com/").hash).toBe(hash);
      expect(hash).not.toMatch(/[()*!'\s]|[.,]$/);
      expect(readSharedRoutine(hash)).toEqual({ script, location: "gym" });
    }
  });

  it("name the prop only when the script does not, and the location only when it is not the lawn", () => {
    expect(sharedRoutineHash({ script: "5\n645", prop: "ring", location: "beach" })).toBe("#r=5~645&prop=ring&location=beach&v=1");
    expect(readSharedRoutine("#r=5~645&prop=ring&location=beach")).toEqual({ script: "5\n645", prop: "ring", location: "beach" });
    // The first line plays with whatever the sidebar says, whatever comes later.
    expect(sharedRoutineHash({ script: "5\n5 clubs", prop: "ball", location: "lawn" })).toContain("&prop=ball");
  });

  it("carry the skill, movement and spins only when they are not the usual ones", () => {
    const usual = { script: "5 clubs", location: "lawn" };
    expect(sharedRoutineHash({ ...usual, skill: 4, movement: "standing", spins: "auto" })).toBe("#r=5_clubs&v=1");
    const changed = { ...usual, skill: 3, movement: "stroll", spins: "2", view: "side" };
    expect(sharedRoutineHash(changed)).toBe("#r=5_clubs&skill=3&movement=stroll&spins=2&view=side&v=1");
    expect(readSharedRoutine(sharedRoutineHash(changed))).toEqual(changed);
    // What the script sets itself, or has no clubs to use, stays out.
    expect(sharedRoutineHash({ script: "jc 50\n5 balls", location: "lawn", skill: 3, spins: "2" })).toBe("#r=jc_50~5_balls&v=1");
    expect(sharedRoutineHash({ ...usual, script: "5 clubs, camera back", view: "side" })).not.toContain("view");
    expect(sharedRoutineHash({ ...usual, view: "front" })).toBe("#r=5_clubs&v=1");
  });

  it("open without a setting that makes no sense, or from before links had a version", () => {
    expect(readSharedRoutine("#r=5_clubs&skill=9&movement=fly&spins=x&v=1")).toEqual({ script: "5 clubs", location: "lawn" });
    expect(readSharedRoutine("#r=5_clubs")).toEqual(readSharedRoutine("#r=5_clubs&v=1"));
  });

  it("are named in a short link when built in", () => {
    expect(routineLinkName("7 club world tour")).toBe("7-club-world-tour");
    const names = shipped.routines.map(({ name }) => routineLinkName(name));
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    // The link carries no location, so the routine has to name the one it starts in.
    for (const { name, script } of shipped.routines) {
      const [opening] = splitRoutineActs(([] as string[]).concat(script).join("\n"), "club");
      expect(routineLocation(opening.script), name).toBeDefined();
    }
  });

  it("survive an editor that escapes underscores", () => {
    expect(readSharedRoutine("#r=5\\_clubs~645%5C_backcrosses")).toEqual({ script: "5 clubs\n645 backcrosses", location: "lawn" });
  });

  it("still open in the first format", () => {
    const old = { v: 1, name: "Café tour ★", script: "5 clubs\n(6x,4)*", prop: "club", location: "gym" };
    const { v: _version, ...routine } = old;
    expect(readSharedRoutine(firstFormat(old))).toEqual(routine);
    expect(readSharedRoutine(firstFormat({ script: "5", prop: "chainsaw", location: 7 }))).toEqual({ script: "5", location: "lawn" });
    expect(readSharedRoutine(firstFormat(old).slice(0, -9))).toBe("damaged");
  });

  it("tell a page with no routine from a damaged link", () => {
    expect(readSharedRoutine("")).toBeUndefined();
    expect(readSharedRoutine("#about")).toBeUndefined();
    expect(readSharedRoutine("#r=")).toBe("damaged");
    expect(readSharedRoutine("#r=5%2")).toBe("damaged");
    expect(readSharedRoutine(firstFormat({ name: "no script" }))).toBe("damaged");
  });
});
