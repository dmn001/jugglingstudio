import {
  collectSoundEvents,
  createDeterministicNoise,
  playJugglingCatch,
  playJugglingRelease,
  type SoundPlace,
} from "../audio/JugglingAudio";
import { playPlacedSound, type PlacedSound } from "../audio/backgroundSounds";
import { scheduleAmbience, type AmbienceSegment, type ApplauseCue, type WaveCue } from "../audio/ambience";
import type { Hand, Schedule } from "../core/types";
import { buildMusicScore, musicTempo, type MusicTheme, type MusicPhase } from "../audio/musicScore";
import { MusicSynth } from "../audio/MusicSynth";
import { throwContactBeat, throwReleaseBeat } from "../simulation/trajectory";
import { secondsAtBeat, type FrameRegion } from "./frameTimeline";

export type JugglingAudioOptions = {
  schedule: Schedule;
  /** The routine's line spans, each with its own seconds per beat. */
  regions: readonly FrameRegion[];
  /** Length of the routine in seconds; the rendered buffer covers exactly this. */
  totalSeconds: number;
  /** Output gain, matching the live Sound volume. */
  volume?: number;
  /** Defaults to 48 kHz, which is what AAC and YouTube expect. */
  sampleRate?: number;
  music?: { theme: MusicTheme; volume: number; phase?: MusicPhase };
  /** The sound of each place the routine passes through (see ambience.ts), at this volume. */
  ambience?: { volume: number; timeline: readonly AmbienceSegment[]; applause?: readonly ApplauseCue[]; waves?: readonly WaveCue[] };
  /**
   * Called as the render gets through the routine, with the share done so far (0 to 1). The
   * browser reports nothing while it renders, so the render pauses at regular points to say
   * where it has got to, then carries on.
   */
  onProgress?: (fraction: number) => void;
  /**
   * Where a hand's sounds are heard from at a time in seconds (see SoundPlace), so the
   * impacts follow the camera. Without it the left hand is hard left and the right hard right.
   */
  handPlace?: (hand: Hand, seconds: number) => SoundPlace;
  /** Props dropped along the way: from the first drop on nothing new is thrown. */
  droppedBalls?: Map<number, { dropBeat: number }>;
  /** Binaural 3D sound for headphones, as the live Headphones setting. */
  hrtf?: boolean;
  /** Aborts the offline render at the next checkpoint and stops progress callbacks. */
  signal?: AbortSignal;
};

/** Where each hand's sounds were heard from at one rendered frame. */
export type HandPlaceSample = { seconds: number; left: SoundPlace; right: SoundPlace };

/**
 * Reads where a hand's sounds are heard from out of the frames an export recorded, in time
 * order: the latest frame at or before the time, or the first frame for a time before any.
 */
export function placeFromFrames(frames: readonly HandPlaceSample[], hand: Hand, seconds: number): SoundPlace {
  if (frames.length === 0) return hand === "left" ? -1 : 1;
  let low = 0;
  let high = frames.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (frames[middle].seconds <= seconds) low = middle;
    else high = middle - 1;
  }
  return hand === "left" ? frames[low].left : frames[low].right;
}

/** Adds the second buffer's samples into the first, for two renders of the same length. */
export function mixAudioBuffers(into: AudioBuffer | undefined, from: AudioBuffer | undefined): AudioBuffer | undefined {
  if (!into || !from) return into ?? from;
  const channels = Math.min(into.numberOfChannels, from.numberOfChannels);
  for (let channel = 0; channel < channels; channel++) {
    const target = into.getChannelData(channel);
    const source = from.getChannelData(channel);
    const length = Math.min(target.length, source.length);
    for (let i = 0; i < length; i++) target[i] += source[i];
  }
  return into;
}

/**
 * Concatenates per-act AudioBuffers end-to-end into one continuous buffer, aligning each
 * act to its exact video duration in seconds so audio and video stay in lockstep.
 */
export function concatAudioBuffers(
  buffers: (AudioBuffer | undefined)[],
  actSeconds: number[],
): AudioBuffer | undefined {
  const first = buffers.find((b): b is AudioBuffer => b !== undefined);
  if (!first) return undefined;
  if (buffers.length === 1) return first;
  const sampleRate = first.sampleRate;
  const channels = first.numberOfChannels;
  const segmentSamples = actSeconds.map(s => Math.max(0, Math.round(s * sampleRate)));
  const totalSamples = segmentSamples.reduce((sum, n) => sum + n, 0);
  if (totalSamples === 0) return first;
  const out = new AudioBuffer({ numberOfChannels: channels, length: totalSamples, sampleRate });
  let offset = 0;
  for (let i = 0; i < buffers.length; i++) {
    const buf = buffers[i];
    const segLen = segmentSamples[i];
    if (buf) {
      const chCount = Math.min(channels, buf.numberOfChannels);
      const copyLen = Math.min(segLen, buf.length);
      for (let ch = 0; ch < chCount; ch++) {
        out.getChannelData(ch).set(buf.getChannelData(ch).subarray(0, copyLen), offset);
      }
    }
    offset += segLen;
  }
  return out;
}

export type RoutineSound = {
  type: "release" | "catch";
  /** Seconds from the start of the routine. */
  time: number;
  intensity: number;
  /** Where it is heard from; by default the left hand is hard left (-1) and the right hard right (+1). */
  place: SoundPlace;
};

/**
 * Every impact of a routine, in time order. This is the pure part of the soundtrack -
 * which sounds happen and when - kept separate from the synthesis so it can be tested
 * without an audio context.
 */
export function collectRoutineSounds(
  schedule: Schedule,
  regions: readonly FrameRegion[],
  totalSeconds: number,
  handPlace: (hand: Hand, seconds: number) => SoundPlace = (hand) => (hand === "left" ? -1 : 1),
  droppedBalls?: Map<number, { dropBeat: number }>,
): RoutineSound[] {
  const sounds: RoutineSound[] = [];
  // One window per line, so each impact's intensity is worked out at the tempo of the
  // line it belongs to, exactly as the live loop does it.
  for (const region of regions) {
    const found = collectSoundEvents(
      schedule,
      region.startBeat,
      region.endBeat,
      region.secondsPerBeat,
      droppedBalls,
    );
    for (const sound of found) {
      const beat = sound.type === "catch"
        ? throwContactBeat(sound.event)
        : throwReleaseBeat(sound.event);
      const time = secondsAtBeat(beat, regions);
      if (time < 0 || time > totalSeconds) continue;
      sounds.push({
        type: sound.type,
        time,
        intensity: sound.intensity,
        place: handPlace(sound.type === "catch" ? sound.event.destinationHand : sound.event.sourceHand, time),
      });
    }
  }
  return sounds.sort((a, b) => a.time - b.time);
}

/** A background sound an export frame made, with its time in seconds from the act's start. */
export type TimedPlacedSound = PlacedSound & { time: number };

/**
 * Renders the background sounds an export recorded frame by frame (the gym's other jugglers,
 * each placed against that frame's camera) into a buffer `totalSeconds` long, at `volume`.
 */
export async function renderBackgroundAudio(
  sounds: readonly TimedPlacedSound[],
  totalSeconds: number,
  volume: number,
  sampleRate = 48000,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<AudioBuffer | undefined> {
  const length = Math.ceil(totalSeconds * sampleRate);
  if (sounds.length === 0 || length <= 0 || volume <= 0 || signal?.aborted) return undefined;
  const context = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate });
  const output = context.createGain();
  output.gain.value = Math.min(volume, 1);
  output.connect(context.destination);
  const noise = createDeterministicNoise(context, 0.14);
  const timed = sounds.filter(sound => sound.time >= 0 && sound.time < totalSeconds);
  // The gym makes some forty sounds a second, and every node an offline render holds is
  // worked on every block until the end, so building them all up front made a 15 s routine
  // take 24 s to finish. Each second's sounds are built as the render reaches that second.
  scheduleInWindows(context, output, timed, totalSeconds, (sound, bus) => playPlacedSound(context, bus, noise, sound, sound.time), onProgress, signal);
  const rendered = await startRenderingOrAbort(context, signal);
  if (!signal?.aborted && rendered !== undefined) onProgress?.(1);
  return rendered;
}

/**
 * Starts an OfflineAudioContext render, resolving to undefined immediately if `signal` aborts.
 * Combined with the suspend checkpoints (which skip `context.resume()` once aborted), this both
 * unblocks callers immediately and stops the context from doing further work.
 */
function startRenderingOrAbort(
  context: OfflineAudioContext,
  signal?: AbortSignal,
): Promise<AudioBuffer | undefined> {
  if (signal?.aborted) return Promise.resolve(undefined);
  const rendering = context.startRendering();
  if (!signal) return rendering;
  return new Promise<AudioBuffer | undefined>((resolve, reject) => {
    const onAbort = () => resolve(undefined);
    signal.addEventListener("abort", onAbort, { once: true });
    rendering.then(
      buffer => {
        signal.removeEventListener("abort", onAbort);
        resolve(signal.aborted ? undefined : buffer);
      },
      error => {
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) resolve(undefined);
        else reject(error);
      },
    );
  });
}

/** How far ahead of the render, in seconds, scheduleInWindows builds each batch of sounds. */
const SCHEDULE_WINDOW_SECONDS = 1;

/**
 * Plays each of short `sounds` (in any order) into `output` in an offline render that is
 * about to start, building its nodes only when the render gets to within a window of it: the
 * render pauses at the start of each window to build that window's sounds, then carries on.
 * Each window plays into a bus of its own, unplugged two windows later once its sounds (all
 * well under a window long) are over, so the render holds a few hundred nodes at a time
 * rather than every one it has played. `onProgress` hears how far through the render it is,
 * as each window starts.
 */
export function scheduleInWindows<T extends { time: number }>(
  context: OfflineAudioContext,
  output: AudioNode,
  sounds: readonly T[],
  totalSeconds: number,
  play: (sound: T, bus: AudioNode) => void,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
  usedSuspendTimes?: Set<number>,
): void {
  const block = 128 / context.sampleRate;
  const windows = new Map<number, T[]>();
  for (const sound of sounds) {
    // A pause can only fall on one of the render's own 128-sample blocks.
    const index = Math.floor(sound.time / SCHEDULE_WINDOW_SECONDS);
    const list = windows.get(index);
    if (list) list.push(sound); else windows.set(index, [sound]);
  }
  const buses = new Map<number, GainNode>();
  const playWindow = (index: number) => {
    const bus = context.createGain();
    bus.connect(output);
    buses.set(index, bus);
    for (const sound of windows.get(index)!) play(sound, bus);
  };
  const lastIndex = Math.floor(totalSeconds / SCHEDULE_WINDOW_SECONDS);
  for (let index = 0; index <= lastIndex; index++) {
    const at = Math.floor(index * SCHEDULE_WINDOW_SECONDS / block) * block;
    const start = () => {
      if (signal?.aborted) return;
      onProgress?.(Math.min(1, at / totalSeconds));
      if (windows.has(index)) playWindow(index);
      buses.get(index - 2)?.disconnect();
      buses.delete(index - 2);
    };
    if (at <= 0) {
      start();
      continue;
    }
    if (at >= totalSeconds) continue;
    usedSuspendTimes?.add(at);
    context.suspend(at)
      .then(() => {
        if (signal?.aborted) {
          for (const bus of buses.values()) bus.disconnect();
          buses.clear();
          return;
        }
        start();
        return context.resume();
      })
      // A pause the render cannot take: play the window now, ahead of time, rather than lose it.
      .catch(() => { if (!signal?.aborted && windows.has(index) && !buses.has(index)) playWindow(index); });
  }
}

/** A catch, release or bounce an export frame heard, with its time in seconds and its place. */
export type TimedImpact = {
  type: "catch" | "release" | "bounce";
  time: number;
  intensity: number;
  place: SoundPlace;
};

/**
 * Renders the juggling itself to audio: every release and catch in the routine, at the
 * time and intensity the same schedule produces live. It runs in an OfflineAudioContext,
 * faster than real time and with no user gesture, so an export sounds like the playback
 * it was taken from. Optional music uses the same score and instruments as playback.
 */
export async function renderJugglingAudio(
  options: JugglingAudioOptions,
): Promise<AudioBuffer | undefined> {
  const { schedule, regions, totalSeconds, signal } = options;
  if (regions.length === 0 || !(totalSeconds > 0) || signal?.aborted) return undefined;
  const sampleRate = options.sampleRate ?? 48000;
  const frameCount = Math.ceil(totalSeconds * sampleRate);
  if (frameCount <= 0) return undefined;

  const context = new OfflineAudioContext({ numberOfChannels: 2, length: frameCount, sampleRate });
  const output = context.createGain();
  output.gain.value = Math.min(Math.max(options.volume ?? 1, 0), 1);
  output.connect(context.destination);
  const noise = createDeterministicNoise(context, 0.14);

  // Built a second at a time as the render reaches them, as the gym's sounds are (see
  // scheduleInWindows): every catch and throw of a long routine built up front kept thousands
  // of nodes alive for the whole render, which then took minutes.
  const usedSuspendTimes = new Set<number>();
  const sounds = options.volume === 0 ? [] : collectRoutineSounds(schedule, regions, totalSeconds, options.handPlace, options.droppedBalls);
  if (sounds.length > 0) scheduleInWindows(context, output, sounds, totalSeconds, (sound, bus) => {
    if (sound.type === "catch") {
      playJugglingCatch(context, bus, noise, sound.time, sound.intensity, sound.place, options.hrtf);
    } else {
      playJugglingRelease(context, bus, noise, sound.time, sound.intensity, sound.place, options.hrtf);
    }
  }, undefined, signal, usedSuspendTimes);

  const ambience = options.ambience;
  if (ambience && ambience.volume > 0) {
    const ambienceOutput = context.createGain();
    ambienceOutput.gain.value = Math.min(ambience.volume, 1);
    ambienceOutput.connect(context.destination);
    scheduleAmbience(context, ambienceOutput, ambience.timeline, totalSeconds, ambience.applause, ambience.waves);
  }

  const music = options.music;
  let synth: MusicSynth | undefined;
  let sortedScore: ReturnType<typeof buildMusicScore> = [];
  if (music) {
    const score = buildMusicScore(schedule, regions, music.theme, music.phase);
    await MusicSynth.prepareAll(context, music.theme, score);
    if (signal?.aborted) return undefined;
    synth = new MusicSynth(context, music.theme, context.destination, 60 / musicTempo(music.theme, regions));
    synth.setVolume(music.volume, 0);
    sortedScore = [...score].sort((a, b) => a.time - b.time);
    synth.finish(totalSeconds);
  }

  const onProgress = options.onProgress;
  // Schedule music notes in short windows (<= 2 s) and prune finished notes at each checkpoint so
  // the OfflineAudioContext only processes a handful of active nodes per block instead of thousands.
  const MUSIC_WINDOW_SECONDS = 2;
  const MUSIC_LEAD_SECONDS = 0.05;
  const checkpoints: number[] = [];
  if (onProgress || signal || sortedScore.length > 0) {
    const block = 128 / sampleRate;
    const stepSeconds = sortedScore.length > 0
      ? Math.min(MUSIC_WINDOW_SECONDS, totalSeconds / 50)
      : totalSeconds / 50;
    const count = Math.max(1, Math.floor(totalSeconds / Math.max(stepSeconds, block)));
    for (let step = 1; step < count; step++) {
      let at = Math.floor(totalSeconds * step / count / block) * block;
      while (usedSuspendTimes.has(at)) at += block;
      if (at <= 0 || at >= totalSeconds) continue;
      usedSuspendTimes.add(at);
      checkpoints.push(at);
    }
  }

  let nextNote = 0;
  const scheduleMusicUntil = (until: number) => {
    if (!synth) return;
    while (nextNote < sortedScore.length && sortedScore[nextNote].time < until) {
      const note = sortedScore[nextNote++];
      synth.play(note, note.time);
    }
  };
  // Schedule the opening window (or the whole score if short enough to have no checkpoints).
  scheduleMusicUntil((checkpoints[0] ?? totalSeconds + 1) + MUSIC_LEAD_SECONDS);

  for (let i = 0; i < checkpoints.length; i++) {
    const at = checkpoints[i];
    const until = (checkpoints[i + 1] ?? totalSeconds + 1) + MUSIC_LEAD_SECONDS;
    context.suspend(at)
      .then(() => {
        if (signal?.aborted) {
          synth?.dispose();
          return;
        }
        onProgress?.(at / totalSeconds);
        synth?.pruneEnded(at - MUSIC_LEAD_SECONDS);
        scheduleMusicUntil(until);
        return context.resume();
      })
      .catch(() => {
        // If a checkpoint cannot be taken, schedule its notes anyway so none are lost.
        if (!signal?.aborted) scheduleMusicUntil(until);
      });
  }
  try {
    const rendered = await startRenderingOrAbort(context, signal);
    if (!signal?.aborted && rendered !== undefined) onProgress?.(1);
    return rendered;
  } finally {
    synth?.dispose();
  }
}
