import * as THREE from "three";
import type { Hand, Schedule, ThrowEvent } from "../core/types";
import type { ImportedClip } from "../simulation/importedMotion";
import { clipSoundEvents, clipSoundsBetween, intensityFromSpeed, type ClipSoundEvent } from "./clipSounds";
import { playPlacedSound, type PlacedSound } from "./backgroundSounds";
import {
  eventVelocity,
  isHoldEvent,
  throwContactBeat,
  throwReleaseBeat,
} from "../simulation/trajectory";

export type JugglingSoundEvent = {
  type: "release" | "catch";
  intensity: number;
  event: ThrowEvent;
};

export function collectSoundEvents(
  schedule: Schedule,
  previousBeat: number,
  currentBeat: number,
  secondsPerBeat: number,
  droppedBalls?: Map<number, { dropBeat: number }>,
): JugglingSoundEvent[] {
  if (currentBeat <= previousBeat) {
    return [];
  }

  const sounds: JugglingSoundEvent[] = [];

  let firstDropBeat = Infinity;
  if (droppedBalls) {
    for (const d of droppedBalls.values()) {
      if (d.dropBeat < firstDropBeat) firstDropBeat = d.dropBeat;
    }
  }

  for (const event of schedule.events) {
    if (isHoldEvent(event)) {
      continue;
    }

    const dropBeat = droppedBalls?.get(event.ballId)?.dropBeat ?? Infinity;

    const releaseBeat = throwReleaseBeat(event);
    if (releaseBeat > previousBeat && releaseBeat <= currentBeat && releaseBeat <= dropBeat && releaseBeat <= firstDropBeat) {
      sounds.push({
        type: "release",
        intensity: impactIntensity(event, secondsPerBeat, false),
        event,
      });
    }

    const catchBeat = throwContactBeat(event);
    if (catchBeat > previousBeat && catchBeat <= currentBeat && catchBeat <= dropBeat && releaseBeat <= firstDropBeat) {
      sounds.push({
        type: "catch",
        intensity: impactIntensity(event, secondsPerBeat, true),
        event,
      });
    }
  }
  return sounds.sort((a, b) => {
    const timeA =
      a.type === "release"
        ? throwReleaseBeat(a.event)
        : throwContactBeat(a.event);
    const timeB =
      b.type === "release"
        ? throwReleaseBeat(b.event)
        : throwContactBeat(b.event);
    return timeA - timeB;
  });
}

function impactIntensity(
  event: ThrowEvent,
  secondsPerBeat: number,
  atCatch: boolean,
): number {
  return intensityFromSpeed(eventVelocity(event, secondsPerBeat, atCatch).length());
}

/**
 * Where a sound is heard from, in the camera's own frame: metres to its right (x), above it
 * (y) and behind it (z, so a sound in front has a negative z), plus a gain for its distance.
 * Web Audio's default listener faces -z with +y up, the way a three.js camera does, so this
 * places the sound without moving the listener.
 */
export type SpatialPlace = { x: number; y: number; z: number; gain: number };

/** A plain stereo pan (-1 left to 1 right), or a place in 3D in front of the camera. */
export type SoundPlace = number | SpatialPlace;

/** Within this many metres of the camera a juggling sound plays at full volume. */
export const SOUND_FULL_DISTANCE = 5;
/** However far away the camera is, a juggling sound keeps at least this share of its volume. */
export const SOUND_MIN_GAIN = 0.3;

/**
 * Chrome's HRTF panner comes out about 5.5 dB louder than equal-power panning, which is as
 * loud as the old stereo pan. This brings headphone sound back to the same level.
 */
const HRTF_LEVEL = 0.53;

/**
 * The place a sound at `world` has for a camera whose world-to-camera matrix is
 * `cameraInverse` (three.js keeps it as `camera.matrixWorldInverse`).
 */
export function spatialPlace(
  world: { x: number; y: number; z: number },
  cameraInverse: THREE.Matrix4,
): SpatialPlace {
  const local = new THREE.Vector3(world.x, world.y, world.z).applyMatrix4(cameraInverse);
  const distance = local.length();
  return {
    x: local.x,
    y: local.y,
    z: local.z,
    gain: distance > 0 ? Math.min(1, Math.max(SOUND_MIN_GAIN, SOUND_FULL_DISTANCE / distance)) : 1,
  };
}

/**
 * The node a sound plays into so it is heard from `place`: a stereo pan for a number, or a
 * PannerNode at the place for a 3D one. `hrtf` picks the binaural model, which is for
 * headphones; without it the 3D place is equal-power panned, which suits speakers.
 */
export function createPlacement(
  context: BaseAudioContext,
  output: AudioNode,
  place: SoundPlace,
  hrtf = false,
): AudioNode {
  if (typeof place === "number") {
    const panner = context.createStereoPanner();
    panner.pan.value = place;
    panner.connect(output);
    return panner;
  }
  const panner = context.createPanner();
  panner.panningModel = hrtf ? "HRTF" : "equalpower";
  // The distance is in the gain below, so the panner only gives the direction.
  panner.distanceModel = "inverse";
  panner.rolloffFactor = 0;
  // A sound exactly at the camera has no direction; hear it straight ahead.
  const at = place.x === 0 && place.y === 0 && place.z === 0 ? { x: 0, y: 0, z: -1 } : place;
  panner.positionX.value = at.x;
  panner.positionY.value = at.y;
  panner.positionZ.value = at.z;
  const gain = context.createGain();
  gain.gain.value = place.gain * (hrtf ? HRTF_LEVEL : 1);
  gain.connect(panner).connect(output);
  return gain;
}

export class JugglingAudio {
  enabled = true;
  volume = 1.0;
  /** Binaural 3D sound for headphones, rather than speaker panning. */
  hrtf = false;

  private context?: AudioContext;
  private output?: GainNode;
  private noise?: AudioBuffer;
  private backgrounded = false;

  async unlock(): Promise<void> {
    if (this.backgrounded) return;
    this.ensureContext();
    if (this.context?.state === "suspended") {
      await this.context.resume();
    }
  }

  /** Silences live audio while the tab or app is hidden, and resumes when it returns. */
  setBackgrounded(backgrounded: boolean): void {
    if (this.backgrounded === backgrounded) return;
    this.backgrounded = backgrounded;
    if (!this.context || this.context.state === "closed") return;
    if (backgrounded) {
      void this.context.suspend();
    } else if (this.enabled && this.context.state === "suspended") {
      void this.context.resume();
    }
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (enabled) {
      void this.unlock();
    }
  }

  setVolume(volume: number): void {
    this.volume = Math.min(Math.max(volume, 0), 1);
    if (this.output && this.context) {
      this.output.gain.setTargetAtTime(
        this.volume,
        this.context.currentTime,
        0.015,
      );
    }
  }

  process(
    schedule: Schedule,
    previousBeat: number,
    currentBeat: number,
    secondsPerBeat: number,
    droppedBalls?: Map<number, { dropBeat: number }>,
    /** Where each hand's sounds are heard from; without it the left hand is hard left. */
    handPlace: (hand: Hand) => SoundPlace = (hand) => (hand === "left" ? -1 : 1),
  ): void {
    if (!this.enabled || !this.context || this.context.state !== "running") {
      return;
    }

    const context = this.context;
    const output = this.output!;
    const noise = this.noise!;
    for (const sound of collectSoundEvents(
      schedule,
      previousBeat,
      currentBeat,
      secondsPerBeat,
      droppedBalls,
    )) {
      if (sound.type === "catch") {
        const place = handPlace(sound.event.destinationHand);
        playJugglingCatch(context, output, noise, context.currentTime, sound.intensity, place, this.hrtf);
      } else {
        const place = handPlace(sound.event.sourceHand);
        playJugglingRelease(context, output, noise, context.currentTime, sound.intensity, place, this.hrtf);
      }
    }
  }

  private clipEvents = new WeakMap<ImportedClip, ClipSoundEvent[]>();

  /**
   * A Juggling Lab clip's catches, throws and bounces between two playback times in seconds,
   * played now, each heard from where `place` puts its point (in the clip's own coordinates).
   */
  processClip(
    clip: ImportedClip,
    fromSeconds: number,
    toSeconds: number,
    place: (point: { x: number; y: number; z: number }) => SoundPlace,
  ): void {
    if (!this.enabled || !this.context || this.context.state !== "running") return;
    let events = this.clipEvents.get(clip);
    if (!events) {
      events = clipSoundEvents(clip);
      this.clipEvents.set(clip, events);
    }
    for (const { event } of clipSoundsBetween(events, clip.duration, fromSeconds, toSeconds)) {
      playImpact(this.context, this.output!, this.noise!, event.type, this.context.currentTime, event.intensity, place(event.position), this.hrtf);
    }
  }

  /** The location's background sounds from a frame (see placeSound), played now, under the juggler. */
  playBackground(sounds: readonly PlacedSound[]): void {
    if (!this.enabled || !this.context || this.context.state !== "running" || sounds.length === 0) return;
    for (const sound of sounds) playPlacedSound(this.context, this.output!, this.noise!, sound, this.context.currentTime);
  }

  private ensureContext(): void {
    if (this.context) {
      return;
    }
    this.context = new AudioContext();
    this.output = this.context.createGain();
    this.output.gain.value = this.volume;
    this.output.connect(this.context.destination);
    this.noise = createDeterministicNoise(this.context, 0.14);
  }

}

/** A catch, release or bounce, by its type. */
export function playImpact(
  context: BaseAudioContext,
  output: AudioNode,
  noise: AudioBuffer,
  type: "catch" | "release" | "bounce",
  time: number,
  intensity: number,
  place: SoundPlace,
  hrtf = false,
): void {
  if (type === "catch") playJugglingCatch(context, output, noise, time, intensity, place, hrtf);
  else if (type === "release") playJugglingRelease(context, output, noise, time, intensity, place, hrtf);
  else playJugglingBounce(context, output, noise, time, intensity, place, hrtf);
}

/** One soft-panel catch: a short pitched body plus a filtered noise burst. */
export function playJugglingCatch(
  context: BaseAudioContext,
  output: AudioNode,
  noise: AudioBuffer,
  time: number,
  intensity: number,
  place: SoundPlace,
  hrtf = false,
): void {
  const panner = createPlacement(context, output, place, hrtf);

  const body = context.createOscillator();
  const bodyGain = context.createGain();
  body.type = "sine";
  const startFreq = 180 - intensity * 60; // Harder catches sound deeper
  body.frequency.setValueAtTime(startFreq, time);
  body.frequency.exponentialRampToValueAtTime(45, time + 0.075);
  bodyGain.gain.setValueAtTime(0.0001, time);
  bodyGain.gain.exponentialRampToValueAtTime(
    0.06 + intensity * 0.12,
    time + 0.004,
  );
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.09);
  body.connect(bodyGain).connect(panner);
  body.start(time);
  body.stop(time + 0.095);

  const fabric = context.createBufferSource();
  const fabricFilter = context.createBiquadFilter();
  const fabricGain = context.createGain();
  fabric.buffer = noise;
  fabricFilter.type = "lowpass";
  fabricFilter.frequency.value = 1400 + intensity * 600;
  fabricFilter.Q.value = 0.8;
  fabricGain.gain.setValueAtTime(0.04 + intensity * 0.06, time);
  fabricGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);
  fabric.connect(fabricFilter).connect(fabricGain).connect(panner);
  fabric.start(time);
  fabric.stop(time + 0.06);
}

/** One release: the quieter, higher band-passed fabric brush as the prop leaves. */
export function playJugglingRelease(
  context: BaseAudioContext,
  output: AudioNode,
  noise: AudioBuffer,
  time: number,
  intensity: number,
  place: SoundPlace,
  hrtf = false,
): void {
  const panner = createPlacement(context, output, place, hrtf);

  const fabric = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const gain = context.createGain();
  fabric.buffer = noise;
  filter.type = "bandpass";
  filter.frequency.value = 1450 + intensity * 900;
  filter.Q.value = 1.4;
  gain.gain.setValueAtTime(0.015 + intensity * 0.02, time);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.035);
  fabric.connect(filter).connect(gain).connect(panner);
  fabric.start(time);
  fabric.stop(time + 0.04);
}

/** A bouncing prop striking the floor: a quick, firm knock with a short slap on top. */
export function playJugglingBounce(
  context: BaseAudioContext,
  output: AudioNode,
  noise: AudioBuffer,
  time: number,
  intensity: number,
  place: SoundPlace,
  hrtf = false,
): void {
  const panner = createPlacement(context, output, place, hrtf);

  const knock = context.createOscillator();
  const knockGain = context.createGain();
  knock.type = "sine";
  knock.frequency.setValueAtTime(260 - intensity * 80, time);
  knock.frequency.exponentialRampToValueAtTime(70, time + 0.06);
  knockGain.gain.setValueAtTime(0.0001, time);
  knockGain.gain.exponentialRampToValueAtTime(0.08 + intensity * 0.14, time + 0.002);
  knockGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.08);
  knock.connect(knockGain).connect(panner);
  knock.start(time);
  knock.stop(time + 0.085);

  const slap = context.createBufferSource();
  const slapFilter = context.createBiquadFilter();
  const slapGain = context.createGain();
  slap.buffer = noise;
  slapFilter.type = "bandpass";
  slapFilter.frequency.value = 2200 + intensity * 1200;
  slapFilter.Q.value = 0.9;
  slapGain.gain.setValueAtTime(0.03 + intensity * 0.05, time);
  slapGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.025);
  slap.connect(slapFilter).connect(slapGain).connect(panner);
  slap.start(time);
  slap.stop(time + 0.03);
}

/** The panel-noise burst both impacts are built from. Seeded, so it repeats. */
export function createDeterministicNoise(
  context: BaseAudioContext,
  durationSeconds: number,
): AudioBuffer {
  const frameCount = Math.ceil(context.sampleRate * durationSeconds);
  const buffer = context.createBuffer(1, frameCount, context.sampleRate);
  const data = buffer.getChannelData(0);
  let state = 0x85e8;

  for (let index = 0; index < frameCount; index += 1) {
    state = (state * 1664525 + 1013904223) >>> 0;
    data[index] = (state / 0xffffffff) * 2 - 1;
  }
  return buffer;
}
