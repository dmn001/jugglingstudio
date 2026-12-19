import { describe, expect, it } from "vitest";
import { BACKGROUND_FULL_DISTANCE, placeSound } from "../src/audio/backgroundSounds";
import * as THREE from "three";
import { addGymBackgroundJugglers, type LocationSound } from "../src/scene/locations";

describe("background sounds", () => {
  it("pan by where a sound is across the camera, and fall away with distance", () => {
    const right = { x: 1, y: 0, z: 0 };
    const ahead = placeSound({ x: 0, y: 0, z: -3 }, right);
    expect(ahead.pan).toBeCloseTo(0);
    expect(ahead.gain).toBe(1);
    expect(placeSound({ x: 5, y: 0, z: 0 }, right).pan).toBeGreaterThan(0.8);
    expect(placeSound({ x: -5, y: 0, z: 0 }, right).pan).toBeLessThan(-0.8);
    // Twice as far, half as loud, past the distance a sound is heard in full.
    const near = placeSound({ x: 0, y: 0, z: -2 * BACKGROUND_FULL_DISTANCE }, right).gain;
    const far = placeSound({ x: 0, y: 0, z: -4 * BACKGROUND_FULL_DISTANCE }, right).gain;
    expect(far).toBeCloseTo(near / 2);
  });

  it("are made by the gym's jugglers as time steps forward, and not by a seek", () => {
    const group = new THREE.Group();
    addGymBackgroundJugglers(group);
    const update = group.userData.updateLocation as (beat: number, secondsPerBeat: number, seconds: number) => void;
    const take = group.userData.takeSounds as () => LocationSound[];
    const heard = new Map<string, number>();
    // Half a minute at 60 frames a second.
    for (let frame = 1; frame <= 60 * 30; frame++) {
      update(0, 0.5, frame / 60);
      for (const sound of take()) heard.set(sound.kind, (heard.get(sound.kind) ?? 0) + 1);
    }
    expect(heard.get("catch")).toBeGreaterThan(300);
    expect(heard.get("release")).toBeGreaterThan(300);
    // Now and then, not every step.
    expect(heard.get("squeak")).toBeGreaterThan(3);
    expect(heard.get("squeak")).toBeLessThan(100);
    // A jump forward is a seek: nothing is heard for the time skipped.
    update(0, 0.5, 400);
    expect(take()).toEqual([]);
  }, 60_000);
});

describe("scheduling an export's background sounds", () => {
  it("builds each sound once, before its time, a window at a time, and unplugs old windows", async () => {
    const { scheduleInWindows } = await import("../src/export/audioTrack");
    const pauses = new Map<number, () => void>();
    const buses: { disconnected: boolean }[] = [];
    let now = 0;
    const context = {
      sampleRate: 48000,
      createGain: () => {
        const bus = { disconnected: false, connect: () => bus, disconnect: () => { bus.disconnected = true; } };
        buses.push(bus);
        return bus;
      },
      suspend: (at: number) => new Promise<void>(resolve => pauses.set(at, resolve)),
      resume: async () => undefined,
    } as unknown as OfflineAudioContext;
    const sounds = [0.1, 0.5, 1.2, 1.9, 3.4, 3.5, 7.8].map(time => ({ time }));
    const played: { time: number; at: number }[] = [];
    scheduleInWindows(context, {} as AudioNode, sounds, 8, sound => played.push({ time: sound.time, at: now }));
    // The first window is built before the render starts.
    expect(played.map(sound => sound.time)).toEqual([0.1, 0.5]);
    // Run the render through its pauses in order.
    for (const at of [...pauses.keys()].sort((a, b) => a - b)) {
      now = at;
      pauses.get(at)!();
      await Promise.resolve();
      await Promise.resolve();
    }
    expect(played.map(sound => sound.time).sort((a, b) => a - b)).toEqual(sounds.map(sound => sound.time));
    for (const sound of played) {
      expect(sound.at).toBeLessThanOrEqual(sound.time);
      expect(sound.time - sound.at).toBeLessThan(1);
    }
    // Every window that played has been unplugged, but for the last two.
    expect(buses.filter(bus => !bus.disconnected).length).toBeLessThanOrEqual(2);
  });
});
