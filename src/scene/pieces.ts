import * as THREE from "three";
import { finish, sliceUsed, type Build } from "./buildSteps";

/** Collects coloured pieces, each placed by the matrix set with `at`, to merge into one mesh. */
export class Pieces {
  private readonly parts: THREE.BufferGeometry[] = [];
  private place = new THREE.Matrix4();

  at(place: THREE.Matrix4): this {
    this.place = place;
    return this;
  }

  add(geometry: THREE.BufferGeometry, colour: number | ((point: THREE.Vector3, triangle: number) => number)): void {
    const part = geometry.index ? geometry.toNonIndexed() : geometry;
    if (part !== geometry) geometry.dispose();
    const points = part.getAttribute("position");
    const colours = new Float32Array(points.count * 3);
    const c = new THREE.Color(), point = new THREE.Vector3();
    for (let i = 0; i < points.count; i++) {
      c.setHex(typeof colour === "number" ? colour : colour(point.fromBufferAttribute(points, i), Math.floor(i / 3)));
      colours.set([c.r, c.g, c.b], i * 3);
    }
    part.setAttribute("color", new THREE.BufferAttribute(colours, 3));
    part.deleteAttribute("uv");
    this.parts.push(part.applyMatrix4(this.place));
  }

  /** A box from its centre and size, turned by `turn` about its own centre. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, colour: number, turn: [number, number, number] = [0, 0, 0]): void {
    this.add(new THREE.BoxGeometry(w, h, d).applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turn)).setPosition(x, y, z)), colour);
  }

  /** A round bar between two points. */
  bar(a: [number, number, number], b: [number, number, number], radius: number, colour: number, sides = 6): void {
    const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b);
    const along = to.clone().sub(from);
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize());
    const middle = from.add(to).multiplyScalar(0.5);
    this.add(new THREE.CylinderGeometry(radius, radius, along.length(), sides)
      .applyMatrix4(new THREE.Matrix4().compose(middle, turn, new THREE.Vector3(1, 1, 1))), colour);
  }

  mesh(material: THREE.Material): THREE.Mesh {
    return finish(this.meshInSteps(material));
  }

  /** `mesh`, pausing between pieces. */
  *meshInSteps(material: THREE.Material): Build<THREE.Mesh> {
    const mesh = new THREE.Mesh(yield* mergeInSteps(this.parts), material);
    for (const part of this.parts) part.dispose();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}

/** Where a piece stands: its place, then its turn about each axis. */
export function placed(x: number, y: number, z: number, yaw = 0, roll = 0, pitch = 0): THREE.Matrix4 {
  return new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, roll, "YXZ")).setPosition(x, y, z);
}

/**
 * Merges geometries into one, as three.js's `mergeGeometries` does, pausing between parts: a
 * location's thousands of pieces merged at once held a phone for several frames. The parts must
 * all have the same attributes, and all have an index or none.
 */
export function* mergeInSteps(parts: readonly THREE.BufferGeometry[]): Build<THREE.BufferGeometry> {
  const merged = new THREE.BufferGeometry();
  const [first] = parts;
  for (const [name, { array, itemSize, normalized }] of Object.entries(first.attributes) as [string, THREE.BufferAttribute][]) {
    const length = parts.reduce((sum, part) => sum + part.getAttribute(name).array.length, 0);
    const all = new (array.constructor as Float32ArrayConstructor)(length);
    let offset = 0;
    for (const part of parts) {
      const from = part.getAttribute(name).array;
      all.set(from, offset);
      offset += from.length;
      if (sliceUsed()) yield "merge: attributes";
    }
    merged.setAttribute(name, new THREE.BufferAttribute(all, itemSize, normalized));
  }
  if (first.index) {
    const vertices = merged.getAttribute("position").count;
    const length = parts.reduce((sum, part) => sum + part.index!.count, 0);
    const all = vertices > 65535 ? new Uint32Array(length) : new Uint16Array(length);
    let offset = 0, base = 0;
    for (const part of parts) {
      const from = part.index!.array;
      for (let i = 0; i < from.length; i++) all[offset + i] = from[i] + base;
      offset += from.length;
      base += part.getAttribute("position").count;
      if (sliceUsed()) yield "merge: index";
    }
    merged.setIndex(new THREE.BufferAttribute(all, 1));
  }
  return merged;
}
