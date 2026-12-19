import type { Schedule } from "../core/types";
import { secondsAtBeat, type FrameRegion } from "../export/frameTimeline";
import type { DrumKind } from "./musicSamples";

export const MUSIC_THEME_IDS = ["impact"] as const;
export type MusicTheme = (typeof MUSIC_THEME_IDS)[number];
export const MUSIC_THEME_LABELS: Record<MusicTheme, string> = {
  impact: "Drums",
};
export function isMusicTheme(value: string | null): value is MusicTheme {
  return MUSIC_THEME_IDS.includes(value as MusicTheme);
}

export type MusicPhase = "AUTO" | "INTRO" | "BUILD" | "GROOVE" | "LEAD" | "CLIMAX";
type Energy = Exclude<MusicPhase, "AUTO">;
const LEVEL: Record<Energy, number> = { INTRO: 0, BUILD: 1, GROOVE: 2, LEAD: 3, CLIMAX: 4 };

export type MusicVoice = DrumKind;

export type MusicNote = {
  /** The routine beat the note starts on. */
  beat: number;
  /** Seconds from the start of the routine: always `secondsAtBeat(beat)`. */
  time: number;
  /** How long the note sounds, in seconds; a one-shot drum rings out within it. */
  duration: number;
  voice: MusicVoice;
  /** MIDI pitches; empty for drums. */
  notes: number[];
  velocity: number;
  /** The routine line the note falls in. */
  section: number;
  /** -1 left to 1 right. */
  pan?: number;
  /** Which round-robin / velocity take of a drum. */
  take?: number;
  /** Subtle per-hit pitch variation in cents so repeated strokes never machine-gun. */
  detune?: number;
};

/** Low hits cleared right on a major drop or turn return so the transient hits clean. */
const LOW_HITS: ReadonlySet<MusicVoice> = new Set(["kick"]);
/** The beat's own cymbals, which give way from a 16th before a turn's catch crash to a beat after it. */
const CYMBALS: ReadonlySet<MusicVoice> = new Set(["crash", "crash-choke", "splash"]);

/** Consistent stereo drum-kit staging (audience perspective). */
const KIT_PAN: Partial<Record<MusicVoice, number>> = {
  "snare": -0.04,
  "snare-ghost": -0.05,
  "hat": 0.26,
  "hat-pedal": 0.26,
  "open-hat": 0.26,
  "splash": 0.16,
  "ride": -0.28,
  "tom-hi": -0.22,
  "tom-mid": 0.04,
  "tom-floor": 0.34,
};

/**
 * Home tempo for the drumming preset (~96 BPM half-time
 * rock/hip-hop pocket).
 */
export const MUSIC_TEMPO_TARGET: Record<MusicTheme, number> = { impact: 96 };

function mainRegion(regions: readonly FrameRegion[]): FrameRegion | undefined {
  const time = new Map<number, number>();
  for (const region of regions) {
    const key = Math.round(600 / region.secondsPerBeat);
    time.set(key, (time.get(key) ?? 0) + (region.endBeat - region.startBeat) * region.secondsPerBeat);
  }
  let best: number | undefined;
  for (const [key, seconds] of time) if (best === undefined || seconds > time.get(best)!) best = key;
  return regions.find(region => Math.round(600 / region.secondsPerBeat) === best);
}

export function musicTempo(theme: MusicTheme, regions: readonly FrameRegion[]): number {
  const target = MUSIC_TEMPO_TARGET[theme];
  const main = mainRegion(regions);
  if (!main || !(main.secondsPerBeat > 0)) return target;
  const juggling = 60 / main.secondsPerBeat;
  const nearest = [1, 1 / 2, 1 / 4, 2].map(ratio => juggling * ratio)
    .reduce((best, tempo) => Math.abs(Math.log(tempo / target)) < Math.abs(Math.log(best / target)) ? tempo : best);
  return Math.abs(Math.log(nearest / target)) < Math.log(1.32) ? nearest : target;
}

/** A repeatable 0-1 value from its inputs: the score's only source of variation. */
function hash(...values: number[]): number {
  let value = 0x9e3779b9;
  for (const v of values) {
    value = Math.imul(value ^ (Math.round(v * 1000) | 0), 0x45d9f3b);
    value ^= value >>> 16;
  }
  return (value >>> 0) / 4294967296;
}

function beatAtSeconds(seconds: number, regions: readonly FrameRegion[]): number {
  let elapsed = 0;
  for (const region of regions) {
    const span = (region.endBeat - region.startBeat) * region.secondsPerBeat;
    if (seconds <= elapsed + span) return region.startBeat + (seconds - elapsed) / region.secondsPerBeat;
    elapsed += span;
  }
  return regions.at(-1)?.endBeat ?? 0;
}

/** The open-ended session's song form: 1 bar (4 beats) hi-hat intro, 1 bar drum roll-in, then full groove. */
const LOOP_FORM: [Energy, number][] = [["INTRO", 1], ["BUILD", 1], ["GROOVE", 8], ["LEAD", 8], ["CLIMAX", 8]];

/**
 * Builds the deterministic acoustic drum score
 * in routine time. Uses multi-velocity articulations, laid-back snare pocket, flams, micro-detune,
 * rotating groove personalities, and 6 fill vocabularies so it feels like a live studio take.
 */
export function buildMusicScore(
  schedule: Schedule,
  regions: readonly FrameRegion[],
  theme: MusicTheme = "impact",
  phase: MusicPhase = "AUTO",
  ending = true,
): MusicNote[] {
  const lines = regions.filter(r => Number.isFinite(r.endBeat) && r.endBeat > r.startBeat && r.secondsPerBeat > 0);
  if (lines.length === 0) return [];
  const totalSeconds = secondsAtBeat(lines.at(-1)!.endBeat, lines);
  if (!(totalSeconds > 0)) return [];

  const bpm = musicTempo(theme, lines);
  const beatSeconds = 60 / bpm;
  const stepSeconds = beatSeconds / 4;
  const barSeconds = beatSeconds * 4;

  // Bar one aligns to a whole beat of the main juggling pattern.
  const main = mainRegion(lines)!;
  const anchorBeat = Math.min(Math.ceil(main.startBeat - 1e-9), main.endBeat);
  const anchor = secondsAtBeat(anchorBeat, lines);
  const origin = anchor - Math.floor(anchor / barSeconds + 1e-9) * barSeconds;
  const stepTime = (bar: number, step: number) => origin + (bar * 16 + step) * stepSeconds;
  const snapBar = (seconds: number) => origin + Math.round((seconds - origin) / barSeconds) * barSeconds;
  const lineStarts = lines.map(line => secondsAtBeat(line.startBeat, lines));
  const sectionAt = (seconds: number) => {
    let index = 0;
    while (index + 1 < lineStarts.length && lineStarts[index + 1] <= seconds + 1e-9) index++;
    return index;
  };

  // Leave room at the end for the final crash to ring out.
  const ring = Math.min(1.6, totalSeconds * 0.3);
  let endTime = totalSeconds;
  if (ending) {
    const lastBeat = Math.floor((totalSeconds - ring - origin) / beatSeconds + 1e-9);
    endTime = Math.max(0, origin + lastBeat * beatSeconds);
    if (endTime > totalSeconds - 0.2) endTime = Math.max(0, totalSeconds - ring);
  }

  // Energy breakpoints snapped to whole bar boundaries so the beat never stumbles mid-bar.
  const breakpoints: [number, Energy][] = [];
  let firstDrop: number | undefined;
  let climaxStart: number | undefined;
  if (phase !== "AUTO") {
    breakpoints.push([0, phase]);
  } else if (!ending) {
    let at = 0;
    for (let index = 0; stepTime(at, 0) < totalSeconds; index = index + 1 < LOOP_FORM.length ? index + 1 : 2) {
      const barTime = Math.max(0, stepTime(at, 0));
      breakpoints.push([barTime, LOOP_FORM[index][0]]);
      if (LOOP_FORM[index][0] === "GROOVE" && firstDrop === undefined && at > 0) firstDrop = barTime;
      if (LOOP_FORM[index][0] === "CLIMAX" && climaxStart === undefined) climaxStart = barTime;
      at += LOOP_FORM[index][1];
    }
  } else {
    const count = lines.length;
    const rawOpeningEnd = count > 1 ? lineStarts[1] : totalSeconds * 0.28;
    // First 4 beats (1 bar): pure hi-hat intro. Immediately after beat 4, drums roll in (BUILD).
    breakpoints.push([0, "INTRO"]);
    const buildAt = barSeconds;
    const dropAt = endTime > barSeconds * 3
      ? Math.max(barSeconds * 2, Math.min(endTime - barSeconds, snapBar(rawOpeningEnd)))
      : Math.min(endTime - barSeconds * 0.5, barSeconds);
    if (buildAt < dropAt - 1e-6) breakpoints.push([buildAt, "BUILD"]);
    firstDrop = dropAt;
    if (count === 1) {
      const leadAt = Math.max(dropAt + barSeconds, snapBar(totalSeconds * 0.55));
      climaxStart = Math.max(leadAt + barSeconds, snapBar(totalSeconds * 0.75));
      breakpoints.push([dropAt, "GROOVE"], [leadAt, "LEAD"], [climaxStart, "CLIMAX"]);
    } else if (count === 2) {
      climaxStart = Math.max(dropAt + barSeconds, snapBar(dropAt + (endTime - dropAt) * 0.55));
      breakpoints.push([dropAt, "GROOVE"], [climaxStart, "CLIMAX"]);
    } else {
      const middle = count - 2;
      let prevEnergy: Energy = "BUILD";
      for (let index = 1; index < count; index++) {
        const progress = (index - 1) / middle;
        const energy: Energy = index === count - 1 ? "CLIMAX" : progress < 0.34 ? "GROOVE" : progress < 0.67 ? "LEAD" : "CLIMAX";
        if (energy === prevEnergy) continue;
        const at = index === 1 ? dropAt : Math.max(dropAt, snapBar(lineStarts[index]));
        if (at < endTime - barSeconds * 0.5) {
          breakpoints.push([at, energy]);
          if (energy === "CLIMAX" && climaxStart === undefined) climaxStart = at;
          prevEnergy = energy;
        }
      }
    }
  }
  breakpoints.sort((a, b) => a[0] - b[0]);
  const energyAt = (seconds: number): number => {
    let energy: Energy = breakpoints[0][1];
    for (const [time, value] of breakpoints) if (time <= seconds + 1e-6) energy = value;
    return LEVEL[energy];
  };

  // Turns: the beat carries on through them, as a drummer would play under a performer. Only
  // the last beat before the catch changes, to one of the phrase-end fills, and the catch
  // itself gets a crash (see the accents below). The crash goes on the music's 16th nearest
  // the catch, at most an eighth of a beat away, so it stays on the beat grid.
  const turns = (schedule.turns ?? (schedule.fiveUp360 ? [schedule.fiveUp360] : []))
    .map(turn => {
      const end = secondsAtBeat(turn.resumeBeat, lines);
      return {
        start: secondsAtBeat(turn.launchStartBeat, lines),
        end,
        hit: origin + Math.round((end - origin) / stepSeconds) * stepSeconds,
      };
    })
    .filter(turn => turn.end > turn.start && turn.start < endTime && turn.hit < endTime - 0.2);
  const inTurn = (seconds: number) => turns.some(turn => seconds >= turn.start - 1e-9 && seconds < turn.end - 1e-9);

  const score: MusicNote[] = [];
  const add = (voice: MusicVoice, seconds: number, duration: number, velocity: number, extra: Partial<MusicNote> = {}) => {
    if (seconds < 0 || seconds >= totalSeconds - 1e-9 || !(velocity > 0)) return;
    const beat = beatAtSeconds(seconds, lines);
    const time = secondsAtBeat(beat, lines);
    score.push({
      beat, time, duration: Math.max(0.005, Math.min(duration, totalSeconds - time)), voice, notes: [],
      velocity: Math.min(1, velocity), section: sectionAt(time), ...extra,
    });
  };

  const firstBar = origin > 1e-9 ? -1 : 0;
  const lastBar = Math.ceil((endTime - origin) / barSeconds);
  const groove: MusicNote[] = [];

  for (let bar = firstBar; bar <= lastBar; bar++) {
    const phraseIndex = Math.floor(bar / 4);
    const phraseBar = ((bar % 4) + 4) % 4;
    const phraseEnd = phraseBar === 3;
    // Rotate through 4 distinct groove feels across phrases so the drums evolve naturally.
    const grooveStyle = ((phraseIndex % 4) + 4) % 4;
    // Rotate through 6 distinct fill vocabularies on phrase ends.
    const fillStyle = ((phraseIndex * 3 + Math.abs(bar)) % 6 + 6) % 6;

    for (let step = 0; step < 16; step++) {
      const start = stepTime(bar, step);
      if (start < -1e-9 || start >= endTime - 1e-9) continue;
      const level = energyAt(start);
      const vary = (salt: number) => hash(bar, step, salt);

      // Human micro-timing: subtle ±4 ms drift, with backbeat snares laid back ~5 ms for pocket.
      const humanize = step === 0 ? 0 : (vary(9) - 0.5) * 0.008;
      const snarePocket = (step === 4 || step === 12 || step === 8) ? 0.005 + (vary(13) - 0.5) * 0.003 : humanize;

      const push = (
        voice: MusicVoice,
        length: number,
        velocity: number,
        extra: Partial<MusicNote> = {},
        offset = humanize,
      ) => {
        const time = start + offset;
        if (time < 0) return;
        const detuneRange = voice === "kick" ? 10 : voice === "crash" || voice === "ride" || voice === "splash" ? 14 : 24;
        const detune = detuneRange > 0 ? Math.round((vary(voice.length * 17 + step) - 0.5) * 2 * detuneRange) : undefined;
        const pan = extra.pan ?? KIT_PAN[voice];
        groove.push({
          beat: 0, time, duration: length, voice, notes: [],
          velocity: Math.min(1, velocity * (0.91 + vary(voice.length + step * 3) * 0.16)),
          section: 0,
          ...(pan !== undefined ? { pan } : {}),
          ...(detune ? { detune } : {}),
          ...extra,
        });
      };

      // Helper for a genuine two-stick snare flam (soft grace note 24 ms before the main crack).
      const pushFlam = (velocity: number, take: number, offset = snarePocket) => {
        push("snare-ghost", 0.2, velocity * 0.48, { take: 1 + (bar % 2) }, offset - 0.024);
        push("snare", 0.42, velocity, { take }, offset);
      };

      // Accelerating snare/tom roll into the first drop.
      const roll = firstDrop !== undefined && start < firstDrop - 1e-6 && start >= firstDrop - 2 * beatSeconds - 1e-6;
      const rollProgress = roll ? 1 - (firstDrop! - start) / (2 * beatSeconds) : 0;
      // The last beat before a turn's catch plays a fill, as a phrase end does. A phrase-end
      // fill does not follow straight on, in the two beats after the catch.
      const turnFill = level >= 1 && !roll
        && turns.find(turn => start >= turn.hit - beatSeconds - 1e-6 && start < turn.hit - 1e-6);
      const fillStep = turnFill ? 12 + Math.round((start - (turnFill.hit - beatSeconds)) / stepSeconds) : step;
      const justCaught = turns.some(turn => start >= turn.hit - 1e-6 && start < turn.hit + 2 * beatSeconds - 1e-6);
      const fill = (phraseEnd && step >= 12 && level >= 2 && !roll && !justCaught) || !!turnFill;
      // Subtle 2-beat micro-turnaround at the end of bar 1 (steps 14–15) on alternating phrases.
      const microFill = phraseBar === 1 && step >= 14 && level >= 2 && !roll && (phraseIndex % 2 === 1);

      if (roll) {
        const vel = 0.36 + rollProgress * 0.62;
        const snareTake = rollProgress > 0.75 ? 5 : rollProgress > 0.4 ? 2 : 4;
        push("snare", 0.35, vel, { take: snareTake }, 0);
        if (rollProgress >= 0.45) {
          push("snare", 0.28, Math.min(1, vel * 0.88), { take: 1 + (step % 2) }, stepSeconds * 0.5);
        }
        if (step % 4 === 0) push("kick", 0.45, 0.72 + rollProgress * 0.25, { take: 1 }, 0);
        continue;
      }

      // --- INTRO (level 0): first 4 beats are pure hi-hat only; subtle ghosts enter after beat 4 ---
      if (level === 0) {
        const firstFourBeats = start < Math.max(0, origin) + barSeconds - 1e-6;
        if (firstFourBeats) {
          if (step % 2 === 0) {
            const accent = step % 4 === 0;
            const openLeadIn = step === 14;
            if (openLeadIn) {
              push("open-hat", 0.35, 0.58, { take: 1 });
            } else {
              push("hat", 0.16, accent ? 0.72 : 0.42, { take: accent ? 1 + ((step / 4) % 3) : 4 + (step % 2) });
            }
          }
          continue;
        }
        if (step % 2 === 0) {
          const accent = step % 4 === 0;
          push("hat", 0.16, accent ? 0.58 : 0.34, { take: accent ? 1 + (bar % 3) : 4 + (step % 2) });
        }
        if (step === 4 || step === 12) push("hat-pedal", 0.14, 0.42, { take: 1 });
        if (step === 7 || step === 15 || (phraseBar % 2 === 1 && step === 10)) {
          push("snare-ghost", 0.22, 0.36, { take: 1 + (step % 2) });
        }
        continue;
      }

      // --- 6 Distinct Drum Fills: phrase ends (bar 3, steps 12–15) and the beat before a turn's catch ---
      if (fill) {
        if (fillStyle === 0) {
          // Fill 0: Classic cascading tom run with snare flam entry + alternating L/R tom takes.
          if (fillStep === 12) pushFlam(0.92, 3, 0);
          else if (fillStep === 13) {
            push("tom-hi", 0.5, 0.86, { take: 1 });
            push("tom-hi", 0.45, 0.74, { take: 2 }, stepSeconds * 0.5);
          } else if (fillStep === 14) {
            push("tom-mid", 0.52, 0.88, { take: 1 });
            push("tom-mid", 0.48, 0.76, { take: 2 }, stepSeconds * 0.5);
          } else if (fillStep === 15) {
            push("tom-floor", 0.65, 0.94, { take: 1 });
            push("kick", 0.42, 0.88, { take: 2 }, stepSeconds * 0.5);
          }
        } else if (fillStyle === 1) {
          // Fill 1: linear kick-snare-tom 32nd-note burst.
          if (fillStep === 12) {
            push("snare", 0.36, 0.92, { take: 2 }, 0);
            push("snare", 0.32, 0.78, { take: 4 }, stepSeconds * 0.5);
          } else if (fillStep === 13) {
            push("kick", 0.4, 0.86, { take: 1 }, 0);
            push("kick", 0.4, 0.82, { take: 3 }, stepSeconds * 0.5);
          } else if (fillStep === 14) {
            push("tom-hi", 0.48, 0.88, { take: 2 }, 0);
            push("tom-floor", 0.55, 0.9, { take: 1 }, stepSeconds * 0.5);
          } else if (fillStep === 15) {
            push("kick", 0.4, 0.88, { take: 2 }, 0);
            push("snare", 0.36, 0.96, { take: 5 }, stepSeconds * 0.5);
          }
        } else if (fillStyle === 2) {
          // Fill 2: Accelerating 32nd-note snare roll crescendo (ghost -> mid -> crack -> rimshot).
          const p = (fillStep - 12) / 3;
          push("snare", 0.34, 0.52 + p * 0.44, { take: fillStep < 14 ? 4 : fillStep === 14 ? 2 : 5 }, 0);
          push("snare", 0.28, 0.46 + p * 0.46, { take: fillStep < 14 ? 1 : 3 }, stepSeconds * 0.5);
          if (fillStep === 15) push("kick", 0.4, 0.82, { take: 1 }, 0);
        } else if (fillStyle === 3) {
          // Fill 3: Syncopated floor-tom + snare flam + punchy crash-choke stab.
          if (fillStep === 12) {
            push("tom-floor", 0.55, 0.9, { take: 1 }, 0);
            push("kick", 0.42, 0.88, { take: 2 }, 0);
          } else if (fillStep === 13) {
            push("snare-ghost", 0.2, 0.46, { take: 2 });
            push("tom-mid", 0.48, 0.82, { take: 2 }, stepSeconds * 0.5);
          } else if (fillStep === 14) {
            pushFlam(0.95, 5, 0);
          } else if (fillStep === 15) {
            push("crash-choke", 0.45, 0.88, { pan: -0.3, take: 1 }, 0);
            push("kick", 0.42, 0.9, { take: 2 }, 0);
          }
        } else if (fillStyle === 4) {
          // Fill 4: Tom-kick gallop (hi-hi-kick-mid-floor-kick-snare).
          if (fillStep === 12) {
            push("tom-hi", 0.48, 0.86, { take: 1 }, 0);
            push("tom-hi", 0.45, 0.78, { take: 2 }, stepSeconds * 0.5);
          } else if (fillStep === 13) {
            push("kick", 0.42, 0.9, { take: 2 }, 0);
            push("tom-mid", 0.5, 0.86, { take: 1 }, stepSeconds * 0.5);
          } else if (fillStep === 14) {
            push("tom-floor", 0.58, 0.92, { take: 2 }, 0);
            push("kick", 0.42, 0.88, { take: 1 }, stepSeconds * 0.5);
          } else if (fillStep === 15) {
            pushFlam(0.94, 3, 0);
          }
        } else {
          // Fill 5: Tight modern rimshot + splash + double-kick pickup.
          if (fillStep === 12) push("snare", 0.38, 0.92, { take: 3 }, 0);
          else if (fillStep === 13) {
            push("splash", 0.8, 0.84, { take: 1 }, 0);
            push("kick", 0.42, 0.86, { take: 2 }, 0);
          } else if (fillStep === 14) {
            push("snare", 0.34, 0.78, { take: 4 }, 0);
            push("tom-floor", 0.55, 0.88, { take: 1 }, stepSeconds * 0.5);
          } else if (fillStep === 15) {
            push("kick", 0.4, 0.85, { take: 1 }, 0);
            push("kick", 0.4, 0.9, { take: 2 }, stepSeconds * 0.5);
          }
        }
        continue;
      }

      // --- Subtle 2-beat micro-turnarounds on bar 1 (steps 14–15) so phrases breathe ---
      if (microFill) {
        if (step === 14) {
          push("open-hat", 0.36, 0.66, { take: 1 });
          push("snare-ghost", 0.2, 0.48, { take: 2 }, stepSeconds * 0.5);
        } else if (step === 15) {
          push("snare", 0.34, 0.76, { take: 4 });
          push("kick", 0.4, 0.8, { take: 3 }, stepSeconds * 0.5);
        }
        continue;
      }

      // --- 4 Rotating Groove Personalities ---
      const halfTime = level >= 3 && grooveStyle === 2;
      const tomDrive = level >= 3 && grooveStyle === 3;
      const push16 = level >= 2 && grooveStyle === 1;

      // 1. KICKS
      let kickMap: Record<number, number>;
      if (level === 1) {
        kickMap = phraseBar % 2 === 0
          ? { 0: 0.86, 6: 0.7, 8: 0.78, 10: 0.8 }
          : { 0: 0.86, 3: 0.66, 6: 0.72, 10: 0.82 };
      } else if (halfTime) {
        kickMap = phraseBar % 2 === 0
          ? { 0: 1, 3: 0.78, 6: 0.84, 10: 0.9, 14: 0.8 }
          : { 0: 1, 2: 0.82, 6: 0.86, 11: 0.84, 14: 0.78 };
      } else if (tomDrive) {
        kickMap = phraseBar % 2 === 0
          ? { 0: 0.98, 4: 0.68, 6: 0.86, 10: 0.92, 12: 0.7 }
          : { 0: 0.98, 2: 0.8, 6: 0.88, 10: 0.9, 14: 0.82 };
      } else if (push16) {
        kickMap = phraseBar % 2 === 0
          ? { 0: 0.98, 2: 0.8, 3: 0.86, 6: 0.84, 10: 0.9 }
          : { 0: 0.98, 2: 0.82, 6: 0.86, 8: 0.76, 10: 0.88, 11: 0.82 };
      } else {
        kickMap = phraseBar % 2 === 0
          ? { 0: 0.96, 3: 0.74, 6: 0.82, 10: 0.88 }
          : { 0: 0.96, 2: 0.78, 6: 0.82, 8: 0.74, 11: 0.8 };
      }
      const kickVel = kickMap[step];
      if (kickVel) {
        const take = kickVel > 0.9 ? 2 : kickVel < 0.76 ? 3 : 1;
        push("kick", 0.45, kickVel, { take }, step === 0 ? 0 : humanize * 0.35);
      }

      // Floor-tom pulse in Tom-Drive groove.
      if (tomDrive && (step === 0 || step === 6 || step === 10 || (phraseBar % 2 === 1 && step === 14))) {
        push("tom-floor", 0.55, step === 0 ? 0.84 : 0.74, { take: 1 + (step % 2) });
      }

      // 2. SNARES, FLAMS & GHOST NOTES
      if (halfTime) {
        if (step === 8) {
          pushFlam(0.98, level === 4 ? 5 : 3);
        } else if ([3, 5, 11, 13, 15].includes(step)) {
          push("snare-ghost", 0.22, step === 15 ? 0.52 : 0.4, { take: 1 + (step % 2) });
        }
      } else {
        const snareBackbeat = step === 4 || step === 12;
        // Occasional syncopated snare push on step 14 in Push16 bar 2!
        const snarePush = push16 && phraseBar === 2 && step === 14;
        if (snareBackbeat) {
          const hardEdge = level >= 3 && step === 12;
          const take = hardEdge ? (bar % 2 === 0 ? 3 : 5) : 1 + ((bar + (step === 12 ? 1 : 0)) % 2);
          const vel = level === 1 ? 0.8 : level >= 3 ? 0.97 : 0.92;
          if (level >= 3 && phraseBar === 0 && step === 12) pushFlam(vel, take);
          else push("snare", 0.42, vel, { take }, snarePocket);
        } else if (snarePush) {
          push("snare", 0.36, 0.84, { take: 4 }, humanize);
        } else if (level >= 1) {
          const ghostSteps = level === 1 ? [7, 15]
            : phraseBar % 2 === 0 ? [7, 9, 15] : [1, 7, 11, 14, 15];
          if (ghostSteps.includes(step) && (vary(23) > 0.18 || step === 7 || step === 15)) {
            push("snare-ghost", 0.22, level >= 3 ? 0.5 : 0.42, { take: 1 + (step % 2) });
          }
        }
      }

      // 3. CYMBALS: 2-hand hats, left-foot pedal chicks, splash accents, ride/bell, crashes
      const splashHit = level >= 2 && phraseBar === 2 && step === 6 && !halfTime;
      if (splashHit) {
        push("splash", 0.85, 0.78, { take: 1 });
      } else if (level === 4) {
        if (step === 0 && phraseBar === 2) {
          push("crash-choke", 0.48, 0.92, { pan: -0.34, take: 1 }, 0);
        } else if (step === 0 && phraseBar === 0) {
          push("crash", 2.4, 0.92, { pan: bar % 2 === 0 ? -0.34 : 0.34, take: 1 + (bar % 2) }, 0);
        } else if (step % 2 === 0) {
          push("ride", 1.1, step % 4 === 0 ? 0.86 : 0.6, { take: step % 4 === 0 ? 2 : 1 + (step % 3 === 0 ? 2 : 0) });
        }
        // Real drummer's left foot pumps quarter-note hi-hat pedal chicks while riding!
        if (step % 4 === 0 && step > 0) push("hat-pedal", 0.14, 0.46, { take: 1 });
        if (step === 14) push("open-hat", 0.42, 0.7, { take: 1 });
      } else if (level === 3) {
        if (step === 0 && phraseBar === 0) {
          push("crash", 2.4, 0.84, { pan: -0.34, take: 1 + (bar % 2) }, 0);
        } else if (step % 2 === 0) {
          const rideTake = step % 4 === 0 ? 2 : (step % 8 === 2 ? 1 : 3);
          push("ride", 1.2, step % 4 === 0 ? 0.78 : 0.52, { take: rideTake });
        }
        if (step === 4 || step === 12) push("hat-pedal", 0.14, 0.44, { take: 1 });
        if (step === 14) push("open-hat", 0.42, 0.62, { take: 1 });
        else if (step === 15) push("hat-pedal", 0.14, 0.48, { take: 1 });
      } else if (level === 2) {
        const barkStep = phraseBar % 2 === 0 ? 14 : 6;
        if (step === 0 && phraseBar === 0) {
          push("crash", 2.4, 0.78, { pan: -0.34, take: 1 }, 0);
        } else if (step === barkStep) {
          push("open-hat", 0.44, 0.64, { take: barkStep === 14 ? 2 : 1 });
        } else if (step === barkStep + 1) {
          // Choke the open-hat bark cleanly on the next 16th.
          push("hat", 0.14, 0.44, { take: 2 });
        } else if (push16) {
          // Alternating 2-hand 16th-note hats (strong R on even, soft L takes 4–5 on odd).
          const rightHand = step % 2 === 0;
          push("hat", 0.14, rightHand ? (step % 4 === 0 ? 0.76 : 0.56) : 0.34, {
            take: rightHand ? 1 + (step % 3) : 4 + (step % 2),
          });
        } else if (step % 2 === 0) {
          const accent = step % 4 === 0;
          push("hat", 0.16, accent ? 0.76 : 0.5, { take: accent ? 1 + (step % 3) : 4 + (bar % 2) });
        }
      } else {
        // BUILD (level 1): driving 2-hand 8th hats with soft offbeats & open bark on 14.
        if (step === 14) push("open-hat", 0.42, 0.56, { take: 1 });
        else if (step === 15) push("hat", 0.14, 0.42, { take: 1 });
        else if (step % 2 === 0) {
          const accent = step % 4 === 0;
          push("hat", 0.16, accent ? 0.68 : 0.42, { take: accent ? 1 + (step % 3) : 4 + (step % 2) });
        }
      }
    }
  }

  // Major structural accents (first drop, climax arrival, and turn returns).
  const accents: { time: number; level: number; turn?: boolean }[] = [];

  if (firstDrop !== undefined && firstDrop > 0.2 && firstDrop < endTime - 0.3 && !inTurn(firstDrop)) {
    accents.push({ time: firstDrop, level: Math.max(2, energyAt(firstDrop + 1e-3)) });
  }
  if (climaxStart !== undefined && climaxStart > 0.2 && climaxStart < endTime - 0.3 && !inTurn(climaxStart)
    && (firstDrop === undefined || Math.abs(climaxStart - firstDrop) > barSeconds * 0.5)) {
    accents.push({ time: climaxStart, level: 4 });
  }
  for (const turn of turns) {
    accents.push({ time: turn.hit, level: Math.max(2, energyAt(turn.hit)), turn: true });
  }
  const accentTimes = accents.map(accent => accent.time);
  const catchTimes = turns.map(turn => turn.hit);

  for (const note of groove) {
    if (note.time >= endTime - 1e-9 || note.time >= totalSeconds) continue;
    if (LOW_HITS.has(note.voice) && accentTimes.some(time => Math.abs(time - note.time) < 0.06)) continue;
    if (CYMBALS.has(note.voice) && catchTimes.some(time => note.time > time - stepSeconds - 0.01 && note.time < time + beatSeconds - 1e-6)) continue;
    if (note.voice === "snare" && catchTimes.some(time => Math.abs(time - note.time) < 0.06)) continue;
    add(note.voice, note.time, note.duration, note.velocity, {
      ...(note.pan !== undefined ? { pan: note.pan } : {}),
      ...(note.take !== undefined ? { take: note.take } : {}),
      ...(note.detune !== undefined ? { detune: note.detune } : {}),
    });
  }

  for (const accent of accents) {
    const strength = accent.level >= 3 ? 1 : accent.level === 2 ? 0.9 : 0.72;
    add("crash", accent.time, 2.5, 0.88 * strength, { pan: -0.34, take: 1 });
    if (accent.level >= 1) add("kick", accent.time, 0.45, 0.86 * strength, { take: 2 });
    if (accent.turn) add("snare", accent.time, 0.42, 0.88 * strength, { pan: -0.04, take: 5 });
  }

  // Final hit: clean acoustic drum finale (dual crashes + kick + rimshot snare).
  if (ending) {
    const ringFor = totalSeconds - endTime;
    const level = energyAt(Math.max(0, endTime - 1e-3));
    add("crash", endTime, ringFor, 0.92, { pan: -0.34, take: 1 });
    add("crash", endTime, ringFor, 0.88, { pan: 0.34, take: 2 });
    add("kick", endTime, ringFor, 0.94, { take: 2 });
    if (level >= 1) add("snare", endTime, ringFor, 0.86, { pan: -0.04, take: 5 });
  }

  return score
    .filter(note => note.duration > 0 && note.time >= 0 && note.time < totalSeconds)
    .sort((a, b) => a.time - b.time || a.voice.localeCompare(b.voice));
}
