import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { clipSoundEvents, clipSoundsBetween, type ClipSoundEvent } from "../src/audio/clipSounds";
import { SOUND_FULL_DISTANCE, SOUND_MIN_GAIN, spatialPlace } from "../src/audio/JugglingAudio";
import { validateImportedClip, type ImportedClip } from "../src/simulation/importedMotion";

function loadClip(id: string): ImportedClip {
  const value: unknown = JSON.parse(gunzipSync(readFileSync(`public/jugglinglab/clips/${id}.json.gz`)).toString("utf8"));
  validateImportedClip(value);
  return value;
}

const count = (events: readonly ClipSoundEvent[], type: ClipSoundEvent["type"]) =>
  events.filter(event => event.type === type).length;

describe("Juggling Lab clip sounds", () => {
  it("finds a catch for every release of a cascade, and no bounces", () => {
    const clip = loadClip("a6b01dc761277e71"); // 3-Cascade
    const events = clipSoundEvents(clip);
    expect(count(events, "catch")).toBeGreaterThan(0);
    expect(count(events, "catch")).toBe(count(events, "release"));
    expect(count(events, "bounce")).toBe(0);
    for (const event of events) {
      expect(event.time).toBeGreaterThan(0);
      expect(event.time).toBeLessThanOrEqual(clip.duration);
      expect(event.intensity).toBeGreaterThanOrEqual(0.12);
      expect(event.intensity).toBeLessThanOrEqual(1);
    }
    expect(events.map(event => event.time)).toEqual([...events.map(event => event.time)].sort((a, b) => a - b));
  });

  it("catches each prop where a hand holds it", () => {
    const clip = loadClip("a6b01dc761277e71");
    for (const event of clipSoundEvents(clip).filter(e => e.type === "catch")) {
      const nearest = Math.min(...clip.hands.map(track => {
        const i = clip.times.findIndex(t => Math.abs(t - event.time) < 1e-9);
        return Math.hypot(track[i * 3] - event.position.x, track[i * 3 + 1] - event.position.y, track[i * 3 + 2] - event.position.z);
      }));
      expect(nearest).toBeLessThan(0.2);
    }
  });

  it("hears a bounce pattern's props strike the floor", () => {
    const clip = loadClip("0d099ccdb2c1b038"); // (4B,2)(2x,4)*
    const events = clipSoundEvents(clip);
    const bounces = events.filter(event => event.type === "bounce");
    expect(bounces.length).toBeGreaterThan(0);
    expect(count(events, "catch")).toBe(count(events, "release"));
    // Every bounce is at the floor: the lowest any prop goes in the clip.
    let lowest = Infinity;
    for (const prop of clip.props) for (let i = 1; i < prop.positions.length; i += 3) lowest = Math.min(lowest, prop.positions[i]);
    for (const bounce of bounces) expect(bounce.position.y - lowest).toBeLessThan(0.05);
  });

  it("plays each event once per loop, across the loop seam", () => {
    const events: ClipSoundEvent[] = [
      { type: "release", time: 0.25, intensity: 0.5, position: { x: 0, y: 1, z: 0 } },
      { type: "catch", time: 1, intensity: 0.5, position: { x: 0, y: 1, z: 0 } },
    ];
    const times = (from: number, to: number) => clipSoundsBetween(events, 1, from, to).map(found => found.time);
    expect(times(0, 1)).toEqual([0.25, 1]);
    expect(times(0.9, 1.3)).toEqual([1, 1.25]);
    expect(times(1, 2)).toEqual([1.25, 2]);
    expect(times(2.5, 2.5)).toEqual([]);
    // Stepping through playback a frame at a time hears every event exactly once.
    const stepped: number[] = [];
    for (let frame = 0; frame < 180; frame += 1) stepped.push(...times(frame / 60, (frame + 1) / 60));
    expect(stepped.map(t => Math.round(t * 100) / 100)).toEqual([0.25, 1, 1.25, 2, 2.25, 3]);
  });
});

describe("spatial placement", () => {
  it("places a sound in the camera's frame, louder up close", () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 1.5, 4);
    camera.lookAt(0, 1.5, 0);
    camera.updateMatrixWorld();
    // A point on the juggler's side that the camera sees on its right.
    const right = spatialPlace({ x: 1, y: 1.5, z: 0 }, camera.matrixWorldInverse);
    expect(right.x).toBeCloseTo(1);
    expect(right.z).toBeCloseTo(-4);
    expect(right.gain).toBe(1);
    // Turn the camera around the juggler: that point is now on its left.
    camera.position.set(0, 1.5, -4);
    camera.lookAt(0, 1.5, 0);
    camera.updateMatrixWorld();
    expect(spatialPlace({ x: 1, y: 1.5, z: 0 }, camera.matrixWorldInverse).x).toBeCloseTo(-1);
    // Far away it is quieter, but never below the floor.
    camera.position.set(0, 1.5, 2 * SOUND_FULL_DISTANCE);
    camera.lookAt(0, 1.5, 0);
    camera.updateMatrixWorld();
    expect(spatialPlace({ x: 0, y: 1.5, z: 0 }, camera.matrixWorldInverse).gain).toBeCloseTo(0.5);
    camera.position.set(0, 1.5, 100);
    camera.updateMatrixWorld();
    expect(spatialPlace({ x: 0, y: 1.5, z: 0 }, camera.matrixWorldInverse).gain).toBe(SOUND_MIN_GAIN);
  });
});
