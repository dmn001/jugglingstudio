import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildRoutineScript, routineLocation, withoutLineSettings } from "../src/core/buildRoutineScript";
import { scheduledTurns } from "../src/core/buildFiveUp360";
import { addConferenceVirtualScreens, isLocation, LOCATION_IDS, LOCATION_LABELS, LOCATION_LOOKS, ROAM_BOUNDS, ROOM_BOUNDS } from "../src/scene/locations";
import { createParkLife } from "../src/scene/parkLife";
import { createDuskSkyline } from "../src/scene/duskSkyline";
import { createBalloons, PARK_BENCHES, WILLOWS } from "../src/scene/parkProps";
import { ROOFTOP_SEATS } from "../src/scene/rooftopProps";
import { HIDING_TREE, LAKE_LEVEL, lakeEdge, LAWN_RADIUS, lawnGroundHeight, parkGroundHeight } from "../src/scene/scenery";
import { ProceduralJuggler } from "../src/scene/ProceduralJuggler";
import { setMovementPath, setRoamBounds, walkingRoot } from "../src/simulation/bodyMotion";

describe("locations", () => {
  it("offers a label and a complete look for every location", () => {
    for (const id of LOCATION_IDS) {
      expect(LOCATION_LABELS[id].length).toBeGreaterThan(0);
      const look = LOCATION_LOOKS[id];
      expect(look.exposure).toBeGreaterThan(0);
      expect(look.key.intensity).toBeGreaterThan(0);
      expect(look.key.position).toHaveLength(3);
      expect(look.fill.intensity).toBeGreaterThan(0);
      expect(look.environmentIntensity).toBeGreaterThan(0);
    }
  });

  it("keeps the lawn on the painted sky and unbounded", () => {
    expect(LOCATION_LOOKS.lawn.backdrop).toBe("sky");
    expect(ROOM_BOUNDS.lawn).toBeUndefined();
  });

  it("gives every indoor location a room of its own and camera bounds", () => {
    for (const id of ["squash-court", "sports-hall", "conference-room"] as const) {
      expect(typeof LOCATION_LOOKS[id].backdrop).toBe("number");
      const bounds = ROOM_BOUNDS[id];
      expect(bounds).toBeDefined();
      expect(bounds!.halfWidth).toBeGreaterThan(0);
      expect(bounds!.maxZ).toBeGreaterThan(0);
      expect(bounds!.minZ).toBeLessThan(0);
      expect(bounds!.maxY).toBeGreaterThan(6);
    }
    expect(ROOM_BOUNDS["conference-room"]!.maxZ).toBeGreaterThan(Math.abs(ROOM_BOUNDS["conference-room"]!.minZ) * 3);
    expect(ROOM_BOUNDS["sports-hall"]!.maxZ).toBeGreaterThan(Math.abs(ROOM_BOUNDS["sports-hall"]!.minZ) * 2);
    expect(ROOM_BOUNDS["sports-hall"]!.maxX!).toBeGreaterThan(Math.abs(ROOM_BOUNDS["sports-hall"]!.minX!));
  });

  it("labels the gym and conference room locations", () => {
    expect(LOCATION_LABELS["sports-hall"]).toBe("Gym");
    expect(LOCATION_LABELS["conference-room"]).toBe("Conference room");
  });

  it("offers the beach, the rooftop and the studio", () => {
    // The two outdoors are on evening skies and unbounded; the studio is a room.
    expect(LOCATION_LOOKS.beach.backdrop).toBe("sunset-sky");
    expect(LOCATION_LOOKS.rooftop.backdrop).toBe("dusk-sky");
    expect(ROOM_BOUNDS.beach).toBeUndefined();
    expect(ROOM_BOUNDS.rooftop).toBeUndefined();
    expect(typeof LOCATION_LOOKS.studio.backdrop).toBe("number");
    expect(ROOM_BOUNDS.studio!.maxY).toBeGreaterThan(6);
    // The studio's own spotlight casts the shadow, as the conference stage's rig does.
    expect(LOCATION_LOOKS.studio.key.castShadow).toBe(false);

    expect(routineLocation("beach\n5\nstop")).toBe("beach");
    expect(routineLocation("location: rooftop\n5\nstop")).toBe("rooftop");
    expect(routineLocation("location roof\n5\nstop")).toBe("rooftop");
    expect(routineLocation("black box\n5\nstop")).toBe("studio");
    expect(buildRoutineScript("balls\ngym\n3\n360 to studio\n3\nstop").regions
      .find(region => region.lineIndex === 3)?.locationSwitch?.location).toBe("studio");
    expect(withoutLineSettings("360 beach")).toBe("360");
  });

  it("keeps a roaming juggler clear of the gym's background jugglers", () => {
    // The gym's roam area, in the hall's own space (the hall is turned a quarter and moved:
    // hall x = 6.5 - world z, hall z = world x - 5.5), against the nearest background
    // jugglers' reach there: x up to 2.8, z down to 1.2 and z up to -9.0.
    const roam = ROAM_BOUNDS["sports-hall"];
    expect(6.5 - roam.maxZ).toBeGreaterThanOrEqual(2.8 + 1.5 - 1e-9);
    expect(roam.maxX - 5.5).toBeLessThanOrEqual(1.2 - 1.5 + 1e-9);
    expect(roam.minX - 5.5).toBeGreaterThanOrEqual(-9.0 + 1.5 - 1e-9);
  });

  it("recognises only its own ids", () => {
    for (const id of LOCATION_IDS) expect(isLocation(id)).toBe(true);
    for (const value of ["", "sky", "Lawn", "indoor", null, undefined]) {
      expect(isLocation(value)).toBe(false);
    }
  });

  it("parses routine location directives without adding throws", () => {
    expect(routineLocation("clubs\n5\nstop")).toBeUndefined();
    expect(routineLocation("location: conference room\nclubs\n5\nstop")).toBe("conference-room");
    expect(routineLocation("ballroom\n5\nstop")).toBe("conference-room");
    expect(routineLocation("location gym\n5\nstop")).toBe("sports-hall");
    expect(routineLocation("squash court\n5\nstop")).toBe("squash-court");
    expect(routineLocation("location: lawn\n5\nstop")).toBe("lawn");

    const withLocation = buildRoutineScript("location: conference room\nballs\n3\nstop");
    const withoutLocation = buildRoutineScript("balls\n3\nstop");
    expect(withLocation.totalBeats).toBe(withoutLocation.totalBeats);
    expect(() => buildRoutineScript("location: moon\n3\nstop")).toThrow(/Unknown location/i);
  });

  it("moves a routine between locations from the line below each location line", () => {
    const script = "balls\ngym\n3\n360\nconference room\n3\n531\nlawn\n3\nstop";
    const { regions } = buildRoutineScript(script);
    // Script lines: 2 = 3, 3 = 360, 5 = 3, 6 = 531, 8 = 3, 9 = stop.
    const byLine = new Map(regions.map(region => [region.lineIndex, region.location]));
    expect(byLine.get(2)).toBe("sports-hall");
    expect(byLine.get(3)).toBe("sports-hall");
    expect(byLine.get(5)).toBe("conference-room");
    expect(byLine.get(6)).toBe("conference-room");
    expect(byLine.get(8)).toBe("lawn");
    expect(byLine.get(9)).toBe("lawn");
    // The opening location is the one in force at the first line, not the last one written.
    expect(routineLocation(script)).toBe("sports-hall");

    // Lines above the first location line keep the Location picker's own choice.
    const later = buildRoutineScript("balls\n3\nsquash court\n531\nstop");
    expect(later.regions[0].location).toBeUndefined();
    expect(later.regions.find(region => region.lineIndex === 3)?.location).toBe("squash-court");
    expect(routineLocation("balls\n3\nsquash court\n531\nstop")).toBeUndefined();

    // Location lines add no throws wherever they sit.
    const plain = buildRoutineScript("balls\n3\n531\nstop");
    expect(later.totalBeats).toBe(plain.totalBeats);
  });

  it("changes location mid-spin on a turn line that names one", () => {
    const script = "balls\ngym\n3\n360 lawn\n3\nstop";
    const { regions, schedule, totalBeats } = buildRoutineScript(script);
    // Script lines: 2 = 3, 3 = 360 lawn, 4 = 3, 5 = stop.
    const turn = regions.find(region => region.lineIndex === 3)!;
    const move = scheduledTurns(schedule)[0];
    // The turn starts where the routine was and moves while the props are up.
    expect(turn.location).toBe("sports-hall");
    expect(turn.locationSwitch?.location).toBe("lawn");
    expect(turn.locationSwitch!.beat).toBeGreaterThan(move.spinStartBeat);
    expect(turn.locationSwitch!.beat).toBeLessThan(move.spinEndBeat);
    // Every line after it is filmed in the new place, the collect included.
    expect(regions.find(region => region.lineIndex === 4)?.location).toBe("lawn");
    expect(regions.at(-1)?.location).toBe("lawn");

    // The venue adds no throws: it is the same turn as a plain 360, and "to" reads as well.
    const plain = buildRoutineScript("balls\ngym\n3\n360\n3\nstop");
    expect(totalBeats).toBe(plain.totalBeats);
    expect(buildRoutineScript("balls\ngym\n3\n360 to conference room\n3\nstop").regions
      .find(region => region.lineIndex === 3)?.locationSwitch?.location).toBe("conference-room");
    expect(plain.regions.some(region => region.locationSwitch !== undefined)).toBe(false);

    // The trick list names the turn, not the venue.
    expect(withoutLineSettings("360 lawn")).toBe("360");
    expect(withoutLineSettings("5 up 360 to Conference Room")).toBe("5 up 360");
    expect(withoutLineSettings("645")).toBe("645");

    // A pattern line can carry one too: it moves half way through the line, or on its @ catch.
    const halfWay = buildRoutineScript("balls\n3 lawn\nstop").regions[0];
    expect(halfWay.locationSwitch).toEqual({ beat: (halfWay.startBeat + halfWay.endBeat) / 2, location: "lawn" });
    expect(buildRoutineScript("balls\n3, beach @4\nstop").regions[0].locationSwitch?.location).toBe("beach");
  });

  it("poses a seated spectator looking toward the juggler", () => {
    const spectator = new ProceduralJuggler();
    spectator.poseSeated(0.48, {
      lookTarget: new THREE.Vector3(0, 1.5, 4),
      shirtColor: 0x2c4c7e,
      bareHeaded: true,
    });
    const cap = spectator.group.getObjectByName("baseball-cap");
    expect(cap?.visible).toBe(false);
    const leftFoot = spectator.group.getObjectByName("left-foot");
    expect(leftFoot?.position.y).toBeCloseTo(0, 4);
    expect(leftFoot?.position.z).toBeGreaterThan(0.2);
  });

  it("keeps roaming strictly within the ~1m inset bounds for every location", () => {
    try {
      setMovementPath("stroll");
      for (const id of LOCATION_IDS) {
        const b = ROAM_BOUNDS[id];
        setRoamBounds(b);
        expect(walkingRoot(0).length()).toBeLessThan(1e-9);
        for (let beat = 0; beat <= 2400; beat += 1.5) {
          const p = walkingRoot(beat);
          expect(p.x).toBeGreaterThanOrEqual(b.minX - 1e-6);
          expect(p.x).toBeLessThanOrEqual(b.maxX + 1e-6);
          expect(p.z).toBeGreaterThanOrEqual(b.minZ - 1e-6);
          expect(p.z).toBeLessThanOrEqual(b.maxZ + 1e-6);
        }
      }
      // Squash court walls are at ±3.2m in X and ±4.875m in Z; roam bounds keep ≥ 1m clearance.
      expect(ROAM_BOUNDS["squash-court"].minX).toBeGreaterThanOrEqual(-2.2);
      expect(ROAM_BOUNDS["squash-court"].maxX).toBeLessThanOrEqual(2.2);
      expect(ROAM_BOUNDS["squash-court"].minZ).toBeGreaterThanOrEqual(-3.8);
      expect(ROAM_BOUNDS["squash-court"].maxZ).toBeLessThanOrEqual(3.8);
      // Conference room stage is 8.8m × 4.6m, and the whole room sits 1 m towards the camera
      // (CONFERENCE_ROOM_SHIFT), so the deck is x ∈ [-4.4, 4.4], z ∈ [-2.75, 1.85].
      expect(ROAM_BOUNDS["conference-room"].minX).toBeGreaterThanOrEqual(-3.4);
      expect(ROAM_BOUNDS["conference-room"].maxX).toBeLessThanOrEqual(3.4);
      expect(ROAM_BOUNDS["conference-room"].minZ).toBeGreaterThanOrEqual(-1.6);
      expect(ROAM_BOUNDS["conference-room"].maxZ).toBeLessThanOrEqual(1.1);
    } finally {
      setRoamBounds(ROAM_BOUNDS.lawn);
    }
  });

  it("cuts the park's lake well clear of the level lawn, with an island in it", () => {
    for (let angle = 0; angle < 6.28; angle += 0.1) for (const out of [0, 6, LAWN_RADIUS - 0.5]) {
      expect(parkGroundHeight(Math.sin(angle) * out, Math.cos(angle) * out)).toBeCloseTo(0, 6);
    }
    expect(parkGroundHeight(-8, -45)).toBeLessThan(LAKE_LEVEL - 0.5);
    expect(parkGroundHeight(8, -42)).toBeGreaterThan(LAKE_LEVEL + 0.4);
    for (const [x, z] of [...WILLOWS, ...PARK_BENCHES.map(bench => [bench.x, bench.z] as const)]) {
      expect(parkGroundHeight(x, z)).toBeGreaterThan(LAKE_LEVEL);
    }
  });

  it("blows the park's balloons one way across the sky, never over the juggler and never with a jump", () => {
    const { group, update } = createBalloons();
    const balloons = group.children as THREE.Mesh[];
    const last = balloons.map(() => ({ at: new THREE.Vector3(), scale: 0 }));
    let start: THREE.Vector3[] = [];
    for (let seconds = 0; seconds < 2400; seconds += 2) {
      update(seconds);
      let inView = 0;
      balloons.forEach((balloon, i) => {
        const { at, scale } = last[i], now = balloon.position;
        // Only one too small to see, on its way round, may jump.
        if (seconds > 0 && Math.max(scale, balloon.scale.x) > 0.02) expect(now.distanceTo(at)).toBeLessThan(4);
        expect(now.length()).toBeLessThan(305);
        expect(Math.hypot(now.x, now.z)).toBeGreaterThan(60);
        if (balloon.scale.x > 0.6) inView++;
        if (balloon.scale.x > 0.05) {
          // Clear of the hills, and of the far woods along them.
          const woods = Math.hypot(now.x, now.z) < 150 ? 22 : 3;
          expect(now.y - 9.3 * balloon.scale.x).toBeGreaterThan(parkGroundHeight(now.x, now.z) + woods);
          for (const other of balloons.slice(0, i)) expect(now.distanceTo(other.position)).toBeGreaterThan(5.4 * (balloon.scale.x + other.scale.x));
        }
        last[i] = { at: now.clone(), scale: balloon.scale.x };
      });
      expect(inView).toBeGreaterThanOrEqual(1);
      if (seconds === 0) start = balloons.map(balloon => balloon.position.clone());
      // After twenty seconds the near ones have all gone the same way, far enough to notice.
      if (seconds === 20) for (const i of [0, 1, 2, 3]) expect(balloons[i].position.x - start[i].x).toBeGreaterThan(14);
    }
  });

  it("leaves the lawn without the park's lake, and takes park as a place in a routine", () => {
    for (const [x, z] of [[-8, -45], [8, -42], [0, -30]]) expect(lawnGroundHeight(x, z)).toBeGreaterThan(LAKE_LEVEL + 0.1);
    expect(routineLocation("park\n5\nstop")).toBe("park");
    expect(buildRoutineScript("balls\n3 park\nstop").regions[0].locationSwitch?.location).toBe("park");
    expect(LOCATION_LOOKS.park).toEqual(LOCATION_LOOKS.lawn);
  });

  it("seats the rooftop's guests clear of the floor the juggler strolls", () => {
    const { minX, maxX, minZ, maxZ } = ROAM_BOUNDS.rooftop!;
    for (const [x, z] of ROOFTOP_SEATS) {
      // Their feet reach half a metre in front of them, and a club swings a metre wide of the juggler.
      const away = Math.hypot(Math.max(minX - x, 0, x - maxX), Math.max(minZ - z, 0, z - maxZ));
      expect(away, `guest at ${x}, ${z}`).toBeGreaterThan(1.5);
    }
  });

  it("flies the rooftop's helicopter over between the airliner's visits, the same at a given moment however it is reached", () => {
    const skyline = createDuskSkyline(-60);
    const helicopter = skyline.group.children.find(child => !child.visible)!;
    const at = (seconds: number) => {
      skyline.update(seconds);
      return helicopter.visible ? helicopter.position.toArray() : undefined;
    };
    const middle = at(44);
    expect(middle).toBeDefined();
    // The airliner has the first 28 seconds of every minute.
    for (let seconds = 0; seconds < 240; seconds++) if (seconds % 60 < 28) expect(at(seconds), `${seconds} s`).toBeUndefined();
    expect(at(44)).toEqual(middle);
    at(170);
    expect(at(44)).toEqual(middle);
  });

  it("still brings the giant rabbit out from behind its tree, and keeps every rabbit out of the lake", () => {
    const life = createParkLife(parkGroundHeight, LAWN_RADIUS, HIDING_TREE, true);
    const bodies = life.group.children[0].children[0] as THREE.InstancedMesh;
    const at = new THREE.Matrix4();
    let nearest = Infinity, driest = Infinity;
    for (let seconds = 0; seconds < 3600; seconds += 0.5) {
      life.update(seconds);
      for (let i = 0; i < bodies.count; i++) {
        bodies.getMatrixAt(i, at);
        const x = at.elements[12], z = at.elements[14];
        driest = Math.min(driest, lakeEdge(x, z));
        if (i === bodies.count - 1) nearest = Math.min(nearest, Math.hypot(x, z));
      }
    }
    expect(driest).toBeGreaterThan(1.08);
    expect(nearest).toBeLessThan(Math.hypot(...HIDING_TREE) - 12);
  });

  it("keeps the lawn's giant rabbit hidden behind the tree for at least 10 seconds and hides it on routines", () => {
    const life = createParkLife(lawnGroundHeight, LAWN_RADIUS, HIDING_TREE);
    const rabbitsGroup = life.group.children[0] as THREE.Group;
    const bodies = rabbitsGroup.children[0] as THREE.InstancedMesh;
    const giantIndex = bodies.count - 1;
    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    const tree = new THREE.Vector2(...HIDING_TREE);
    const hide = tree.clone().addScaledVector(tree.clone().sub(new THREE.Vector2(0, 8)).normalize(), 4.6);

    const giantState = () => {
      bodies.getMatrixAt(giantIndex, mat);
      mat.decompose(pos, quat, scale);
      return { x: pos.x, z: pos.z, maxScale: mat.getMaxScaleOnAxis() };
    };

    // Entering the lawn late (e.g. t = 30s) still keeps the giant behind the tree for 10 full seconds.
    life.update(30);
    expect(giantState().x).toBeCloseTo(hide.x, 3);
    expect(giantState().z).toBeCloseTo(hide.y, 3);
    life.update(39.5);
    expect(giantState().x).toBeCloseTo(hide.x, 3);
    expect(giantState().z).toBeCloseTo(hide.y, 3);

    // Preloading holds the giant behind the tree, and releasing it starts a fresh 10s hide.
    life.resetGiant();
    life.holdGiant(true);
    life.update(5);
    life.update(18);
    life.holdGiant(false);
    life.update(18.1);
    expect(giantState().x).toBeCloseTo(hide.x, 3);
    expect(giantState().z).toBeCloseTo(hide.y, 3);
    life.update(27.5);
    expect(giantState().x).toBeCloseTo(hide.x, 3);
    expect(giantState().z).toBeCloseTo(hide.y, 3);

    // On routines (not live), the giant rabbit is hidden completely (zero scale).
    life.setLive(false);
    life.update(60);
    expect(giantState().maxScale).toBe(0);
  });

  it("rigs two 16:9 live virtual screens on the top left and right of the conference front truss", () => {
    const group = new THREE.Group();
    const trussMat = new THREE.MeshStandardMaterial({ color: 0xc2cad2 });
    const slots = addConferenceVirtualScreens(group, 6.95, 4.65, 0.70, trussMat);

    expect(slots).toHaveLength(2);
    expect(slots.map(slot => slot.side)).toEqual(["left", "right"]);
    expect(group.userData.virtualScreens).toBe(slots);

    group.updateMatrixWorld(true);
    const leftPos = new THREE.Vector3();
    const rightPos = new THREE.Vector3();
    slots[0].mesh.getWorldPosition(leftPos);
    slots[1].mesh.getWorldPosition(rightPos);

    // Rigged symmetrically on the top-left and top-right of the front truss, clear of centre spotlights.
    expect(leftPos.x).toBeLessThan(-4);
    expect(rightPos.x).toBeGreaterThan(4);
    expect(leftPos.x).toBeCloseTo(-rightPos.x, 4);
    expect(leftPos.y).toBeCloseTo(rightPos.y, 4);
    expect(leftPos.y).toBeGreaterThan(5);
    expect(leftPos.y).toBeLessThan(6.95);
    expect(leftPos.z).toBeGreaterThan(0.70);

    // Both screen faces stay flagged animated so static mesh merging never strips their live textures.
    for (const slot of slots) {
      expect(slot.mesh.userData.animated).toBe(true);
      expect(slot.mesh.castShadow).toBe(false);
      expect(slot.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    }

    // Both tilted cabinets sit strictly in front of the front truss chords (z <= 0.70 + 0.16)
    // so neither screen phases through the vertical truss towers or overhead rigging.
    for (const name of ["virtual-screen-cabinet-left", "virtual-screen-cabinet-right"]) {
      const cabinet = group.getObjectByName(name)!;
      const box = new THREE.Box3().setFromObject(cabinet);
      expect(box.min.z).toBeGreaterThan(0.70 + 0.16);
    }
  });
});
