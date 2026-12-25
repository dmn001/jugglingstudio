import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ProceduralJuggler } from "../src/scene/ProceduralJuggler";

describe("ProceduralJuggler body model", () => {
  it("keeps the stabilized POV pose body-local so turns remain immediate", () => {
    const juggler = new ProceduralJuggler();
    const before = juggler.getFirstPersonCameraPoseInBodySpace();
    juggler.group.position.set(2, 0, -1);
    juggler.group.rotation.y = Math.PI * 0.75;
    const after = juggler.getFirstPersonCameraPoseInBodySpace();
    expect(after.position.distanceTo(before.position)).toBeLessThan(1e-8);
    expect(
      after.target.clone().sub(after.position).distanceTo(
        before.target.clone().sub(before.position),
      ),
    ).toBeLessThan(1e-8);
    expect(after.up.distanceTo(before.up)).toBeLessThan(1e-8);
  });

  it("hides the head in POV but keeps its shadow, and restores it for external cameras", () => {
    const juggler = new ProceduralJuggler();
    const hiddenNames = [
      "head",
      "left-eye",
      "right-eye",
      "nose",
      "mouth",
      "baseball-cap",
    ];
    const meshes = (name: string): THREE.Mesh[] => {
      const found: THREE.Mesh[] = [];
      juggler.group.getObjectByName(name)!.traverse(node => { if (node instanceof THREE.Mesh) found.push(node); });
      expect(found.length).toBeGreaterThan(0);
      return found;
    };
    const drawn = (name: string) => meshes(name).map(mesh => (mesh.material as THREE.Material).colorWrite);
    const before = hiddenNames.map(name => meshes(name).map(mesh => mesh.material));
    // Twice, as choosing POV while already in it does.
    juggler.setPovHeadHidden(true);
    juggler.setPovHeadHidden(true);
    for (const name of hiddenNames) expect(drawn(name)).not.toContain(true);
    // Ambient occlusion must not swap in its own material either: that drew thin lines in the sky.
    for (const name of hiddenNames) {
      expect(meshes(name).map(mesh => (mesh.material as THREE.Material).allowOverride)).not.toContain(true);
    }
    expect(drawn("neck")).toEqual([true]);
    // Still there to cast a shadow, which an invisible object does not.
    const head = juggler.group.getObjectByName("head")!;
    expect(head.visible && head.castShadow).toBe(true);

    juggler.setPovHeadHidden(false);
    expect(hiddenNames.map(name => meshes(name).map(mesh => mesh.material))).toEqual(before);
  });

  it("wears the baseball cap backwards so its brim clears the POV camera", () => {
    const juggler = new ProceduralJuggler();
    const cap = juggler.group.getObjectByName("baseball-cap");
    const brim = juggler.group.getObjectByName("cap-brim");
    expect(cap).toBeDefined();
    expect(brim).toBeDefined();
    juggler.group.updateMatrixWorld(true);
    const capPosition = cap!.getWorldPosition(new THREE.Vector3());
    const brimPosition = brim!.getWorldPosition(new THREE.Vector3());
    expect(brimPosition.z).toBeLessThan(capPosition.z);
  });

  it("builds connected anatomical torso, shorts, shoulders, and feet", () => {
    const juggler = new ProceduralJuggler();
    for (const name of [
      "torso-ribcage",
      "tshirt-collar",
      "neck",
      "shorts-pelvis",
      "shorts-left-leg",
      "shorts-right-leg",
      "left-foot",
      "right-foot",
    ]) {
      expect(juggler.group.getObjectByName(name), name).toBeDefined();
    }
    expect(juggler.group.getObjectsByProperty("name", "shoe-toe")).toHaveLength(2);
    expect(juggler.group.getObjectsByProperty("name", "shoe-sole")).toHaveLength(2);
  });

  it("shows nothing inside the clothes from below", () => {
    const juggler = new ProceduralJuggler();
    juggler.group.updateMatrixWorld(true);
    const firstAbove = (x: number, z: number) =>
      new THREE.Raycaster(new THREE.Vector3(x, 0.3, z), new THREE.Vector3(0, 1, 0)).intersectObject(juggler.group)
        .find(hit => hit.object.visible)!;
    // Between the legs is the crotch of the shorts, not the inside of the shirt.
    for (const z of [-0.1, -0.06, -0.02]) expect(firstAbove(0, z).object.name).toBe("shorts-pelvis");
    // Just inside the loose hem, front and back, the shirt is closed above the waist.
    for (const z of [0.062, -0.182]) {
      const hit = firstAbove(0, z);
      expect(hit.object.name).toBe("tshirt-body");
      expect(hit.point.y).toBeLessThan(0.93);
    }
  });

  it("uses tapered meshes with the neck seated inside the collar", () => {
    const juggler = new ProceduralJuggler();
    juggler.group.updateMatrixWorld(true);

    const torso = juggler.group.getObjectByName("torso-ribcage")!;
    const collar = juggler.group.getObjectByName("tshirt-collar")!;
    const neck = juggler.group.getObjectByName("neck")!;
    const torsoBounds = new THREE.Box3().setFromObject(torso);
    const collarBounds = new THREE.Box3().setFromObject(collar);
    const neckBounds = new THREE.Box3().setFromObject(neck);

    expect(torsoBounds.max.x - torsoBounds.min.x).toBeGreaterThan(0.44);
    expect(torsoBounds.max.z - torsoBounds.min.z).toBeLessThan(0.3);
    expect(neckBounds.min.y).toBeLessThanOrEqual(collarBounds.max.y + 0.01);
    expect(neckBounds.max.y).toBeGreaterThan(collarBounds.max.y);
  });
});

it("keeps leg segments connected and shoes planted during body movement", () => {
  const juggler = new ProceduralJuggler();
  const legs = (juggler as unknown as {
    legs: { thigh: THREE.Group; calf: THREE.Mesh; knee: THREE.Mesh; foot: THREE.Group }[];
  }).legs;
  const initialFeet = legs.map(leg => leg.foot.position.clone());
  for (const bob of [0, 0.015, 0.035, -0.01]) {
    juggler.update(
      new THREE.Vector3(-0.2, 1.1, 0.5), new THREE.Vector3(0.2, 1.1, 0.5),
      new THREE.Vector3(), new THREE.Vector3(), 0, 0, 0, 0, 2.5, 3, bob,
    );
    juggler.group.updateMatrixWorld(true);
    legs.forEach((leg, index) => {
      const hip = leg.thigh.localToWorld(new THREE.Vector3(0, -0.18, 0));
      const thighEnd = leg.thigh.localToWorld(new THREE.Vector3(0, 0.18, 0));
      const calfStart = leg.calf.localToWorld(new THREE.Vector3(0, -0.18, 0));
      const ankle = leg.calf.localToWorld(new THREE.Vector3(0, 0.18, 0));
      expect(thighEnd.distanceTo(leg.knee.position)).toBeLessThan(1e-8);
      expect(calfStart.distanceTo(leg.knee.position)).toBeLessThan(1e-8);
      expect(leg.foot.position.distanceTo(initialFeet[index])).toBe(0);
      const kneeAngle = THREE.MathUtils.radToDeg(
        hip.sub(leg.knee.position).angleTo(ankle.sub(leg.knee.position)),
      );
      expect(kneeAngle).toBeGreaterThan(bob === 0 ? 145 : 135);
    });
  }
});

it("coordinates the torso and shoulders with the throwing arm", () => {
  const juggler = new ProceduralJuggler();
  juggler.update(
    new THREE.Vector3(0.2, 1.35, 0.4),
    new THREE.Vector3(-0.2, 1.12, 0.4),
    new THREE.Vector3(0, 4, 0),
    new THREE.Vector3(),
    0,
    0,
    0,
    0,
    2,
    3,
  );
  const rig = juggler as unknown as {
    torso: THREE.Group;
    leftArm: { shoulder: THREE.Vector3 };
    rightArm: { shoulder: THREE.Vector3 };
  };

  expect(rig.torso.rotation.y).toBeLessThan(-0.04);
  expect(rig.leftArm.shoulder.z).toBeGreaterThan(rig.rightArm.shoulder.z + 0.03);
  expect(rig.leftArm.shoulder.y).toBeGreaterThan(rig.rightArm.shoulder.y);
});

it("keeps the angled club grip seated in the palm", () => {
  const juggler = new ProceduralJuggler();
  juggler.propType = "club";
  const rig = juggler as unknown as {
    leftArm: { hand: { group: THREE.Group }; elbowJoint: THREE.Mesh };
    rightArm: { hand: { group: THREE.Group }; elbowJoint: THREE.Mesh };
  };
  for (const grip of [0.08, 0.35, 0.68]) {
    juggler.update(new THREE.Vector3(0.3, 1.1, 0.4), new THREE.Vector3(-0.3, 1.1, 0.4),
      new THREE.Vector3(0.2, -0.4, 0), new THREE.Vector3(-0.2, -0.4, 0),
      grip, grip, 0.4, 0.4, 2, 3);
    for (const hand of ["left", "right"] as const) {
      const palm = rig[hand === "left" ? "leftArm" : "rightArm"].hand.group;
      const orientation = juggler.getPropQuaternionInHand(hand);
      const forearmDirection = palm.position.clone()
        .sub(rig[hand === "left" ? "leftArm" : "rightArm"].elbowJoint.position)
        .normalize();
      expect(new THREE.Vector3(0, 0, 1).applyQuaternion(palm.quaternion).angleTo(forearmDirection))
        .toBeLessThan(Math.PI / 4);
      const contact = new THREE.Vector3(0, -0.2, 0).applyQuaternion(orientation)
        .add(juggler.getBallPositionInHand(hand)).sub(palm.position)
        .applyQuaternion(palm.quaternion.clone().invert());
      expect(contact.y).toBeCloseTo(0.030, 8);
      expect(contact.x).toBeCloseTo(hand === "left" ? 0.005 : -0.005, 8);
      expect(contact.z).toBeCloseTo(0.055, 8);
      const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(orientation)
        .applyQuaternion(palm.quaternion.clone().invert());
      const expectedAxis = new THREE.Vector3(hand === "left" ? 0.7 : -0.7, 0.6, 1).normalize();
      expect(axis.distanceTo(expectedAxis)).toBeLessThan(1e-8);
    }
  }
});

it("settles a stationary club catch without alternating arm poses", () => {
  const juggler = new ProceduralJuggler();
  juggler.propType = "club";
  const rig = juggler as unknown as { leftArm: { hand: { group: THREE.Group }; elbowJoint: THREE.Mesh } };
  let previous = new THREE.Vector3();
  let largestStep = 0;
  for (let frame = 0; frame < 180; frame++) {
    juggler.update(new THREE.Vector3(0.3, 1.1, 0.4), new THREE.Vector3(-0.3, 1.1, 0.4),
      new THREE.Vector3(), new THREE.Vector3(), 0.68, 0.68, 0, 0, 2, 3);
    const wrist = rig.leftArm.hand.group.position;
    if (frame > 120) largestStep = Math.max(largestStep, wrist.distanceTo(previous));
    previous.copy(wrist);
  }
  expect(largestStep).toBeLessThan(0.0001);
});

it("keeps club-catching elbows close and wraps all fingertips around the handle", () => {
  type TestFinger = {
    root: THREE.Group; distal: THREE.Group; tip?: THREE.Group;
    distalLength: number; tipLength: number;
  };
  type TestArm = {
    shoulder: THREE.Vector3;
    elbowJoint: THREE.Mesh;
    hand: { group: THREE.Group; fingers: TestFinger[] };
  };
  const pose = (grip: number) => {
    const juggler = new ProceduralJuggler();
    juggler.propType = "club";
    juggler.update(
      new THREE.Vector3(0.3, 1.1, 0.4),
      new THREE.Vector3(-0.3, 1.1, 0.4),
      new THREE.Vector3(),
      new THREE.Vector3(),
      grip,
      grip,
      0,
      0,
      2,
      3,
    );
    return { juggler, arm: (juggler as unknown as { leftArm: TestArm }).leftArm };
  };

  const loose = pose(0.08).arm;
  const caught = pose(0.68);
  expect(Math.abs(loose.elbowJoint.position.x - loose.shoulder.x))
    .toBeLessThan(0.08);
  expect(Math.abs(caught.arm.elbowJoint.position.x - caught.arm.shoulder.x))
    .toBeLessThan(0.08);

  caught.juggler.group.updateMatrixWorld(true);
  for (const finger of caught.arm.hand.fingers) {
    const tip = (finger.tip ?? finger.distal).localToWorld(
      new THREE.Vector3(0, 0, finger.tip ? finger.tipLength : finger.distalLength),
    );
    const axis = new THREE.Vector3(0, 1, 0)
      .applyQuaternion(caught.juggler.getPropQuaternionInHand("left"));
    const offset = tip.sub(caught.juggler.getBallPositionInHand("left"));
    const along = offset.dot(axis);
    const distanceToHandleAxis = offset.addScaledVector(axis, -along).length();
    expect(distanceToHandleAxis).toBeGreaterThan(0.012);
    expect(distanceToHandleAxis).toBeLessThan(0.022);
    expect(along).toBeGreaterThan(-0.285);
    expect(along).toBeLessThan(-0.08);
  }
});

it("keeps the forearm connected and the angled grip stable through the arm stroke", () => {
  const juggler = new ProceduralJuggler();
  juggler.propType = "club";
  const rig = juggler as unknown as {
    leftArm: { shoulder: THREE.Vector3; elbowJoint: THREE.Mesh; forearm: THREE.Mesh; hand: { group: THREE.Group } };
    rightArm: { shoulder: THREE.Vector3; elbowJoint: THREE.Mesh; forearm: THREE.Mesh; hand: { group: THREE.Group } };
  };

  for (const phase of [
    { centreX: 0.33, centreY: 1.50, grip: 0.08, minimumWristY: 1.05 },
    { centreX: 0.25, centreY: 0.92, grip: 0.68, minimumWristY: 0.92 },
    { centreX: 0.18, centreY: 1.48, grip: 0.06, minimumWristY: 1.05 },
  ]) {
    juggler.update(
      new THREE.Vector3(phase.centreX, phase.centreY, 0.50),
      new THREE.Vector3(-phase.centreX, phase.centreY, 0.50),
      new THREE.Vector3(),
      new THREE.Vector3(),
      phase.grip,
      phase.grip,
      0,
      0,
      2,
      3,
    );
    for (const hand of ["left", "right"] as const) {
      const axis = new THREE.Vector3(0, 1, 0)
        .applyQuaternion(juggler.getPropQuaternionInHand(hand));
      const arm = rig[hand === "left" ? "leftArm" : "rightArm"];
      const wrist = arm.hand.group.position;
      const forearmDirection = wrist.clone().sub(arm.elbowJoint.position).normalize();
      expect(wrist.y).toBeGreaterThan(phase.minimumWristY);
      expect(wrist.y).toBeLessThan(1.35);
      const forearmAxis = new THREE.Vector3(0, 0, 1).applyQuaternion(arm.forearm.quaternion);
      expect(forearmAxis.angleTo(forearmDirection)).toBeLessThan(1e-7);
      arm.forearm.updateMatrix();
      const wristEnd = new THREE.Vector3(0, 0, 0.165).applyMatrix4(arm.forearm.matrix);
      expect(wristEnd.distanceTo(wrist)).toBeLessThan(1e-8);
      const handAxis = new THREE.Vector3(0, 0, 1).applyQuaternion(arm.hand.group.quaternion);
      expect(axis.angleTo(handAxis)).toBeCloseTo(Math.atan(Math.hypot(0.7, 0.6)), 8);
      if (phase.centreY < 1.1) {
        const elbowToShoulder = arm.shoulder.clone()
          .sub(arm.elbowJoint.position)
          .normalize();
        const elbowToWrist = wrist.clone()
          .sub(arm.elbowJoint.position)
          .normalize();
        const elbowAngle = THREE.MathUtils.radToDeg(
          elbowToShoulder.angleTo(elbowToWrist),
        );
        expect(elbowAngle).toBeLessThan(150);
      }
    }
  }
});

it("matches club-turn elbow width to the ball-turn pose", () => {
  const turnElbows = (propType: "ball" | "club") => {
    const juggler = new ProceduralJuggler();
    juggler.propType = propType;
    juggler.update(
      new THREE.Vector3(0.12, 1.14, 0.19),
      new THREE.Vector3(-0.12, 1.14, 0.19),
      new THREE.Vector3(),
      new THREE.Vector3(),
      0.68,
      0.68,
      0,
      0,
      2,
      3,
      0,
      0,
      new THREE.Vector3(),
      new THREE.Vector3(),
      false,
      undefined,
      undefined,
      0,
      undefined,
      undefined,
      1,
    );
    const rig = juggler as unknown as {
      leftArm: { elbowJoint: THREE.Mesh };
      rightArm: { elbowJoint: THREE.Mesh };
    };
    return [
      Math.abs(rig.leftArm.elbowJoint.position.x),
      Math.abs(rig.rightArm.elbowJoint.position.x),
    ];
  };

  const ballElbows = turnElbows("ball");
  const clubElbows = turnElbows("club");
  clubElbows.forEach((width, index) => {
    expect(width).toBeLessThanOrEqual(ballElbows[index] + 0.01);
  });
});
