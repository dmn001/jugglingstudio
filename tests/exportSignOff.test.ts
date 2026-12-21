import { describe, expect, it } from "vitest";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { scheduledTurns } from "../src/core/buildFiveUp360";
import { trickEntriesAt, type TrickRegion } from "../src/core/routineTrickList";
import {
  frameBeatStep,
  regionsDurationSeconds,
  secondsAtBeat,
  withSignOffTail,
  type FrameRegion,
} from "../src/export/frameTimeline";
import {
  SIGN_OFF_FADE_SECONDS,
  SIGN_OFF_SECONDS,
  signOffOpacity,
  type OverlayTerm,
} from "../src/export/burnedInOverlay";
import { setPropType } from "../src/simulation/trajectory";

const FRAME_RATE = 60;

/** The prop a routine's first prop word names, exactly as playing it reads it. */
function propForScript(script: string): "ball" | "club" | "ring" {
  const propWord = /\b(clubs?|balls?|rings?)\b/.exec(script.toLowerCase())?.[1];
  return propWord?.startsWith("club") ? "club" : propWord?.startsWith("ring") ? "ring" : "ball";
}

/**
 * A pass over one routine, walked the way exportRoutineVideo walks it: the routine's own region
 * list for the soundtrack and the length, a stretched copy for the frames, and the stage's own
 * trick-list rules read at every frame's beat.
 */
function walkPass(script: string) {
  const routine = buildRoutineScript(script);
  const lines = script.split("\n");
  const totalBeats = routine.totalBeats;
  const regions: FrameRegion[] = routine.regions.map(region => ({
    startBeat: region.startBeat,
    endBeat: Math.min(region.endBeat, totalBeats),
    secondsPerBeat: 60 / region.tempo,
  }));
  const totalSeconds = regionsDurationSeconds(regions);
  const tailBeats = SIGN_OFF_SECONDS / regions[regions.length - 1].secondsPerBeat;
  const walkRegions = withSignOffTail(regions, tailBeats);
  const listRegions: TrickRegion[] = routine.regions.map(region => ({
    lineIndex: region.lineIndex,
    startBeat: region.startBeat,
    endBeat: region.endBeat,
  }));
  const turnResumes = new Map<number, number>();
  for (const move of scheduledTurns(routine.schedule)) {
    turnResumes.set(Math.round(move.launchStartBeat * 1000), move.resumeBeat);
  }
  const frames: { beat: number; opacity: number; terms: OverlayTerm[]; green: boolean }[] = [];
  let beat = 0;
  while (beat < totalBeats + tailBeats) {
    const entries = trickEntriesAt(beat, lines, listRegions, turnResumes);
    const elapsedInTail = Math.max(0, secondsAtBeat(beat, walkRegions) - totalSeconds);
    frames.push({
      beat,
      opacity: signOffOpacity(elapsedInTail),
      terms: entries.map(entry => ({
        text: entry.repeats ? `${entry.name} x${entry.played}` : entry.name,
        done: entry.done,
        landsAt: entry.landsAt,
      })),
      green: entries.length > 0 && entries.every(entry => entry.done),
    });
    beat += frameBeatStep(beat, walkRegions, regions[0].secondsPerBeat, FRAME_RATE);
  }
  return {
    frames,
    totalBeats,
    totalSeconds,
    tailBeats,
    walkRegions,
    firstSecondsPerBeat: regions[0].secondsPerBeat,
    lastSecondsPerBeat: regions[regions.length - 1].secondsPerBeat,
  };
}

describe("a pass's sign-off", () => {
  it("finishes its trick list while the list is still at full strength", () => {
    // The bug this exists for: a script's final line ends when the routine ends, so a pass that
    // stopped on that beat ended one frame before its own last trick turned green.
    // Representative scripts cover plain async, turns + stop, repeats, and synchronous lines
    // without duplicating builtinRoutines.test.ts's full compile of every shipped routine.
    const samples = [
      { name: "async balls", script: "balls\n3\n423\n531\nstop" },
      { name: "clubs with turn and stop", script: "clubs\n3\n360\n441\nstop" },
      { name: "sync and repeats", script: "balls\n(4,4) x2\n(4x,4x)\n4" },
    ];
    for (const routine of samples) {
      setPropType(propForScript(routine.script));
      const { frames } = walkPass(routine.script);
      const solidGreen = frames.filter(frame => frame.green && frame.opacity === 1);
      expect(solidGreen.length, `${routine.name} never shows a finished list`).toBeGreaterThan(0);
      // Every trick has to be on the list, or "green" would only mean "the ones that got there".
      expect(solidGreen[0].terms.length, `${routine.name} shows a short list`).toBeGreaterThan(1);
    }
  });

  it("holds the finished list long enough to read, then fades it", () => {
    const script = "3 ball\n423\n441\n531";
    const { frames } = walkPass(script);
    const solid = frames.filter(frame => frame.green && frame.opacity === 1);
    const heldSeconds = solid.length / FRAME_RATE;
    // The hold is the sign-off less the fade, within a frame of the walk's own rounding.
    expect(heldSeconds).toBeGreaterThan(SIGN_OFF_SECONDS - SIGN_OFF_FADE_SECONDS - 2 / FRAME_RATE);
    // And it does fade: the last frames are dimmer than the hold and end at nothing.
    const last = frames[frames.length - 1];
    const dimmer = frames.filter(frame => frame.green && frame.opacity > 0 && frame.opacity < 1);
    expect(dimmer.length).toBeGreaterThan(0);
    expect(dimmer[0].opacity).toBeLessThan(1);
    expect(last.opacity).toBeLessThan(dimmer[0].opacity);
  });

  it("walks a whole tail past the routine's last beat", () => {
    const script = "3 ball\n423\n441\n531";
    const { frames, totalBeats, totalSeconds, tailBeats, walkRegions, firstSecondsPerBeat, lastSecondsPerBeat } = walkPass(script);
    const last = frames[frames.length - 1];
    expect(last.beat).toBeGreaterThanOrEqual(totalBeats);
    // The tail is one sign-off long in seconds, whatever tempo the last line runs at.
    expect(secondsAtBeat(last.beat, walkRegions) - totalSeconds)
      .toBeGreaterThan(SIGN_OFF_SECONDS - 2 / FRAME_RATE);
    expect(tailBeats * lastSecondsPerBeat).toBeCloseTo(SIGN_OFF_SECONDS, 9);
    // And it is the *last* line's tempo that sets it: this script's last line runs faster than its
    // first, so the same second on screen is a longer tail in beats.
    expect(tailBeats).toBeGreaterThan(SIGN_OFF_SECONDS / firstSecondsPerBeat);
  });

  it("keeps the routine's own timeline where it was", () => {
    // The stretched walk must not move the routine: the beat it ends on still maps to the same
    // second, which is what places every impact in the soundtrack.
    const { totalBeats, totalSeconds, walkRegions } = walkPass("3 ball\n423\n441\n531");
    expect(secondsAtBeat(totalBeats, walkRegions)).toBeCloseTo(totalSeconds, 9);
    expect(secondsAtBeat(totalBeats + 1, walkRegions)).toBeGreaterThan(totalSeconds);
  });
});
