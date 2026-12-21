import { describe, expect, it } from "vitest";
import { RoutineCompiler } from "../src/core/routineCompiler";
import { routineCatchWidthCm } from "../src/core/patternCatchWidth";
import {
  catchWidth,
  currentPropType,
  patternScale,
  setCatchWidth,
  setPatternScale,
  setPropType,
} from "../src/simulation/trajectory";

/**
 * Waits for background warm-ups to report. Without a Worker available, a build runs on
 * this thread, so the reports land after a few tasks rather than after a message.
 */
async function settle(check: () => boolean, ticks = 200): Promise<void> {
  for (let tick = 0; tick < ticks && !check(); tick += 1) {
    await new Promise(resolve => setTimeout(resolve, 1));
  }
}

describe("routine compiler listener", () => {
  it("reports a foreground build, with the script it built", async () => {
    const compiler = new RoutineCompiler();
    const compiled: { script: string; count: number }[] = [];
    compiler.setCompiledListener((script, result) => {
      compiled.push({ script, count: result.schedule.ballCount });
    });

    const built = await compiler.compile("start\n5 club\nstop");

    expect(built.schedule.ballCount).toBe(5);
    expect(compiled).toEqual([{ script: "start\n5 club\nstop", count: 5 }]);
  });

  it("reports every background warm-up, which is what the picker groups by", async () => {
    const compiler = new RoutineCompiler();
    const counts = new Map<string, number>();
    compiler.setCompiledListener((script, result) => counts.set(script, result.schedule.ballCount));

    compiler.warmAll(["start\n3 ball\nstop", "start\n5 club\nstop"]);
    await settle(() => counts.size === 2);

    expect(counts.get("start\n3 ball\nstop")).toBe(3);
    expect(counts.get("start\n5 club\nstop")).toBe(5);
  });

  it("reports nothing for a script that cannot build", async () => {
    const compiler = new RoutineCompiler();
    const compiled: string[] = [];
    compiler.setCompiledListener(script => compiled.push(script));

    await expect(compiler.compile("start\n3 club\nbackrosses\nstop")).rejects.toThrow();

    // A routine that never builds stays uncounted, so the picker is never told a count.
    expect(compiled).toEqual([]);
  });
});

describe("routine compiler act settings", () => {
  // An export builds every act before the first is drawn. The club act of a balls-then-clubs
  // routine used to be built as balls, so it was filmed faster than it plays.
  it("builds an act for its own prop while another is on the stage", async () => {
    const saved = { prop: currentPropType, width: catchWidth, scale: patternScale };
    const script = "club\n753 clubs";
    const width = routineCatchWidthCm(script, "club")! / 100;
    try {
      setPropType("club");
      setCatchWidth(width);
      const live = await new RoutineCompiler().compile(script);
      setPropType("ball");
      setCatchWidth(0.42);
      const compiler = new RoutineCompiler();
      const ahead = await compiler.compile(script, { propType: "club", catchWidth: width });
      expect(ahead).toEqual(live);
      expect((await compiler.compile(script)).regions[0].tempo).not.toBe(live.regions[0].tempo);
      expect([currentPropType, catchWidth]).toEqual(["ball", 0.42]);
      setPropType("club");
      setCatchWidth(width);
      // The stage reaching that act finds the build ready.
      expect(compiler.peek(script)).toBe(ahead);
    } finally {
      setPropType(saved.prop);
      setCatchWidth(saved.width);
      setPatternScale(saved.scale);
    }
  });
});

describe("routine compiler pattern width", () => {
  // Picking the Backcross throw style sets the live width to 115 %. A routine used to be built
  // at that and played at its own lines' widths, which put two clubs through each other.
  it("builds the same routine whatever width the sidebar is set to", async () => {
    const script = "club\n5\n360\n5 backcrosses\n5\nstop";
    const savedScale = patternScale;
    const savedCatch = catchWidth;
    const savedProp = currentPropType;
    try {
      setPropType("club");
      setCatchWidth(routineCatchWidthCm(script, "club")! / 100);
      setPatternScale(0.82);
      const clean = await new RoutineCompiler().compile(script);
      setPatternScale(1.15);
      const onBackcross = await new RoutineCompiler().compile(script);
      expect(patternScale).toBe(1.15);
      expect(onBackcross.schedule.events).toEqual(clean.schedule.events);
    } finally {
      setPatternScale(savedScale);
      setCatchWidth(savedCatch);
      setPropType(savedProp);
    }
  });
});
