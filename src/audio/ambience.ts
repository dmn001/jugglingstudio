import type { LocationId } from "../scene/locations";
import { WAVE_PERIOD, waveCycle, waveSize } from "../simulation/waveTiming";

/**
 * The sound of the place a routine is filmed in, synthesised like the rest of the app's
 * sound: no recordings. Each location has a bed - filtered noise whose level drifts, for wind,
 * waves, traffic or a settled audience - and, for some, occasional sounds over it: birdsong
 * on the lawn, gulls on the beach, a horn or a far-off siren on the rooftop, a cough in the
 * conference room, balls bouncing round the gym. The same code plays it live and renders it
 * into an export, and the occasional sounds come from a seeded sequence, so an export of a
 * routine sounds the same every time.
 */

/** One band of a bed: noise through a filter, at a level that drifts with slow sine waves. */
type Layer = {
  filter: BiquadFilterType;
  frequency: number;
  q?: number;
  gain: number;
  /** Slow level swells, as [frequency in hertz, depth]; their depths add up to less than `gain`. */
  swells?: readonly (readonly [number, number])[];
};

type Bed = { layers: readonly Layer[]; hum?: { frequency: number; gain: number } };

// A light breeze in the trees: mostly the rustle of leaves, with the air moving under it and
// a trace of low rumble. The gusts are shallow and out of step with one another: a deep, low
// rush rising and falling every dozen seconds or so was heard as waves breaking. The rustle is
// a narrow band that comes and goes, and the air is soft and dark: a broad, steady band of
// bright noise (once 3.2 kHz, wide open) was heard as static.
const OPEN_AIR: Bed = {
  layers: [
    { filter: "bandpass", frequency: 2200, q: 1.4, gain: 0.0032, swells: [[0.17, 0.0012], [0.37, 0.0008], [0.061, 0.0007]] },
    { filter: "lowpass", frequency: 650, gain: 0.012, swells: [[0.083, 0.0028], [0.21, 0.0021]] },
    { filter: "lowpass", frequency: 160, gain: 0.0085 },
  ],
};

const BEDS: Record<LocationId, Bed> = {
  "lawn": OPEN_AIR,
  "park": OPEN_AIR,
  // A calm sea at sunset: small waves spilling all along the shore, out of step with one another,
  // so a soft wash that never quite stops, rising and falling a little; the faint fizz of foam
  // further along the beach; and the sea's low murmur under it. The wave in front of the camera
  // is its own sound (see playWaveCrash), timed to it breaking on screen. Half the level it
  // once had (6 dB down): measured at -42 dB it sat 5 dB over the lawn and read as hiss.
  "beach": {
    layers: [
      { filter: "lowpass", frequency: 520, gain: 0.015, swells: [[0.09, 0.004], [0.137, 0.003]] },
      { filter: "bandpass", frequency: 1300, q: 0.5, gain: 0.0055, swells: [[0.11, 0.0025], [0.173, 0.0015]] },
      { filter: "bandpass", frequency: 5200, q: 0.6, gain: 0.00175, swells: [[0.071, 0.00075]] },
      { filter: "lowpass", frequency: 140, gain: 0.01, swells: [[0.04, 0.003]] },
    ],
  },
  // A city from high up: the low roar of traffic far below rising and falling, and wind.
  "rooftop": {
    layers: [
      { filter: "lowpass", frequency: 160, gain: 0.09, swells: [[0.03, 0.02]] },
      { filter: "bandpass", frequency: 650, q: 0.9, gain: 0.022, swells: [[0.045, 0.012], [0.11, 0.006]] },
      { filter: "lowpass", frequency: 450, gain: 0.02, swells: [[0.09, 0.012]] },
    ],
  },
  // A hushed audience in a big room: the air handling and the soft, steady sound of people
  // settled in their seats. Steady on purpose: a murmur that rose and fell was heard as waves,
  // and synthesised chatter as a loop. The audience's part is the applause (see APPLAUSE).
  "conference-room": {
    layers: [
      { filter: "bandpass", frequency: 500, q: 0.7, gain: 0.012 },
      { filter: "lowpass", frequency: 140, gain: 0.022 },
    ],
  },
  // A big hall with people in it: a quieter murmur and the hall's own low rumble.
  "sports-hall": {
    layers: [
      { filter: "bandpass", frequency: 450, q: 0.9, gain: 0.008 },
      { filter: "lowpass", frequency: 120, gain: 0.03 },
    ],
  },

  // An empty court: ventilation and the hum of the lights.
  "squash-court": {
    layers: [{ filter: "lowpass", frequency: 200, gain: 0.03 }],
    hum: { frequency: 100, gain: 0.003 },
  },
  // A studio is built to be quiet: only a trace of room tone.
  "studio": {
    layers: [{ filter: "lowpass", frequency: 160, gain: 0.012 }],
    hum: { frequency: 50, gain: 0.0015 },
  },
};

export type AmbienceEventKind = "chirp" | "gull" | "horn" | "siren" | "cough" | "thud";

/** One kind of occasional sound and how far apart, in seconds, it comes. */
type Occasional = { kind: AmbienceEventKind; minGap: number; maxGap: number };

const OCCASIONAL: Record<LocationId, readonly Occasional[]> = {
  "lawn": [{ kind: "chirp", minGap: 1.5, maxGap: 6 }],
  "park": [{ kind: "chirp", minGap: 1.5, maxGap: 6 }],
  "beach": [{ kind: "gull", minGap: 9, maxGap: 22 }],
  "rooftop": [{ kind: "horn", minGap: 14, maxGap: 40 }, { kind: "siren", minGap: 50, maxGap: 110 }],
  "conference-room": [{ kind: "cough", minGap: 8, maxGap: 24 }],
  "sports-hall": [{ kind: "thud", minGap: 0.8, maxGap: 3.5 }],
  "squash-court": [],
  "studio": [],
};

/** One occasional sound: when it starts, what it is, and a number in [0, 1) that varies it. */
export type AmbienceEvent = { time: number; kind: AmbienceEventKind; variant: number };

/**
 * Where a location's occasional sounds have got to: each kind's next time and its own run of
 * numbers, so planning a few seconds at a time gives exactly what planning it all at once does.
 */
export type AmbienceEventState = { randoms: (() => number)[]; next: number[] };

/** Starts a location's occasional sounds from `startTime`, seeded so they repeat. */
export function createAmbienceEvents(location: LocationId, startTime: number, seed: number): AmbienceEventState {
  const randoms = OCCASIONAL[location].map((_, index) => seededRandom(seed + index * 0x2545f491));
  // The first of each comes part-way into its usual gap, so a place does not open on one.
  const next = OCCASIONAL[location].map(({ minGap, maxGap }, index) => startTime + minGap * 0.5 + randoms[index]() * (maxGap - minGap));
  return { randoms, next };
}

/** The occasional sounds due before `until`, in time order, moving the state on past them. */
export function planAmbienceEvents(location: LocationId, state: AmbienceEventState, until: number): AmbienceEvent[] {
  const events: AmbienceEvent[] = [];
  OCCASIONAL[location].forEach(({ kind, minGap, maxGap }, index) => {
    while (state.next[index] < until) {
      const random = state.randoms[index];
      events.push({ time: state.next[index], kind, variant: random() });
      state.next[index] += minGap + random() * (maxGap - minGap);
    }
  });
  return events.sort((a, b) => a.time - b.time);
}

/** Where a routine is at each moment: the location from `time` until the next entry's. */
export type AmbienceSegment = { time: number; location: LocationId };

/**
 * The locations a routine passes through, in seconds from its start, for its export's
 * soundtrack: each line's own location (the fallback where it names none), and a turn's
 * new location from the middle of its spin. Runs of one location are joined.
 */
export function ambienceTimeline(
  lines: readonly { startBeat: number; location?: LocationId; locationSwitch?: { beat: number; location: LocationId } }[],
  fallback: LocationId,
  secondsAt: (beat: number) => number,
): AmbienceSegment[] {
  const points: AmbienceSegment[] = [];
  for (const line of lines) {
    points.push({ time: secondsAt(line.startBeat), location: line.location ?? fallback });
    if (line.locationSwitch) points.push({ time: secondsAt(line.locationSwitch.beat), location: line.locationSwitch.location });
  }
  if (points.length === 0) return [{ time: 0, location: fallback }];
  points.sort((a, b) => a.time - b.time);
  points[0] = { ...points[0], time: 0 };
  return points.filter((point, index) => index === 0 || point.location !== points[index - 1].location);
}

/**
 * How much the whole ambience is raised over the levels written in the tables above, which
 * are kept relative to one another: at the slider's 60 % this puts a bed some 30 dB under
 * full scale, under the catches but plainly there.
 */
const AMBIENCE_LEVEL = 4;

/** How long a bed takes to come in and to go, in seconds: a change of place crossfades. */
const BED_FADE = 1.2;

/**
 * A playing bed, which fades out and stops from `when`. Sounds that belong to the place (the
 * beach's waves) go into `input`, so they fade and fall silent with it when the place changes.
 */
export type AmbienceBed = { input: AudioNode; stop(when: number): void };

/** Starts a location's bed at `when`, fading in over `fadeIn` seconds. */
export function startAmbienceBed(
  context: BaseAudioContext,
  output: AudioNode,
  location: LocationId,
  noise: AudioBuffer,
  when: number,
  fadeIn = BED_FADE,
): AmbienceBed {
  const bed = BEDS[location];
  // Every gain that fades a sound in starts silent before its first scheduled value too: a sound
  // starting between two samples otherwise plays its first sample at full volume, as a click.
  const master = context.createGain();
  master.gain.value = 0;
  master.gain.setValueAtTime(0, when);
  master.gain.linearRampToValueAtTime(1, when + fadeIn);
  master.connect(output);
  const sources: AudioScheduledSourceNode[] = [];
  bed.layers.forEach((layer, index) => {
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = layer.filter;
    filter.frequency.value = layer.frequency;
    if (layer.q !== undefined) filter.Q.value = layer.q;
    const level = context.createGain();
    level.gain.value = layer.gain;
    for (const [frequency, depth] of layer.swells ?? []) {
      const swell = context.createOscillator();
      swell.frequency.value = frequency;
      const amount = context.createGain();
      amount.gain.value = depth;
      swell.connect(amount).connect(level.gain);
      sources.push(swell);
    }
    source.connect(filter).connect(level).connect(master);
    // Each layer starts at its own point in the noise, so no two are the same noise.
    source.start(when, (index * 1.37) % noise.duration);
    sources.push(source);
  });
  if (bed.hum) {
    const hum = context.createOscillator();
    hum.frequency.value = bed.hum.frequency;
    const level = context.createGain();
    level.gain.value = bed.hum.gain;
    hum.connect(level).connect(master);
    sources.push(hum);
  }
  for (const source of sources) if (!(source instanceof AudioBufferSourceNode)) source.start(when);
  return {
    input: master,
    stop(at: number) {
      const from = Math.max(at, when);
      // Held at whatever level the fade-in has reached by then, which `gain.value` cannot
      // say for a time ahead (an export schedules every stop before it renders).
      if (typeof master.gain.cancelAndHoldAtTime === "function") {
        master.gain.cancelAndHoldAtTime(from);
      } else {
        master.gain.cancelScheduledValues(from);
        master.gain.setValueAtTime(from >= when + fadeIn ? 1 : (from - when) / fadeIn, from);
      }
      master.gain.linearRampToValueAtTime(0, from + BED_FADE);
      for (const source of sources) source.stop(from + BED_FADE + 0.05);
    },
  };
}

/**
 * The places with an audience to clap: how many people, and how loud the room's applause is.
 * Only the conference room's competition crowd claps.
 */
type Audience = {
  /** People near enough to hear one by one. */
  clappers: number;
  gain: number;
  /** The rest of the crowd, too many to tell apart: a level for their wash of claps. */
  wash: number;
  /** How long the room rings on after a sound, in seconds. */
  reverbSeconds: number;
};

const APPLAUSE: Partial<Record<LocationId, Audience>> = {
  "conference-room": { clappers: 24, gain: 0.021, wash: 0.021, reverbSeconds: 1.8 },
};

/** How long the room's clapping (see crowdClapping) lasts, in seconds: the longest round, and more. */
const CLAPPING_SECONDS = 9;

/** Each context's recording of the room clapping, made once. */
const clappings = new WeakMap<BaseAudioContext, AudioBuffer>();

/**
 * The rest of the room clapping, beyond the people near enough to hear one by one: a hundred
 * and more pairs of hands, each at its own pace, pitch and place across the room, worked out
 * sample by sample, since that many claps as audio nodes would be thousands at once. Every
 * clap is a sharp crack of noise ringing briefly at the pitch of that person's cupped hands;
 * the people further back sound duller. Made once for each audio context (a few hundredths of
 * a second), and played under each round with its own swell and fade (see playApplause).
 */
export function crowdClapping(context: BaseAudioContext): AudioBuffer {
  const made = clappings.get(context);
  if (made) return made;
  const rate = context.sampleRate;
  const frames = Math.ceil(rate * CLAPPING_SECONDS);
  const buffer = context.createBuffer(2, frames, rate);
  const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
  const random = seededRandom(0x2f6b8a13);
  const clapFrames = Math.ceil(rate * 0.035);
  const ring = new Float32Array(clapFrames);
  // The cracks are cut from one table of noise, which is far quicker than a fresh number a sample.
  const table = new Float32Array(1 << 16);
  for (let i = 0; i < table.length; i++) table[i] = random() * 2 - 1;
  for (let person = 0; person < 100; person++) {
    // A two-pole resonance at the pitch of this person's hands (cupped low, flat high).
    const pitch = 800 + random() * 2000;
    const q = 1.8 + random() * 3;
    const w = (2 * Math.PI * pitch) / rate;
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    const b0 = alpha / a0, b2 = -alpha / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - alpha) / a0;
    // Further back: quieter, duller, and nearer the middle.
    const distance = random();
    const dull = 0.25 + 0.6 * (1 - distance);
    const loudness = 0.5 * (1 - 0.6 * distance) * (0.6 + random() * 0.4);
    const pan = (random() * 2 - 1) * (1 - 0.5 * distance);
    const gainLeft = Math.cos((pan + 1) * Math.PI / 4) * loudness;
    const gainRight = Math.sin((pan + 1) * Math.PI / 4) * loudness;
    const pace = 3.6 + random() * 2.2;
    for (let at = random() / pace; at < CLAPPING_SECONDS - 0.04;) {
      const start = Math.floor(at * rate);
      const fall = Math.exp(-1 / ((0.005 + random() * 0.01) * rate));
      let envelope = 0.6 + random() * 0.4;
      let read = Math.floor(random() * table.length);
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0, low = 0;
      for (let i = 0; i < clapFrames; i++) {
        const x = table[read++ & 0xffff] * envelope;
        envelope *= fall;
        const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1; x1 = x; y2 = y1; y1 = y;
        // The resonance, with some of the raw crack over it, softened with distance.
        low += (y * 2.2 + x * 0.5 - low) * dull;
        ring[i] = low;
      }
      for (let i = 0; i < clapFrames && start + i < frames; i++) {
        left[start + i] += ring[i] * gainLeft;
        right[start + i] += ring[i] * gainRight;
      }
      at += (1 / pace) * (0.86 + random() * 0.28);
    }
  }
  clappings.set(context, buffer);
  return buffer;
}

/** Vowels for the crowd's cheering, as their two lowest formants in hertz: "oo", "oh", "ah", "eh", "ay". */
const CHEER_VOWELS: readonly (readonly [number, number])[] = [[320, 870], [570, 840], [730, 1090], [530, 1840], [660, 1700]];

/**
 * Voices in the crowd over a big round: whoops and a ragged "yeah" from a dozen or so people,
 * each a voice of its own pitch rising as it calls out and falling away, through the shape of
 * a vowel, with the breath in it; a bigger round, more voices and louder.
 */
function playCheers(
  context: BaseAudioContext,
  output: AudioNode,
  noise: AudioBuffer,
  time: number,
  length: number,
  strength: number,
  level: number,
  random: () => number,
): void {
  const voices = Math.round(4 + strength * 9);
  // Softens the edge of the buzzing voices, as a room full of people does.
  const soften = context.createBiquadFilter();
  soften.type = "lowpass";
  soften.frequency.value = 3000;
  soften.connect(output);
  for (let voice = 0; voice < voices; voice++) {
    const start = time + 0.15 + Math.pow(random(), 1.4) * 0.9;
    const end = Math.min(time + length * 0.85, start + 0.5 + random() * (1 + strength));
    const pitch = random() < 0.55 ? 115 + random() * 70 : 210 + random() * 110;
    const [f1, f2] = CHEER_VOWELS[Math.floor(random() * CHEER_VOWELS.length)];
    const tone = context.createOscillator();
    tone.type = "sawtooth";
    // Called out: up as it starts, held, and falling away at the end.
    tone.frequency.setValueAtTime(pitch, start);
    tone.frequency.exponentialRampToValueAtTime(pitch * (1.25 + random() * 0.35), start + 0.18);
    tone.frequency.setValueAtTime(pitch * 1.3, Math.max(start + 0.2, end - 0.35));
    tone.frequency.exponentialRampToValueAtTime(pitch * 0.85, end);
    const wobble = context.createOscillator();
    wobble.frequency.value = 4.5 + random() * 2;
    const wobbleDepth = context.createGain();
    wobbleDepth.gain.value = pitch * 0.02;
    wobble.connect(wobbleDepth).connect(tone.frequency);
    const breath = context.createBufferSource();
    breath.buffer = noise;
    breath.loop = true;
    const breathLevel = context.createGain();
    breathLevel.gain.value = 0.35;
    const mouth = context.createGain();
    mouth.gain.value = 0;
    mouth.gain.setValueAtTime(0, start);
    mouth.gain.linearRampToValueAtTime(level * (0.5 + random() * 0.5), start + 0.08);
    mouth.gain.setValueAtTime(level * 0.8, Math.max(start + 0.09, end - 0.3));
    mouth.gain.linearRampToValueAtTime(0, end);
    const place = context.createStereoPanner();
    place.pan.value = (random() * 2 - 1) * 0.85;
    mouth.connect(place).connect(soften);
    // The vowel: the two formants side by side.
    for (const [formant, weight] of [[f1, 1], [f2, 0.5]] as const) {
      const shape = context.createBiquadFilter();
      shape.type = "bandpass";
      shape.frequency.value = formant * (0.92 + random() * 0.16);
      shape.Q.value = 6;
      const amount = context.createGain();
      amount.gain.value = weight;
      tone.connect(shape);
      breath.connect(breathLevel).connect(shape);
      shape.connect(amount).connect(mouth);
    }
    tone.start(start);
    wobble.start(start);
    breath.start(start, random() * (noise.duration - 1));
    for (const source of [tone, wobble, breath]) source.stop(end + 0.05);
  }
}

/** Each context's reverb for each room, made once: a convolver over a decaying burst of noise. */
const reverbs = new WeakMap<BaseAudioContext, Map<string, ConvolverNode>>();

/** The room's own reverb, feeding `output`, for sounds sent into it. */
function roomReverb(context: BaseAudioContext, output: AudioNode, seconds: number): ConvolverNode {
  let rooms = reverbs.get(context);
  if (!rooms) {
    rooms = new Map();
    reverbs.set(context, rooms);
  }
  const key = String(seconds);
  let reverb = rooms.get(key);
  if (!reverb) {
    const frames = Math.ceil(context.sampleRate * seconds);
    const impulse = context.createBuffer(2, frames, context.sampleRate);
    const random = seededRandom(0x1b873593 + frames);
    // A short gap before the first reflections, then a smooth exponential tail, darker as it dies.
    const gap = Math.round(context.sampleRate * 0.012);
    for (let channel = 0; channel < 2; channel++) {
      const data = impulse.getChannelData(channel);
      let smoothed = 0;
      for (let index = gap; index < frames; index++) {
        const t = index / frames;
        const brightness = 0.6 - 0.5 * t;
        smoothed += ((random() * 2 - 1) - smoothed) * brightness;
        data[index] = smoothed * Math.exp(-6.9 * t);
      }
    }
    reverb = context.createConvolver();
    reverb.buffer = impulse;
    const level = context.createGain();
    level.gain.value = 0.5;
    reverb.connect(level).connect(output);
    rooms.set(key, reverb);
  }
  return reverb;
}

/** A round of applause: when it starts, and how big (about 0.5 for a 180, 1 for a 720, more at the end). */
export type ApplauseCue = { time: number; strength: number };

/**
 * When the audience claps during a routine: as each turn is caught and the pattern is going
 * again, bigger for more turns, and a longer round when the routine ends. `secondsAt` turns a
 * beat into seconds from the routine's start.
 */
export function applauseCues(
  turns: readonly { resumeBeat: number; ballCount: number; turns: number }[],
  endBeat: number | undefined,
  secondsAt: (beat: number) => number,
): ApplauseCue[] {
  const cues = turns.map(turn => ({ time: secondsAt(applauseBeat(turn)), strength: turnApplause(turn.turns) }));
  if (endBeat !== undefined) cues.push({ time: secondsAt(endBeat), strength: 1.3 });
  return cues.sort((a, b) => a.time - b.time);
}

/** The beat a turn's applause starts on: once every prop is caught and the pattern is running again. */
export function applauseBeat(turn: { resumeBeat: number; ballCount: number }): number {
  return turn.resumeBeat + turn.ballCount;
}

/** How big a turn's applause is, from how many full turns it makes. */
export function turnApplause(turns: number): number {
  return Math.min(1, 0.45 + 0.3 * turns);
}

/**
 * One round of applause from a location's audience, from `time`. The people nearest the stage
 * clap one by one, each at their own pace, with every clap a little different, joining in over
 * the first moments, slowing a touch as they go and stopping at their own time; behind them the
 * rest of the room claps too (see crowdClapping); a good round brings whoops and cheers; and all
 * of it rings in the room's own reverb. A big round (the end of a routine) gets a whistle or two.
 * Places with no audience stay quiet.
 */
export function playApplause(
  context: BaseAudioContext,
  output: AudioNode,
  noise: AudioBuffer,
  location: LocationId,
  time: number,
  strength: number,
): void {
  const crowd = APPLAUSE[location];
  if (!crowd) return;
  const random = seededRandom(Math.round(time * 1000) ^ 0x7f4a7c15);
  const length = 2.4 + strength * 2.4;
  const room = roomReverb(context, output, crowd.reverbSeconds);
  const send = context.createGain();
  send.gain.value = 0.7;
  send.connect(room);
  const dry = context.createGain();
  dry.gain.value = 1;
  dry.connect(output);
  dry.connect(send);

  // The rest of the room: the whole crowd clapping, bursting in within a moment of the catch,
  // holding, and thinning away; quieter as a share of it stops (see crowdClapping), from a
  // different place in the recording each round, so no two rounds are alike.
  const clapping = crowdClapping(context);
  const wash = context.createBufferSource();
  wash.buffer = clapping;
  const washLevel = context.createGain();
  const peak = crowd.wash * strength;
  washLevel.gain.value = 0;
  washLevel.gain.setValueAtTime(0, time);
  washLevel.gain.setTargetAtTime(peak, time, 0.12);
  washLevel.gain.setValueAtTime(peak, time + length * 0.35);
  washLevel.gain.setTargetAtTime(0, time + length * 0.35, length * 0.2);
  wash.connect(washLevel).connect(dry);
  const offset = random() * Math.max(0, CLAPPING_SECONDS - length * 1.15);
  wash.start(time, offset);
  wash.stop(time + Math.min(length * 1.15, CLAPPING_SECONDS - offset));

  // The people nearest the stage, one pair of hands at a time: a sharp crack ringing briefly
  // at the pitch of their hands, cupped low and hollow or flat high and bright.
  for (let person = 0; person < crowd.clappers; person++) {
    const hands = context.createBiquadFilter();
    hands.type = "bandpass";
    hands.frequency.value = 800 + random() * 2000;
    hands.Q.value = 1.8 + random() * 3;
    const crack = context.createBiquadFilter();
    crack.type = "highpass";
    crack.frequency.value = 2500;
    const crackLevel = context.createGain();
    crackLevel.gain.value = 0.25;
    const place = context.createStereoPanner();
    place.pan.value = (random() * 2 - 1) * 0.9;
    hands.connect(place);
    crack.connect(crackLevel).connect(place);
    place.connect(dry);
    const loudness = crowd.gain * strength * 1.8 * (0.4 + random() * 0.6);
    const rate = 3.6 + random() * 2.2;
    // Some clap straight away, some a beat later, as they see the catch.
    const start = time + Math.pow(random(), 1.8) * 0.7;
    const stop = time + length * (0.45 + random() * 0.6);
    for (let clap = start; clap < stop;) {
      const progress = (clap - start) / Math.max(0.1, stop - start);
      // Quieter as this person tails off at the end, and no two claps alike.
      const fade = Math.min(1, (stop - clap) / 0.9);
      const level = context.createGain();
      const burst = context.createBufferSource();
      burst.buffer = noise;
      const decay = 0.006 + random() * 0.014;
      level.gain.value = 0;
      level.gain.setValueAtTime(0, clap);
      level.gain.linearRampToValueAtTime(loudness * fade * (0.6 + random() * 0.4), clap + 0.0008);
      level.gain.setTargetAtTime(0, clap + 0.0008, decay);
      burst.connect(level);
      level.connect(hands);
      level.connect(crack);
      burst.start(clap, random() * (noise.duration - 0.1));
      burst.stop(clap + decay * 6 + 0.01);
      // A little slower as the round goes on, and never quite even.
      clap += (1 / rate) * (1 + progress * 0.18) * (0.86 + random() * 0.28);
    }
  }

  // Voices over a good round: whoops and cheers, more of them for more turns and the most at
  // the end of the routine. A small turn gets claps alone.
  if (strength >= 0.7) playCheers(context, dry, noise, time, length, strength, crowd.gain * 0.22 * strength, random);

  // At the end of a routine, a whistle or two over the applause: a rising "wheet" falling away.
  if (strength >= 1.2) {
    for (let whistle = 0; whistle < 2; whistle++) {
      const at = time + 0.4 + random() * 1.6;
      const tone = context.createOscillator();
      const pitch = 1900 + random() * 500;
      tone.frequency.setValueAtTime(pitch, at);
      tone.frequency.exponentialRampToValueAtTime(pitch * 1.55, at + 0.22);
      tone.frequency.setValueAtTime(pitch * 1.55, at + 0.32);
      tone.frequency.exponentialRampToValueAtTime(pitch * 1.15, at + 0.62);
      // Never a pure tone: a quick waver from the lips.
      const waver = context.createOscillator();
      waver.frequency.value = 6 + random() * 3;
      const waverDepth = context.createGain();
      waverDepth.gain.value = pitch * 0.015;
      waver.connect(waverDepth).connect(tone.frequency);
      waver.start(at);
      waver.stop(at + 0.7);
      const level = context.createGain();
      level.gain.value = 0.0001;
      level.gain.setValueAtTime(0.0001, at);
      level.gain.exponentialRampToValueAtTime(crowd.gain * 0.35, at + 0.05);
      level.gain.setValueAtTime(crowd.gain * 0.35, at + 0.5);
      level.gain.exponentialRampToValueAtTime(0.0001, at + 0.66);
      const place = context.createStereoPanner();
      place.pan.value = (random() * 2 - 1) * 0.7;
      tone.connect(level).connect(place).connect(dry);
      tone.start(at);
      tone.stop(at + 0.7);
    }
  }
}

/** The location the routine is in at `time`, from its timeline. */
function locationAt(timeline: readonly AmbienceSegment[], time: number): LocationId | undefined {
  let found: LocationId | undefined;
  for (const segment of timeline) if (segment.time <= time) found = segment.location;
  return found;
}

/**
 * How long before a wave breaks its sound starts, in seconds: a small wave spills, so its
 * "shhh" builds gently as the crest crumbles and peaks as it breaks at the waterline.
 */
const CRASH_LEAD = 0.9;

/**
 * How a wave runs up the sand after it breaks, in seconds, as the swash is drawn (see
 * createSwash in locations.ts): up for a fifth of the wave period, then draining back.
 */
const RUN_UP_SECONDS = WAVE_PERIOD * 0.2;
const DRAIN_SECONDS = WAVE_PERIOD * 0.68;

/** How loud a wave crash plays against the parts it is built from (see playWaveCrash). */
const WAVE_CRASH_LEVEL = 0.5;

/** Where a wave crash's top is rolled off, in hertz: above it is fizz that reads as hiss. */
const WAVE_CRASH_TOP = 4500;

/** A wave's crash: when it starts and how loud, from how far that wave runs up the sand. */
export type WaveCue = { time: number; strength: number };

/** How loud a wave crashes, from 0.65 to 1, the further it runs up the sand the louder. */
function crashStrength(wave: number): number {
  return 0.65 + 0.35 * waveSize(wave);
}

/**
 * When the waves crash during `durationSeconds` of an export, in seconds from its start. The
 * beach is drawn on the renderer's continuous environment clock, which reads `clockStart` at
 * the first frame (0 for a routine's first act; later acts carry it on), so each crash starts
 * a moment before its wave breaks in the picture, whatever the tempo of the line.
 */
export function waveCrashCues(durationSeconds: number, clockStart = 0): WaveCue[] {
  const cues: WaveCue[] = [];
  const lead = CRASH_LEAD / WAVE_PERIOD;
  const from = waveCycle(clockStart) + lead;
  const to = waveCycle(clockStart + durationSeconds) + lead;
  for (let wave = Math.floor(from) + 1; wave <= to; wave++) {
    const clockAt = ((wave - lead) - waveCycle(0)) * WAVE_PERIOD;
    cues.push({ time: clockAt - clockStart, strength: crashStrength(wave) });
  }
  return cues;
}

/**
 * The wave in front of the camera, from `time`, which is CRASH_LEAD before it breaks. A small
 * spilling wave, not a dumper: no crack, only a soft "shhh" that builds as the crest crumbles
 * and peaks as it breaks, with a little low body under it; then the hiss of the water running
 * up the sand, loudest as it rushes and gone as it stops; then, as it drains back, the quiet
 * fizz and crackle of foam bubbles popping, thinning out until the next wave.
 */
export function playWaveCrash(context: BaseAudioContext, output: AudioNode, noise: AudioBuffer, time: number, strength: number): void {
  // Every part of the crash plays through one bus: at half level (6 dB down) and with the very
  // top taken off, as the beach's waves measured the loudest and hissiest sound of any place.
  const softened = context.createBiquadFilter();
  softened.type = "lowpass";
  softened.frequency.value = WAVE_CRASH_TOP;
  softened.Q.value = 0.5;
  const crash = context.createGain();
  crash.gain.value = WAVE_CRASH_LEVEL;
  crash.connect(softened).connect(output);
  output = crash;
  const random = seededRandom(Math.round(time * 1000) ^ 0x5be0cd19);
  const breaks = time + CRASH_LEAD;
  const stopped = breaks + RUN_UP_SECONDS;
  const drained = stopped + DRAIN_SECONDS * 0.8;
  const voice = (filter: BiquadFilterType, frequency: number, q: number) => {
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const shape = context.createBiquadFilter();
    shape.type = filter;
    shape.frequency.value = frequency;
    shape.Q.value = q;
    const level = context.createGain();
    level.gain.value = 0;
    level.gain.setValueAtTime(0, time);
    source.connect(shape).connect(level).connect(output);
    source.start(time, random() * noise.duration);
    return { source, shape, level };
  };

  // The spill: rising and brightening as the crest crumbles, easing off after the break.
  const spill = voice("bandpass", 700, 0.45);
  spill.shape.frequency.setValueAtTime(500, time);
  spill.shape.frequency.linearRampToValueAtTime(1500, breaks);
  spill.shape.frequency.linearRampToValueAtTime(1100, breaks + 1.5);
  spill.level.gain.setTargetAtTime(0.05 * strength, time, CRASH_LEAD / 2.5);
  spill.level.gain.setTargetAtTime(0, breaks + 0.2, 0.5);
  spill.source.stop(breaks + 3);

  // Its body: the low thump of water folding over, soft and short.
  const body = voice("lowpass", 220, 0.6);
  body.level.gain.setValueAtTime(0, breaks - 0.4);
  body.level.gain.linearRampToValueAtTime(0.045 * strength, breaks + 0.1);
  body.level.gain.setTargetAtTime(0, breaks + 0.15, 0.45);
  body.source.stop(breaks + 2.5);

  // The run up: a broad hiss, as loud as the wave is big, slowing to nothing as it stops.
  const runUp = voice("bandpass", 3600, 0.4);
  runUp.level.gain.setValueAtTime(0, breaks - 0.1);
  runUp.level.gain.linearRampToValueAtTime(0.035 * strength, breaks + 0.35);
  runUp.level.gain.linearRampToValueAtTime(0.012 * strength, stopped);
  runUp.level.gain.setTargetAtTime(0, stopped, 0.5);
  runUp.source.stop(stopped + 3);

  // The drain back: a thin, high fizz that fades as the sheet of water thins out.
  const fizz = voice("highpass", 5500, 0.5);
  fizz.level.gain.setValueAtTime(0, stopped - 0.6);
  fizz.level.gain.linearRampToValueAtTime(0.008 * strength, stopped + 0.3);
  fizz.level.gain.setTargetAtTime(0, stopped + 0.4, DRAIN_SECONDS / 4);
  fizz.source.stop(drained + 0.5);

  // And the bubbles in the foam popping, many at first and fewer as it drains: tiny ticks of
  // noise at their own pitch, scattered left and right along the waterline.
  for (let pop = stopped - 0.5; pop < drained;) {
    const progress = (pop - stopped + 0.5) / (drained - stopped + 0.5);
    const tone = context.createBiquadFilter();
    tone.type = "bandpass";
    tone.frequency.value = 3000 + random() * 6000;
    tone.Q.value = 3 + random() * 4;
    const place = context.createStereoPanner();
    place.pan.value = (random() * 2 - 1) * 0.8;
    const level = context.createGain();
    level.gain.value = 0;
    const peak = 0.03 * strength * (1 - progress) * (0.3 + random() * 0.7);
    level.gain.setValueAtTime(0, pop);
    level.gain.linearRampToValueAtTime(peak, pop + 0.002);
    level.gain.exponentialRampToValueAtTime(0.0001, pop + 0.012 + random() * 0.02);
    const burst = context.createBufferSource();
    burst.buffer = noise;
    burst.connect(tone).connect(place).connect(level).connect(output);
    burst.start(pop, random() * (noise.duration - 0.1));
    burst.stop(pop + 0.04);
    pop += 0.025 + random() * 0.06 + progress * progress * 0.35;
  }
}

/** Plays one occasional sound into `output`. */
export function playAmbienceEvent(context: BaseAudioContext, output: AudioNode, noise: AudioBuffer, event: AmbienceEvent): void {
  const { time, variant } = event;
  const panner = context.createStereoPanner();
  panner.pan.value = (variant * 2 - 1) * 0.8;
  panner.connect(output);
  const envelope = (node: AudioNode, start: number, peak: number, attack: number, length: number): GainNode => {
    const gain = context.createGain();
    gain.gain.value = 0.0001;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    node.connect(gain).connect(panner);
    return gain;
  };
  switch (event.kind) {
    case "chirp": {
      // A short phrase of quick whistled notes, each sliding up or down.
      const notes = 2 + Math.floor(variant * 4);
      for (let note = 0; note < notes; note++) {
        const start = time + note * (0.09 + variant * 0.05);
        const pitch = 2900 + ((variant * 7 + note * 0.37) % 1) * 1600;
        const tone = context.createOscillator();
        tone.frequency.setValueAtTime(pitch, start);
        tone.frequency.exponentialRampToValueAtTime(pitch * (note % 2 === 0 ? 1.3 : 0.75), start + 0.07);
        envelope(tone, start, 0.012, 0.008, 0.09);
        tone.start(start);
        tone.stop(start + 0.1);
      }
      break;
    }
    case "gull": {
      // Two or three far-off "kee-ow" calls.
      const calls = 2 + Math.floor(variant * 2);
      for (let call = 0; call < calls; call++) {
        const start = time + call * 0.45;
        const voice = context.createOscillator();
        voice.type = "sawtooth";
        voice.frequency.setValueAtTime(950, start);
        voice.frequency.exponentialRampToValueAtTime(1550, start + 0.05);
        voice.frequency.exponentialRampToValueAtTime(980, start + 0.32);
        const throat = context.createBiquadFilter();
        throat.type = "bandpass";
        throat.frequency.value = 1500;
        throat.Q.value = 1.6;
        voice.connect(throat);
        envelope(throat, start, 0.009, 0.03, 0.36);
        voice.start(start);
        voice.stop(start + 0.38);
      }
      break;
    }
    case "horn": {
      // A car horn in the street far below, once or twice.
      const honks = variant < 0.4 ? 2 : 1;
      for (let honk = 0; honk < honks; honk++) {
        const start = time + honk * 0.42;
        const muffle = context.createBiquadFilter();
        muffle.type = "lowpass";
        muffle.frequency.value = 900;
        for (const pitch of [392, 494]) {
          const reed = context.createOscillator();
          reed.type = "square";
          reed.frequency.value = pitch * (0.95 + variant * 0.1);
          reed.connect(muffle);
          reed.start(start);
          reed.stop(start + 0.32);
        }
        envelope(muffle, start, 0.004, 0.02, 0.32);
      }
      break;
    }
    case "siren": {
      // A siren passing a few streets away: rising and falling, swelling and fading.
      const length = 6;
      const wail = context.createOscillator();
      wail.type = "triangle";
      wail.frequency.setValueAtTime(700, time);
      for (let swing = 0; swing < length / 0.9; swing++) {
        wail.frequency.linearRampToValueAtTime(swing % 2 === 0 ? 1100 : 700, time + (swing + 1) * 0.9);
      }
      const muffle = context.createBiquadFilter();
      muffle.type = "lowpass";
      muffle.frequency.value = 1300;
      const gain = context.createGain();
      gain.gain.value = 0.0001;
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.linearRampToValueAtTime(0.004, time + 1.5);
      gain.gain.setValueAtTime(0.004, time + length - 2);
      gain.gain.linearRampToValueAtTime(0.0001, time + length);
      wail.connect(muffle).connect(gain).connect(panner);
      wail.start(time);
      wail.stop(time + length + 0.05);
      break;
    }
    case "cough": {
      // Someone in the audience clearing their throat: two short bursts.
      for (let burst = 0; burst < 2; burst++) {
        const start = time + burst * 0.2;
        const breath = context.createBufferSource();
        breath.buffer = noise;
        const chest = context.createBiquadFilter();
        chest.type = "bandpass";
        chest.frequency.value = 650 + variant * 250;
        chest.Q.value = 1;
        breath.connect(chest);
        envelope(chest, start, burst === 0 ? 0.012 : 0.008, 0.01, 0.13);
        breath.start(start, variant * 2);
        breath.stop(start + 0.15);
      }
      break;
    }
    case "thud": {
      // A ball bouncing on the boards somewhere in the hall, and its echo.
      for (const [delay, peak] of [[0, 0.02], [0.09, 0.007]] as const) {
        const start = time + delay;
        const body = context.createOscillator();
        body.frequency.setValueAtTime(95 + variant * 30, start);
        body.frequency.exponentialRampToValueAtTime(50, start + 0.12);
        envelope(body, start, peak, 0.004, 0.18);
        body.start(start);
        body.stop(start + 0.2);
      }
      break;
    }
  }
}

/** Five seconds of stereo noise for the beds and the coughs, seeded, so it repeats. */
export function createAmbienceNoise(context: BaseAudioContext): AudioBuffer {
  const frames = Math.ceil(context.sampleRate * 5);
  const buffer = context.createBuffer(2, frames, context.sampleRate);
  const random = seededRandom(0x3c6ef372);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    for (let index = 0; index < frames; index++) data[index] = random() * 2 - 1;
  }
  return buffer;
}

/**
 * Renders a routine's ambience into an offline context: each place's bed from when the
 * routine gets there, crossfading into the next, with that place's occasional sounds.
 */
export function scheduleAmbience(
  context: BaseAudioContext,
  output: AudioNode,
  timeline: readonly AmbienceSegment[],
  totalSeconds: number,
  applause: readonly ApplauseCue[] = [],
  waves: readonly WaveCue[] = [],
): void {
  const noise = createAmbienceNoise(context);
  const level = context.createGain();
  level.gain.value = AMBIENCE_LEVEL;
  level.connect(output);
  output = level;
  timeline.forEach((segment, index) => {
    const end = timeline[index + 1]?.time ?? totalSeconds;
    if (end <= segment.time) return;
    // The opening place is in from the first frame; later ones crossfade in.
    const bed = startAmbienceBed(context, output, segment.location, noise, segment.time, index === 0 ? 0.3 : BED_FADE);
    if (end < totalSeconds) bed.stop(end);
    const state = createAmbienceEvents(segment.location, segment.time, 0x9e3779b9 + index);
    for (const event of planAmbienceEvents(segment.location, state, end)) playAmbienceEvent(context, output, noise, event);
    // The waves break while the routine is on the beach, as they do in the picture, through the
    // beach's own bed, so a wave still washing when the routine moves on fades out with it.
    if (segment.location === "beach") {
      for (const cue of waves) {
        if (cue.time >= segment.time && cue.time < end) playWaveCrash(context, bed.input, noise, cue.time, cue.strength);
      }
    }
  });
  // The audience claps where the routine is when each round is due, if there is one there.
  for (const cue of applause) {
    const location = locationAt(timeline, cue.time);
    if (location !== undefined && cue.time < totalSeconds) playApplause(context, output, noise, location, cue.time, cue.strength);
  }
}

/**
 * The ambience during playback: the bed of the location on stage, crossfading when it
 * changes, and its occasional sounds a moment ahead. It plays while the routine plays and
 * fades out when it stops. Its own audio context, as the music has.
 */
export class AmbiencePlayer {
  volume = 0.6;
  private context?: AudioContext;
  private output?: GainNode;
  private noise?: AudioBuffer;
  private current?: { location: LocationId; bed: AmbienceBed; events: AmbienceEventState; panner?: StereoPannerNode };
  private starts = 0;
  private backgrounded = false;

  async unlock(): Promise<void> {
    if (this.backgrounded) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        const level = this.context.createGain();
        level.gain.value = AMBIENCE_LEVEL;
        level.connect(this.context.destination);
        this.output = this.context.createGain();
        this.output.gain.value = this.volume;
        this.output.connect(level);
        this.noise = createAmbienceNoise(this.context);
      }
      if (this.context.state === "suspended") await this.context.resume();
    } catch (error) {
      console.warn("Ambient sound could not start", error);
    }
  }

  /** Suspends the continuous ambient bed while hidden, and resumes it on return. */
  setBackgrounded(backgrounded: boolean): void {
    if (this.backgrounded === backgrounded) return;
    this.backgrounded = backgrounded;
    if (backgrounded) {
      this.lastWaveCycle = undefined;
      if (this.context && this.context.state !== "closed") void this.context.suspend();
    } else if (this.volume > 0 && this.context?.state === "suspended") {
      void this.context.resume();
    }
  }

  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, volume));
    if (this.output && this.context) this.output.gain.setTargetAtTime(this.volume, this.context.currentTime, 0.05);
  }

  /** A round of applause now, from the audience in the place on stage, if it has one. */
  applaud(strength: number): void {
    const context = this.context;
    if (!context || context.state !== "running" || !this.output || !this.noise || !this.current) return;
    playApplause(context, this.output, this.noise, this.current.location, context.currentTime, strength);
  }

  /** Where the beach's waves were at the last update (see waveCycle), to hear each one break. */
  private lastWaveCycle?: number;

  /**
   * Called every frame with the location on stage, whether the routine is playing, and the
   * scene's time (the stage's beat times its seconds per beat), which the beach's waves follow.
   */
  update(location: LocationId, playing: boolean, sceneSeconds = 0, wavePan = 0): void {
    const context = this.context;
    if (!context || context.state !== "running" || !this.output || !this.noise) return;
    const wanted = playing && this.volume > 0 ? location : undefined;
    const now = context.currentTime;
    if (this.current?.location !== wanted) {
      this.current?.bed.stop(now);
      if (wanted === undefined) {
        this.current = undefined;
      } else {
        let bedTarget: AudioNode = this.output;
        let panner: StereoPannerNode | undefined;
        if (wanted === "beach") {
          panner = context.createStereoPanner();
          panner.pan.value = Math.min(1, Math.max(-1, wavePan));
          panner.connect(this.output);
          bedTarget = panner;
        }
        this.current = {
          location: wanted,
          bed: startAmbienceBed(context, bedTarget, wanted, this.noise, now),
          events: createAmbienceEvents(wanted, now, 0x6a09e667 + this.starts++),
          panner,
        };
      }
      // The room's clapping is made now, as the place changes, rather than on the first catch.
      if (wanted !== undefined && APPLAUSE[wanted]) crowdClapping(context);
    }
    if (!this.current) {
      this.lastWaveCycle = undefined;
      return;
    }
    if (this.current.panner) {
      this.current.panner.pan.setTargetAtTime(Math.min(1, Math.max(-1, wavePan)), now, 0.06);
    }
    for (const event of planAmbienceEvents(this.current.location, this.current.events, now + 0.5)) {
      playAmbienceEvent(context, this.output, this.noise, { ...event, time: Math.max(now, event.time) });
    }
    if (this.current.location === "beach") {
      // A crash each time a wave on stage comes up to its break; a jump in the scene's time
      // (a restart, a seek) starts counting afresh rather than crashing for every wave skipped.
      const cycle = waveCycle(sceneSeconds) + CRASH_LEAD / WAVE_PERIOD;
      const last = this.lastWaveCycle;
      if (last !== undefined && cycle > last && cycle - last < 0.5 && Math.floor(cycle) > Math.floor(last)) {
        // Into the beach's bed, so it fades out with it the moment the stage leaves the beach.
        playWaveCrash(context, this.current.bed.input, this.noise, now, crashStrength(Math.floor(cycle)));
      }
      this.lastWaveCycle = cycle;
    } else {
      this.lastWaveCycle = undefined;
    }
  }
}

function seededRandom(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
