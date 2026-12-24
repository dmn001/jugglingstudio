import { describe, expect, it } from "vitest";
import { buildRoutineScript, parseCameraLine, withoutLineSettings } from "../src/core/buildRoutineScript";
import { splitRoutineActs } from "../src/core/splitRoutineActs";
import { Vector3 } from "three";
import { blendViewFrames, buildScriptCameraCuts, scriptCameraAngle, smoothCatchesEachSide } from "../src/export/scriptCameras";

describe("camera lines", () => {
  it("reads the camera a line names", () => {
    expect(parseCameraLine("camera side")).toBe("side");
    expect(parseCameraLine("cam: orbit 2")).toBe("orbit-2");
    expect(parseCameraLine("Camera Side Left")).toBe("side-left");
    expect(parseCameraLine("camera three quarter right")).toBe("three-quarter-right");
    expect(parseCameraLine("cam pov")).toBe("first-person");
    expect(parseCameraLine("camera auto")).toBe("auto");
    expect(parseCameraLine("camera sideways")).toBeUndefined();
    expect(parseCameraLine("side")).toBeUndefined();
  });

  it("holds a camera from the line below it until another camera line", () => {
    const result = buildRoutineScript("club\n5\ncamera side\n5 backcrosses\n360\ncamera auto\n5\nstop");
    const cameras = result.regions.map(region => region.camera);
    // 5, 5 backcrosses, 360, 5, stop
    expect(cameras).toEqual([undefined, "side", "side", undefined, undefined]);
  });

  it("takes a pattern line's own camera half way through it, and holds it below", () => {
    const result = buildRoutineScript(["club", "5", "5 backcrosses, camera side left", "5", "stop"].join("\n"));
    const [first, own, after] = result.regions;
    expect(first.cameraSwitch).toBeUndefined();
    expect(own.camera).toBeUndefined();
    expect(own.cameraSwitch).toEqual({ beat: (own.startBeat + own.endBeat) / 2, camera: "side-left" });
    expect(after.camera).toBe("side-left");
    expect(result.regions.at(-1)!.camera).toBe("side-left");
  });

  it("reads the comma as optional, and the line's own words as before", () => {
    const withComma = buildRoutineScript(["club", "5", "5 backcrosses, cam orbit", "stop"].join("\n"));
    const without = buildRoutineScript(["club", "5", "5 backcrosses cam orbit", "stop"].join("\n"));
    expect(withComma.regions[1].style).toBe("backcross");
    expect(withComma.regions[1].cameraSwitch).toEqual(without.regions[1].cameraSwitch);
  });

  it("takes a turn line's own camera mid-spin", () => {
    const result = buildRoutineScript(["club", "5", "360, camera orbit", "5", "stop"].join("\n"));
    const turn = result.regions[1];
    expect(turn.cameraSwitch?.camera).toBe("orbit");
    expect(turn.cameraSwitch?.midSpin).toBe(true);
    expect(turn.cameraSwitch!.beat).toBeGreaterThan(turn.startBeat);
    expect(turn.cameraSwitch!.beat).toBeLessThan(turn.endBeat);
    expect(result.regions[2].camera).toBe("orbit");
  });

  it("refuses a camera on a line that juggles nothing", () => {
    expect(() => buildRoutineScript(["club, camera side", "5"].join("\n"))).toThrow(/camera or location goes on/);
  });

  it("takes a line's own camera on the catch its @ names", () => {
    const result = buildRoutineScript(["club", "5", "5 backcrosses, camera side @3", "stop"].join("\n"));
    const own = result.regions[1];
    const catches = result.schedule.events
      .map(event => event.catchBeat)
      .filter(beat => Number.isFinite(beat) && beat >= own.startBeat && beat < own.endBeat)
      .sort((a, b) => a - b);
    expect(own.cameraSwitch).toEqual({ beat: catches[2], camera: "side" });
  });

  it("takes a camera and a location on one line, each on its own catch", () => {
    const result = buildRoutineScript(["club", "5", "5, beach @4, camera side @8", "5", "stop"].join("\n"));
    const own = result.regions[1];
    expect(own.locationSwitch?.location).toBe("beach");
    expect(own.cameraSwitch?.camera).toBe("side");
    expect(own.locationSwitch!.beat).toBeLessThan(own.cameraSwitch!.beat);
    expect(result.regions[2]).toMatchObject({ location: "beach", camera: "side" });
  });

  it("refuses a catch the line does not have, and a catch number on a turn", () => {
    expect(() => buildRoutineScript(["club", "5", "5, camera side @99", "stop"].join("\n"))).toThrow(/no catch @99/);
    expect(() => buildRoutineScript(["club", "5", "360, camera orbit @3", "5", "stop"].join("\n"))).toThrow(/takes no catch number/);
  });

  it("shows a line in the trick list without its camera or location", () => {
    expect(withoutLineSettings("5 Backcrosses, camera side @8")).toBe("5 Backcrosses");
    expect(withoutLineSettings("5, beach @4, cam orbit")).toBe("5");
  });

  it("refuses a camera it does not know", () => {
    expect(() => buildRoutineScript("5\ncamera sideways\n5")).toThrow(/Unknown camera/);
  });

  it("splits acts on a line that names its own camera, and carries that camera on", () => {
    const acts = splitRoutineActs(["club", "5", "7, camera orbit", "7", "5"].join("\n"), "club");
    expect(acts).toHaveLength(3);
    expect(acts[1].script).toContain("7, camera orbit");
    // The line takes its camera half way through, so its own act opens without it.
    expect(acts[1].script.split("\n")).not.toContain("camera orbit");
    expect(acts[2].script.split("\n")).toContain("camera orbit");
  });

  it("carries the camera in force into the next act", () => {
    const acts = splitRoutineActs("club\ncamera wide\n5\n7", "club");
    expect(acts).toHaveLength(2);
    expect(acts[1].script).toContain("camera wide");
  });
});

describe("script camera cuts", () => {
  it("cuts where the camera changes, and back to the export's own on auto", () => {
    const cuts = buildScriptCameraCuts([
      { startBeat: 0 },
      { startBeat: 10, camera: "side-left" },
      { startBeat: 20, camera: "side-left" },
      { startBeat: 30 },
    ], []);
    expect(cuts).toEqual([
      { startBeat: 10, angle: scriptCameraAngle("side-left") },
      { startBeat: 30, angle: undefined },
    ]);
  });

  it("cuts part way through a line that names its own camera", () => {
    const cuts = buildScriptCameraCuts([
      { startBeat: 0, cameraSwitch: { beat: 5, camera: "wide" } },
      { startBeat: 10, camera: "wide" },
      { startBeat: 20, camera: "wide", cameraSwitch: { beat: 25 } },
    ], []);
    expect(cuts.map(cut => [cut.startBeat, cut.angle?.id])).toEqual([[5, "wide"], [25, undefined]]);
  });

  it("takes a mid-spin cut in the air, but waits with a mid-line one", () => {
    const turns = [{ launchStartBeat: 8, catchEndBeat: 16 }];
    expect(buildScriptCameraCuts([{ startBeat: 8, cameraSwitch: { beat: 11, camera: "orbit", midSpin: true } }], turns)[0].startBeat).toBe(11);
    expect(buildScriptCameraCuts([{ startBeat: 6, cameraSwitch: { beat: 11, camera: "orbit" } }], turns)[0].startBeat).toBe(16);
  });

  it("waits for a turn in the air to land", () => {
    const cuts = buildScriptCameraCuts([
      { startBeat: 0 },
      { startBeat: 12, camera: "orbit" },
    ], [{ launchStartBeat: 8, catchEndBeat: 16 }]);
    expect(cuts).toEqual([{ startBeat: 16, angle: { id: "orbit", view: "orbit" } }]);
  });

  it("names plain views as they are and the V2 angles with their direction", () => {
    expect(scriptCameraAngle("drone")).toEqual({ id: "drone", view: "drone" });
    expect(scriptCameraAngle("behind-right").back).toBeDefined();
  });
});

describe("smooth camera moves", () => {
  it("reads smooth on a camera line and on a line's own camera", () => {
    const own = buildRoutineScript(["club", "5", "camera side smooth", "5", "stop"].join("\n"));
    expect(own.regions[1]).toMatchObject({ camera: "side", cameraSmooth: true });
    const inline = buildRoutineScript(["club", "5", "5, camera side smooth @8", "5", "stop"].join("\n"));
    expect(inline.regions[1].cameraSwitch).toMatchObject({ camera: "side", smooth: true });
    expect(inline.regions[2]).toMatchObject({ camera: "side", cameraSmooth: true });
    // A later cut is a cut again.
    const cutAfter = buildRoutineScript(["club", "5", "camera side smooth", "5", "camera front", "5", "stop"].join("\n"));
    expect(cutAfter.regions[2].cameraSmooth).toBeUndefined();
  });

  it("moves over a little more than half a line: half the object count either side, rounded up", () => {
    expect([3, 5, 7].map(smoothCatchesEachSide)).toEqual([2, 3, 4]);
  });

  it("runs a smooth move from catches before its beat to as many after", () => {
    const catches = Array.from({ length: 21 }, (_, index) => index);
    const cuts = buildScriptCameraCuts([
      { startBeat: 0 },
      { startBeat: 10, camera: "side", cameraSmooth: true },
    ], [], catches, 3);
    expect(cuts).toEqual([{ startBeat: 7, endBeat: 13, angle: scriptCameraAngle("side") }]);
  });

  it("does not pull a smooth move's start back inside a turn", () => {
    const catches = Array.from({ length: 30 }, (_, index) => index);
    const turns = [{ launchStartBeat: 8, catchEndBeat: 16 }];
    const cuts = buildScriptCameraCuts([
      { startBeat: 0 },
      { startBeat: 12, camera: "wide", cameraSmooth: true },
    ], turns, catches, 4);
    expect(cuts).toEqual([{ startBeat: 16, endBeat: 20, angle: scriptCameraAngle("wide") }]);
  });

  it("swings round what it looks at rather than through it", () => {
    const target = new Vector3(0, 1, 0);
    const front = { position: new Vector3(0, 1, 5), target };
    const side = { position: new Vector3(5, 1, 0), target };
    expect(blendViewFrames(front, side, 0).position.distanceTo(front.position)).toBeLessThan(1e-9);
    expect(blendViewFrames(front, side, 1).position.distanceTo(side.position)).toBeLessThan(1e-9);
    const half = blendViewFrames(front, side, 0.5).position;
    expect(half.distanceTo(target)).toBeCloseTo(5);
    expect(half.x).toBeCloseTo(half.z);
  });
});
