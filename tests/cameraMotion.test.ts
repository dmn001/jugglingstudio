import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  applyViewPan,
  cameraNearForDistance,
  dampingAlpha,
  defaultPovForward,
  fitOverheadDistance,
  fitPerspectiveFrame,
  fitPerspectiveFramePoints,
  queuedTurnZoomAmount,
  stepOrbitFrameEase,
} from "../src/scene/cameraMotion";

describe("applyViewPan", () => {
  it("pans horizontally relative to the head-up axis", () => {
    const direction = applyViewPan(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 1, 0),
      Math.PI / 2,
      0,
    );
    expect(direction.x).toBeCloseTo(1, 8);
    expect(direction.z).toBeCloseTo(0, 8);
  });

  it("pans vertically without changing direction length", () => {
    const direction = applyViewPan(
      new THREE.Vector3(0, 0, 5),
      new THREE.Vector3(0, 1, 0),
      0,
      -0.3,
    );
    expect(direction.y).toBeLessThan(0);
    expect(direction.length()).toBeCloseTo(1, 8);
  });
});

describe("dampingAlpha", () => {
  it("is frame-rate independent over an equivalent duration", () => {
    const oneStep = dampingAlpha(1, 4);
    const frameStep = dampingAlpha(1 / 60, 4);
    const sixtySteps = 1 - (1 - frameStep) ** 60;
    expect(sixtySteps).toBeCloseTo(oneStep, 10);
  });

  it("does not move when no real time has elapsed", () => {
    expect(dampingAlpha(0, 7)).toBe(0);
  });
});

describe("fitPerspectiveFrame", () => {
  it("fits the apex while placing the feet just above the bottom edge", () => {
    const frame = fitPerspectiveFrame(0, 5, 1.2, 42, 16 / 9);
    const halfHeight =
      frame.distance * Math.tan(THREE.MathUtils.degToRad(42) / 2);

    expect((0 - frame.targetY) / halfHeight).toBeCloseTo(-0.975, 8);
    // The top margin is 12%, not the 5% this once was: the extra room is for a prop
    // above the apex, so the highest throw sits 12% below the top of the frame.
    expect((5 - frame.targetY) / halfHeight).toBeCloseTo(1 - 0.12, 8);
  });

  it("zooms out for a wide pattern on a narrow viewport without losing the foot anchor", () => {
    const frame = fitPerspectiveFrame(0, 3, 5, 42, 0.75);
    const halfHeight =
      frame.distance * Math.tan(THREE.MathUtils.degToRad(42) / 2);
    const halfWidth = halfHeight * 0.75;

    expect(2.5 / halfWidth).toBeLessThanOrEqual(0.92);
    expect((0 - frame.targetY) / halfHeight).toBeCloseTo(-0.975, 8);
  });
});

describe("fitOverheadDistance", () => {
  it.each([[16 / 9], [1], [9 / 16]])("fits a crowd from overhead at an aspect of %f, whatever they throw", aspect => {
    const crowd = [-5, 5].flatMap(x => [-6, 6].flatMap(z => [new THREE.Vector3(x, 0, z), new THREE.Vector3(x, 1.8, z)]));
    const centre = new THREE.Vector3(0, 1, 0), distance = fitOverheadDistance(crowd, centre, 42, aspect);
    const camera = new THREE.PerspectiveCamera(42, aspect, 0.1, 500);
    camera.position.set(0, 1 + distance, distance * 0.001);
    camera.lookAt(centre);
    camera.updateMatrixWorld();
    const reach = Math.max(...crowd.map(p => p.clone().project(camera)).flatMap(p => [Math.abs(p.x), Math.abs(p.y)]));
    expect(reach).toBeGreaterThan(0.8);
    expect(reach).toBeLessThan(0.9);
    // A throw high over their heads does not send the camera further up.
    expect(fitOverheadDistance([...crowd, new THREE.Vector3(5, 8, 6)], centre, 42, aspect)).toBe(distance);
  });
});

describe("fitPerspectiveFramePoints", () => {
  const fov = 42;
  const aspect = 16 / 9;
  const back = new THREE.Vector3(0, 0, 1);
  const centre = new THREE.Vector3();
  const padding = 0.1;
  const tangent = Math.tan(THREE.MathUtils.degToRad(fov) / 2);
  // Twelve performers on a 3.5 m ring, each boxed +0.92/-0.62 m and 0..2.02 m tall
  // exactly as ImportedPerformance's framing points are.
  const ring = (): THREE.Vector3[] => {
    const points: THREE.Vector3[] = [];
    for (let index = 0; index < 12; index += 1) {
      const angle = (2 * Math.PI * index) / 12;
      const root = new THREE.Vector3(3.5 * Math.sin(angle), 0, 3.5 * Math.cos(angle));
      for (const dx of [-0.92, 0.92]) {
        for (const dz of [-0.62, 0.62]) {
          for (const dy of [0, 2.02]) {
            points.push(root.clone().add(new THREE.Vector3(dx, dy, dz)));
          }
        }
      }
    }
    return points;
  };
  const verticalNdc = (point: THREE.Vector3, distance: number, targetY: number): number =>
    (point.y - targetY) / ((distance - point.z) * tangent);

  it("lowers a deep ring so its nearest feet stay inside the frame", () => {
    const points = ring();
    const frame = fitPerspectiveFramePoints(points, centre, back, fov, aspect, padding);

    // The near side of the ring stands 4.12 m in front of the middle.
    expect(frame.nearOffset).toBeCloseTo(4.12, 6);
    for (const point of points) {
      const depth = frame.distance - point.z;
      expect(Math.abs(point.x) / (depth * tangent * aspect)).toBeLessThanOrEqual(0.92 + 1e-9);
      const ndc = verticalNdc(point, frame.distance, frame.targetY);
      expect(ndc).toBeGreaterThanOrEqual(-1 - 1e-9);
      expect(ndc).toBeLessThanOrEqual(1 + 1e-9);
    }

    // The flat fit measures the cast as if it stood at the middle, so the nearest
    // performers project far below the bottom edge - the crop this fit exists for.
    const width = 2 * (3.5 + 0.92) + 2 * padding;
    const flat = fitPerspectiveFrame(0, 2.15, width, fov, aspect);
    expect(verticalNdc(new THREE.Vector3(0, 0, 4.12), flat.distance, flat.targetY)).toBeLessThan(-1);
    expect(frame.targetY).toBeLessThan(flat.targetY);
  });

  it("keeps the standing-performer pin when nothing stands at depth", () => {
    const points = [new THREE.Vector3(-0.92, 0, 0), new THREE.Vector3(0.92, 2.02, 0)];
    const frame = fitPerspectiveFramePoints(points, centre, back, fov, aspect, padding);
    expect(frame.nearOffset).toBe(0);
    expect(frame.targetY).toBeCloseTo(0.975 * frame.distance * tangent, 6);
  });
});

describe("queuedTurnZoomAmount", () => {
  it("eases out before the launch and back after the final recovery", () => {
    const secondsPerBeat = 0.25;
    expect(queuedTurnZoomAmount(7.2, secondsPerBeat, 10, 30)).toBe(0);
    expect(queuedTurnZoomAmount(8.6, secondsPerBeat, 10, 30)).toBeGreaterThan(0);
    expect(queuedTurnZoomAmount(10, secondsPerBeat, 10, 30)).toBe(1);
    expect(queuedTurnZoomAmount(30, secondsPerBeat, 10, 30)).toBe(1);
    expect(queuedTurnZoomAmount(31.4, secondsPerBeat, 10, 30)).toBeGreaterThan(0);
    expect(queuedTurnZoomAmount(32.8, secondsPerBeat, 10, 30)).toBe(0);
  });

  it("stays fully zoomed for one continuous queued-turn window", () => {
    const secondsPerBeat = 0.25;
    expect(queuedTurnZoomAmount(18, secondsPerBeat, 10, 40)).toBe(1);
    expect(queuedTurnZoomAmount(27, secondsPerBeat, 10, 40)).toBe(1);
    expect(queuedTurnZoomAmount(39.5, secondsPerBeat, 10, 40)).toBe(1);
  });
});

describe("defaultPovForward", () => {
  it("places the calculated apex high in the default 90-degree view", () => {
    const eye = new THREE.Vector3(0, 2, 0);
    const apex = new THREE.Vector3(0, 4.5, 0.5);
    const forward = defaultPovForward(eye, apex, 90);
    const toApex = apex.clone().sub(eye).normalize();
    const apexOffset = THREE.MathUtils.radToDeg(forward.angleTo(toApex));

    expect(apexOffset).toBeCloseTo(36, 6);
    expect(forward.y).toBeGreaterThan(0.65);
    expect(forward.x).toBeCloseTo(0, 8);
  });

  it("aims horizontally toward an off-centre apex", () => {
    const forward = defaultPovForward(
      new THREE.Vector3(0, 2, 0),
      new THREE.Vector3(0.5, 4, 0.5),
      90,
    );
    expect(forward.x).toBeGreaterThan(0);
    expect(forward.z).toBeGreaterThan(0);
  });

  it("keeps the same aim when the field of view widens", () => {
    // The aim must not scale with the field of view: a wider view that also aimed further
    // down lifted the pattern above the centre and pointed the frame at the ground.
    const eye = new THREE.Vector3(0, 2, 0);
    const apex = new THREE.Vector3(0, 4.5, 0.5);
    const toApex = apex.clone().sub(eye).normalize();
    for (const fov of [90, 100, 110]) {
      const forward = defaultPovForward(eye, apex, fov);
      expect(THREE.MathUtils.radToDeg(forward.angleTo(toApex))).toBeCloseTo(36, 6);
    }
  });
});

describe("stepOrbitFrameEase", () => {
  it("orbits around the target on a 180-degree flip without zooming through the centre", () => {
    const target = new THREE.Vector3(0, 3.2, 0);
    const position = new THREE.Vector3(0, 3.2, 8.5);
    const goalTarget = new THREE.Vector3(0, 3.2, 0);
    const goalPosition = new THREE.Vector3(0, 3.2, -8.5);
    const alpha = dampingAlpha(1 / 60, 5);

    for (let frame = 0; frame < 72; frame += 1) {
      stepOrbitFrameEase(position, target, goalPosition, goalTarget, alpha);
      // Distance must stay constant throughout the 180° swing (never collapsing into minDistance).
      expect(position.distanceTo(target)).toBeCloseTo(8.5, 5);
      expect(position.y).toBeCloseTo(3.2, 5);
    }

    // Converges cleanly to the opposite side after 1.2 s.
    expect(position.distanceTo(goalPosition)).toBeLessThan(0.1);
  });

  it("matches linear zoom when direction is unchanged", () => {
    const target = new THREE.Vector3(0, 2, 0);
    const position = new THREE.Vector3(0, 2, 6);
    const goalTarget = new THREE.Vector3(0, 3, 0);
    const goalPosition = new THREE.Vector3(0, 3, 10);

    stepOrbitFrameEase(position, target, goalPosition, goalTarget, 0.25);

    expect(target.y).toBeCloseTo(2.25, 8);
    expect(position.y).toBeCloseTo(2.25, 8);
    expect(position.z).toBeCloseTo(7, 8);
  });
});

describe("cameraNearForDistance", () => {
  it("keeps first-person POV at 5 cm and scales up on zoom-out", () => {
    expect(cameraNearForDistance(200, true)).toBe(0.05);
    expect(cameraNearForDistance(2, false)).toBe(0.05);
    expect(cameraNearForDistance(40, false)).toBeCloseTo(0.6, 8);
    expect(cameraNearForDistance(500, false)).toBe(4);
  });
});
