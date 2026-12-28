import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import * as THREE from "three";
import { ImportedPerformance } from "../src/scene/ImportedPerformance";
import { planFootsteps } from "../src/simulation/footsteps";
import { sampleImportedMotion, validateImportedClip, type ImportedCatalogue, type ImportedClip } from "../src/simulation/importedMotion";

const catalogue: ImportedCatalogue = JSON.parse(readFileSync("public/jugglinglab/catalogue.json", "utf8"));
function load(name: string): ImportedClip {
  const id = catalogue.entries.find(e => e.name === name)!.id;
  const value: unknown = JSON.parse(gunzipSync(readFileSync(`public/jugglinglab/clips/${id}.json.gz`)).toString());
  validateImportedClip(value); return value;
}

describe("footsteps of people a catalogue pattern moves about", () => {
  it.each(["Walking in circles", "Grand Chain", "Carousel", "Crossroads", "Ballroom Waltz", "Passing Without a Partner", "Lighthouse"])(
    "%s: a foot on the ground stays put, and the steps join up when the loop repeats", name => {
      const clip = load(name), plans = clip.jugglers.map((_, index) => planFootsteps(clip, index)).filter(plan => plan !== undefined);
      expect(plans.length).toBeGreaterThan(0);
      for (const plan of plans) {
        const ground = Math.min(plan(0).left.y, plan(0).right.y);
        const lifted = { left: false, right: false };
        let before = plan(0);
        // Past the end of the loop, so the seam is walked over too.
        for (let time = 1 / 60; time < clip.duration * 1.2; time += 1 / 60) {
          const now = plan(time);
          for (const foot of ["left", "right"] as const) {
            const moved = Math.hypot(now[foot].x - before[foot].x, now[foot].z - before[foot].z);
            if (now[foot].y === ground && before[foot].y === ground) expect(moved).toBeLessThan(0.001);
            else lifted[foot] = true;
            expect(moved).toBeLessThan(0.25);
          }
          expect(now.left.y === ground || now.right.y === ground).toBe(true);
          before = now;
        }
        expect(lifted).toEqual({ left: true, right: true });
      }
    });

  it("leaves people alone who stand still, fly, or spin on the spot", () => {
    for (const name of ["12 people", "Juggling Jugglers", "Jumping Jack", "5 ball half-pirouettes", "Ring Towers"]) {
      const clip = load(name);
      expect(clip.jugglers.some((_, index) => planFootsteps(clip, index)), name).toBe(false);
    }
    const lighthouse = load("Lighthouse");
    expect(lighthouse.jugglers.map((_, index) => planFootsteps(lighthouse, index) !== undefined)).toEqual([true, ...Array(8).fill(false)]);
  });

  it("has the people at the bottom do the walking, not the ones on their shoulders", () => {
    for (const name of ["Pole Position", "Gene Pool", "Claw and Order"]) {
      const clip = load(name);
      clip.jugglers.forEach((track, index) => {
        if (name === "Pole Position" && index === 12) return; // turns on the spot in the middle
        expect(planFootsteps(clip, index) !== undefined, `${name} ${index}`).toBe(track[1] < 0.01);
      });
    }
  });

  it("puts the drawn shoes where the steps are, and the balls as close to the palms as with still feet", () => {
    const clip = load("Carousel"), plan = planFootsteps(clip, 2)!;
    const walking = new ImportedPerformance(clip), still = new ImportedPerformance(clip);
    (still as unknown as { footsteps: undefined[] }).footsteps.fill(undefined);
    /** How far the ball in each hand of the third juggler is from the palm, in all. */
    const palmsOff = (performance: ImportedPerformance, time: number) => {
      const hands = sampleImportedMotion(clip, time).hands, rig = performance.jugglers[2];
      performance.update(time);
      performance.group.updateMatrixWorld(true);
      return (["left", "right"] as const).reduce((sum, side, i) => sum + performance.group
        .worldToLocal(rig.group.localToWorld(rig.getBallPositionInHand(side))).distanceTo(hands[4 + i]), 0);
    };
    let withSteps = 0, withoutSteps = 0;
    for (let k = 0; k < 150; k++) {
      const time = clip.duration * k / 150, steps = plan(time);
      withSteps += palmsOff(walking, time);
      withoutSteps += palmsOff(still, time);
      for (const side of ["left", "right"] as const) {
        // The rig names its shoes as an onlooker sees them, so the left foot is "right-foot".
        const shoe = walking.jugglers[2].group.getObjectByName(side === "left" ? "right-foot" : "left-foot")!;
        const at = walking.group.worldToLocal(shoe.getWorldPosition(new THREE.Vector3()));
        expect(at.distanceTo(new THREE.Vector3(steps[side].x, steps[side].y, steps[side].z))).toBeLessThan(0.001);
      }
    }
    // Within a millimetre on average.
    expect((withSteps - withoutSteps) / 300).toBeLessThan(0.001);
    walking.dispose(); still.dispose();
  });
});

it("gives everybody in a crowd that comes and goes their steps", () => {
  // Anybody who spun round in an instant while they waited would slide about for the whole pattern.
  const clip = load("Flash Mob (may lag your phone)");
  expect(clip.jugglers.filter((_, i) => !planFootsteps(clip, i))).toEqual([]);
});
