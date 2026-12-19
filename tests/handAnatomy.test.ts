import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ProceduralJuggler } from "../src/scene/ProceduralJuggler";

type Finger = {
  root: THREE.Group;
  distal: THREE.Group;
  tip?: THREE.Group;
  distalLength: number;
  tipLength: number;
  radius: number;
};
type Hand = { group: THREE.Group; fingers: Finger[] };
type Rig = {
  leftArm: { hand: Hand };
  rightArm: { hand: Hand };
  setGrip(hand: Hand, grip: number, side: number): void;
};

describe("hand anatomy", () => {
  it("places all five finger pads against the actual angled club handle on both hands", () => {
    const juggler = new ProceduralJuggler();
    juggler.propType = "club";
    const rig = juggler as unknown as Rig;
    for (const [name, side] of [["left", 1], ["right", -1]] as const) {
      const hand = rig[name === "left" ? "leftArm" : "rightArm"].hand;
      rig.setGrip(hand, 0.68, side);
      juggler.group.updateMatrixWorld(true);
      const axis = new THREE.Vector3(0, 1, 0)
        .applyQuaternion(juggler.getPropQuaternionInHand(name));
      const centre = juggler.getBallPositionInHand(name);
      for (const [index, finger] of hand.fingers.entries()) {
        const tip = (finger.tip ?? finger.distal).localToWorld(
          new THREE.Vector3(0, 0, finger.tip ? finger.tipLength : finger.distalLength),
        );
        const offset = tip.sub(centre);
        const along = offset.dot(axis);
        const radial = offset.addScaledVector(axis, -along).length();
        // The rendered handle tapers from 8 to 14 mm over its 205 mm length.
        const handleRadius = THREE.MathUtils.lerp(0.008, 0.014, (along + 0.285) / 0.205);
        const padRadius = finger.radius * (finger.tip ? 0.76 : 0.88) * 0.8;
        // The four fingers lie straight against the handle, so their pads land on the
        // handle radius plus the pad radius to within a twentieth of a millimetre. The
        // thumb is the rig's last finger (index 4) and opposes the grip, wrapping the
        // handle from the other side, so its pad settles about a millimetre further out
        // and is checked to within five.
        const closeness = index === 4 ? 2 : 4;
        expect(radial, `${name} digit ${index}`).toBeCloseTo(handleRadius + padRadius, closeness);
        expect(along).toBeGreaterThan(-0.285);
        expect(along).toBeLessThan(-0.08);
      }
    }
  });

  it("keeps bent finger joints covered by both adjoining skin segments", () => {
    const juggler = new ProceduralJuggler();
    const rig = juggler as unknown as Rig;
    for (const prop of ["ball", "club", "ring"] as const) {
      juggler.propType = prop;
      for (const grip of [0, 0.2, 0.4, 0.68, 1]) {
        for (const [hand, side] of [[rig.leftArm.hand, 1], [rig.rightArm.hand, -1]] as const) {
          rig.setGrip(hand, grip, side);
          juggler.group.updateMatrixWorld(true);
          for (const finger of hand.fingers) {
            for (const joint of [finger.distal, ...(finger.tip ? [finger.tip] : [])]) {
              const point = joint.getWorldPosition(new THREE.Vector3());
              for (const group of [joint.parent!, joint]) {
                const skin = group.children.find(object => object instanceof THREE.Mesh) as THREE.Mesh;
                const local = skin.worldToLocal(point.clone());
                skin.geometry.computeBoundingBox();
                expect(skin.geometry.boundingBox!.containsPoint(local)).toBe(true);
              }
              expect(point.toArray().every(Number.isFinite)).toBe(true);
            }
          }
        }
      }
    }
  });
});
