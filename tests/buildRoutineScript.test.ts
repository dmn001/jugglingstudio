import { describe, expect, it, afterEach } from "vitest";
import { buildRoutineScript, invalidPatternLine, routineErrorLineIndices, type RoutineRegion } from "../src/core/buildRoutineScript";
import { insertTurn } from "../src/core/insertTurn";
import { findFlightCollision } from "../src/simulation/collisions";
import { clubFlightTurns } from "../src/simulation/clubSwing";
import { scheduledTurns } from "../src/core/buildFiveUp360";
import {
  eventAtBeat,
  eventReleasePosition,
  isHoldEvent,
  releasePosition,
  runningThrowStyle,
  sampleHandTarget,
  setPropType,
  styleNewThrows,
  throwContactBeat,
  throwReleaseBeat,
} from "../src/simulation/trajectory";
import type { Hand, Schedule, ThrowEvent } from "../src/core/types";

afterEach(() => setPropType("ball"));

/** Every throw the routine shows, in beat order. */
const throws = (schedule: Schedule) => schedule.events
  .filter(event => Number.isFinite(event.catchBeat))
  .sort((a, b) => a.beat - b.beat);

/** Throws a region owns, ignoring the held props of a cold start. */
const regionThrows = (schedule: Schedule, region: RoutineRegion) => throws(schedule)
  .filter(event => event.value > 2 && event.beat >= region.startBeat && event.beat < region.endBeat);

/** The annotations the renderer adds before it runs its flight checks. */
function markPerfect(schedule: Schedule): void {
  let throwIndex = 0;
  for (const event of throws(schedule)) {
    event.competence = 1;
    event.throwIndex = throwIndex++;
    event.patternBallCount = schedule.ballCount;
  }
}

describe("routine script", () => {
  const script = "start\n5 club\n5 club backcrosses\n5 club 360\n5 club normal throws\nstop";

  it("shows ten catches of every line that is not a turn", () => {
    setPropType("club");
    const { schedule, regions } = buildRoutineScript(script);
    const lines = regions.filter(region => region.lineIndex !== 3 && region.lineIndex !== 5);
    expect(lines.map(region => regionThrows(schedule, region).length)).toEqual([10, 10, 10]);
  });

  it("turns in the style being juggled and throws normal clubs straight after", () => {
    setPropType("club");
    const { schedule, regions } = buildRoutineScript(script);
    const [plain, backcrosses, turn, normal] = regions;
    expect(regionThrows(schedule, plain).map(event => event.style)).toEqual(Array(10).fill("standard"));
    expect(regionThrows(schedule, backcrosses).map(event => event.style)).toEqual(Array(10).fill("backcross"));
    // The five high clubs of the 360 leave from behind the back...
    const turnThrows = regionThrows(schedule, turn);
    expect(turnThrows).toHaveLength(5);
    expect(turnThrows.map(event => event.value)).toEqual(Array(5).fill(7));
    expect(turnThrows.map(event => event.style)).toEqual(Array(5).fill("backcross"));
    // ...and the first throw after the turn is a normal one again.
    expect(regionThrows(schedule, normal).map(event => event.style)).toEqual(Array(10).fill("standard"));
  });

  it("starts the turn on the throw right after the previous line", () => {
    setPropType("club");
    const { schedule, regions } = buildRoutineScript(script);
    const [, backcrosses, turn] = regions;
    const last = regionThrows(schedule, backcrosses).at(-1)!;
    expect(turn.startBeat).toBeCloseTo(last.beat + 1, 10);
    expect(turn.startBeat).toBeGreaterThan(backcrosses.startBeat);
  });

  it("turns a backcross line's live turn in the style the line is being juggled in", () => {
    // Pressing Run turn while a scripted routine is on its backcross line used to style
    // the turn from the sidebar picker, and the picker never follows a routine: the turn
    // (and every throw after it) came out as ordinary throws. The turn's own throws now
    // take the style the run is being juggled in, and the routine's other lines keep
    // theirs.
    setPropType("club");
    const built = buildRoutineScript(script);
    const line = built.regions.find(region => region.style === "backcross")!;
    const press = line.startBeat + 3;
    const runStyle = runningThrowStyle(built.schedule.events, press);
    expect(runStyle).toBe("backcross");

    const updated = insertTurn(built.schedule, "5b-5up-360", press, line.tempo);
    styleNewThrows(updated.events, runStyle!);
    const move = updated.fiveUp360!;
    const turnThrows = updated.events.filter(event =>
      Number.isFinite(event.catchBeat) && event.value === 7 &&
      event.beat >= move.launchStartBeat - 1e-6 && event.beat < move.resumeBeat);
    expect(turnThrows.length).toBeGreaterThanOrEqual(5);
    expect(turnThrows.every(event => event.style === "backcross")).toBe(true);
    // The routine's own later line is left standing, ordinary throws and all.
    expect(updated.events.some(event =>
      Number.isFinite(event.catchBeat) && event.beat > move.resumeBeat && event.style === "standard")).toBe(true);
  });

  it("throws a turn no higher for the pattern on the line after it", () => {
    setPropType("club");
    /** The longest flight of the turn's own throws, in seconds. */
    const turnFlight = (from: string, turn: string, to: string) => {
      const { schedule, regions } = buildRoutineScript(`club\n${from}\n${turn}\n${to}`);
      return Math.max(...regionThrows(schedule, regions[1]).filter(event => !isHoldEvent(event))
        .map(event => (throwContactBeat(event) - throwReleaseBeat(event)) * event.secondsPerBeat!));
    };
    for (const from of ["5", "744", "(6x,4)*"]) {
      for (const turn of ["360", "3 up 360"]) {
        const intoCascade = turnFlight(from, turn, "5");
        for (const to of ["97531", "744", "8444", "91"]) {
          expect(turnFlight(from, turn, to), `${from}, ${turn}, ${to}`).toBeLessThan(intoCascade * 1.05);
        }
      }
    }
  });

  it("shows only its own throws on the lines around a turn", () => {
    setPropType("club");
    const { schedule, regions } = buildRoutineScript("club\n5\n360\n97531");
    const values = (region: RoutineRegion) => throws(schedule)
      .filter(event => event.value !== 2 && event.beat >= region.startBeat && event.beat < region.endBeat)
      .map(event => event.value).join("");
    expect(values(regions[0])).toBe("5555555555");
    expect(values(regions[1])).toBe("77777");
    expect(values(regions[2])).toBe("9753197531");
  });

  it("reads a 180 line as a half turn at the full up count", () => {
    const { schedule } = buildRoutineScript("start\n5\n5 180\n5\nstop");
    const move = scheduledTurns(schedule).at(-1)!;
    expect(move.turns).toBe(0.5);
    expect(move.up).toBe(5);
  });

  it("keeps the rotation clear of every release and catch", () => {
    setPropType("club");
    const { schedule } = buildRoutineScript(script);
    const windows = schedule.turns!.flatMap(move => move.windows);
    expect(windows.length).toBeGreaterThan(0);
    for (const window of windows) {
      for (const event of schedule.events) {
        if (isHoldEvent(event)) continue;
        for (const action of [throwReleaseBeat(event), throwContactBeat(event)]) {
          expect(action <= window.startBeat || action >= window.endBeat).toBe(true);
        }
      }
    }
  });

  it("runs a turn at the end of the routine and still collects every prop", () => {
    setPropType("club");
    const { schedule, regions, totalBeats } = buildRoutineScript("start\n5 club\n5 club 720\nstop");
    const [line, turn] = regions;
    expect(regionThrows(schedule, line)).toHaveLength(10);
    const turnThrows = regionThrows(schedule, turn);
    expect(turnThrows.length).toBeGreaterThanOrEqual(5);
    expect(turnThrows.slice(0, 5).map(event => event.value)).toEqual(Array(5).fill(9));
    for (const events of schedule.eventsByBall.values()) {
      expect(events.filter(event => !Number.isFinite(event.catchBeat))).toHaveLength(1);
      for (let index = 0; index < events.length - 1; index += 1) {
        expect(events[index].catchBeat).toBeCloseTo(events[index + 1].beat, 10);
      }
    }
    expect(throws(schedule).every(event => event.beat < totalBeats)).toBe(true);
  });

  it("carries the clubs out of the turn in front of the body", () => {
    setPropType("club");
    const { schedule } = buildRoutineScript(script);
    const incoming: Record<Hand, Map<number, ThrowEvent>> = { left: new Map(), right: new Map() };
    for (const event of schedule.events) incoming[event.destinationHand].set(event.catchBeat, event);
    const handEvents: Record<Hand, ThrowEvent[]> = {
      left: schedule.events.filter(event => event.sourceHand === "left"),
      right: schedule.events.filter(event => event.sourceHand === "right"),
    };
    const upThrows = schedule.events.filter(event => event.value === 7);
    expect(upThrows).toHaveLength(5);
    for (const up of upThrows) {
      const ballEvents = schedule.eventsByBall.get(up.ballId)!;
      const next = ballEvents[ballEvents.indexOf(up) + 1];
      expect(next.style).toBe("standard");
      expect(up.nextStyle).toBe("standard");
      expect(incoming[next.sourceHand].get(next.beat)).toBe(up);
      // The carry reads nextStyle: without it the arm swings behind the spine,
      // which is what a backcross carry looks like.
      for (const shared of [0.2, 0.5, 0.9]) {
        const contact = throwContactBeat(up);
        const at = contact + (throwReleaseBeat(next) - contact) * shared;
        const target = sampleHandTarget(next.sourceHand, handEvents[next.sourceHand], incoming[next.sourceHand], at, 60 / 180);
        expect(target.z).toBeGreaterThan(0);
      }
    }
  });

  it("gives the opening pose to the first line", () => {
    setPropType("club");
    const { regions } = buildRoutineScript(script);
    expect(regions[0].startBeat).toBe(0);
    expect(regions[0].style).toBe("standard");
    expect(regions[1].style).toBe("backcross");
    expect(regions[2].style).toBe("backcross");
    expect(regions[3].style).toBe("standard");
  });

  it("keeps a line's outside throws outside", () => {
    setPropType("club");
    const script = "start\n5 club\n645\n5 club backcrosses\n5 club 360\n5 club normal throws\nstop";
    const { schedule, totalBeats } = buildRoutineScript(script);
    // 645 throws its 6s to the outside column in the siteswap box, and a routine
    // line has to keep the same paths.
    const sixes = schedule.events.filter(event => event.value === 6);
    expect(sixes.length).toBeGreaterThan(0);
    expect(sixes.every(event => event.outside)).toBe(true);
    expect(schedule.events.filter(event => event.value !== 6).some(event => event.outside)).toBe(false);
    const six = sixes[0];
    expect(Math.abs(eventReleasePosition(six).x))
      .toBeGreaterThan(Math.abs(releasePosition(six.sourceHand).x) + 0.15);
    // The line stays clean: no prop passes through another anywhere in the run.
    markPerfect(schedule);
    expect(findFlightCollision(schedule, 0, totalBeats, 60 / 180, false)).toBeUndefined();
  });

  it("keeps every prop in play after a turn out of a synchronous line and back into it", () => {
    // A turn takes one throw per prop from the line after it: five from (6x,4)*, which
    // left that line ending part-way through (6x,4)(4,6x). Every hand after it was then
    // out of step with the props landing in it, and the cascade that followed was one
    // club passed between the hands while the other four were held.
    setPropType("club");
    for (const script of [
      "5 clubs\n(6x, 4)* backcrosses\n360\n(6x, 4)*\n5 normal x2",
      "5 club\n(6x,4)*\n720\n(6x,4)*\n5",
      "3 ball\n(4x,2)*\n360\n(4x,2)*\n3",
    ]) {
      const built = buildRoutineScript(script);
      const last = built.regions.at(-1)!;
      const count = built.schedule.ballCount;
      // Every prop is thrown in the final cascade, not held through it.
      const thrown = new Set(throws(built.schedule)
        .filter(event => event.beat >= last.startBeat && event.beat < last.endBeat && event.value === count)
        .map(event => event.ballId));
      expect(thrown.size, script).toBe(count);
    }
  }, 60000);

  it("moves between patterns without a clash", () => {
    setPropType("club");
    const { schedule, totalBeats } = buildRoutineScript("start\n645\n97531\nstop");
    markPerfect(schedule);
    // 97531's opening 9 used to fly right through where 645's last 5 was coming down,
    // and the new line's throws took their own depth lanes to pass it; at the tempos
    // that keep each line's tallest throw at its cascade height they no longer meet.
    expect(findFlightCollision(schedule, 0, totalBeats, 60 / 180, false)).toBeUndefined();
  });

  it("reads a prop line and short lines", () => {
    setPropType("club");
    const { regions } = buildRoutineScript(
      "start\nclub\n7\n7 backcrosses\n7 360\n7 normal throws\nstop");
    const styleOf = (lineIndex: number) => regions.find(region => region.lineIndex === lineIndex)?.style;
    // "club" on its own line is a setting, not a pattern: the short lines after it
    // keep the running style, and 7 on its own is normal throws.
    expect(styleOf(2)).toBe("standard");
    expect(styleOf(3)).toBe("backcross");
    expect(styleOf(4)).toBe("backcross");
    expect(styleOf(5)).toBe("standard");
    expect(regions.filter(region => region.lineIndex === 1)).toHaveLength(0);
  }, 30000);

  it("applies a spin word to its own line only", () => {
    setPropType("club");
    const { schedule, regions } = buildRoutineScript("start\nclub\n7 single spins\n7\nstop");
    const throwsIn = (lineIndex: number) => {
      const region = regions.find(candidate => candidate.lineIndex === lineIndex)!;
      return schedule.events.filter(event =>
        event.value > 2 && event.beat >= region.startBeat && event.beat < region.endBeat);
    };
    const spun = throwsIn(2);
    expect(spun.length).toBeGreaterThan(0);
    expect(spun.every(event => event.spin === 1)).toBe(true);
    expect(throwsIn(3).every(event => event.spin === undefined)).toBe(true);
    // Auto spins still follow the value's family; a spin word overrides it.
    expect(clubFlightTurns(7, "standard", 7)).toBe(3);
    expect(clubFlightTurns(7, "standard", 7, 1)).toBe(1);
  });

  it("builds every example from routine_help.txt", () => {
    const examples = [
      "start\nclub\n7\n7 backcrosses\n7 single spins\n7 normal throws\nstop",
      "start\n7 club\n7 club backcrosses\n7 club 360\n7 club normal throws\nstop",
      "start\nclub\n7\n7 backcrosses\n7 360\n7 normal throws\nstop",
      "start\nball\n3\n531\n51 single spins\n3\nstop",
      "start\nclub\n5 normal throws\n645\n5 360\n5 backcrosses\n5 720\n5 normal throws single spins\nstop",
      "start\nclub\n7\n(8x,6)*\n7\nstop",
      "start\nclub\n5\n360\nsingles\n(6x, 4)*\nstop",
    ];
    for (const script of examples) {
      setPropType(script.includes("ball") ? "ball" : "club");
      const { schedule, regions, totalBeats } = buildRoutineScript(script);
      expect(schedule.ballCount).toBeGreaterThan(2);
      expect(regions.length).toBeGreaterThan(0);
      expect(totalBeats).toBeGreaterThan(0);
    }
    // "5-up 360" (no degree sign) names the 5-up preset rather than the x-up
    // default: in a 7-object routine the default would be a 7-up 360.
    setPropType("club");
    const { schedule } = buildRoutineScript("start\n7\n5-up 360\nstop");
    expect(schedule.turns?.[0].id).toBe("7b-5up-360");
  }, 30000);

  it("reads overhead throws and accepts synchronous lines", () => {
    setPropType("club");
    const { regions } = buildRoutineScript("start\n5 overhead throws\nstop");
    expect(regions[0].style).toBe("overhead");
    // A synchronous line is legal now: the mixed builder lays it on the shared
    // async/sync beat grid and brings its own transition throws.
    const { schedule } = buildRoutineScript("start\n(6x,4)*\nstop");
    expect(schedule.ballCount).toBe(5);
    expect(schedule.events.some((event) => event.synchronous)).toBe(true);
  });

  it("accepts spin words with or without the word spins, and in the plural", () => {
    setPropType("club");
    const spinsOf = (script: string) => {
      const { schedule, regions } = buildRoutineScript(script);
      return schedule.events
        .filter(event => event.value > 2 && event.beat >= regions[0].startBeat && event.beat < regions[0].endBeat)
        .map(event => event.spin);
    };
    // All three spellings of the example mean the same thing.
    expect(spinsOf("start\n3 club singles\nstop")).toEqual(spinsOf("start\n3 club single\nstop"));
    expect(spinsOf("start\n3 club single\nstop")).toEqual(spinsOf("start\n3 club single spins\nstop"));
    expect(spinsOf("start\n3 club singles\nstop")[0]).toBe(1);
    expect(spinsOf("start\n3 club doubles\nstop")[0]).toBe(2);
    expect(spinsOf("start\n3 club triple spins\nstop")[0]).toBe(3);
    expect(spinsOf("start\n3 club no spins\nstop")[0]).toBe(0);
    expect(spinsOf("start\n3 club flat\nstop")[0]).toBe(0);
    expect(spinsOf("start\n3 club flats\nstop")[0]).toBe(0);
    expect(spinsOf("start\n3 club flat spins\nstop")[0]).toBe(0);
    // Unstated and auto are both auto.
    expect(spinsOf("start\n3 club\nstop")[0]).toBeUndefined();
    expect(spinsOf("start\n3 club auto\nstop")[0]).toBeUndefined();
    expect(spinsOf("start\n3 club auto spins\nstop")[0]).toBeUndefined();
    // A spin phrase the parser does not know says so instead of failing the siteswap.
    expect(() => buildRoutineScript("start\n3 club zero spins\nstop")).toThrow("Unknown spin");
  });
  it("blames a misspelled style word rather than the siteswap of its letters", () => {
    setPropType("club");
    // "backrosses" parses as the base-36 siteswap b,a,c,k,r,o,s,s,e,s, whose average
    // is 20.2, so the average alone does not say what is really wrong. The message
    // has to name the word as the likely misspelling, and name the line so the box
    // can mark it in red.
    let message = "";
    try {
      buildRoutineScript("start\n3 club\nbackrosses\nstop");
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toContain("Invalid pattern in routine: backrosses");
    expect(message).toContain('"backrosses" reads as a word');
    expect(invalidPatternLine(message)).toBe("backrosses");
  });

  it("finds the misspelled word on a line that also carries a count", () => {
    setPropType("club");
    // The typo usually sits after the count: 3 backrosses averages 18.64 over eleven
    // throws, so it fails the same way and the hint has to pick the word out of it.
    let message = "";
    try {
      buildRoutineScript("start\n3 club\n3 backrosses\nstop");
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toContain('"backrosses" reads as a word');
    expect(invalidPatternLine(message)).toBe("3 backrosses");
  });

  it("leaves a bad numeric siteswap without the spelling hint", () => {
    // 43 averages 3.5, so it is an average error, but there is no word to blame.
    let message = "";
    try {
      buildRoutineScript("start\n43\nstop");
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toContain("average throw");
    expect(message).not.toContain("reads as a word");
    // A message that is not the siteswap error names no line.
    expect(invalidPatternLine("Unknown spin in routine: 3 club zero spins")).toBeUndefined();
  });

  it("opens a cold start with the extra props in the right hand", () => {
    setPropType("club");
    const { schedule } = buildRoutineScript("start\n3 club\nstop");
    const holds = [...schedule.eventsByBall.values()]
      .map(events => events[0])
      .filter(event => event.beat === 0);
    expect(holds.filter(event => event.sourceHand === "right")).toHaveLength(2);
    expect(holds.filter(event => event.sourceHand === "left")).toHaveLength(1);
    const firstThrow = throws(schedule).find(event => event.beat > 0)!;
    expect(firstThrow.sourceHand).toBe("right");
  });

  it("swings the arms down and up for the first throw of a start routine", () => {
    setPropType("club");
    const { schedule } = buildRoutineScript("start\n3 club\nstop");
    const incoming: Record<Hand, Map<number, ThrowEvent>> = { left: new Map(), right: new Map() };
    for (const event of schedule.events) incoming[event.destinationHand].set(event.catchBeat, event);
    const hand: Hand = "right";
    const outgoing = schedule.events.filter(event => event.sourceHand === hand);
    const at = (beat: number) => sampleHandTarget(hand, outgoing, incoming[hand], beat, 60 / 180);
    const rest = at(1);
    const opening = [3, 3.25, 3.5, 3.75, 4].map(at);
    // The opening throw drops well below the resting hand and comes back up to the
    // release, the way any other throw swings.
    expect(Math.min(...opening.map(position => position.y))).toBeLessThan(rest.y - 0.3);
    expect(opening.at(-1)!.y).toBeGreaterThan(1.2);
  });

  it("maps 2 stage 720 to the two-stage turn", () => {
    setPropType("club");
    for (const line of ["3 club 2 stage 720", "3 two-stage 720", "3 staged 720"]) {
      const { schedule } = buildRoutineScript(`3 club\n3 club\n${line}\n3 club\n3 club\nstop`);
      expect(schedule.turns?.[0].id, line).toBe("3b-3up-staged-720");
    }
  });

  it("places a two-stage turn on the last line, when there is nothing to splice it into", () => {
    setPropType("club");
    // A 9-club cascade holds each club in the air longer than the line has throws,
    // which used to leave the turn's splice with no throw to hand a flight back to.
    for (const [count, turn] of [[9, "2 stage 720"], [3, "2 stage 720"], [7, "staged 720"]] as const) {
      const { schedule, regions } = buildRoutineScript(`${count} club\n${turn}`);
      const move = schedule.turns?.[0];
      expect(move?.id, `${count} club / ${turn}`).toBe(`${count}b-${count}up-staged-720`);
      expect(move?.staged, `${count} club / ${turn}`).toBe(true);
      // Two stages of rotation, so the second window holds the props it is not turning with.
      expect(move?.windows.length).toBe(2);
      expect(move!.windows[1].airborne).toBeLessThan(count);
      // The turn owns its own region after the cascade, and the routine still ends.
      expect(regions.at(-1)!.startBeat).toBeCloseTo(move!.launchStartBeat, 5);
      const balls = new Set(schedule.events.filter(e => Number.isFinite(e.catchBeat)).map(e => e.ballId));
      expect(balls.size, `${count} club / ${turn}`).toBe(count);
    }
  }, 30000);

  it("repeats the pattern in force for a look-only line", () => {
    setPropType("club");
    const script = "7 club\nflats\nsingles\ndoubles\ntrebles\nstop";
    const { schedule, regions } = buildRoutineScript(script);
    // Five sections: the line itself and four repeats of it.
    const lines = [0, 1, 2, 3, 4].map(lineIndex => regions.find(region => region.lineIndex === lineIndex)!);
    expect(lines.map(region => region.spin)).toEqual([undefined, 0, 1, 2, 3]);
    for (const region of lines) {
      const throws = schedule.events.filter(event =>
        event.value > 2 && event.beat >= region.startBeat && event.beat < region.endBeat);
      expect(throws.length).toBe(14);
      expect(throws.every(event => event.value === 7)).toBe(true);
    }
  });

  it("opens from held props and collects without start or stop", () => {
    setPropType("club");
    const { schedule, totalBeats } = buildRoutineScript("3 club\n3 club\n");
    const holds = [...schedule.eventsByBall.values()].map(events => events[0]).filter(event => event.beat === 0);
    expect(holds).toHaveLength(3);
    // The routine ends: totalBeats is the last catch, not an endless horizon.
    expect(totalBeats).toBeLessThan(60);
  });

  it("returns to the base cascade on a normal line of its own", () => {
    setPropType("club");
    // The look-only rule repeats the pattern in force; "normal" is the exception and
    // means ordinary juggling again, so this routine ends on a 5-club cascade rather
    // than a second run of the synchronous pattern.
    const { schedule, regions } = buildRoutineScript("club\n5\n(6x,4)*\nnormal\nstop");
    const normal = regions.find(region => region.lineIndex === 3)!;
    const throws = schedule.events.filter(event =>
      !event.openingHold && event.beat >= normal.startBeat && event.beat < normal.endBeat);
    expect(throws.map(event => event.value)).toEqual(Array(10).fill(5));
    expect(throws.every(event => !event.synchronous)).toBe(true);
    // The synchronous line before it is still the synchronous pattern.
    const sync = regions.find(region => region.lineIndex === 2)!;
    expect(schedule.events.some(event =>
      event.synchronous && event.beat >= sync.startBeat && event.beat < sync.endBeat)).toBe(true);
  });

  it("reads the up-count with a hyphen, a space or neither", () => {
    setPropType("club");
    for (const line of ["3-up 360", "3 up 360", "3up 360"]) {
      const { schedule } = buildRoutineScript(`5 club\nflats\n${line}\nnormal`);
      expect(schedule.turns?.[0].id, line).toBe("5b-3up-360");
    }
  });

  it("reads n-relative up-counts from the preceding pattern", () => {
    setPropType("club");
    for (const [pattern, line, id] of [
      ["5", "n-2 up 360", "5b-3up-360"],
      ["5", "n - 2 up 180", "5b-3up-180"],
      ["7", "n up 360", "7b-7up-360"],
    ]) {
      const { schedule } = buildRoutineScript(`${pattern} club\n${line}\nnormal`);
      expect(schedule.turns?.[0].id, line).toBe(id);
    }
  }, 30000);

  it("throws the held props first after an x-up turn", () => {
    setPropType("club");
    const { schedule } = buildRoutineScript("5 club\nbackcrosses\n3 up 360\nnormal");
    const move = scheduledTurns(schedule)[0];
    const held = new Set([...schedule.eventsByBall.entries()]
      .filter(([, events]) => events.some(event =>
        isHoldEvent(event) && event.beat > 0 && event.catchBeat !== Infinity))
      .map(([ballId]) => ballId));
    expect(held.size).toBe(2);
    const resumed = schedule.events
      .filter(event => !isHoldEvent(event) && throwReleaseBeat(event) >= move.resumeBeat - 0.01)
      .sort((a, b) => throwReleaseBeat(a) - throwReleaseBeat(b))
      .slice(0, 2);
    // The two clubs held through the turn come straight back out.
    expect(resumed.map(event => held.has(event.ballId))).toEqual([true, true]);
  });

  it("repeats a line with a trailing x3 or 3x", () => {
    setPropType("club");
    // Either spelling, attached or spaced, repeats the line: a repeated pattern line
    // is that many sections.
    for (const line of ["5 club x3", "5 club 3x", "5 club x 3", "5 club 3 x", "5 club X3"]) {
      expect(buildRoutineScript(`start\n${line}\nstop`).lineCount, line).toBe(3);
    }
    // A repeated look repeats the pattern in force, exactly as writing it out would.
    expect(buildRoutineScript("start\n5 club\nflats x2\nstop").lineCount).toBe(3);
    // A repeated turn line is a run of turns: this is ten 5-up 360s in a row.
    expect(buildRoutineScript("start\n5 club\n360 x10\nstop").schedule.turns).toHaveLength(10);
    expect(() => buildRoutineScript("start\nx3\nstop")).toThrow("Repeat needs a line to repeat");
    expect(() => buildRoutineScript("start\n360 x0\nstop")).toThrow("Repeat count must be 1 to 99");
    expect(() => buildRoutineScript("start\n360 x100\nstop")).toThrow("Repeat count must be 1 to 99");
    // Async crossing notation like 5x or 5x1 is not hijacked as a repeat suffix.
    expect(() => buildRoutineScript("start\n5\n5x\nstop")).toThrow("Crossing 'x' notation");
    expect(() => buildRoutineScript("start\n5\n5x1\nstop")).toThrow("Crossing 'x' notation");
  }, 60000);

  it("parses longer siteswaps containing 180, 360, or 720 as patterns rather than turns", () => {
    for (const source of ["720225", "360225", "180225"]) {
      const result = buildRoutineScript(`3\n${source}\n3`);
      expect(result.lineCount, source).toBe(3);
      expect(result.schedule.turns ?? [], source).toHaveLength(0);
    }
  });

  it("ignores # and // comments on their own lines or inline", () => {
    const result = buildRoutineScript("# 3-ball warmup\n3 // cascade\n441 # quick pass\n// end");
    expect(result.lineCount).toBe(2);
    expect(result.regions[0].lineIndex).toBe(1);
    expect(result.regions.at(-1)!.lineIndex).toBe(2);
  });

  it("identifies the failing line index for every routine error kind", () => {
    const check = (script: string, expected: number[]) => {
      let message = "";
      try { buildRoutineScript(script); } catch (e) { message = (e as Error).message; }
      expect(message).not.toBe("");
      expect(routineErrorLineIndices(script, message), message).toEqual(expected);
    };
    check("3\n[33]\n3", [1]);
    check("3\n3 club zero spins\n3", [1]);
    check("3\ncamera bogus\n3", [1]);
    check("3\nlocation atlantis\n3", [1]);
    check("3\n360 x0\n3", [1]);
    check("360\n3", [0]);
    check("3\n32\n3", [1]);
  });

  it("scales the catches with the prop count", () => {
    const { schedule, regions } = buildRoutineScript("start\n3 ball\n3 ball 360\n3 ball normal\nstop");
    const lines = regions.filter((_, index) => index !== 1 && index !== 3);
    expect(lines.map(region => regionThrows(schedule, region).length)).toEqual([6, 6]);
  });

  it("reads a named shower or half shower as its two-throw siteswap", () => {
    // The catalogue names these shapes and the routine reads them the same way: an
    // N-object shower is (2N-1) then 1, and its half shower is (2N-3) then 3.
    for (const [line, source] of [
      ["5 ball shower", "91"],
      ["4 ball shower", "71"],
      ["6 ball shower", "b1"],
      ["5 ball half shower", "73"],
      ["4 ball half shower", "53"],
      ["6 ball half shower", "93"],
    ]) {
      expect(buildRoutineScript(`start\n${line}\nstop`).pattern.source, line).toBe(source);
    }
    // The taller throw is the right hand's unless the line sends it left, which
    // writes the lower value first so the beats' own hands put it in the left.
    expect(buildRoutineScript("start\n5 ball shower left\nstop").pattern.source).toBe("19");
    expect(buildRoutineScript("start\n5 ball half shower left\nstop").pattern.source).toBe("37");
    // The words stand alone too, taking the object count the routine has in force.
    const valuesIn = (built: ReturnType<typeof buildRoutineScript>) => {
      const region = built.regions.find(candidate => candidate.lineIndex === 2)!;
      return built.schedule.events
        .filter(event => event.beat >= region.startBeat && event.beat < region.endBeat)
        .map(event => event.value);
    };
    expect(valuesIn(buildRoutineScript("start\n5 club\nshower\nstop")))
      .toEqual(valuesIn(buildRoutineScript("start\n5 club\n5 ball shower\nstop")));
  });

  it("writes the tall throw first, and the low throw first when the line is left-handed", () => {
    // Writing the tall value first is what makes the right hand throw it: the pattern
    // box cold-starts a pattern from held props with its opening throw in the right
    // hand, so 91 is the right-handed shower and 19 the mirror where the left hand
    // makes the tall throw.
    const values = (line: string) => buildRoutineScript(`start\n${line}\nstop`).pattern.values;
    expect(values("5 ball shower")).toEqual([9, 1]);
    expect(values("5 ball shower left")).toEqual([1, 9]);
    expect(values("5 ball half shower")).toEqual([7, 3]);
    expect(values("5 ball half shower left")).toEqual([3, 7]);
  });

  it("starts a named round pattern on the right hand, so the hand it names throws the tall throw", () => {
    // A line follows the pattern box's rule: its first throw is the right hand's, so
    // the tall throw written first is the right hand's and the left-handed mirror,
    // which writes the low throw first, puts the tall throw in the left hand. The
    // builder pays for that with a longer bridge where the shortest one would land
    // the line on the wrong hand.
    const tallHand = (line: string, tall: number, ballCount: number, lineIndex = 3) => {
      const built = buildRoutineScript(`start\nball\n${ballCount}\n${line}\nstop`);
      const region = built.regions.find(candidate => candidate.lineIndex === lineIndex)!;
      return built.schedule.events.find(event =>
        event.value === tall && event.beat >= region.startBeat && event.beat < region.endBeat)!.sourceHand;
    };
    expect(tallHand("5 ball shower", 9, 5)).toBe("right");
    expect(tallHand("5 ball shower left", 9, 5)).toBe("left");
    expect(tallHand("5 ball half shower", 7, 5)).toBe("right");
    expect(tallHand("5 ball half shower left", 7, 5)).toBe("left");
    expect(tallHand("7 ball shower", 13, 7)).toBe("right");
    expect(tallHand("4 ball half shower", 5, 4)).toBe("right");
    // A routine that also carries a synchronous line is built by the mixed builder,
    // which pins a line's first throw to the right hand the same way.
    expect(tallHand("5 ball shower\n(6x,4)*", 9, 5)).toBe("right");
  });

  it("turns on a two-throw round pattern and hands back into it", () => {
    // A turn eats some of the following line's throws, so that line's block is not a
    // whole number of cycles and leaves the pattern rotated. The next connection has
    // to start from the rotated state: it used to start from the pattern's own phase,
    // which put two props on one beat, so `73 / 360 / 73` would not build at all.
    for (const line of ["5 ball half shower", "73", "5 ball shower", "91"]) {
      const built = buildRoutineScript(`start\nball\n5\n${line}\n3 up 360\n${line}\n5\nstop`);
      expect(built.schedule.turns, line).toHaveLength(1);
      expect(built.totalBeats, line).toBeGreaterThan(0);
      for (const competence of [1, 0.95]) {
        for (const event of built.schedule.events) {
          event.competence = competence;
          event.patternBallCount = built.schedule.ballCount;
        }
        for (const region of built.regions) {
          const end = Number.isFinite(region.endBeat) ? region.endBeat : built.totalBeats;
          expect(findFlightCollision(built.schedule, region.startBeat, end, 60 / region.tempo, false),
            `${line} line ${region.lineIndex} at ${competence}`).toBeUndefined();
        }
      }
    }
  });

  it("keeps a shower on its own side through a turn, unless a line names the other hand", () => {
    // A shower line that names no hand keeps the side of the shower before it: a
    // turn used to bring "5 club shower" back out as a left-handed shower.
    setPropType("club");
    for (const [script, tallHand] of [
      ["5 club shower\n5 up 360\n5 club shower", "right"],
      ["5 club shower\n3 up 360\n5 club shower", "right"],
      ["5 club shower left\n5 up 360\n5 club shower", "left"],
      ["7 club half shower\n5 up 360\n7 club half shower", "right"],
      ["5 club shower\n5 club shower left", "left"],
      ["5 club shower left\n5 club shower right", "right"],
    ] as const) {
      const built = buildRoutineScript(script);
      const lastLine = Math.max(...built.regions.map(region => region.lineIndex));
      const region = built.regions.find(candidate => candidate.lineIndex === lastLine)!;
      // The shower's own tall throw: 9 for five clubs, b for the seven-club half shower.
      const tall = script.startsWith("7") ? 11 : 9;
      const own = regionThrows(built.schedule, region)
        .filter(event => event.beat >= region.startBeat + 2 && event.value === tall);
      expect(own.length, script).toBeGreaterThan(2);
      expect(own.every(event => event.sourceHand === tallHand), script).toBe(true);
      expectClean(built, script);
    }
  }, 60000);

  it("reads a three-ball half shower as the cascade with one hand over the top", () => {
    // At three objects the half shower's two heights meet at 3, so it is 33 with the
    // tall hand's throws on the outside column and the other hand's underneath.
    for (const [line, overHand] of [["3 ball half shower", "right"], ["3 ball half shower left", "left"]] as const) {
      for (const prop of ["ball", "club"] as const) {
        setPropType(prop);
        const built = buildRoutineScript(`start\n3 ${prop}\n3\n${line}\n3\nstop`);
        const region = built.regions.find(candidate => candidate.lineIndex === 3)!;
        const own = regionThrows(built.schedule, region).filter(event => event.beat >= region.startBeat + 2);
        expect(own.length, line).toBeGreaterThan(3);
        expect(own.every(event => event.value === 3), line).toBe(true);
        expect(own.every(event => (event.sourceHand === overHand) === (event.outside === true)), line).toBe(true);
        expectClean(built, `${prop} ${line}`);
      }
    }
    expect(() => buildRoutineScript("start\n2 ball half shower\nstop"))
      .toThrow("a half shower needs at least three objects");
  });

  /** Every line of a routine flies clean at perfect throws and at the app's 95%. */
  const expectClean = (built: ReturnType<typeof buildRoutineScript>, label: string) => {
    for (const competence of [1, 0.95]) {
      for (const event of built.schedule.events) {
        event.competence = competence;
        event.patternBallCount = built.schedule.ballCount;
      }
      for (const region of built.regions) {
        const end = Number.isFinite(region.endBeat) ? region.endBeat : built.totalBeats;
        expect(findFlightCollision(built.schedule, region.startBeat, end, 60 / region.tempo, false),
          `${label} line ${region.lineIndex} at ${competence}`).toBeUndefined();
      }
    }
  };

  it("throws a full-up turn as the tall hand's raised throws, then carries the shower on", () => {
    // 5 club shower / 5 up 360 / 5 club shower: the right hand throws five 11s, the left
    // passing its 1s across between them, the juggler spins empty-handed, and the shower
    // carries on from the right. A left-handed shower does the same from the left.
    setPropType("club");
    for (const [line, ballCount] of [
      ["5 club shower", 5], ["5 club shower left", 5], ["7 club shower", 7],
    ] as const) {
      const script = `${line}\n${ballCount} up 360\n${line}`;
      const built = buildRoutineScript(script);
      const [move] = scheduledTurns(built.schedule);
      expect(move, script).toBeDefined();
      const tallHand: Hand = line.endsWith("left") ? "left" : "right";
      const tall = ballCount * 2 - 1;
      const setUp = throws(built.schedule)
        .filter(event => event.beat >= move.launchStartBeat - 1e-6 && event.beat < move.spinStartBeat && !isHoldEvent(event) && event.value !== 2);
      const ups = setUp.filter(event => event.value > tall);
      expect(ups, script).toHaveLength(ballCount);
      expect(ups.every(event => event.sourceHand === tallHand && event.value % 2 === 1), script).toBe(true);
      expect(setUp.filter(event => event.sourceHand !== tallHand).every(event => event.value === 1), script).toBe(true);
      // Every prop is in the air through the spin.
      const middle = (move.spinStartBeat + move.spinEndBeat) / 2;
      const airborne = [...built.schedule.eventsByBall.values()].filter(events => {
        const event = eventAtBeat(events, middle);
        return event !== undefined && !isHoldEvent(event) && middle > throwReleaseBeat(event) && middle < throwContactBeat(event);
      });
      expect(airborne, script).toHaveLength(ballCount);
      expectClean(built, script);
    }
  }, 60000);

  it("throws a turn's ups from the shower's tall hand, higher, while the other hand feeds it", () => {
    // A turn out of a shower is thrown the way a juggler throws it: the shower carries
    // on, then the hand that throws the shower's tall throws sends every up, each a
    // little higher than its shower throw and crossing as those do, while the other
    // hand keeps passing it the shower's own low throw. With the ups in the air the
    // juggler spins holding one prop in each hand, and the next line starts after.
    for (const [prop, line, turn, ballCount] of [
      ["club", "7 club half shower", "5 up 360", 7],
      ["club", "7 club shower", "5 up 360", 7],
      ["club", "7 club half shower left", "5 up 360", 7],
      ["ball", "3 ball shower", "1 up 360", 3],
      ["club", "5 club half shower", "3 up 360", 5],
    ] as const) {
      setPropType(prop);
      const built = buildRoutineScript(`start\n${line}\n${turn}\nnormal\nstop`);
      const label = `${line} / ${turn}`;
      const [move] = scheduledTurns(built.schedule);
      expect(move, label).toBeDefined();
      expect(move.up, label).toBe(ballCount - 2);
      const shower = built.regions[0];
      const tallHand: Hand = line.endsWith("left") ? "left" : "right";
      const showerValue = (hand: Hand) => Math.max(...throws(built.schedule)
        .filter(event => event.beat >= shower.startBeat + 4 && event.beat < shower.endBeat && event.sourceHand === hand)
        .map(event => event.value));
      const tall = showerValue(tallHand);
      const low = Math.min(...throws(built.schedule)
        .filter(event => event.beat >= shower.startBeat + 4 && event.beat < shower.endBeat && event.sourceHand !== tallHand)
        .map(event => event.value));
      // Up to the spin: the tall hand throws its shower throw, then the ups, all higher
      // and odd like it; the other hand throws only the shower's low throw.
      const setUp = throws(built.schedule)
        .filter(event => event.beat >= move.launchStartBeat - 1e-6 && event.beat < move.spinStartBeat && !isHoldEvent(event) && event.value !== 2);
      const ups = setUp.filter(event => event.sourceHand === tallHand && event.value > tall);
      expect(ups, label).toHaveLength(ballCount - 2);
      expect(ups.every(event => event.value % 2 === tall % 2), label).toBe(true);
      expect(setUp.filter(event => event.sourceHand === tallHand).every(event => event.value >= tall), label).toBe(true);
      expect(setUp.filter(event => event.sourceHand !== tallHand).every(event => event.value === low), label).toBe(true);
      // Through the spin: one prop in each hand and the rest in the air.
      const middle = (move.spinStartBeat + move.spinEndBeat) / 2;
      const airborne = [...built.schedule.eventsByBall.values()].filter(events => {
        const event = eventAtBeat(events, middle);
        return event !== undefined && !isHoldEvent(event) && middle > throwReleaseBeat(event) && middle < throwContactBeat(event);
      });
      expect(airborne, label).toHaveLength(ballCount - 2);
      const inHand = [...built.schedule.eventsByBall.values()]
        .map(events => eventAtBeat(events, middle))
        .filter((event): event is ThrowEvent => event !== undefined && !airborne.some(events => events.includes(event)))
        .map(event => isHoldEvent(event) || middle <= throwReleaseBeat(event) ? event.sourceHand : event.destinationHand);
      expect(inHand.sort(), label).toEqual(["left", "right"]);
      expectClean(built, label);
    }
  }, 120000);

  it("throws a full-up shower turn with the transition's throws crossing where it can", () => {
    // The rule for a shower turn is that every throw in the transition crosses, because a
    // shower's own throws all cross: a prop that comes back to the hand that threw it (an
    // even value) reads as a cascade. The search ranks that first (see showerTurnBridges),
    // and it is what a full-up turn leaves: 5 club shower / 5 up 360 / 5 club shower used
    // to be 10 9 10 11 12, three of the five ups self-throws. The hand-back still needs two
    // even ups here - the app's own state join can only take the shower back with them, or
    // with the shower coming out on the other side, which the side test forbids - so this
    // pins the compromise: the ups are all above the cascade and no more than two of them
    // come back to the hand that threw them.
    setPropType("club");
    const built = buildRoutineScript("5 club shower\n5 up 360\n5 club shower");
    const turn = built.regions.find(region => region.lineIndex === 1)!;
    const [move] = scheduledTurns(built.schedule);
    const ups = throws(built.schedule)
      .filter(event => event.beat >= turn.startBeat && event.beat < move.spinStartBeat && event.value > 2);
    expect(ups.length, "five ups").toBe(built.schedule.ballCount);
    expect(ups.every(event => event.value > built.schedule.ballCount), "higher than the cascade").toBe(true);
    expect(ups.filter(event => event.value % 2 === 0).length, "ups to the same hand").toBeLessThanOrEqual(2);
    expectClean(built, "5 club shower / 5 up 360 / 5 club shower");
  }, 120000);

  it("tries another legal bridge when the first one collides", () => {
    // Out of a seven-ball half shower the first bridge into (8,6) is the ladder
    // 4 5 6 7 8, whose 5 and 6 cross in flight. Another bridge of the same kind flies
    // clean, and the routine uses it.
    for (const script of ["7 ball\nb3\n(8,6)", "7 ball\nb3\n95", "7 club\n867\nd1"]) {
      setPropType(script.includes("club") ? "club" : "ball");
      expectClean(buildRoutineScript(`start\n${script}\nstop`), script);
    }
  }, 120000);
});

