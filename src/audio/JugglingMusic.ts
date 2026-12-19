import type { Schedule } from "../core/types";
import { secondsAtBeat, type FrameRegion } from "../export/frameTimeline";
import { buildMusicScore, musicTempo, type MusicNote, type MusicPhase, type MusicTheme } from "./musicScore";
import { MusicSynth } from "./MusicSynth";
export { isMusicTheme, MUSIC_THEME_IDS, MUSIC_THEME_LABELS } from "./musicScore";
export type { MusicTheme } from "./musicScore";

type MusicLine = { startBeat: number; endBeat: number; tempo?: number };

export class JugglingMusic {
  enabled = false;
  volume = 0.5;
  theme: MusicTheme = "impact";
  phase: MusicPhase = "AUTO";
  private context?: AudioContext;
  private synth?: MusicSynth;
  private schedule?: Schedule;
  private lines?: readonly MusicLine[];
  private regions: FrameRegion[] = [];
  private score: MusicNote[] = [];
  private nextNote = 0;
  private lastPosition = -1;
  private lastAudioTime = -1;
  private speed = 1;
  private fallbackTempo = 0;
  private endBeat?: number;
  private dirty = true;
  private backgrounded = false;

  async unlock(): Promise<void> {
    if (this.backgrounded) return;
    try {
      this.context ??= new AudioContext();
      if (this.context.state === "suspended") await this.context.resume();
    } catch (error) {
      console.warn("Music could not start", error);
    }
  }

  /** Stops queued voices and suspends the context while hidden; resumes when visible again. */
  setBackgrounded(backgrounded: boolean): void {
    if (this.backgrounded === backgrounded) return;
    this.backgrounded = backgrounded;
    if (backgrounded) {
      this.stop();
      if (this.context && this.context.state !== "closed") void this.context.suspend();
    } else if (this.enabled && this.context?.state === "suspended") {
      void this.context.resume();
    }
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) void this.unlock();
    else this.stop();
  }

  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, volume));
    this.synth?.setVolume(this.volume);
  }

  setTheme(theme: MusicTheme): void {
    if (this.theme === theme) return;
    this.theme = theme;
    this.dirty = true;
    this.stop();
  }

  setSongPhase(phase: string): void {
    if (!["AUTO", "INTRO", "BUILD", "GROOVE", "LEAD", "CLIMAX"].includes(phase)) return;
    this.phase = phase as MusicPhase;
    this.dirty = true;
    this.stop();
  }

  /** Cancel queued notes and effect tails on pause, seek, reset or replacement. */
  stop(): void {
    this.synth?.dispose();
    this.synth = undefined;
    this.lastPosition = -1;
    this.lastAudioTime = -1;
  }

  process(
    schedule: Schedule,
    _previousBeat: number,
    currentBeat: number,
    jugglingSecondsPerBeat: number,
    lines?: readonly MusicLine[],
    endBeat?: number,
    speed = 1,
  ): void {
    const context = this.context;
    if (!this.enabled || !context || context.state !== "running" || !(speed > 0) || !(jugglingSecondsPerBeat > 0)) return;
    const finiteRoutine = lines !== undefined && endBeat !== undefined;
    if (this.dirty || schedule !== this.schedule || lines !== this.lines || endBeat !== this.endBeat
      || (!finiteRoutine && this.fallbackTempo !== jugglingSecondsPerBeat)) {
      this.stop();
      this.schedule = schedule;
      this.lines = lines;
      this.endBeat = endBeat;
      this.fallbackTempo = jugglingSecondsPerBeat;
      this.regions = finiteRoutine
        ? lines.map(line => ({ startBeat: line.startBeat, endBeat: Math.min(line.endBeat, endBeat), secondsPerBeat: line.tempo ? 60 / line.tempo : jugglingSecondsPerBeat }))
          .filter(line => line.endBeat > line.startBeat)
        : [{ startBeat: 0, endBeat: schedule.events.reduce((end, event) => Number.isFinite(event.catchBeat) ? Math.max(end, event.catchBeat + 1) : end, 128), secondsPerBeat: jugglingSecondsPerBeat }];
      this.score = buildMusicScore(schedule, this.regions, this.theme, this.phase, finiteRoutine);
      this.dirty = false;
    }
    const totalSeconds = secondsAtBeat(this.regions.at(-1)?.endBeat ?? 0, this.regions);
    const position = secondsAtBeat(currentBeat, this.regions);
    if (position >= totalSeconds) {
      this.stop();
      return;
    }
    const now = context.currentTime;
    // A background-tab stall must not leave music playing against a stopped simulation.
    const expectedAdvance = this.lastAudioTime < 0 ? 0 : (now - this.lastAudioTime) * speed;
    if (speed !== this.speed || (this.lastPosition >= 0 &&
      (position < this.lastPosition || Math.abs(position - this.lastPosition - expectedAdvance) > 0.15 * speed))) this.stop();
    if (!this.synth) {
      // The instruments are rendered on first use, a slice per frame; the music comes in,
      // in step, as soon as they are ready.
      if (!MusicSynth.prepare(context, this.theme, this.score)) return;
      this.synth = new MusicSynth(context, this.theme, context.destination, 60 / musicTempo(this.theme, this.regions));
      this.synth.setVolume(this.volume);
      this.speed = speed;
      // Include an opening/boundary attack crossed by the first animation frame.
      const firstTime = Math.max(0, position - 0.04 * speed);
      this.nextNote = this.score.findIndex(note => note.time >= firstTime);
      if (this.nextNote < 0) this.nextNote = this.score.length;
    }
    while (this.nextNote < this.score.length && this.score[this.nextNote].time <= position + 0.1 * speed) {
      const note = this.score[this.nextNote++];
      if (note.time >= position - 0.06 * speed) {
        this.synth.play(note, now + Math.max(0, (note.time - position) / speed), speed);
      }
    }
    if (finiteRoutine && totalSeconds - position < 0.2 * speed) this.synth.finish(now + (totalSeconds - position) / speed);
    this.lastPosition = position;
    this.lastAudioTime = now;
  }
}
