import { describe, expect, it } from "vitest";
import { changeSky, createBirds, planBirdPass } from "../src/scene/skyBirds";

function counter(seed: number): () => number {
  let state = seed;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
}

describe("birds in the sky", () => {
  const random = counter(5);
  const passes = Array.from({ length: 2000 }, () => planBirdPass(random));
  const share = (test: (pass: (typeof passes)[number]) => boolean) => passes.filter(test).length / passes.length;

  it("mostly sends over one or a few, and only now and then a V", () => {
    expect(share(pass => pass.places.length === 1)).toBeGreaterThan(0.2);
    expect(share(pass => pass.places.length <= 4)).toBeGreaterThan(0.45);
    expect(share(pass => pass.shape === "vee")).toBeLessThan(0.15);
    expect(new Set(passes.map(pass => pass.places.length)).size).toBeGreaterThan(12);
    expect(new Set(passes.map(pass => pass.shape)).size).toBe(6);
  });

  it("has small birds and large ones", () => {
    expect(Math.min(...passes.map(pass => pass.size))).toBeLessThan(0.7);
    expect(Math.max(...passes.map(pass => pass.size))).toBeGreaterThan(2);
  });

  /** What is in the sky through the first two minutes, second by second. */
  const watch = (flock: ReturnType<typeof createBirds>) => Array.from({ length: 120 }, (_, second) => {
    flock.fly(second);
    return flock.group.visible ? flock.group.children.filter(bird => bird.visible).map(bird => bird.position.toArray()) : [];
  });

  it("flies the same for two views of one sky, and differently for the next", () => {
    const one = createBirds(), two = createBirds();
    const first = watch(one);
    expect(watch(two)).toEqual(first);
    expect(watch(one)).toEqual(first);
    changeSky();
    expect(watch(one)).not.toEqual(first);
  });

  it("leaves the birds in view alone until the scene starts over", () => {
    const flock = createBirds(), still = createBirds();
    for (let second = 0; second < 60; second++) {
      flock.fly(second);
      still.fly(second);
    }
    changeSky();
    flock.fly(60);
    still.fly(60);
    expect(flock.group.children.map(bird => bird.position.toArray())).toEqual(still.group.children.map(bird => bird.position.toArray()));
  });
});
