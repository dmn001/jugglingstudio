import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { BIRDS, type BirdKind } from "../src/scene/birdKinds";
import { birdPosition, createBirds, planBirdPass, setSky } from "../src/scene/skyBirds";

function counter(seed: number): () => number {
  let state = seed;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
}

describe("birds in the sky", () => {
  const random = counter(5);
  const passes = Array.from({ length: 1500 }, () => planBirdPass(random));
  const share = (test: (pass: (typeof passes)[number]) => boolean) => passes.filter(test).length / passes.length;

  it("mostly sends over one or a few, and only now and then a V", () => {
    expect(share(({ birds }) => birds.length === 1)).toBeGreaterThan(0.2);
    expect(share(({ birds }) => birds.length <= 4)).toBeGreaterThan(0.5);
    expect(share(({ shape }) => shape === "vee")).toBeLessThan(0.12);
    expect(new Set(passes.map(({ kind }) => kind)).size).toBe(Object.keys(BIRDS).length);
  });

  it("flies each kind at its own size and speed", () => {
    for (const { kind, speed, birds } of passes) {
      expect(speed).toBeGreaterThanOrEqual(BIRDS[kind].speed[0]);
      expect(speed).toBeLessThanOrEqual(BIRDS[kind].speed[1]);
      for (const { span } of birds) expect(span).toBeLessThanOrEqual(BIRDS[kind].span[1]);
    }
    const typical = (kind: BirdKind) => passes.filter(pass => pass.kind === kind).reduce((sum, { speed }, _, all) => sum + speed / all.length, 0);
    expect(typical("goose")).toBeGreaterThan(typical("heron") + 4);
  });

  it("moves them smoothly, clear of the ground, and is over before the next pass is due", () => {
    const here = new THREE.Vector3(), last = new THREE.Vector3();
    for (const pass of passes.slice(0, 250)) {
      expect(pass.seconds).toBeLessThan(29);
      birdPosition(pass, 0, 0, last);
      for (let seconds = 0.05; seconds < pass.seconds; seconds += 0.05) {
        birdPosition(pass, 0, seconds, here);
        expect(here.y).toBeGreaterThan(2);
        // Swerves and dips add to its speed along the way, but it never jumps.
        expect(here.distanceTo(last) / 0.05).toBeLessThan(pass.speed * 1.8);
        last.copy(here);
      }
    }
  });

  /** What is in the sky through the first two minutes, as drawn. */
  const watch = (flock: ReturnType<typeof createBirds>, times = Array.from({ length: 120 }, (_, second) => second)) => times.map(second => {
    flock.fly(second);
    if (!flock.group.visible) return "empty";
    const { geometry } = flock.group.children[0] as THREE.Mesh;
    return Array.from((geometry.attributes.position.array as Float32Array).slice(0, geometry.drawRange.count * 3), value => value.toFixed(4)).join();
  });

  it("gives a routine the same birds every time, and another routine others", () => {
    setSky("5 clubs\n645\nstop");
    const first = watch(createBirds());
    expect(new Set(first).size).toBeGreaterThan(5);
    setSky("3 balls");
    expect(watch(createBirds())).not.toEqual(first);
    setSky("5 clubs\n645\nstop\n");
    expect(watch(createBirds())).toEqual(first);
  });

  it("shows the same moment the same way after a rewind", () => {
    setSky("645");
    const flock = createBirds(), times = [80, 12, 47, 3, 101, 47, 12];
    const jumped = watch(flock, times);
    expect(jumped).toEqual(times.map(time => watch(createBirds(), [time])[0]));
  });
});
