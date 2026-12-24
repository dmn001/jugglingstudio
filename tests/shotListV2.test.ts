import { describe, expect, it } from "vitest";
import {
  angleBetween,
  buildShotListV2,
  cutBeatClearOfTurns,
  MIN_CUT_DEGREES,
  MIN_SHOT_SECONDS,
  openingShot,
  type TurnSpan,
} from "../src/export/shotListV2";
import { secondsAtBeat, type FrameRegion } from "../src/export/frameTimeline";
import type { LocationId } from "../src/scene/locations";

/** `count` lines of `beats` beats each at half a second a beat, then the closing stop line. */
function lines(count: number, beats = 24): FrameRegion[] {
  const regions: FrameRegion[] = [];
  for (let index = 0; index < count; index++) {
    regions.push({ startBeat: index * beats, endBeat: (index + 1) * beats, secondsPerBeat: 0.5 });
  }
  return regions;
}

const at = (location: LocationId) => () => location;

describe("Auto shot V2", () => {
  it("opens deterministically on front or wide and closes on the place's wide shot", () => {
    const regions = lines(8);
    const shots = buildShotListV2({ regions, totalBeats: 8 * 24, turns: [], locationAt: at("lawn"), seed: 7 });
    expect(["wide", "front"]).toContain(shots[0].angle.id);
    expect(shots.at(-1)!.angle.id).toBe("wide");
    expect(shots.at(-1)!.startBeat).toBe(7 * 24);
    // Every line in between gets a shot of its own.
    expect(shots).toHaveLength(8);

    const openers = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      openers.add(buildShotListV2({ regions, totalBeats: 8 * 24, turns: [], locationAt: at("lawn"), seed })[0].angle.id);
    }
    expect(openers).toEqual(new Set(["wide", "front"]));
  });

  it("opens on a high corner shot where the place's wide shot is cramped", () => {
    expect(openingShot("squash-court").id).toBe("corner-wide");
    expect(openingShot("studio").id).toBe("corner-wide");
    expect(openingShot("sports-hall").id).toBe("wide");
  });

  it("turns the camera at least 30 degrees on every cut, and never repeats a shot straight away", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const shots = buildShotListV2({ regions: lines(12), totalBeats: 12 * 24, turns: [], locationAt: at("beach"), seed });
      for (let index = 1; index < shots.length; index++) {
        const before = shots[index - 1].angle;
        const after = shots[index].angle;
        expect(after.id).not.toBe(before.id);
        const between = angleBetween(before, after);
        if (between !== undefined) expect(between).toBeGreaterThanOrEqual(MIN_CUT_DEGREES);
      }
    }
  });

  it("uses at least ten different angles", () => {
    const used = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      for (const shot of buildShotListV2({ regions: lines(12), totalBeats: 12 * 24, turns: [], locationAt: at("lawn"), seed })) {
        used.add(shot.angle.id);
      }
    }
    expect(used.size).toBeGreaterThanOrEqual(10);
  });

  it("never cuts while a turn is in the air, but after its last catch", () => {
    // A turn launched near the end of line 3 whose catches run 6 beats into line 4.
    const turn: TurnSpan = { launchStartBeat: 3 * 24 + 18, catchEndBeat: 4 * 24 + 6 };
    expect(cutBeatClearOfTurns(4 * 24, [turn])).toBe(4 * 24 + 6);
    expect(cutBeatClearOfTurns(2 * 24, [turn])).toBe(2 * 24);
    // Back to back turns: the cut waits for the second one too.
    const next: TurnSpan = { launchStartBeat: 4 * 24 + 4, catchEndBeat: 4 * 24 + 14 };
    expect(cutBeatClearOfTurns(4 * 24, [turn, next])).toBe(4 * 24 + 14);

    const shots = buildShotListV2({ regions: lines(8), totalBeats: 8 * 24, turns: [turn], locationAt: at("lawn"), seed: 3 });
    for (const shot of shots) {
      expect(shot.startBeat > turn.launchStartBeat && shot.startBeat < turn.catchEndBeat).toBe(false);
    }
    expect(shots.some(shot => shot.startBeat === turn.catchEndBeat)).toBe(true);
  });

  it("holds every shot for a while: a short line keeps the shot before it", () => {
    // Lines of 4 beats are 2 seconds each.
    const regions = [...lines(3), ...[0, 1, 2, 3].map(index => ({
      startBeat: 72 + index * 4, endBeat: 76 + index * 4, secondsPerBeat: 0.5,
    })), { startBeat: 88, endBeat: 112, secondsPerBeat: 0.5 }];
    const shots = buildShotListV2({ regions, totalBeats: 112, turns: [], locationAt: at("lawn"), seed: 5 });
    for (let index = 1; index < shots.length; index++) {
      const held = secondsAtBeat(shots[index].startBeat, regions) - secondsAtBeat(shots[index - 1].startBeat, regions);
      expect(held).toBeGreaterThanOrEqual(MIN_SHOT_SECONDS);
    }
    expect(shots.at(-1)!.angle.id).toBe("wide");
  });

  it("leaves the side angles out of the squash court", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const shots = buildShotListV2({ regions: lines(12), totalBeats: 12 * 24, turns: [], locationAt: at("squash-court"), seed });
      expect(shots.some(shot => shot.angle.id.startsWith("side-"))).toBe(false);
      expect(shots[0].angle.id).toBe("corner-wide");
    }
  });

  it("pulls back to the place's wide shot part way through a long routine", () => {
    let midRoutineWide = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const shots = buildShotListV2({ regions: lines(12), totalBeats: 12 * 24, turns: [], locationAt: at("beach"), seed });
      midRoutineWide += shots.slice(1, -1).filter(shot => shot.angle.id === "wide").length;
    }
    expect(midRoutineWide).toBeGreaterThan(0);
  });

  it("keeps the wide shot to the two ends in the cramped rooms", () => {
    for (const location of ["squash-court", "studio"] as const) {
      for (let seed = 1; seed <= 40; seed++) {
        const shots = buildShotListV2({ regions: lines(12), totalBeats: 12 * 24, turns: [], locationAt: at(location), seed });
        expect(shots.slice(1, -1).some(shot => shot.angle.view === "wide" || shot.angle.id === "corner-wide")).toBe(false);
      }
    }
  });

  it("cuts the same routine the same way every time", () => {
    const options = { regions: lines(10), totalBeats: 240, turns: [], locationAt: at("rooftop" as LocationId), seed: 99 };
    expect(buildShotListV2(options)).toEqual(buildShotListV2(options));
  });

  it("is a single wide shot for a routine of one line", () => {
    const shots = buildShotListV2({ regions: lines(1), totalBeats: 24, turns: [], locationAt: at("lawn"), seed: 1 });
    expect(shots).toEqual([{ startBeat: 0, angle: openingShot("lawn") }]);
  });

  it("uses the straight back or high front view on backcross lines", () => {
    const regions = lines(8);
    const chosen = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const shots = buildShotListV2({
        regions,
        totalBeats: 8 * 24,
        turns: [],
        locationAt: at("sports-hall"),
        styleAt: beat => (beat >= 3 * 24 && beat < 4 * 24 ? "backcross" : "standard"),
        seed,
      });
      const backcrossShot = shots.find(shot => shot.startBeat === 3 * 24);
      expect(["back", "high-front"]).toContain(backcrossShot?.angle.id);
      if (backcrossShot) chosen.add(backcrossShot.angle.id);
    }
    expect(chosen).toEqual(new Set(["back", "high-front"]));
  });

  it("uses pure side views on body throw and reverse body throw lines, even with preferFront", () => {
    const regions = lines(8);
    for (const style of ["albert", "trebla"] as const) {
      const chosen = new Set<string>();
      for (let seed = 1; seed <= 40; seed++) {
        const shots = buildShotListV2({
          regions,
          totalBeats: 8 * 24,
          turns: [],
          locationAt: at("sports-hall"),
          styleAt: beat => (beat >= 3 * 24 && beat < 4 * 24 ? style : "standard"),
          preferFrontAt: () => true,
          seed,
        });
        const shot = shots.find(entry => entry.startBeat === 3 * 24);
        expect(["side-left", "side-right"]).toContain(shot?.angle.id);
        if (shot) chosen.add(shot.angle.id);
      }
      expect(chosen).toEqual(new Set(["side-left", "side-right"]));
    }
  });

  it("falls back to three-quarter views for body throws in the narrow squash court", () => {
    const regions = lines(8);
    for (let seed = 1; seed <= 40; seed++) {
      const shots = buildShotListV2({
        regions,
        totalBeats: 8 * 24,
        turns: [],
        locationAt: at("squash-court"),
        styleAt: beat => (beat >= 3 * 24 && beat < 4 * 24 ? "albert" : "standard"),
        seed,
      });
      const shot = shots.find(entry => entry.startBeat === 3 * 24);
      expect(["three-quarter-left", "three-quarter-right"]).toContain(shot?.angle.id);
    }
  });

  it("uses close front views (front, low-front, high-front, never wide) on Mills Mess lines", () => {
    const regions = lines(8);
    const chosen = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      const shots = buildShotListV2({
        regions,
        totalBeats: 8 * 24,
        turns: [],
        locationAt: at("sports-hall"),
        styleAt: beat => (beat >= 3 * 24 && beat < 4 * 24 ? "millsMess" : "standard"),
        seed,
      });
      const shot = shots.find(entry => entry.startBeat === 3 * 24);
      expect(["front", "low-front", "high-front"]).toContain(shot?.angle.id);
      if (shot) chosen.add(shot.angle.id);
    }
    expect(chosen).toEqual(new Set(["front", "low-front", "high-front"]));

    // Keeps close front framing even right before the closing wide shot.
    const beforeClose = buildShotListV2({
      regions,
      totalBeats: 8 * 24,
      turns: [],
      locationAt: at("sports-hall"),
      styleAt: beat => (beat >= 6 * 24 && beat < 7 * 24 ? "millsMess" : "standard"),
      seed: 3,
    });
    const lastMiddle = beforeClose.find(entry => entry.startBeat === 6 * 24);
    expect(["front", "low-front", "high-front"]).toContain(lastMiddle?.angle.id);
  });

  it("avoids pure side angles on lines that prefer a front view", () => {
    const regions = lines(10);
    for (let seed = 1; seed <= 40; seed++) {
      const shots = buildShotListV2({
        regions,
        totalBeats: 10 * 24,
        turns: [],
        locationAt: at("sports-hall"),
        preferFrontAt: () => true,
        seed,
      });
      expect(shots.some(shot => shot.angle.id === "side-left" || shot.angle.id === "side-right")).toBe(false);
    }
  });

  it("films synchronous lines straight from the front rather than from side or angled views", () => {
    const regions = lines(10);
    const frontSymmetric = new Set(["front", "low-front", "high-front", "wide"]);
    for (let seed = 1; seed <= 40; seed++) {
      const shots = buildShotListV2({
        regions,
        totalBeats: 10 * 24,
        turns: [],
        locationAt: at("sports-hall"),
        synchronousAt: beat => beat >= 3 * 24 && beat < 6 * 24,
        seed,
      });
      for (const shot of shots) {
        if (shot.startBeat >= 3 * 24 && shot.startBeat < 6 * 24) {
          expect(frontSymmetric.has(shot.angle.id)).toBe(true);
        }
      }
    }
  });

  it("gives the rooftop city view one drone shot, and never uses drone indoors", () => {
    const regions = lines(10);
    const shots = buildShotListV2({
      regions,
      totalBeats: 10 * 24,
      turns: [],
      locationAt: beat => (beat >= 4 * 24 && beat < 7 * 24 ? "rooftop" : "beach"),
      seed: 12,
    });
    const drones = shots.filter(shot => shot.angle.view === "drone");
    expect(drones).toHaveLength(1);
    expect(drones[0].startBeat).toBe(4 * 24);

    for (const indoor of ["sports-hall", "squash-court", "studio", "conference-room"] as const) {
      for (let seed = 1; seed <= 30; seed++) {
        const indoorShots = buildShotListV2({ regions: lines(12), totalBeats: 12 * 24, turns: [], locationAt: at(indoor), seed });
        expect(indoorShots.some(shot => shot.angle.view === "drone")).toBe(false);
      }
    }
  });

  it("can use a drone shot on beach or lawn when rooftop is not visited", () => {
    let beachDrones = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const shots = buildShotListV2({ regions: lines(12), totalBeats: 12 * 24, turns: [], locationAt: at("beach"), seed });
      const count = shots.filter(shot => shot.angle.view === "drone").length;
      expect(count).toBeLessThanOrEqual(1);
      beachDrones += count;
    }
    expect(beachDrones).toBeGreaterThan(0);
  });

  it("favours orbit shots over behind-the-shoulder angles across seeds", () => {
    let orbits = 0;
    let behindSide = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const shots = buildShotListV2({ regions: lines(14), totalBeats: 14 * 24, turns: [], locationAt: at("sports-hall"), seed });
      for (const shot of shots) {
        if (shot.angle.id === "orbit") orbits += 1;
        if (shot.angle.id === "behind-left" || shot.angle.id === "behind-right") behindSide += 1;
      }
    }
    expect(orbits).toBeGreaterThan(behindSide);
    expect(behindSide).toBeGreaterThan(0);
  });
});
