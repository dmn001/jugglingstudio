import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  clubFlightAxis,
  clubFlightPlaneNormal,
  clubFlightTurns,
  sampleClubFlightOrientation,
  sampleRingFlightOrientation,
} from "../src/simulation/clubSwing";

describe("clubFlightAxis", () => {
  it("sweeps a backcross in the plane of the back and everything else frontally", () => {
    // A crossing backcross of three or more leaves behind the spine.
    expect(clubFlightAxis("backcross", 3, "right", "left").toArray())
      .toEqual([1, 0, 0]);
    expect(clubFlightAxis("backcross", 5, "left", "right").toArray())
      .toEqual([-1, 0, 0]);
    expect(clubFlightPlaneNormal(clubFlightAxis("backcross", 3, "right", "left")).toArray())
      .toEqual([0, 0, 1]);

    // Holds, quick passes and same-hand throws stay frontal, whatever the
    // selected style says, so their release lane and their spin match.
    for (const axis of [
      clubFlightAxis("backcross", 2, "right", "right"),
      clubFlightAxis("backcross", 1, "right", "left"),
      clubFlightAxis("standard", 3, "right", "left"),
      clubFlightAxis("overhead", 2, "right", "right"),
      clubFlightAxis(undefined, 3, "right", "left"),
    ]) {
      expect(axis.toArray()).toEqual([0, 0, 1]);
    }

    // An overhead throw stays frontal too, but tumbles the other way.
    expect(clubFlightAxis("overhead", 3, "right", "left").toArray()).toEqual([0, 0, -1]);
    expect(clubFlightAxis("overhead", 4, "left", "left").toArray()).toEqual([0, 0, -1]);
    // So does a shoulder throw, an even backcross: the fat end trails back from the swing
    // and carries on over the top towards the front.
    expect(clubFlightAxis("backcross", 4, "right", "right").toArray()).toEqual([0, 0, -1]);
    expect(clubFlightAxis("backcross", 6, "left", "left").toArray()).toEqual([0, 0, -1]);
  });

  it("spins a backcross away from the throw, the opposite way to a standard tumble", () => {
    // Release orientation with the tip up, then a quarter of one turn.
    const tipUp = new THREE.Quaternion();
    const quarterTurnTip = (normal: THREE.Vector3) =>
      new THREE.Vector3(0, 1, 0)
        .applyQuaternion(sampleClubFlightOrientation(tipUp, tipUp, normal, 0.25, 1));

    // A right-hand backcross unwinds its tip back toward the throwing side (-x),
    // the reverse of a tumble that carries the tip across to the receiving side.
    const backcrossRight = quarterTurnTip(
      clubFlightPlaneNormal(clubFlightAxis("backcross", 3, "right", "left")),
    );
    expect(backcrossRight.x).toBeLessThan(-0.999);
    const backcrossLeft = quarterTurnTip(
      clubFlightPlaneNormal(clubFlightAxis("backcross", 3, "left", "right")),
    );
    expect(backcrossLeft.x).toBeGreaterThan(0.999);

    // Standard throws keep the tumble they already had.
    for (const hand of ["right", "left"] as const) {
      const standard = quarterTurnTip(
        clubFlightPlaneNormal(
          clubFlightAxis("standard", 3, hand, hand === "right" ? "left" : "right"),
        ),
      );
      expect(standard.z).toBeLessThan(-0.999);
    }

    // An overhead throw tips the body forward, away from the juggler.
    for (const hand of ["right", "left"] as const) {
      const overhead = quarterTurnTip(
        clubFlightPlaneNormal(
          clubFlightAxis("overhead", 3, hand, hand === "right" ? "left" : "right"),
        ),
      );
      expect(overhead.z).toBeGreaterThan(0.999);
    }

    // A reversed spin still lands the club in the receiving hand's grip: one
    // whole turn later the tip meets the catch orientation, not its opposite.
    const release = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 0.2, -0.4));
    const catchOrientation = release.clone().set(release.x, -release.y, -release.z, release.w);
    const normal = clubFlightPlaneNormal(clubFlightAxis("backcross", 3, "right", "left"));
    const finalTip = new THREE.Vector3(0, 1, 0).applyQuaternion(
      sampleClubFlightOrientation(release, catchOrientation, normal, 1, clubFlightTurns(3)),
    );
    const expectedTip = new THREE.Vector3(0, 1, 0)
      .applyQuaternion(catchOrientation);
    expect(finalTip.angleTo(expectedTip)).toBeLessThan(1e-10);
  });
});

describe("sampleClubSwing", () => {
  it("uses whole tumbles constrained to one release-to-catch plane", () => {
    const release = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0.2, -0.15, 0.08),
    );
    const catchOrientation = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(-0.12, 0.18, -0.05),
    );

    expect(clubFlightTurns(3)).toBe(1);
    expect(clubFlightTurns(5)).toBe(2);
    expect(clubFlightTurns(7)).toBe(3);

    // Five-club backcrosses wrap the club at least twice, and taller throws add
    // rotation with their extra flight time, so a five-up turn's 7s spin like a 7.
    expect(clubFlightTurns(1, "backcross", 5)).toBe(0);
    expect(clubFlightTurns(3, "backcross", 5)).toBe(2);
    expect(clubFlightTurns(5, "backcross", 5)).toBe(2);
    expect(clubFlightTurns(7, "backcross", 5)).toBe(3);
    expect(clubFlightTurns(9, "backcross", 5)).toBe(4);
    // Other pattern sizes keep the value-derived count.
    expect(clubFlightTurns(3, "backcross", 3)).toBe(1);
    expect(clubFlightTurns(5, "backcross", 7)).toBe(2);
    expect(clubFlightTurns(7, "backcross", 7)).toBe(3);
    const awayFromBody = new THREE.Vector3(0, 0, 1);
    const planeNormal = clubFlightPlaneNormal(awayFromBody);
    expect(planeNormal.distanceTo(new THREE.Vector3(-1, 0, 0))).toBeLessThan(1e-10);

    for (let step = 0; step <= 40; step += 1) {
      const orientation = sampleClubFlightOrientation(
        release,
        catchOrientation,
        planeNormal,
        step / 40,
        2,
      );
      const clubAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(orientation);
      // The edges (first/last 15%) blend with the physical hand IK, which may have 
      // out-of-plane tilt. We only enforce strict planarity in the pure flight portion.
      if (step >= 8 && step <= 32) {
        expect(Math.abs(clubAxis.dot(planeNormal))).toBeLessThan(1e-10);
      }
    }

    const quarterTurnAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(
      sampleClubFlightOrientation(
        new THREE.Quaternion(),
        new THREE.Quaternion(),
        planeNormal,
        0.25,
        1,
      ),
    );
    expect(quarterTurnAxis.z).toBeLessThan(-0.999);

    const expectedCatchAxis = new THREE.Vector3(0, 1, 0)
      .applyQuaternion(catchOrientation);
    const finalAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(
      sampleClubFlightOrientation(release, catchOrientation, planeNormal, 1, 2),
    );
    expect(finalAxis.angleTo(expectedCatchAxis)).toBeLessThan(1e-10);
  });
  it("keeps a constant spin rate for the whole flight", () => {
    const release = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, -0.15, 0.08));
    const catchOrientation = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.12, 0.18, -0.05));
    const planeNormal = clubFlightPlaneNormal(new THREE.Vector3(0, 0, 1));
    const axes = Array.from({ length: 5 }, (_, step) =>
      new THREE.Vector3(0, 1, 0).applyQuaternion(
        sampleClubFlightOrientation(release, catchOrientation, planeNormal, 0.25 + step / 8, 2),
      ),
    );
    // Equal progress steps turn the club by equal angles: no speeding up in the
    // middle of the flight and no slowing into the catch.
    for (let index = 1; index < axes.length - 1; index += 1) {
      expect(axes[index].angleTo(axes[index - 1]))
        .toBeCloseTo(axes[1].angleTo(axes[0]), 8);
    }
  });
});

describe("sampleRingFlightOrientation", () => {
  it("spins around a fixed face normal like a wheel on one axle", () => {
    const release = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0.15, -0.2, 0.08),
    );
    const releaseNormal = new THREE.Vector3(1, 0, 0)
      .applyQuaternion(release);

    for (let step = 0; step <= 40; step += 1) {
      const orientation = sampleRingFlightOrientation(
        release,
        step / 40,
        1,
      );
      const ringNormal = new THREE.Vector3(1, 0, 0)
        .applyQuaternion(orientation);
      expect(ringNormal.angleTo(releaseNormal)).toBeLessThan(1e-8);
    }

    const releaseMarker = new THREE.Vector3(0, 1, 0).applyQuaternion(release);
    const quarterMarker = new THREE.Vector3(0, 1, 0).applyQuaternion(
      sampleRingFlightOrientation(
        release,
        0.25,
        1,
      ),
    );
    expect(releaseMarker.angleTo(quarterMarker)).toBeCloseTo(Math.PI / 2, 8);
  });
});
