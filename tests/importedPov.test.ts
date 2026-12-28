import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import * as THREE from "three";
import { ImportedPerformance } from "../src/scene/ImportedPerformance";
import { sampleImportedMotion, validateImportedClip, type ImportedCatalogue, type ImportedClip } from "../src/simulation/importedMotion";

const catalogue: ImportedCatalogue = JSON.parse(readFileSync("public/jugglinglab/catalogue.json", "utf8"));
function load(name: string): ImportedClip {
  const id = catalogue.entries.find(e => e.name === name)!.id;
  const value: unknown = JSON.parse(gunzipSync(readFileSync(`public/jugglinglab/clips/${id}.json.gz`)).toString());
  validateImportedClip(value); return value;
}

it.each(["Group Project", "Carousel"])("%s: finds each juggler clicked on, dead centre or just beside them", name => {
  const clip = load(name), performance = new ImportedPerformance(clip);
  const { roots } = sampleImportedMotion(clip, 0);
  roots.forEach(({ position }, index) => {
    const chest = performance.group.localToWorld(position.clone().add(new THREE.Vector3(0, 1.2, 0)));
    // From close by, so nobody else is in the way, all the way round.
    for (let turn = 0; turn < 8; turn++) {
      const eye = chest.clone().add(new THREE.Vector3(Math.sin(turn * Math.PI / 4), 0.3, Math.cos(turn * Math.PI / 4)).multiplyScalar(0.6));
      const ray = new THREE.Ray(eye, chest.clone().sub(eye).normalize());
      expect(performance.jugglerAt(ray, 0), `${index} from ${turn}`).toBe(index);
    }
    expect(performance.jugglerAt(new THREE.Ray(chest.clone().setY(50), new THREE.Vector3(0, 1, 0)), 0)).toBeUndefined();
  });
  performance.dispose();
});

it("gives a juggler chosen from the crowd a body of their own, in place of the one in the crowd", () => {
  const clip = load("Black Hole"), performance = new ImportedPerformance(clip);
  const chosen = 15, crowd = performance.group.children.filter(child => child instanceof THREE.InstancedMesh && child.count === clip.jugglers.length - 1) as THREE.InstancedMesh[];
  const matrix = new THREE.Matrix4();
  const drawn = () => crowd.map(part => { part.getMatrixAt(chosen - 1, matrix); return matrix.determinant() !== 0; });
  expect(crowd.length).toBeGreaterThan(0);
  expect(drawn()).not.toContain(false);
  performance.setViewed(chosen);
  performance.update(2);
  const root = sampleImportedMotion(clip, 2).roots[chosen];
  expect(performance.viewer.group.position.distanceTo(root.position)).toBeLessThan(1e-9);
  expect(performance.viewer.group.rotation.y).toBeCloseTo(root.yaw, 9);
  expect(drawn()).not.toContain(true);
  performance.setViewed(0);
  expect(performance.viewer).toBe(performance.jugglers[0]);
  expect(drawn()).not.toContain(false);
  performance.dispose();
});

it("tilts POV for the juggler's own throws, not for those of people above them", () => {
  const clip = load("Pyramid Scheme"), performance = new ImportedPerformance(clip);
  for (let index = 0; index < clip.jugglers.length; index++) {
    performance.setViewed(index);
    const apex = performance.viewedApex()!;
    // An ordinary cascade, thrown in front of them, peaks around their head whichever layer they are on.
    expect(apex.y).toBeGreaterThan(1.2);
    expect(apex.y).toBeLessThan(2.6);
    expect(apex.z).toBeGreaterThan(0);
  }
  performance.dispose();
});
