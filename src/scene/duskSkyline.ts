import * as THREE from "three";
import { Pieces, placed } from "./pieces";

/**
 * What lies beyond the rooftop's city: the haze that the far streets fade into, so there is no hard
 * line where the ground stops and the sky begins; a suspension bridge strung with lights against the
 * last of the sunset; and a helicopter that comes over now and then.
 */
export function createDuskSkyline(street: number): { group: THREE.Group; update(seconds: number): void } {
  const group = new THREE.Group();
  group.name = "dusk-skyline";
  const helicopter = createHelicopter();
  group.add(createHaze(street), createBridge(street), helicopter.group);
  return { group, update: helicopter.update };
}

/** The way the sun went down, along the ground (see the dusk sky in skyPaint.ts). */
const SUNSET = new THREE.Vector2(-4.5, -8.8).normalize();
const HAZE_RADIUS = 408;

/** A ring of haze round the edge of the city: solid down at the streets, gone a little way up the sky. */
function createHaze(street: number): THREE.Mesh {
  const rows = [street - 4, -26, -8, 2, 12, 24, 40, 62];
  const strength = [1, 1, 1, 0.94, 0.72, 0.42, 0.16, 0];
  const around = 96;
  const position: number[] = [], colour: number[] = [], index: number[] = [];
  const low = new THREE.Color(0x4d4566), dusk = new THREE.Color(0x675a80), sunset = new THREE.Color(0xe09058), tint = new THREE.Color();
  rows.forEach((y, row) => {
    for (let side = 0; side <= around; side++) {
      const angle = side / around * Math.PI * 2, x = Math.sin(angle), z = Math.cos(angle);
      position.push(x * HAZE_RADIUS, y, z * HAZE_RADIUS);
      const west = THREE.MathUtils.smoothstep(x * SUNSET.x + z * SUNSET.y, -0.1, 0.95);
      tint.copy(low).lerp(tint.clone().copy(dusk).lerp(sunset, west), THREE.MathUtils.smoothstep(y, -34, 14));
      colour.push(tint.r, tint.g, tint.b, strength[row]);
      if (row && side) {
        const b = row * (around + 1) + side, a = b - around - 1;
        index.push(a - 1, a, b, a - 1, b, b - 1);
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colour, 4));
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
  }));
  mesh.renderOrder = -1;
  mesh.userData.skipAo = true;
  return mesh;
}

/** The bridge, side on across the gap between the towers on the sunset side, its cables hung with lamps. */
function createBridge(street: number): THREE.Group {
  const group = new THREE.Group();
  const steel = new Pieces(), lamps = new Pieces();
  const deck = 26, top = 118, half = 78, back = 62;
  const place = placed(-104, street, -366, Math.atan2(104, 366));
  steel.at(place);
  lamps.at(place);
  const dark = 0x3a3444;
  steel.box(0, deck, 0, (half + back) * 2, 3, 9, dark);
  for (const side of [-1, 1]) {
    // Stone towers with a pair of tall arches in each.
    const x = side * half;
    for (const leg of [-5.2, 0, 5.2]) steel.box(x, top / 2, leg, 6, top, 2.4, dark);
    for (const [y, h] of [[top - 3, 7], [deck + 32, 5], [deck - 4, 5]]) steel.box(x, y, 0, 6.6, h, 13, dark);
    lamps.add(new THREE.SphereGeometry(1, 8, 6).translate(x, top + 2.5, 0), 0xff5a40);
  }
  const cable = (x: number): number => {
    const out = Math.abs(x);
    if (out <= half) return deck + 6 + (top - deck - 8) * (out / half) ** 2;
    return THREE.MathUtils.lerp(top - 2, deck + 1, ((out - half) / back) ** 0.9);
  };
  const steps = 56, long = (half + back) * 2;
  for (let k = 0; k < steps; k++) {
    const a = -long / 2 + k / steps * long, b = a + long / steps;
    for (const z of [-4.4, 4.4]) steel.bar([a, cable(a), z], [b, cable(b), z], 0.5, dark, 4);
    steel.bar([a, deck, 4.4], [a, cable(a), 4.4], 0.14, dark, 3);
    lamps.add(new THREE.OctahedronGeometry(0.62, 0).translate(a, cable(a) + 0.8, 5), 0xffd9a0);
    if (k % 2) lamps.add(new THREE.OctahedronGeometry(0.55, 0).translate(a, deck + 4, 5), 0xffb868);
  }
  const mesh = steel.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
  const lights = lamps.mesh(new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
  for (const part of [mesh, lights]) part.castShadow = part.receiveShadow = false;
  group.add(mesh, lights);
  return group;
}

/** A helicopter crossing behind the juggler, low over the towers, between the airliner's visits. */
function createHelicopter(): { group: THREE.Group; update(seconds: number): void } {
  const group = new THREE.Group();
  const body = new Pieces(), dark = 0x1f242d;
  // Flying +x.
  body.add(new THREE.SphereGeometry(1, 16, 12).scale(2.6, 1.35, 1.2), 0x2c3646);
  body.add(new THREE.SphereGeometry(1, 12, 8).scale(1.3, 0.85, 1.05).translate(1.55, 0.15, 0), 0x6d86a8);
  body.add(new THREE.CylinderGeometry(0.42, 0.14, 5.2, 8).rotateZ(Math.PI / 2).translate(-4.4, 0.35, 0), 0x2c3646);
  body.box(-6.8, 1.05, 0, 0.8, 1.7, 0.12, 0x2c3646, [0, 0, 0.35]);
  body.bar([0, 1.2, 0], [0, 1.95, 0], 0.16, dark);
  for (const side of [-0.95, 0.95]) {
    body.bar([-1.9, -1.75, side], [2, -1.75, side], 0.07, dark);
    for (const x of [-1, 1.1]) body.bar([x, -1, side * 0.7], [x, -1.75, side], 0.05, dark);
  }
  const hull = body.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }));
  hull.castShadow = false;
  const blades = new Pieces();
  for (const turn of [0, Math.PI / 2]) blades.box(0, 0, 0, 10.4, 0.05, 0.32, dark, [0, turn, 0]);
  const rotor = blades.mesh(new THREE.MeshBasicMaterial({ vertexColors: true }));
  rotor.position.y = 1.98;
  rotor.castShadow = false;
  // The blur of the blades.
  const blur = new THREE.Mesh(new THREE.CircleGeometry(5.2, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x20242c, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }));
  blur.position.y = 1.98;
  blur.userData.skipAo = true;
  const lamp = (colour: number, x: number, y: number, z: number): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 6), new THREE.MeshBasicMaterial({ color: colour, fog: false }));
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };
  lamp(0xffffff, 2.4, -0.9, 0);
  lamp(0x30ff70, 0, -0.2, 1.3);
  const beacon = lamp(0xff2a20, -6.9, 1.95, 0);
  group.add(hull, rotor, blur);
  group.visible = false;
  return {
    group,
    update(seconds) {
      // The airliner crosses in the first 28 seconds of each minute (see createRooftop).
      const t = ((seconds % 120 + 120) % 120 - 32) / 24;
      group.visible = t > 0 && t < 1;
      if (!group.visible) return;
      group.position.set(THREE.MathUtils.lerp(-150, 150, t), 52 + 5 * Math.sin(t * 5), -118 - 24 * Math.sin(t * Math.PI));
      group.rotation.set(0, THREE.MathUtils.lerp(0.35, -0.35, t), -0.09);
      rotor.rotation.y = seconds * 31;
      beacon.visible = seconds % 1 < 0.14;
    },
  };
}
