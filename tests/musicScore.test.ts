import { describe, expect, it } from "vitest";
import { buildMusicScore, musicTempo, MUSIC_THEME_IDS, type MusicNote } from "../src/audio/musicScore";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { secondsAtBeat } from "../src/export/frameTimeline";

function routine(script = "3 ball\n423\n441\n531\n3") {
  const built = buildRoutineScript(script);
  const regions = built.regions.map(r => ({ startBeat: r.startBeat, endBeat: Math.min(r.endBeat, built.totalBeats), secondsPerBeat: 60 / r.tempo }))
    .filter(r => r.endBeat > r.startBeat);
  return { schedule: built.schedule, regions, total: secondsAtBeat(regions.at(-1)!.endBeat, regions) };
}

const voices = (score: MusicNote[]) => new Set(score.map(note => note.voice));

describe("routine music score", () => {
  it.each(MUSIC_THEME_IDS)("%s is repeatable, on the routine's own clock, and ends inside the routine", theme => {
    const { schedule, regions, total } = routine();
    const score = buildMusicScore(schedule, regions, theme);
    expect(score.length).toBeGreaterThan(80);
    expect(score).toEqual(buildMusicScore(schedule, regions, theme));
    for (const note of score) {
      expect(note.time).toBeCloseTo(secondsAtBeat(note.beat, regions), 9);
      expect(note.duration).toBeGreaterThan(0);
      expect(note.time + note.duration).toBeLessThanOrEqual(total + 1e-9);
      expect(note.velocity).toBeGreaterThan(0);
      expect(note.velocity).toBeLessThanOrEqual(1);
    }
  });

  it("locks the tempo to the main pattern's throws: one, two or four to the beat", () => {
    const clubs = routine("5 club\n5\n645\n744\n753\nnormal");
    // Five clubs at 220 throws a minute: two throws to each beat (110 BPM).
    for (const theme of MUSIC_THEME_IDS) expect(musicTempo(theme, clubs.regions)).toBeCloseTo(110, 6);
  });

  it("keeps one steady bar grid across lines without jarring off-grid breaks", () => {
    const { schedule, regions } = routine("5 club\n5\n645\n744\n753\nnormal");
    const score = buildMusicScore(schedule, regions, "impact", "GROOVE");
    const step = 60 / musicTempo("impact", regions) / 4;
    const snares = score.filter(note => note.voice === "snare");
    expect(snares.length).toBeGreaterThan(10);
    // Snare backbeats sit within a natural pocket (±15 ms) of the 16th/32nd grid.
    for (const snare of snares) {
      const halfSteps = (snare.time - snares[0].time) / (step / 2);
      expect(Math.abs(halfSteps - Math.round(halfSteps))).toBeLessThan(0.25);
    }
  });

  it.each(MUSIC_THEME_IDS)("%s starts with 4 beats of hi-hat only, then rolls drums in", theme => {
    const { schedule, regions } = routine("5 club\n5\n645\n744\n753\n7562\n97531\nnormal");
    const score = buildMusicScore(schedule, regions, theme);
    const barSeconds = (60 / musicTempo(theme, regions)) * 4;
    const firstBar = score.filter(note => note.time < barSeconds - 0.05);
    expect(firstBar.length).toBeGreaterThanOrEqual(4);
    expect(firstBar.every(note => note.voice === "hat" || note.voice === "open-hat")).toBe(true);
    // Right after the first 4 beats, kicks/snares roll in.
    const secondBar = score.filter(note => note.time >= barSeconds - 0.02 && note.time < barSeconds * 2);
    expect(secondBar.some(note => note.voice === "kick" || note.voice === "snare")).toBe(true);
    expect(score.some(note => note.voice === "riser" as string)).toBe(false);
    expect(score.some(note => note.voice === "ride")).toBe(true);
  });

  it.each(MUSIC_THEME_IDS)("%s makes each manual section sound different, with no kick beat in the intro", theme => {
    const { schedule, regions } = routine();
    const phases = ["INTRO", "BUILD", "GROOVE", "LEAD", "CLIMAX"] as const;
    const arrangements = phases.map(phase => buildMusicScore(schedule, regions, theme, phase));
    expect(new Set(arrangements.map(score => JSON.stringify(score))).size).toBe(phases.length);
    const intro = arrangements[0];
    const finalHit = intro.at(-1)!.time;
    expect(intro.some(note => note.voice === "kick" && note.time < finalHit - 1e-9)).toBe(false);
    const climaxVoices = voices(arrangements[4]);
    for (const voice of ["kick", "snare", "crash", "ride"] as const) {
      expect(climaxVoices.has(voice), voice).toBe(true);
    }
  });

  it.each(MUSIC_THEME_IDS)("%s keeps the beat going through a turn, fills the beat before the catch and crashes on it", theme => {
    const { schedule, regions } = routine("5 club\n5\n5 360\n5\nnormal");
    const score = buildMusicScore(schedule, regions, theme);
    const turn = schedule.turns![0];
    const start = secondsAtBeat(turn.launchStartBeat, regions);
    const end = secondsAtBeat(turn.resumeBeat, regions);
    const beat = 60 / musicTempo(theme, regions);
    const between = (from: number, to: number) => score.filter(note => note.time >= from - 1e-9 && note.time < to - 1e-9);
    // Up to the last beat the turn has the ordinary beat: timekeeping on hats or ride, and no
    // denser than the same stretch of time before the turn (no drum solo).
    const body = between(start, end - beat);
    const before = between(start - (end - beat - start), start);
    expect(body.some(note => note.voice === "hat" || note.voice === "ride" || note.voice === "open-hat")).toBe(true);
    expect(body.some(note => note.voice === "kick")).toBe(true);
    expect(body.length).toBeLessThanOrEqual(before.length * 1.3 + 2);
    expect(score.some(note => note.voice === "cymbal-swell" as string)).toBe(false);
    // The last beat is a fill on snare or toms.
    const fill = between(end - beat, end);
    expect(fill.some(note => note.voice === "snare" || note.voice.startsWith("tom-"))).toBe(true);
    // The catch gets a crash and kick on the music's grid, at most an eighth of a beat off.
    const onCatch = (voice: string) => score.some(note => note.voice === voice && Math.abs(note.time - end) <= beat / 8 + 1e-9);
    expect(onCatch("crash")).toBe(true);
    expect(onCatch("kick")).toBe(true);
    // One cymbal for the catch: no other crash, choke or splash in the beat after it.
    const cymbals = score.filter(note => ["crash", "crash-choke", "splash"].includes(note.voice)
      && note.time > end - beat / 2 && note.time < end + beat);
    expect(new Set(cymbals.map(note => note.time.toFixed(6))).size).toBe(1);
  });

  it.each(MUSIC_THEME_IDS)("%s ends on an acoustic drum finale rung out to the routine's last frame", theme => {
    const { schedule, regions, total } = routine();
    const score = buildMusicScore(schedule, regions, theme);
    const last = score.at(-1)!;
    const final = score.filter(note => Math.abs(note.time - last.time) < 1e-9);
    expect(final.length).toBeGreaterThanOrEqual(3);
    expect(final.some(note => note.voice === "crash")).toBe(true);
    expect(final.some(note => note.voice === "kick")).toBe(true);
    expect(total - last.time).toBeGreaterThan(0.8);
    for (const note of final) expect(note.time + note.duration).toBeCloseTo(total, 9);
  });

  it("copes with empty, tiny and open-ended timelines", () => {
    const { schedule } = routine();
    expect(buildMusicScore(schedule, [], "impact")).toEqual([]);
    const tiny = buildMusicScore(schedule, [{ startBeat: 0, endBeat: 0.01, secondsPerBeat: 0.3 }], "impact");
    expect(tiny.every(note => Number.isFinite(note.duration) && note.duration > 0)).toBe(true);
    const open = buildMusicScore(schedule, [{ startBeat: 0, endBeat: 1200, secondsPerBeat: 60 / 130 }], "impact", "AUTO", false);
    const end = 1200 * 60 / 130;
    expect(open.some(note => note.voice === "kick" && note.time > end - 5)).toBe(true);
  });
});
