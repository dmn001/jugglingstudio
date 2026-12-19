import { describe, expect, it } from "vitest";
import {
  ROUTINES_FILE_FORMAT,
  copyNameFor,
  mergeRoutines,
  parseRoutineFile,
  serializeRoutines,
} from "../src/core/routineFile";

const cascade = { name: "cascade", script: "start\n3\nstop" };
const shower = { name: "shower", script: "start\n5 club\nstop" };

describe("routine files", () => {
  it("writes the export shape, in name order, with each script as a list of lines", () => {
    const data = JSON.parse(serializeRoutines([shower, cascade]));
    expect(data.format).toBe(ROUTINES_FILE_FORMAT);
    expect(data.version).toBe(2);
    expect(data.routines).toEqual([
      { name: "cascade", script: ["start", "3", "stop"] },
      { name: "shower", script: ["start", "5 club", "stop"] },
    ]);
  });

  it("keeps a script exactly as it stands, blank lines and all", () => {
    const script = "start\n\n5 club\n360 x10\nstop\n";
    const data = JSON.parse(serializeRoutines([{ name: "spaced", script }]));
    expect(data.routines[0].script).toEqual(["start", "", "5 club", "360 x10", "stop"]);
    expect(parseRoutineFile(serializeRoutines([{ name: "spaced", script }])).routines)
      .toEqual([{ name: "spaced", script: "start\n\n5 club\n360 x10\nstop" }]);
  });

  it("round-trips through its own file", () => {
    const text = serializeRoutines([shower, cascade]);
    expect(parseRoutineFile(text)).toEqual({ routines: [cascade, shower], skipped: 0 });
  });

  it("reads scripts written as newline strings, and the shapes the browser stores", () => {
    // a file from before the list shape
    expect(parseRoutineFile(JSON.stringify({ version: 1, routines: [
      { name: "shower", script: shower.script },
    ] }))).toEqual({ routines: [shower], skipped: 0 });
    // name to {name, script}, which is what localStorage holds
    expect(parseRoutineFile(JSON.stringify({ shower: { name: "shower", script: shower.script } })))
      .toEqual({ routines: [shower], skipped: 0 });
    // name to script, and a bare list of routines
    expect(parseRoutineFile(JSON.stringify({ shower: shower.script })))
      .toEqual({ routines: [shower], skipped: 0 });
    expect(parseRoutineFile(JSON.stringify([cascade]))).toEqual({ routines: [cascade], skipped: 0 });
  });

  it("skips entries it cannot use rather than losing the file", () => {
    const parsed = parseRoutineFile(JSON.stringify({
      routines: [cascade, { name: "", script: "start\n3\nstop" }, { name: "empty", script: "  " }, "nonsense"],
    }));
    expect(parsed.routines).toEqual([cascade]);
    expect(parsed.skipped).toBe(3);
  });

  it("refuses a file with nothing to import", () => {
    expect(() => parseRoutineFile("not json")).toThrow("not valid JSON");
    expect(() => parseRoutineFile("{}")).toThrow("no routines");
    expect(() => parseRoutineFile(JSON.stringify({ "3": { tempo: 130 } }))).toThrow("no routines");
    expect(() => parseRoutineFile("1234")).toThrow("no routines");
  });

  it("adds, replaces and keeps on import", () => {
    const saved = [{ name: "a", script: "old" }, { name: "b", script: "b" }];
    const incoming = [{ name: "a", script: "new" }, { name: "c", script: "c" }, { name: "b", script: "b" }];
    expect(mergeRoutines(saved, incoming, false)).toEqual({
      routines: [{ name: "a", script: "old" }, { name: "b", script: "b" }, { name: "c", script: "c" }],
      added: 1,
      replaced: 0,
      kept: 1,
    });
    expect(mergeRoutines(saved, incoming, true)).toEqual({
      routines: [{ name: "a", script: "new" }, { name: "b", script: "b" }, { name: "c", script: "c" }],
      added: 1,
      replaced: 1,
      kept: 0,
    });
    // A file that is already saved in full changes nothing.
    expect(mergeRoutines(saved, saved, true)).toEqual({ routines: saved, added: 0, replaced: 0, kept: 0 });
  });
});

describe("the name Save As offers", () => {
  it("adds 'copy' to the name the box is on", () => {
    expect(copyNameFor("5 club", [])).toBe("5 club copy");
    expect(copyNameFor("  7 club  ", [])).toBe("7 club copy");
  });

  it("numbers it while that name is taken", () => {
    expect(copyNameFor("5 club", ["5 club", "5 club copy"])).toBe("5 club copy 2");
    expect(copyNameFor("5 club", ["5 club copy", "5 club copy 2"])).toBe("5 club copy 3");
    // Only the names it is given matter: a copy is free even when the routine itself is not
    // in the list, which is what Rename's "already exists" check is about.
    expect(copyNameFor("5 club", ["something else"])).toBe("5 club copy");
  });

  it("offers nothing for a routine that has no name yet", () => {
    // A new routine starts unnamed, so there is no name to derive a copy of: the dialog opens
    // empty and the user types one, exactly as Save does for a new routine.
    expect(copyNameFor("", ["5 club"])).toBe("");
    expect(copyNameFor("   ", ["5 club"])).toBe("");
  });
});
