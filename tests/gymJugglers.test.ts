import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createGymSun, GYM_WINDOWS } from "../src/scene/gymFittings";
import { addGymBackgroundJugglers } from "../src/scene/locations";

interface Figure { pattern: string; prop: string; skill: number; figure: THREE.Group; props: THREE.Object3D[] }

function gym() {
  const group = new THREE.Group();
  addGymBackgroundJugglers(group);
  return {
    update: (seconds: number) => (group.userData.updateLocation as (beat: number, spb: number, seconds: number) => void)(0, 0.5, seconds),
    figures: group.userData.gymFigures as Figure[],
    drops: group.userData.gymDrops as { actor: number; start: number }[],
  };
}

describe("the gym's background jugglers", () => {
  it("are of every skill, most with five props or more, and drop within the first minute", () => {
    const { figures, drops } = gym();
    for (const skill of [1, 2, 3]) expect(figures.filter(f => f.skill === skill).length).toBeGreaterThanOrEqual(3);
    expect(figures.filter(f => f.skill >= 4).length).toBeGreaterThanOrEqual(8);
    expect(figures.filter(f => f.props.length >= 5).length).toBeGreaterThan(figures.length / 2);
    expect(Math.max(...figures.map(f => f.props.length))).toBe(9);
    const early = drops.filter(drop => drop.start < 60);
    expect(new Set(early.map(drop => drop.actor)).size).toBeGreaterThanOrEqual(8);
    // The least skilled drop oftenest.
    const often = (skill: number) => {
      const group = figures.flatMap((f, i) => (f.skill === skill ? [i] : []));
      return drops.filter(drop => group.includes(drop.actor)).length / group.length;
    };
    expect(often(1)).toBeGreaterThan(often(2));
    expect(often(2)).toBeGreaterThan(often(3));
  });

  it("walk after their drops without meeting each other, the bleachers, the walls or the main juggler", () => {
    const { update, figures } = gym();
    let nearest = Infinity;
    for (let seconds = 0; seconds < 240; seconds += 0.5) {
      update(seconds);
      figures.forEach(({ figure: { position } }, i) => {
        for (const other of figures.slice(i + 1)) nearest = Math.min(nearest, position.distanceTo(other.figure.position));
        expect(Math.abs(position.z)).toBeLessThan(18);
        expect(Math.abs(position.x)).toBeLessThan(Math.abs(position.z) < 11 ? 11.6 : 12.6);
        expect(Math.hypot(position.x - 6.5, position.z + 5.5)).toBeGreaterThan(1.5);
      });
    }
    expect(nearest).toBeGreaterThan(0.8);
  });

  // From 5 to 9.5 s one drops and gathers rings; from 14 to 18.5 s one gathers a dropped nine and another drops clubs.
  it.each([5, 14])("move smoothly through throws, drops and pickups from %i seconds", start => {
    const { update, figures } = gym();
    const last = new Map<THREE.Object3D, THREE.Vector3>();
    // A second to settle: jumped into, a club held part way through its catch turns into place at once.
    for (let seconds = start - 1; seconds < start; seconds += 1 / 60) update(seconds);
    let furthest = 0, lowest = Infinity;
    for (let frame = 0; frame < 4.5 * 120; frame++) {
      update(start + frame / 120);
      for (const { props } of figures) for (const prop of props) {
        const before = last.get(prop);
        if (before) furthest = Math.max(furthest, before.distanceTo(prop.position));
        last.set(prop, prop.position.clone());
        lowest = Math.min(lowest, prop.position.y);
      }
    }
    // Thrown props reach some 9 m/s, 7.5 cm a frame; a hand gathering one up adds a little.
    expect(furthest).toBeLessThan(0.2);
    expect(lowest).toBeGreaterThan(-0.05);
  });
});

describe("the gym's jugglers out of the picture", () => {
  /** Two gyms at the same time: one posing everyone, one only those a camera sees. */
  function twoGyms(place: [number, number, number], target: [number, number, number]) {
    const groups = [new THREE.Group(), new THREE.Group()];
    for (const group of groups) addGymBackgroundJugglers(group);
    const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.05, 260);
    const look = (from: [number, number, number], to: [number, number, number]) => {
      camera.position.set(...from);
      camera.lookAt(...to);
      camera.updateMatrixWorld();
    };
    look(place, target);
    groups[1].userData.posedWhenDrawn = true;
    const update = (seconds: number) => {
      for (const group of groups) group.userData.updateLocation(0, 0.5, seconds);
      groups[1].userData.poseSeen(camera);
    };
    const [all, seen] = groups.map(group => group.userData.gymFigures as Figure[]);
    /** Whether a prop is where the camera could see it. */
    const inPicture = (prop: THREE.Object3D) => new THREE.Frustum()
      .setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
      .containsPoint(prop.position);
    return { all, seen, update, look, inPicture };
  }

  it("leaves everyone in the picture exactly as when all are posed, and does not pose the rest", () => {
    const { all, seen, update, inPicture } = twoGyms([6.5, 2, -14], [6.5, 1.5, -5]);
    let shown = 0;
    const still = seen.map(({ props }) => props[0].position.clone());
    const moved = new Set<number>();
    for (let frame = 0; frame < 120; frame++) {
      update(30 + frame / 60);
      all.forEach(({ figure, props }, index) => {
        // Where each juggler stands is always kept, for their sounds and for what bumps into them.
        expect(seen[index].figure.position.distanceTo(figure.position)).toBeLessThan(1e-9);
        if (seen[index].props[0].position.distanceTo(still[index]) > 1e-6) moved.add(index);
        props.forEach((prop, i) => {
          if (!inPicture(prop)) return;
          shown += 1;
          expect(seen[index].props[i].position.distanceTo(prop.position)).toBeLessThan(1e-9);
        });
      });
    }
    expect(shown).toBeGreaterThan(500);
    expect(moved.size).toBeLessThan(all.length);
  });

  it("poses a juggler at once when the camera turns to them", () => {
    const { all, seen, update, look } = twoGyms([0, 40, 60], [0, 60, 100]);
    for (let frame = 0; frame <= 60 * 2; frame++) update(28.5 + frame / 60);
    look([0, 12, 26], [0, 0, 0]);
    update(30.5);
    const furthest = () => Math.max(...all.flatMap(({ props }, index) =>
      props.map((prop, i) => seen[index].props[i].position.distanceTo(prop.position))));
    // Within what a thrown prop moves in a frame.
    expect(furthest()).toBeLessThan(0.075);
    for (let frame = 1; frame <= 60 * 4; frame++) update(30.5 + frame / 60);
    expect(furthest()).toBeLessThan(0.001);
  });
});

describe("the sun in the gym", () => {
  it("lights the floor and wall only where it comes through the windows, all five of them", () => {
    const sun = { across: 0.67, along: 0.75 };
    const { hall, wall } = createGymSun(sun);
    const reached = new Set<number>();
    for (const mesh of [hall.children[0] as THREE.Mesh, wall]) {
      const position = mesh.geometry.getAttribute("position"), colour = mesh.geometry.getAttribute("color");
      for (let i = 0; i < position.count; i++) {
        if (colour.getX(i) < 0.01) continue;
        // Back up the light to the end wall it came through.
        const fall = (position.getZ(i) + 19) / sun.along;
        const x = position.getX(i) - sun.across * fall, y = position.getY(i) + fall;
        const nearest = GYM_WINDOWS.across.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));
        expect(Math.abs(x - nearest)).toBeLessThan(GYM_WINDOWS.wide / 2);
        expect(Math.abs(y - GYM_WINDOWS.y)).toBeLessThan(GYM_WINDOWS.tall / 2);
        reached.add(nearest);
      }
    }
    expect(reached.size).toBe(5);
  });
});
