import { describe, expect, it } from "vitest";
import routinesData from "../src/routines.json";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { scheduledTurns } from "../src/core/buildFiveUp360";
import { autoCameraScript, countCameras, stripCameras, toggleSmoothCameras } from "../src/export/autoCameras";
import { buildScriptCameraCuts } from "../src/export/scriptCameras";
import { buildShotListV2, seedFromScript } from "../src/export/shotListV2";

const compile = async (script: string) => buildRoutineScript(script);

describe("stripCameras", () => {
  it("drops camera lines and camera clauses, keeping patterns and locations", () => {
    const script = [
      "gym",
      "camera wide",
      "5",
      "cam: side smooth",
      "5 backcrosses, camera side left @8",
      "360 lawn, cam orbit",
      "5, camera side @4, beach @2",
      "5 camera front",
      "stop",
    ].join("\n");
    expect(stripCameras(script)).toBe([
      "gym",
      "5",
      "5 backcrosses",
      "360 lawn",
      "5, beach @2",
      "5",
      "stop",
    ].join("\n"));
    expect(countCameras(script)).toBe(6);
  });

  it("leaves a script without cameras as it is", () => {
    const script = "gym\nclub\n5\n360 beach\n5 backcrosses\nstop";
    expect(stripCameras(script)).toBe(script);
    expect(countCameras(script)).toBe(0);
  });
});

describe("toggleSmoothCameras", () => {
  it("makes every camera smooth, leaving moving cameras alone", () => {
    const script = "camera side\n5\ncamera orbit 2\n5, camera front @4\ncamera low front smooth\n5\ncamera auto\n5";
    expect(toggleSmoothCameras(script)).toBe(
      "camera side smooth\n5\ncamera orbit 2\n5, camera front smooth @4\ncamera low front smooth\n5\ncamera auto\n5",
    );
  });

  it("takes smooth off again once every camera has it", () => {
    const smooth = "camera side smooth\n5\ncamera orbit\n5, camera front smooth @4";
    expect(toggleSmoothCameras(smooth)).toBe("camera side\n5\ncamera orbit\n5, camera front @4");
    expect(toggleSmoothCameras(toggleSmoothCameras(smooth))).toBe(smooth);
  });

  it("changes nothing without a camera that can be smooth", () => {
    expect(toggleSmoothCameras("5\ncamera orbit\n5")).toBe("5\ncamera orbit\n5");
  });
});

describe("autoCameraScript", () => {
  const script = "gym\nclub\n5\n645\n744\n360 beach\n5 backcrosses\n5 normal throws\n753\n5\nstop";

  it("writes the Auto shot V2 edit out as camera lines that cut where the edit cuts", async () => {
    const filled = await autoCameraScript(`${script.replace("645", "645, camera first person")}`, compile, "club", "sports-hall");
    expect(filled).not.toContain("first person");
    expect(stripCameras(filled)).toBe(script);

    const original = buildRoutineScript(script);
    const turnsOf = (result: typeof original) => scheduledTurns(result.schedule)
      .map(turn => ({ launchStartBeat: turn.launchStartBeat, catchEndBeat: turn.resumeBeat + turn.ballCount }));
    const regionAt = (beat: number) => original.regions.find(region => beat >= region.startBeat && beat < region.endBeat)
      ?? original.regions[original.regions.length - 1];
    const shots = buildShotListV2({
      regions: original.regions.map(region => ({ startBeat: region.startBeat, endBeat: Math.min(region.endBeat, original.totalBeats), secondsPerBeat: 60 / region.tempo })),
      totalBeats: original.totalBeats,
      turns: turnsOf(original),
      locationAt: beat => {
        const line = regionAt(beat);
        return (line?.locationSwitch !== undefined && beat >= line.locationSwitch.beat
          ? line.locationSwitch.location
          : line?.location) ?? "sports-hall";
      },
      styleAt: beat => regionAt(beat)?.style,
      preferFrontAt: beat => regionAt(beat)?.preferFront === true,
      synchronousAt: beat => regionAt(beat)?.synchronous === true,
      seed: seedFromScript(script),
    });
    const rebuilt = buildRoutineScript(filled);
    const cuts = buildScriptCameraCuts(rebuilt.regions, turnsOf(rebuilt));
    expect(shots.length).toBeGreaterThan(2);
    expect(cuts.map(cut => [cut.startBeat.toFixed(3), cut.angle?.id]))
      .toEqual(shots.map(shot => [shot.startBeat.toFixed(3), shot.angle.id]));
  });

  it("gives the same edit when run again", async () => {
    const once = await autoCameraScript(script, compile, "club", "sports-hall");
    expect(await autoCameraScript(once, compile, "club", "sports-hall")).toBe(once);
  });

  it("gives backcrosses a back or high front view, rooftop a drone shot, and several orbits on 5 club grand location tour", async () => {
    const tour = routinesData.routines.find(routine => routine.name === "5 club grand location tour")!;
    const tourScript = tour.script.join("\n");
    const filled = await autoCameraScript(tourScript, compile, "club", "sports-hall");
    const outLines = filled.split("\n");

    // Every backcross line gets `camera back` or `camera high front` immediately above it.
    const backcrossIndices = outLines
      .map((line, idx) => (line.includes("backcross") ? idx : -1))
      .filter(idx => idx >= 0);
    expect(backcrossIndices.length).toBe(3);
    for (const idx of backcrossIndices) {
      expect(["camera back", "camera high front"]).toContain(outLines[idx - 1]);
    }

    // Rooftop gets one drone shot.
    const droneLines = outLines.filter(line => line === "camera drone");
    expect(droneLines).toHaveLength(1);
    const rooftopIdx = outLines.indexOf("rooftop");
    const droneIdx = outLines.indexOf("camera drone");
    expect(droneIdx).toBeGreaterThan(rooftopIdx);

    // Several orbit shots across the routine.
    const orbitLines = outLines.filter(line => line === "camera orbit");
    expect(orbitLines.length).toBeGreaterThanOrEqual(3);
  });

  it("frames body throws from the side and Mills Mess from a close front angle", async () => {
    const styleScript = [
      "gym",
      "club",
      "5",
      "5 body throws",
      "5 normal throws x2",
      "5 reverse body throws",
      "5 normal throws x2",
      "5 mills mess",
      "5 normal throws x2",
      "stop",
    ].join("\n");
    const filled = await autoCameraScript(styleScript, compile, "club", "sports-hall");
    const outLines = filled.split("\n");
    expect(["camera side left", "camera side right"]).toContain(outLines[outLines.indexOf("5 body throws") - 1]);
    expect(["camera side left", "camera side right"]).toContain(outLines[outLines.indexOf("5 reverse body throws") - 1]);
    expect(["camera front", "camera low front", "camera high front"]).toContain(outLines[outLines.indexOf("5 mills mess") - 1]);
  });
});
