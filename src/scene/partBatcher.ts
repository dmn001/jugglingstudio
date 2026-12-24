import * as THREE from "three";

/**
 * One body or prop part drawn for several figures, as slots in a shared batch. Matrices and
 * colours are set per slot once the batcher has built its batches.
 */
export interface PartDraw {
  setMatrixAt(slot: number, matrix: THREE.Matrix4): void;
  setColorAt(slot: number, color: THREE.Color): void;
  /** Draws a slot, or leaves it out altogether. */
  setVisibleAt(slot: number, visible: boolean): void;
  /**
   * Swaps in another geometry for every slot (a simplified one arriving later). Kept as it was
   * when the new one does not fit the space the first reserved or has other attributes: the
   * part then simply stays in its first, fuller detail.
   */
  setGeometry(geometry: THREE.BufferGeometry): void;
}

type Entry = {
  geometry: THREE.BufferGeometry;
  count: number;
  draw: BatchedPartDraw;
};

class BatchedPartDraw implements PartDraw {
  batch?: THREE.BatchedMesh;
  geometryId = -1;
  instanceIds: number[] = [];
  private waitingGeometry?: THREE.BufferGeometry;

  setMatrixAt(slot: number, matrix: THREE.Matrix4): void {
    this.built().setMatrixAt(this.instanceIds[slot], matrix);
  }

  setColorAt(slot: number, color: THREE.Color): void {
    this.built().setColorAt(this.instanceIds[slot], color);
  }

  setVisibleAt(slot: number, visible: boolean): void {
    this.built().setVisibleAt(this.instanceIds[slot], visible);
  }

  setGeometry(geometry: THREE.BufferGeometry): void {
    if (!this.batch) {
      this.waitingGeometry = geometry;
      return;
    }
    try {
      this.batch.setGeometryAt(this.geometryId, geometry);
    } catch {
      // Does not fit, or is built differently: the first geometry stays.
    }
  }

  /** Called by the batcher once this part's batch exists. */
  attach(batch: THREE.BatchedMesh, geometryId: number, instanceIds: number[]): void {
    this.batch = batch;
    this.geometryId = geometryId;
    this.instanceIds = instanceIds;
    if (this.waitingGeometry) {
      const geometry = this.waitingGeometry;
      this.waitingGeometry = undefined;
      this.setGeometry(geometry);
    }
  }

  private built(): THREE.BatchedMesh {
    if (!this.batch) throw new Error("PartBatcher: build() has not run yet");
    return this.batch;
  }
}

/** What a geometry has to share with the others in a batch: its attributes and whether it is indexed. */
export function geometryLayoutKey(geometry: THREE.BufferGeometry): string {
  const attributes = Object.entries(geometry.attributes)
    .map(([name, attribute]) => `${name}:${attribute.itemSize}:${attribute.normalized}`)
    .sort()
    .join(",");
  return `${geometry.index ? "indexed" : "flat"}|${attributes}`;
}

/**
 * Collects the parts of a crowd (look-alike people, props of one kind) and draws every part
 * that shares a material, shadow settings and geometry layout in one call, as a BatchedMesh,
 * instead of one instanced mesh, and one draw, per part. A crowd of rigs built from some eighty
 * parts but a few dozen materials then costs a few dozen draws, and the same again for shadows.
 *
 * Each geometry is stored once however many slots use it, as with instancing, so a big audience
 * costs no more memory than before. What draws is unchanged: the same geometry, material,
 * matrices and colours.
 */
export class PartBatcher {
  private readonly groups = new Map<string, {
    material: THREE.Material;
    castShadow: boolean;
    receiveShadow: boolean;
    entries: Entry[];
  }>();

  /**
   * Adds a part drawn `count` times. `bucket` keeps parts apart that change at different rates
   * (still bodies and turning heads), so a batch whose matrices change every frame does not
   * upload the still ones with them.
   */
  add(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    count: number,
    castShadow: boolean,
    receiveShadow: boolean,
    bucket = "",
  ): PartDraw {
    const key = `${material.uuid}#${castShadow}#${receiveShadow}#${bucket}#${geometryLayoutKey(geometry)}`;
    let group = this.groups.get(key);
    if (!group) {
      group = { material, castShadow, receiveShadow, entries: [] };
      this.groups.set(key, group);
    }
    const draw = new BatchedPartDraw();
    group.entries.push({ geometry, count, draw });
    return draw;
  }

  /** Builds the batches; the parts' slots can be set from then on. */
  build(): THREE.BatchedMesh[] {
    const batches: THREE.BatchedMesh[] = [];
    for (const group of this.groups.values()) {
      let instances = 0, vertices = 0, indices = 0;
      for (const { geometry, count } of group.entries) {
        instances += count;
        vertices += geometry.attributes.position.count;
        indices += geometry.index?.count ?? 0;
      }
      const batch = new THREE.BatchedMesh(instances, vertices, Math.max(1, indices), group.material);
      batch.castShadow = group.castShadow;
      batch.receiveShadow = group.receiveShadow;
      // A crowd is a few dozen batches of hundreds of slots: culling or sorting each slot on
      // every frame would cost the script more than the draws it saves. Each batch is culled
      // whole, as each instanced part was.
      batch.perObjectFrustumCulled = false;
      batch.sortObjects = false;
      // Each part keeps a geometry of its own, even where two start from one shared object:
      // a part's simpler geometry can arrive later (see setGeometry) and must replace that
      // part's alone. A near row and a far row start from the same mesh, and only the far
      // one is simplified.
      for (const { geometry, count, draw } of group.entries) {
        const geometryId = batch.addGeometry(geometry);
        const slots = Array.from({ length: count }, () => batch.addInstance(geometryId));
        draw.attach(batch, geometryId, slots);
      }
      batches.push(batch);
    }
    return batches;
  }
}
