import { playJugglingCatch, playJugglingRelease } from "./JugglingAudio";

/**
 * A sound from the background of a location (the gym's other jugglers), placed against the
 * camera that saw it: how far left or right (-1 to 1) and how loud for its distance (0 to 1).
 */
export type PlacedSound = {
  kind: "catch" | "release" | "squeak" | "drop";
  intensity: number;
  pan: number;
  gain: number;
};

/**
 * How loud the background is against the main juggler before distance. Kept well under it:
 * the other jugglers are heard, not listened to. The gym's fourteen make some eighty sounds a
 * second between them, which add up: at 0.16 they came to only 5 dB under the main juggler
 * and read as a hiss; at this level they sit about 15 dB under it.
 */
const BACKGROUND_LEVEL = 0.05;

/** How far from the camera, in metres, a background sound is heard at its full level. */
export const BACKGROUND_FULL_DISTANCE = 4;

/**
 * Where a sound at `offset` from the camera sits for it: panned by how far it is to the camera's
 * right (`right`, a unit vector), and quieter the further away it is.
 */
export function placeSound(
  offset: { x: number; y: number; z: number },
  right: { x: number; y: number; z: number },
): { pan: number; gain: number } {
  const distance = Math.max(0.5, Math.hypot(offset.x, offset.y, offset.z));
  const across = (offset.x * right.x + offset.y * right.y + offset.z * right.z) / distance;
  return {
    pan: Math.max(-1, Math.min(1, across)) * 0.85,
    gain: Math.min(1, BACKGROUND_FULL_DISTANCE / distance),
  };
}

/**
 * Plays one background sound at `time`: quiet, and muffled the further away it is, as a sound
 * across a hall is. `noise` is the juggling sound's own noise burst (see createDeterministicNoise).
 */
export function playPlacedSound(
  context: BaseAudioContext,
  output: AudioNode,
  noise: AudioBuffer,
  sound: PlacedSound,
  time: number,
): void {
  const muffle = context.createBiquadFilter();
  muffle.type = "lowpass";
  muffle.frequency.value = 1200 + 4800 * sound.gain;
  const level = context.createGain();
  level.gain.value = BACKGROUND_LEVEL * sound.gain;
  muffle.connect(level).connect(output);
  switch (sound.kind) {
    case "catch":
      playJugglingCatch(context, muffle, noise, time, sound.intensity, sound.pan);
      break;
    case "release":
      playJugglingRelease(context, muffle, noise, time, sound.intensity, sound.pan);
      break;
    case "squeak":
      playSqueak(context, muffle, time, sound.intensity, sound.pan);
      break;
    case "drop":
      playFloorThud(context, muffle, noise, time, sound.intensity, sound.pan);
      break;
  }
}

/** A trainer's rubber sole squeaking on a sprung floor: a short, high chirp that bends up. */
function playSqueak(context: BaseAudioContext, output: AudioNode, time: number, intensity: number, pan: number): void {
  const panner = context.createStereoPanner();
  panner.pan.value = pan;
  panner.connect(output);
  const length = 0.06 + intensity * 0.05;
  const tone = context.createOscillator();
  tone.type = "sawtooth";
  const pitch = 1700 + intensity * 700;
  tone.frequency.setValueAtTime(pitch, time);
  tone.frequency.exponentialRampToValueAtTime(pitch * 1.35, time + length * 0.6);
  tone.frequency.exponentialRampToValueAtTime(pitch * 1.1, time + length);
  // The sole judders as it grips and slips: a fast wobble in the pitch.
  const judder = context.createOscillator();
  judder.frequency.value = 55;
  const judderDepth = context.createGain();
  judderDepth.gain.value = pitch * 0.04;
  judder.connect(judderDepth).connect(tone.frequency);
  const body = context.createBiquadFilter();
  body.type = "bandpass";
  body.frequency.value = pitch * 1.2;
  body.Q.value = 3;
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.exponentialRampToValueAtTime(0.05 + intensity * 0.05, time + 0.012);
  gain.gain.setValueAtTime(0.05 + intensity * 0.05, time + length * 0.7);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + length);
  tone.connect(body).connect(gain).connect(panner);
  tone.start(time);
  tone.stop(time + length + 0.01);
  judder.start(time);
  judder.stop(time + length + 0.01);
}

/** A dropped prop hitting the court floor: a dull knock with a little rattle of wood. */
function playFloorThud(
  context: BaseAudioContext,
  output: AudioNode,
  noise: AudioBuffer,
  time: number,
  intensity: number,
  pan: number,
): void {
  const panner = context.createStereoPanner();
  panner.pan.value = pan;
  panner.connect(output);
  const knock = context.createOscillator();
  knock.type = "sine";
  knock.frequency.setValueAtTime(140, time);
  knock.frequency.exponentialRampToValueAtTime(55, time + 0.12);
  const knockGain = context.createGain();
  knockGain.gain.setValueAtTime(0.0001, time);
  knockGain.gain.exponentialRampToValueAtTime(0.1 + intensity * 0.2, time + 0.004);
  knockGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.16);
  knock.connect(knockGain).connect(panner);
  knock.start(time);
  knock.stop(time + 0.17);
  const rattle = context.createBufferSource();
  rattle.buffer = noise;
  const filter = context.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 700;
  filter.Q.value = 1.2;
  const rattleGain = context.createGain();
  rattleGain.gain.setValueAtTime(0.03 + intensity * 0.06, time);
  rattleGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.09);
  rattle.connect(filter).connect(rattleGain).connect(panner);
  rattle.start(time);
  rattle.stop(time + 0.1);
}
