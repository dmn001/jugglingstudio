import {
  renderDrum,
  renderReverbImpulse,
  type DrumKind,
  type Samples,
} from "./musicSamples";
import type { MusicNote, MusicTheme } from "./musicScore";

/**
 * The music's sample bank: every acoustic drum hit (loaded from CC0 Big Rusty Drums studio
 * WAVs in the browser, with synthesised fallbacks for headless tests) and every cinematic
 * effect (drum room reverb), cached per sample
 * rate so live playback and video export play identical audio.
 */
export type SampleKey = string;

const DRUM_KINDS = new Set<string>([
  "kick", "snare", "snare-ghost", "hat", "hat-pedal", "open-hat", "crash", "crash-choke", "splash", "ride",
  "tom-hi", "tom-mid", "tom-floor",
]);

/** Real studio acoustic rock drum one-shots (Big Rusty Drums, CC0 1.0 Universal) under public/audio/drums/. */
const DRUM_SAMPLE_FILES: Record<string, string> = {
  "kick:1": "kick-1.wav",
  "kick:2": "kick-2.wav",
  "kick:3": "kick-soft.wav",
  "snare:1": "snare-1.wav",
  "snare:2": "snare-2.wav",
  "snare:3": "snare-edge.wav",
  "snare:4": "snare-mid.wav",
  "snare:5": "snare-edge-2.wav",
  "snare-ghost:1": "snare-ghost-1.wav",
  "snare-ghost:2": "snare-ghost-2.wav",
  "hat:1": "hat-1.wav",
  "hat:2": "hat-2.wav",
  "hat:3": "hat-3.wav",
  "hat:4": "hat-soft-1.wav",
  "hat:5": "hat-soft-2.wav",
  "hat-pedal:1": "hat-pedal.wav",
  "open-hat:1": "open-hat-1.wav",
  "open-hat:2": "open-hat-2.wav",
  "crash:1": "crash-1.wav",
  "crash:2": "crash-2.wav",
  "crash-choke:1": "crash-choke.wav",
  "splash:1": "splash.wav",
  "ride:1": "ride-1.wav",
  "ride:2": "ride-bell.wav",
  "ride:3": "ride-2.wav",
  "tom-hi:1": "tom-hi.wav",
  "tom-hi:2": "tom-hi-2.wav",
  "tom-mid:1": "tom-mid.wav",
  "tom-mid:2": "tom-mid-2.wav",
  "tom-floor:1": "tom-floor.wav",
  "tom-floor:2": "tom-floor-2.wav",
};

/** The samples one note plays. */
export function noteSampleKeys(note: MusicNote): SampleKey[] {
  if (DRUM_KINDS.has(note.voice)) return [`${note.voice}:${note.take ?? 1}`];
  return note.notes.map(midi => `${note.voice}:${midi}`);
}

export function reverbKey(theme: MusicTheme): SampleKey {
  return `reverb:${theme}`;
}

function render(key: SampleKey, sr: number): Samples[] {
  const [kind, value] = key.split(":");
  const number = Number(value);
  if (DRUM_KINDS.has(kind)) return [renderDrum(kind as DrumKind, sr, number)];
  switch (kind) {
    case "reverb":
      // Tight, punchy studio drum room so snares crack without drowning in wash.
      return renderReverbImpulse(sr, 0.95, 0.58, 0.014, value.length + 11);
  }
  throw new Error(`Unknown music sample ${key}`);
}

const banks = new Map<number, Map<SampleKey, Samples[]>>();
const rawWavs = new Map<string, Promise<ArrayBuffer | undefined>>();
const inFlight = new Map<string, Promise<void>>();

function bank(sr: number): Map<SampleKey, Samples[]> {
  let found = banks.get(sr);
  if (!found) {
    found = new Map();
    banks.set(sr, found);
  }
  return found;
}

function drumBaseUrl(): string {
  const base = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
  return `${base.endsWith("/") ? base : `${base}/`}audio/drums/`;
}

function fetchWav(file: string): Promise<ArrayBuffer | undefined> {
  if (typeof fetch !== "function" || typeof window === "undefined") return Promise.resolve(undefined);
  let pending = rawWavs.get(file);
  if (!pending) {
    pending = fetch(`${drumBaseUrl()}${file}`)
      .then(res => (res.ok ? res.arrayBuffer() : undefined))
      .catch(() => undefined);
    rawWavs.set(file, pending);
  }
  return pending;
}

/** A sample's channels (one or two), rendering its deterministic fallback if not cached yet. */
export function sampleFor(key: SampleKey, sr: number): Samples[] {
  const samples = bank(sr);
  let found = samples.get(key);
  if (!found) {
    found = render(key, sr);
    samples.set(key, found);
  }
  return found;
}

/** Every sample a score needs, its reverb included, without repeats. */
export function scoreSampleKeys(score: readonly MusicNote[], theme: MusicTheme): SampleKey[] {
  const keys = new Set<SampleKey>([reverbKey(theme)]);
  for (const note of score) for (const key of noteSampleKeys(note)) keys.add(key);
  return [...keys];
}

export function samplesReady(keys: readonly SampleKey[], sr: number): boolean {
  const samples = bank(sr);
  return keys.every(key => samples.has(key));
}

async function loadDrumSample(key: SampleKey, context: BaseAudioContext): Promise<void> {
  const sr = context.sampleRate;
  const samples = bank(sr);
  if (samples.has(key)) return;
  const flightKey = `${sr}:${key}`;
  let promise = inFlight.get(flightKey);
  if (!promise) {
    promise = (async () => {
      const file = DRUM_SAMPLE_FILES[key];
      if (file && typeof context.decodeAudioData === "function") {
        const raw = await fetchWav(file);
        if (raw) {
          try {
            const decoded = await context.decodeAudioData(raw.slice(0));
            const channels: Samples[] = [];
            for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
              const copy = new Float32Array(decoded.length);
              copy.set(decoded.getChannelData(ch));
              channels.push(copy);
            }
            samples.set(key, channels);
            return;
          } catch {
            // Fall back to synthesised hit if decoding fails.
          }
        }
      }
      sampleFor(key, sr);
    })().finally(() => inFlight.delete(flightKey));
    inFlight.set(flightKey, promise);
  }
  await promise;
}

/**
 * Loads all real drum WAVs in parallel and renders any missing synthesised effects in small
 * slices so switching the music on never stalls the animation. Resolves once all are ready.
 */
export async function prepareSamples(
  keys: readonly SampleKey[],
  contextOrSr: BaseAudioContext | number,
  sliceMs = 10,
): Promise<void> {
  const context = typeof contextOrSr === "number" ? undefined : contextOrSr;
  const sr = typeof contextOrSr === "number" ? contextOrSr : contextOrSr.sampleRate;
  const samples = bank(sr);

  const wavKeys = keys.filter(key => !samples.has(key) && key in DRUM_SAMPLE_FILES);
  const synthKeys = keys.filter(key => !samples.has(key) && !(key in DRUM_SAMPLE_FILES));

  if (context && wavKeys.length > 0) {
    await Promise.all(wavKeys.map(key => loadDrumSample(key, context)));
  } else {
    synthKeys.unshift(...wavKeys);
  }

  let sliceStart = performance.now();
  for (const key of synthKeys) {
    if (samples.has(key)) continue;
    sampleFor(key, sr);
    if (performance.now() - sliceStart > sliceMs) {
      await new Promise(resolve => setTimeout(resolve, 0));
      sliceStart = performance.now();
    }
  }
}
