import { afterEach, describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { buildSchedule } from "../src/core/buildSchedule";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import {
  applyThrowStyle,
  defaultCatchWidthCm,
  eventCatchPosition,
  eventReleasePosition,
  sampleBetweenLegsBlend,
  sampleHandTarget,
  sampleThrow,
  sampleLegStanceBlend,
  sampleTreblaAimBlend,
  setCatchWidth,
  setPatternScale,
  setPropType,
  setThrowStyle,
  throwContactBeat,
  throwReleaseBeat,
} from "../src/simulation/trajectory";
import { defaultTempoForSiteswap } from "../src/simulation/defaultTempo";
import { clubFlightAxis } from "../src/simulation/clubSwing";
import { findFlightCollision } from "../src/simulation/collisions";
import { ProceduralJuggler } from "../src/scene/ProceduralJuggler";
import type { Hand, Schedule, ThrowEvent, ThrowStyle } from "../src/core/types";

function styledSchedule(source: string, style: ThrowStyle, durationBeats = 48): Schedule {
  const schedule = buildSchedule(parseSiteswap(source), { durationBeats });
  for (const event of schedule.events) event.style = style;
  for (const events of schedule.eventsByBall.values()) {
    for (let i = 0; i < events.length - 1; i++) {
      events[i].nextStyle = events[i + 1].style ?? "standard";
    }
  }
  return schedule;
}

function eventsByHand(schedule: Schedule): Record<Hand, ThrowEvent[]> {
  return {
    left: schedule.events.filter((e) => e.sourceHand === "left"),
    right: schedule.events.filter((e) => e.sourceHand === "right"),
  };
}

function incomingByBeat(schedule: Schedule): Record<Hand, Map<number, ThrowEvent>> {
  const map: Record<Hand, Map<number, ThrowEvent>> = { left: new Map(), right: new Map() };
  for (const event of schedule.events) {
    map[event.destinationHand].set(event.catchBeat, event);
  }
  return map;
}

describe("body throw names in a routine", () => {
  it("reads the plain names and the jugglers' own", () => {
    const stylesOf = (line: string) => buildRoutineScript(`ball\n3\n${line}\n3 normal throws`).regions.map(region => region.style);
    for (const line of ["3 body throws", "body throws", "3 alberts"]) expect(stylesOf(line), line).toEqual(["standard", "albert", "standard"]);
    for (const line of ["3 reverse body throws", "reverse body throws", "3 treblas"]) expect(stylesOf(line), line).toEqual(["standard", "trebla", "standard"]);
  });
});

describe("Albert and Trebla body throws", () => {
  afterEach(() => {
    setPropType("ball");
    setThrowStyle("standard");
    setPatternScale(0.82);
    setCatchWidth(0.65);
  });

  it("releases Alberts low below the crotch, behind the body, with forward-over-shoulder club tumble", () => {
    setPropType("club");
    setThrowStyle("albert");
    const schedule = styledSchedule("3", "albert", 24);
    const event = schedule.events[8];
    const rel = eventReleasePosition(event);
    const cat = eventCatchPosition(event);
    // Let go low in the swing, the hand in front of the crotch with the club pointing back under it...
    expect(rel.y).toBeLessThanOrEqual(0.45);
    expect(rel.z).toBeLessThan(0.15);
    // ...and its momentum carries it on back under the legs before it climbs behind the back.
    const spb = 60 / defaultTempoForSiteswap([3], "albert");
    const early = sampleThrow(event, throwReleaseBeat(event) + 0.07 / spb, spb);
    expect(early.z, `club 0.07 s after release at (${early.x.toFixed(2)},${early.y.toFixed(2)},${early.z.toFixed(2)})`).toBeLessThan(-0.35);
    expect(early.y).toBeLessThan(0.7);
    // Caught far out in front, at the top of the next swing.
    expect(cat.z).toBeGreaterThan(0.9);

    // Club Albert tumbles over the top toward the front (-Z axis).
    const axis = clubFlightAxis("albert", 3, "right", "left");
    expect(axis.z).toBe(-1);
  });

  it("keeps the Albert hand swinging through the release, never stopping to let go", () => {
    setPropType("club");
    setThrowStyle("albert");
    const schedule = styledSchedule("3", "albert", 24);
    const hands = eventsByHand(schedule);
    const incoming = incomingByBeat(schedule);
    const spb = 60 / defaultTempoForSiteswap([3], "albert");
    const juggler = new ProceduralJuggler();
    juggler.propType = "club";
    const event = hands.right.find((e) => e.beat >= 10)!;
    const release = throwReleaseBeat(event);
    const frame = 1 / 60;
    const previous = new THREE.Vector3();
    const current = new THREE.Vector3();
    let slowest = Infinity;
    let slowestAt = 0;
    // From a second before (to settle the arm) to just after the release, at 60 frames a second.
    for (let seconds = -1; seconds <= 0.03 + 1e-9; seconds += frame) {
      const beat = release + seconds / spb;
      const st = sampleLegStanceBlend(hands.left, hands.right, beat);
      juggler.update(
        sampleHandTarget("left", hands.left, incoming.left, beat, spb),
        sampleHandTarget("right", hands.right, incoming.right, beat, spb),
        new THREE.Vector3(), new THREE.Vector3(), 0.5, 0.5, 0, 0, beat, 3, 0, 0,
        new THREE.Vector3(), new THREE.Vector3(), false, undefined, undefined, 0, undefined, undefined,
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, st.hinge, 0, 0, 0, st.wide,
        sampleBetweenLegsBlend(hands.left, incoming.left, beat),
        sampleBetweenLegsBlend(hands.right, incoming.right, beat),
        0, 0, st.squat,
        sampleTreblaAimBlend(hands.left, incoming.left, beat),
        sampleTreblaAimBlend(hands.right, incoming.right, beat),
      );
      juggler.group.updateMatrixWorld(true);
      juggler.getBallPositionInHand("right", undefined, current);
      if (seconds > -0.15) {
        const speed = current.distanceTo(previous) / frame;
        if (speed < slowest) {
          slowest = speed;
          slowestAt = seconds;
        }
      }
      previous.copy(current);
    }
    // A pendulum throw lets go mid-swing. Stopping first left the club nothing to fly on.
    expect(slowest, `hand slowest (m/s) ${slowestAt.toFixed(3)} s from the release`).toBeGreaterThan(0.4);
  });

  it("flies Albert clubs up behind the back, clear of the body", () => {
    setPropType("club");
    setThrowStyle("albert");
    const schedule = styledSchedule("3", "albert", 24);
    const hands = eventsByHand(schedule);
    const incoming = incomingByBeat(schedule);
    const spb = 60 / defaultTempoForSiteswap([3], "albert");
    const juggler = new ProceduralJuggler();
    juggler.propType = "club";
    const body: THREE.Mesh[] = [];
    juggler.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && /^(tshirt-body|torso-ribcage|neck|head|shorts-.*)$/.test(o.name)) body.push(o as THREE.Mesh);
    });
    expect(body.length).toBeGreaterThan(4);
    const event = hands.right.find((e) => e.beat >= 10)!;
    const release = throwReleaseBeat(event);
    const contact = throwContactBeat(event);
    const vertex = new THREE.Vector3();
    for (let k = 0; k <= 32; k++) {
      const beat = release + ((contact - release) * k) / 32;
      const st = sampleLegStanceBlend(hands.left, hands.right, beat);
      juggler.update(
        sampleHandTarget("left", hands.left, incoming.left, beat, spb),
        sampleHandTarget("right", hands.right, incoming.right, beat, spb),
        new THREE.Vector3(), new THREE.Vector3(), 0.5, 0.5, 0, 0, beat, 3, 0, 0,
        new THREE.Vector3(), new THREE.Vector3(), false, undefined, undefined, 0, undefined, undefined,
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, st.hinge, 0, 0, 0, st.wide,
        sampleBetweenLegsBlend(hands.left, incoming.left, beat),
        sampleBetweenLegsBlend(hands.right, incoming.right, beat),
        0, 0, st.squat,
        sampleTreblaAimBlend(hands.left, incoming.left, beat),
        sampleTreblaAimBlend(hands.right, incoming.right, beat),
      );
      juggler.group.updateMatrixWorld(true);
      const club = sampleThrow(event, beat, spb);
      // Past the release the club's centre keeps at least 12 cm from the body surface; at the very
      // start it is still in the hand, between the thighs.
      if (k < 2) continue;
      for (const mesh of body) {
        const position = mesh.geometry.attributes.position;
        for (let i = 0; i < position.count; i++) {
          // getVertexPosition applies the bones: the shirt is a skinned mesh that bends with the
          // stoop, and its raw vertices are the upright rest pose.
          mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld);
          const d = vertex.distanceTo(club);
          if (d < 0.12) {
            expect.fail(`club at (${club.x.toFixed(2)},${club.y.toFixed(2)},${club.z.toFixed(2)}) ${d.toFixed(3)} from ${mesh.name}, ${((beat - release) * spb).toFixed(2)} s after release`);
          }
        }
      }
    }
  });

  it.each(["ball", "club"] as const)("releases %s Treblas from under the crotch and catches them low in front on the far side", (prop) => {
    setPropType(prop);
    setThrowStyle("trebla");
    const schedule = styledSchedule("3", "trebla", 24);
    const hands = eventsByHand(schedule);
    const incoming = incomingByBeat(schedule);
    const spb = 60 / defaultTempoForSiteswap([3], "trebla");

    const event = hands.right[4];
    const rel = eventReleasePosition(event);
    const cat = eventCatchPosition(event);
    // Leaves from the centre gap, below the crotch.
    expect(Math.abs(rel.x)).toBeLessThan(0.08);
    expect(rel.y).toBeLessThan(0.6);
    // An ordinary catch: in front, on the far side, about waist height (not behind the back).
    expect(Math.sign(cat.x)).toBe(event.destinationHand === "left" ? 1 : -1);
    expect(cat.z).toBeGreaterThan(0.2);
    expect(cat.y).toBeLessThan(1.0);

    // Through the carry the hand passes outside and then behind its own thigh, never in front
    // of the crotch.
    const inc = incoming.right.get(event.beat)!;
    const at = (f: number) => sampleHandTarget(
      "right", hands.right, incoming.right,
      throwContactBeat(inc) + (throwReleaseBeat(event) - throwContactBeat(inc)) * f, spb,
    );
    expect(Math.abs(at(0.4).x)).toBeGreaterThan(0.3);
    expect(at(0.75).z).toBeLessThan(-0.15);
  });

  it.each(["ball", "club"] as const)("shoots %s Treblas forward out from between the legs, clear of the torso and face", (prop) => {
    setPropType(prop);
    setThrowStyle("trebla");
    const schedule = styledSchedule("3", "trebla", 24);
    const spb = 60 / defaultTempoForSiteswap([3], "trebla");
    for (const event of schedule.events.filter((e) => e.beat >= 8 && e.beat < 14)) {
      const release = throwReleaseBeat(event);
      const contact = throwContactBeat(event);
      // Leaves exactly from the hand.
      expect(sampleThrow(event, release, spb).distanceTo(eventReleasePosition(event))).toBeLessThan(1e-6);
      for (let f = 0; f <= 1; f += 0.02) {
        const p = sampleThrow(event, release + (contact - release) * f, spb);
        // In front of the shorts at crotch height, and of the belly, chest and face above it
        // (front of the body at z ~0.12) with room for a tumbling club's body.
        if (Math.abs(p.x) < 0.22 && p.y > 0.62 && p.y < 1.8) {
          const clearZ = p.y < 0.8 ? 0.08 : prop === "club" ? 0.24 : 0.18;
          expect(p.z, `${prop} beat ${event.beat} flight ${f.toFixed(2)} at (${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)})`).toBeGreaterThan(clearZ);
        }
      }
    }
  });

  it.each([
    ["ball", "3", "albert"],
    ["ball", "4", "albert"],
    ["ball", "5", "albert"],
    ["club", "3", "albert"],
    ["club", "4", "albert"],
    ["club", "5", "albert"],
    ["ball", "3", "trebla"],
    ["ball", "4", "trebla"],
    ["ball", "5", "trebla"],
    ["club", "3", "trebla"],
    ["club", "4", "trebla"],
    ["club", "5", "trebla"],
  ] as const)("juggles %s %s %s without airborne collisions at 100%% competence", (prop, pattern, style) => {
    setPropType(prop);
    setThrowStyle(style);
    const parsed = parseSiteswap(pattern);
    const count = parsed.values.reduce((a, b) => a + b, 0) / parsed.values.length;
    setCatchWidth(defaultCatchWidthCm(prop, count) / 100);
    const schedule = styledSchedule(pattern, style, 48);
    const spb = 60 / defaultTempoForSiteswap(parsed.values, style);
    const collision = findFlightCollision(schedule, 0, 40, spb, false);
    expect(collision).toBeUndefined();
  });

  it.each([
    ["ball", "albert"],
    ["club", "albert"],
    ["ball", "trebla"],
    ["club", "trebla"],
  ] as const)("switches %s 3 cleanly between standard and %s without collisions", (prop, style) => {
    setPropType(prop);
    setThrowStyle("standard");
    setCatchWidth(defaultCatchWidthCm(prop, 3) / 100);
    const schedule = styledSchedule("3", "standard", 48);
    applyThrowStyle(schedule.events, 8.2, style);
    applyThrowStyle(schedule.events, 22.2, "standard");
    for (const events of schedule.eventsByBall.values()) {
      for (let i = 0; i < events.length - 1; i++) {
        events[i].nextStyle = events[i + 1].style ?? "standard";
      }
    }
    const spb = 60 / defaultTempoForSiteswap([3], style);
    const collision = findFlightCollision(schedule, 0, 40, spb, false);
    expect(collision).toBeUndefined();
  });

  it.each(["albert", "trebla"] as const)("keeps elbows open (< 90 deg) with straight-arm pendulum swing and natural neck hinge during club %s", (style) => {
    setPropType("club");
    setThrowStyle(style);
    const schedule = styledSchedule("3", style, 24);
    const hands = eventsByHand(schedule);
    const incoming = incomingByBeat(schedule);
    const spb = 60 / defaultTempoForSiteswap([3], style);

    const stance = sampleLegStanceBlend(hands.left, hands.right, 12);
    expect(stance.wide).toBeGreaterThan(0.9);
    if (style === "albert") {
      // Albert bends ~30 deg forward to reach through the legs from the front.
      expect(stance.hinge).toBeGreaterThan(0.4);
      expect(stance.squat).toBe(0);
    } else {
      // Trebla stays nearly upright and sinks on bent knees instead.
      expect(stance.hinge).toBeLessThan(0.15);
      expect(stance.squat).toBeGreaterThan(0.9);
    }

    const juggler = new ProceduralJuggler();
    juggler.propType = "club";
    let maxElbowFlexDeg = 0;
    let minElbowFlexDeg = 180;
    const sPos = new THREE.Vector3();
    const ePos = new THREE.Vector3();
    const wPos = new THREE.Vector3();
    const uVec = new THREE.Vector3();
    const fVec = new THREE.Vector3();
    const anyJuggler = juggler as unknown as {
      pelvis: THREE.Object3D;
      legs: { x: number; knee: THREE.Object3D; foot: THREE.Object3D }[];
      leftArm: { shoulderJoint: THREE.Object3D; elbowJoint: THREE.Object3D; hand: { group: THREE.Object3D } };
      rightArm: { shoulderJoint: THREE.Object3D; elbowJoint: THREE.Object3D; hand: { group: THREE.Object3D } };
    };
    const pelvisPos = new THREE.Vector3();
    const kneePos = new THREE.Vector3();
    const anklePos = new THREE.Vector3();
    const hipPos = new THREE.Vector3();
    const probe = new THREE.Vector3();
    const palmNormal = new THREE.Vector3();
    const handQuat = new THREE.Quaternion();
    // The real shorts mesh (pelvis and both legs), to keep the forearm and hand out of the crotch
    // and buttocks; the box test below is only a rough stand-in for it.
    const shortsMeshes: THREE.Mesh[] = [];
    juggler.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o.name.startsWith("shorts-")) shortsMeshes.push(o as THREE.Mesh);
    });
    expect(shortsMeshes.length).toBeGreaterThan(0);
    const shortsVertex = new THREE.Vector3();
    const forearmLine = new THREE.Line3();
    const closest = new THREE.Vector3();
    let minForearmShorts = Infinity;
    let minForearmShortsInfo = "";
    let sawDownBackPalm = false;
    let sawUpPalmAtRelease = false;

    for (let beat = 10; beat < 14; beat += 0.1) {
      const lTarget = sampleHandTarget("left", hands.left, incoming.left, beat, spb);
      const rTarget = sampleHandTarget("right", hands.right, incoming.right, beat, spb);
      const lBlend = sampleBetweenLegsBlend(hands.left, incoming.left, beat);
      const rBlend = sampleBetweenLegsBlend(hands.right, incoming.right, beat);
      const st = sampleLegStanceBlend(hands.left, hands.right, beat);
      juggler.update(
        lTarget,
        rTarget,
        new THREE.Vector3(),
        new THREE.Vector3(),
        0.5,
        0.5,
        0,
        0,
        beat,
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
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        st.hinge,
        0,
        0,
        0,
        st.wide,
        lBlend,
        rBlend,
        0,
        0,
        st.squat,
        sampleTreblaAimBlend(hands.left, incoming.left, beat),
        sampleTreblaAimBlend(hands.right, incoming.right, beat),
      );
      juggler.group.updateMatrixWorld(true);
      anyJuggler.pelvis.getWorldPosition(pelvisPos);
      const thighSegments: [THREE.Vector3, THREE.Vector3][] = [];
      const calfSegments: [THREE.Vector3, THREE.Vector3][] = [];
      for (const leg of anyJuggler.legs) {
        hipPos.set(leg.x, pelvisPos.y, pelvisPos.z);
        leg.knee.getWorldPosition(kneePos);
        leg.foot.getWorldPosition(anklePos);
        anklePos.y += 0.12;
        thighSegments.push([hipPos.clone(), kneePos.clone()]);
        calfSegments.push([kneePos.clone(), anklePos.clone()]);
      }
      let minThighDist = Infinity;
      let minThighInfo = "";
      let minCalfDist = Infinity;
      let minClubLegDist = Infinity;
      let minClubLegInfo = "";
      const clubPos = new THREE.Vector3();
      const clubQuat = new THREE.Quaternion();
      const clubAxis = new THREE.Vector3();
      const clubKnob = new THREE.Vector3();
      const clubTop = new THREE.Vector3();
      for (const [handName, arm, blend, handEvents] of [
        ["left", anyJuggler.leftArm, lBlend, hands.left],
        ["right", anyJuggler.rightArm, rBlend, hands.right],
      ] as const) {
        arm.shoulderJoint.getWorldPosition(sPos);
        arm.elbowJoint.getWorldPosition(ePos);
        arm.hand.group.getWorldPosition(wPos);
        if (blend > 0.7) {
          arm.hand.group.getWorldQuaternion(handQuat);
          // Hand local +Y is the palm normal; at the bottom of an Albert it must face backward/downward (z < 0).
          palmNormal.set(0, 1, 0).applyQuaternion(handQuat);
          if (palmNormal.z < -0.2) sawDownBackPalm = true;
          // A Trebla is scooped forward palm-up, like an ordinary cascade throw.
          if (sampleTreblaAimBlend(handEvents, incoming[handName], beat) > 0.95 && palmNormal.y > 0.5) sawUpPalmAtRelease = true;
        }
        uVec.subVectors(ePos, sPos).normalize();
        fVec.subVectors(wPos, ePos).normalize();
        // Forearm from the elbow to the fingertips, about 8 cm past the wrist joint.
        forearmLine.set(ePos, wPos.clone().addScaledVector(fVec, 0.08));
        for (const mesh of shortsMeshes) {
          const position = mesh.geometry.attributes.position;
          for (let i = 0; i < position.count; i++) {
            shortsVertex.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
            forearmLine.closestPointToPoint(shortsVertex, true, closest);
            const d = closest.distanceTo(shortsVertex);
            if (d < minForearmShorts) {
              minForearmShorts = d;
              minForearmShortsInfo = `${style} beat ${beat.toFixed(2)} ${handName} forearm near shorts at (${shortsVertex.x.toFixed(2)},${shortsVertex.y.toFixed(2)},${shortsVertex.z.toFixed(2)})`;
            }
          }
        }
        const flexDeg = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(uVec.dot(fVec), -1, 1)));
        if (flexDeg > maxElbowFlexDeg) maxElbowFlexDeg = flexDeg;
        if (flexDeg < minElbowFlexDeg) minElbowFlexDeg = flexDeg;

        // No part of the upper arm or forearm may phase through the pelvis/shorts or either leg.
        for (const [a, b] of [[sPos, ePos], [ePos, wPos]] as const) {
          for (let i = 0; i <= 10; i++) {
            probe.lerpVectors(a, b, i / 10);
            const insidePelvis =
              Math.abs(probe.x - pelvisPos.x) < 0.14 &&
              probe.y > pelvisPos.y - 0.10 &&
              probe.y < pelvisPos.y + 0.10 &&
              probe.z > pelvisPos.z - 0.10 &&
              probe.z < pelvisPos.z + 0.10;
            expect(
              insidePelvis,
              `${style} beat ${beat.toFixed(2)} ${handName} arm inside pelvis at (${probe.x.toFixed(2)},${probe.y.toFixed(2)},${probe.z.toFixed(2)}), pelvis (${pelvisPos.x.toFixed(2)},${pelvisPos.y.toFixed(2)},${pelvisPos.z.toFixed(2)})`,
            ).toBe(false);
            for (const [la, lb] of thighSegments) {
              const ab = lb.clone().sub(la);
              const t = THREE.MathUtils.clamp(probe.clone().sub(la).dot(ab) / Math.max(ab.lengthSq(), 1e-6), 0, 1);
              const d = probe.distanceTo(la.clone().addScaledVector(ab, t));
              if (d < minThighDist) {
                minThighDist = d;
                const tgt = handName === "left" ? lTarget : rTarget;
                minThighInfo = `${handName} tgt=(${tgt.x.toFixed(2)},${tgt.y.toFixed(2)},${tgt.z.toFixed(2)}) w=(${wPos.x.toFixed(2)},${wPos.y.toFixed(2)},${wPos.z.toFixed(2)})`;
              }
            }
            for (const [la, lb] of calfSegments) {
              const ab = lb.clone().sub(la);
              const t = THREE.MathUtils.clamp(probe.clone().sub(la).dot(ab) / Math.max(ab.lengthSq(), 1e-6), 0, 1);
              const d = probe.distanceTo(la.clone().addScaledVector(ab, t));
              if (d < minCalfDist) minCalfDist = d;
            }
          }
        }

        // When this hand is carrying a club, no part of the club (handle or fat body) may intersect either leg.
        const nextEv = handEvents.find((e) => throwReleaseBeat(e) >= beat);
        const incEv = nextEv ? incoming[handName].get(nextEv.beat) : undefined;
        const holdingClub = incEv !== undefined && beat >= throwContactBeat(incEv);
        if (holdingClub) {
          juggler.getBallPositionInHand(handName, new THREE.Vector3(), clubPos);
          juggler.getPropQuaternionInHand(handName, clubQuat);
          clubAxis.set(0, 1, 0).applyQuaternion(clubQuat);
          clubKnob.copy(clubPos).addScaledVector(clubAxis, -0.24);
          clubTop.copy(clubPos).addScaledVector(clubAxis, 0.24);
          for (let i = 0; i <= 10; i++) {
            const frac = i / 10;
            probe.lerpVectors(clubKnob, clubTop, frac);
            // Tapered club radius: ~1.4 cm on handle, ~4.0 cm on body.
            const clubRadius = frac < 0.5 ? 0.014 : THREE.MathUtils.lerp(0.014, 0.040, (frac - 0.5) * 2);
            for (const [la, lb] of thighSegments) {
              const ab = lb.clone().sub(la);
              const t = THREE.MathUtils.clamp(probe.clone().sub(la).dot(ab) / Math.max(ab.lengthSq(), 1e-6), 0, 1);
              const gap = probe.distanceTo(la.clone().addScaledVector(ab, t)) - clubRadius - 0.068;
              if (gap < minClubLegDist) {
                minClubLegDist = gap;
                minClubLegInfo = `${handName} club thigh at (${probe.x.toFixed(2)},${probe.y.toFixed(2)},${probe.z.toFixed(2)}) frac ${frac.toFixed(1)}`;
              }
            }
            for (const [la, lb] of calfSegments) {
              const ab = lb.clone().sub(la);
              const t = THREE.MathUtils.clamp(probe.clone().sub(la).dot(ab) / Math.max(ab.lengthSq(), 1e-6), 0, 1);
              const gap = probe.distanceTo(la.clone().addScaledVector(ab, t)) - clubRadius - 0.052;
              if (gap < minClubLegDist) {
                minClubLegDist = gap;
                minClubLegInfo = `${handName} club calf at (${probe.x.toFixed(2)},${probe.y.toFixed(2)},${probe.z.toFixed(2)}) frac ${frac.toFixed(1)}`;
              }
            }
          }
        }
      }
      expect(minThighDist, `${style} beat ${beat.toFixed(2)} arm-to-thigh clearance [${minThighInfo}]`).toBeGreaterThan(0.105);
      expect(minCalfDist, `${style} beat ${beat.toFixed(2)} arm-to-calf clearance`).toBeGreaterThan(0.09);
      expect(minClubLegDist, `${style} beat ${beat.toFixed(2)} held-club-to-leg surface gap [${minClubLegInfo}]`).toBeGreaterThan(0);
    }

    // The forearm is about 3.5 cm thick: its centre line must stay further than that from the
    // surface of the shorts, or it sinks into the crotch or buttocks.
    expect(minForearmShorts, minForearmShortsInfo).toBeGreaterThan(0.035);

    if (style === "albert") {
      // Palm faces backward/downward during the between-the-legs swing (never forward).
      expect(sawDownBackPalm).toBe(true);
    } else {
      expect(sawUpPalmAtRelease).toBe(true);
    }
    // Arm extends straight through the bottom of the swing and never folds past 90 degrees.
    expect(minElbowFlexDeg).toBeLessThan(25);
    expect(maxElbowFlexDeg).toBeLessThan(90);
  });

  it("compiles Albert and Trebla lines in routine scripts for both balls and clubs", () => {
    const ballRoutine = buildRoutineScript("ball\n3\n3 alberts\n3 treblas\nnormal\nstop");
    expect(ballRoutine.schedule.events.some((e) => e.style === "albert")).toBe(true);
    expect(ballRoutine.schedule.events.some((e) => e.style === "trebla")).toBe(true);

    const clubRoutine = buildRoutineScript("club\n3\nalbert\ntrebla\nnormal\nstop");
    expect(clubRoutine.schedule.events.some((e) => e.style === "albert")).toBe(true);
    expect(clubRoutine.schedule.events.some((e) => e.style === "trebla")).toBe(true);
  });
});
