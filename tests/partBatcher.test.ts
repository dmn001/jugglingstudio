import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { PartBatcher, geometryLayoutKey } from "../src/scene/partBatcher";

describe("PartBatcher", () => {
  it("draws every part of one material and shadow setting in one batch", () => {
    const skin = new THREE.MeshStandardMaterial();
    const cloth = new THREE.MeshStandardMaterial();
    const batcher = new PartBatcher();
    batcher.add(new THREE.SphereGeometry(1, 8, 6), skin, 9, true, true);
    batcher.add(new THREE.BoxGeometry(), skin, 9, true, true);
    batcher.add(new THREE.CapsuleGeometry(0.1, 0.3), skin, 9, true, true);
    batcher.add(new THREE.SphereGeometry(1, 8, 6), cloth, 9, true, true);
    batcher.add(new THREE.SphereGeometry(1, 8, 6), skin, 9, false, true);
    const batches = batcher.build();
    expect(batches).toHaveLength(3);
    expect(batches.map(batch => batch.instanceCount).sort()).toEqual([27, 9, 9].sort());
  });

  it("keeps still and moving parts in batches of their own", () => {
    const skin = new THREE.MeshStandardMaterial();
    const batcher = new PartBatcher();
    batcher.add(new THREE.BoxGeometry(), skin, 4, false, true, "still");
    batcher.add(new THREE.BoxGeometry(), skin, 4, false, true, "moving");
    expect(batcher.build()).toHaveLength(2);
  });

  it("puts each slot's matrix and colour on that slot", () => {
    const material = new THREE.MeshStandardMaterial();
    const batcher = new PartBatcher();
    const first = batcher.add(new THREE.BoxGeometry(), material, 2, false, false);
    const second = batcher.add(new THREE.SphereGeometry(), material, 3, false, false);
    const [batch] = batcher.build();
    second.setMatrixAt(2, new THREE.Matrix4().makeTranslation(5, 6, 7));
    first.setMatrixAt(0, new THREE.Matrix4().makeTranslation(1, 2, 3));
    second.setColorAt(1, new THREE.Color(0xff0000));
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    // The second part's slots follow the first part's two.
    expect(position.setFromMatrixPosition(batch.getMatrixAt(4, matrix)).toArray()).toEqual([5, 6, 7]);
    expect(position.setFromMatrixPosition(batch.getMatrixAt(0, matrix)).toArray()).toEqual([1, 2, 3]);
    const colour = new THREE.Color();
    batch.getColorAt(3, colour);
    expect(colour.getHex()).toBe(0xff0000);
  });

  it("swaps a simpler geometry into one part only, even when parts started from one geometry", () => {
    const material = new THREE.MeshStandardMaterial();
    const shared = new THREE.SphereGeometry(1, 16, 12);
    const batcher = new PartBatcher();
    const near = batcher.add(shared, material, 1, false, false);
    const far = batcher.add(shared, material, 1, false, false);
    const [batch] = batcher.build();
    near.setMatrixAt(0, new THREE.Matrix4());
    far.setMatrixAt(0, new THREE.Matrix4());
    far.setGeometry(new THREE.SphereGeometry(0.5, 8, 6));
    const box = new THREE.Box3();
    // Geometries are numbered as added: 0 is the near part's, 1 the far one's.
    expect(batch.getBoundingBoxAt(0, box)!.max.x).toBeCloseTo(1);
    expect(batch.getBoundingBoxAt(1, box)!.max.x).toBeCloseTo(0.5);
  });

  it("keeps geometries of different layouts apart", () => {
    const material = new THREE.MeshStandardMaterial();
    const flat = new THREE.BoxGeometry().toNonIndexed();
    const batcher = new PartBatcher();
    batcher.add(new THREE.BoxGeometry(), material, 1, false, false);
    batcher.add(flat, material, 1, false, false);
    expect(geometryLayoutKey(flat)).not.toBe(geometryLayoutKey(new THREE.BoxGeometry()));
    expect(batcher.build()).toHaveLength(2);
  });

  it("swaps in a smaller geometry and keeps the first when one does not fit", () => {
    const material = new THREE.MeshStandardMaterial();
    const batcher = new PartBatcher();
    const part = batcher.add(new THREE.SphereGeometry(1, 16, 12), material, 1, false, false);
    const [batch] = batcher.build();
    const small = new THREE.SphereGeometry(0.5, 8, 6);
    part.setGeometry(small);
    const box = new THREE.Box3();
    expect(batch.getBoundingBoxAt(0, box)!.max.x).toBeCloseTo(0.5);
    expect(() => part.setGeometry(new THREE.SphereGeometry(1, 64, 48))).not.toThrow();
    expect(() => part.setGeometry(new THREE.BoxGeometry().toNonIndexed())).not.toThrow();
    expect(batch.getBoundingBoxAt(0, box)!.max.x).toBeCloseTo(0.5);
  });

  it("will not take slots before it is built", () => {
    const batcher = new PartBatcher();
    const part = batcher.add(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 1, false, false);
    expect(() => part.setMatrixAt(0, new THREE.Matrix4())).toThrow();
  });
});
