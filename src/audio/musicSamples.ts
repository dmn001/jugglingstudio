/**
 * A synthesised drum room reverb plus lightweight fallback drums for headless Node tests when WAV assets are not
 * fetched. Everything is seeded and deterministic so live playback and video export match.
 */

export type SampleRate = number;
export type Samples = Float32Array<ArrayBuffer>;

/** A seeded generator of white noise in [-1, 1). */
export function seededNoise(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2147483648 - 1;
  };
}

/** One second-order filter section (RBJ cookbook), transposed direct form II. */
export class Biquad {
  private z1 = 0;
  private z2 = 0;
  private constructor(
    private readonly b0: number, private readonly b1: number, private readonly b2: number,
    private readonly a1: number, private readonly a2: number,
  ) {}

  private static make(sr: number, frequency: number, q: number,
    coefficients: (cos: number, alpha: number) => [number, number, number, number, number, number]): Biquad {
    const w = 2 * Math.PI * Math.min(frequency, sr * 0.45) / sr;
    const [b0, b1, b2, a0, a1, a2] = coefficients(Math.cos(w), Math.sin(w) / (2 * q));
    return new Biquad(b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0);
  }

  static lowpass(sr: number, frequency: number, q = Math.SQRT1_2): Biquad {
    return Biquad.make(sr, frequency, q, (c, a) => [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a]);
  }

  static highpass(sr: number, frequency: number, q = Math.SQRT1_2): Biquad {
    return Biquad.make(sr, frequency, q, (c, a) => [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a]);
  }

  /** Band-pass with 0 dB at the centre frequency. */
  static bandpass(sr: number, frequency: number, q: number): Biquad {
    return Biquad.make(sr, frequency, q, (c, a) => [a, 0, -a, 1 + a, -2 * c, 1 - a]);
  }

  static peaking(sr: number, frequency: number, q: number, gainDb: number): Biquad {
    const A = 10 ** (gainDb / 40);
    return Biquad.make(sr, frequency, q, (c, a) => [1 + a * A, -2 * c, 1 - a * A, 1 + a / A, -2 * c, 1 - a / A]);
  }

  process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

function filtered(data: Samples, ...filters: Biquad[]): Samples {
  for (let i = 0; i < data.length; i++) {
    let x = data[i];
    for (const filter of filters) x = filter.process(x);
    data[i] = x;
  }
  return data;
}

function noiseBuffer(length: number, seed: number): Samples {
  const random = seededNoise(seed);
  const data = new Float32Array(length);
  for (let i = 0; i < length; i++) data[i] = random();
  return data;
}

/** Scales a sample so its loudest point sits at `peak`, and fades its last few ms. */
function finish(data: Samples, sr: number, peak = 0.9): Samples {
  let max = 0;
  for (let i = 0; i < data.length; i++) max = Math.max(max, Math.abs(data[i]));
  const scale = max > 0 ? peak / max : 0;
  const fade = Math.min(data.length, Math.round(sr * 0.008));
  for (let i = 0; i < data.length; i++) {
    const tail = data.length - i;
    data[i] *= scale * (tail < fade ? tail / fade : 1);
  }
  return data;
}

const env = (t: number, attack: number, decay: number) =>
  t < attack ? t / attack : Math.exp(-(t - attack) / decay);

/** A pitch-swept sine, the body of every fallback drum. */
function sweptSine(sr: number, length: number, from: number, to: number, sweep: number,
  amplitude: (t: number) => number, out = new Float32Array(length), gain = 1): Samples {
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const t = i / sr;
    phase += 2 * Math.PI * (to + (from - to) * Math.exp(-t / sweep)) / sr;
    out[i] += Math.sin(phase) * amplitude(t) * gain;
  }
  return out;
}

/** Six detuned square waves: the metallic partial cluster of a fallback hat or cymbal. */
function metallic(sr: number, length: number, base: number, seed: number): Samples {
  const ratios = [1, 1.483, 1.932, 2.546, 2.630, 3.897];
  const random = seededNoise(seed);
  const phases = ratios.map(() => (random() + 1) * Math.PI);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (let k = 0; k < ratios.length; k++) sum += Math.sign(Math.sin(phases[k] + 2 * Math.PI * base * ratios[k] * i / sr));
    out[i] = sum / ratios.length;
  }
  return out;
}

export type DrumKind =
  | "kick"
  | "snare"
  | "snare-ghost"
  | "hat"
  | "hat-pedal"
  | "open-hat"
  | "crash"
  | "crash-choke"
  | "splash"
  | "ride"
  | "tom-hi"
  | "tom-mid"
  | "tom-floor";

/**
 * Fallback synthesised drum hits used only when WAV samples are unavailable (e.g. headless
 * Node unit tests). In the browser, CC0 Big Rusty Drums studio WAVs are loaded instead.
 */
export function renderDrum(kind: DrumKind, sr: SampleRate, seed = 1): Samples {
  const n = (seconds: number) => Math.ceil(seconds * sr);
  switch (kind) {
    case "kick": {
      const length = n(0.45);
      const out = sweptSine(sr, length, 165, 50, 0.028, t => env(t, 0.001, 0.14));
      const click = filtered(noiseBuffer(length, seed), Biquad.highpass(sr, 2200));
      for (let i = 0; i < length; i++) out[i] = Math.tanh(1.6 * (out[i] + click[i] * Math.exp(-i / sr / 0.0015) * 0.65));
      return finish(out, sr, 0.95);
    }
    case "snare":
    case "snare-ghost": {
      const ghost = kind === "snare-ghost";
      const length = n(ghost ? 0.22 : 0.38);
      const out = sweptSine(sr, length, 240, 188, 0.018, t => env(t, 0.001, ghost ? 0.035 : 0.055), undefined, 0.8);
      const wires = filtered(noiseBuffer(length, seed + 7), Biquad.highpass(sr, 1600), Biquad.lowpass(sr, 10000));
      for (let i = 0; i < length; i++) {
        out[i] = Math.tanh((ghost ? 1.1 : 1.5) * (out[i] + wires[i] * env(i / sr, 0.001, ghost ? 0.07 : 0.14) * 0.9));
      }
      return finish(out, sr, ghost ? 0.7 : 0.92);
    }
    case "hat":
    case "hat-pedal":
    case "open-hat": {
      const open = kind === "open-hat";
      const pedal = kind === "hat-pedal";
      const length = n(open ? 0.7 : pedal ? 0.14 : 0.15);
      const metal = metallic(sr, length, (pedal ? 290 : 317) + (seed % 3) * 3, seed);
      const air = noiseBuffer(length, seed + 11);
      for (let i = 0; i < length; i++) metal[i] = metal[i] * 0.75 + air[i] * 0.35;
      filtered(metal, Biquad.highpass(sr, pedal ? 5200 : 7000, 0.9), Biquad.bandpass(sr, pedal ? 8200 : 10500, 0.7));
      for (let i = 0; i < length; i++) metal[i] *= env(i / sr, pedal ? 0.002 : 0.0008, open ? 0.24 : pedal ? 0.024 : 0.03);
      return finish(metal, sr, pedal ? 0.72 : 0.8);
    }
    case "crash":
    case "crash-choke":
    case "splash": {
      const choke = kind === "crash-choke";
      const splash = kind === "splash";
      const length = n(choke ? 0.45 : splash ? 0.9 : 2.6);
      const metal = metallic(sr, length, splash ? 430 : 297, seed + 2);
      const air = noiseBuffer(length, seed + 13);
      for (let i = 0; i < length; i++) metal[i] = metal[i] * 0.4 + air[i] * 0.8;
      filtered(metal, Biquad.highpass(sr, splash ? 3800 : 2600), Biquad.lowpass(sr, 12500));
      for (let i = 0; i < length; i++) {
        const t = i / sr;
        const gate = choke && t > 0.18 ? Math.exp(-(t - 0.18) / 0.04) : 1;
        metal[i] *= env(t, 0.003, choke ? 0.35 : splash ? 0.26 : 0.95) * gate;
      }
      return finish(metal, sr, 0.82);
    }
    case "ride": {
      const length = n(2);
      const metal = metallic(sr, length, 412, seed);
      const air = noiseBuffer(length, seed + 5);
      for (let i = 0; i < length; i++) metal[i] = metal[i] * 0.5 + air[i] * 0.5;
      filtered(metal, Biquad.highpass(sr, 3800), Biquad.lowpass(sr, 13000));
      const out = new Float32Array(length);
      for (const [frequency, level, decay] of [[2350, 0.35, 0.55], [3520, 0.22, 0.4]]) {
        sweptSine(sr, length, frequency, frequency, 1, t => env(t, 0.001, decay), out, level);
      }
      for (let i = 0; i < length; i++) out[i] += metal[i] * env(i / sr, 0.001, 0.65) * 0.7;
      return finish(out, sr, 0.78);
    }
    case "tom-hi":
    case "tom-mid":
    case "tom-floor": {
      const f0 = kind === "tom-hi" ? 165 : kind === "tom-mid" ? 120 : 82;
      const length = n(0.65);
      const out = sweptSine(sr, length, f0 * 1.5, f0, 0.045, t => env(t, 0.001, 0.24));
      const stick = filtered(noiseBuffer(length, seed + Math.round(f0)), Biquad.lowpass(sr, 2600));
      for (let i = 0; i < length; i++) out[i] = Math.tanh(1.25 * (out[i] + stick[i] * env(i / sr, 0.0008, 0.012) * 0.55));
      return finish(out, sr, 0.9);
    }
  }
}

/**
 * A stereo reverb tail: decorrelated noise in each ear, decaying exponentially and
 * getting darker as it goes, after a short pre-delay.
 */
export function renderReverbImpulse(sr: SampleRate, seconds: number, darkness: number, predelay: number, seed: number): [Samples, Samples] {
  const length = Math.ceil((seconds + predelay) * sr);
  const offset = Math.floor(predelay * sr);
  return [0, 1].map(channel => {
    const random = seededNoise(seed + channel * 7919);
    const data = new Float32Array(length);
    let low = 0;
    for (let i = offset; i < length; i++) {
      const t = (i - offset) / sr;
      const progress = t / seconds;
      const coefficient = Math.max(0.03, 0.9 - darkness * progress * 0.85);
      low += coefficient * (random() - low);
      data[i] = low * Math.exp(-6.9 * progress) * (t < 0.01 ? t / 0.01 : 1);
    }
    return finish(data, sr, 0.5);
  }) as [Samples, Samples];
}
