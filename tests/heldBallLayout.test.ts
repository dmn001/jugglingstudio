import { describe, expect, it } from "vitest";
import {
  heldBallOffsets,
  heldBallReleaseSlotOrder,
} from "../src/simulation/heldBallLayout";
import { BALL_DIAMETER_METRES } from "../src/simulation/physicalModel";

describe("heldBallOffsets", () => {
  it("forms a non-overlapping triangle for three held balls", () => {
    const offsets = heldBallOffsets(3);
    expect(offsets).toHaveLength(3);
    expect(offsets[2].y).toBe(0);
    expect(offsets[2].z).toBeGreaterThan(offsets[0].z);
    for (let first = 0; first < offsets.length; first += 1) {
      for (let second = first + 1; second < offsets.length; second += 1) {
        expect(offsets[first].distanceTo(offsets[second])).toBeGreaterThan(
          BALL_DIAMETER_METRES,
        );
      }
    }
  });

  it("adds a depth-supported fourth ball without overlap", () => {
    const offsets = heldBallOffsets(4);
    expect(offsets[3].y).toBeGreaterThan(0);
    for (let index = 0; index < 3; index += 1) {
      expect(offsets[3].distanceTo(offsets[index])).toBeGreaterThan(
        BALL_DIAMETER_METRES,
      );
    }
  });

  it("places a fifth ball beyond the tetrahedron on the fingertips", () => {
    const offsets = heldBallOffsets(5);
    expect(offsets).toHaveLength(5);
    expect(offsets[4].z).toBeGreaterThan(
      Math.max(...offsets.slice(0, 4).map((offset) => offset.z)),
    );
    for (let index = 0; index < 4; index += 1) {
      expect(offsets[4].distanceTo(offsets[index])).toBeGreaterThan(
        BALL_DIAMETER_METRES,
      );
    }
  });

  it("releases exposed balls first for four- and five-ball hand packs", () => {
    expect(heldBallReleaseSlotOrder(4)[0]).toBe(3);
    expect(heldBallReleaseSlotOrder(5).slice(0, 2)).toEqual([4, 3]);
  });
});
