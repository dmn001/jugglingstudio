import { describe, expect, it } from "vitest";
import { applyRoutineAutocomplete, routineAutocompleteSuggestions } from "../src/core/routineAutocomplete";

describe("routine script autocomplete", () => {
  it("lists cameras immediately after typing 'camera ' and filters by prefix", () => {
    const script = "camera ";
    const all = routineAutocompleteSuggestions(script, script.length, 30);
    expect(all).toBeDefined();
    const labels = all!.items.map(item => item.label);
    expect(labels).toContain("front");
    expect(labels).toContain("high front");
    expect(labels).toContain("back");
    expect(labels).toContain("orbit");
    expect(labels).toContain("drone");
    expect(labels).toContain("auto");

    const filtered = routineAutocompleteSuggestions("camera hi", 9);
    expect(filtered?.items[0].label).toBe("high front");
    const applied = applyRoutineAutocomplete("camera hi", filtered!, filtered!.items[0]);
    expect(applied.text).toBe("camera high front");
    expect(applied.cursor).toBe("camera high front".length);
  });

  it("supports inline camera clauses and offers smooth only on static cameras", () => {
    const inline = "5 backcrosses, cam b";
    const result = routineAutocompleteSuggestions(inline, inline.length);
    expect(result?.items.map(item => item.label)).toContain("back");

    const staticCam = "camera front ";
    const smooth = routineAutocompleteSuggestions(staticCam, staticCam.length);
    expect(smooth?.items.map(item => item.label)).toEqual(["smooth"]);

    const inlineStatic = "5, camera side ";
    const inlineMod = routineAutocompleteSuggestions(inlineStatic, inlineStatic.length);
    expect(inlineMod?.items.map(item => item.label)).toEqual(["smooth", "@N"]);

    // Moving cameras (orbit, orbit 2, drone, first person, auto) do not take `smooth`.
    const afterOrbit = routineAutocompleteSuggestions("camera orbit ", "camera orbit ".length);
    expect(afterOrbit?.items.map(item => item.label)).toEqual(["orbit 2"]);
    expect(routineAutocompleteSuggestions("camera orbit 2 ", "camera orbit 2 ".length)).toBeUndefined();
    expect(routineAutocompleteSuggestions("camera drone ", "camera drone ".length)).toBeUndefined();
  });

  it("suggests locations after 'location ' and after 'to ' on turn lines", () => {
    const loc = routineAutocompleteSuggestions("location conf", "location conf".length);
    expect(loc?.items[0].label).toBe("conference room");

    const turnLoc = routineAutocompleteSuggestions("360 to squ", "360 to squ".length);
    expect(turnLoc?.items[0].label).toBe("squash court");
    const applied = applyRoutineAutocomplete("360 to squ", turnLoc!, turnLoc!.items[0]);
    expect(applied.text).toBe("360 to squash court");
  });

  it("suggests line-start keywords and throw styles after a siteswap", () => {
    const camWord = routineAutocompleteSuggestions("cam", 3);
    expect(camWord?.items[0].insert).toBe("camera ");

    const style = routineAutocompleteSuggestions("5 back", 6);
    expect(style?.items[0].label).toBe("backcrosses");

    const mess = routineAutocompleteSuggestions("3 mil", 5);
    expect(mess?.items[0].label).toBe("mills mess");
  });

  it("does not pop up inside comments or after an exact finished keyword", () => {
    expect(routineAutocompleteSuggestions("# camera ", "# camera ".length)).toBeUndefined();
    expect(routineAutocompleteSuggestions("// location ", "// location ".length)).toBeUndefined();
    expect(routineAutocompleteSuggestions("camera back", "camera back".length)).toBeUndefined();
  });
});
