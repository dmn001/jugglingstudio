import { noteSampleKeys, prepareSamples, reverbKey, sampleFor, samplesReady, scoreSampleKeys } from "./musicBank";
import type { MusicNote, MusicTheme, MusicVoice } from "./musicScore";

type Mix = {
  /** Level of the voice at full velocity, per sample played. */
  level: number;
  /** Share sent to the drum room reverb. */
  reverb: number;
  /** Fade when a note is choked or cut off by the next. */
  release: number;
  /** Plays to the end of its sample whatever the note's length. */
  oneShot?: boolean;
  /** A new note cuts the previous one off cleanly (used for open hats). */
  mono?: boolean;
};

const drum = (level: number, reverb: number, extra: Partial<Mix> = {}): Mix => ({
  level, reverb, release: 0.035, oneShot: true, ...extra,
});

const MIX: Record<MusicVoice, Mix> = {
  "kick": drum(0.88, 0.05),
  "snare": drum(0.95, 0.24),
  "snare-ghost": drum(0.68, 0.2),
  "hat": drum(0.7, 0.08),
  "hat-pedal": drum(0.62, 0.06),
  "open-hat": drum(0.74, 0.12, { mono: true, release: 0.025 }),
  "crash": drum(0.66, 0.18),
  "crash-choke": drum(0.74, 0.14),
  "splash": drum(0.68, 0.16),
  "ride": drum(0.64, 0.12),
  "tom-hi": drum(0.84, 0.22),
  "tom-mid": drum(0.86, 0.22),
  "tom-floor": drum(0.9, 0.24),
};

/** Headroom under full scale so the limiter never clips. */
const OUTPUT_TRIM = 0.85;

const buffers = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

/**
 * Plays real acoustic drum samples through a punchy rock/cinematic
 * mixing desk: a compressed drum bus, a tight studio drum room
 * reverb, hi-hat pedal choking, glue compression and a brickwall limiter. The exact same
 * desk renders live and into video exports.
 */
export class MusicSynth {
  private readonly output: GainNode;
  private volume = 0.5;
  private readonly limiter: DynamicsCompressorNode;
  private readonly glue: DynamicsCompressorNode;
  private readonly rumble: BiquadFilterNode;
  private readonly drums: GainNode;
  private readonly drumComp: DynamicsCompressorNode;
  private readonly reverb: ConvolverNode;
  private readonly reverbReturn: GainNode;
  private readonly sources = new Set<AudioScheduledSourceNode>();
  /** Scheduled notes with all of their per-note nodes, so offline exports can disconnect finished ones. */
  private readonly activeNotes: Array<{ end: number; nodes: AudioNode[]; source: AudioBufferSourceNode }> = [];
  /** Currently ringing mono/chokable voices (open-hat). */
  private readonly held = new Map<MusicVoice, { gains: GainNode[]; sources: AudioBufferSourceNode[]; levels: number[]; end: number }>();

  /** Whether every sample a score needs is ready; starts fetching/rendering missing ones if not. */
  static prepare(context: BaseAudioContext, theme: MusicTheme, score: readonly MusicNote[]): boolean {
    const keys = scoreSampleKeys(score, theme);
    if (samplesReady(keys, context.sampleRate)) return true;
    void prepareSamples(keys, context);
    return false;
  }

  /** Loads and renders every sample a score needs before an offline export starts. */
  static async prepareAll(context: BaseAudioContext, theme: MusicTheme, score: readonly MusicNote[]): Promise<void> {
    await prepareSamples(scoreSampleKeys(score, theme), context);
  }

  constructor(
    private readonly context: BaseAudioContext,
    theme: MusicTheme,
    destination = context.destination as AudioNode,
    _beatSeconds = 0.5,
  ) {
    const ctx = context;
    this.output = ctx.createGain();
    this.output.gain.value = 0;
    this.output.connect(destination);

    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -1.5;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.0015;
    this.limiter.release.value = 0.1;
    this.limiter.connect(this.output);

    this.glue = ctx.createDynamicsCompressor();
    this.glue.threshold.value = -14;
    this.glue.knee.value = 6;
    this.glue.ratio.value = 2.8;
    this.glue.attack.value = 0.008;
    this.glue.release.value = 0.14;
    this.glue.connect(this.limiter);

    // Sub-sonic cleanup below 26 Hz so the kick keeps full punch without wasting headroom.
    this.rumble = ctx.createBiquadFilter();
    this.rumble.type = "highpass";
    this.rumble.frequency.value = 26;
    this.rumble.connect(this.glue);

    // Punchy rock drum-bus compressor: lets the snare/kick transient crack through, then glues the kit.
    this.drumComp = ctx.createDynamicsCompressor();
    this.drumComp.threshold.value = -16;
    this.drumComp.knee.value = 4;
    this.drumComp.ratio.value = 3.5;
    this.drumComp.attack.value = 0.012;
    this.drumComp.release.value = 0.09;
    this.drumComp.connect(this.rumble);

    this.drums = ctx.createGain();
    this.drums.gain.value = 1.15;
    this.drums.connect(this.drumComp);

    this.reverb = ctx.createConvolver();
    const impulse = sampleFor(reverbKey(theme), ctx.sampleRate);
    const impulseBuffer = ctx.createBuffer(2, impulse[0].length, ctx.sampleRate);
    impulseBuffer.copyToChannel(impulse[0], 0);
    impulseBuffer.copyToChannel(impulse[1] ?? impulse[0], 1);
    this.reverb.normalize = true;
    this.reverb.buffer = impulseBuffer;

    this.reverbReturn = ctx.createGain();
    this.reverbReturn.gain.value = 0.55;
    this.reverb.connect(this.reverbReturn);
    this.reverbReturn.connect(this.rumble);
  }

  setVolume(volume: number, time = this.context.currentTime): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.output.gain.cancelScheduledValues(time);
    this.output.gain.setTargetAtTime(this.volume * OUTPUT_TRIM, time, 0.012);
  }

  finish(time: number): void {
    this.output.gain.setValueAtTime(this.volume * OUTPUT_TRIM, Math.max(this.context.currentTime, time - 0.08));
    this.output.gain.linearRampToValueAtTime(0, time);
  }

  /**
   * Disconnects notes whose playback finished before `beforeTime`. In an OfflineAudioContext,
   * `onended` runs asynchronously on the main thread after blocks are already rendered, so
   * pruning at each suspend checkpoint keeps the offline audio graph small and fast.
   */
  pruneEnded(beforeTime: number): void {
    let write = 0;
    for (let i = 0; i < this.activeNotes.length; i++) {
      const entry = this.activeNotes[i];
      if (entry.end <= beforeTime) {
        this.sources.delete(entry.source);
        for (const node of entry.nodes) {
          try {
            node.disconnect();
          } catch {
            // Already disconnected.
          }
        }
      } else {
        this.activeNotes[write++] = entry;
      }
    }
    this.activeNotes.length = write;
  }

  dispose(): void {
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
    }
    for (const entry of this.activeNotes) {
      for (const node of entry.nodes) {
        try {
          node.disconnect();
        } catch {
          // Already disconnected.
        }
      }
    }
    this.activeNotes.length = 0;
    this.sources.clear();
    this.held.clear();
    for (const node of [this.output, this.limiter, this.glue, this.rumble, this.drumComp, this.drums, this.reverb, this.reverbReturn]) {
      node.disconnect();
    }
  }

  private buffer(key: string): AudioBuffer {
    let cache = buffers.get(this.context);
    if (!cache) {
      cache = new Map();
      buffers.set(this.context, cache);
    }
    let found = cache.get(key);
    if (!found) {
      const channels = sampleFor(key, this.context.sampleRate);
      const buffer = this.context.createBuffer(channels.length, channels[0].length, this.context.sampleRate);
      channels.forEach((data, channel) => buffer.copyToChannel(data, channel));
      cache.set(key, buffer);
      found = buffer;
    }
    return found;
  }

  private choke(voice: MusicVoice, time: number, release: number): void {
    const previous = this.held.get(voice);
    if (!previous || previous.end <= time) return;
    previous.gains.forEach((gain, index) => {
      gain.gain.cancelScheduledValues(time);
      gain.gain.setValueAtTime(previous.levels[index], time);
      gain.gain.linearRampToValueAtTime(0, time + release);
    });
    for (const source of previous.sources) {
      try {
        source.stop(time + release + 0.01);
      } catch {
        // Already stopped.
      }
    }
  }

  /** Plays a note at `time`; `from` seconds of it already gone when joining part-way. */
  play(note: MusicNote, time: number, speed = 1, from = 0): void {
    const mix = MIX[note.voice];
    if (!mix) return;
    const ctx = this.context;
    const skip = Math.max(0, from);
    const duration = Math.max(0.01, (note.duration - skip) / speed);
    const end = time + duration;

    // A closed hi-hat or foot pedal chick chokes any ringing open hi-hat, just like a real hi-hat stand.
    if (note.voice === "hat" || note.voice === "hat-pedal") this.choke("open-hat", time, 0.018);
    if (mix.mono) this.choke(note.voice, time, mix.release);

    const keys = noteSampleKeys(note);
    const gains: GainNode[] = [];
    const started: AudioBufferSourceNode[] = [];
    const levels: number[] = [];

    for (const key of keys) {
      const buffer = this.buffer(key);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      if (note.detune) source.playbackRate.value = 2 ** (note.detune / 1200);
      const gain = ctx.createGain();
      const level = note.velocity * mix.level;
      const startOffset = skip;
      const tail = buffer.duration - startOffset;
      if (tail <= 0.004) continue;

      if (startOffset > 0) {
        gain.gain.setValueAtTime(0, time);
        gain.gain.linearRampToValueAtTime(level, time + 0.012);
      } else {
        gain.gain.setValueAtTime(level, time);
      }

      const stopAt = mix.oneShot ? time + tail : Math.min(end + mix.release, time + tail);
      if (!mix.oneShot && end < time + tail) {
        gain.gain.setValueAtTime(level, Math.max(time, end));
        gain.gain.linearRampToValueAtTime(0, stopAt);
      }

      let dest: AudioNode = this.drums;
      const noteNodes: AudioNode[] = [source, gain];
      if (note.pan && typeof ctx.createStereoPanner === "function") {
        const panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, note.pan));
        panner.connect(dest);
        dest = panner;
        noteNodes.push(panner);
      }

      source.connect(gain);
      gain.connect(dest);
      if (mix.reverb > 0) {
        const send = ctx.createGain();
        send.gain.value = mix.reverb;
        gain.connect(send);
        send.connect(this.reverb);
        noteNodes.push(send);
      }

      this.sources.add(source);
      this.activeNotes.push({ end: stopAt + 0.02, nodes: noteNodes, source });
      source.onended = () => {
        this.sources.delete(source);
        for (const node of noteNodes) {
          try {
            node.disconnect();
          } catch {
            // Already disconnected.
          }
        }
      };
      source.start(time, startOffset);
      source.stop(stopAt + 0.01);

      gains.push(gain);
      started.push(source);
      levels.push(level);
    }

    if (mix.mono && started.length > 0) {
      this.held.set(note.voice, { gains, sources: started, levels, end: time + (started[0].buffer?.duration ?? duration) });
    }
  }
}
