import { lcgRandom as seededRandom } from "../core/math";
import { createBirds } from "./skyBirds";
import * as THREE from "three";
import { buildSchedule } from "../core/buildSchedule";
import { parseSiteswap } from "../core/parseSiteswap";
import type { Hand, Schedule } from "../core/types";
import type { RoamBounds } from "../simulation/bodyMotion";
import {
  clubFlightAxis,
  clubFlightPlaneNormal,
  clubFlightTurns,
  sampleClubFlightOrientation,
} from "../simulation/clubSwing";
import { defaultTempoForSiteswap } from "../simulation/defaultTempo";
import {
  liveFit,
  currentPropType,
  defaultCatchWidthCm,
  eventAtBeat,
  isHoldEvent,
  sampleHandGrip,
  sampleHandTarget,
  sampleOneThrowPalmTurn,
  sampleThrow,
  setLiveFit,
  USUAL_FIT,
  setPropType,
  throwContactBeat,
  throwReleaseBeat,
  beginThrowBeatCache,
  endThrowBeatCache,
  LONGEST_FLIGHT_BEATS,
  throwsBetween,
} from "../simulation/trajectory";
import { CLUB_GRIP_Y, ProceduralJuggler } from "./ProceduralJuggler";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { PartBatcher, type PartDraw } from "./partBatcher";
import { finish, sliceUsed, slicing, type Build } from "./buildSteps";
import { SimplifyModifier } from "three/addons/modifiers/SimplifyModifier.js";
import { createScenery, createTerrain, fbm, HIDING_TREE, LAKE_LEVEL, lakeEdge, LAWN_RADIUS, lawnGroundHeight, mirroredInLake, parkGroundHeight, leafMaterial, leafyLumps, type LeafLump } from "./scenery";
import { createParkLife } from "./parkLife";
import { createParkProps, onFlowerBed, PARK_BENCHES } from "./parkProps";
import { createBeachLife } from "./beachLife";
import { createBeachProps } from "./beachProps";
import { createDuskSkyline } from "./duskSkyline";
import { addHoopFrame, addWallFittings, createGymKit, createGymLamps, createGymSun, createScuffs, GYM_WINDOWS, shineLikeVarnish, wallShade } from "./gymFittings";
import { mergeInSteps, Pieces } from "./pieces";
import { createRooftopLife } from "./rooftopLife";
import { createRooftopProps, ROOFTOP_SEATS } from "./rooftopProps";
import { stepDroppedProp, type DroppedProp, type DropKind } from "../simulation/dropPhysics";
import { heldBallOffsets, heldBallReleaseSlotOrder } from "../simulation/heldBallLayout";
import { planWobble, SKILL_LEVELS, wobbleLean, type SkillLevel } from "../simulation/skill";
import { pickupFootStep } from "../simulation/pickupWalk";
import { BALL_RADIUS_METRES, EARTH_GRAVITY_METRES_PER_SECOND_SQUARED } from "../simulation/physicalModel";
import { WAVE_PERIOD, WAVELENGTH, swashEdge, swashRun, waveSize } from "../simulation/waveTiming";
import { createSkyInSteps, type SkyKind } from "./sky";
import { createCity } from "./cityscape";
import { collectSoundEvents } from "../audio/JugglingAudio";

/**
 * The places a routine can be filmed in. Every one is drawn in code, like the rest of the
 * scene: no models, photographs or downloaded textures. A location owns its own room, its
 * own backdrop and its own light, because an indoor court lit by a lawn's sun and sky
 * reads as a stage set rather than a room.
 */
export const LOCATION_IDS = ["lawn", "park", "squash-court", "sports-hall", "conference-room", "beach", "rooftop", "studio"] as const;

export type LocationId = (typeof LOCATION_IDS)[number];

export const LOCATION_LABELS: Record<LocationId, string> = {
  "lawn": "Lawn",
  "park": "Park",
  "squash-court": "Squash court",
  "sports-hall": "Gym",
  "conference-room": "Conference room",
  "beach": "Beach at sunset",
  "rooftop": "Rooftop at dusk",
  "studio": "Black-box studio",
};

export function isLocation(value: string | null | undefined): value is LocationId {
  return typeof value === "string" && (LOCATION_IDS as readonly string[]).includes(value);
}

/** How full the conference room's audience is (see createConferenceRoom). */
export const CROWD_DENSITIES = ["low", "medium", "high"] as const;

export type CrowdDensity = (typeof CROWD_DENSITIES)[number];

export function isCrowdDensity(value: string | null | undefined): value is CrowdDensity {
  return typeof value === "string" && (CROWD_DENSITIES as readonly string[]).includes(value);
}

/** Everything about a location that can be decided without a canvas or a renderer. */
export type LocationLook = {
  /**
   * "sky" paints the daytime sky, "sunset-sky" and "dusk-sky" the evening ones; a number is
   * the flat colour seen past a room.
   */
  backdrop: number | "sky" | "sunset-sky" | "dusk-sky";
  exposure: number;
  /**
   * The main light: the sun outdoors, the court's own lights in a room. `shadowArea` widens its
   * shadow from the default patch round the juggler to a whole room, centred where given, for
   * a location with other people in it whose shadows must not be cut off at the patch's edge.
   */
  key: {
    colour: number;
    intensity: number;
    position: readonly [number, number, number];
    shadowArea?: { centre: readonly [number, number, number]; halfSize: number; normalBias: number };
    /** False where the location's own lights cast the shadows instead (the stage rig). */
    castShadow?: boolean;
  };
  /** The broad fill from above and its bounce off the floor. */
  fill: { sky: number; ground: number; intensity: number };
  /** The surroundings the image-based light is taken from. */
  environment: { ceiling: number; floor: number };
  environmentIntensity: number;
  /**
   * Haze with distance: things fade towards `colour` from `near` metres to fully at `far`.
   * Outdoors only, matched to the sky at the horizon so the far hills melt into it.
   */
  fog?: { colour: number; near: number; far: number };
};

/** Daylight on the lawn and in the park: the values the realistic lighting was tuned with. */
const OPEN_AIR: LocationLook = {
  backdrop: "sky",
  exposure: 1,
  // The shadow reaches the lone trees out on the meadow, so they shade the grass under them.
  key: {
    colour: 0xffefd6,
    intensity: 2.8,
    position: [-3, 7, 4],
    shadowArea: { centre: [0, 0, 0], halfSize: 34, normalBias: 0.03 },
  },
  fog: { colour: 0xbdd4e8, near: 45, far: 300 },
  fill: { sky: 0xc9e6ff, ground: 0x8d8065, intensity: 0.45 },
  environment: { ceiling: 0xffffff, floor: 0x4f6a3e },
  environmentIntensity: 0.85,
};

export const LOCATION_LOOKS: Record<LocationId, LocationLook> = {
  "lawn": OPEN_AIR,
  "park": OPEN_AIR,
  // A squash court is white and close: a warm ceiling key, a strong bounce off the walls
  // and a pale beech/maple strip floor underfoot.
  "squash-court": {
    backdrop: 0x0e1012,
    exposure: 1.04,
    // Indoors, so the court's lights shade the whole court rather than a patch round the juggler.
    key: {
      colour: 0xfff7ec,
      intensity: 2.35,
      position: [2.4, 7.8, 3.2],
      shadowArea: { centre: [0, 0, 0], halfSize: 7, normalBias: 0.02 },
    },
    fill: { sky: 0xf4f7ff, ground: 0xe6dfd4, intensity: 0.68 },
    environment: { ceiling: 0xedeff2, floor: 0xb5946e },
    environmentIntensity: 0.58,
  },
  // A full-size gymnasium under a high trussed roof with high-bay LED lighting and a
  // warm varnished maple court floor.
  "sports-hall": {
    backdrop: 0x0d0f11,
    exposure: 1.02,
    // The shadow covers the whole hall, so every background juggler casts a real one.
    key: {
      colour: 0xfff4e2,
      intensity: 2.8,
      position: [-4.5, 6.0, 4.0],
      shadowArea: { centre: [5.5, 0, 6.5], halfSize: 25, normalBias: 0.03 },
    },
    fill: { sky: 0xe9f1ff, ground: 0xded8ce, intensity: 0.46 },
    environment: { ceiling: 0xdce3ec, floor: 0xa67846 },
    environmentIntensity: 0.52,
  },
  // A hotel ballroom set up for a juggling show: warm stage lighting on the
  // black stage backdrop, white-oak linear ceiling and walls, and patterned carpet.
  "conference-room": {
    backdrop: 0x0c0b0a,
    exposure: 1.06,
    // The stage rig's spotlights light the stage and cast the shadows (see createConferenceRoom).
    // The room's own light is kept low, as house lights are during a performance: an even fill
    // would wash out the rig's shadows on the stage.
    key: {
      colour: 0xfff3e0,
      intensity: 0.7,
      position: [-3.0, 8.4, 3.8],
      castShadow: false,
    },
    fill: { sky: 0xf7efe2, ground: 0x7a736b, intensity: 0.75 },
    environment: { ceiling: 0xd8b48a, floor: 0x484e56 },
    environmentIntensity: 0.7,
  },
  // A beach with the sun low over the sea, behind the juggler and to one side: a warm orange
  // key that rakes long shadows across the sand towards the camera, and a strong lilac fill
  // from the rest of the sky so the juggler's front is not left in silhouette.
  "beach": {
    backdrop: "sunset-sky",
    exposure: 1,
    // The shadow covers the beach out past the palms, so they lay their long evening shadows
    // across the sand as the juggler does.
    key: {
      colour: 0xffb070,
      intensity: 2.6,
      position: [-4.5, 0.7, -8.8],
      shadowArea: { centre: [0, 0, 0], halfSize: 19, normalBias: 0.03 },
    },
    // A light evening haze: the mountains stay clear, a little softened.
    fog: { colour: 0xe2a184, near: 150, far: 900 },
    fill: { sky: 0xc3bcdc, ground: 0xb08a66, intensity: 0.8 },
    environment: { ceiling: 0xffffff, floor: 0x8a6a4c },
    environmentIntensity: 1,
  },
  // A rooftop in the blue hour: the sky gives a cool fill, and a warm floodlight from the
  // front, as off the stairwell wall, is the key. Its shadow covers the whole roof.
  "rooftop": {
    backdrop: "dusk-sky",
    exposure: 1.05,
    key: {
      colour: 0xffd2a0,
      intensity: 1.7,
      position: [3.5, 6.5, 5.5],
      shadowArea: { centre: [0, 0, 0], halfSize: 11, normalBias: 0.02 },
    },
    fog: { colour: 0x4a4668, near: 120, far: 540 },
    fill: { sky: 0x7486c8, ground: 0x3a3440, intensity: 0.55 },
    environment: { ceiling: 0xffffff, floor: 0x2a2a30 },
    environmentIntensity: 0.7,
  },
  // A black-box studio: black drapes, a black floor and one soft key, so nothing competes
  // with the pattern. The key is the studio's own spotlight (see createStudio), which casts
  // the shadow and leaves a pool of light on the floor; the room's light is only a trace.
  "studio": {
    backdrop: 0x020203,
    exposure: 1,
    key: { colour: 0xfff4e6, intensity: 0.3, position: [-3, 8, 5], castShadow: false },
    // The spotlight's pool on the floor throws a little light back up, so the undersides of the
    // clubs and arms read as dim grey rather than going black against the drapes.
    fill: { sky: 0x9aa6bd, ground: 0x4a4c52, intensity: 0.28 },
    environment: { ceiling: 0x2a2c31, floor: 0x2c2d31 },
    environmentIntensity: 0.4,
  },
};

/**
 * How far the whole conference room sits towards the camera (+z) from where it was drawn. The
 * juggler always stands at the origin, so this puts them that much further upstage: further
 * from the front lip and closer to the backdrop, with the judges and audience moving with
 * the stage rather than with the juggler.
 */
const CONFERENCE_ROOM_SHIFT = 1;

/**
 * The stage lights that cast shadows: where across the front truss each one hangs, and how
 * bright each is (candela; at the performer they add up to about the room key's strength).
 * Fewer entries is fewer shadows and a lighter frame.
 */
const STAGE_SPOT_XS = [-2.1, -0.7, 0.7, 2.1];
const STAGE_SPOT_INTENSITY = 24;
/** Each spot's shadow map, in pixels: small on purpose, for soft-edged stage shadows. */
const STAGE_SPOT_SHADOW_SIZE = 512;

/**
 * The house lights over the audience: where along the room each hangs (the room's own depth
 * axis, the stage at the near end) and how bright each is, in candela.
 */
const HOUSE_LIGHT_ZS = [12, 22];
const HOUSE_LIGHT_INTENSITY = 420;

export type RoomBounds = {
  minX?: number;
  maxX?: number;
  halfWidth: number;
  minZ: number;
  maxZ: number;
  maxY: number;
};

/**
 * Interior camera bounds for each location (with a small clearance margin from the walls
 * and ceiling), or undefined outdoors where the lawn has no walls.
 */
export const ROOM_BOUNDS: Record<LocationId, RoomBounds | undefined> = {
  "lawn": undefined,
  "park": undefined,
  "squash-court": { halfWidth: 2.95, minZ: -4.55, maxZ: 4.55, maxY: 9.1 },
  "sports-hall": { minX: -12.7, maxX: 23.7, halfWidth: 12.7, minZ: -6.7, maxZ: 19.7, maxY: 11.4 },
  "conference-room": { halfWidth: 12.2, minZ: -4.6 + CONFERENCE_ROOM_SHIFT, maxZ: 28.0 + CONFERENCE_ROOM_SHIFT, maxY: 9.4 },
  "beach": undefined,
  "rooftop": undefined,
  "studio": { halfWidth: 6.7, minZ: -6.7, maxZ: 6.7, maxY: 9.1 },
};

/**
 * How a location's wide shot stands: at least `distance` metres back from the pattern's
 * centre, along a direction that rises `rise` per metre back, through a `fov`-degree lens.
 * Indoors the camera is still kept inside ROOM_BOUNDS, so a small room gets what fits.
 */
export type WideShot = {
  distance: number;
  rise: number;
  fov: number;
  /**
   * The room's walls cut away (see updateCutaways), so the shot may stand outside the room
   * and look in through them, rather than being kept inside ROOM_BOUNDS.
   */
  outside?: true;
};

export const DEFAULT_WIDE_SHOT: WideShot = { distance: 25, rise: 0.25, fov: 42 };

/**
 * Where a location's wide shot differs: lower and further out, with a wider lens, to take
 * in the audience from the back of the ballroom, the sunset over the sea, and the skyline. The
 * sports hall's is taken from outside it, through the end wall, to show the whole hall.
 */
export const WIDE_SHOTS: Partial<Record<LocationId, WideShot>> = {
  "sports-hall": { distance: 34, rise: 0.38, fov: 50, outside: true },
  "conference-room": { distance: 28, rise: 0.12, fov: 48 },
  "beach": { distance: 34, rise: 0.08, fov: 48 },
  "rooftop": { distance: 32, rise: 0.15, fov: 48 },
};

/**
 * Safe floor/stage rectangles for the `"stroll"` movement in each location, inset by ~1.1 m from
 * walls, stage edges, backdrops and bleachers so neither the juggler nor their pattern
 * touches the sides.
 */
export const ROAM_BOUNDS: Record<LocationId, RoamBounds> = {
  "lawn": { minX: -3.8, maxX: 3.8, minZ: -2.2, maxZ: 3.8 },
  "park": { minX: -3.8, maxX: 3.8, minZ: -2.2, maxZ: 3.8 },
  // Squash court is 6.4 m × 9.75 m (x ∈ [-3.2, 3.2], z ∈ [-4.875, 4.875]): inset by ~1.15 m.
  "squash-court": { minX: -2.05, maxX: 2.05, minZ: -3.65, maxZ: 3.65 },
  // The patch of court none of the background jugglers walks into (see addGymBackgroundJugglers:
  // in the hall's own space it is x 4.3 to 9.5, z -7.5 to -0.3), kept 1.5 m clear of the
  // nearest of their paths, so a roaming juggler never walks through one of them. The roam
  // path is fixed ahead of time - throws are aimed at where the juggler will be - so it cannot
  // step round someone as they come; it is kept to ground that is always free instead.
  "sports-hall": { minX: -2.0, maxX: 5.2, minZ: -3.0, maxZ: 2.2 },
  // Conference room stage deck (8.8 m × 4.6 m at centerZ = -0.45 once the room is shifted,
  // truss towers at ±4.22, backdrop at z = -2.57, front lip at z = +1.85): inset by ~1.1 m
  // from the sides and the backdrop, and kept ~0.85 m back from the front lip.
  "conference-room": { minX: -3.0, maxX: 3.0, minZ: -2.45 + CONFERENCE_ROOM_SHIFT, maxZ: 0.0 + CONFERENCE_ROOM_SHIFT },
  // The level sand between the shelf down to the sea (from z = -7) and the palms either side.
  "beach": { minX: -3.8, maxX: 3.8, minZ: -2.2, maxZ: 3.8 },
  // The open middle of the 18 m x 16 m roof, clear of the parapet, the plant and the stairwell.
  "rooftop": { minX: -5.0, maxX: 5.0, minZ: -3.5, maxZ: 4.0 },
  // Inside the key light's pool on the studio floor.
  "studio": { minX: -3.0, maxX: 3.0, minZ: -2.5, maxZ: 3.0 },
};

/** One live LED IMAG screen rigged to a venue (rendered to by JugglingRenderer). */
export type VirtualScreenSlot = {
  side: "left" | "right";
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
};

/** A location's scenery and the presentation the renderer applies around it. */
export type LocationScene = {
  group: THREE.Group;
  background: THREE.Color | THREE.Texture;
  exposure: number;
  key: LocationLook["key"];
  fill: LocationLook["fill"];
  environment: { texture?: THREE.Texture; ceiling: number; floor: number };
  environmentIntensity: number;
  fog?: LocationLook["fog"];
};

export function createLocationScene(location: LocationId, anisotropy: number, crowdDensity: CrowdDensity = "high"): LocationScene {
  return finish(buildLocationScene(location, anisotropy, crowdDensity));
}

/**
 * Builds a location as `createLocationScene` does, but in steps, so it can be spread over
 * frames (see buildSteps.ts).
 */
export function* buildLocationScene(location: LocationId, anisotropy: number, crowdDensity: CrowdDensity = "high"): Build<LocationScene> {
  const look = LOCATION_LOOKS[location];
  const background = typeof look.backdrop === "number"
    ? new THREE.Color(look.backdrop)
    : yield* createSkyInSteps(SKY_BACKDROPS[look.backdrop]);
  yield "sky";
  return {
    group: yield* LOCATION_BUILDERS[location](anisotropy, crowdDensity),
    background,
    exposure: look.exposure,
    key: look.key,
    fill: look.fill,
    environment: {
      texture: background instanceof THREE.Texture ? background : undefined,
      ...look.environment,
    },
    environmentIntensity: look.environmentIntensity,
    fog: look.fog,
  };
}

const SKY_BACKDROPS: Record<Exclude<LocationLook["backdrop"], number>, SkyKind> = {
  "sky": "day",
  "sunset-sky": "sunset",
  "dusk-sky": "dusk",
};

/** What builds each location's scenery. Only the one asked for is ever built. */
const LOCATION_BUILDERS: Record<LocationId, (anisotropy: number, crowdDensity: CrowdDensity) => Build<THREE.Group>> = {
  "lawn": anisotropy => createLawn(anisotropy),
  "park": anisotropy => createLawn(anisotropy, true),
  "squash-court": createSquashCourt,
  "sports-hall": createSportsHall,
  "conference-room": createConferenceRoom,
  "beach": createBeach,
  "rooftop": createRooftop,
  "studio": createStudio,
};

/**
 * The open lawn: one even grass floor, hills, trees, topiary and a few low clouds. The `park` is
 * the same meadow with a lake in it and everything in parkProps.ts.
 */
function* createLawn(anisotropy: number, park = false): Build<THREE.Group> {
  const group = new THREE.Group();
  const groundAt = park ? parkGroundHeight : lawnGroundHeight;
  const terrain = yield* createTerrain(anisotropy, park);
  group.add(terrain);
  yield "lawn: terrain";
  // Trees, swaying in the wind, kept off the footpaths and out of the lake.
  const scenery = yield* createScenery((x, z) => !nearFootpath(x, z, 1.2, park) && !(park && lakeEdge(x, z) <= 1.3), park);
  group.add(scenery.group);
  const parkOnly = park ? yield* createParkOnly(anisotropy, terrain, scenery.acrossLake) : undefined;
  if (parkOnly) group.add(parkOnly.group);
  yield "lawn: scenery";
  const random = seededRandom(20261122);
  yield* paintGravel();
  group.add(yield* createFootpath(anisotropy, park));
  yield "lawn: footpath";
  group.add(createWildflowers(random, park));
  yield "lawn: wildflowers";
  // Grass tufts: a few short ones in the mown lawn round the juggler, growing thicker and taller
  // out into the meadow, in patches, with no edge to where they start.
  group.add(yield* createGrassTufts(random, {
    count: 3000,
    colour: 0x4d7a2b,
    lawn: true,
    groundAt,
    place: () => {
      const angle = random() * Math.PI * 2;
      const radius = 0.85 + Math.sqrt(random()) * 47.0;
      const x = Math.sin(angle) * radius, z = Math.cos(angle) * radius;
      if (nearFootpath(x, z, 0.15, park) || (park && takenInPark(x, z))) return undefined;
      const patch = fbm(x * 0.11, z * 0.11, 47);
      const out = THREE.MathUtils.smoothstep(radius, 3, 22);
      const chance = (0.12 + out * 0.88) * THREE.MathUtils.smoothstep(patch, 0.25, 0.65);
      return random() < chance ? [x, z] : undefined;
    },
    heightScaleAt: (x, z) => {
      // Short manicured park grass (~12–22 cm) near the juggler, gradually taller into the meadow.
      const r = Math.hypot(x, z);
      return THREE.MathUtils.lerp(0.16, 0.8, THREE.MathUtils.smoothstep(r, 4, 24));
    },
  }));
  yield "lawn: grass tufts";
  const flocks = [
    createBirds({ seed: 1, cycle: 31 }),
    createBirds({ seed: 2, cycle: 43, height: 19, distances: [54, 68] }),
    createBirds({ seed: 3, cycle: 37, kinds: ["swallow", "pigeon", "gull", "crow"] }),
  ];
  for (const flock of flocks) group.add(flock.group);
  yield "lawn: birds";
  // Rabbits on the meadow and butterflies over the flowers.
  const life = createParkLife(groundAt, LAWN_RADIUS, HIDING_TREE, park);
  group.add(life.group);
  yield "lawn: park life";
  group.userData.setPreloading = (preloading: boolean) => life.holdGiant(preloading);
  group.userData.setGymLive = (live: boolean) => life.setLive(live);
  group.userData.onEnterLocation = () => life.resetGiant();
  group.userData.updateLocation = (beat: number, secondsPerBeat = 60 / 130, environmentSeconds?: number) => {
    const seconds = environmentSeconds ?? beat * secondsPerBeat;
    for (const flock of flocks) flock.fly(seconds);
    scenery.update(seconds);
    parkOnly?.update(seconds);
    life.update(seconds);
  };
  // The renderer keeps the camera above this ground, so the landscape is never seen from below.
  group.userData.groundHeightAt = park ? (x: number, z: number) => Math.max(LAKE_LEVEL, parkGroundHeight(x, z)) : lawnGroundHeight;
  return group;
}

/**
 * The gravel footpaths across the meadow, as [x, z] points along each: an arc behind
 * the juggler from the Front camera and its twin behind the Back camera, both following the
 * curve of the lawn a few metres out and running off through the woods and over the hills; a path down
 * each side joining them into a loop round the lawn; one off up into the hills; and, only in the park, the last of
 * them to the bridge.
 */
const FOOTPATHS: [number, number][][] = [
  [[-104, -88], [-74, -52], [-46, -36], [-28, -24], [-13, -20], [0, -19.4], [13, -20], [28, -24], [41, -33], [52, -46], [70, -78], [88, -106]],
  [[-112, 72], [-78, 40], [-50, 32], [-31, 25], [-15, 21.5], [0, 21], [15, 21.5], [31, 25.5], [47, 35], [66, 58], [92, 98]],
  [[-28, -24], [-22.5, -11], [-21, 0], [-22, 12], [-31, 25]],
  [[28, -24], [21, -12], [18.8, 0], [19, 9], [23, 18], [31, 25.5]],
  [[18.8, 0], [30, 2.5], [44, 8], [60, 11], [74, 18], [102, 22], [136, 40]],
  // Round to the bridge over the lake.
  [[41, -33], [36, -38.5], [31, -41.5], [27.6, -42]],
];
const FOOTPATH_WIDTH = 1.4;

const footpathCurves = FOOTPATHS.map(points => new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z))));
const lawnFootpathCurves = footpathCurves.slice(0, -1);
/** Points every metre or so along every footpath, for keeping trees and flowers off them. */
const pointsAlong = (curves: readonly THREE.CatmullRomCurve3[]) => curves.flatMap(curve => curve.getSpacedPoints(Math.ceil(curve.getLength())));
const lawnFootpathPoints = pointsAlong(lawnFootpathCurves), parkFootpathPoints = pointsAlong(footpathCurves);

/** Whether a point is on a footpath, or within `margin` metres of its edge. */
function nearFootpath(x: number, z: number, margin: number, park: boolean): boolean {
  const reach = FOOTPATH_WIDTH / 2 + margin + 0.6;
  return (park ? parkFootpathPoints : lawnFootpathPoints).some(point => Math.abs(point.x - x) < reach && Math.abs(point.z - z) < reach &&
    Math.hypot(point.x - x, point.z - z) < reach);
}

/** What only the park has: the lake with its reeds, the things in parkProps.ts, and people on the benches watching. */
function* createParkOnly(anisotropy: number, terrain: THREE.Mesh, acrossLake: readonly THREE.Mesh[]): Build<{ group: THREE.Group; update(seconds: number): void }> {
  const group = new THREE.Group();
  const props = yield* createParkProps();
  group.add(props.group);
  const watchers = new THREE.Group();
  const juggler = new THREE.Vector3(0, 1.5, 0);
  for (const [index, { x, z, seats }] of PARK_BENCHES.entries()) {
    const yaw = Math.atan2(-x, -z);
    for (const [seat, along] of seats.entries()) {
      addSeatedSpectator(watchers, x + Math.cos(yaw) * along, parkGroundHeight(x, z), z - Math.sin(yaw) * along, yaw, 0.44, juggler, 2 + index * 3 + seat * 5);
      yield "park: watcher";
    }
  }
  instanceStillPeople(watchers, true);
  group.add(watchers);
  const lake = yield* createLake(anisotropy, [terrain, ...acrossLake, ...props.lakeside]);
  group.add(lake.group);
  yield "park: lake";
  // Reeds in clumps at the water's edge, leaving the near shore open between them.
  group.add(yield* createGrassTufts(seededRandom(20270210), {
    count: 420,
    colour: 0x7d9446,
    groundAt: parkGroundHeight,
    place: reedPlace(seededRandom(20270211)),
    heightScaleAt: () => 1.5,
  }));
  return {
    group,
    update(seconds: number) {
      lake.update(seconds);
      props.update(seconds);
    },
  };
}

/** Whether a point in the park is in the lake or a flower bed, so nothing grows wild there. */
function takenInPark(x: number, z: number): boolean {
  return lakeEdge(x, z) < 1.06 || onFlowerBed(x, z);
}

/** Picks spots for reeds: along the lake's edge, where the noise gathers them, away from the bridge and the jetty. */
function reedPlace(random: () => number): () => [number, number] | undefined {
  return () => {
    const x = -22 + random() * 52, z = -66 + random() * 44;
    const edge = lakeEdge(x, z);
    if (edge < 0.97 || edge > 1.08) return undefined;
    if ((x > 24 && Math.abs(z + 42) < 3) || (Math.abs(x + 10.4) < 4.5 && z > -34)) return undefined;
    return fbm(x * 0.2, z * 0.2, 83) > (z > -36 ? 0.56 : 0.46) ? [x, z] : undefined;
  };
}

/**
 * The park lake: the `reflected` things upside down below the hole in the ground, and over them a
 * sheet of water with a light breeze on it, clear enough at a glancing angle to show them and deep
 * green looked down into.
 */
function* createLake(anisotropy: number, reflected: readonly THREE.Mesh[]): Build<{ group: THREE.Group; update(seconds: number): void }> {
  const group = new THREE.Group();
  for (const mesh of reflected) group.add(mirroredInLake(mesh));
  yield* buildNormalCanvas(yield* paintWater(), WATER_NORMAL_STRENGTH);
  const ripples = makeTiledTextures(waterCanvas(), anisotropy, [1, 1], THREE.RepeatWrapping, WATER_NORMAL_STRENGTH);
  ripples.map.dispose();
  const material = new THREE.MeshStandardMaterial({
    color: 0x3d6a62, roughness: 0.12, normalMap: ripples.normalMap, normalScale: new THREE.Vector2(0.16, 0.16),
    transparent: true, depthWrite: false,
  });
  material.onBeforeCompile = shader => {
    rippleShading(shader);
    shader.fragmentShader = shader.fragmentShader.replace("#include <lights_fragment_begin>", `
      float steep = abs(dot(normalize(vViewPosition), nonPerturbedNormal));
      float ruffled = dot(normal - nonPerturbedNormal, vec3(1.0)) * (1.0 - steep);
      diffuseColor.a = clamp(mix(0.2, 0.95, smoothstep(0.03, 0.6, steep)) + ruffled * 1.4, 0.1, 0.97);
      #include <lights_fragment_begin>`);
  };
  const sheet = new THREE.PlaneGeometry(60, 50, 1, 1).rotateX(-Math.PI / 2).translate(4, LAKE_LEVEL, -44);
  const position = sheet.getAttribute("position"), uv = sheet.getAttribute("uv");
  for (let i = 0; i < position.count; i++) uv.setXY(i, position.getX(i) / 7, position.getZ(i) / 7);
  const water = new THREE.Mesh(sheet, material);
  water.name = "lake";
  water.userData.skipAo = true;
  group.add(water);
  return { group, update: seconds => { ripples.normalMap.offset.set(seconds * 0.012, seconds * 0.02); } };
}

/** The footpaths, laid over the ground's own rise and fall, as one mesh. */
function* createFootpath(anisotropy: number, park: boolean): Build<THREE.Mesh> {
  const groundAt = park ? parkGroundHeight : lawnGroundHeight;
  const width = FOOTPATH_WIDTH;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const [index, curve] of (park ? footpathCurves : lawnFootpathCurves).entries()) {
    const steps = Math.ceil(curve.getLength() / 0.45);
    const first = positions.length / 3;
    // Each a hair above the one before, so where two meet they do not flicker through each other.
    const lift = index * 0.004;
    let travelled = 0;
    let previous = curve.getPoint(0);
    for (let step = 0; step <= steps; step++) {
      const at = curve.getPoint(step / steps);
      travelled += at.distanceTo(previous);
      previous = at;
      const tangent = curve.getTangent(step / steps);
      const sideways = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();
      // Its edges wander a little, as grass grows over a path's verges.
      const wander = Math.sin(step * 0.7 + index) * 0.08 + Math.sin(step * 1.9 + 1 + index) * 0.05;
      for (const across of [-1, 0, 1]) {
        const half = across * (width / 2 + (across === 0 ? 0 : wander * across));
        const x = at.x + sideways.x * half, z = at.z + sideways.z * half;
        // Out on the hills the ground is drawn in long, straight facets, so the path rides higher.
        const over = THREE.MathUtils.smoothstep(Math.hypot(x, z), 45, 130) * 0.3;
        positions.push(x, groundAt(x, z) + (across === 0 ? 0.045 : 0.035) + lift + over, z);
        uvs.push((across + 1) / 2, travelled / 1.4);
      }
    }
    for (let step = 0; step < steps; step++) {
      for (let lane = 0; lane < 2; lane++) {
        const a = first + step * 3 + lane, b = a + 3;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    if (sliceUsed()) yield "footpath: curve";
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const gravel = makeTiledTextures(gravelCanvas(), anisotropy, [1, 1], THREE.RepeatWrapping, GRAVEL_NORMAL_STRENGTH);
  const path = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    map: gravel.map,
    normalMap: gravel.normalMap,
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughness: 0.95,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  }));
  path.receiveShadow = true;
  return path;
}

let cachedGravelCanvas: HTMLCanvasElement | undefined;

/** Pale, packed gravel: grey and buff stones of different sizes, darker at the path's verges. */
function gravelCanvas(): HTMLCanvasElement {
  return cachedGravelCanvas ?? finish(paintGravel());
}

const GRAVEL_NORMAL_STRENGTH = 3;

/** Paints the gravel and its normal map, in steps (see buildNormalCanvas). */
function* paintGravel(): Build<HTMLCanvasElement> {
  if (cachedGravelCanvas) return cachedGravelCanvas;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", READ_BACK)!;
  const random = seededRandom(20261123);
  context.fillStyle = "rgb(150, 140, 124)";
  context.fillRect(0, 0, size, size);
  for (let stone = 0; stone < 2600; stone++) {
    if (painted(canvas, stone)) yield "gravel: stones";
    const x = random() * size, y = random() * size, r = 0.8 + random() * 2.4;
    const shade = 120 + random() * 80;
    context.fillStyle = `rgb(${shade + 8},${shade},${shade - 12})`;
    // Drawn again across each edge it crosses, so the tile wraps cleanly lengthwise.
    for (const oy of [-size, 0, size]) {
      context.beginPath();
      context.ellipse(x, y + oy, r, r * (0.6 + random() * 0.4), random() * Math.PI, 0, Math.PI * 2);
      context.fill();
    }
  }
  // The verges, on either side of the canvas, are darker where the grass meets the gravel.
  for (const [from, to] of [[0, 0.16], [1, 0.84]] as const) {
    const verge = context.createLinearGradient(from * size, 0, to * size, 0);
    verge.addColorStop(0, "rgba(70,78,48,0.75)");
    verge.addColorStop(1, "rgba(70,78,48,0)");
    context.fillStyle = verge;
    context.fillRect(0, 0, size, size);
  }
  paintNow(canvas);
  yield "gravel: painted";
  cachedGravelCanvas = canvas;
  yield* buildNormalCanvas(canvas, GRAVEL_NORMAL_STRENGTH);
  return canvas;
}

/**
 * Wildflowers in the long grass of the meadow: drifts of daisies, buttercups, clover and
 * cornflowers, each drift mostly one kind, out from the lawn's edge towards the woods.
 */
function createWildflowers(random: () => number, park: boolean): THREE.Group {
  const groundAt = park ? parkGroundHeight : lawnGroundHeight;
  const colours = [0xf4f2ea, 0xf2d23c, 0xe58fb4, 0x6b74d8];
  const places: { matrix: THREE.Matrix4; colour: number }[] = [];
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (let drift = 0; drift < 52; drift++) {
    const angle = random() * Math.PI * 2;
    const radius = 3.0 + Math.sqrt(random()) * 36;
    const cx = Math.sin(angle) * radius, cz = Math.cos(angle) * radius;
    const main = colours[Math.floor(random() * colours.length)];
    const flowers = 18 + Math.floor(random() * 24);
    for (let flower = 0; flower < flowers; flower++) {
      // Thickest in the middle of the drift, thinning out.
      const spread = Math.pow(random(), 0.7) * 3.8;
      const around = random() * Math.PI * 2;
      const x = cx + Math.cos(around) * spread, z = cz + Math.sin(around) * spread;
      const dist = Math.hypot(x, z);
      if (dist < 2.2 || nearFootpath(x, z, 0.15, park) || (park && takenInPark(x, z))) continue;
      // Keep wildflowers slightly shorter and sparser close to the juggler so props stay crisp.
      if (dist < 10 && random() < 0.62) continue;
      const nearScale = THREE.MathUtils.lerp(0.55, 1.0, THREE.MathUtils.smoothstep(dist, 3, 14));
      const scale = (0.65 + random() * 0.55) * nearScale;
      places.push({
        matrix: new THREE.Matrix4().compose(
          new THREE.Vector3(x, groundAt(x, z) - 0.02, z),
          turn.setFromAxisAngle(up, random() * Math.PI * 2),
          new THREE.Vector3(scale, scale, scale),
        ),
        colour: random() < 0.85 ? main : colours[Math.floor(random() * colours.length)],
      });
    }
  }
  const stem = new THREE.CylinderGeometry(0.004, 0.005, 0.24, 3);
  stem.translate(0, 0.12, 0);
  const head = new THREE.IcosahedronGeometry(0.045, 0);
  head.scale(1, 0.55, 1);
  head.translate(0, 0.245, 0);
  const stems = new THREE.InstancedMesh(stem, new THREE.MeshStandardMaterial({ color: 0x4c6b2e, roughness: 0.9 }), places.length);
  const heads = new THREE.InstancedMesh(head, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 }), places.length);
  const tint = new THREE.Color();
  places.forEach(({ matrix, colour }, index) => {
    stems.setMatrixAt(index, matrix);
    heads.setMatrixAt(index, matrix);
    heads.setColorAt(index, tint.setHex(colour));
  });
  const meadow = new THREE.Group();
  for (const mesh of [stems, heads]) {
    mesh.computeBoundingSphere();
    mesh.receiveShadow = true;
    meadow.add(mesh);
  }
  return meadow;
}

/**
 * A squash court's horizontal measurements (6.4 m × 9.75 m) and regulation wall markings,
 * with the hall ceiling raised to 9.5 m above the 5.6 m plaster play wall so high numbers
 * and 360s have clear headroom above the 4.57 m front-wall out line.
 */
const COURT = { width: 6.4, length: 9.75, playHeight: 5.6, height: 9.5 };

/**
 * A squash court: plastered white play walls with subtle panel joints, a dark acoustic
 * upper hall plenum up to a 9.5 m ceiling, a recessed tin with its red bevel rail on the
 * front wall, side-wall out lines sloping down from 4.57 m at the front to 2.13 m at the
 * glass back wall, narrow lengthwise pale beech/maple floor strips, and the red floor T
 * and service boxes. High above the glass back wall is a wide viewing window into an
 * upstairs room, with a few people watching.
 *
 * The juggler faces the glass back wall and the viewing window, performing to the people
 * watching, so in the Front view the window is behind the camera, overhead; the Back view
 * looks past the front wall at the juggler with the window and its spectators beyond them.
 */
function* createSquashCourt(anisotropy: number): Build<THREE.Group> {
  // The back wall (+z) is cut away where the viewing window is. A cut-out rather than a blend,
  // so the rest of the wall still draws as the same solid surface.
  // Each painted surface in a step of its own: painting one is the largest single piece of
  // work in a room.
  yield* buildNormalCanvas(courtWallCanvas(), COURT_WALL_NORMAL_STRENGTH);
  const backWall = courtWallMaterial(anisotropy, COURT.width);
  backWall.alphaMap = wallWindowCutout(COURT.width, COURT.height, [VIEWING_WINDOW, GLASS_WALL]);
  backWall.alphaTest = 0.5;
  yield "squashcourt: wall";
  yield* paintWood("court");
  const floor = woodMaterial("court", anisotropy, [COURT.width / 1.1, COURT.length / 1.8], 0.68);
  yield "squashcourt: floor";
  const group = createRoomShellWithWalls({
    width: COURT.width,
    length: COURT.length,
    height: COURT.height,
    sideWall: courtWallMaterial(anisotropy, COURT.length),
    endWall: backWall,
    frontWall: courtWallMaterial(anisotropy, COURT.width),
    ceiling: new THREE.MeshStandardMaterial({ color: 0x23272c, roughness: 0.92, side: THREE.BackSide }),
    floor,
  });

  yield "squashcourt: shell";
  const front = -COURT.length / 2;
  const back = COURT.length / 2;
  const halfW = COURT.width / 2;
  const red = lineMaterial(0xc83228);

  // Subtle corner shadow trims where the four walls meet, so wall junctions read crisply.
  const cornerTrim = lineMaterial(0xd4d0c8);
  for (const side of [-1, 1]) {
    addPanel(group, 0.035, COURT.playHeight, cornerTrim,
      new THREE.Vector3(side * (halfW - 0.018), COURT.playHeight / 2, front + 0.003));
    addPanel(group, 0.035, COURT.playHeight, cornerTrim,
      new THREE.Vector3(side * (halfW - 0.003), COURT.playHeight / 2, front + 0.018), 0, -side * Math.PI / 2);
  }

  // The front wall: the recessed tin board (0.48 m total height) with a dark floor shadow
  // gap, pale metallic acoustic tin panels, and the projecting 5 cm red bevel along the top,
  // followed by the service line (1.78 m) and the front-wall out line (4.57 m).
  addPanel(group, COURT.width, 0.03, lineMaterial(0x1f2328), new THREE.Vector3(0, 0.015, front + 0.004));
  addPanel(group, COURT.width, 0.40, lineMaterial(0xe3e5e8), new THREE.Vector3(0, 0.23, front + 0.005));
  addPanel(group, COURT.width, 0.012, lineMaterial(0x9aa0a6), new THREE.Vector3(0, 0.424, front + 0.006));
  for (const x of [-1.6, 0, 1.6]) {
    addPanel(group, 0.008, 0.40, lineMaterial(0xc5c9ce), new THREE.Vector3(x, 0.23, front + 0.006));
  }
  addPanel(group, COURT.width, 0.05, red, new THREE.Vector3(0, 0.455, front + 0.007));
  // Wall line heights are to a line's underside, so each 5 cm line is centred 2.5 cm higher.
  addPanel(group, COURT.width, 0.05, red, new THREE.Vector3(0, 1.78 + 0.025, front + 0.006));
  addPanel(group, COURT.width, 0.05, red, new THREE.Vector3(0, 4.57 + 0.025, front + 0.006));

  // On a real squash court, the side-wall out line slopes down from 4.57 m at the front
  // wall to 2.13 m at the back wall.
  const frontOutY = 4.57;
  const backOutY = 2.13;
  const dy = frontOutY - backOutY;
  const sideLineLength = Math.hypot(COURT.length, dy);
  const slopeAngle = Math.atan2(dy, COURT.length);
  for (const side of [-1, 1]) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(sideLineLength, 0.05), red);
    line.position.set(side * (halfW - 0.006), (frontOutY + backOutY) / 2 + 0.025, 0);
    line.rotation.order = "YXZ";
    line.rotation.set(0, -side * Math.PI / 2, -side * slopeAngle);
    group.add(line);

    // Skirting along the bottom of each side wall.
    addPanel(group, COURT.length, 0.04, lineMaterial(0xc8c3b8),
      new THREE.Vector3(side * (halfW - 0.004), 0.02, 0), 0, -side * Math.PI / 2);
  }

  // The back wall: a 2.13 m glass back wall onto the corridor (see addCourtCorridor), four
  // tempered glass bays, vertical stabilizing fins, a central glass door with hardware,
  // and the 2.13 m red out line along the top of the glass.
  addPanel(group, COURT.width, backOutY, new THREE.MeshStandardMaterial({
    color: 0xa9c4c6, roughness: 0.04, transparent: true, opacity: 0.16, depthWrite: false,
  }), new THREE.Vector3(0, backOutY / 2, back - 0.004), 0, Math.PI);
  const metal = lineMaterial(0xb8c0c8);
  const darkMetal = lineMaterial(0x4a525a);
  for (const x of [-1.65, -0.48, 0.48, 1.65]) {
    addPanel(group, 0.03, backOutY, metal, new THREE.Vector3(x, backOutY / 2, back - 0.008), 0, Math.PI);
  }
  // Central glass door top rail, hinges and handle.
  addPanel(group, 0.96, 0.03, metal, new THREE.Vector3(0, backOutY - 0.04, back - 0.009), 0, Math.PI);
  for (const y of [0.35, 1.75]) {
    addPanel(group, 0.07, 0.045, metal, new THREE.Vector3(-0.44, y, back - 0.01), 0, Math.PI);
  }
  addPanel(group, 0.025, 0.28, metal, new THREE.Vector3(0.38, 1.05, back - 0.01), 0, Math.PI);
  addPanel(group, COURT.width, 0.04, darkMetal, new THREE.Vector3(0, backOutY + 0.07, back - 0.012), 0, Math.PI);
  addPanel(group, COURT.width, 0.05, red, new THREE.Vector3(0, backOutY + 0.025, back - 0.012), 0, Math.PI);

  // The T on the floor: the short line across, its nearer edge 4.26 m from the back wall
  // (WSF), and the half-court line from it back to the glass back wall.
  const short = back - 4.26 - 0.025;
  addPanel(group, COURT.width, 0.05, red, new THREE.Vector3(0, 0.004, short), -Math.PI / 2);
  addPanel(group, 0.05, back - short, red, new THREE.Vector3(0, 0.004, (short + back) / 2), -Math.PI / 2);

  // A service box in each back corner: 1.6 m square against the side wall.
  const box = 1.6;
  for (const side of [-1, 1]) {
    const inner = side * (halfW - box);
    addPanel(group, 0.05, box, red, new THREE.Vector3(inner, 0.004, short + box / 2), -Math.PI / 2);
    addPanel(group, box, 0.05, red,
      new THREE.Vector3(side * (halfW - box / 2), 0.004, short + box), -Math.PI / 2);
  }

  // The roof's fittings and the viewing room are cutaway groups, as the gym's walls are (see
  // updateCutaways): an orbit camera above the roof looks down into the court without the
  // beams in the way, and one that has swung round behind the back wall looks in through it
  // without the viewing room's slab, bench and watchers in front of the juggler.
  yield "squashcourt: markings";
  const cutaways: THREE.Group[] = [];
  const cutawayGroup = (point: THREE.Vector3, outward: THREE.Vector3): THREE.Group => {
    const part = new THREE.Group();
    part.userData.cutaway = { point, normal: outward };
    cutaways.push(part);
    group.add(part);
    return part;
  };
  const roof = cutawayGroup(new THREE.Vector3(0, COURT.height, 0), new THREE.Vector3(0, 1, 0));
  const viewingRoom = cutawayGroup(new THREE.Vector3(0, 0, back), new THREE.Vector3(0, 0, 1));

  // Ceiling acoustic beams and six recessed bright LED light panels at the top of the hall.
  const beamMat = new THREE.MeshStandardMaterial({ color: 0x323840, roughness: 0.85 });
  for (const z of [-3.2, 0, 3.2]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(COURT.width - 0.08, 0.18, 0.16), beamMat);
    beam.position.set(0, COURT.height - 0.1, z);
    roof.add(beam);
  }
  const lightFrame = lineMaterial(0xd8dde2);
  const light = flatMaterial(0xffffff);
  for (const x of [-1.6, 1.6]) for (const z of [-2.8, 0, 2.8]) {
    addPanel(roof, 1.48, 0.44, lightFrame, new THREE.Vector3(x, COURT.height - 0.015, z), Math.PI / 2);
    addPanel(roof, 1.38, 0.34, light, new THREE.Vector3(x, COURT.height - 0.02, z), Math.PI / 2);
  }

  yield* addViewingWindow(viewingRoom, back, light);
  const corridor = cutawayGroup(new THREE.Vector3(0, 0, back), new THREE.Vector3(0, 0, 1));
  addCourtCorridor(corridor, back, light);

  // Each cutaway's own pieces are merged among themselves; the court's merge leaves them apart.
  yield "squashcourt: fittings";
  for (const part of cutaways) yield* mergeStaticMeshes(part);
  // The ambient shading does not see the court's walls, so it would draw the corridor's edges through them.
  corridor.traverse(part => { part.userData.skipAo = true; });
  group.userData.cutaways = cutaways;
  yield "squashcourt: merge cutaways";
  yield* mergeStaticMeshes(group);
  yield "squashcourt: merge";
  return group;
}

/**
 * The viewing window high in the back wall, well above the glass: its sides and its sill and
 * head heights, in metres from the court's centre line and floor.
 */
const VIEWING_WINDOW = { halfWidth: 2.6, bottom: 6.1, top: 8.4 };

/** The glass along the foot of the back wall, up to the out line, the full width of the court. */
const GLASS_WALL = { halfWidth: COURT.width / 2, bottom: 0, top: 2.13 };

/** An alpha map for an end wall: solid everywhere but its windows, which are cut away. */
function wallWindowCutout(
  wallWidth: number,
  wallHeight: number,
  windows: readonly { halfWidth: number; bottom: number; top: number }[],
): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 1024;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#000";
  // The canvas's top row is the top of the wall; each window is centred across it.
  for (const window of windows) {
    const left = Math.round(canvas.width * (0.5 - window.halfWidth / wallWidth));
    const right = Math.round(canvas.width * (0.5 + window.halfWidth / wallWidth));
    const top = Math.round(canvas.height * (1 - window.top / wallHeight));
    const bottom = Math.round(canvas.height * (1 - window.bottom / wallHeight));
    context.fillRect(left, top, right - left, bottom - top);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  return texture;
}

/**
 * The corridor behind the glass back wall: a carpeted passage with a painted wall, a door, a
 * noticeboard, a bench with a kit bag and towel on it, and lights along its ceiling. Nobody is in it,
 * and it is dimmer than the court, so the juggler still stands out against it.
 */
function addCourtCorridor(group: THREE.Group, back: number, lightMaterial: THREE.Material): void {
  const depth = 2.6, height = 2.7, halfW = COURT.width / 2 + 1.6;
  const start = back + 0.03, far = back + depth, midZ = (start + far) / 2;
  const matt = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.9 });
  const facing = Math.PI;
  addPanel(group, halfW * 2, far - start, matt(0x3f4a55), new THREE.Vector3(0, 0.002, midZ), -Math.PI / 2);
  addPanel(group, halfW * 2, far - start, matt(0x8d8f8e), new THREE.Vector3(0, height, midZ), Math.PI / 2);
  // The far wall in two colours with a rail between, as sports centres paint them.
  addPanel(group, halfW * 2, height - 1.1, matt(0x8e9896), new THREE.Vector3(0, (height + 1.1) / 2, far), 0, facing);
  addPanel(group, halfW * 2, 1.1, matt(0x3c5666), new THREE.Vector3(0, 0.55, far), 0, facing);
  for (const side of [-1, 1]) {
    addPanel(group, far - start, height, matt(0x7f8987), new THREE.Vector3(side * halfW, height / 2, midZ), 0, -side * Math.PI / 2);
  }
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, material: THREE.Material) => {
    const piece = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    piece.position.set(x, y, z);
    group.add(piece);
  };
  const wood = matt(0x8f6b45), frame = matt(0x2c3238), metal = matt(0xb8c0c8);
  box(halfW * 2, 0.06, 0.03, 0, 1.1, far - 0.015, wood);
  // A door with a wired-glass panel and a push plate.
  box(1.06, 2.12, 0.06, -2.1, 1.06, far - 0.03, frame);
  box(0.92, 2.02, 0.05, -2.1, 1.01, far - 0.06, wood);
  box(0.2, 0.7, 0.02, -1.86, 1.45, far - 0.09, matt(0xbfd0d4));
  box(0.08, 0.3, 0.02, -1.74, 1.02, far - 0.09, metal);
  // A noticeboard with sheets pinned to it.
  box(1.5, 0.85, 0.04, 1.7, 1.62, far - 0.02, frame);
  box(1.42, 0.77, 0.03, 1.7, 1.62, far - 0.035, matt(0x9c7a4e));
  for (const [x, y, w, h, colour] of [[1.2, 1.7, 0.24, 0.34, 0xf0eee6], [1.55, 1.58, 0.3, 0.42, 0xe8d36a], [1.92, 1.72, 0.22, 0.3, 0xf0eee6], [2.2, 1.55, 0.21, 0.3, 0x9fc3d6]]) {
    box(w, h, 0.01, x, y, far - 0.056, matt(colour));
  }
  // A slatted bench under it, with a bag and a towel left on it.
  for (const slat of [0, 0.13, 0.26]) box(2.1, 0.04, 0.11, 1.7, 0.45, far - 0.16 - slat, wood);
  for (const x of [0.85, 2.55]) box(0.05, 0.43, 0.36, x, 0.215, far - 0.29, frame);
  box(0.62, 0.28, 0.28, 1.25, 0.61, far - 0.29, matt(0x8c2f2b));
  box(0.5, 0.03, 0.06, 1.25, 0.8, far - 0.29, frame);
  box(0.34, 0.07, 0.3, 2.1, 0.505, far - 0.29, matt(0xe9e6dd));
  for (const x of [-2, 0.8, 3.4]) addPanel(group, 1.2, 0.16, lightMaterial, new THREE.Vector3(x, height - 0.01, midZ), Math.PI / 2);
}

/**
 * The viewing window high in the back wall: a clear pane in a dark metal frame with two
 * mullions, and behind it an upstairs room - floor, walls, a door at the back and ceiling
 * lights - with three people on a bench at the window watching the juggler. Its floor is a
 * solid slab, so a camera below it (the Front view) sees a ceiling rather than into the room;
 * the room is high enough above the court that no view's camera reaches it.
 */
function* addViewingWindow(group: THREE.Group, back: number, lightMaterial: THREE.Material): Build<void> {
  const { halfWidth, bottom, top } = VIEWING_WINDOW;
  const width = halfWidth * 2;
  const height = top - bottom;
  const midY = (bottom + top) / 2;
  // Everything on this wall faces back into the court, towards -z.
  const facing = Math.PI;

  const glass = new THREE.MeshStandardMaterial({
    color: 0xd8e8ef,
    roughness: 0.04,
    metalness: 0,
    transparent: true,
    opacity: 0.12,
    depthWrite: false,
  });
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), glass);
  pane.position.set(0, midY, back - 0.002);
  pane.rotation.y = facing;
  group.add(pane);

  // The frame covers the cut edge on every side. It is solid and stands proud of the wall,
  // with a deeper sill along the bottom: flat strips a few millimetres off the wall flickered
  // against it from the far end of the court, where depth precision runs out.
  const frame = new THREE.MeshStandardMaterial({ color: 0x3e454d, roughness: 0.6, metalness: 0.3 });
  const bar = 0.08;
  const addBar = (w: number, h: number, d: number, x: number, y: number) => {
    const piece = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), frame);
    piece.position.set(x, y, back - d / 2);
    group.add(piece);
  };
  addBar(width + bar, bar, 0.06, 0, top);
  addBar(width + bar + 0.1, bar, 0.14, 0, bottom);
  for (const x of [-halfWidth, -halfWidth / 3, halfWidth / 3, halfWidth]) {
    addBar(bar, height + bar, 0.06, x, midY);
  }

  // The room behind: as wide as the court, 4 m deep, its floor a little below the sill and
  // its ceiling just under the court's.
  const roomHalfW = COURT.width / 2;
  const floorY = bottom - 0.4;
  const ceilingY = COURT.height - 0.3;
  const roomH = ceilingY - floorY;
  const far = back + 4;
  const depth = far - back;
  const midZ = (back + far) / 2;
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x4a4f56, roughness: 0.95 });
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xc9c4ba, roughness: 0.9 });
  const ceilingMat = new THREE.MeshStandardMaterial({ color: 0xdcd9d3, roughness: 0.95 });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x7a5a3c, roughness: 0.6 });
  const benchMat = new THREE.MeshStandardMaterial({ color: 0xb08a5c, roughness: 0.55 });

  // The slab starts just behind the court wall rather than on it: its front face in the wall's
  // own plane flickered against the wall, as a grey line under the sill.
  const slabInset = 0.03;
  const slab = new THREE.Mesh(new THREE.BoxGeometry(roomHalfW * 2, 0.2, depth - slabInset), floorMat);
  slab.position.set(0, floorY - 0.1, midZ + slabInset / 2);
  slab.receiveShadow = true;
  group.add(slab);
  addPanel(group, roomHalfW * 2, roomH, wallMat, new THREE.Vector3(0, floorY + roomH / 2, far), 0, facing);
  for (const side of [-1, 1]) {
    addPanel(group, depth, roomH, wallMat, new THREE.Vector3(side * roomHalfW, floorY + roomH / 2, midZ), 0, -side * Math.PI / 2);
  }
  addPanel(group, roomHalfW * 2, depth, ceilingMat, new THREE.Vector3(0, ceilingY, midZ), Math.PI / 2);
  // A door with some thickness, standing out from the wall rather than painted on it, so it
  // cannot flicker against the wall behind it.
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.1, 0.05), doorMat);
  door.position.set(-1.6, floorY + 1.05, far - 0.025);
  group.add(door);
  for (const x of [-1.5, 1.5]) {
    addPanel(group, 1.2, 0.6, lightMaterial, new THREE.Vector3(x, ceilingY - 0.03, midZ), Math.PI / 2);
  }

  // A bench along the window and three people on it, watching the juggler below. None of it
  // casts a shadow: the court's light came through the window and laid the row of them across
  // the court floor, which only cluttered the shot.
  const watchers = new THREE.Group();
  const benchZ = back + 0.9;
  const bench = new THREE.Mesh(new THREE.BoxGeometry(width - 0.4, 0.45, 0.4), benchMat);
  bench.position.set(0, floorY + 0.225, benchZ);
  bench.receiveShadow = true;
  watchers.add(bench);
  const juggler = new THREE.Vector3(0, 1.5, 0);
  for (const [index, x] of [-1.7, 0.2, 1.5].entries()) {
    const yaw = Math.atan2(juggler.x - x, juggler.z - benchZ);
    yield "viewing room: before watcher";
    addSeatedSpectator(watchers, x, floorY, benchZ, yaw, 0.45, juggler, index * 2 + 1);
  }
  yield "viewing room: watchers";
  // The watchers sit behind the glass back wall, well off: drawn in less detail (see distantGeometry).
  instanceStillPeople(watchers, true);
  watchers.traverse(part => { part.castShadow = false; });
  group.add(watchers);
}

/** Draws nothing, writes no depth, and still casts its shadow: a cut-away part's stand-in. */
const CUTAWAY_HIDDEN = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

/**
 * Compiles every material a location will draw, now, rather than the first time each comes
 * into view: three.js compiles a shader the first frame it is needed, and that frame stalls.
 * Walls that cut away (see updateCutaways) draw with two materials, their own and the hidden
 * one, so both are compiled whichever they show now.
 *
 * `target` is what the stage is drawn into, or null for straight to the screen. The two take
 * different shaders, so compiled for the wrong one they are all compiled again when drawn.
 */
export function precompileLocation(
  renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, root: THREE.Object3D, target: THREE.WebGLRenderTarget | null,
): void {
  const cutParts: THREE.Mesh[] = [];
  for (const wall of (root.userData.cutaways as THREE.Group[] | undefined) ?? []) {
    wall.traverse(part => { if (part instanceof THREE.Mesh && part.castShadow) cutParts.push(part); });
  }
  const showing = cutParts.map(part => part.material);
  const compile = (): void => { void renderer.compileAsync(scene, camera).catch(() => undefined); };
  const drawnTo = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  for (const part of cutParts) part.material = (part.userData.solidMaterial as THREE.Material | undefined) ?? part.material;
  compile();
  if (cutParts.length > 0) {
    for (const part of cutParts) part.material = CUTAWAY_HIDDEN;
    compile();
  }
  cutParts.forEach((part, index) => { part.material = showing[index]; });
  renderer.setRenderTarget(drawnTo);
}

/**
 * Compiles the materials of `objects` a few at a time, as `precompileLocation` does at once: a whole
 * location's held a phone for ten frames. `stage` has the lights, fog and surroundings they will be
 * drawn in, and is never the scene being drawn, whose own lighting would be worked out again each time.
 */
export function* precompileInSteps(
  renderer: THREE.WebGLRenderer, stage: THREE.Scene, camera: THREE.Camera, objects: readonly THREE.Object3D[], target: THREE.WebGLRenderTarget | null,
): Build<void> {
  const queue: { part: THREE.Mesh; material: THREE.Material | THREE.Material[] }[] = [];
  const hidden: typeof queue = [];
  const cutParts = new Set<THREE.Object3D>();
  for (const object of objects) {
    for (const wall of (object.userData.cutaways as THREE.Group[] | undefined) ?? []) {
      wall.traverse(part => { if (part instanceof THREE.Mesh && part.castShadow) cutParts.add(part); });
    }
  }
  for (const object of objects) object.traverse(part => {
    const mesh = part as THREE.Mesh;
    if (!mesh.material) return;
    const solid = cutParts.has(mesh) ? mesh.userData.solidMaterial as THREE.Material | undefined : undefined;
    queue.push({ part: mesh, material: solid ?? mesh.material });
    if (cutParts.has(mesh)) hidden.push({ part: mesh, material: CUTAWAY_HIDDEN });
  });
  queue.push(...hidden);
  let next = 0;
  // Stands for the objects still to do: the renderer walks it for materials, and is given as many as
  // there is time for.
  const batch = new THREE.Object3D();
  batch.traverseVisible = () => undefined;
  batch.traverse = callback => {
    do {
      const { part, material } = queue[next++];
      const showing = part.material;
      part.material = material;
      callback(part);
      part.material = showing;
    } while (next < queue.length && !sliceUsed());
  };
  while (next < queue.length) {
    const drawnTo = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    void renderer.compileAsync(batch, camera, stage).catch(() => undefined);
    renderer.setRenderTarget(drawnTo);
    yield "shaders";
  }
}

/**
 * Hides the scenery on any wall the camera has pulled back through, so a view from outside
 * the room looks straight in, like a cutaway model. Non-shadow-casting parts are hidden with
 * `visible = false` so post-processing passes (like the ambient occlusion) cannot draw ghost
 * outlines of them; shadow-casting parts swap to a material that draws nothing but still
 * casts its shadow so the light in the room does not change. Called once a frame.
 */
export function updateCutaways(root: THREE.Object3D | undefined, cameraPosition: THREE.Vector3): void {
  const cutaways = root?.userData.cutaways as THREE.Group[] | undefined;
  if (!cutaways) return;
  const point = new THREE.Vector3();
  const normal = new THREE.Vector3();
  for (const wall of cutaways) {
    const plane = wall.userData.cutaway as { point: THREE.Vector3; normal: THREE.Vector3 };
    point.copy(plane.point).applyMatrix4(wall.matrixWorld);
    normal.copy(plane.normal).transformDirection(wall.matrixWorld);
    const outside = point.sub(cameraPosition).dot(normal) < 0;
    if (wall.userData.cutAway === outside) continue;
    wall.userData.cutAway = outside;
    wall.traverse(part => {
      if (!(part instanceof THREE.Mesh)) return;
      if (!part.castShadow) {
        part.visible = !outside;
        return;
      }
      part.userData.solidMaterial ??= part.material;
      part.material = outside ? CUTAWAY_HIDDEN : part.userData.solidMaterial;
    });
  }
}

/** A full-size gymnasium's measurements, in metres: wide, long and under a high trussed roof. */
const HALL = { width: 28, length: 38, height: 12.5 };

/**
 * A full-size gymnasium: a large varnished maple court with basketball keys, center circle,
 * three-point arcs and cross-court markings, royal-blue padded end-wall safety mats,
 * tiered wooden and blue bleachers along the sides, basketball backboards and hoops at both
 * ends, high clerestory windows, steel roof trusses and suspended high-bay LED fixtures.
 */
function* createSportsHall(anisotropy: number): Build<THREE.Group> {
  // Each painted surface in a step of its own (see createSquashCourt).
  yield* buildNormalCanvas(gymWallCanvas(), GYM_WALL_NORMAL_STRENGTH);
  const sideWall = gymWallMaterial(anisotropy, HALL.length);
  yield "sportshall: wall";
  // Varnished, but worn: the lights and windows only show in it softly.
  yield* paintWood("hall");
  const floor = shineLikeVarnish(woodMaterial("hall", anisotropy, [HALL.width / 1.6, HALL.length / 2.2], 0.34));
  yield "sportshall: floor";
  const group = createRoomShellWithWalls({
    width: HALL.width,
    length: HALL.length,
    height: HALL.height,
    sideWall,
    endWall: gymWallMaterial(anisotropy, HALL.width),
    ceiling: new THREE.MeshStandardMaterial({ color: 0x9aa2ab, roughness: 0.9, side: THREE.BackSide }),
    floor,
  });

  yield "sportshall: shell";
  const halfW = HALL.width / 2;
  const halfL = HALL.length / 2;

  // High clerestory windows, royal-blue padded safety wall mats, and double exit doors
  // along both end walls. Each fixture is a single mipmapped texture plane rather than
  // stacked thin geometry strips, preventing depth Z-fighting and sub-pixel shimmer while
  // OrbitControls camera damping settles.
  //
  // Everything fixed to a wall goes in that wall's cutaway group: when the camera pulls back
  // outside the hall through a wall, the wall's windows, mats, doors and columns stop drawing,
  // so a high wide view looks into the hall like a cutaway model (see updateCutaways).
  const cutaways: THREE.Group[] = [];
  const cutawayWall = (point: THREE.Vector3, outward: THREE.Vector3): THREE.Group => {
    const wall = new THREE.Group();
    wall.userData.cutaway = { point, normal: outward };
    cutaways.push(wall);
    group.add(wall);
    return wall;
  };
  const endWalls = new Map([-1, 1].map(end =>
    [end, cutawayWall(new THREE.Vector3(0, 0, end * halfL), new THREE.Vector3(0, 0, end))] as const));
  const sideWalls = new Map([-1, 1].map(side =>
    [side, cutawayWall(new THREE.Vector3(side * halfW, 0, 0), new THREE.Vector3(side, 0, 0))] as const));

  const windowMat = gymWindowMaterial(anisotropy);
  const wallPadMat = gymWallPadMaterial(anisotropy);
  const doorMat = gymDoorMaterial(anisotropy);
  for (const end of [-1, 1]) {
    const wall = endWalls.get(end)!;
    const z = end * (halfL - 0.025);
    const rotY = end === -1 ? 0 : Math.PI;
    for (const x of GYM_WINDOWS.across) {
      addPanel(wall, GYM_WINDOWS.wide, GYM_WINDOWS.tall, windowMat, new THREE.Vector3(x, GYM_WINDOWS.y, z), 0, rotY);
    }

    // Royal-blue padded safety wall mats behind each basketball goal.
    addPanel(wall, 10.4, 2.2, wallPadMat, new THREE.Vector3(0, 1.15, z), 0, rotY);

    // Double gym exit doors flanking the wall pads on each end wall.
    for (const doorX of [-9.2, 9.2]) {
      addPanel(wall, 2.2, 2.35, doorMat, new THREE.Vector3(doorX, 1.175, z), 0, rotY);
    }
  }

  // Structural steel columns along the end and side walls, each in its wall's cutaway group.
  const pier = new THREE.MeshStandardMaterial({ color: 0xb6bec6, roughness: 0.85 });
  const addColumn = (wall: THREE.Group, x: number, z: number) => {
    const column = new THREE.Mesh(new THREE.BoxGeometry(0.38, HALL.height, 0.38), pier);
    column.position.set(x, HALL.height / 2, z);
    wall.add(column);
  };
  for (const end of [-1, 1]) for (const x of [-12, -6, 6, 12]) {
    addColumn(endWalls.get(end)!, x, end * (halfL - 0.19));
  }
  for (const side of [-1, 1]) for (const z of [-15, -9, -3, 3, 9, 15]) {
    addColumn(sideWalls.get(side)!, side * (halfW - 0.19), z);
  }
  yield* addWallFittings(endWalls, sideWalls, anisotropy);
  // Each wall's own pieces are merged among themselves; the hall's merge leaves them apart.
  yield "sportshall: walls";
  for (const side of [-1, 1]) {
    endWalls.get(side)!.add(wallShade(HALL, true, side));
    sideWalls.get(side)!.add(wallShade(HALL, false, side));
  }
  for (const wall of cutaways) yield* mergeStaticMeshes(wall);
  group.userData.cutaways = cutaways;

  // Tiered wooden & royal-blue gym bleachers along both long side walls.
  yield "sportshall: merge walls";
  const bleacherRiser = new THREE.MeshStandardMaterial({ color: 0x1e426c, roughness: 0.75 });
  const bleacherSeat = new THREE.MeshStandardMaterial({ color: 0xc89658, roughness: 0.55 });
  const tiers = 5;
  const bleacherLength = 22;
  for (const side of [-1, 1]) {
    for (let t = 0; t < tiers; t += 1) {
      const depth = (tiers - t) * 0.42;
      const tierY = (t + 0.5) * 0.38;
      const centerX = side * (halfW - depth / 2 - 0.04);
      const riser = new THREE.Mesh(new THREE.BoxGeometry(depth, 0.36, bleacherLength), bleacherRiser);
      riser.position.set(centerX, tierY, 0);
      group.add(riser);

      const seatX = side * (halfW - (tiers - t - 0.5) * 0.42 - 0.04);
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.05, bleacherLength + 0.04), bleacherSeat);
      seat.position.set(seatX, (t + 1) * 0.38 + 0.02, 0);
      group.add(seat);
    }
  }

  // Seated spectators on both sets of bleachers watching the juggler at world (0, 1.5, 0),
  // which corresponds to local (6.5, 1.5, -5.5) before the hall's 90° rotation and offset.
  yield "sportshall: bleachers";
  const gymJugglerLocal = new THREE.Vector3(6.5, 1.5, -5.5);
  // In twos and threes, most watching the juggler: some sit forward, some lean back, some clap,
  // and a few talk to whoever is beside them (`to` is that neighbour's place along the row).
  const manners = {
    lap: {},
    forward: { lean: 0.36, hands: new THREE.Vector3(0.05, 0.13, 0.37) },
    back: { lean: -0.2, hands: new THREE.Vector3(0.3, 0.0, -0.2) },
    clap: { lean: 0.03, hands: new THREE.Vector3(0.05, 0.42, 0.27) },
  };
  const gymSpectators: { side: -1 | 1; tier: number; z: number; style: number; manner?: keyof typeof manners; to?: number }[] = [
    // Spectators on the rear bleachers behind the juggler (visible in Front / 3/4 / Wide views).
    { side: 1, tier: 1, z: -8.2, style: 0 },
    { side: 1, tier: 2, z: -5.6, style: 1, manner: "forward" },
    { side: 1, tier: 1, z: -3.1, style: 2, manner: "clap" },
    { side: 1, tier: 3, z: -1.2, style: 3, manner: "back" },
    { side: 1, tier: 3, z: -0.5, style: 4 },
    { side: 1, tier: 1, z: 2.7, style: 5, to: 3.4 },
    { side: 1, tier: 1, z: 3.4, style: 0, manner: "forward", to: 2.7 },
    { side: 1, tier: 2, z: 6.4, style: 2, manner: "back" },
    { side: 1, tier: 0, z: 9.3, style: 1, manner: "forward" },
    // Spectators on the front bleachers across the court that the juggler faces.
    { side: -1, tier: 1, z: -8.6, style: 4, manner: "clap" },
    { side: -1, tier: 1, z: -7.9, style: 3 },
    { side: -1, tier: 2, z: -6.2, style: 5, manner: "forward" },
    { side: -1, tier: 1, z: -4.4, style: 0 },
    { side: -1, tier: 3, z: -3.9, style: 1, to: -3.2 },
    { side: -1, tier: 3, z: -3.2, style: 2, manner: "back", to: -3.9 },
    { side: -1, tier: 2, z: 0.8, style: 1, manner: "clap" },
    { side: -1, tier: 2, z: 1.5, style: 4 },
    { side: -1, tier: 0, z: 4.1, style: 5, manner: "forward" },
    { side: -1, tier: 3, z: 6.0, style: 0, manner: "back" },
    { side: -1, tier: 1, z: 8.7, style: 3, to: 9.4 },
    { side: -1, tier: 1, z: 9.4, style: 2, manner: "forward" },
  ];
  const near = new THREE.Group(), far = new THREE.Group();
  for (const spec of gymSpectators) {
    const seatX = spec.side * (halfW - (tiers - spec.tier - 0.5) * 0.42 - 0.04);
    const footY = spec.tier * 0.38 + (spec.tier > 0 ? 0.045 : 0);
    const seatHeight = (spec.tier + 1) * 0.38 + 0.045 - footY;
    // Their legs point straight out over the step in front, a little towards what they watch.
    const looking = spec.to === undefined ? gymJugglerLocal
      : new THREE.Vector3(seatX - spec.side * 0.25, footY + seatHeight + 0.72, spec.to);
    const watched = Math.atan2(gymJugglerLocal.x - seatX, gymJugglerLocal.z - spec.z);
    const outward = -spec.side * Math.PI / 2;
    const yaw = outward + THREE.MathUtils.clamp(Math.atan2(Math.sin(watched - outward), Math.cos(watched - outward)), -0.55, 0.55);
    addSeatedSpectator(spec.side === 1 && spec.z < 0 ? near : far, seatX, footY, spec.z, yaw, seatHeight, looking, spec.style, manners[spec.manner ?? "lap"]);
    yield "sportshall: spectator";
  }
  // The gym's people are all well off across the court: drawn in less detail (see distantGeometry).
  yield "sportshall: spectators";
  instanceStillPeople(near, true);
  yield "sportshall: near crowd";
  instanceStillPeople(far, true, true);
  far.traverse(part => { part.castShadow = false; });
  group.add(near, far);

  // Background jugglers walking around the rest of the open basketball court while juggling.
  yield "sportshall: crowd batches";
  yield* buildGymBackgroundJugglers(group);

  // Overhead steel roof trusses and suspended high-bay LED gym lights. They are the roof's
  // cutaway group: a camera above the roof sees into the hall without them, as it does
  // through a wall it has pulled back through; any camera under the roof still has them.
  yield "sportshall: gym jugglers";
  const roof = cutawayWall(new THREE.Vector3(0, HALL.height, 0), new THREE.Vector3(0, 1, 0));
  const trussMat = new THREE.MeshStandardMaterial({ color: 0x424a52, roughness: 0.7, metalness: 0.3 });
  for (const z of [-15, -9, -3, 3, 9, 15]) {
    const topChord = new THREE.Mesh(new THREE.BoxGeometry(HALL.width - 0.4, 0.16, 0.18), trussMat);
    topChord.position.set(0, HALL.height - 0.12, z);
    roof.add(topChord);
    const bottomChord = new THREE.Mesh(new THREE.BoxGeometry(HALL.width - 0.8, 0.14, 0.16), trussMat);
    bottomChord.position.set(0, HALL.height - 0.85, z);
    roof.add(bottomChord);
  }
  roof.add(createGymLamps());
  // Basketball backboards, rims and nets suspended at both ends of the court.
  yield "sportshall: roof";
  const frames = new Pieces(), braces = new Pieces();
  const boardGlass = new THREE.MeshStandardMaterial({
    color: 0xeaf2f8, roughness: 0.2, transparent: true, opacity: 0.55, side: THREE.DoubleSide,
  });
  const whiteLine = lineMaterial(0xf4f7fa);
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xd94e1f, roughness: 0.4, metalness: 0.3 });
  const netMat = new THREE.MeshStandardMaterial({
    color: 0xf4f6f8, roughness: 0.9, wireframe: true, side: THREE.DoubleSide,
  });
  // FIBA: the backboard's face is 1.20 m in from the end line and the basket's centre 1.575 m,
  // so both stand over the court rather than past its end.
  for (const end of [-1, 1]) {
    const boardZ = end * (14 - 1.2 + 0.02);
    const faceZ = boardZ - end * 0.03;
    const rotY = end === -1 ? 0 : Math.PI;
    addHoopFrame(frames, braces, end, boardZ);
    const board = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.05, 0.04), boardGlass);
    board.position.set(0, 3.42, boardZ);
    group.add(board);
    // Backboard white perimeter and shooter's target square.
    addPanel(group, 1.8, 0.04, whiteLine, new THREE.Vector3(0, 3.925, faceZ), 0, rotY);
    addPanel(group, 1.8, 0.04, whiteLine, new THREE.Vector3(0, 2.915, faceZ), 0, rotY);
    for (const bx of [-0.88, 0.88]) {
      addPanel(group, 0.04, 1.05, whiteLine, new THREE.Vector3(bx, 3.42, faceZ), 0, rotY);
    }
    addPanel(group, 0.59, 0.035, whiteLine, new THREE.Vector3(0, 3.55, faceZ), 0, rotY);
    addPanel(group, 0.59, 0.035, whiteLine, new THREE.Vector3(0, 3.10, faceZ), 0, rotY);
    for (const tx of [-0.28, 0.28]) {
      addPanel(group, 0.035, 0.45, whiteLine, new THREE.Vector3(tx, 3.325, faceZ), 0, rotY);
    }
    // Orange rim and cord net.
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.225, 0.014, 8, 24), rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(0, 3.05, end * (14 - 1.575));
    group.add(rim);
    const net = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.14, 0.42, 12, 3, true), netMat);
    net.position.set(0, 2.83, end * (14 - 1.575));
    group.add(net);
  }

  const frameMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25 });
  group.add(frames.mesh(frameMat));
  // Above the light from the windows, so they throw no shadow.
  const braced = braces.mesh(frameMat);
  braced.castShadow = false;
  roof.add(braced);
  yield* mergeStaticMeshes(roof);

  // Painted multi-sport court markings on the gym floor, under the same varnish as the boards.
  yield "sportshall: hoops";
  // One paint goes over another where they cross, so each colour is a step in front of the one
  // below it: at one step they flickered through each other as the camera moved.
  const keyBlue = shineLikeVarnish(lineMaterial(0x1f456e, 1));
  const green = shineLikeVarnish(lineMaterial(0x2c7d4f, 2));
  const yellow = shineLikeVarnish(lineMaterial(0xe0b636, 3));
  const white = shineLikeVarnish(lineMaterial(0xf2f5f8, 4));
  const courtW = 15;
  const courtL = 28;
  // FIBA court markings, 5 cm lines. The 28 x 15 m playing court is measured to the inner
  // edges of the boundary lines, so those lines sit just outside it; the centre line runs
  // 15 cm past each side line.
  const line = 0.05;
  const courtHalfW = courtW / 2;
  const courtHalfL = courtL / 2;
  const floorLine = (width: number, length: number, material: THREE.Material, x: number, z: number, y = 0.004) =>
    addPanel(group, width, length, material, new THREE.Vector3(x, y, z), -Math.PI / 2);
  for (const end of [-1, 1]) floorLine(courtW + line * 2, line, white, 0, end * (courtHalfL + line / 2));
  for (const side of [-1, 1]) floorLine(line, courtL + line * 2, white, side * (courtHalfW + line / 2), 0);
  floorLine(courtW + 0.3, line, white, 0, 0);
  // A white arc on the floor: radius to its outer edge, from `start` through `length` radians,
  // where angle 0 points along +x and positive angles towards -z.
  const floorArc = (outer: number, x: number, z: number, start: number, length: number, segments = 64) => {
    const arc = new THREE.Mesh(new THREE.RingGeometry(outer - line, outer, segments, 1, start, length), white);
    arc.rotation.x = -Math.PI / 2;
    arc.position.set(x, 0.005, z);
    group.add(arc);
  };

  // Centre circle, 1.80 m to its outer edge, with a royal-blue inner disc.
  const centerDisc = new THREE.Mesh(new THREE.CircleGeometry(0.9, 48), keyBlue);
  centerDisc.rotation.x = -Math.PI / 2;
  centerDisc.position.set(0, 0.003, 0);
  group.add(centerDisc);
  floorArc(1.8, 0, 0, 0, Math.PI * 2);

  // At each end: the 4.90 x 5.80 m restricted area, the free-throw circle, the no-charge
  // semicircle under the basket and the three-point line.
  const keyW = 4.9;
  const keyDepth = 5.8;
  const basketIn = 1.575;
  const boardIn = 1.2;
  const threeRadius = 6.75;
  const threeSide = courtHalfW - 0.9;
  // Where the corner three-point lines meet the arc, measured from the basket's centre.
  const threeCornerZ = Math.sqrt(threeRadius * threeRadius - threeSide * threeSide);
  const threeCornerAngle = Math.atan2(threeCornerZ, threeSide);
  for (const end of [-1, 1]) {
    const baseZ = end * courtHalfL;
    const keyCenterZ = baseZ - end * (keyDepth / 2);
    const ftZ = baseZ - end * (keyDepth - line / 2);
    const basketZ = baseZ - end * basketIn;
    // Arcs open towards the middle of the court: angles 0..pi face -z, pi..2pi face +z.
    const towardsCourt = end === 1 ? 0 : Math.PI;
    floorLine(keyW - 0.06, keyDepth - 0.06, keyBlue, 0, keyCenterZ, 0.003);
    floorLine(keyW, line, white, 0, ftZ);
    for (const kx of [-keyW / 2 + line / 2, keyW / 2 - line / 2]) floorLine(line, keyDepth, white, kx, keyCenterZ);
    floorArc(1.8, 0, ftZ, 0, Math.PI * 2);

    // No-charge semicircle: 1.25 m to its inner edge, joined to the backboard line by short
    // straight lines.
    floorArc(1.25 + line, 0, basketZ, towardsCourt, Math.PI, 32);
    for (const nx of [-(1.25 + line / 2), 1.25 + line / 2]) {
      floorLine(line, basketIn - boardIn, white, nx, baseZ - end * (boardIn + (basketIn - boardIn) / 2));
    }

    // Three-point line: 6.75 m from the basket's centre, and straight down the corners, 0.90 m
    // in from the side lines, from the end line to where they meet the arc (2.99 m).
    floorArc(threeRadius, 0, basketZ, towardsCourt + threeCornerAngle, Math.PI - threeCornerAngle * 2, 96);
    const cornerLength = basketIn + threeCornerZ;
    for (const cx of [-(threeSide - line / 2), threeSide - line / 2]) {
      floorLine(line, cornerLength, white, cx, baseZ - end * (cornerLength / 2));
    }
  }

  // Badminton court in yellow, 4 cm lines: 13.40 x 6.10 m (doubles) with the singles side
  // lines 0.46 m in, short service lines 1.98 m from the net, doubles long service lines
  // 0.76 m from the back, and centre lines from the short service lines to the back.
  const badmintonLine = 0.04;
  for (const z of [-6.7, -1.98, 1.98, 6.7, -5.94, 5.94]) floorLine(6.1, badmintonLine, yellow, 0, z, 0.0035);
  for (const x of [-3.05, -2.59, 2.59, 3.05]) floorLine(badmintonLine, 13.4, yellow, x, 0, 0.0035);
  for (const end of [-1, 1]) floorLine(badmintonLine, 6.7 - 1.98, yellow, 0, end * (1.98 + 6.7) / 2, 0.0035);

  // Volleyball court in green, 5 cm lines: 18 x 9 m, with the attack lines 3 m from the net.
  for (const z of [-9, -3, 3, 9]) floorLine(9, line, green, 0, z, 0.003);
  for (const x of [-4.5, 4.5]) floorLine(line, 18, green, x, 0, 0.003);

  yield "sportshall: volleyball";
  const sun = createGymSun(GYM_KEY_SLANT);
  yield "sportshall: sun";
  group.add(createScuffs(), sun.hall);
  sideWalls.get(1)!.add(sun.wall);
  yield "sportshall: light";
  group.add(yield* createGymKit());

  // Rotate the gymnasium 90° around Y so the juggler (facing +z at the origin) faces across
  // the court toward the bleachers instead of down the basketball court toward the hoop, and
  // offset the hall so the juggler stands closer to the near sideline/wall rather than
  // dead-center on the jump circle.
  yield "sportshall: court lines";
  group.rotation.y = Math.PI / 2;
  group.position.set(5.5, 0, 6.5);
  // Everything but the background jugglers is still, so it is merged.
  yield* mergeStaticMeshes(group);

  yield "sportshall: merge";
  return group;
}

/**
 * A spacious, column-free hotel ballroom with a linear
 * white-oak ceiling and upper wall frieze, integrated vertical and ceiling LED light
 * strips, dark walnut lower wainscoting, the Pacific-blue, amber and slate geometric
 * triangulated carpet, and a competition stage at y = 0 near the back wall of the
 * ballroom with a black pleated backdrop curtain, aluminum box-truss lighting rig,
 * judges' table and audience tables & chairs.
 */
const BALLROOM = { width: 26, length: 34, height: 10.45, stageHeight: 0.45, centerZ: 11.8 };

const VIRTUAL_SCREEN_WIDTH = 3.2;
const VIRTUAL_SCREEN_HEIGHT = 1.8;

/**
 * Rigs two 16:9 live IMAG LED screens on the top-left and top-right of the front overhead truss.
 * Each screen face is flagged `userData.animated = true` so `mergeStaticMeshes` leaves its
 * live-textured mesh intact while the cabinet and rigging clamps merge normally.
 */
export function addConferenceVirtualScreens(
  group: THREE.Group,
  trussTopY: number,
  trussX: number,
  frontTrussZ: number,
  trussMat: THREE.Material,
): VirtualScreenSlot[] {
  const cabinetMat = new THREE.MeshStandardMaterial({ color: 0x161920, roughness: 0.55, metalness: 0.45 });
  const clampMat = new THREE.MeshStandardMaterial({ color: 0x262b34, roughness: 0.45, metalness: 0.65 });
  const screenCenterX = 5.35;
  const screenCenterY = trussTopY - 1.15;
  // Clear of the front vertical truss towers (z <= frontTrussZ + 0.15) and outer spotlight cans
  // even at the backmost inward-toed cabinet corner.
  const screenZ = frontTrussZ + 0.58;
  const outriggerOuterX = 6.85;
  const cabinetW = VIRTUAL_SCREEN_WIDTH + 0.14;
  const cabinetH = VIRTUAL_SCREEN_HEIGHT + 0.14;
  const cabinetD = 0.12;
  const slots: VirtualScreenSlot[] = [];

  for (const side of [-1, 1] as const) {
    // Extend the front top box-truss outward on each side so the screen hangs directly from the rig.
    addBoxTruss(
      group,
      new THREE.Vector3(side * (trussX + 0.16), trussTopY, frontTrussZ),
      new THREE.Vector3(side * outriggerOuterX, trussTopY, frontTrussZ),
      0.32,
      trussMat,
    );

    const rig = new THREE.Group();
    rig.name = side < 0 ? "virtual-screen-left" : "virtual-screen-right";
    rig.position.set(side * screenCenterX, screenCenterY, screenZ);
    // Gentle inward toe-in and slight downward pitch toward the ballroom audience.
    rig.rotation.order = "YXZ";
    rig.rotation.y = -side * 0.14;
    rig.rotation.x = 0.08;

    const cabinet = new THREE.Mesh(new THREE.BoxGeometry(cabinetW, cabinetH, cabinetD), cabinetMat);
    cabinet.name = side < 0 ? "virtual-screen-cabinet-left" : "virtual-screen-cabinet-right";
    cabinet.castShadow = false;
    cabinet.receiveShadow = false;
    rig.add(cabinet);

    // Twin steel stand-off arms and drop hangers connecting the front top truss to the cabinet.
    rig.updateMatrix();
    for (const hx of [-0.95, 0.95]) {
      const mount = new THREE.Vector3(hx, cabinetH / 2, 0).applyMatrix4(rig.matrix);
      const standoffLen = Math.max(0.1, mount.z - frontTrussZ);
      const standoff = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, standoffLen + 0.08), clampMat);
      standoff.position.set(mount.x, trussTopY - 0.04, frontTrussZ + standoffLen / 2);
      group.add(standoff);
      const dropLen = Math.max(0.1, trussTopY - mount.y);
      const hanger = new THREE.Mesh(new THREE.BoxGeometry(0.07, dropLen + 0.04, 0.07), clampMat);
      hanger.position.set(mount.x, mount.y + dropLen / 2, mount.z);
      group.add(hanger);
    }

    // Start dark until the renderer binds the live render target texture on the first frame.
    const screenMaterial = new THREE.MeshBasicMaterial({ color: 0x0e1218 });
    const screenMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(VIRTUAL_SCREEN_WIDTH, VIRTUAL_SCREEN_HEIGHT),
      screenMaterial,
    );
    screenMesh.name = side < 0 ? "virtual-screen-face-left" : "virtual-screen-face-right";
    screenMesh.position.z = cabinetD / 2 + 0.006;
    screenMesh.castShadow = false;
    screenMesh.receiveShadow = false;
    screenMesh.userData.animated = true;
    rig.add(screenMesh);

    group.add(rig);
    slots.push({
      side: side < 0 ? "left" : "right",
      mesh: screenMesh,
      material: screenMaterial,
    });
  }

  group.userData.virtualScreens = slots;
  return slots;
}

function* createConferenceRoom(anisotropy: number, crowdDensity: CrowdDensity = "high"): Build<THREE.Group> {
  const floorY = -BALLROOM.stageHeight;
  const roomZ = BALLROOM.centerZ;
  // Both long walls (+x and -x, 34 m long) have the vertical wood-veneer slats and vertical
  // LED strips, while both short end walls (+z and -z, 26 m wide) are plain charcoal-taupe
  // upper wall over dark walnut wainscot, and the ceiling planks/LEDs run 90° across X
  // between the two long wood walls. Each painted surface in a step of its own (see
  // createSquashCourt).
  yield* paintBallroomWall();
  const sideWall = ballroomWallMaterial(anisotropy, BALLROOM.length);
  yield "conferenceroom: side wall";
  yield* paintBallroomPlainWall();
  const endWall = ballroomPlainWallMaterial(anisotropy, BALLROOM.width);
  yield "conferenceroom: end wall";
  yield* paintBallroomCeiling();
  const ceiling = ballroomCeilingMaterial(anisotropy, [BALLROOM.width / 10.4, BALLROOM.length / 5.2]);
  yield "conferenceroom: ceiling";
  yield* paintBallroomCarpet();
  const floor = ballroomCarpetMaterial(anisotropy, [BALLROOM.width / 3.4, BALLROOM.length / 3.4]);
  yield "conferenceroom: carpet";
  const group = createRoomShellWithWalls({
    width: BALLROOM.width,
    length: BALLROOM.length,
    height: BALLROOM.height,
    floorY,
    centerZ: roomZ,
    sideWall,
    endWall,
    ceiling,
    floor,
  });

  yield "conferenceroom: shell";
  const halfL = BALLROOM.length / 2;

  // Recessed double walnut ballroom doors along the lower wainscoting on both short end walls.
  const doorSlabMat = lineMaterial(0x2c2119);
  const doorBrassMat = lineMaterial(0xc8b08a);
  for (const end of [-1, 1]) {
    const z = roomZ + end * (halfL - 0.025);
    const rotY = end === -1 ? 0 : Math.PI;
    for (const doorX of [-6.5, 0, 6.5]) {
      addPanel(group, 2.16, 2.30, doorSlabMat, new THREE.Vector3(doorX, floorY + 1.16, z), 0, rotY);
      for (const leaf of [-0.14, 0.14]) {
        addPanel(
          group,
          0.045,
          0.36,
          doorBrassMat,
          new THREE.Vector3(doorX + leaf, floorY + 1.1, z - end * 0.025),
          0,
          rotY,
        );
      }
    }
  }

  // --- Competition Stage (top surface at y = 0 so the juggler stands on the stage) ---
  // Positioned further back near the ballroom's rear wall, with the stage deck and black
  // backdrop extending behind the juggler (at z = 0) while keeping the juggler on the stage.
  yield "conferenceroom: doors";
  const stageW = 8.8;
  const stageD = 4.6;
  const stageCenterZ = -1.45;
  const stageFrontZ = stageCenterZ + stageD / 2;
  const stageBackZ = stageCenterZ - stageD / 2;

  const stageSkirtMat = new THREE.MeshStandardMaterial({ color: 0x121417, roughness: 0.92 });
  yield* paintStageDeck();
  yield* paintCurtain();
  const stageDeckMat = stageDeckMaterial(anisotropy);
  const stageBox = new THREE.Mesh(
    new THREE.BoxGeometry(stageW, BALLROOM.stageHeight, stageD),
    [stageSkirtMat, stageSkirtMat, stageDeckMat, stageSkirtMat, stageSkirtMat, stageSkirtMat],
  );
  stageBox.position.set(0, -BALLROOM.stageHeight / 2, stageCenterZ);
  stageBox.receiveShadow = true;
  group.add(stageBox);

  // Subtle metallic nosing / safety edge trim around the top perimeter of the stage deck.
  const stageEdgeMat = lineMaterial(0x525862);
  addPanel(group, stageW, 0.035, stageEdgeMat, new THREE.Vector3(0, 0.002, stageFrontZ - 0.018), -Math.PI / 2);
  for (const side of [-1, 1]) {
    addPanel(group, 0.035, stageD, stageEdgeMat,
      new THREE.Vector3(side * (stageW / 2 - 0.018), 0.002, stageCenterZ), -Math.PI / 2);
  }

  // Stage access steps on both sides leading from the ballroom carpet (y = -0.45) to y = 0.
  const stepMat = new THREE.MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.85 });
  for (const side of [-1, 1]) {
    for (let s = 0; s < 3; s += 1) {
      const stepH = (s + 1) * (BALLROOM.stageHeight / 3);
      const stepX = side * (stageW / 2 + (2.5 - s) * 0.28);
      const step = new THREE.Mesh(new THREE.BoxGeometry(0.27, stepH, 1.1), stepMat);
      step.position.set(stepX, floorY + stepH / 2, stageCenterZ + 0.6);
      step.receiveShadow = true;
      group.add(step);
    }
  }

  // --- Black Pleated Competition Backdrop Curtain ---
  // Positioned behind the stage at z = stageBackZ + 0.06, facing +z (FrontSide) so Front,
  // Side and 3/4 views get a deep matte-black high-contrast background behind the props,
  // while Back view (from -z) looks straight through the curtain at the stage and ballroom.
  const curtainW = 9.0;
  const curtainH = 6.75;
  const curtainZ = stageBackZ + 0.06;
  const curtain = new THREE.Mesh(
    new THREE.PlaneGeometry(curtainW, curtainH),
    curtainMaterial(anisotropy, [curtainW / 1.5, 1]),
  );
  curtain.position.set(0, curtainH / 2, curtainZ);
  curtain.receiveShadow = true;
  group.add(curtain);

  // --- Aluminum Box-Truss Rigging Framework & Stage Spotlights ---
  yield "conferenceroom: stage";
  const trussMat = new THREE.MeshStandardMaterial({
    color: 0xc2cad2, roughness: 0.36, metalness: 0.62,
  });
  const basePlateMat = new THREE.MeshStandardMaterial({
    color: 0x1e2228, roughness: 0.6, metalness: 0.4,
  });
  const trussTopY = 6.95;
  const trussX = 4.65;
  const rearTrussZ = stageBackZ - 0.08;
  const frontTrussZ = stageFrontZ - 0.15;

  // Four vertical aluminum box-truss towers (two rear towers, two front towers).
  for (const side of [-1, 1]) {
    for (const tz of [rearTrussZ, frontTrussZ]) {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.04, 0.62), basePlateMat);
      plate.position.set(side * trussX, floorY + 0.02, tz);
      group.add(plate);
      addBoxTruss(
        group,
        new THREE.Vector3(side * trussX, floorY + 0.04, tz),
        new THREE.Vector3(side * trussX, trussTopY, tz),
        0.30,
        trussMat,
      );
    }
    // Side horizontal box-truss spans connecting front and rear towers.
    addBoxTruss(
      group,
      new THREE.Vector3(side * trussX, trussTopY, rearTrussZ),
      new THREE.Vector3(side * trussX, trussTopY, frontTrussZ),
      0.30,
      trussMat,
    );
  }
  // Overhead rear and front horizontal box-truss spans across the stage.
  addBoxTruss(
    group,
    new THREE.Vector3(-trussX - 0.16, trussTopY, rearTrussZ),
    new THREE.Vector3(trussX + 0.16, trussTopY, rearTrussZ),
    0.32,
    trussMat,
  );
  addBoxTruss(
    group,
    new THREE.Vector3(-trussX - 0.16, trussTopY, frontTrussZ),
    new THREE.Vector3(trussX + 0.16, trussTopY, frontTrussZ),
    0.32,
    trussMat,
  );
  addConferenceVirtualScreens(group, trussTopY, trussX, frontTrussZ, trussMat);

  // Stage spotlight cans / moving-head fixtures clamped along the front and rear trusses.
  yield "conferenceroom: truss";
  const canHousingMat = new THREE.MeshStandardMaterial({ color: 0x181b20, roughness: 0.5, metalness: 0.4 });
  const canLensMat = flatMaterial(0xfff5e2);
  for (const tz of [frontTrussZ, rearTrussZ]) {
    const pitch = tz === frontTrussZ ? 0.55 : -0.35;
    for (const lx of [-3.6, -2.1, -0.7, 0.7, 2.1, 3.6]) {
      const fixture = new THREE.Group();
      fixture.position.set(lx, trussTopY - 0.26, tz);
      const yoke = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.04), canHousingMat);
      fixture.add(yoke);
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.095, 0.24, 12), canHousingMat);
      body.rotation.x = Math.PI / 2 + pitch;
      body.position.y = -0.06;
      fixture.add(body);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.075, 12), canLensMat);
      lens.position.set(0, -0.06 - Math.cos(pitch) * 0.122, Math.sin(pitch) * 0.122);
      lens.rotation.x = pitch;
      fixture.add(lens);
      group.add(fixture);
    }
  }

  // The front truss's middle cans light the stage. Each is a spotlight casting its own shadow, so
  // a performer throws a fan of faint shadows back across the stage, as under a real rig,
  // rather than one shadow from a single light off to the side; the room's key light casts
  // none here (see LOCATION_LOOKS) and only lights the room. Aimed a little apart so the
  // beams overlap on the performer.
  for (const lx of STAGE_SPOT_XS) {
    const spot = new THREE.SpotLight(0xfff1dc, STAGE_SPOT_INTENSITY, 0, 0.5, 0.65, 2);
    spot.position.set(lx, trussTopY - 0.35, frontTrussZ);
    spot.target.position.set(lx * 0.35, 0.9, -CONFERENCE_ROOM_SHIFT - 0.3);
    spot.castShadow = true;
    spot.shadow.mapSize.set(STAGE_SPOT_SHADOW_SIZE, STAGE_SPOT_SHADOW_SIZE);
    spot.shadow.camera.near = 1;
    spot.shadow.camera.far = 25;
    spot.shadow.normalBias = 0.02;
    group.add(spot, spot.target);
  }

  // Dimmed house lights over the audience: two wide, soft ceiling washes that light the seats,
  // the carpet, the walls and the props table, and fall off before the stage, so the room is
  // not left in the dark while the stage keeps its own light and shadows. No shadows of their
  // own, so they cost little.
  for (const houseZ of HOUSE_LIGHT_ZS) {
    const house = new THREE.SpotLight(0xffe9cc, HOUSE_LIGHT_INTENSITY, 0, 1.0, 1, 2);
    house.position.set(0, floorY + BALLROOM.height - 0.6, houseZ);
    house.target.position.set(0, floorY, houseZ + 1);
    group.add(house, house.target);
  }

  // --- Judges' Table, Perimeter & Audience Chairs, Topiaries & Spectators ---
  yield "conferenceroom: lights";
  const tableClothMat = new THREE.MeshStandardMaterial({ color: 0x171a1f, roughness: 0.88 });
  const tableTopMat = new THREE.MeshStandardMaterial({ color: 0xb88b5a, roughness: 0.55 });
  const chairFrameMat = new THREE.MeshStandardMaterial({ color: 0x262a30, roughness: 0.5, metalness: 0.4 });
  const chairCushionMat = new THREE.MeshStandardMaterial({ color: 0x2b3e52, roughness: 0.82 });
  const paperMat = lineMaterial(0xf2efe8);
  // Where the juggler stands in the room's own space: the origin, before the room is shifted.
  const stageFocus = new THREE.Vector3(0, 1.55, -CONFERENCE_ROOM_SHIFT);

  // The judges, the audience and the props table, built as ordinary figures and furniture; the
  // room's still meshes are merged at the end (see mergeStaticMeshes).
  const audience = new THREE.Group();

  // Everyone seated: the judges and the audience, drawn together (see addSeatedCrowd).
  const seats: CrowdSeat[] = [];

  // Judges' table centered in front of the stage at z = +3.8 m, facing the stage (-z),
  // with five chairs and three seated judges watching the juggler.
  addDrapedTable(audience, 0, floorY, 3.8, 5.4, 0.85, tableClothMat, tableTopMat);
  for (const [idx, jx] of [-1.9, -0.95, 0, 0.95, 1.9].entries()) {
    addPanel(audience, 0.28, 0.22, paperMat, new THREE.Vector3(jx, floorY + 0.765, 3.68), -Math.PI / 2);
    addBanquetChair(audience, jx, floorY, 4.48, Math.PI, chairFrameMat, chairCushionMat);
    if (idx % 2 === 0) seats.push({ x: jx, footY: floorY, z: 4.48, yaw: Math.PI, style: idx, detail: 0 });
  }

  // One seating block behind the judges, the way a competition audience sits: rows of chairs
  // side by side, split by a centre aisle, nearly full at the front and thinning a little
  // towards the back. Seeded, so the same seats are taken every time the room is built. How
  // full depends on the crowd density: low is eight thinly filled rows (about 65 people),
  // medium eight fuller ones (about 130), high sixteen (about 260). The front two rows are
  // drawn in some detail, the next six in less and any beyond in less again (see addSeatedCrowd).
  const seatPitch = 0.56;
  const rowPitch = 0.95;
  const firstRowZ = 6.4;
  const aisleHalf = 0.6;
  const seatsPerSide = 10;
  const mediumFill = [0.95, 0.92, 0.88, 0.85, 0.8, 0.75, 0.68, 0.6];
  const rowFill = crowdDensity === "low"
    ? mediumFill.map(fill => fill * 0.5)
    : crowdDensity === "medium"
      ? mediumFill
      : Array.from({ length: 16 }, (_, row) => 0.95 - 0.02 * row);
  const takeSeat = seededRandom(23);
  let seated = 0;
  for (const [row, fill] of rowFill.entries()) {
    const rowZ = firstRowZ + row * rowPitch;
    for (const side of [-1, 1]) {
      for (let seat = 0; seat < seatsPerSide; seat++) {
        const cx = side * (aisleHalf + seatPitch / 2 + seat * seatPitch);
        addBanquetChair(audience, cx, floorY, rowZ, Math.PI, chairFrameMat, chairCushionMat);
        if (takeSeat() < fill) {
          seats.push({ x: cx, footY: floorY, z: rowZ, yaw: Math.PI, style: seated * 5 + row, detail: row < 2 ? 0 : row < 8 ? 1 : 2 });
          seated += 1;
        }
        if (sliceUsed()) yield "conferenceroom: chairs";
      }
    }
  }
  yield "conferenceroom: seating plan";
  const moveCrowd = yield* addSeatedCrowd(audience, seats, stageFocus);
  group.userData.updateLocation = (beat: number, secondsPerBeat = 60 / 130, environmentSeconds?: number) => moveCrowd(environmentSeconds ?? beat * secondsPerBeat);

  // A props table at the front, beside the stage and clear of the truss tower, the steps and the
  // judges: clubs laid out in sets, a few balls and a stack of rings, ready for the next act.
  yield "conferenceroom: crowd";
  addPropsTable(audience, 6.6, floorY, 1.7, tableClothMat, tableTopMat);

  // Nothing out here is lit by the stage spots, which are the only lights that cast in this
  // room, so none of it needs drawing into their shadow maps: four more passes over a few
  // million triangles of audience, for shadows that could not fall anywhere.
  audience.traverse(part => { part.castShadow = false; });
  group.add(audience);

  // Potted three-ball topiaries in the four corners of the conference room, and one more
  // each side along the stage's wall.
  for (const side of [-1, 1]) {
    addPottedTopiary(group, side * 11.5, floorY, roomZ - halfL + 1.4, 1.25);
    // Between the wall's doors (at 0 and 6.5 m) and the corner, clear of both.
    addPottedTopiary(group, side * 8.5, floorY, roomZ - halfL + 1.4, 1.15);
    addPottedTopiary(group, side * 11.5, floorY, roomZ + halfL - 1.4, 1.25);
  }

  // The room is drawn with the juggler at z = 0 and then moved towards the camera, which
  // stands the juggler further back on the stage.
  yield "conferenceroom: props";
  group.position.z = CONFERENCE_ROOM_SHIFT;
  yield* mergeStaticMeshes(group);

  yield "conferenceroom: merge";
  return group;
}

/** The sea's surface, in metres below the level sand the juggler stands on. */
const SEA_LEVEL = -0.22;
/** Where the level sand ends behind the juggler and the beach starts to shelve, and how steeply. */
const SHELF_START_Z = -7;
const SHELF_SLOPE = 0.035;

/**
 * The height of the beach at a point, in metres. Level sand round the juggler; behind them
 * (-z) it shelves evenly down into the sea, and behind the Front camera (+z) it rises into
 * low dunes.
 */
function beachGroundHeight(x: number, z: number): number {
  const shelf = THREE.MathUtils.clamp((z - SHELF_START_Z) * SHELF_SLOPE, -1.4, 0);
  const dunes = THREE.MathUtils.smoothstep(z, 12, 40) * (2.4 + 1.3 * Math.sin(x * 0.07 + 1.3) * Math.cos(z * 0.05));
  return shelf + dunes;
}

/**
 * A sloop of about nine metres under sail, built along +x (the bow) with the waterline at
 * y = 0: a lofted white hull with a rising sheer, an overhanging bow and a transom stern,
 * navy boot-top and sheer stripes, a teak deck, a cabin trunk with windows, a tall mast and
 * boom, a cambered mainsail and jib trimmed to leeward, standing rigging and lifelines. It
 * heels a little to leeward, as a boat sailing does.
 */
function createSailingYacht(): THREE.Group {
  const yacht = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xece9e2, roughness: 0.45, side: THREE.DoubleSide });
  const teak = new THREE.MeshStandardMaterial({ color: 0x9c7650, roughness: 0.85, side: THREE.DoubleSide });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1c2230, roughness: 0.3 });
  const metal = new THREE.MeshStandardMaterial({ color: 0xc2c6cb, roughness: 0.35, metalness: 0.6 });
  const sailcloth = new THREE.MeshStandardMaterial({ color: 0xf3f0e8, roughness: 0.9, side: THREE.DoubleSide });
  const wire = new THREE.LineBasicMaterial({ color: 0x4a4d52 });

  // The hull, lofted from cross-sections stern (u = 0) to bow (u = 1).
  const STERN = -4.2, BOW = 4.8, STATIONS = 32, AROUND = 48;
  const xAt = (u: number) => THREE.MathUtils.lerp(STERN, BOW, u);
  // Half-beam: a broad transom, widest just aft of midships, fining to a point at the bow.
  const beamAt = (u: number) => u < 0.45
    ? 1.15 + 0.45 * Math.sin((u / 0.45) * Math.PI / 2)
    : 1.6 * Math.pow(Math.max(0, 1 - Math.pow((u - 0.45) / 0.55, 1.8)), 0.8);
  // The sheer: the deck edge rises towards the bow, and a touch at the stern.
  const deckAt = (u: number) => 1.05 + 0.3 * u * u + 0.08 * Math.pow(1 - u, 3);
  // The bottom of the canoe body: the transom clear of the water, deepest midships, and the
  // forefoot sweeping up out of the water into the overhanging bow.
  const bottomAt = (u: number) => u < 0.5
    ? THREE.MathUtils.lerp(0.15, -0.45, THREE.MathUtils.smoothstep(u, 0, 0.5))
    : THREE.MathUtils.lerp(-0.45, 0.75, Math.pow((u - 0.5) / 0.5, 1.6));
  const navy = new THREE.Color(0x1d2b4a), hullWhite = new THREE.Color(0xf4f2ec);
  const positions: number[] = [], colours: number[] = [], indices: number[] = [];
  for (let i = 0; i <= STATIONS; i += 1) {
    const u = i / STATIONS, x = xAt(u), beam = beamAt(u), deck = deckAt(u), bottom = bottomAt(u);
    for (let k = 0; k <= AROUND; k += 1) {
      // Round from the port deck edge (+z), down under the keel, up to starboard: fuller
      // than an ellipse, so the topsides stand nearly upright.
      const theta = (k / AROUND) * Math.PI;
      const c = Math.cos(theta);
      const y = deck - (deck - bottom) * Math.pow(Math.sin(theta), 1.4);
      positions.push(x, y, beam * Math.sign(c) * Math.pow(Math.abs(c), 0.6));
      // Navy from the waterline down (the boot-top, and the bottom paint under it) and a navy
      // stripe just under the deck edge.
      const stripe = y < 0.16 || (y > deck - 0.16 && y < deck - 0.06);
      const colour = stripe ? navy : hullWhite;
      colours.push(colour.r, colour.g, colour.b);
    }
  }
  for (let i = 0; i < STATIONS; i += 1) {
    for (let k = 0; k < AROUND; k += 1) {
      const a = i * (AROUND + 1) + k, b = a + AROUND + 1;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const hullGeometry = new THREE.BufferGeometry();
  hullGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  hullGeometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
  hullGeometry.setIndex(indices);
  hullGeometry.computeVertexNormals();
  yacht.add(new THREE.Mesh(
    hullGeometry,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, side: THREE.DoubleSide }),
  ));

  // The transom: the stern section closed off flat.
  const transom = new THREE.Shape();
  for (let k = 0; k <= AROUND; k += 1) {
    const index = k * 3;
    const y = positions[index + 1], z = positions[index + 2];
    if (k === 0) transom.moveTo(z, y); else transom.lineTo(z, y);
  }
  const transomMesh = new THREE.Mesh(new THREE.ShapeGeometry(transom), white);
  transomMesh.rotation.y = -Math.PI / 2;
  transomMesh.position.x = STERN;
  yacht.add(transomMesh);

  // The deck: a gently cambered teak strip between the deck edges.
  const deckPositions: number[] = [], deckIndices: number[] = [];
  for (let i = 0; i <= STATIONS; i += 1) {
    const u = i / STATIONS, x = xAt(u), beam = beamAt(u), deck = deckAt(u);
    deckPositions.push(x, deck, beam, x, deck + 0.07 * Math.min(1, beam), 0, x, deck, -beam);
  }
  for (let i = 0; i < STATIONS; i += 1) {
    for (let k = 0; k < 2; k += 1) {
      const a = i * 3 + k, b = a + 3;
      deckIndices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const deckGeometry = new THREE.BufferGeometry();
  deckGeometry.setAttribute("position", new THREE.Float32BufferAttribute(deckPositions, 3));
  deckGeometry.setIndex(deckIndices);
  deckGeometry.computeVertexNormals();
  yacht.add(new THREE.Mesh(deckGeometry, teak));

  // The cabin trunk, its front raked back, with a band of dark windows down each side.
  const trunk = new THREE.Shape([
    new THREE.Vector2(-2.0, 0), new THREE.Vector2(1.5, 0), new THREE.Vector2(0.95, 0.62), new THREE.Vector2(-1.85, 0.66),
  ]);
  const cabinGeometry = new THREE.ExtrudeGeometry(trunk, { depth: 1.7, bevelEnabled: false });
  cabinGeometry.translate(0, 0, -0.85);
  const cabin = new THREE.Mesh(cabinGeometry, white);
  cabin.position.y = 1.05;
  const windows = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.16, 1.72), dark);
  windows.position.set(-0.45, 1.05 + 0.4, 0);
  yacht.add(cabin, windows);

  // Mast, boom and rigging.
  const MAST_X = 0.95, MAST_TOP = 13.2, BOOM_Y = 2.45;
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.09, MAST_TOP - 1.1, 8), metal);
  mast.position.set(MAST_X, (MAST_TOP + 1.1) / 2, 0);
  yacht.add(mast);
  const v = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);
  const chainplate = deckAt((MAST_X - STERN) / (BOW - STERN));
  const rigging = [
    v(BOW - 0.1, deckAt(1) - 0.05), v(MAST_X, MAST_TOP - 1.4), // forestay
    v(STERN + 0.1, deckAt(0)), v(MAST_X, MAST_TOP), // backstay
    v(MAST_X - 0.2, chainplate, 1.45), v(MAST_X, MAST_TOP - 2.2), // shrouds
    v(MAST_X - 0.2, chainplate, -1.45), v(MAST_X, MAST_TOP - 2.2),
  ];
  // Lifelines along both deck edges, on stanchions, from the stern to the bow pulpit.
  for (const side of [1, -1]) {
    for (let i = 1; i < 10; i += 1) {
      const u0 = i / 10, u1 = (i + 1) / 10;
      const z0 = side * beamAt(u0) * 0.94, z1 = side * beamAt(u1) * 0.94;
      rigging.push(v(xAt(u0), deckAt(u0) + 0.55, z0), v(xAt(u1), deckAt(u1) + 0.55, z1));
      rigging.push(v(xAt(u0), deckAt(u0), z0), v(xAt(u0), deckAt(u0) + 0.55, z0));
    }
  }
  yacht.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(rigging), wire));

  // A sail as a cambered triangle: the luff from `tack` to `head`, the foot from `tack` out to
  // `clew`, the cloth bellying out to +z (leeward) by `camber` of its chord, with `roach` metres
  // of curve out past the straight leech.
  const sail = (tack: THREE.Vector3, head: THREE.Vector3, clew: THREE.Vector3, camber: number, roach: number) => {
    const ROWS = 14, COLUMNS = 8;
    const foot = clew.clone().sub(tack);
    const points: number[] = [], faces: number[] = [];
    for (let r = 0; r <= ROWS; r += 1) {
      const up = r / ROWS;
      const luff = tack.clone().lerp(head, up);
      for (let c = 0; c <= COLUMNS; c += 1) {
        const across = c / COLUMNS;
        const point = luff.clone().addScaledVector(foot, across * (1 - up));
        point.addScaledVector(foot.clone().normalize(), roach * Math.sin(Math.PI * up) * across);
        point.z += camber * foot.length() * (1 - up) * Math.sin(Math.PI * across);
        points.push(point.x, point.y, point.z);
      }
    }
    for (let r = 0; r < ROWS; r += 1) {
      for (let c = 0; c < COLUMNS; c += 1) {
        const a = r * (COLUMNS + 1) + c, b = a + COLUMNS + 1;
        faces.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    geometry.setIndex(faces);
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, sailcloth);
  };

  // The mainsail on its boom, the two swung out together a little to leeward about the mast.
  const mainRig = new THREE.Group();
  mainRig.position.set(MAST_X, 0, 0);
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 4.1, 8), metal);
  boom.rotation.z = Math.PI / 2;
  boom.position.set(-2.05, BOOM_Y, 0);
  mainRig.add(boom, sail(v(-0.08, BOOM_Y + 0.1), v(-0.08, MAST_TOP - 0.3), v(-4.0, BOOM_Y + 0.1), 0.1, 0.45));
  mainRig.rotation.y = 0.28;
  yacht.add(mainRig);

  // The jib up the forestay, sheeted to leeward just aft of the mast.
  yacht.add(sail(v(BOW - 0.35, deckAt(1) + 0.25), v(MAST_X + 0.12, MAST_TOP - 1.75), v(MAST_X - 0.5, chainplate + 0.55, 0.9), 0.08, 0));

  // Heeled a little to leeward under the breeze.
  yacht.rotation.x = 0.1;
  return yacht;
}

/**
 * A beach at sunset. The juggler stands on level sand facing inland, so the Front view looks
 * past them out to sea, where the sun is going down a little to one side: wet sand shining
 * along the waterline, a line of foam that washes in and out, a calm sea catching the sky,
 * palms and a few rocks either side, a headland on the horizon and dunes behind the camera.
 */
function* createBeach(anisotropy: number): Build<THREE.Group> {
  const group = new THREE.Group();
  const random = seededRandom(20261116);

  // The sand: one mesh out past the haze, dark where the sea has wetted it.
  const size = 600;
  const cells = 150;
  const sand = new THREE.PlaneGeometry(size, size, cells, cells);
  sand.rotateX(-Math.PI / 2);
  const position = sand.getAttribute("position");
  const colours = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i);
    position.setY(i, beachGroundHeight(x, z));
    const wet = 1 - THREE.MathUtils.smoothstep(z, -12.5, -9);
    const patch = 0.94 + 0.12 * (Math.sin(x * 0.11 + 2) * Math.cos(z * 0.13) * 0.5 + 0.5);
    const shade = patch * THREE.MathUtils.lerp(1, 0.6, wet);
    colours[i * 3] = shade;
    colours[i * 3 + 1] = shade * THREE.MathUtils.lerp(1, 0.94, wet);
    colours[i * 3 + 2] = shade * THREE.MathUtils.lerp(1, 0.9, wet);
    if (i % 256 === 255 && sliceUsed()) yield "beach: sand heights";
  }
  sand.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  sand.computeVertexNormals();
  yield "beach: sand normals";
  yield* buildNormalCanvas(sandCanvas(), SAND_NORMAL_STRENGTH);
  const sandTextures = makeTiledTextures(sandCanvas(), anisotropy, [size / 1.2, size / 1.2], THREE.RepeatWrapping, SAND_NORMAL_STRENGTH);
  const ground = new THREE.Mesh(sand, new THREE.MeshStandardMaterial({
    map: sandTextures.map,
    normalMap: sandTextures.normalMap,
    normalScale: new THREE.Vector2(0.5, 0.5),
    roughness: 0.95,
    vertexColors: true,
  }));
  ground.receiveShadow = true;
  group.add(ground);

  // Wet sand along the waterline: a glossy film lying on the shelf, fading out up the beach,
  // which is what catches the sunset.
  yield "beach: sand";
  const shelfAngle = Math.atan(SHELF_SLOPE);
  const waterlineZ = SHELF_START_Z + SEA_LEVEL / SHELF_SLOPE;
  const onShelf = (z: number, lift: number) => (z - SHELF_START_Z) * SHELF_SLOPE + lift;
  const sheenFrom = -9, sheenTo = waterlineZ - 0.4;
  const sheen = new THREE.Mesh(
    new THREE.PlaneGeometry(size, (sheenFrom - sheenTo) / Math.cos(shelfAngle)),
    new THREE.MeshStandardMaterial({
      color: 0x6a5546,
      roughness: 0.1,
      transparent: true,
      alphaMap: fadeTexture([[0, 0.9], [0.55, 0.8], [1, 0]]),
      depthWrite: false,
    }),
  );
  sheen.rotation.x = -(Math.PI / 2 + shelfAngle);
  sheen.position.set(0, onShelf((sheenFrom + sheenTo) / 2, 0.012), (sheenFrom + sheenTo) / 2);
  sheen.receiveShadow = true;
  group.add(sheen);

  // The sea. Out to the horizon it is a calm, glossy plane that mirrors the sky and lays the sun's
  // path across it; nearer the beach the swells come in (see createBreakers), and each one that
  // breaks sends a sheet of water up the sand that drains back down.
  yield "beach: shelf";
  yield* buildNormalCanvas(yield* paintWater(), WATER_NORMAL_STRENGTH);
  const ripples = makeTiledTextures(waterCanvas(), anisotropy, [140, 70], THREE.RepeatWrapping, WATER_NORMAL_STRENGTH);
  ripples.map.dispose();
  const seaMaterial = new THREE.MeshStandardMaterial({
    color: 0x8fa9b8,
    roughness: 0.16,
    metalness: 0.85,
    normalMap: ripples.normalMap,
    normalScale: new THREE.Vector2(0.32, 0.32),
  });
  seaMaterial.onBeforeCompile = rippleShading;
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(1960, 980), seaMaterial);
  sea.rotation.x = -Math.PI / 2;
  // A little under the breakers, which run down into it at their edges.
  sea.position.set(0, OPEN_SEA_LEVEL, waterlineZ + 4 - 490);
  group.add(sea);
  yield "beach: sea";
  yield* paintFoamLace();
  const breakers = createBreakers(seaMaterial, waterlineZ);
  group.add(breakers.group);
  yield "beach: breakers";
  const swash = createSwash(waterlineZ, onShelf);
  group.add(swash.group);
  yield "beach: swash";
  const placeFoam = (seconds: number): void => {
    breakers.update(seconds);
    swash.update(seconds);
    ripples.normalMap.offset.set(seconds * 0.004, seconds * 0.011);
  };

  // Beach houses along the top of the dunes behind the camera, facing the sea, built first so
  // the palms and the grass keep off their plots.
  const villas = yield* createBeachVillas(random);
  group.add(villas);
  const built = villas.userData.built as (x: number, z: number) => boolean;

  // Palms either side, leaning a little, clear of where the juggler roams.
  yield "beach: villas";
  const trunks: THREE.BufferGeometry[] = [];
  const fronds: THREE.BufferGeometry[] = [];
  const coconuts: THREE.BufferGeometry[] = [];
  const palms: [number, number][] = [
    [-8.5, -3.5], [-11.5, 0.5], [-14, -6], [-9.5, 4.5],
    [9.5, -2], [12.5, 2.5], [14.5, -5.5], [10.5, 6],
  ];
  // Groves all along the beach either way, along the top of the sand and in front of the
  // houses, in loose clumps; never on the open sand round the juggler, nor on a house's plot.
  for (const [rowZ, spread] of [[13, 5], [24, 4]] as const) {
    for (let x = -280; x <= 48; x += 6 + random() * 9) {
      const z = rowZ + (random() - 0.5) * spread * 2;
      if ((Math.abs(x) < 20 && z < 22) || built(x, z)) continue;
      if (palms.some(([px, pz]) => Math.hypot(px - x, pz - z) < 4)) continue;
      palms.push([x, z]);
    }
  }
  for (const [x, z] of palms) {
    buildPalm(x, beachGroundHeight(x, z) - 0.1, z, random, trunks, fronds, coconuts);
    yield "beach: palm";
  }
  const trunkMesh = new THREE.Mesh(mergeGeometries(trunks), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
  const frondMesh = new THREE.Mesh(
    mergeGeometries(fronds),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }),
  );
  const coconutMesh = new THREE.Mesh(mergeGeometries(coconuts), new THREE.MeshStandardMaterial({ color: 0x4a3a22, roughness: 0.7 }));
  for (const part of [...trunks, ...fronds, ...coconuts]) part.dispose();
  for (const mesh of [trunkMesh, frondMesh, coconutMesh]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // The pier, the boats, the parasols and the rocks along the water.
  yield "beach: palms";
  group.add(yield* createBeachProps(beachGroundHeight));
  // Across the bay on the sunlit side, a wooded headland running out to sea, closing the bay
  // into an inlet, with a big mountain rising behind it into the haze.
  yield "beach: rocks";
  group.add(yield* createForestedHeadland(anisotropy, random));

  // Behind the beach houses, the land rising to a second mountain.
  yield "beach: headland";
  group.add(yield* createInlandMountain(anisotropy, random));

  yield "beach: mountain";
  group.add(createSkyDisc(new THREE.Vector3(...LOCATION_LOOKS.beach.key.position).normalize(), SUN_DISC));

  // A sailing yacht out on the water, to one side of the sun, softened by the haze.
  yield "beach: sun";
  const boat = new THREE.Group();
  boat.add(createSailingYacht());
  boat.rotation.y = 0.35;
  // Out at sea on the open side of the bay, a little left of the sun from the Front view, well
  // clear of the headland.
  boat.position.set(-62, SEA_LEVEL, -105);
  group.add(boat);
  // Rocked gently by the swell.
  const rockBoat = (seconds: number) => {
    boat.rotation.z = Math.sin(seconds * 0.7) * 0.03;
    boat.position.y = SEA_LEVEL + Math.sin(seconds * 0.9 + 1) * 0.12;
  };

  // Tufts of marram grass on the dunes behind the camera and out among the palms, never on
  // the open sand round the juggler or down by the water.
  yield "beach: boat";
  group.add(yield* createDuneGrass(random, built));

  // Streams of birds over the sea, against the sunset, out of step.
  yield "beach: dune grass";
  const flocks = [
    createBirds({ seed: 41, cycle: 29, height: 11, distances: [55, 70], kinds: ["gull", "swallow", "crow"] }),
    createBirds({ seed: 42, cycle: 37, height: 13, distances: [64, 80], kinds: ["gull", "goose", "heron"] }),
    createBirds({ seed: 45, cycle: 43, height: 12, distances: [58, 72], kinds: ["gull"] }),
  ];
  for (const flock of flocks) group.add(flock.group);

  // Dolphins out in the bay, sandpipers along the water and crabs on the sand.
  yield "beach: birds";
  const life = createBeachLife({ seaLevel: SEA_LEVEL, waterlineZ, groundAt: beachGroundHeight });
  group.add(life.group);

  yield "beach: beach life";
  placeFoam(0);
  group.userData.updateLocation = (beat: number, secondsPerBeat = 60 / 130, environmentSeconds?: number) => {
    const seconds = environmentSeconds ?? beat * secondsPerBeat;
    placeFoam(seconds);
    rockBoat(seconds);
    for (const flock of flocks) flock.fly(seconds);
    life.update(seconds);
  };

  // The renderer keeps the camera above this ground, as on the lawn.
  group.userData.groundHeightAt = (x: number, z: number) => Math.max(SEA_LEVEL, beachGroundHeight(x, z));
  return group;
}

/** A point's distance from the segment `a`-`b`, and how far along it the nearest point is (0 to 1). */
function segmentDistance(x: number, z: number, a: readonly [number, number], b: readonly [number, number]): [number, number] {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const t = THREE.MathUtils.clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz), 0, 1);
  return [Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t)), t];
}

/** The headland's spine, from where it leaves the beach out to its tip: [x, z, height, half-width]. */
const HEADLAND_SPINE: readonly (readonly [number, number, number, number])[] = [
  [58, -14, 5, 14], [66, -66, 18, 24], [66, -124, 32, 30], [54, -178, 24, 26], [36, -220, 9, 16],
];

/** Sharp crests where the noise crosses its middle, 0 in the gullies to 1 along a crest. */
function crests(x: number, z: number, seed: number): number {
  return Math.max(0, 1 - Math.abs(2 * fbm(x, z, seed) - 1) * 2.6);
}

/**
 * A mountain, as a height in metres: summits [x, z, height, half-width along x, along z] that rise to a
 * point, worn into steep spurs with gullies between them, and broken by bands of cliff.
 */
function mountainHeight(x: number, z: number, summits: readonly (readonly [number, number, number, number, number])[], seed: number): number {
  // Bent a little by the noise, so no summit is a round cone.
  const bend = 46 * (fbm(x * 0.011, z * 0.011, seed + 3) - 0.5), bendZ = 46 * (fbm(x * 0.011, z * 0.011, seed + 7) - 0.5);
  let mass = 0;
  for (const [px, pz, height, rx, rz] of summits) {
    const out = Math.hypot((x + bend - px) / rx, (z + bendZ - pz) / rz);
    if (out < 1) mass = Math.max(mass, height * (1 - out) ** 1.08);
  }
  if (mass <= 0) return 0;
  const worn = mass * (0.62 + 0.5 * crests(x * 0.014, z * 0.014, seed) + 0.14 * crests(x * 0.04, z * 0.04, seed + 11));
  // Bands of harder rock: each stands as a cliff with a gentler ledge over it.
  const band = 30 + 8 * fbm(x * 0.01, z * 0.01, seed + 17);
  const level = worn / band, step = Math.floor(level), up = level - step;
  const ledged = (step + THREE.MathUtils.smoothstep(up, 0.42, 0.82)) * band;
  return THREE.MathUtils.lerp(worn, ledged, 0.34 * THREE.MathUtils.smoothstep(worn, 14, 40));
}

const BAY_SUMMITS = [[196, -214, 172, 175, 150], [290, -280, 150, 170, 150], [128, -300, 104, 120, 110], [250, -120, 92, 120, 90]] as const;

/** Stacks of rock standing in the sea off the headland's tip: [x, z, height, radius]. */
const SEA_STACKS = [[21, -226, 27, 8.5], [6, -231, 17, 6], [-5, -227, 8, 4.5]] as const;

/**
 * The land across the bay, in metres above the sea: the headland's ridge dropping to the water in
 * cliffs, the stacks off its tip, the hills behind it and the mountain beyond.
 */
function headlandHeight(x: number, z: number): number {
  let ridge = 0;
  for (let i = 0; i < HEADLAND_SPINE.length - 1; i++) {
    const a = HEADLAND_SPINE[i], b = HEADLAND_SPINE[i + 1];
    const [d, t] = segmentDistance(x, z, [a[0], a[1]], [b[0], b[1]]);
    const height = THREE.MathUtils.lerp(a[2], b[2], t);
    const width = THREE.MathUtils.lerp(a[3], b[3], t);
    ridge = Math.max(ridge, height * Math.exp(-((d / width) ** 2)));
  }
  // Rolling hills filling in behind the headland, from a little way off the beach out to sea.
  const hills = 34 * THREE.MathUtils.smoothstep(x, 75, 130) * THREE.MathUtils.smoothstep(-z, 12, 60) * THREE.MathUtils.smoothstep(z, -430, -330);
  const low = Math.max(ridge, hills);
  // Coves and buttresses along the shore, and the land worn into spurs behind them.
  let land = low * (0.7 + 0.55 * crests(x * 0.024, z * 0.024, 5)) + (fbm(x * 0.07, z * 0.07, 9) - 0.5) * 5 * THREE.MathUtils.smoothstep(low, 0.5, 6);
  // The sea has cut the shore back to a cliff, higher further out; near the beach it is low.
  const cliff = (3 + 13 * THREE.MathUtils.smoothstep(-z, 45, 130)) * (0.35 + 1.3 * fbm(x * 0.03, z * 0.03, 27));
  land += cliff * THREE.MathUtils.smoothstep(land, 2.6, 5.6);
  for (const [sx, sz, height, radius] of SEA_STACKS) {
    const out = Math.hypot(x - sx, z - sz) / radius + (fbm(x * 0.16, z * 0.16, 21) - 0.5) * 0.9;
    land = Math.max(land, height * (1 - THREE.MathUtils.smoothstep(out, 0.45, 1.05)) * (0.86 + 0.28 * fbm(x * 0.2, z * 0.2, 23)));
  }
  return Math.max(land, mountainHeight(x, z, BAY_SUMMITS, 31));
}

/**
 * A wooded headland across the bay, on the side the sun lights, running out to sea so the
 * beach is the inside of an inlet; hills filling in behind it and a big mountain beyond.
 * One mesh of ground: the forest is a canopy painted over it (see forestCanopyCanvas), a
 * close mottle of crowns lit on top and dark between, as forest looks from across a bay,
 * with greens from the ground's colours; bare rock on the steep parts (see cragMaterial) and
 * cliffs along the shore. Too far off to cast shadows on anything that matters.
 */
function* createForestedHeadland(anisotropy: number, random: () => number): Build<THREE.Group> {
  // Out past the headland's tip on the near side, so its end runs down under the sea rather
  // than stopping at an edge.
  return yield* createForestedLand(anisotropy, random, {
    heightAt: headlandHeight, minX: -40, maxX: 440, minZ: -440, maxZ: 4, segments: [228, 210],
    trees: { minX: 30, maxX: 400, minZ: -410, maxZ: 0, lowest: 3.5 },
  });
}

/**
 * Forested land rising to a mountain, as a height in metres above the sea at each point over
 * an area, with where its trees may grow (`lowest`: none on ground lower than this).
 */
type ForestedLand = {
  heightAt: (x: number, z: number) => number;
  minX: number; maxX: number; minZ: number; maxZ: number;
  segments: [number, number];
  /** `step`: about how far apart the trees stand, in metres (2.8 when not given). */
  trees: { minX: number; maxX: number; minZ: number; maxZ: number; lowest: number; step?: number };
};

/**
 * Ground with a canopy painted over it, but not where it is `bare`: rock there, cracked and
 * bedded, each face of it catching the light on its own.
 */
function cragMaterial(options: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial(options);
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float bare;\nvarying float vBare;\nvarying vec3 vCrag;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvBare = bare;\nvCrag = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vBare;\nvarying vec3 vCrag;")
      .replace("#include <map_fragment>", `
        vec3 canopy = texture2D(map, vMapUv).rgb;
        // The same mottle drawn out sideways for the beds, and again upright and finer for the cracks.
        float along = vCrag.x * 0.8 + vCrag.z * 0.6;
        float beds = texture2D(map, vec2(along * 0.006, vCrag.y * 0.05)).g;
        float cracks = texture2D(map, vec2(along * 0.05, vCrag.y * 0.012)).g;
        diffuseColor.rgb *= mix(canopy, vec3(0.42 + 0.75 * beds * (0.45 + cracks)), vBare);`)
      .replace("#include <normal_fragment_maps>", `
        vec3 smoothNormal = normal;
        #include <normal_fragment_maps>
        vec3 face = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
        normal = normalize(mix(normal, mix(smoothNormal, face, 0.65), vBare));`);
  };
  return material;
}

/** The ground and trees of a stretch of forested land (see createForestedHeadland). */
const CANOPY_NORMAL_STRENGTH = 4;

function* createForestedLand(anisotropy: number, random: () => number, landform: ForestedLand): Build<THREE.Group> {
  const group = new THREE.Group();
  const { minX, maxX, minZ, maxZ } = landform;
  const ground = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ, ...landform.segments);
  ground.rotateX(-Math.PI / 2);
  ground.translate((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
  const position = ground.getAttribute("position");
  // Below the water's edge it runs on down under the sea.
  const base = SEA_LEVEL - 2.5;
  for (let i = 0; i < position.count; i++) {
    position.setY(i, base + landform.heightAt(position.getX(i), position.getZ(i)));
    if (i % 256 === 255 && sliceUsed()) yield "land: heights";
  }
  yield "land: heights";
  ground.computeVertexNormals();
  yield "land: normals";
  const normal = ground.getAttribute("normal");
  const colours = new Float32Array(position.count * 3);
  // Undergrowth between the trees, grass on the open slopes and ledges, and bare rock on the steep.
  const forest = new THREE.Color(0x36552c), forestDark = new THREE.Color(0x284426), grass = new THREE.Color(0x7d8c44);
  const rockColour = new THREE.Color(0x96786a), rockDark = new THREE.Color(0x5d4b48), rockPale = new THREE.Color(0xc4a48a);
  const colour = new THREE.Color(), stone = new THREE.Color();
  const bare = new Float32Array(position.count);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i);
    const height = position.getY(i) - base;
    const patch = fbm(x * 0.03, z * 0.03, 61), fine = fbm(x * 0.12, z * 0.12, 67);
    colour.copy(forest).lerp(forestDark, fine).lerp(grass, THREE.MathUtils.smoothstep(patch + height / 600, 0.5, 0.7) * 0.8);
    // Beds of paler and darker stone lying one on another, a little tilted.
    const bed = 0.5 + 0.5 * Math.sin((height + x * 0.06 + fine * 5) * 0.62);
    stone.copy(rockColour).lerp(bed > 0.5 ? rockPale : rockDark, Math.abs(bed - 0.5) * 1.3);
    // Dark and wet along the water.
    stone.lerp(rockDark, 1 - THREE.MathUtils.smoothstep(height, 2.4, 4.2));
    bare[i] = Math.max(
      THREE.MathUtils.smoothstep(0.53 - normal.getY(i) + (fine - 0.5) * 0.4, 0, 0.1),
      1 - THREE.MathUtils.smoothstep(height, 3, 5),
    );
    colour.lerp(stone, bare[i]);
    colours.set([colour.r, colour.g, colour.b], i * 3);
    if (i % 256 === 255 && sliceUsed()) yield "land: colours";
  }
  ground.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  ground.setAttribute("bare", new THREE.BufferAttribute(bare, 1));
  // The canopy repeats every 40 m, so its crowns are a few metres across.
  yield "land: colours";
  yield* paintForestCanopy();
  const canopyCanvas = forestCanopyCanvas();
  yield* buildNormalCanvas(canopyCanvas, CANOPY_NORMAL_STRENGTH);
  const canopy = makeTiledTextures(
    canopyCanvas, anisotropy, [(maxX - minX) / 40, (maxZ - minZ) / 40], THREE.RepeatWrapping, CANOPY_NORMAL_STRENGTH,
  );
  const land = new THREE.Mesh(ground, cragMaterial({
    map: canopy.map,
    normalMap: canopy.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    vertexColors: true,
    roughness: 1,
  }));
  land.receiveShadow = true;
  group.add(land);
  yield "land: canopy";
  group.add(yield* createHeadlandTrees(random, base, landform));
  return group;
}

const INLAND_SUMMITS = [
  [-42, 372, 214, 175, 165], [70, 420, 168, 150, 150], [-168, 400, 150, 150, 140], [178, 400, 118, 130, 130], [-265, 430, 110, 120, 120],
] as const;

/**
 * The land behind the beach houses, inland, seen beyond them from the Back view: forested
 * foothills rising to a second mountain, a sharp summit with lower ones either side.
 */
function inlandHeight(x: number, z: number): number {
  const rise = 30 * THREE.MathUtils.smoothstep(z, 125, 230);
  const foothills = rise * (0.55 + 0.75 * crests(x * 0.016, z * 0.016, 41));
  return Math.max(foothills, mountainHeight(x, z, INLAND_SUMMITS, 47));
}

function* createInlandMountain(anisotropy: number, random: () => number): Build<THREE.Group> {
  // It starts under the dunes and rises out of them behind the last houses.
  // Its trees stand further apart than the headland's: the far side of it is a long way off,
  // and they are most of what it costs.
  return yield* createForestedLand(anisotropy, random, {
    heightAt: inlandHeight, minX: -320, maxX: 320, minZ: 100, maxZ: 580, segments: [200, 150],
    trees: { minX: -290, maxX: 290, minZ: 125, maxZ: 540, lowest: 9, step: 4.6 },
  });
}

/**
 * The inside of a tree's crown: a cluster of dark lumps, on a short trunk when `trunk`, and where
 * the lumps are, for the leaves that go over them (see leafyLumps). About
 * 2 m across and 1.4 m tall at scale 1, its base at y = 0; the trunk runs down from there.
 */
function crownGeometry(lumps: number, random: () => number, trunk: boolean): { core: THREE.BufferGeometry; lumps: LeafLump[] } {
  const parts: THREE.BufferGeometry[] = [];
  const places: LeafLump[] = [];
  const shadeByHeight = (geometry: THREE.BufferGeometry, low: number, high: number) => {
    const points = geometry.getAttribute("position");
    const colours = new Float32Array(points.count * 3);
    for (let i = 0; i < points.count; i++) {
      const shade = THREE.MathUtils.lerp(low, high, THREE.MathUtils.smoothstep(points.getY(i), 0, 1.4));
      colours.set([shade, shade, shade], i * 3);
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
    return geometry;
  };
  for (let i = 0; i < lumps; i++) {
    // One lump in the middle and the rest round it, lower towards the edge.
    const angle = (i / lumps) * Math.PI * 2 + random() * 0.8;
    const out = i === 0 ? 0 : 0.45 + random() * 0.2;
    const radius = i === 0 ? 0.62 : 0.38 + random() * 0.18;
    const lump = new THREE.IcosahedronGeometry(radius * 0.6, 0);
    // Normals out from the lump's own centre, so it shades round rather than faceted.
    const points = lump.getAttribute("position");
    const normals = lump.getAttribute("normal");
    for (let k = 0; k < points.count; k++) normals.setXYZ(k, points.getX(k) / radius, points.getY(k) / radius, points.getZ(k) / radius);
    const centre = new THREE.Vector3(Math.cos(angle) * out, i === 0 ? 0.75 : 0.45 + random() * 0.45, Math.sin(angle) * out);
    lump.translate(centre.x, centre.y, centre.z);
    places.push({ centre, radius });
    parts.push(lump);
  }
  const crown = shadeByHeight(mergeGeometries(parts), 0.18, 0.4);
  for (const part of parts) part.dispose();
  if (!trunk) return { core: crown, lumps: places };
  const stem = new THREE.CylinderGeometry(0.06, 0.09, 1.1, 5, 1, true).translate(0, -0.35, 0).toNonIndexed();
  shadeByHeight(stem, 0.28, 0.28);
  const tree = mergeGeometries([crown, stem]);
  crown.dispose();
  stem.dispose();
  return { core: tree, lumps: places };
}

/**
 * The trees over the headland, the hills and up the mountain to a ragged tree line, each one
 * its own shape: crowns of clustered lumps, smaller higher up.
 * Near the beach two crown shapes with trunks; further off a simpler crown, a little larger and
 * thinner on the ground, since one tree there is a few pixels. None on the bare rock or by the
 * water. Each kind is two instanced meshes: the dark inside of the crown, and the leaves over it.
 */
function* createHeadlandTrees(random: () => number, base: number, landform: ForestedLand): Build<THREE.Group> {
  const headlandHeight = landform.heightAt;
  const area = landform.trees;
  const crowns = [crownGeometry(6, random, true), crownGeometry(5, random, true), crownGeometry(3, random, false)];
  // The leaves draw their own numbers, so they never move a tree.
  const leafRandom = seededRandom(20261223);
  const kinds = crowns.map(crown => crown.core);
  const leaves = crowns.map((crown, kind) => leafyLumps(crown.lumps, kind < 2 ? 15 : 8, leafRandom));
  const placed: THREE.Matrix4[][] = kinds.map(() => []);
  const tints: THREE.Color[][] = kinds.map(() => []);
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const step = area.step ?? 2.8;
  for (let gx = area.minX; gx < area.maxX; gx += step) {
    for (let gz = area.minZ; gz < area.maxZ; gz += step) {
      const x = gx + (random() - 0.5) * step;
      const z = gz + (random() - 0.5) * step;
      const height = headlandHeight(x, z);
      if (height < area.lowest || height > 120 + random() * 60) continue;
      const slope = Math.hypot(headlandHeight(x + 2.5, z) - headlandHeight(x - 2.5, z), headlandHeight(x, z + 2.5) - headlandHeight(x, z - 2.5)) / 5;
      // Thinning out on the steep ground, and none on the cliffs.
      if (slope > 0.95 + random() * 0.75) continue;
      const distance = Math.hypot(x, z);
      // Thinner further off, where each one is drawn larger.
      if (distance > 150 && random() > (150 / distance) ** 1.2) continue;
      const grow = 1 + Math.max(0, distance - 150) / 220;
      const kind = distance < 150 ? (random() < 0.5 ? 0 : 1) : 2;
      // Smaller up on the exposed ground.
      const width = (3.4 + random() * 2.8) * grow * (1 - 0.4 * THREE.MathUtils.smoothstep(height, 50, 120));
      const tall = width * (0.85 + random() * 0.45);
      turn.setFromAxisAngle(up, random() * Math.PI * 2);
      // The crown sits up on its trunk; the farther ones, without one, a little into the ground.
      const lift = kind < 2 ? 0.35 * tall : -0.1 * tall;
      placed[kind].push(new THREE.Matrix4().compose(
        new THREE.Vector3(x, base + height + lift, z), turn, new THREE.Vector3(width / 2, tall / 1.4, width / 2)));
      tints[kind].push(new THREE.Color().setHSL(0.27 + random() * 0.09, 0.35 + random() * 0.2, 0.08 + random() * 0.06));
    }
    yield "land: tree row";
  }
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  const broadleaf = leafMaterial("broadleaf");
  for (const [geometry, kind, look] of [
    ...kinds.map((geometry, kind) => [geometry, kind, material] as const),
    ...leaves.map((geometry, kind) => [geometry, kind, broadleaf] as const),
  ]) {
    const mesh = new THREE.InstancedMesh(geometry, look, Math.max(1, placed[kind].length));
    if (look !== material) mesh.userData.skipAo = true;
    placed[kind].forEach((matrix, index) => {
      mesh.setMatrixAt(index, matrix);
      mesh.setColorAt(index, tints[kind][index]);
    });
    mesh.count = placed[kind].length;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}

/**
 * The ground the beach houses stand on: the highest of the dunes across their plot, so no sand
 * rises in front of the glass; their plinths run on down into the sand below.
 */
function plotHeight(x: number, z: number, halfWidth: number, halfDepth: number): number {
  let highest = -Infinity;
  for (const dx of [-halfWidth, 0, halfWidth]) for (const dz of [-halfDepth, 0, halfDepth]) {
    highest = Math.max(highest, beachGroundHeight(x + dx, z + dz));
  }
  return highest;
}

/**
 * Window glass with the sunset in it: clear enough to see the room, mirroring gold low towards the
 * sun and blue higher up, more strongly the more it is seen aslant.
 */
function eveningGlass(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: 0x05070a, roughness: 0.05, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide,
  });
  const sun = new THREE.Vector3(...LOCATION_LOOKS.beach.key.position).normalize();
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        {
          vec3 toEye = normalize(vViewPosition);
          vec3 mirrored = inverseTransformDirection(reflect(-toEye, normal), viewMatrix);
          float towardsSun = smoothstep(0.2, 1.0, dot(mirrored, vec3(${sun.toArray().map(v => v.toFixed(4)).join(", ")})));
          vec3 low = mix(vec3(0.42, 0.25, 0.3), vec3(1.0, 0.62, 0.26), towardsSun);
          vec3 sky = mix(low, vec3(0.1, 0.13, 0.38), smoothstep(0.02, 0.5, mirrored.y));
          float aslant = 1.0 - abs(dot(normal, toEye));
          float strength = 0.24 + 0.6 * aslant * aslant * aslant;
          totalEmissiveRadiance += sky * 0.9;
          diffuseColor.a = strength;
        }`);
  };
  return material;
}

/**
 * How a beach house is built: a white modern villa with a flat roof and timber cladding; a painted
 * clapboard house with a gable to the sea; a villa of warm render under terracotta tiles; or a
 * timber bungalow, one storey under a deep shingled roof.
 */
type HouseStyle = "modern" | "clapboard" | "terracotta" | "bungalow";
const HOUSE_STYLES: readonly HouseStyle[] = ["clapboard", "modern", "bungalow", "terracotta"];
const HOUSE_WALLS: Record<HouseStyle, readonly number[]> = {
  "modern": [0xf2eee6, 0xefe6d6, 0xe9e2d8],
  "clapboard": [0x7fb0b5, 0xe3a08a, 0xead08a, 0x9dbb9a, 0x8fa9c9],
  "terracotta": [0xe2b07a, 0xd98f68, 0xf0dcb8, 0xe6c49a],
  "bungalow": [0x9a7350, 0x7d5d42, 0xb08d66],
};

/**
 * Beach houses along the top of the dunes behind the camera, facing the sea (see HouseStyle), each
 * with big glass doors onto a timber deck, steps down to a boardwalk over the sand and flowering
 * shrubs round it; most with a balcony on the floor above, and some rooms already lit for
 * the evening. Seen from the Back, Side and ¾ views. Built into four meshes for the whole row
 * (render and furniture, glass, lit walls and lamps) and the shrubs, since none of it moves.
 */
function* createBeachVillas(random: () => number): Build<THREE.Group> {
  const solids: THREE.BufferGeometry[] = [];
  const glass: THREE.BufferGeometry[] = [];
  const lit: THREE.BufferGeometry[] = [];
  const lamps: THREE.BufferGeometry[] = [];
  const tint = (geometry: THREE.BufferGeometry, hex: number): THREE.BufferGeometry => {
    const c = new THREE.Color(hex);
    const count = geometry.getAttribute("position").count;
    const colours = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colours.set([c.r, c.g, c.b], i * 3);
    geometry.setAttribute("color", new THREE.BufferAttribute(colours, 3));
    return geometry;
  };
  // Curtains, furniture and the like draw their own numbers, so they never move a house.
  const detail = seededRandom(20261224);
  const shrubs: { x: number; z: number; size: number; colour: number }[] = [];

  /** A house as built: where it stands, its size, and where its upper floor's front wall is (its own space). */
  type Built = { place: THREE.Matrix4; width: number; depth: number; floorY: number; yaw: number; upperX: number; upperFront: number; storeys: number };
  const allHouses: Built[] = [];
  const house = (x: number, z: number, yaw: number): Built => {
    // Each unlike its neighbours along the row.
    const style = HOUSE_STYLES[(allHouses.length + Math.floor(allHouses.length / 5)) % HOUSE_STYLES.length];
    const width = 9 + random() * 4;
    const depth = 7.5 + random() * 2;
    const floorY = plotHeight(x, z, width / 2 + 1, depth / 2 + 3);
    const place = new THREE.Matrix4().compose(
      new THREE.Vector3(x, floorY, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
      new THREE.Vector3(1, 1, 1),
    );
    const render = HOUSE_WALLS[style][Math.floor(random() * HOUSE_WALLS[style].length)];
    const trim = style === "bungalow" ? 0xe9dcc2 : 0xf6f4ef;
    /** A box from its centre and size, in the house's own space (its front faces -z). */
    const box = (cx: number, cy: number, cz: number, w: number, h: number, d: number, hex: number) => {
      solids.push(tint(new THREE.BoxGeometry(w, h, d).translate(cx, cy, cz).applyMatrix4(place), hex));
    };
    /** The same, leaning by `lean` about the z axis, or about the x axis when `pitched`. */
    const leaning = (cx: number, cy: number, cz: number, w: number, h: number, d: number, lean: number, hex: number, pitched = false) => {
      const piece = new THREE.BoxGeometry(w, h, d);
      if (pitched) piece.rotateX(lean); else piece.rotateZ(lean);
      solids.push(tint(piece.translate(cx, cy, cz).applyMatrix4(place), hex));
    };
    /** A roof with its gable to the sea, over a building `w` wide and `d` deep whose walls end at `y`. */
    const gableRoof = (cx: number, y: number, cz: number, w: number, d: number, rise: number, tones: readonly number[]) => {
      const half = w / 2 + 0.45, slope = Math.atan2(rise, w / 2), run = half / Math.cos(slope);
      const courses = 9;
      for (const side of [-1, 1]) for (let k = 0; k < courses; k++) {
        const down = (k + 0.5) / courses * run;
        leaning(cx + side * Math.cos(slope) * down, y + rise - Math.sin(slope) * down + 0.1 + k % 2 * 0.012, cz,
          run / courses + 0.05, 0.1, d + 0.9, -side * (slope - 0.05), tones[k % tones.length]);
      }
      box(cx, y + rise + 0.17, cz, 0.3, 0.1, d + 0.94, tones[0]);
      // The gable ends, with a round window looking out to sea, and white boards along the verge.
      const gable = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, rise)]);
      const wall = new THREE.ExtrudeGeometry(gable, { depth: d - 0.1, bevelEnabled: false }).translate(cx, y, cz - d / 2 + 0.05);
      // Numbered point by point, to merge with the boxes.
      wall.setIndex([...wall.getAttribute("position").array.keys()].slice(0, wall.getAttribute("position").count));
      solids.push(tint(wall.applyMatrix4(place), render));
      const front = cz - d / 2;
      for (const side of [-1, 1]) leaning(cx + side * half / 2, y + rise - Math.sin(slope) * run / 2 - 0.02, front - 0.4, run, 0.2, 0.06, -side * slope, trim);
      solids.push(tint(new THREE.CylinderGeometry(0.46, 0.46, 0.1, 20).rotateX(Math.PI / 2).translate(cx, y + rise * 0.4, front).applyMatrix4(place), trim));
      lit.push(new THREE.CylinderGeometry(0.35, 0.35, 0.1, 20).rotateX(Math.PI / 2).translate(cx, y + rise * 0.4, front - 0.02).applyMatrix4(place));
    };
    /** A hipped roof, sloping to all four sides, in courses of tiles or shingles. */
    const hippedRoof = (cx: number, y: number, cz: number, w: number, d: number, rise: number, tones: readonly number[]) => {
      const courses = 13;
      const inset = Math.min(w, d) / 2 / courses;
      for (let k = 0; k < courses; k++) {
        box(cx, y + (k + 0.5) * rise / courses, cz, w - 2 * k * inset, rise / courses + 0.012, d - 2 * k * inset, tones[k % tones.length]);
      }
    };
    /** Clapboard or timber cladding: thin shadow lines along a front wall at `wallZ` between the windows' tops and the eaves. */
    const boards = (cx: number, y0: number, y1: number, wallZ: number, w: number) => {
      const line = new THREE.Color(render).multiplyScalar(0.62).getHex();
      for (let y = y0; y < y1; y += 0.2) box(cx, y, wallZ - 0.008, w, 0.025, 0.02, line);
    };
    /** A window or glass door on a wall facing -z at `wallZ`: clear glass in a slim frame. */
    const pane = (cx: number, cy: number, wallZ: number, w: number, h: number) => {
      glass.push(new THREE.PlaneGeometry(w, h).rotateY(Math.PI).translate(cx, cy, wallZ - 0.03).applyMatrix4(place));
      const frame = style === "modern" ? 0x3a3836 : style === "bungalow" ? 0x4a3524 : 0xf6f4ef;
      box(cx, cy + h / 2 + 0.04, wallZ - 0.04, w + 0.12, 0.08, 0.08, frame);
      box(cx, cy - h / 2 - 0.04, wallZ - 0.04, w + 0.12, 0.08, 0.08, frame);
      // Shutters thrown open either side.
      if (style === "terracotta") for (const side of [-1, 1]) box(cx + side * (w / 2 + 0.13), cy, wallZ - 0.06, 0.2, h, 0.05, 0x4f7a78);
      // The sides, and the meeting stiles of a pair of sliding doors.
      for (const at of [-w / 2, 0, w / 2]) box(cx + at, cy, wallZ - 0.05, at === 0 ? 0.09 : 0.07, h, 0.07, frame);
    };
    /**
     * A room, `h` high from `y0`, open to the sea through a row of `count` panes from `sill` to
     * `head` above its floor: walls, floor and ceiling, so the glass shows the room inside. Some
     * rooms have their lights on already, lighting their back walls.
     */
    const room = (cx: number, y0: number, cz: number, w: number, h: number, d: number, count: number, sill: number, head: number) => {
      const t = 0.2;
      const innerW = w - 2 * t - 0.02;
      const innerD = d - 2 * t - 0.02;
      const front = cz - d / 2 + t / 2;
      const back = cz + d / 2 - t / 2;
      // Inside: a warmer, darker wall at the back and a pale ceiling, so the room reads as a
      // room through the glass rather than as more of the white outside. Every piece is inset
      // so no two boxes share a coplanar face (preventing Z-fighting from a distance).
      // Far darker than outdoors, as a room is by day: nothing here shades it from the low sun.
      const inside = [0x5d4f3d, 0x54493c, 0x5a5145, 0x4a433a][Math.floor(random() * 4)];
      const lightsOn = random() < 0.3;
      if (lightsOn) lit.push(new THREE.BoxGeometry(innerW, h - 2 * t - 0.02, t).translate(cx, y0 + h / 2, back).applyMatrix4(place));
      else box(cx, y0 + h / 2, back, innerW, h, t, inside);
      // Left and right side walls own the full depth and height.
      box(cx - w / 2 + t / 2, y0 + h / 2, cz, t, h, d, render);
      box(cx + w / 2 - t / 2, y0 + h / 2, cz, t, h, d, render);
      // Floor and ceiling sit strictly inside the four perimeter walls.
      box(cx, y0 + h - t / 2, cz, innerW, t, innerD, 0x7d776d);
      box(cx, y0 + t / 2, cz, innerW, t, innerD, 0x5e4630);
      // The insides of the side walls, in the room's own colour.
      box(cx - w / 2 + t + 0.015, y0 + h / 2, cz, 0.02, h - 2 * t - 0.02, innerD, inside);
      box(cx + w / 2 - t - 0.015, y0 + h / 2, cz, 0.02, h - 2 * t - 0.02, innerD, inside);
      // The front wall: under and over the glass, and interior piers between the panes
      // (the side walls already form the outer piers).
      if (sill > 0.05) box(cx, y0 + sill / 2, front, innerW, sill, t, render);
      box(cx, y0 + (head + h) / 2, front, innerW, h - head, t, render);
      const slot = innerW / count;
      const pier = Math.min(0.45, slot * 0.18);
      for (let i = 1; i < count; i++) box(cx - innerW / 2 + i * slot, y0 + (sill + head) / 2, front, pier, head - sill, t, render);
      for (let i = 0; i < count; i++) pane(cx - innerW / 2 + (i + 0.5) * slot, y0 + (sill + head) / 2, front - t / 2, slot - pier, head - sill);
      furnish(cx, y0 + t, front, back - t / 2, innerW, h - 2 * t, slot, pier, count, sill, head - t, lightsOn);
    };

    /**
     * What is in a room, its floor at `floor`: curtains drawn back at the windows, a sofa, a table and
     * chairs, a door and pictures on the back wall, and a lamp, glowing when the lights are on.
     */
    const furnish = (cx: number, floor: number, front: number, back: number, w: number, h: number,
      slot: number, pier: number, count: number, sill: number, head: number, lightsOn: boolean) => {
      const curtain = [0xd8cdbb, 0xb9c3c2, 0xc98f6a, 0xe6dfd2][Math.floor(detail() * 4)];
      const low = Math.max(0.03, sill - 0.25), drop = head + 0.08 - low;
      for (let i = 0; i < count; i++) for (const side of [-1, 1]) {
        if (detail() < 0.25) continue;
        // Gathered in folds: narrow strips, every other one set back; some drawn further across.
        const folds = 3 + Math.floor(detail() * 5);
        for (let fold = 0; fold < folds; fold++) {
          const at = cx - w / 2 + (i + 0.5) * slot + side * ((slot - pier) / 2 - 0.06 - fold * 0.11);
          box(at, floor + low + drop / 2, front + 0.22 + (fold % 2) * 0.05, 0.115, drop, 0.04, curtain);
        }
      }
      const end = detail() < 0.5 ? 1 : -1;
      const depth = back - front;
      // A sofa with a back and arms, facing across the room.
      const sofa = [0x5b6770, 0x8a5a44, 0x6e7560, 0xa89a86][Math.floor(detail() * 4)];
      const sx = cx - end * (w / 2 - 0.75), sz = front + depth * 0.58;
      box(sx, floor + 0.24, sz, 0.9, 0.44, 2, sofa);
      box(sx - end * 0.36, floor + 0.6, sz, 0.2, 0.5, 2, sofa);
      for (const arm of [-1, 1]) box(sx, floor + 0.38, sz + arm * 0.95, 0.9, 0.6, 0.16, sofa);
      // A table and chairs further in, with a lamp hung over it.
      const tx = cx + end * w * 0.2, tz = front + depth * 0.66;
      box(tx, floor + 0.74, tz, 1.7, 0.05, 0.9, 0x8a5f3c);
      for (const lx of [-0.75, 0.75]) for (const lz of [-0.36, 0.36]) box(tx + lx, floor + 0.36, tz + lz, 0.06, 0.72, 0.06, 0x6d4a2e);
      for (const at of [-0.45, 0.45]) {
        box(tx + at, floor + 0.45, tz - 0.62, 0.42, 0.05, 0.42, 0x33302c);
        box(tx + at, floor + 0.72, tz - 0.82, 0.42, 0.5, 0.05, 0x33302c);
      }
      box(tx, floor + h - 0.3, tz, 0.02, 0.6, 0.02, 0x2a2826);
      const shade = new THREE.CylinderGeometry(0.14, 0.3, 0.26, 12).translate(tx, floor + h - 0.72, tz).applyMatrix4(place);
      if (lightsOn) lamps.push(shade);
      else solids.push(tint(shade, 0xb8a888));
      // The back wall: a door, and a picture or two.
      const dx = cx - end * w * 0.12;
      box(dx, floor + 1.02, back - 0.03, 0.96, 2.04, 0.05, 0xb7ab99);
      box(dx, floor + 1, back - 0.06, 0.82, 1.94, 0.04, 0x8d7f6c);
      for (const at of [0.2, 0.38]) {
        if (detail() < 0.3) continue;
        const px = cx + end * w * at;
        box(px, floor + 1.55, back - 0.03, 0.9, 0.66, 0.04, 0x2c2723);
        box(px, floor + 1.55, back - 0.055, 0.78, 0.54, 0.03, [0x7fa3b0, 0xc98a4e, 0x8c9a6a, 0xd6c9ae][Math.floor(detail() * 4)]);
      }
    };

    // A plinth of stone running down into the sand, strictly below y = 0 so it never Z-fights
    // with the room floor or deck, and in front of it the deck.
    const front = -depth / 2;
    box(0, -1.605, 0, width + 0.6, 3.2, depth + 0.6, 0xb9ad9a);
    box(0, -1.605, front - 1.86, width + 1.4, 3.2, 3.1, 0x9b8a75);
    box(0, 0.1, front - 1.71, width + 1.6, 0.2, 3.4, 0x8a6a4c);
    for (let k = 0; k < 14; k++) box(0, 0.205, front - 0.2 - k * 0.235, width + 1.56, 0.012, 0.2, [0x9a7857, 0x8f6e4f, 0xa38262][k % 3]);
    // Bonded stones on the face of the deck's wall.
    for (let row = 0; row < 5; row++) for (let sx = -width / 2 - 0.4 + (row % 2) * 0.45; sx < width / 2 + 0.3; sx += 0.92) {
      box(sx, -0.24 - row * 0.4, front - 3.42, 0.84, 0.34, 0.05, [0xb7a68e, 0xa8957c, 0xc4b49c, 0x9c8a74][Math.floor(detail() * 4)]);
    }
    // Steps down off the deck, and boards laid over the sand towards the sea.
    const stepsX = (detail() - 0.5) * width * 0.4;
    const world = new THREE.Vector3();
    const sandAt = (lx: number, lz: number) => {
      world.set(lx, 0, lz).applyMatrix4(place);
      return beachGroundHeight(world.x, world.z) - floorY;
    };
    let stepZ = front - 3.55, stepY = 0.03;
    for (; stepY > sandAt(stepsX, stepZ) && stepZ > front - 9; stepZ -= 0.32, stepY -= 0.18) {
      box(stepsX, stepY - 0.6, stepZ, 2, 1.2, 0.33, 0xb39c80);
      box(stepsX, stepY, stepZ - 0.02, 2.08, 0.05, 0.36, 0xc7b297);
    }
    for (let k = 0; k < 16; k++, stepZ -= 0.42) {
      leaning(stepsX + (detail() - 0.5) * 0.1, sandAt(stepsX, stepZ) + 0.03, stepZ, 1.5, 0.05, 0.3, (detail() - 0.5) * 0.04, [0xa58868, 0x967a5c, 0xb59a78][k % 3]);
    }
    // Shrubs along the foot of the wall, either side of the steps, and up beside the house.
    const flowers = [0xd8487e, 0xe86a4a, 0xb35ac0, 0x5d8a3c, 0x4d7a36, 0x6b9444];
    for (let sx = -width / 2 - 0.9; sx <= width / 2 + 0.9; sx += 0.95 + detail() * 0.8) {
      if (Math.abs(sx - stepsX) < 1.5) continue;
      world.set(sx, 0, front - 3.95 - detail() * 0.5).applyMatrix4(place);
      shrubs.push({ x: world.x, z: world.z, size: 0.55 + detail() * 0.75, colour: flowers[Math.floor(detail() * flowers.length)] });
    }
    for (const side of [-1, 1]) for (let k = 0; k < 3; k++) {
      world.set(side * (width / 2 + 1.5 + detail() * 0.6), 0, front - 1.5 + k * 1.9).applyMatrix4(place);
      shrubs.push({ x: world.x, z: world.z, size: 0.9 + detail() * 0.9, colour: flowers[3 + Math.floor(detail() * 3)] });
    }

    room(0, 0, 0, width, 3.2, depth, Math.max(2, Math.floor(width / 2.4)), 0.2, 2.5);
    // Lamps on the wall either side.
    for (const side of [-1, 1]) lamps.push(new THREE.BoxGeometry(0.12, 0.22, 0.1).translate(side * (width / 2 - 0.1), 2.15, front - 0.07).applyMatrix4(place));
    const slates = [0x5d656c, 0x535b62, 0x666f76], tiles = [0xb5623f, 0xa65535, 0xc0704a], shingles = [0x7a6248, 0x6b543d, 0x876d50];
    if (style === "bungalow") {
      // A deep roof coming down over the deck on posts, and a chimney.
      hippedRoof(0, 3.12, -0.9, width + 2, depth + 3.6, 2.7, shingles);
      for (let k = 0; k <= 4; k++) box(-width / 2 - 0.4 + k * (width + 0.8) / 4, 1.66, front - 2.35, 0.16, 2.92, 0.16, trim);
      box(0, 3.05, front - 2.35, width + 1, 0.18, 0.18, trim);
      boards(0, 2.62, 3.1, front, width);
      box(width * 0.24, 5.3, depth * 0.12, 0.8, 2.2, 0.8, 0x9b8a75);
      const built = { place, width, depth, floorY, yaw, upperX: 0, upperFront: front, storeys: 1 };
      allHouses.push(built);
      return built;
    }
    // The floor slab, overhanging into a balcony, with a rail (sits cleanly above y = 3.20).
    box(0, 3.33, -0.6, width + 0.4, 0.25, depth + 1.2, trim);
    const railZ = front - 1.1;
    box(0, 4.38, railZ, width + 0.4, 0.06, 0.06, trim);
    if (style === "modern") {
      // A sheet of glass for a rail.
      glass.push(new THREE.PlaneGeometry(width + 0.3, 0.84).rotateY(Math.PI).translate(0, 3.92, railZ).applyMatrix4(place));
    } else {
      const gap = style === "clapboard" ? 0.24 : 0.4;
      for (let px = -width / 2; px <= width / 2 + 0.01; px += gap) box(px, 3.9, railZ, 0.045, 0.9, 0.045, style === "terracotta" ? 0x3d3732 : trim);
    }
    if (style !== "modern") for (const px of [-width / 2 + 0.1, -width / 6, width / 6, width / 2 - 0.1]) box(px, 1.7, front - 1.02, 0.18, 3.0, 0.18, trim);
    // The upper floor, set back and to one side (sits cleanly above balcony slab top at 3.455);
    // under a gable it is the house's full width.
    const upperWidth = style === "clapboard" ? width - 0.1 : width * (0.6 + random() * 0.2);
    const upperX = style === "clapboard" ? 0 : (random() < 0.5 ? -1 : 1) * (width - upperWidth) / 2;
    const upperDepth = depth * 0.75;
    const upperZ = depth / 2 - upperDepth / 2;
    const upperFront = upperZ - upperDepth / 2;
    room(upperX, 3.46, upperZ, upperWidth, 2.84, upperDepth, Math.max(2, Math.floor(upperWidth / 2.2)), 0.6, 2.45);
    if (style === "modern") {
      // Upright timber slats over the upper wall, a floating roof, and a pergola on the open side.
      for (let px = -upperWidth / 2 + 0.1; px < upperWidth / 2; px += 0.17) box(upperX + px, 3.75, upperFront - 0.03, 0.1, 0.56, 0.05, 0x94683f);
      box(upperX, 6.47, upperZ - 0.5, upperWidth + 1, 0.32, upperDepth + 1.9, trim);
      box(upperX, 6.66, upperZ - 0.5, upperWidth + 0.7, 0.06, upperDepth + 1.6, 0x6d6a66);
      const openWidth = width - upperWidth, openX = -Math.sign(upperX) * (width - openWidth) / 2;
      for (let k = 0; k < 7; k++) box(openX, 5.72, front + 0.3 + k * 0.6, openWidth - 0.1, 0.14, 0.08, 0x94683f);
      for (const pz of [front + 0.2, front + 4]) box(openX - Math.sign(upperX) * (openWidth / 2 - 0.12), 4.56, pz, 0.12, 2.2, 0.12, 0x94683f);
    } else if (style === "clapboard") {
      gableRoof(upperX, 6.3, upperZ, upperWidth, upperDepth, 2.5, slates);
      boards(0, 2.62, 3.15, front, width);
      boards(upperX, 3.6, 4.0, upperFront, upperWidth);
    } else {
      hippedRoof(upperX, 6.3, upperZ, upperWidth + 1.1, upperDepth + 1.1, 1.75, tiles);
      // A lower roof over the rest of the ground floor, and a chimney.
      const openWidth = width - upperWidth;
      box(-Math.sign(upperX) * (width - openWidth) / 2, 3.95, upperZ, openWidth, 1, 0.2, render);
      box(upperX + upperWidth * 0.25, 7.6, upperZ + 0.8, 0.7, 1.5, 0.7, render);
      box(upperX + upperWidth * 0.25, 8.4, upperZ + 0.8, 0.86, 0.14, 0.86, tiles[0]);
    }
    const built = { place, width, depth, floorY, yaw, upperX, upperFront, storeys: 2 };
    allHouses.push(built);
    return built;
  };

  // A front row along the dunes, a second row higher up behind, between them, and a third
  // further back, where the land starts to rise towards the mountain.
  // The rows run the length of the beach, out along the open side of the bay to the left.
  // Near the middle the houses turn a little towards it, as round a cove; further along they
  // face straight out to sea.
  const facing = (x: number, z: number, turn: number) =>
    Math.atan2(x, z) * turn * (1 - THREE.MathUtils.smoothstep(Math.abs(x), 100, 170));
  const frontRow: Built[] = [];
  for (let x = -285; x <= 125; x += 14 + random() * 3) {
    // A gap in the middle, which the wide shot looks out through.
    if (Math.abs(x) < 13) continue;
    const z = 31 + random() * 4;
    frontRow.push(house(x + (random() - 0.5) * 3, z, facing(x, z, 0.35)));
    yield "villas: house";
  }
  for (let x = -275; x <= 115; x += 16 + random() * 4) {
    const z = 50 + random() * 5;
    house(x, z, facing(x, z, 0.3));
    yield "villas: house";
  }
  for (let x = -250; x <= 100; x += 17 + random() * 5) {
    const z = 70 + random() * 6;
    house(x + (random() - 0.5) * 4, z, facing(x, z, 0.25));
    yield "villas: house";
  }

  const group = new THREE.Group();
  // Whether a point on the sand is on a house's plot, its deck included: nothing grows there.
  const plots = allHouses.map(built => ({ built, inverse: built.place.clone().invert() }));
  const local = new THREE.Vector3();
  group.userData.built = (x: number, z: number): boolean => plots.some(({ built, inverse }) => {
    local.set(x, built.floorY, z).applyMatrix4(inverse);
    return Math.abs(local.x) < built.width / 2 + 2.2 && local.z > -built.depth / 2 - 5.2 && local.z < built.depth / 2 + 0.6
      || Math.abs(local.x) < built.width * 0.2 + 1.2 && local.z > -built.depth / 2 - 13 && local.z < 0;
  });

  // People out to watch the juggler at the six front-row houses nearest the middle: in chairs
  // just inside the glass, in deck chairs on the decks (a couple on one), on the balconies and
  // in an upstairs room. Chairs face the sea; the people turn their heads to the juggler.
  const nearest = [...frontRow].sort((a, b) => Math.abs(a.place.elements[12]) - Math.abs(b.place.elements[12]));
  const juggler = new THREE.Vector3(0, 1.5, 0);
  /** Where someone sits, in the house's own space: [x, floor height, z]. */
  const spots = (built: Built): Record<"inside" | "deck" | "balcony" | "upstairs", [number, number, number]> => ({
    inside: [0.6, 0.2, -built.depth / 2 + 1.5],
    deck: [-1.2, 0.2, -built.depth / 2 - 1.8],
    // The balcony: the floor slab out in front of the upper floor, inside its rail.
    balcony: [-built.width / 4, 3.455, -built.depth / 2 - 0.55],
    upstairs: [built.upperX + 0.4, 3.66, built.upperFront + 1.4],
  });
  const seats: [number, keyof ReturnType<typeof spots>, number][] = [
    // [house, where, how far along from the spot]
    [0, "inside", 0], [1, "deck", 0], [1, "deck", 1.1], [2, "balcony", 0],
    [3, "upstairs", 0], [4, "deck", 0], [5, "inside", -1.5], [0, "balcony", 1.5],
  ];
  for (const [index, [which, where, along]] of seats.entries()) {
    // Upstairs and on the balconies, only where there is an upstairs.
    const upper = where === "balcony" || where === "upstairs";
    const built = nearest.filter(home => !upper || home.storeys > 1)[which];
    if (!built) continue;
    const [baseX, floor, seatZ] = spots(built)[where];
    const seatX = baseX + along;
    const wood = where === "inside" || where === "upstairs";
    const chair = (cx: number, cy: number, cz: number, w: number, h: number, d: number) =>
      solids.push(tint(new THREE.BoxGeometry(w, h, d).translate(cx, cy, cz).applyMatrix4(built.place), wood ? 0x6b4a33 : 0xe8e2d4));
    chair(seatX, floor + 0.4, seatZ + 0.05, 0.55, 0.08, 0.5);
    chair(seatX, floor + 0.7, seatZ + 0.3, 0.55, 0.6, 0.06);
    for (const [lx, lz] of [[-0.24, -0.18], [0.24, -0.18], [-0.24, 0.28], [0.24, 0.28]]) chair(seatX + lx, floor + 0.2, seatZ + lz, 0.04, 0.4, 0.04);
    const at = new THREE.Vector3(seatX, floor, seatZ).applyMatrix4(built.place);
    // A figure faces +z: turned round to face out of the house, towards the sea.
    addSeatedSpectator(group, at.x, at.y, at.z, built.yaw + Math.PI, 0.44, juggler, 3 + index * 2);
    yield "villas: spectator";
  }
  instanceStillPeople(group, true);

  yield "villas: people";
  const meshes = [
    new THREE.Mesh(yield* mergeInSteps(solids), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 })),
    // Clear glass: the rooms show through it, with the sky's light on its face.
    new THREE.Mesh(yield* mergeInSteps(glass), eveningGlass()),
    // The back walls of rooms with their lights on.
    new THREE.Mesh(yield* mergeInSteps(lit), new THREE.MeshStandardMaterial({ color: 0xf1e3cc, emissive: 0xffa35a, emissiveIntensity: 0.5, roughness: 0.9 })),
    new THREE.Mesh(yield* mergeInSteps(lamps), new THREE.MeshBasicMaterial({ color: 0xffd9a0 })),
  ];
  for (const part of [...solids, ...glass, ...lit, ...lamps]) part.dispose();
  for (const mesh of meshes) {
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  yield "villas: houses";
  // None in the gap the wide shot looks out through.
  const planted = shrubs.filter(({ x, z }) => Math.abs(x) > 9 || z > 44);
  // The shrubs: the dark inside and the leaves over it, as the headland's trees are.
  const crown = crownGeometry(4, detail, false);
  yield "villas: shrub";
  const turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  for (const [geometry, material] of [
    [crown.core, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })],
    [leafyLumps(crown.lumps, 26, detail), leafMaterial("broadleaf")],
  ] as const) {
    const mesh = new THREE.InstancedMesh(geometry, material, planted.length);
    planted.forEach(({ x, z, size, colour }, index) => {
      turn.setFromAxisAngle(up, index * 2.4);
      mesh.setMatrixAt(index, new THREE.Matrix4().compose(
        new THREE.Vector3(x, beachGroundHeight(x, z) - 0.12, z), turn, new THREE.Vector3(size, size * 1.15, size)));
      mesh.setColorAt(index, new THREE.Color(colour).multiplyScalar(0.42));
    });
    mesh.userData.skipAo = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}

/** The open sea's level, a little under the breakers so they can run down into it at their edges. */
const OPEN_SEA_LEVEL = SEA_LEVEL - 0.3;
/** The stretch of water the breakers fill: half its width, and how far out from the waterline. */
const BREAKER_HALF_WIDTH = 160;
const BREAKER_DEPTH = 70;

let cachedFoamTexture: THREE.CanvasTexture | undefined;

/**
 * Sea foam as an alpha map that tiles: a torn lace of strands round holes of every size, clotted
 * in places, so foam reads as foam rather than as a smooth white wash.
 */
function foamLaceTexture(): THREE.CanvasTexture {
  return cachedFoamTexture ?? finish(paintFoamLace());
}

/** Paints the foam in steps and keeps it, so a build that does this first finds it made. */
function* paintFoamLace(): Build<THREE.CanvasTexture> {
  if (cachedFoamTexture) return cachedFoamTexture;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  const random = seededRandom(20261125);
  /** Cells of uneven sizes that tile: how close a point is to the wall between two of them, 1 on it. */
  const cells = (across: number) => {
    const seeds = Array.from({ length: across * across }, () => [random(), random()]);
    return (x: number, y: number): number => {
      const cx = Math.floor(x * across), cy = Math.floor(y * across);
      let first = 9, second = 9;
      for (let ix = cx - 1; ix <= cx + 1; ix++) for (let iy = cy - 1; iy <= cy + 1; iy++) {
        const [sx, sy] = seeds[((iy + across) % across) * across + (ix + across) % across];
        const distance = Math.hypot(ix + sx - x * across, iy + sy - y * across);
        if (distance < first) { second = first; first = distance; } else if (distance < second) second = distance;
      }
      return Math.max(0, 1 - (second - first) * 1.7);
    };
  };
  const wide = cells(7), middling = cells(15), fine = cells(34);
  const image = context.createImageData(size, size);
  const turn = Math.PI * 2 / size;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (x === 0 && sliceUsed()) yield "foam: rows";
    // Pulled about by slow waves that also tile, so the holes are drawn out and torn, not round.
    const u = (x + 9 * Math.sin(y * turn * 2 + 1) + 5 * Math.sin((x + y) * turn * 3) + size) % size / size;
    const v = (y + 8 * Math.sin(x * turn * 2 + 2) + 4 * Math.sin((y - x) * turn * 4 + 1) + size) % size / size;
    const clotted = 0.5 + 0.5 * Math.sin(u * Math.PI * 4 + 2 * Math.sin(v * Math.PI * 2)) * Math.sin(v * Math.PI * 4 + 1);
    const lace = Math.max(wide(u, v) ** 2, middling(u, v) ** 2 * 0.8) * 0.75 + fine(u, v) * 0.25;
    const value = Math.min(255, 255 * (lace * (0.65 + clotted * 0.4) + clotted * 0.1));
    image.data.set([value, value, value, 255], (y * size + x) * 4);
  }
  context.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  cachedFoamTexture = texture;
  return texture;
}

/** Waves on the breakers' grid at once, with one to spare either side. */
const WAVES_AT_ONCE = Math.ceil(BREAKER_DEPTH / WAVELENGTH) + 4;

const glsl = (value: number): string => value.toFixed(6);

/**
 * The swells' shape, worked out on the graphics card: `seaAt` gives a point's height, how much low
 * sun shows through it and how much foam lies on it. The waves are counted from `seaTravel`'s first
 * one; `seaWaves` holds, for each, its size and where its wanderings along the beach start.
 */
const SEA_SHAPE = `
  uniform float seaTravel;
  uniform float seaChop;
  uniform vec4 seaWaves[${WAVES_AT_ONCE}];
  attribute vec2 rowEitherSide;

  float seaFadeOut(float value, float low, float high) { return 1.0 - smoothstep(low, high, value); }

  // How far out a wave starts to break at x, in metres: early in some places, late in others.
  float seaBreaksAt(vec4 wave, float x) {
    return 8.5 + 1.8 * wave.x + 2.6 * sin(x * 0.075 + wave.y) + 1.7 * sin(x * 0.19 + wave.z);
  }

  vec3 seaAt(float x, float offshore) {
    // Low out at sea, building towards the beach, then gone as they reach the sand.
    float envelope = (0.1 + 0.9 * seaFadeOut(offshore, 11.0, 46.0)) * smoothstep(0.4, 7.0, offshore);
    float steep = seaFadeOut(offshore, 9.0, 34.0);
    float edge = max(smoothstep(${glsl(BREAKER_DEPTH - 22)}, ${glsl(BREAKER_DEPTH - 4)}, offshore),
      smoothstep(${glsl(BREAKER_HALF_WIDTH - 40)}, ${glsl(BREAKER_HALF_WIDTH)}, abs(x)));
    // In waves, whole at each crest. The crests are not quite straight along the beach.
    float phase = offshore / ${glsl(WAVELENGTH)} + seaTravel + 0.056 * sin(x * 0.045) + 0.032 * sin(x * 0.11 + 1.3);
    float own = floor(phase + 0.5);
    vec4 wave = seaWaves[int(own)];
    // Metres seaward of the nearest crest: below 0 is the wave's front.
    float behind = (phase - own) * ${glsl(WAVELENGTH)};
    float breaksAt = seaBreaksAt(wave, x);
    float tall = (0.62 + 0.3 * wave.x) * (0.85 + 0.15 * sin(x * 0.09 + wave.w));
    float broken = smoothstep(0.0, 3.5, breaksAt - (offshore - behind));
    // Round out at sea; near the beach the front stands up steeply, with a long back.
    float width = behind < 0.0 ? 4.2 - 3.1 * steep : 4.2 - 1.4 * steep;
    float crest = exp(-(behind * behind) / (width * width));
    float y = ${glsl(SEA_LEVEL)} + envelope * tall * (1.0 - 0.5 * broken) * (crest - 0.18)
      + 0.022 * sin(6.283185 * offshore / 6.3 + x * 0.21 + seaChop);
    y = mix(y, ${glsl(OPEN_SEA_LEVEL)}, edge);
    // Low sun behind the wave shows green through the thin top of it, until it breaks.
    float glow = steep * steep * envelope * tall * crest * crest * (behind < 0.0 ? 1.0 : exp(-behind * 1.5)) * (1.0 - broken) * (1.0 - edge);
    float foam = 0.0;
    if (offshore < 18.0) {
      // White spills from the crest down the front as it breaks, and is left lying behind it.
      float spill = broken * (behind < 0.0 ? smoothstep(-0.5 - 1.5 * broken, -0.2, behind) : 1.0);
      float laidHere = smoothstep(0.0, 3.0, breaksAt - offshore);
      float trail = behind < 0.0 ? spill : max(spill * exp(-behind * 0.9), laidHere * 0.8 * exp(-behind / 8.0));
      // What the wave before left, on the water this one is running over.
      float older = behind < 0.0 ? smoothstep(0.0, 3.0, seaBreaksAt(seaWaves[int(own) - 1], x) - offshore)
        * 0.8 * exp(-(behind + ${glsl(WAVELENGTH)}) / 8.0) : 0.0;
      foam = max(trail, older) * smoothstep(-1.2, 0.6, offshore) * (1.0 - edge);
    }
    return vec3(y, glow, foam);
  }
`;

type SeaUniforms = Record<"seaTravel" | "seaChop", { value: number }> & { seaWaves: { value: THREE.Vector4[] } };

/** Shapes a grid lying `offshore` of the waterline as the swells, each point's normal taken from its neighbours. */
function seaShaping(shader: { vertexShader: string; uniforms: object }, uniforms: SeaUniforms, waterlineZ: number, columns: number): void {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>\n${SEA_SHAPE}`)
    .replace("#include <beginnormal_vertex>", `
        float seaX = position.x, seaOffshore = ${glsl(waterlineZ)} - position.z;
        vec3 sea = seaAt(seaX, seaOffshore);
        float seaLeft = max(seaX - ${glsl(BREAKER_HALF_WIDTH * 2 / columns)}, ${glsl(-BREAKER_HALF_WIDTH)});
        float seaRight = min(seaX + ${glsl(BREAKER_HALF_WIDTH * 2 / columns)}, ${glsl(BREAKER_HALF_WIDTH)});
        vec3 objectNormal = normalize(vec3(
          -(seaAt(seaRight, seaOffshore).x - seaAt(seaLeft, seaOffshore).x) / (seaRight - seaLeft), 1.0,
          -(seaAt(seaX, rowEitherSide.y).x - seaAt(seaX, rowEitherSide.x).x) / (rowEitherSide.x - rowEitherSide.y)));`)
    .replace("#include <begin_vertex>", "vec3 transformed = vec3(position.x, sea.x, position.z);");
}

/** Lays a second, broader set of ripples over the first, slantwise, so the sea does not show its tile. */
function rippleShading(shader: { fragmentShader: string }): void {
  const sample = "texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;";
  shader.fragmentShader = shader.fragmentShader.replace("#include <normal_fragment_maps>",
    THREE.ShaderChunk.normal_fragment_maps.replace(`vec3 mapN = ${sample}`, `vec3 mapN = ${sample}
        mapN.xy += (texture2D(normalMap, mat2(0.29, 0.07, -0.09, 0.23) * vNormalMapUv).xy * 2.0 - 1.0) * 1.3;`));
}

/**
 * Foam that breaks up as it thins: the vertex alpha is how much foam there is, and the lace decides
 * where it lies, from a solid white mass down to a few strands. Three sizes of lace hide the tile.
 */
function foamShading(shader: { fragmentShader: string }): void {
  shader.fragmentShader = shader.fragmentShader.replace("#include <alphamap_fragment>", `
        float foamAmount = diffuseColor.a;
        float foamLace = texture2D(alphaMap, vAlphaMapUv).g * 0.45
          + texture2D(alphaMap, mat2(0.41, 0.17, -0.19, 0.37) * vAlphaMapUv).g * 0.35
          + texture2D(alphaMap, mat2(0.11, -0.05, 0.06, 0.13) * vAlphaMapUv).g * 0.2;
        float foamCut = mix(0.72, 0.17, foamAmount);
        diffuseColor.a = smoothstep(foamCut, foamCut + 0.16, foamLace) * min(1.0, foamAmount * 2.5) * 0.96;
        // Thick foam is heaped, not flat: the hollows between its strands are in shade.
        vec3 foamShade = mix(vec3(0.5, 0.56, 0.72), vec3(1.0), smoothstep(0.2, 0.5, foamLace));
        diffuseColor.rgb *= foamShade;`)
    .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        totalEmissiveRadiance *= foamShade;`);
}

/**
 * The swells coming in and breaking: a grid of water near the beach, shaped by the graphics card
 * (see SEA_SHAPE), so a frame costs the processor only where the waves have got to. Far
 * out the swells are low and round; nearer in they rise and their fronts steepen, with the low sun
 * showing green through the crest. Each then breaks at a different distance along its length, spills
 * down its front and rolls in as a lower, white bore, leaving foam behind it that thins to lace.
 * At its far edge and its ends the grid runs down into the calm open sea. A second, transparent
 * layer over it carries the foam.
 */
function createBreakers(seaMaterial: THREE.MeshStandardMaterial, waterlineZ: number): { group: THREE.Group; update: (seconds: number) => void } {
  const columns = 140, rows = 124;
  /** Rows of the grid in the surf, where the waves are steep, and how far out that runs. */
  const surfRows = 86, surfEnd = 23, shoreEnd = -3;
  const across = columns + 1;
  const geometry = new THREE.PlaneGeometry(BREAKER_HALF_WIDTH * 2, BREAKER_DEPTH, columns, rows);
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const uv = geometry.getAttribute("uv");
  const count = position.count;
  // Row 0 is the furthest out.
  const rowOffshore = Float32Array.from({ length: rows + 1 }, (_, r) => {
    const fromShore = rows - r;
    return fromShore <= surfRows ? shoreEnd + (surfEnd - shoreEnd) * fromShore / surfRows
      : surfEnd + (BREAKER_DEPTH + shoreEnd - surfEnd) * (fromShore - surfRows) / (rows - surfRows);
  });
  // How far out the rows either side of each point are, for its slope.
  const rowEitherSide = new THREE.BufferAttribute(new Float32Array(count * 2), 2);
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / across), offshore = rowOffshore[row];
    position.setXYZ(i, position.getX(i), SEA_LEVEL, waterlineZ - offshore);
    uv.setY(i, (offshore - shoreEnd) / BREAKER_DEPTH);
    rowEitherSide.setXY(i, rowOffshore[Math.max(0, row - 1)], rowOffshore[Math.min(rows, row + 1)]);
  }
  geometry.setAttribute("rowEitherSide", rowEitherSide);
  const uniforms: SeaUniforms = {
    seaTravel: { value: 0 },
    seaChop: { value: 0 },
    seaWaves: { value: Array.from({ length: WAVES_AT_ONCE }, () => new THREE.Vector4()) },
  };

  const material = seaMaterial.clone();
  material.onBeforeCompile = shader => {
    rippleShading(shader);
    seaShaping(shader, uniforms, waterlineZ, columns);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vGlow;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvGlow = sea.y;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vGlow;")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(0.16, 0.25, 0.17) * vGlow;");
  };
  material.customProgramCacheKey = () => "breakers";
  const water = new THREE.Mesh(geometry, material);
  water.receiveShadow = true;
  water.frustumCulled = false;

  // The foam layer shares the water's shape, with its own see-through white.
  const foamGeometry = new THREE.BufferGeometry();
  for (const name of ["position", "normal", "uv", "rowEitherSide"]) foamGeometry.setAttribute(name, geometry.getAttribute(name));
  // The lace, about four metres to a tile, drifting in with the waves.
  const lace = foamLaceTexture().clone();
  lace.repeat.set(BREAKER_HALF_WIDTH * 2 / 4, BREAKER_DEPTH / 4);
  foamGeometry.setIndex(geometry.getIndex());
  // White throughout: its alpha, how much foam there is, comes from the waves.
  foamGeometry.setAttribute("color", new THREE.BufferAttribute(new Uint8Array(count * 4).fill(255), 4, true));
  // Foam scatters light every way, so it stays bright even with the sun this low: a little glow of
  // its own, warm like the sunset, keeps it white rather than grey.
  const foamMaterial = new THREE.MeshStandardMaterial({
    color: 0xfff4ea,
    emissive: 0x9a8075,
    roughness: 0.85,
    vertexColors: true,
    alphaMap: lace,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
  });
  foamMaterial.onBeforeCompile = shader => {
    foamShading(shader);
    seaShaping(shader, uniforms, waterlineZ, columns);
    shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\nvColor.a = sea.z;");
  };
  foamMaterial.customProgramCacheKey = () => "breaker-foam";
  const foam = new THREE.Mesh(foamGeometry, foamMaterial);
  foam.position.y = 0.012;
  foam.frustumCulled = false;

  const turn = Math.PI * 2;
  const update = (seconds: number): void => {
    lace.offset.set(seconds * 0.01, -seconds * 0.05);
    const travel = seconds / WAVE_PERIOD;
    // Counted from the first wave in sight, and the angles within one turn, so the numbers stay
    // small enough for the graphics card however long the scene has run.
    const firstWave = Math.floor(travel) - 2;
    uniforms.seaTravel.value = travel - firstWave;
    uniforms.seaChop.value = (turn * seconds / 4.1) % turn;
    uniforms.seaWaves.value.forEach((wave, index) => {
      const number = firstWave + index;
      wave.set(waveSize(number), (number * 2.1) % turn, (number * 4.7) % turn, (number * 1.3) % turn);
    });
  };
  update(0);
  const group = new THREE.Group();
  group.add(water, foam);
  return { group, update };
}

/**
 * The swash: after each wave breaks, a thin sheet of water runs up the sand with a line of
 * foam at its front, slows, and drains back down, uncovering the sand for a moment before the
 * next one. Each wave reaches a different distance up the beach, and the front wanders along
 * its length rather than running dead straight. Both are strips laid on the shelving sand.
 */
function createSwash(
  waterlineZ: number,
  onShelf: (z: number, lift: number) => number,
): { group: THREE.Group; update: (seconds: number) => void } {
  const columns = 240;
  const halfWidth = 150;
  /** A strip of `rows` lines across the beach, each point with a colour whose alpha the update sets. */
  const strip = (rows: number) => {
    const positions = new Float32Array((columns + 1) * rows * 3);
    const colours = new Float32Array((columns + 1) * rows * 4).fill(1);
    const indices: number[] = [];
    for (let row = 0; row < rows - 1; row++) {
      for (let column = 0; column < columns; column++) {
        const a = row * (columns + 1) + column, b = a + columns + 1;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const geometry = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
    const colour = new THREE.BufferAttribute(colours, 4).setUsage(THREE.DynamicDrawUsage);
    const uv = new THREE.BufferAttribute(new Float32Array((columns + 1) * rows * 2), 2).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("position", position);
    geometry.setAttribute("color", colour);
    geometry.setAttribute("uv", uv);
    geometry.setIndex(indices);
    // The shelf is one even slope, so every point faces the same way however far up it is.
    const shelfNormal = new THREE.Vector3(0, 1, -0.035).normalize();
    const normals = new Float32Array((columns + 1) * rows * 3);
    for (let i = 0; i < normals.length; i += 3) normals.set([shelfNormal.x, shelfNormal.y, shelfNormal.z], i);
    geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    return { geometry, position, colour, uv };
  };
  const sheet = strip(3);
  const front = strip(4);
  const sheetMesh = new THREE.Mesh(sheet.geometry, new THREE.MeshStandardMaterial({
    color: 0x7b98a6, roughness: 0.05, metalness: 0.5, vertexColors: true, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  }));
  const frontMesh = new THREE.Mesh(front.geometry, new THREE.MeshStandardMaterial({
    color: 0xfff3e8, emissive: 0x9a8075, roughness: 0.85, vertexColors: true, transparent: true, depthWrite: false,
    alphaMap: foamLaceTexture(),
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
  }));
  frontMesh.material.onBeforeCompile = foamShading;
  for (const mesh of [sheetMesh, frontMesh]) {
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
  }

  const place = (target: { position: THREE.BufferAttribute; colour: THREE.BufferAttribute; uv: THREE.BufferAttribute },
    row: number, column: number, x: number, z: number, alpha: number, lift: number) => {
    const i = row * (columns + 1) + column;
    target.position.setXYZ(i, x, onShelf(z, lift), z);
    target.colour.setW(i, alpha);
    // The lace lies on the sand, three metres to a tile, rather than stretching with the water.
    target.uv.setXY(i, x / 3, z / 3);
  };

  const update = (seconds: number): void => {
    // The wave running up the beach now (see swashRun, which the shorebirds follow too).
    const { froth } = swashRun(seconds);
    for (let column = 0; column <= columns; column++) {
      const x = -halfWidth + (column / columns) * halfWidth * 2;
      const edge = waterlineZ + swashEdge(x, seconds);
      place(sheet, 0, column, x, waterlineZ - 1.5, 0.7, 0.01);
      place(sheet, 1, column, x, edge - 0.4, 0.5, 0.012);
      place(sheet, 2, column, x, edge, 0, 0.012);
      place(front, 0, column, x, edge - 1.1, 0, 0.016);
      place(front, 1, column, x, edge - 0.35, 0.75 * froth, 0.016);
      place(front, 2, column, x, edge - 0.05, 0.95 * froth, 0.016);
      place(front, 3, column, x, edge + 0.08, 0, 0.016);
    }
    for (const target of [sheet, front]) {
      target.position.needsUpdate = true;
      target.colour.needsUpdate = true;
      target.uv.needsUpdate = true;
    }
  };
  update(0);
  const group = new THREE.Group();
  group.add(sheetMesh, frontMesh);
  return { group, update };
}

/**
 * One palm: a trunk that flares at its foot, ringed with the scars of old fronds and leaning
 * as it rises; a cluster of coconuts under the crown; and a crown of fronds, green going
 * yellower to the tips, with a couple of dead brown ones hanging down against the trunk.
 */
function buildPalm(x: number, y: number, z: number, random: () => number,
  trunks: THREE.BufferGeometry[], fronds: THREE.BufferGeometry[], coconuts: THREE.BufferGeometry[]): void {
  const height = 5.5 + random() * 3;
  const lean = new THREE.Vector2((random() - 0.5) * 2.4, (random() - 0.5) * 2.4);
  const rings = Math.round(height / 0.15);
  const trunk = new THREE.CylinderGeometry(0.1, 0.17, height, 10, rings, true);
  trunk.translate(0, height / 2, 0);
  const trunkPosition = trunk.getAttribute("position");
  const trunkColours = new Float32Array(trunkPosition.count * 3);
  for (let i = 0; i < trunkPosition.count; i++) {
    const t = trunkPosition.getY(i) / height;
    // Every other ring of vertices stands proud, so the trunk reads as stacked frond scars,
    // and the foot flares out into the sand.
    const ring = Math.round(t * rings);
    const ridge = ring % 2 === 0 ? 1.06 : 0.96;
    const flare = 1 + 0.7 * (1 - THREE.MathUtils.smoothstep(t, 0, 0.1));
    trunkPosition.setX(i, trunkPosition.getX(i) * ridge * flare + lean.x * t * t);
    trunkPosition.setZ(i, trunkPosition.getZ(i) * ridge * flare + lean.y * t * t);
    const shade = (ring % 2 === 0 ? 1 : 0.74) * (0.85 + 0.25 * t);
    trunkColours[i * 3] = 0.42 * shade;
    trunkColours[i * 3 + 1] = 0.35 * shade;
    trunkColours[i * 3 + 2] = 0.27 * shade;
  }
  trunk.setAttribute("color", new THREE.BufferAttribute(trunkColours, 3));
  trunk.translate(x, y, z);
  trunk.computeVertexNormals();
  trunks.push(trunk);

  const crown = new THREE.Vector3(x + lean.x, y + height - 0.05, z + lean.y);
  for (let c = 0, nuts = 3 + Math.floor(random() * 3); c < nuts; c++) {
    const angle = c / nuts * Math.PI * 2 + random();
    const nut = new THREE.SphereGeometry(0.085 + random() * 0.02, 10, 8);
    nut.scale(1, 1.15, 1);
    nut.translate(crown.x + Math.cos(angle) * 0.14, crown.y - 0.16 - random() * 0.08, crown.z + Math.sin(angle) * 0.14);
    coconuts.push(nut);
  }

  const living = 11 + Math.floor(random() * 4);
  const dead = 2;
  for (let f = 0; f < living + dead; f++) {
    const isDead = f >= living;
    const length = isDead ? 1.8 + random() * 0.6 : 2.6 + random() * 1.1;
    const frond = new THREE.PlaneGeometry(0.8, length, 2, 7);
    frond.translate(0, length / 2, 0);
    // A dead frond hangs almost straight down the trunk; a living one rises before it droops.
    const lift = isDead ? -0.85 - random() * 0.1 : 0.15 + random() * 0.75;
    const tint = 0.85 + random() * 0.25;
    const frondPosition = frond.getAttribute("position");
    const frondColours = new Float32Array(frondPosition.count * 3);
    for (let i = 0; i < frondPosition.count; i++) {
      const t = frondPosition.getY(i) / length;
      // Widest a third of the way out and tapering to the tip; folded along the rib; rising
      // from the crown and then drooping under its own weight.
      const taper = Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.88)) * (1 - t * 0.35) * (isDead ? 0.6 : 1);
      const across = frondPosition.getX(i) * taper;
      const out = t * length;
      frondPosition.setXYZ(
        i,
        across,
        out * lift - (isDead ? 0 : out * out * 0.2) - Math.abs(across) * 0.45,
        out * Math.sqrt(Math.max(0.05, 1 - lift * lift * 0.5)),
      );
      const colour = isDead
        ? [0.44, 0.33, 0.19]
        : [0.15 + 0.17 * t, 0.25 + 0.15 * t, 0.09 + 0.05 * t];
      frondColours[i * 3] = colour[0] * tint;
      frondColours[i * 3 + 1] = colour[1] * tint;
      frondColours[i * 3 + 2] = colour[2] * tint;
    }
    frond.setAttribute("color", new THREE.BufferAttribute(frondColours, 3));
    frond.rotateY(f / (living + dead) * Math.PI * 2 + random() * 0.4);
    frond.translate(crown.x, crown.y, crown.z);
    frond.computeVertexNormals();
    fronds.push(frond);
  }
}

/** How a disc in the sky is drawn: its size, its colours from middle to rim, its halo and its brightness. */
type SkyDiscLook = {
  /** Its radius, in degrees of sky. */
  degrees: number;
  /** The disc from its middle out to its rim, as [position 0 to 1, CSS colour]. */
  body: readonly (readonly [number, string])[];
  /** The glow round it, from the rim out to the edge of the picture. */
  halo: readonly (readonly [number, string])[];
  /** Darker patches on its face, as [x, y, radius] in fractions of its radius from the middle. */
  marks?: readonly (readonly [number, number, number])[];
  /** Brighter than white, so the tone mapping leaves it glowing. */
  brightness: readonly [number, number, number];
};

/**
 * The setting sun: a small round disc with a soft orange rim and a faint halo, about 2.4
 * degrees across, larger than the real sun, as a film's low sun looks.
 */
const SUN_DISC: SkyDiscLook = {
  degrees: 1.2,
  body: [[0, "rgba(255,250,236,1)"], [0.7, "rgba(255,226,170,1)"], [0.92, "rgba(255,170,96,1)"], [1, "rgba(255,150,80,0)"]],
  halo: [[0, "rgba(255,170,90,0.45)"], [0.35, "rgba(255,140,70,0.12)"], [1, "rgba(255,120,60,0)"]],
  brightness: [2.6, 2.3, 2.0],
};

/** A full moon rising in the dusk: pale, cool, with its darker seas, and a thin halo. */
const MOON_DISC: SkyDiscLook = {
  degrees: 0.9,
  body: [[0, "rgba(246,246,240,1)"], [0.85, "rgba(226,228,226,1)"], [1, "rgba(210,214,220,0)"]],
  halo: [[0, "rgba(200,214,240,0.22)"], [0.3, "rgba(180,196,230,0.06)"], [1, "rgba(160,180,220,0)"]],
  marks: [[-0.25, -0.2, 0.32], [0.18, -0.32, 0.22], [0.12, 0.2, 0.28], [-0.35, 0.3, 0.16]],
  brightness: [1.5, 1.55, 1.7],
};

/** How far off a disc in the sky is drawn, in metres: well inside the camera's far plane. */
const SUN_DISTANCE = 200;

/**
 * A sun or moon as a round disc hanging in the sky, drawn brighter than white so the tone
 * mapping turns its middle hot and its rim to colour. It keeps the same direction from the
 * camera wherever the camera goes, as the real one does, so it never slides against the
 * painted sky behind it.
 */
function createSkyDisc(direction: THREE.Vector3, look: SkyDiscLook): THREE.Mesh {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  // The disc fills the middle third of the picture; the halo fades out to its edge.
  const centre = size / 2;
  const disc = size / 6;
  const halo = context.createRadialGradient(centre, centre, disc * 0.9, centre, centre, centre);
  for (const [at, colour] of look.halo) halo.addColorStop(at, colour);
  context.fillStyle = halo;
  context.fillRect(0, 0, size, size);
  const body = context.createRadialGradient(centre, centre, 0, centre, centre, disc);
  for (const [at, colour] of look.body) body.addColorStop(at, colour);
  context.fillStyle = body;
  context.beginPath();
  context.arc(centre, centre, disc, 0, Math.PI * 2);
  context.fill();
  for (const [x, y, radius] of look.marks ?? []) {
    const mark = context.createRadialGradient(centre + x * disc, centre + y * disc, 0, centre + x * disc, centre + y * disc, radius * disc);
    mark.addColorStop(0, "rgba(150,154,160,0.55)");
    mark.addColorStop(1, "rgba(150,154,160,0)");
    context.fillStyle = mark;
    context.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  const discRadius = SUN_DISTANCE * Math.tan(THREE.MathUtils.degToRad(look.degrees));
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, fog: false });
  material.color.setRGB(...look.brightness);
  const sun = new THREE.Mesh(new THREE.PlaneGeometry(discRadius * 6, discRadius * 6), material);
  sun.frustumCulled = false;
  sun.castShadow = false;
  sun.receiveShadow = false;
  sun.onBeforeRender = (_renderer, _scene, camera) => {
    sun.position.copy(camera.position).addScaledVector(direction, SUN_DISTANCE);
    sun.quaternion.copy(camera.quaternion);
    sun.updateMatrixWorld();
  };
  return sun;
}

/** Marram grass on the dunes behind the camera and out among the palms. */
function* createDuneGrass(random: () => number, built: (x: number, z: number) => boolean): Build<THREE.InstancedMesh> {
  return yield* createGrassTufts(random, {
    count: 620,
    colour: 0x9a9258,
    groundAt: beachGroundHeight,
    place: () => {
      // In drifts up on the dunes, thinning out to nothing on the open sand.
      const x = (random() - 0.5) * 84;
      const z = 8 + random() * 30;
      if (fbm(x * 0.14, z * 0.14, 71) + (z - 24) * 0.012 < 0.52) return undefined;
      // Off the sand the juggler's own long shadow falls on.
      if (z < 21 && Math.abs(x - z * 0.51) < 2.5) return undefined;
      // Clear of the open sand round the juggler, the view out to sea and the wet shore, and
      // never growing up through a house.
      return (Math.abs(x) < 7 && z < 10) || built(x, z) ? undefined : [x, z];
    },
  });
}

/**
 * Tufts of long grass: one tuft of bent blades, drawn many times at the places `place` picks
 * (undefined to try again), on the ground `groundAt` gives.
 */
function* createGrassTufts(random: () => number, options: {
  count: number;
  colour: number;
  groundAt: (x: number, z: number) => number;
  place: () => [number, number] | undefined;
  heightScaleAt?: (x: number, z: number) => number;
  /** Lit as the level ground is and casting no shadow, so the tufts are part of a green lawn. */
  lawn?: boolean;
}): Build<THREE.InstancedMesh> {
  const blades: THREE.BufferGeometry[] = [];
  for (let b = 0; b < 9; b++) {
    const height = 0.45 + random() * 0.4;
    const blade = new THREE.PlaneGeometry(0.035, height, 1, 4);
    blade.translate(0, height / 2, 0);
    const lean = 0.15 + random() * 0.3;
    const position = blade.getAttribute("position");
    for (let i = 0; i < position.count; i++) {
      const t = position.getY(i) / height;
      // Narrowing to a point, and bending outwards more towards the tip.
      position.setX(i, position.getX(i) * (1 - t));
      position.setZ(i, lean * t * t * height);
    }
    blade.rotateY(b / 9 * Math.PI * 2 + random() * 0.5);
    blade.computeVertexNormals();
    if (options.lawn) {
      const normal = blade.getAttribute("normal");
      for (let i = 0; i < normal.count; i++) normal.setXYZ(i, 0, 1, 0);
    }
    blades.push(blade);
  }
  const tuft = mergeGeometries(blades);
  for (const blade of blades) blade.dispose();

  const places: THREE.Matrix4[] = [];
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (let attempt = 0; attempt < options.count * 12 && places.length < options.count; attempt++) {
    if (attempt % 64 === 63 && sliceUsed()) yield "tufts: placing";
    const spot = options.place();
    if (!spot) continue;
    const [x, z] = spot;
    const scale = 0.7 + random() * 0.7;
    const heightScale = options.heightScaleAt ? options.heightScaleAt(x, z) : 1;
    places.push(new THREE.Matrix4().compose(
      new THREE.Vector3(x, options.groundAt(x, z) - 0.03, z),
      turn.setFromAxisAngle(up, random() * Math.PI * 2),
      new THREE.Vector3(scale, scale * heightScale, scale),
    ));
  }
  const material = new THREE.MeshStandardMaterial({ color: options.colour, roughness: 0.9, side: THREE.DoubleSide });
  if (options.lawn) {
    // A blade seen from behind is still lit from above.
    material.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace("#include <normal_fragment_begin>",
        "#include <normal_fragment_begin>\nnormal = normalize(vNormal);");
    };
  }
  const grass = new THREE.InstancedMesh(tuft, material, places.length);
  places.forEach((matrix, index) => grass.setMatrixAt(index, matrix));
  grass.computeBoundingSphere();
  grass.castShadow = !options.lawn;
  grass.receiveShadow = true;
  return grass;
}

/**
 * A strip's opacity across its height, as an alpha map: `stops` are [position, opacity] from
 * the strip's far edge (0, the top of the plane as built) to its near edge (1).
 */
function fadeTexture(stops: readonly (readonly [number, number])[]): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 64;
  const context = canvas.getContext("2d")!;
  const gradient = context.createLinearGradient(0, 0, 0, canvas.height);
  for (const [at, opacity] of stops) {
    const level = Math.round(opacity * 255);
    gradient.addColorStop(at, `rgb(${level},${level},${level})`);
  }
  context.fillStyle = gradient;
  context.fillRect(0, 0, canvas.width, canvas.height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  return texture;
}

let cachedForestCanopyCanvas: HTMLCanvasElement | undefined;

/**
 * A forest canopy seen from across a bay, as a tiling picture of brightness only (the land's
 * colours give the greens): tree crowns packed edge to edge, each lit on its sunward side and
 * shading off, with dark gaps between, and here and there a taller crown or a gap.
 */
function forestCanopyCanvas(): HTMLCanvasElement {
  if (!cachedForestCanopyCanvas) finish(paintForestCanopy());
  return cachedForestCanopyCanvas!;
}

/** Paints `forestCanopyCanvas` in steps of a few hundred crowns (see buildSteps.ts). */
function* paintForestCanopy(): Build<void> {
  if (cachedForestCanopyCanvas) return;
  const size = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", READ_BACK)!;
  const random = seededRandom(20261123);
  context.fillStyle = "rgb(46, 46, 46)";
  context.fillRect(0, 0, size, size);
  const crowns: [number, number, number, number][] = [];
  for (let i = 0; i < 2600; i++) {
    const radius = 14 + random() * 26 + (random() < 0.06 ? 18 : 0);
    crowns.push([random() * size, random() * size, radius, 0.75 + random() * 0.4]);
  }
  // From the back of the picture forward, so nearer crowns overlap those behind.
  crowns.sort((a, b) => a[1] - b[1]);
  for (const [index, [x, y, radius, light]] of crowns.entries()) {
    if (painted(canvas, index, 32)) yield "canopy: crowns";
    // Drawn again across each edge it crosses, so the picture tiles without a seam.
    for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) {
      const cx = x + dx, cy = y + dy;
      if (cx + radius < 0 || cx - radius > size || cy + radius < 0 || cy - radius > size) continue;
      const shine = context.createRadialGradient(cx - radius * 0.35, cy - radius * 0.4, radius * 0.1, cx, cy, radius);
      const top = Math.round(Math.min(255, 215 * light)), middle = Math.round(150 * light), edge = Math.round(70 * light);
      shine.addColorStop(0, `rgb(${top}, ${top}, ${top})`);
      shine.addColorStop(0.55, `rgb(${middle}, ${middle}, ${middle})`);
      shine.addColorStop(1, `rgba(${edge}, ${edge}, ${edge}, 0.9)`);
      context.fillStyle = shine;
      context.beginPath();
      // A little lumpy, not a perfect disc.
      for (let k = 0; k <= 10; k++) {
        const angle = (k / 10) * Math.PI * 2;
        const r = radius * (0.85 + 0.15 * Math.sin(angle * 3 + x));
        if (k === 0) context.moveTo(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
        else context.lineTo(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
      }
      context.fill();
    }
  }
  paintNow(canvas);
  yield "canopy: painted";
  cachedForestCanopyCanvas = canvas;
}

let cachedSandCanvas: HTMLCanvasElement | undefined;

/** Dry sand: pale grains with the odd dark speck and fleck of shell. */
const SAND_NORMAL_STRENGTH = 3;

function sandCanvas(): HTMLCanvasElement {
  if (cachedSandCanvas) return cachedSandCanvas;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", READ_BACK)!;
  const random = seededRandom(20261117);
  const image = context.createImageData(size, size);
  for (let i = 0; i < image.data.length; i += 4) {
    const speck = random();
    const grain = speck < 0.02 ? 0.72 : speck > 0.996 ? 1.12 : 0.92 + random() * 0.14;
    image.data[i] = Math.min(255, 216 * grain);
    image.data[i + 1] = Math.min(255, 188 * grain);
    image.data[i + 2] = Math.min(255, 144 * grain);
    image.data[i + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  cachedSandCanvas = canvas;
  return canvas;
}

let cachedWaterCanvas: HTMLCanvasElement | undefined;

/** The sea's ripples as a height picture that tiles: a few crossing swells, bright at the crests. */
const WATER_NORMAL_STRENGTH = 5;

function waterCanvas(): HTMLCanvasElement {
  return cachedWaterCanvas ?? finish(paintWater());
}

/** Paints it in steps (see buildSteps.ts), for a build to do ahead. */
function* paintWater(): Build<HTMLCanvasElement> {
  if (cachedWaterCanvas) return cachedWaterCanvas;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", READ_BACK)!;
  const image = context.createImageData(size, size);
  const turn = Math.PI * 2 / size;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (x === 0 && sliceUsed()) yield "water: rows";
    // Whole numbers of waves across the tile, so its edges meet.
    const height = Math.sin((x * 2 + y * 5) * turn) * 0.2 + Math.sin((x * -3 + y * 7) * turn + 1.7) * 0.18 +
      Math.sin((x * 5 + y * 9) * turn + 0.6) * 0.14 + Math.sin((x * -8 + y * 6) * turn + 2.9) * 0.12 +
      Math.sin((x * 1 + y * 13) * turn + 4.1) * 0.1 + Math.sin((x * -11 + y * 12) * turn + 5.2) * 0.09 +
      Math.sin((x * 14 + y * 17) * turn + 0.9) * 0.07 + Math.sin((x * -19 + y * 15) * turn + 3.3) * 0.06;
    const level = Math.round((0.5 + height * 0.5) * 255);
    const i = (y * size + x) * 4;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = level;
    image.data[i + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  cachedWaterCanvas = canvas;
  return canvas;
}

/** The roof's deck, in metres (the juggler stands at its middle), and how far below the street is. */
const ROOF = { width: 18, depth: 16, parapet: 1.05, drop: 60 };

/**
 * A city rooftop in the blue hour, laid out as a garden bar: a timber deck inside a low parapet,
 * with a bar, sofas, a fire and planting round its edges (see rooftopProps.ts) and people sitting
 * watching. All round it the city: towers with their windows coming on, a few with water tanks,
 * fading into the haze under a sky with the last orange where the sun went down behind the juggler.
 */
function* createRooftop(anisotropy: number): Build<THREE.Group> {
  const group = new THREE.Group();
  const halfW = ROOF.width / 2, halfD = ROOF.depth / 2;

  // The deck.
  yield* buildNormalCanvas(deckingCanvas(), 2);
  const decking = makeTiledTextures(deckingCanvas(), anisotropy, [ROOF.width / 2.4, ROOF.depth / 2.4], THREE.RepeatWrapping, 2);
  const deck = new THREE.Mesh(
    new THREE.BoxGeometry(ROOF.width, 0.4, ROOF.depth),
    new THREE.MeshStandardMaterial({
      map: decking.map,
      normalMap: decking.normalMap,
      normalScale: new THREE.Vector2(0.4, 0.4),
      roughness: 0.9,
    }),
  );
  deck.position.y = -0.2;
  deck.receiveShadow = true;
  group.add(deck);

  // Everything that stands on it, and people on the sofas and at the bar and the tables.
  yield "rooftop: deck";
  const props = yield* createRooftopProps(ROOF);
  group.add(props.group);
  const lampLight = new THREE.PointLight(0xffc98a, 14, 9, 2);
  lampLight.position.set(6.5, 2.3, -4.2);
  group.add(lampLight);
  const guests = new THREE.Group();
  const juggler = new THREE.Vector3(0, 1.6, 0);
  for (const [index, [x, z, seat]] of ROOFTOP_SEATS.entries()) {
    addSeatedSpectator(guests, x, 0, z, Math.atan2(-x, -z), seat, juggler, index * 5 + 1);
    yield "rooftop: guest";
  }
  instanceStillPeople(guests, true);
  group.add(guests);

  // The city: a stretch of Manhattan, its streets 60 m below (see createCity). Our own
  // building stands on a block's street front, the deck on its roof.
  const city = yield* createCity(anisotropy, -ROOF.drop, { width: ROOF.width + 0.6, depth: ROOF.depth + 0.6, top: -0.4 });
  group.add(city.group);
  yield "rooftop: streets";
  const skyline = createDuskSkyline(-ROOF.drop);
  group.add(skyline.group);
  yield "rooftop: city";

  // The moon rising in the east, behind the camera's Front view and over the juggler in Back.
  group.add(createSkyDisc(new THREE.Vector3(2.5, 2.2, 9).normalize(), MOON_DISC));

  // An airliner crossing the sky far off, now and then: a dark shape against the dusk, flying
  // along +x, with its red and green lights on the wingtips and a white strobe under its
  // belly, unhazed, as aircraft lights are at dusk.
  const plane = new THREE.Group();
  plane.add(airlinerGeometry());
  const navLight = (colour: number, x: number, y: number, z: number): THREE.Mesh => {
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.7, 8, 6), new THREE.MeshBasicMaterial({ color: colour, fog: false }));
    bulb.position.set(x, y, z);
    plane.add(bulb);
    return bulb;
  };
  // Flying +x, its left wing is towards -z: red on the left wingtip, green on the right, a
  // white strobe on the tail, and a red beacon on top that flashes with it.
  navLight(0xff3030, -8.6, -0.2, -17.4);
  navLight(0x30ff70, -8.6, -0.2, 17.4);
  const strobe = navLight(0xffffff, -21.6, 1.2, 0);
  const beacon = navLight(0xff2020, -1, 2.15, 0);
  // A regional jet's size, so it reads as far off rather than close overhead.
  plane.scale.setScalar(0.6);
  plane.visible = false;
  group.add(plane);
  const flyPlane = (seconds: number) => {
    // Across in 28 seconds, then a clear sky for half a minute.
    const t = (seconds % 60) / 28;
    plane.visible = t < 1;
    if (!plane.visible) return;
    // High over the skyline, above most of the towers, climbing a little; inside the far end
    // of the view, so it is not cut off.
    plane.position.set(THREE.MathUtils.lerp(-200, 200, t), 165 + t * 10, -180);
    strobe.visible = seconds % 1.3 < 0.12;
    beacon.visible = (seconds + 0.6) % 1.3 < 0.2;
  };

  // Birds over the skyline in the last of the light, the streams out of step.
  yield "rooftop: airliner";
  const flocks = [
    createBirds({ seed: 43, cycle: 29, height: 11, distances: [52, 66], kinds: ["pigeon", "starling", "swallow", "crow"] }),
    createBirds({ seed: 44, cycle: 37, height: 13, distances: [58, 75], kinds: ["gull", "goose", "crow", "buzzard"] }),
    createBirds({ seed: 46, cycle: 43, height: 12, distances: [54, 68], kinds: ["pigeon", "swallow", "gull"] }),
  ];
  for (const flock of flocks) group.add(flock.group);

  // A cat on the back parapet and pigeons on the side ones.
  yield "rooftop: birds";
  const life = createRooftopLife({
    copingTop: ROOF.parapet + 0.07,
    backZ: -(halfD + 0.15),
    sideX: halfW + 0.15,
    catFrom: -halfW + 0.6,
    catTo: halfW - 1,
    sideFrom: -halfD + 0.3,
    sideTo: halfD - 0.3,
  });
  group.add(life.group);

  yield "rooftop: rooftop life";
  group.userData.updateLocation = (beat: number, secondsPerBeat = 60 / 130, environmentSeconds?: number) => {
    const seconds = environmentSeconds ?? beat * secondsPerBeat;
    city.update(seconds);
    skyline.update(seconds);
    props.update(seconds);
    flyPlane(seconds);
    for (const flock of flocks) flock.fly(seconds);
    life.update(seconds);
  };
  // The camera is kept above the deck's level, so an orbit never looks up through the roof.
  group.userData.groundHeightAt = () => 0;
  return group;
}

/**
 * A twin-engined airliner, flying +x, about 40 m long with a 35 m span: a tapered fuselage
 * with a rounded nose and a tail cone that sweeps up, swept wings with winglets, an engine
 * under each wing on a pylon, a swept tailplane and fin, and a row of lit cabin windows down
 * each side. Unhazed, so its shape shows against the dusk even far off.
 */
function airlinerGeometry(): THREE.Group {
  const parts: THREE.BufferGeometry[] = [];
  // The fuselage: turned on its axis, then laid along x, nose forward; the tail cone rises.
  const profile = [
    [0, 21], [0.55, 20.6], [1.15, 19.6], [1.6, 18.2], [1.95, 16], [2, 14], [2, -10],
    [1.85, -13.5], [1.4, -16.5], [0.85, -19], [0.3, -21.5], [0, -21.8],
  ].map(([radius, y]) => new THREE.Vector2(radius, y));
  const fuselage = new THREE.LatheGeometry(profile, 16).rotateZ(-Math.PI / 2);
  const position = fuselage.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    if (x < -12) position.setY(i, position.getY(i) + (-12 - x) * 0.12);
  }
  fuselage.computeVertexNormals();
  parts.push(fuselage.toNonIndexed());
  /** A flat, swept surface from root to tip, `thick` deep: points as [x, out], out along +z. */
  const surface = (points: [number, number][], thick: number, side: 1 | -1, y: number) => {
    const shape = new THREE.Shape(points.map(([x, out]) => new THREE.Vector2(x, out * side)));
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false });
    // The shape's y becomes the span (z); its depth, the thickness, downwards.
    geometry.rotateX(Math.PI / 2).translate(0, y + thick / 2, 0);
    return geometry.toNonIndexed();
  };
  for (const side of [1, -1] as const) {
    // Wings: a broad root, swept back to a narrow tip, with an upturned winglet.
    parts.push(surface([[4, 0], [-6.5, 17.2], [-9, 17.2], [-5, 0]], 0.45, side, -0.9));
    parts.push(new THREE.BoxGeometry(1.8, 1.8, 0.15).translate(-8.3, 0.2, side * 17.3).toNonIndexed());
    // The tailplane.
    parts.push(surface([[-15.5, 0], [-20, 6.5], [-21.3, 6.5], [-19, 0]], 0.25, side, 0.9));
    // An engine under each wing, hung on a pylon.
    parts.push(new THREE.CylinderGeometry(0.95, 0.8, 4.4, 12).rotateZ(-Math.PI / 2).translate(2.2, -2.1, side * 6.2).toNonIndexed());
    parts.push(new THREE.BoxGeometry(3, 0.9, 0.25).translate(1.2, -1.3, side * 6.2).toNonIndexed());
  }
  // The fin, swept back from the top of the tail cone.
  const fin = new THREE.Shape([new THREE.Vector2(-14.5, 1.2), new THREE.Vector2(-19.8, 8.8), new THREE.Vector2(-21.8, 8.8), new THREE.Vector2(-20.5, 1.2)]);
  parts.push(new THREE.ExtrudeGeometry(fin, { depth: 0.3, bevelEnabled: false }).translate(0, 0, -0.15).toNonIndexed());
  for (const part of parts) part.deleteAttribute("uv");
  const body = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({
    color: 0x9aa0aa, roughness: 0.45, metalness: 0.35, fog: false,
  }));
  for (const part of parts) part.dispose();
  // The cabin windows: a lit strip down each side.
  const windows = new THREE.Mesh(
    mergeGeometries([1, -1].map(side => new THREE.BoxGeometry(30, 0.28, 0.05).translate(-0.5, 0.55, side * 1.99))),
    new THREE.MeshBasicMaterial({ color: 0xffd9a0, fog: false }),
  );
  // Airline livery lettering ("JuggleAir") along both sides of the forward fuselage above the windows.
  const liveryCanvas = document.createElement("canvas");
  liveryCanvas.width = 512;
  liveryCanvas.height = 96;
  const liveryCtx = liveryCanvas.getContext("2d")!;
  liveryCtx.clearRect(0, 0, liveryCanvas.width, liveryCanvas.height);
  liveryCtx.font = "italic 800 66px system-ui, -apple-system, 'Segoe UI', sans-serif";
  liveryCtx.textAlign = "center";
  liveryCtx.textBaseline = "middle";
  liveryCtx.lineJoin = "round";
  liveryCtx.lineWidth = 8;
  liveryCtx.strokeStyle = "#101c34";
  liveryCtx.strokeText("JuggleAir", liveryCanvas.width / 2, liveryCanvas.height / 2 + 2);
  liveryCtx.fillStyle = "#f4f7fc";
  liveryCtx.fillText("JuggleAir", liveryCanvas.width / 2, liveryCanvas.height / 2 + 2);
  const liveryTexture = new THREE.CanvasTexture(liveryCanvas);
  liveryTexture.colorSpace = THREE.SRGBColorSpace;
  const liveryMat = new THREE.MeshBasicMaterial({
    map: liveryTexture,
    transparent: true,
    depthWrite: false,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const airliner = new THREE.Group();
  airliner.add(body, windows);
  const liveryTilt = Math.asin(1.12 / 2);
  const liveryRadius = 2.06;
  for (const side of [1, -1] as const) {
    const decal = new THREE.Mesh(new THREE.PlaneGeometry(11.5, 1.35), liveryMat);
    decal.rotation.order = "YXZ";
    decal.rotation.y = side === 1 ? 0 : Math.PI;
    decal.rotation.x = -liveryTilt;
    decal.position.set(5.2, liveryRadius * Math.sin(liveryTilt), side * liveryRadius * Math.cos(liveryTilt));
    airliner.add(decal);
  }
  return airliner;
}

let cachedDeckingCanvas: HTMLCanvasElement | undefined;

/** The roof's decking: sixteen boards of weathered cedar, 15 cm wide, with dark gaps and staggered ends, tiling. */
function deckingCanvas(): HTMLCanvasElement {
  if (cachedDeckingCanvas) return cachedDeckingCanvas;
  const size = 512, boards = 16, high = size / boards;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", READ_BACK)!;
  const random = seededRandom(20261120);
  for (let board = 0; board < boards; board++) {
    const y = board * high, end = random() * size;
    // Two lengths to a row, each its own shade, the second wrapping round the edge.
    for (const [from, to] of [[end, end + size / 2], [end + size / 2, end + size]]) {
      const tone = 0.82 + random() * 0.32;
      for (const shift of [0, -size]) {
        context.fillStyle = `rgb(${136 * tone}, ${110 * tone}, ${86 * tone})`;
        context.fillRect(from + shift, y, to - from, high);
        context.fillStyle = "rgb(38, 26, 19)";
        context.fillRect(from + shift, y, 2, high);
      }
    }
    // The grain, in long faint streaks.
    for (let streak = 0; streak < 26; streak++) {
      const at = y + 2 + random() * (high - 5), from = random() * size, long = 60 + random() * 220;
      context.fillStyle = random() < 0.6 ? `rgba(52, 32, 20, ${0.08 + random() * 0.16})` : `rgba(214, 168, 124, ${0.05 + random() * 0.1})`;
      for (const shift of [0, -size]) context.fillRect(from + shift, at, long, 1);
    }
    context.fillStyle = "rgb(30, 21, 16)";
    context.fillRect(0, y, size, 2.5);
  }
  cachedDeckingCanvas = canvas;
  return canvas;
}

/** The studio's measurements, in metres: square, and tall enough for the highest patterns. */
const STUDIO = { width: 14, length: 14, height: 9.6, rig: 8.9 };

/**
 * A black-box studio: black drapes on all four walls, a black dance floor with a little
 * sheen, and a pipe grid overhead carrying a handful of lanterns. One of them is the key - a
 * soft spotlight from the front and to one side that leaves a pool of light on the floor and
 * casts the only shadow - and one behind the juggler puts a cool rim on shoulders and props,
 * so they stand clear of the black. A white tape cross marks the juggler's spot.
 */
function* createStudio(anisotropy: number): Build<THREE.Group> {
  const drape = (wallLength: number): THREE.MeshStandardMaterial => {
    const material = curtainMaterial(anisotropy, [wallLength / 1.5, 1]);
    material.side = THREE.BackSide;
    return material;
  };
  const group = createRoomShellWithWalls({
    width: STUDIO.width,
    length: STUDIO.length,
    height: STUDIO.height,
    sideWall: drape(STUDIO.length),
    endWall: drape(STUDIO.width),
    ceiling: new THREE.MeshStandardMaterial({ color: 0x08080a, roughness: 0.95, side: THREE.BackSide }),
    floor: new THREE.MeshStandardMaterial({ color: 0x2b2b30, roughness: 0.58, side: THREE.BackSide }),
  });

  // The juggler's mark: a cross of white tape on the floor.
  yield "studio: shell";
  const tape = lineMaterial(0xe9e6df);
  addPanel(group, 0.3, 0.05, tape, new THREE.Vector3(0, 0.004, 0), -Math.PI / 2);
  addPanel(group, 0.05, 0.3, tape, new THREE.Vector3(0, 0.004, 0), -Math.PI / 2);

  // The pipe grid under the ceiling.
  const pipeMat = new THREE.MeshStandardMaterial({ color: 0x1b1c20, roughness: 0.5, metalness: 0.6 });
  for (const at of [-5, -2.5, 0, 2.5, 5]) {
    const along = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, STUDIO.length - 0.4, 8), pipeMat);
    along.rotation.x = Math.PI / 2;
    along.position.set(at, STUDIO.rig, 0);
    const across = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, STUDIO.width - 0.4, 8), pipeMat);
    across.rotation.z = Math.PI / 2;
    across.position.set(0, STUDIO.rig + 0.06, at);
    group.add(along, across);
  }

  // Lanterns on the grid, each turned towards the juggler's mark. The first is the key and
  // the second the rim; the others are dark, hung there as in any working studio.
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x131417, roughness: 0.5, metalness: 0.4 });
  const darkLens = new THREE.MeshStandardMaterial({ color: 0x0a0b0d, roughness: 0.2 });
  const aim = new THREE.Vector3(0, 1.3, 0);
  const lanterns: { at: [number, number, number]; lens: number | undefined }[] = [
    { at: [-2.5, STUDIO.rig - 0.2, 5], lens: 0xfff3e0 },
    { at: [2.5, STUDIO.rig - 0.2, -5], lens: 0xd6e4ff },
    { at: [2.5, STUDIO.rig - 0.2, 5], lens: undefined },
    { at: [-5, STUDIO.rig - 0.2, 0], lens: undefined },
    { at: [5, STUDIO.rig - 0.2, 2.5], lens: undefined },
    { at: [-2.5, STUDIO.rig - 0.2, -5], lens: undefined },
  ];
  for (const { at, lens } of lanterns) {
    const lantern = new THREE.Group();
    lantern.position.set(...at);
    lantern.lookAt(aim);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.34, 14), housingMat);
    body.rotation.x = Math.PI / 2;
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.105, 14), lens === undefined ? darkLens : flatMaterial(lens));
    face.position.z = 0.172;
    lantern.add(body, face);
    group.add(lantern);
    const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.2, 0.05), housingMat);
    clamp.position.set(at[0], at[1] + 0.1, at[2]);
    group.add(clamp);
  }

  // The key: one soft-edged spotlight, wide enough to cover the floor the juggler roams and
  // the top of a high pattern, casting the room's only shadow.
  const key = new THREE.SpotLight(0xfff3e0, 300, 0, 0.72, 0.7, 2);
  key.position.set(...lanterns[0].at);
  key.target.position.copy(aim).add(new THREE.Vector3(0, 0.9, 0));
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 24;
  key.shadow.normalBias = 0.02;
  group.add(key, key.target);
  // The rim, from behind and the other side: no shadow of its own.
  const rim = new THREE.SpotLight(0xcfdfff, 190, 0, 0.6, 0.8, 2);
  rim.position.set(...lanterns[1].at);
  rim.target.position.copy(aim).add(new THREE.Vector3(0, 1.2, 0));
  group.add(rim, rim.target);

  yield "studio: lights";
  yield* mergeStaticMeshes(group);
  yield "studio: merge";
  return group;
}

const SPECTATOR_PALETTES: readonly {
  shirt: number;
  shorts: number;
  cap: number;
  bareHeaded: boolean;
}[] = [
  { shirt: 0x2c4c7e, shorts: 0x1e2229, cap: 0x1f3658, bareHeaded: false },
  { shirt: 0x8c2d38, shorts: 0x242830, cap: 0x2b3038, bareHeaded: true },
  { shirt: 0x2e684e, shorts: 0x1c2026, cap: 0x244e3b, bareHeaded: false },
  { shirt: 0xd8cfc2, shorts: 0x22262e, cap: 0x3a4654, bareHeaded: true },
  { shirt: 0x52437a, shorts: 0x1d2026, cap: 0x2f2848, bareHeaded: false },
  { shirt: 0xc47a2c, shorts: 0x20242b, cap: 0x2b3542, bareHeaded: true },
];

/**
 * Adds a seated `ProceduralJuggler` spectator at `(x, footY, z)` rotated to `yaw`, with
 * their head and eyes aimed at `lookTarget` (in `group` space).
 */
function addSeatedSpectator(
  group: THREE.Group,
  x: number,
  footY: number,
  z: number,
  yaw: number,
  seatHeight: number,
  lookTarget: THREE.Vector3,
  styleIndex: number,
  manner: { lean?: number; hands?: THREE.Vector3 } = {},
): void {
  const person = new ProceduralJuggler();
  person.group.position.set(x, footY, z);
  person.group.rotation.y = yaw;
  const localLook = lookTarget
    .clone()
    .sub(person.group.position)
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), -yaw);
  const palette = SPECTATOR_PALETTES[styleIndex % SPECTATOR_PALETTES.length];
  person.poseSeated(seatHeight, {
    lookTarget: localLook,
    shirtColor: palette.shirt,
    shortsColor: palette.shorts,
    capColor: palette.cap,
    bareHeaded: palette.bareHeaded,
    lean: manner.lean ?? -0.03,
    hands: manner.hands,
  });
  // Marked for instanceStillPeople, which draws every seated person in a group together.
  person.group.userData.stillPerson = true;
  group.add(person.group);
}

/** The shapes and the shared white and dark materials the background props are made from. */
function createPropGeometries() {
  const ballGeo = new THREE.SphereGeometry(0.038, 12, 10);
  const ringGeo = new THREE.TorusGeometry(0.142, 0.018, 12, 36);
  ringGeo.scale(1, 1, 0.22);

  const profile: [number, number][] = [
    [-0.062, 0.014],
    [-0.035, 0.019],
    [0.0, 0.027],
    [0.04, 0.036],
    [0.075, 0.043],
    [0.105, 0.045],
    [0.135, 0.044],
    [0.165, 0.04],
    [0.195, 0.035],
    [0.205, 0.033],
  ];
  const lathePoints = profile.map(([y, r]) => new THREE.Vector2(r, y));
  const clubBulbGeo = new THREE.LatheGeometry(lathePoints, 20);
  const clubKnobGeo = new THREE.SphereGeometry(0.017, 12, 10);
  const clubHandleGeo = new THREE.CylinderGeometry(0.014, 0.008, 0.205, 16);
  const clubTapeGeo = new THREE.CylinderGeometry(0.015, 0.0145, 0.018, 14);
  const clubCapGeo = new THREE.CylinderGeometry(0.033, 0.033, 0.012, 20);
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.8 });
  return { ballGeo, ringGeo, clubBulbGeo, clubKnobGeo, clubHandleGeo, clubTapeGeo, clubCapGeo, whiteMat, darkMat };
}

/**
 * A draped table of juggling props at `(x, floorY, z)`: sets of clubs laid side by side, a few
 * balls and a stack of rings, all lying on the top.
 */
function addPropsTable(
  group: THREE.Group,
  x: number,
  floorY: number,
  z: number,
  skirtMaterial: THREE.Material,
  topMaterial: THREE.Material,
): void {
  const width = 2.4;
  addDrapedTable(group, x, floorY, z, width, 0.8, skirtMaterial, topMaterial);
  const top = floorY + 0.75;
  const shapes = createPropGeometries();
  const make = (prop: "ball" | "club" | "ring", color: number) => createBackgroundPropObject(
    prop, color, shapes.ballGeo, shapes.ringGeo, shapes.clubBulbGeo, shapes.clubKnobGeo,
    shapes.clubHandleGeo, shapes.clubTapeGeo, shapes.clubCapGeo, shapes.whiteMat, shapes.darkMat,
  );
  const left = x - width / 2 + 0.16;
  // Three sets of clubs, each laid side by side and pointing at the audience.
  const clubSets = [0xf5f5f0, 0xe53935, 0x1e88e5];
  clubSets.forEach((color, set) => {
    for (let club = 0; club < 3; club++) {
      const object = make("club", color);
      object.rotation.x = Math.PI / 2;
      object.position.set(left + set * 0.36 + club * 0.1, top + 0.045, z);
      group.add(object);
    }
  });
  // A small heap of balls.
  const ballColors = [0xfdd835, 0xfb8c00, 0x8e24aa, 0x43a047, 0xfdd835];
  ballColors.forEach((color, index) => {
    const ball = make("ball", color);
    ball.position.set(left + 1.25 + (index % 3) * 0.085, top + 0.038, z - 0.12 + Math.floor(index / 3) * 0.09);
    group.add(ball);
  });
  // A stack of rings lying flat.
  [0xe53935, 0xfdd835, 0x1e88e5, 0x43a047].forEach((color, index) => {
    const ring = make("ring", color);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(left + 1.85, top + 0.005 + index * 0.009, z);
    group.add(ring);
  });
}

/**
 * Everything that decides how a material draws, so two materials with the same key render
 * identically and the meshes using them can share one draw. Colours, numbers and flags are
 * compared by value and textures by identity; anything the key cannot read for certain (a
 * shader hook, clipping planes) makes the material unique, so it is never merged with another.
 */
function materialKey(material: THREE.Material): string {
  const parts: string[] = [material.type];
  for (const [name, value] of Object.entries(material).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (name === "uuid" || name === "name" || name === "id" || name === "userData" || name === "version" || name === "_listeners") continue;
    if (value === null || value === undefined || typeof value === "number" || typeof value === "string" || typeof value === "boolean") {
      parts.push(`${name}=${String(value)}`);
    } else if (value instanceof THREE.Color) {
      parts.push(`${name}=${value.r},${value.g},${value.b}`);
    } else if (value instanceof THREE.Texture) {
      parts.push(`${name}=${value.uuid}`);
    } else if (value instanceof THREE.Vector2 || value instanceof THREE.Vector3 || value instanceof THREE.Euler) {
      parts.push(`${name}=${value.toArray().join(",")}`);
    } else if (Array.isArray(value) && value.length === 0) {
      parts.push(`${name}=[]`);
    } else if (typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
      parts.push(`${name}=${JSON.stringify(value)}`);
    } else {
      return `unique:${material.uuid}`;
    }
  }
  return parts.join("|");
}

/** The attributes a geometry carries, so only geometries that can be concatenated share a bucket. */
function attributeKey(geometry: THREE.BufferGeometry): string {
  return Object.entries(geometry.attributes)
    .map(([name, attribute]) => `${name}:${attribute.itemSize}:${attribute.normalized}:${attribute.array.constructor.name}`)
    .sort()
    .join(",");
}

/**
 * Merges a location's still meshes into one mesh per look, without changing how anything
 * draws. A room is thousands of separate pieces - chairs, seated people, truss bars, court
 * lines - and each costs a draw call, twice for those that cast shadows; merged by material
 * (and by shadow settings) it is a few dozen. Left alone: anything marked
 * `userData.animated` and all beneath it, transparent materials (drawn sorted by distance,
 * which a merge would change), multi-material meshes, hidden meshes, meshes with children,
 * and anything with a custom draw order, culling, layer, draw range or shadow material.
 */
function* mergeStaticMeshes(root: THREE.Group): Build<void> {
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  const buckets = new Map<string, {
    material: THREE.Material;
    parts: THREE.BufferGeometry[];
    meshes: THREE.Mesh[];
    castShadow: boolean;
    receiveShadow: boolean;
  }>();
  const defaultBeforeRender = THREE.Object3D.prototype.onBeforeRender;
  // Worked out once a material: a room shares a few materials over hundreds of parts.
  const materialKeys = new Map<THREE.Material, string>();
  const keyOf = (material: THREE.Material): string => {
    let key = materialKeys.get(material);
    if (key === undefined) materialKeys.set(material, key = materialKey(material));
    return key;
  };
  // The meshes that may merge, children before their parents, gathered first so the work on
  // each can be spread over frames.
  const candidates: THREE.Mesh[] = [];
  const collect = (object: THREE.Object3D): void => {
    if (!object.visible) return;
    if (object !== root && (object.userData.animated === true || object.userData.cutaway !== undefined)) return;
    for (const child of object.children) collect(child);
    if (object instanceof THREE.Mesh && !(object instanceof THREE.InstancedMesh) && !(object instanceof THREE.BatchedMesh)) {
      candidates.push(object);
    }
  };
  collect(root);
  for (const [index, object] of candidates.entries()) {
    if (index % 8 === 7) yield "merge: parts";
    const material = object.material;
    // A bending part on someone who never moves (a seated spectator's shirt) is baked into
    // the shape it is posed in, and merged like any other piece.
    const geometry = object instanceof THREE.SkinnedMesh ? bakeSkinnedPose(object) : object.geometry as THREE.BufferGeometry;
    if (
      Array.isArray(material) || material.transparent || !material.visible ||
      object.children.length > 0 || !object.frustumCulled || object.renderOrder !== 0 ||
      object.layers.mask !== 1 || object.customDepthMaterial || object.customDistanceMaterial ||
      object.onBeforeRender !== defaultBeforeRender || object.morphTargetInfluences?.length ||
      Object.keys(geometry.morphAttributes).length > 0 ||
      geometry.drawRange.start !== 0 || geometry.drawRange.count !== Infinity
    ) continue;
    const key = `${keyOf(material)}#${object.castShadow}#${object.receiveShadow}#${attributeKey(geometry)}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { material, parts: [], meshes: [], castShadow: object.castShadow, receiveShadow: object.receiveShadow };
      buckets.set(key, bucket);
    }
    const matrix = toRoot.clone().multiply(object.matrixWorld);
    let part = geometry.clone().applyMatrix4(matrix);
    if (part.index) {
      const flat = part.toNonIndexed();
      part.dispose();
      part = flat;
    }
    // A mirrored part turns its triangles inside out; put the winding back.
    if (matrix.determinant() < 0) flipWinding(part);
    part.clearGroups();
    bucket.parts.push(part);
    bucket.meshes.push(object);
  }
  yield "merge: parts";

  for (const bucket of buckets.values()) {
    // A lone mesh gains nothing from merging; it stays as it was.
    if (bucket.meshes.length < 2) {
      for (const part of bucket.parts) part.dispose();
      continue;
    }
    const merged = mergeGeometries(bucket.parts, false);
    for (const part of bucket.parts) part.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, bucket.material);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    root.add(mesh);
    for (const original of bucket.meshes) original.removeFromParent();
    yield "merge: bucket";
  }

  // Groups the merge emptied are dropped, so the scene graph is not walked through them.
  const prune = (object: THREE.Object3D): void => {
    if (object !== root && (object.userData.animated === true || object.userData.cutaway !== undefined)) return;
    for (const child of [...object.children]) prune(child);
    if (object !== root && object.type === "Group" && object.children.length === 0 && object.parent) {
      object.removeFromParent();
    }
  };
  prune(root);
}

/**
 * A skinned mesh's geometry in the pose its bones are in now, as ordinary geometry in the
 * mesh's own space: what the shirt looks like on a person who is posed once and kept still.
 */
function bakeSkinnedPose(mesh: THREE.SkinnedMesh): THREE.BufferGeometry {
  mesh.skeleton.update();
  const baked = new THREE.BufferGeometry();
  const source = mesh.geometry.getAttribute("position");
  const positions = new Float32Array(source.count * 3);
  const vertex = new THREE.Vector3();
  for (let i = 0; i < source.count; i++) {
    vertex.fromBufferAttribute(source, i);
    mesh.applyBoneTransform(i, vertex);
    positions.set([vertex.x, vertex.y, vertex.z], i * 3);
  }
  baked.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  if (mesh.geometry.index) baked.setIndex(mesh.geometry.index.clone());
  baked.computeVertexNormals();
  return baked;
}

/** Reverses every triangle of a non-indexed geometry, swapping its second and third corners. */
function flipWinding(geometry: THREE.BufferGeometry): void {
  for (const attribute of Object.values(geometry.attributes)) {
    if (!(attribute instanceof THREE.BufferAttribute)) continue;
    const size = attribute.itemSize;
    const array = attribute.array;
    for (let vertex = 0; vertex + 2 < attribute.count; vertex += 3) {
      for (let component = 0; component < size; component++) {
        const second = (vertex + 1) * size + component;
        const third = (vertex + 2) * size + component;
        const swap = array[second];
        array[second] = array[third];
        array[third] = swap;
      }
    }
    attribute.needsUpdate = true;
  }
}

function createBackgroundPropObject(
  prop: "ball" | "club" | "ring",
  color: number,
  ballGeo: THREE.BufferGeometry,
  ringGeo: THREE.BufferGeometry,
  clubBulbGeo: THREE.BufferGeometry,
  clubKnobGeo: THREE.BufferGeometry,
  clubHandleGeo: THREE.BufferGeometry,
  clubTapeGeo: THREE.BufferGeometry,
  clubCapGeo: THREE.BufferGeometry,
  whiteMat: THREE.MeshStandardMaterial,
  darkMat: THREE.MeshStandardMaterial,
): THREE.Object3D {
  const propMat = new THREE.MeshStandardMaterial({
    color,
    roughness: prop === "ball" ? 0.55 : 0.25,
    metalness: prop === "ball" ? 0.02 : 0.05,
  });
  if (prop === "ball") {
    const m = new THREE.Mesh(ballGeo.clone(), propMat);
    m.castShadow = true;
    return m;
  }
  if (prop === "ring") {
    const m = new THREE.Mesh(ringGeo.clone(), propMat);
    m.castShadow = true;
    return m;
  }
  const clubGroup = new THREE.Group();
  const knob = new THREE.Mesh(clubKnobGeo.clone(), darkMat.clone());
  knob.position.y = -0.295;
  knob.castShadow = true;
  const handle = new THREE.Mesh(clubHandleGeo.clone(), whiteMat.clone());
  handle.position.y = -0.1825;
  handle.castShadow = true;
  const tape = new THREE.Mesh(clubTapeGeo.clone(), darkMat.clone());
  tape.position.y = -0.071;
  tape.castShadow = true;
  const bulb = new THREE.Mesh(clubBulbGeo.clone(), propMat);
  bulb.castShadow = true;
  const cap = new THREE.Mesh(clubCapGeo.clone(), darkMat.clone());
  cap.position.y = 0.211;
  cap.castShadow = true;
  clubGroup.add(knob, handle, tape, bulb, cap);
  return clubGroup;
}

/** Whether a part is drawn: it and everything above it up to `root` are visible. */
function isShownUnder(part: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let node: THREE.Object3D | null = part; node; node = node.parent) {
    if (!node.visible) return false;
    if (node === root) return true;
  }
  return true;
}

/** One body or prop part shared by several look-alike objects: its slots in a batch and each object's own mesh. */
type InstancedPart = { draw: PartDraw; meshes: THREE.Mesh[]; index: number };

const distantGeometries = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
/**
 * A body or prop part as drawn for people well off across a room: the same sphere, capsule,
 * cylinder, torus or tube with about half the segments each way, a quarter of the triangles. A part
 * reshaped after it was made (moved, scaled, given colours of its own) no longer matches its
 * parameters, and is kept as it is.
 */
function distantGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const cached = distantGeometries.get(geometry);
  if (cached) return cached;
  // Halved to an even count, so a sphere keeps its equator and its outline.
  const half = (segments: number, least: number): number => Math.max(least, 2 * Math.round(segments / 4));
  let simple: THREE.BufferGeometry | undefined;
  if (geometry instanceof THREE.SphereGeometry) {
    const p = geometry.parameters;
    simple = new THREE.SphereGeometry(p.radius, half(p.widthSegments, 8), half(p.heightSegments, 6), p.phiStart, p.phiLength, p.thetaStart, p.thetaLength);
  } else if (geometry instanceof THREE.CapsuleGeometry) {
    const p = geometry.parameters;
    simple = new THREE.CapsuleGeometry(p.radius, p.height, half(p.capSegments, 3), half(p.radialSegments, 8), p.heightSegments);
  } else if (geometry instanceof THREE.CylinderGeometry) {
    const p = geometry.parameters;
    simple = new THREE.CylinderGeometry(p.radiusTop, p.radiusBottom, p.height, half(p.radialSegments, 8), p.heightSegments, p.openEnded, p.thetaStart, p.thetaLength);
  } else if (geometry instanceof THREE.TorusGeometry) {
    const p = geometry.parameters;
    simple = new THREE.TorusGeometry(p.radius, p.tube, half(p.radialSegments, 6), half(p.tubularSegments, 12), p.arc);
  } else if (geometry instanceof THREE.TubeGeometry) {
    const p = geometry.parameters;
    simple = new THREE.TubeGeometry(p.path, half(p.tubularSegments, 4), p.radius, half(p.radialSegments, 4), p.closed);
  }
  const ownAttributes = Object.keys(geometry.attributes).every(name => name === "position" || name === "normal" || name === "uv");
  let result = geometry;
  if (simple && ownAttributes) {
    geometry.computeBoundingBox();
    simple.computeBoundingBox();
    const size = geometry.boundingBox!.getSize(new THREE.Vector3()).length();
    const off = geometry.boundingBox!.min.distanceTo(simple.boundingBox!.min) + geometry.boundingBox!.max.distanceTo(simple.boundingBox!.max);
    if (off <= size * 0.04) result = simple;
  }
  if (result !== simple) simple?.dispose();
  distantGeometries.set(geometry, result);
  return result;
}

const farGeometries = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
const pendingFarGeometries = new WeakMap<THREE.BufferGeometry, Promise<THREE.BufferGeometry>>();
/**
 * A part as drawn at the back of a crowd: a sphere, capsule, cylinder, torus or tube with a
 * quarter of its segments each way; any other shape (an arm, a palm, a shirt) simplified to
 * about half its points, keeping its outline (three.js's SimplifyModifier).
 */
function farGeometry(
  geometry: THREE.BufferGeometry,
  onReady?: (simplified: THREE.BufferGeometry) => void,
): THREE.BufferGeometry {
  const cached = farGeometries.get(geometry);
  if (cached) return cached;
  const fallback = distantGeometry(distantGeometry(geometry));
  if (fallback === geometry && geometry.attributes.position.count > 120) {
    let pending = pendingFarGeometries.get(geometry);
    if (!pending) {
      pending = new SimplifyModifier()
        .modify(geometry, Math.floor(geometry.attributes.position.count * 0.5))
        .then(simplified => {
          simplified.computeVertexNormals();
          farGeometries.set(geometry, simplified);
          return simplified;
        })
        .catch(() => {
          farGeometries.set(geometry, geometry);
          return geometry;
        });
      pendingFarGeometries.set(geometry, pending);
    }
    if (onReady) void pending.then(simplified => { if (simplified !== fallback) onReady(simplified); });
    return fallback;
  }
  farGeometries.set(geometry, fallback);
  return fallback;
}

const faintGeometries = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
const pendingFaintGeometries = new WeakMap<THREE.BufferGeometry, Promise<THREE.BufferGeometry>>();
/**
 * A part as drawn at the very back of a big crowd, coarser than farGeometry, which bottoms out
 * at eight sides a round: a sphere of six by four, a capsule, cylinder or torus of six sides
 * round, and any other shape simplified by half again. Each must still fill its own box.
 */
function faintGeometry(
  geometry: THREE.BufferGeometry,
  onReady?: (simplified: THREE.BufferGeometry) => void,
): THREE.BufferGeometry {
  const cached = faintGeometries.get(geometry);
  if (cached) return cached;
  const base = farGeometry(geometry);
  let simple: THREE.BufferGeometry | undefined;
  if (base instanceof THREE.SphereGeometry) {
    const p = base.parameters;
    simple = new THREE.SphereGeometry(p.radius, 6, 4, p.phiStart, p.phiLength, p.thetaStart, p.thetaLength);
  } else if (base instanceof THREE.CapsuleGeometry) {
    const p = base.parameters;
    simple = new THREE.CapsuleGeometry(p.radius, p.height, 2, 6, p.heightSegments);
  } else if (base instanceof THREE.CylinderGeometry) {
    const p = base.parameters;
    simple = new THREE.CylinderGeometry(p.radiusTop, p.radiusBottom, p.height, 6, p.heightSegments, p.openEnded, p.thetaStart, p.thetaLength);
  } else if (base instanceof THREE.TorusGeometry) {
    const p = base.parameters;
    simple = new THREE.TorusGeometry(p.radius, p.tube, 4, 8, p.arc);
  }
  let result = base;
  if (simple) {
    base.computeBoundingBox();
    simple.computeBoundingBox();
    const size = base.boundingBox!.getSize(new THREE.Vector3()).length();
    const off = base.boundingBox!.min.distanceTo(simple.boundingBox!.min) + base.boundingBox!.max.distanceTo(simple.boundingBox!.max);
    if (off <= size * 0.15) result = simple;
    else simple.dispose();
  } else if (!(base instanceof THREE.TubeGeometry) && base.attributes.position.count > 40) {
    let pending = pendingFaintGeometries.get(geometry);
    if (!pending) {
      const baseReady = farGeometries.has(geometry)
        ? Promise.resolve(base)
        : (pendingFarGeometries.get(geometry) ?? Promise.resolve(base));
      pending = baseReady
        .then(resolvedBase => new SimplifyModifier().modify(resolvedBase, Math.floor(resolvedBase.attributes.position.count * 0.5)))
        .then(simplified => {
          simplified.computeVertexNormals();
          faintGeometries.set(geometry, simplified);
          return simplified;
        })
        .catch(() => {
          faintGeometries.set(geometry, base);
          return base;
        });
      pendingFaintGeometries.set(geometry, pending);
    }
    if (onReady) void pending.then(simplified => { if (simplified !== base) onReady(simplified); });
    return base;
  }
  faintGeometries.set(geometry, result);
  return result;
}

/** The rigid (not skinned) meshes under a root, in the order they were built. */
function rigidMeshesOf(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse(node => {
    if (node instanceof THREE.Mesh && !(node instanceof THREE.SkinnedMesh)) meshes.push(node);
  });
  return meshes;
}

/**
 * Swaps the bending SkinnedMesh shirt for the rigid `torso-ribcage` on a background juggler
 * so all 14 shirts share one instanced draw call and stay out of the scene graph, while
 * keeping all fingers and hand geometry intact.
 */
function useRigidShirt(root: THREE.Object3D): void {
  const toRemove: THREE.Object3D[] = [];
  root.traverse(node => {
    if (node.name === "torso-ribcage") node.visible = true;
    else if (node instanceof THREE.SkinnedMesh && node.name === "tshirt-body") toRemove.push(node);
  });
  for (const node of toRemove) node.parent?.remove(node);
}

/**
 * One drawn part per part for objects built alike (rigs from one class, props of one kind),
 * each sharing the first object's geometry, with every part of one material batched into a
 * single draw (see PartBatcher). A part whose colour differs between the objects (a shirt
 * sleeve, a club's body) is drawn white and tinted per slot. Shadows are cast as each part's
 * own would be. Undefined when the objects are not built alike. The slots' matrices are left
 * for the caller to fill, and the batches for the caller to add to the scene.
 */
function buildInstancedParts(perRoot: THREE.Mesh[][], distant = false, far = false): { parts: InstancedPart[]; batches: THREE.BatchedMesh[] } | undefined {
  const partCount = perRoot[0]?.length ?? 0;
  const alike = partCount > 0 && perRoot.every(meshes => meshes.length === partCount &&
    meshes.every((mesh, index) => !Array.isArray(mesh.material) &&
      mesh.geometry.attributes.position.count === perRoot[0][index].geometry.attributes.position.count));
  if (!alike) return undefined;
  const batcher = new PartBatcher();
  // The white stand-in for a tinted material, one per material, so the tinted parts that
  // share a material share a batch too.
  const whites = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const tints: { draw: PartDraw; colours: THREE.Color[] }[] = [];
  const parts = perRoot[0].map((template, index) => {
    const materials = perRoot.map(meshes => meshes[index].material as THREE.MeshStandardMaterial);
    const tinted = materials.some(material => material.color !== undefined && !material.color.equals(materials[0].color));
    let material = materials[0];
    if (tinted) {
      let white = whites.get(materials[0]);
      if (!white) {
        white = materials[0].clone();
        white.color.set(0xffffff);
        whites.set(materials[0], white);
      }
      material = white;
    }
    const applySimplified = (simplified: THREE.BufferGeometry): void => draw.setGeometry(simplified);
    const geometry = far
      ? farGeometry(template.geometry, applySimplified)
      : distant ? distantGeometry(template.geometry) : template.geometry;
    // Far off, the smallest parts (eyes, brows, a nose) cast no shadow anyone could see.
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const castShadow = template.castShadow && !(distant && geometry.boundingSphere!.radius < 0.03);
    const draw = batcher.add(geometry, material, perRoot.length, castShadow, template.receiveShadow);
    if (tinted) tints.push({ draw, colours: materials.map(source => source.color) });
    return { draw, meshes: perRoot.map(meshes => meshes[index]), index };
  });
  const batches = batcher.build();
  for (const { draw, colours } of tints) colours.forEach((colour, slot) => draw.setColorAt(slot, colour));
  return { parts, batches };
}

/**
 * Draws several look-alike moving objects - rigs built the same way, props of one kind - as
 * one instanced mesh per part, and returns the function that copies their current poses in.
 * A hidden part (a cap on a bare head) gets an empty matrix.
 *
 * Objects with no bending (skinned) part stay out of the scene: each sync reads their parts'
 * matrices, which are then in `crowd`'s own space. A rig that does have one - the shirt that
 * bends between chest and hips - goes into the scene so that part draws as itself, one draw
 * each, while every other part of it is hidden and drawn through the instances.
 *
 * Objects that are not built alike are simply added as they are, and drawn the ordinary way.
 *
 * Given `posed`, only the objects it says were posed are copied, and the rest are not drawn.
 */
function instanceLookalikes(
  crowd: THREE.Group, roots: THREE.Object3D[], distant = false, far = false,
): (posed?: (slot: number) => boolean) => void {
  const perRoot = roots.map(rigidMeshesOf);
  const built = buildInstancedParts(perRoot, distant, far);
  if (!built) {
    for (const root of roots) crowd.add(root);
    return () => {};
  }
  const { parts, batches } = built;
  // What each part shows as built, read before any are hidden for the instances' sake.
  const shown = perRoot.map((meshes, slot) => meshes.map(mesh => isShownUnder(mesh, roots[slot])));
  let bends = false;
  for (const root of roots) root.traverse(node => { if (node instanceof THREE.SkinnedMesh) bends = true; });
  if (bends) {
    for (const root of roots) crowd.add(root);
    for (const meshes of perRoot) for (const mesh of meshes) mesh.visible = false;
  }
  for (const batch of batches) {
    // They move every frame, anywhere on the court, so they are never culled.
    batch.frustumCulled = false;
    crowd.add(batch);
  }
  const empty = new THREE.Matrix4().makeScale(0, 0, 0);
  const toCrowd = new THREE.Matrix4();
  const relative = new THREE.Matrix4();
  const drawn = roots.map(() => true);
  return posed => {
    if (bends) {
      crowd.updateWorldMatrix(true, false);
      toCrowd.copy(crowd.matrixWorld).invert();
    }
    const moved = roots.map((root, slot) => {
      const show = posed?.(slot) ?? true;
      if (show !== drawn[slot]) for (const part of parts) part.draw.setVisibleAt(slot, show);
      drawn[slot] = show;
      if (show) root.updateMatrixWorld(true);
      return show;
    });
    for (const part of parts) {
      part.meshes.forEach((mesh, slot) => {
        if (!moved[slot]) return;
        const matrix = !shown[slot][part.index]
          ? empty
          : bends ? relative.multiplyMatrices(toCrowd, mesh.matrixWorld) : mesh.matrixWorld;
        part.draw.setMatrixAt(slot, matrix);
      });
    }
  };
}

/**
 * Turns the still people in `parent` (seated spectators and judges, marked by
 * addSeatedSpectator) into batched body parts, placed once: one draw per material for the
 * lot (see PartBatcher). Every person is a full figure of some fifty thousand triangles;
 * merged into one mesh that was a quarter of a gigabyte for a full audience, where the batches
 * keep one copy of each part. Each person's
 * bending shirt is baked into the pose they sit in and left as an ordinary mesh, for the
 * room's merge to join with the other shirts of its colour.
 */
function instanceStillPeople(parent: THREE.Group, distant = false, far = false): void {
  const roots = parent.children.filter(child => child.userData.stillPerson === true);
  if (roots.length === 0) return;
  parent.updateMatrixWorld(true);
  const toParent = parent.matrixWorld.clone().invert();
  const perRoot = roots.map(rigidMeshesOf);
  const built = buildInstancedParts(perRoot, distant, far);
  // Not built alike: left as they are, for the merge to handle one by one.
  if (!built) return;
  const empty = new THREE.Matrix4().makeScale(0, 0, 0);
  const relative = new THREE.Matrix4();
  for (const part of built.parts) {
    part.meshes.forEach((mesh, slot) => {
      part.draw.setMatrixAt(slot, isShownUnder(mesh, roots[slot])
        ? relative.multiplyMatrices(toParent, mesh.matrixWorld)
        : empty);
    });
  }
  for (const batch of built.batches) {
    batch.computeBoundingBox();
    batch.computeBoundingSphere();
    parent.add(batch);
  }
  for (const root of roots) {
    root.traverse(node => {
      if (!(node instanceof THREE.SkinnedMesh) || !isShownUnder(node, root)) return;
      const shirt = new THREE.Mesh(
        bakeSkinnedPose(node).applyMatrix4(relative.multiplyMatrices(toParent, node.matrixWorld)),
        node.material,
      );
      shirt.castShadow = node.castShadow;
      shirt.receiveShadow = node.receiveShadow;
      parent.add(shirt);
    });
    parent.remove(root);
  }
}

/**
 * A seat in a seated crowd (see addSeatedCrowd): where, facing which way, and how much detail
 * its figure is drawn in, from 0 (the front) to 2 (the very back).
 */
type CrowdSeat = { x: number; footY: number; z: number; yaw: number; style: number; detail: 0 | 1 | 2 };

/** A number in [0, 1) fixed by two whole numbers, for a crowd member's habits. */
function crowdHash(a: number, b: number): number {
  let value = Math.imul(a + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x27d4eb2f, 0xc2b2ae35);
  value ^= value >>> 15;
  value = Math.imul(value, 0x2c1b3c6d);
  value ^= value >>> 12;
  value = Math.imul(value, 0x297a2d39);
  value ^= value >>> 15;
  return (value >>> 0) / 4294967296;
}

/**
 * A seated audience, all watching `lookTarget` (in `parent`'s space), with a little life: now
 * and then each glances away and back, their eyes wander and they blink, each to their own
 * rhythm. Returns the function that moves them, given the routine's time in seconds.
 *
 * Every seated person is the same figure in the same pose, so one is built and drawn at every
 * seat, one instanced mesh per part: the shirt, shorts and cap take each seat's colours, a bare
 * head hides its cap, and only the head and eye parts move from frame to frame. Seats further
 * back (a higher `detail`) are drawn in still less detail and without the fingers and feet,
 * which are too small or too hidden to see from the stage; every face keeps its eyes.
 */
function* addSeatedCrowd(parent: THREE.Group, seats: readonly CrowdSeat[], lookTarget: THREE.Vector3): Build<(seconds: number) => void> {
  const template = new ProceduralJuggler();
  template.poseSeated(0.48, { lean: -0.03 });
  template.group.updateMatrixWorld(true);
  yield "crowd: template";
  let headGroup: THREE.Object3D | undefined;
  template.group.traverse(node => { if (node.name === "head") headGroup = node.parent ?? undefined; });
  const head = headGroup!;
  const headMatrix = head.matrixWorld.clone();
  const headInverse = headMatrix.clone().invert();

  type Part = {
    geometry: THREE.BufferGeometry;
    material: THREE.MeshStandardMaterial;
    /** The part in the figure's space; in the head's space for a head part, the eye's for an eye part. */
    local: THREE.Matrix4;
    moves: "body" | "head" | "eye";
    /** For an eye part: the eye in the head's space. */
    eye?: THREE.Matrix4;
    cap: boolean;
    tint: "shirt" | "shorts" | "cap" | undefined;
    tiny: boolean;
    finger: boolean;
  };
  const parts: Part[] = [];
  template.group.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    for (let up: THREE.Object3D | null = node; up; up = up.parent) if (!up.visible) return;
    let eyeGroup: THREE.Object3D | undefined;
    let inHead = false;
    let cap = false;
    for (let up: THREE.Object3D | null = node.parent; up; up = up.parent) {
      if (up === head) inHead = true;
      if (/-eye$/.test(up.name)) eyeGroup ??= up;
      if (up.name === "baseball-cap") cap = true;
    }
    const material = node.material as THREE.MeshStandardMaterial;
    const geometry = node instanceof THREE.SkinnedMesh
      ? bakeSkinnedPose(node).applyMatrix4(node.matrixWorld)
      : node.geometry;
    const matrix = node instanceof THREE.SkinnedMesh ? new THREE.Matrix4() : node.matrixWorld.clone();
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const radius = geometry.boundingSphere!.radius * matrix.getMaxScaleOnAxis();
    const tint = material.name === "shirt" ? "shirt" : material.name === "shorts" ? "shorts" : cap ? "cap" : undefined;
    // Left out at the back: the fingers lying on the thighs, and the feet, mostly hidden by the
    // chairs in front. Every part of the face stays, so no one is missing their eyes.
    const feet = /^(shoe-|sock)/.test(node.name);
    const finger = !inHead && radius < 0.03;
    const tiny = feet || finger;
    if (eyeGroup) {
      const eye = headInverse.clone().multiply(eyeGroup.matrixWorld);
      parts.push({ geometry, material, local: eyeGroup.matrixWorld.clone().invert().multiply(matrix), moves: "eye", eye, cap, tint, tiny, finger });
    } else if (inHead) {
      parts.push({ geometry, material, local: headInverse.clone().multiply(matrix), moves: "head", cap, tint, tiny, finger });
    } else {
      parts.push({ geometry, material, local: matrix, moves: "body", cap, tint, tiny, finger });
    }
  });
  yield "crowd: parts";

  // Each seat: where it puts the figure, the head's place in the room, and where they look.
  const placed = seats.map((seat, index) => {
    const place = new THREE.Matrix4().compose(
      new THREE.Vector3(seat.x, seat.footY, seat.z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), seat.yaw),
      new THREE.Vector3(1, 1, 1),
    );
    // As setGaze aims a head: the neck takes part of the turn and the eyes the rest.
    const look = lookTarget.clone().sub(new THREE.Vector3(seat.x, seat.footY, seat.z))
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), -seat.yaw)
      .sub(head.position).sub(new THREE.Vector3(0, 0.25, 0));
    const yaw = Math.atan2(look.x, Math.max(0.1, look.z));
    const pitch = -Math.atan2(look.y, Math.max(0.15, Math.hypot(look.x, look.z)));
    const neckYaw = THREE.MathUtils.clamp(yaw * 0.4, -0.35, 0.35);
    const neckPitch = THREE.MathUtils.clamp(pitch * 0.4, -0.45, 0.18);
    return {
      seat,
      index,
      headAt: place.clone().multiply(headMatrix),
      place,
      neckYaw,
      neckPitch,
      eyeYaw: THREE.MathUtils.clamp(yaw - neckYaw, -0.4, 0.4),
      eyePitch: THREE.MathUtils.clamp(pitch - neckPitch, -0.5, 0.3),
    };
  });

  const crowd = new THREE.Group();
  crowd.userData.animated = true;
  parent.add(crowd);
  const palettes = seats.map(seat => SPECTATOR_PALETTES[seat.style % SPECTATOR_PALETTES.length]);
  const empty = new THREE.Matrix4().makeScale(0, 0, 0);
  const colour = new THREE.Color();
  type Drawn = { part: Part; instances: THREE.InstancedMesh; members: (typeof placed)[number][] };
  const drawn: Drawn[] = [];
  for (const detail of [0, 1, 2] as const) {
    const members = placed.filter(member => member.seat.detail === detail);
    if (members.length === 0) continue;
    for (const part of parts) {
      if (detail > 0 && part.tiny) continue;
      // The front rows in half detail, their fingers and the back rows in less again, and the
      // very back in less still.
      const applySimplified = (simplified: THREE.BufferGeometry): void => {
        instances.geometry = simplified;
      };
      const geometry = detail === 2
        ? faintGeometry(part.geometry, applySimplified)
        : detail === 1 || part.finger ? farGeometry(part.geometry, applySimplified) : distantGeometry(part.geometry);
      const material = part.tint ? part.material.clone() : part.material;
      if (part.tint) material.color.set(0xffffff);
      const instances = new THREE.InstancedMesh(geometry, material, members.length);
      instances.instanceMatrix.setUsage(part.moves === "body" ? THREE.StaticDrawUsage : THREE.DynamicDrawUsage);
      instances.castShadow = false;
      instances.receiveShadow = true;
      members.forEach((member, slot) => {
        const palette = palettes[member.index];
        if (part.tint) {
          instances.setColorAt(slot, colour.setHex(part.tint === "shirt" ? palette.shirt : part.tint === "shorts" ? palette.shorts : palette.cap));
        }
        if (part.moves === "body") instances.setMatrixAt(slot, member.place.clone().multiply(part.local));
      });
      crowd.add(instances);
      drawn.push({ part, instances, members });
      if (sliceUsed()) yield "crowd: part";
    }
  }

  // Their habits, fixed per seat: how often they glance away, how their eyes wander, and when
  // they blink. All from the time alone, so a routine plays and exports the same every time.
  const habits = placed.map(member => ({
    glanceEvery: 3 + 6 * crowdHash(member.index, 1),
    glanceOffset: 50 * crowdHash(member.index, 2),
    eyesEvery: 0.7 + 1.4 * crowdHash(member.index, 3),
    blinkEvery: 2.8 + 3.5 * crowdHash(member.index, 4),
    blinkOffset: 10 * crowdHash(member.index, 5),
  }));
  /** Where a glance (or the eyes) settles in stretch `k`: back on the stage, or off somewhere. */
  const glanceAt = (seat: number, k: number, salt: number, away: number, yaw: number, pitch: number): [number, number] =>
    crowdHash(seat * 7919 + salt, k) < away
      ? [0, 0]
      : [(crowdHash(seat, k * 3 + salt) * 2 - 1) * yaw, (crowdHash(seat + 101, k * 3 + salt) * 2 - 1) * pitch];
  /** Eases from one stretch's settling place into the next over `turn` seconds. */
  const wander = (seat: number, time: number, every: number, turn: number, salt: number, away: number, yaw: number, pitch: number): [number, number] => {
    const k = Math.floor(time / every);
    const before = glanceAt(seat, k - 1, salt, away, yaw, pitch);
    const now = glanceAt(seat, k, salt, away, yaw, pitch);
    const u = THREE.MathUtils.smoothstep((time - k * every) / turn, 0, 1);
    return [before[0] + (now[0] - before[0]) * u, before[1] + (now[1] - before[1]) * u];
  };

  const headTurn = new THREE.Matrix4();
  const eyeTurn = new THREE.Matrix4();
  const euler = new THREE.Euler();
  const scratch = new THREE.Matrix4();
  const squint = new THREE.Vector3();
  const heads = placed.map(() => new THREE.Matrix4());
  const eyes = placed.map(() => new THREE.Matrix4());
  const move = (seconds: number): void => {
    for (const member of placed) {
      const habit = habits[member.index];
      const [glanceYaw, glancePitch] = wander(member.index, seconds + habit.glanceOffset, habit.glanceEvery, 0.7, 0, 0.6, 0.55, 0.12);
      const [lookYaw, lookPitch] = wander(member.index, seconds + habit.glanceOffset, habit.eyesEvery, 0.08, 1, 0.3, 0.16, 0.07);
      headTurn.makeRotationFromEuler(euler.set(member.neckPitch + glancePitch, member.neckYaw + glanceYaw, 0));
      heads[member.index].multiplyMatrices(member.headAt, headTurn);
      const blinkPhase = (seconds + habit.blinkOffset) % habit.blinkEvery;
      const blink = blinkPhase < 0.14 ? Math.sin((blinkPhase / 0.14) * Math.PI) : 0;
      eyeTurn.makeRotationFromEuler(euler.set(
        THREE.MathUtils.clamp(member.eyePitch + lookPitch - glancePitch * 0.5, -0.5, 0.3),
        THREE.MathUtils.clamp(member.eyeYaw + lookYaw - glanceYaw * 0.5, -0.4, 0.4),
        0,
      ));
      eyes[member.index].copy(eyeTurn).scale(squint.set(1, 1 - blink * 0.92, 1));
    }
    for (const { part, instances, members } of drawn) {
      if (part.moves === "body") continue;
      members.forEach((member, slot) => {
        if (part.cap && palettes[member.index].bareHeaded) {
          instances.setMatrixAt(slot, empty);
          return;
        }
        scratch.copy(heads[member.index]);
        if (part.moves === "eye") scratch.multiply(part.eye!).multiply(eyes[member.index]);
        instances.setMatrixAt(slot, scratch.multiply(part.local));
      });
      instances.instanceMatrix.needsUpdate = true;
    }
  };
  move(0);
  yield "crowd: posed";
  // The figures barely leave their seats, so each part's bounds are worked out once, with room
  // for a turned head, and the crowd is culled like anything else.
  for (const { instances } of drawn) {
    instances.computeBoundingSphere();
    instances.boundingSphere!.radius += 0.3;
  }
  // Body parts on a bare head's cap never draw; static parts are done.
  for (const { part, instances, members } of drawn) {
    if (part.moves !== "body" || !part.cap) continue;
    members.forEach((member, slot) => { if (palettes[member.index].bareHeaded) instances.setMatrixAt(slot, empty); });
  }
  return move;
}

/**
 * How long a gym juggler of each skill usually lasts between drops with up to five props, in
 * seconds. Every prop past five shortens it.
 */
const GYM_DROP_GAP: Record<SkillLevel["level"], number> = { 1: 28, 2: 45, 3: 80, 4: 240, 5: 400 };
const GYM_DROP_PER_PROP = 1.2;
/** The least time between one juggler's drops being drawn, in seconds: a walk to pick up and a start. */
const GYM_DROP_REST = 16;
/** The bleachers' front edge, in metres from the middle of the hall, and how far along it they run. */
const GYM_BLEACHER_X = 11.75;
const GYM_BLEACHER_Z = 11.2;
/** Where the main juggler stands in the hall. */
const GYM_MAIN_PLACE = { x: 6.5, z: -5.5 };
/** How far the hall's key light travels for each metre it comes down, in the hall's own space (see createSportsHall's end). */
const GYM_KEY_SLANT = (([x, y, z]) => ({ across: z / y, along: -x / y }))(LOCATION_LOOKS["sports-hall"].key.position);
/** How far from a juggler the shadow of their highest throw falls. */
const GYM_SHADOW_REACH = new THREE.Vector3(GYM_KEY_SLANT.across, 0, GYM_KEY_SLANT.along).multiplyScalar(6.5);
/** How fast a juggler walks to a dropped prop and back, in metres a second, and the shortest walk. */
const GYM_WALK_SPEED = 1.3;
const GYM_SHORTEST_WALK = 0.9;
/** How long the stoop to pick a prop up takes, and the turn back the way they were going, in seconds. */
const GYM_PICKUP_STOOP = 1.3;
const GYM_TURN_BACK = 0.8;
/** How long the hands take to come to the held start at the end of a drop, in seconds. */
const GYM_RESTART = 0.6;
/** How bouncy two props are against each other: 0 stops dead, 1 is a perfect bounce. */
const GYM_PROP_RESTITUTION = 0.6;
/** The step a fallen prop is simulated at, and the longest it is followed for, in seconds. */
const GYM_FALL_STEP = 1 / 240;
const GYM_FALL_LONGEST = 9;

/**
 * A drop by one of the gym's jugglers: who, when, which of their props, and which way it goes.
 * `knock` is set when it is not their own mistake but something flying into them: where it
 * struck and how fast it was going (in the hall's own coordinates).
 */
type GymDrop = {
  actor: number;
  start: number;
  prop: number;
  direction: number;
  knock?: { point: THREE.Vector3; velocity: THREE.Vector3 };
};

/** A change to a fallen prop's velocity and spin at a moment: a collision. */
type GymKick = { at: number; velocity: THREE.Vector3; spin: THREE.Vector3 };

type HandEvent = Schedule["events"][number];

/** A schedule with its throws sorted by hand, as the hand poses read them. */
type GymTrack = {
  schedule: Schedule;
  /** The throws near a beat, all and by hand: enough to pose from without looking through the whole run each frame. */
  near: Record<"all" | Hand, (beat: number) => HandEvent[]>;
  outgoingByHand: Record<Hand, HandEvent[]>;
  incomingByReleaseBeat: Record<Hand, Map<number, HandEvent>>;
};

function trackOf(schedule: Schedule): GymTrack {
  const outgoingByHand: Record<Hand, HandEvent[]> = { left: [], right: [] };
  const incomingByReleaseBeat: Record<Hand, Map<number, HandEvent>> = { left: new Map(), right: new Map() };
  // A held start's props are held before it begins: marked as opening holds, and left out of the
  // hands' own events, so the hands rest and then scoop into each first throw.
  for (const events of schedule.eventsByBall.values()) {
    const first = events[0];
    if (first?.beat === 0 && first.value === 2 && Number.isFinite(first.catchBeat)) first.openingHold = true;
  }
  for (const ev of schedule.events) {
    ev.patternBallCount = schedule.ballCount;
    if (ev.value <= 0 || ev.openingHold) continue;
    outgoingByHand[ev.sourceHand].push(ev);
    incomingByReleaseBeat[ev.destinationHand].set(ev.catchBeat, ev);
  }
  outgoingByHand.left.sort((a, b) => a.beat - b.beat);
  outgoingByHand.right.sort((a, b) => a.beat - b.beat);
  const near = { all: nearBeat(schedule.events), left: nearBeat(outgoingByHand.left), right: nearBeat(outgoingByHand.right) };
  return { schedule, near, outgoingByHand, incomingByReleaseBeat };
}

/** Finds the throws from 16 beats before a beat to 16 after, longer than any flight or hold of the gym's patterns. */
function nearBeat(events: readonly HandEvent[]): (beat: number) => HandEvent[] {
  const spans = new Map<number, HandEvent[]>();
  return beat => {
    const span = Math.floor(beat / 8);
    let found = spans.get(span);
    if (!found) spans.set(span, found = events.filter(event => event.beat >= span * 8 - 16 && event.beat < span * 8 + 24));
    return found;
  };
}

/**
 * Leaves a run without mistakes before `from` and after `to`: it goes round in a loop and is joined
 * part way through after a drop, and the hands and props have to be in the same place either side.
 * A stray too wide to reach is brought in to the edge of it: the gym's drops are planned apart.
 */
function steadyEnds(schedule: Schedule, from: number, to: number): void {
  for (const events of schedule.eventsByBall.values()) {
    events.forEach((event, index) => {
      if (event.beat < from || event.beat >= to) {
        delete event.landingError;
        event.competence = 1;
      } else if (event.landingError) {
        const { x, y, z } = event.landingError;
        const within = Math.min(1, 0.42 / Math.max(1e-6, Math.hypot(x, y, z)));
        event.landingError = { x: x * within, y: y * within, z: z * within };
      }
      delete event.missed;
      if (index === 0) return;
      events[index - 1].nextLandingError = event.landingError;
      events[index - 1].nextCompetence = event.competence;
    });
  }
}

/** Beats until every prop of an asynchronous pattern is back at the same throw from the same hand. */
function roundBeats(values: readonly number[]): number {
  let beats = values.length * 2;
  for (let from = 0; from < values.length; from++) {
    if (values[from] === 0) continue;
    let orbit = 0;
    do orbit += values[(from + orbit) % values.length]; while (orbit % values.length !== 0 || (from + orbit) % values.length !== from);
    let both = beats;
    while (both % orbit !== 0) both += beats;
    beats = both;
  }
  return beats;
}

/** Where each prop of a held start sits in its hand, by ball, the first to be thrown on top. */
function startSlots(schedule: Schedule): Map<number, THREE.Vector3> {
  const slots = new Map<number, THREE.Vector3>();
  for (const hand of ["left", "right"] as const) {
    const held = [...schedule.eventsByBall].map(([ballId, events]) => ({ ballId, first: events[0] }))
      .filter(({ first }) => first?.openingHold && first.sourceHand === hand)
      .sort((a, b) => a.first.catchBeat - b.first.catchBeat);
    const offsets = heldBallOffsets(held.length);
    const order = heldBallReleaseSlotOrder(held.length);
    held.forEach(({ ballId }, index) => slots.set(ballId, offsets[order[index]]));
  }
  return slots;
}

/**
 * Where a juggler's pattern is at a moment: which schedule, which beat of it, and which prop
 * (by index into the juggler's props) each of the schedule's balls is.
 */
type GymPhase = { track: GymTrack; beat: number; propOf: (ballId: number) => number };

/**
 * How one drop plays out, worked out once from the pattern. One throw goes wrong (`bad`) and
 * hits a prop already in the air (`hit`), if one is up there to hit; both fall. Every other
 * prop keeps the path it was on and is caught where it was going; no more throws are made.
 */
type GymDropPlan = {
  entry: GymPhase;
  /** Where the juggler stands and faces through the drop. */
  home: THREE.Vector3;
  homeYaw: number;
  /** The beat of the juggler's walk when it went, which sets where their feet are planted. */
  walkBeat: number;
  /** Seconds into the drop of the bad throw, and of the collision (if any). */
  releaseAt: number;
  hitAt: number | undefined;
  /** The throws the fallen props were already on, each followed until `until` (seconds in), when it falls. */
  flights: Map<number, { event: HandEvent; until: number }>;
  /** The juggler (index) it is. */
  actor: number;
  /** How each fallen prop sets off, and the collision that kicks it, for simulating its fall. */
  launches: Map<number, { from: number; body: DroppedProp; kicks: GymKick[] }>;
  /** Other jugglers a fallen prop flies into: who, when (seconds into this drop), where and how fast. */
  knocks: { actor: number; at: number; point: THREE.Vector3; velocity: THREE.Vector3 }[];
  /** The same for the main juggler, only ever found while playing live (see setGymLive). */
  mainHits: { at: number; point: THREE.Vector3; velocity: THREE.Vector3 }[];
  /** For each prop still juggled: its event at the bad throw, and the hand it ends up in. */
  kept: Map<number, { event: HandEvent; hand: Hand; caughtAt: number }>;
  /** Seconds in at which each hand has caught all it is going to. */
  handFree: Record<Hand, number>;
  /** When the juggler sets off to pick up. */
  walkAt: number;
  /** The hand each dropped prop is picked up into. */
  pickHands: Map<number, Hand>;
  /** Which prop each ball of the held start (`cold`) is, once the drop is over. */
  exit: Map<number, number>;
  /** Each fallen prop through its fall, let go when the drop is long past (see fallOf). */
  fall: Map<number, GymFallSample[]> | undefined;
  /** Walking to each fallen prop in turn (nearest first) and back home. */
  legs: { from: THREE.Vector3; to: THREE.Vector3; start: number; end: number; heading: number }[];
  /** Stooping at each to pick it up into `hand`, reaching for `grab`; it is in the hand from `pickAt`. */
  stoops: { prop: number; hand: Hand; grab: THREE.Vector3; start: number; pickAt: number; end: number }[];
  /** When the turn back the way they were going starts, and how long the whole drop takes. */
  turnAt: number;
  duration: number;
  /** When the drop starts: its own time, or later if the drop before it ran on past it. */
  start: number;
};

/**
 * A sound something in a location made at the last update: what it was, how hard (0 to 1), and
 * where (world space), for the renderer to place against its camera.
 */
export type LocationSound = { kind: "catch" | "release" | "squeak" | "drop"; intensity: number; position: THREE.Vector3 };

/** The share of a gym juggler's steps that squeak on the court: now and then, across the hall. */
const GYM_SQUEAK_CHANCE = 0.008;

/** Where a fallen prop is at a moment, in seconds into its drop. */
type GymFallSample = { at: number; position: THREE.Vector3; quaternion: THREE.Quaternion };

/**
 * Adds 18 background jugglers across the open gym court, from beginners chasing three props to
 * people running seven and nine, who juggle balls, clubs and rings using the exact same siteswap scheduler, hand trajectories, wrist/finger IK,
 * club spin physics and planted-stance walking feet as the main juggler. Driven each
 * frame via `group.userData.updateLocation(beat)`.
 */
export function addGymBackgroundJugglers(group: THREE.Group): void {
  finish(buildGymBackgroundJugglers(group));
}

/** `addGymBackgroundJugglers` in steps, a juggler at a time (see buildSteps.ts). */
function* buildGymBackgroundJugglers(group: THREE.Group): Build<void> {
  const configs: readonly {
    cx: number;
    cz: number;
    rx: number;
    rz: number;
    freqX: number;
    freqZ: number;
    phase: number;
    pattern: string;
    prop: "ball" | "club" | "ring";
    color: number;
    style: number;
    skill: SkillLevel["level"];
    nerve?: number;
  }[] = [
    { cx: -2.0, cz: -4.2, rx: 1.5, rz: 2.3, freqX: 0.016, freqZ: 0.032, phase: 0.4, pattern: "3", prop: "club", color: 0xe84838, style: 1, skill: 1 },
    { cx: -5.4, cz: -7.6, rx: 1.4, rz: 2.2, freqX: 0.014, freqZ: 0.014, phase: 2.1, pattern: "7", prop: "ball", color: 0xf4b632, style: 2, skill: 4 },
    { cx: -2.6, cz: 2.4, rx: 1.6, rz: 2.5, freqX: 0.015, freqZ: 0.03, phase: 4.0, pattern: "5", prop: "ring", color: 0x36b878, style: 3, skill: 4 },
    { cx: 1.8, cz: 5.2, rx: 1.5, rz: 2.3, freqX: 0.014, freqZ: 0.028, phase: 1.2, pattern: "5", prop: "club", color: 0x4ca6f8, style: 5, skill: 4 },
    { cx: -6.8, cz: -1.4, rx: 1.2, rz: 2.1, freqX: 0.015, freqZ: 0.015, phase: 0.9, pattern: "7", prop: "ring", color: 0xf06292, style: 0, skill: 4 },
    { cx: -6.4, cz: 6.4, rx: 1.3, rz: 2.2, freqX: 0.013, freqZ: 0.026, phase: 3.1, pattern: "5", prop: "ball", color: 0xff8a3d, style: 4, skill: 2 },
    { cx: -1.4, cz: 9.2, rx: 1.6, rz: 2.0, freqX: 0.016, freqZ: 0.016, phase: 5.0, pattern: "3", prop: "club", color: 0x9c6ade, style: 6, skill: 2 },
    { cx: 4.2, cz: 9.4, rx: 1.5, rz: 1.9, freqX: 0.014, freqZ: 0.028, phase: 2.6, pattern: "9", prop: "ball", color: 0x26c6da, style: 7, skill: 4 },
    { cx: 6.6, cz: 3.4, rx: 1.3, rz: 2.2, freqX: 0.015, freqZ: 0.015, phase: 1.7, pattern: "5", prop: "club", color: 0xd4e157, style: 1, skill: 3 },
    { cx: 1.5, cz: -1.5, rx: 1.3, rz: 1.8, freqX: 0.014, freqZ: 0.028, phase: 4.5, pattern: "3", prop: "ball", color: 0xffca28, style: 2, skill: 1 },
    { cx: 0.6, cz: -8.6, rx: 1.5, rz: 2.0, freqX: 0.015, freqZ: 0.015, phase: 0.2, pattern: "5", prop: "ball", color: 0xef5350, style: 3, skill: 3 },
    { cx: 5.4, cz: -10.8, rx: 1.4, rz: 1.8, freqX: 0.013, freqZ: 0.026, phase: 3.7, pattern: "7", prop: "club", color: 0x42a5f5, style: 4, skill: 4, nerve: 0.1 },
    { cx: -3.6, cz: -13.0, rx: 1.5, rz: 1.4, freqX: 0.015, freqZ: 0.015, phase: 5.5, pattern: "4", prop: "ring", color: 0x66bb6a, style: 5, skill: 2 },
    { cx: -6.8, cz: 11.4, rx: 1.2, rz: 1.8, freqX: 0.014, freqZ: 0.028, phase: 2.3, pattern: "97531", prop: "ball", color: 0xab47bc, style: 6, skill: 5 },
    { cx: 9.4, cz: 8.6, rx: 0.8, rz: 1.9, freqX: 0.014, freqZ: 0.028, phase: 3.3, pattern: "3", prop: "ball", color: 0xec407a, style: 0, skill: 1 },
    { cx: -9.6, cz: 2.8, rx: 0.7, rz: 2.1, freqX: 0.015, freqZ: 0.03, phase: 1.1, pattern: "4", prop: "club", color: 0xff7043, style: 3, skill: 3 },
    { cx: -9.7, cz: -6.4, rx: 0.7, rz: 2.0, freqX: 0.013, freqZ: 0.026, phase: 4.8, pattern: "8", prop: "ball", color: 0x9ccc65, style: 5, skill: 4 },
    { cx: 1.4, cz: 14.9, rx: 2.0, rz: 0.9, freqX: 0.015, freqZ: 0.03, phase: 0.7, pattern: "645", prop: "club", color: 0x26a69a, style: 2, skill: 4 },
  ];

  const { ballGeo, ringGeo, clubBulbGeo, clubKnobGeo, clubHandleGeo, clubTapeGeo, clubCapGeo, whiteMat, darkMat } =
    createPropGeometries();

  const upAxis = new THREE.Vector3(0, 1, 0);
  const zero = new THREE.Vector3();

  const makeActor = (cfg: (typeof configs)[number], idx: number) => {
    setPropType(cfg.prop);
    const juggler = new ProceduralJuggler();
    juggler.propType = cfg.prop;
    const palette = SPECTATOR_PALETTES[cfg.style % SPECTATOR_PALETTES.length];
    juggler.group.traverse((child) => {
      if (child.name === "baseball-cap" && palette.bareHeaded) {
        child.visible = false;
      }
      if (!(child instanceof THREE.Mesh)) return;
      const mat = child.material as THREE.MeshStandardMaterial;
      if (mat.name === "shirt") mat.color.setHex(palette.shirt);
      else if (mat.name === "shorts") mat.color.setHex(palette.shorts);
      else if (child.parent?.name === "baseball-cap") mat.color.setHex(palette.cap);
    });
    // Swap the bending shirt for the rigid chest so all their shirts instance into one draw call
    // and stay out of the scene graph, while keeping full fingers and hands.
    useRigidShirt(juggler.group);
    // Not added to the scene: the rig is posed here and drawn through the instanced crowd
    // below, one draw per body part for all of the background jugglers together.

    const parsed = parseSiteswap(cfg.pattern);
    const period = parsed.values.length;
    const maxThrow = Math.max(...parsed.values);
    // The loop ends with every prop back where it began. Below solid the throws wander, so it is
    // longer before the same mistakes come round.
    const round = roundBeats(parsed.values);
    const loopBeats = round * Math.ceil((cfg.skill < 4 ? 180 : 45) / round);
    const schedule = buildSchedule(parsed, { durationBeats: 16 + loopBeats + 24 });
    const individualVariation = 1 + ((idx % 5) - 2) * 0.025;
    const spb = 60 / (defaultTempoForSiteswap(parsed.values) * individualVariation);
    const loop = trackOf(schedule);
    const { outgoingByHand, incomingByReleaseBeat } = loop;
    // After picking up a drop the juggler starts again from the props held in the hands, as a
    // juggler does, then runs on into the loop above once the pattern has settled: at beat
    // `warm` of the start the loop takes over at `join`, a beat with the same throw and hand.
    const warm = 4 + schedule.ballCount + 2 * maxThrow + 2 * period;
    const cold = trackOf(buildSchedule(parsed, { coldStart: true, durationBeats: warm + 32 }));
    let join = 16 + 2 * maxThrow;
    while (((join - (warm - 4)) % period + period) % period !== 0 || (join - warm) % 2 !== 0) join += 1;
    if (cfg.skill < 4) planWobble(schedule, SKILL_LEVELS[cfg.skill - 1].percent / 100, -1, idx);
    steadyEnds(schedule, join + 2, 16 + loopBeats - maxThrow - 2);
    steadyEnds(cold.schedule, Infinity, Infinity);
    // Which loop prop each started prop is from `join` on: the one making the same throw.
    const coldFromLoop = new Map<number, number>();
    for (const [ballId, events] of cold.schedule.eventsByBall) {
      const current = [...events].reverse().find(ev => ev.beat <= warm && ev.value > 0);
      if (!current) continue;
      const twin = schedule.events.find(ev => ev.beat === current.beat - warm + join && ev.value === current.value);
      if (twin) coldFromLoop.set(twin.ballId, ballId);
    }

    const props = Array.from({ length: schedule.ballCount }, () => {
      const obj = createBackgroundPropObject(
        cfg.prop,
        cfg.color,
        ballGeo,
        ringGeo,
        clubBulbGeo,
        clubKnobGeo,
        clubHandleGeo,
        clubTapeGeo,
        clubCapGeo,
        whiteMat,
        darkMat,
      );
      // Drawn through the instanced crowd too (see below).
      return obj;
    });

    return {
      cfg,
      juggler,
      schedule,
      loopBeats,
      spb,
      outgoingByHand,
      incomingByReleaseBeat,
      loop,
      cold,
      startSlots: startSlots(cold.schedule),
      warm,
      join,
      coldFromLoop,
      props,
    };
  };
  const actors: ReturnType<typeof makeActor>[] = [];
  for (const [idx, cfg] of configs.entries()) {
    // The prop type is the page's own, borrowed while each rig is made: it is put back
    // before any pause, so the stage never draws with another's.
    const prevProp = currentPropType;
    actors.push(makeActor(cfg, idx));
    setPropType(prevProp);
    yield "gym: juggler";
  }

  // The jugglers and their props are drawn as instanced crowds: one draw per body or prop
  // part for every background juggler together, refreshed from the posed rigs each frame,
  // instead of a draw per part per juggler (and the same again for shadows). The hall's key
  // light covers the whole court with its shadow (see LOCATION_LOOKS), so each casts one.
  const crowd = new THREE.Group();
  crowd.userData.animated = true;
  group.add(crowd);
  const syncJugglers = instanceLookalikes(crowd, actors.map(actor => actor.juggler.group), true);
  const syncs = [(posed: boolean[]) => syncJugglers(slot => posed[slot])];
  for (const prop of ["ball", "club", "ring"] as const) {
    const owners = actors.flatMap((actor, index) => actor.cfg.prop === prop ? actor.props.map(() => index) : []);
    if (owners.length === 0) continue;
    const sync = instanceLookalikes(crowd, actors.filter(actor => actor.cfg.prop === prop).flatMap(actor => actor.props), true);
    syncs.push(posed => sync(slot => posed[owners[slot]]));
  }
  yield "gym: crowd";

  // Scratch math objects reused across the background jugglers each frame to avoid GC churn.
  const ringYawQuat = new THREE.Quaternion().setFromAxisAngle(upAxis, Math.PI * 0.5);
  const scratchRootQuat = new THREE.Quaternion();
  const scratchClubQuat = new THREE.Quaternion();
  const scratchFlightQuat = new THREE.Quaternion();
  const scratchHandle = new THREE.Vector3();
  const scratchHandle2 = new THREE.Vector3();
  const scratchInHand = new THREE.Vector3();
  const scratchFromFoot = new THREE.Vector3();
  const scratchToFoot = new THREE.Vector3();
  const scratchLeftFoot = new THREE.Vector3();
  const scratchRightFoot = new THREE.Vector3();
  const scratchLeftVel = new THREE.Vector3();
  const scratchRightVel = new THREE.Vector3();

  const samplePosition = (
    cfg: (typeof configs)[number],
    b: number,
  ): { x: number; z: number; yaw: number } => {
    const tX = b * cfg.freqX + cfg.phase;
    const tZ = b * cfg.freqZ + cfg.phase;
    const x = cfg.cx + cfg.rx * Math.sin(tX);
    const z = cfg.cz + cfg.rz * Math.cos(tZ);
    const dx = cfg.rx * cfg.freqX * Math.cos(tX);
    const dz = -cfg.rz * cfg.freqZ * Math.sin(tZ);
    const yaw = dx * dx + dz * dz > 1e-9 ? Math.atan2(dx, dz) : 0;
    return { x, z, yaw };
  };

  const samplePlantedFoot = (
    cfg: (typeof configs)[number],
    hand: Hand,
    b: number,
    out = new THREE.Vector3(),
  ): THREE.Vector3 => {
    const offset = hand === "left" ? 0 : 2;
    const u = (((b - offset) % 4) + 4) % 4;
    const cycleStart = b - u;
    const hipX = hand === "left" ? 0.1625 : -0.1625;
    const restZ = -0.025;
    const stanceAt = (sampleBeat: number, target: THREE.Vector3): THREE.Vector3 => {
      const p = samplePosition(cfg, sampleBeat);
      return target.set(hipX, 0, restZ)
        .applyAxisAngle(upAxis, p.yaw)
        .set(target.x + p.x, 0, target.z + p.z);
    };
    const toPos = stanceAt(cycleStart + 3, scratchToFoot);
    if (u >= 2) {
      return out.copy(toPos);
    }
    const fromPos = stanceAt(cycleStart - 1, scratchFromFoot);
    const swingPhase = u / 2;
    const s = swingPhase * swingPhase * (3 - 2 * swingPhase);
    out.lerpVectors(fromPos, toPos, s);
    const stepLen = fromPos.distanceTo(toPos);
    const liftHeight = Math.min(0.055, stepLen * 0.22);
    out.y = liftHeight * Math.sin(swingPhase * Math.PI);
    return out;
  };

  // Each of them drops now and then, the less skilled and those with the most props oftenest: a
  // throw goes wrong and hits a prop already in the air, the two fall, and every other prop
  // carries on along its own path and is caught, all but one or two of a high number. The
  // juggler waits for the fallen props to come to rest, walks over and picks each up, walks back
  // to where they were and starts again from the props in their hands. Their own clock stands
  // still through the drop, so their path picks up exactly where it left off. Seeded, so an
  // export of the same routine has the same drops.
  const drops: GymDrop[] = [];
  for (const [actor, { cfg, schedule }] of actors.entries()) {
    const random = seededRandom(20261124 + actor * 977);
    const gap = GYM_DROP_GAP[cfg.skill] / (1 + GYM_DROP_PER_PROP * Math.max(0, schedule.ballCount - 5));
    for (let time = 4 + random() * gap; time < 3 * 3600; time += GYM_DROP_REST + random() * 2 * Math.max(4, gap - GYM_DROP_REST)) {
      drops.push({ actor, start: time, prop: random(), direction: random() * Math.PI * 2 });
    }
  }
  drops.sort((a, b) => a.start - b.start);
  // When each drop happens, and the figures and their props, for checking the hall.
  group.userData.gymDrops = drops;
  group.userData.gymFigures = actors.map(({ cfg, juggler, props }) => ({ pattern: cfg.pattern, prop: cfg.prop, skill: cfg.skill, figure: juggler.group, props }));
  const plansByActor: GymDropPlan[][] = configs.map(() => []);
  /** Drops still to be worked out, soonest first: the seeded ones, and knocks from falling props. */
  let queue: GymDrop[] = [];
  /**
   * Whether the main juggler takes part: hit by the gym's falling props, and knocking the gym's
   * jugglers with their own. Only while playing live; routines and exports leave them out, so
   * those always come out the same.
   */
  let live = false;
  /** Where the main juggler is, and their dropped props, as the renderer last said (world space). */
  let mainJuggler: { position: THREE.Vector3; dropped: { position: THREE.Vector3; velocity: THREE.Vector3 }[] } | undefined;
  let lastTime = 0;
  const enqueue = (drop: GymDrop): void => {
    const index = queue.findIndex(other => other.start > drop.start);
    if (index < 0) queue.push(drop); else queue.splice(index, 0, drop);
  };
  /** Forgets every drop worked out, to work them out again from the start. */
  const resetPlans = (): void => {
    for (const plans of plansByActor) plans.length = 0;
    queue = [...drops];
  };
  resetPlans();

  /**
   * Works out the drops in the order they happen, up to `time`, so a prop that falls into
   * another juggler can make them drop in turn. A juggler's own drop waits until a moment after
   * the one before it is over if that ran on past it; a knock while they are still dealing with
   * one is shrugged off.
   */
  const planUpTo = (time: number): void => {
    while (queue.length > 0 && queue[0].start <= time) {
      const drop = queue.shift()!;
      const plans = plansByActor[drop.actor];
      const previous = plans.at(-1);
      const end = previous ? previous.start + previous.duration : -Infinity;
      if (drop.knock ? drop.start < end : drop.start < end + 2) {
        if (!drop.knock) enqueue({ ...drop, start: end + 2 });
        continue;
      }
      const plan = clearestPlan(drop, plans);
      plans.push(plan);
      for (const knock of plan.knocks) {
        enqueue({ actor: knock.actor, start: plan.start + knock.at, prop: 0, direction: 0, knock: { point: knock.point, velocity: knock.velocity } });
      }
    }
  };
  /** Seconds a juggler has spent dealing with drops by `time`: their own clock runs that much behind. */
  const pausedBefore = (plans: readonly GymDropPlan[], time: number): number => {
    let sum = 0;
    for (const plan of plans) {
      if (plan.start >= time) break;
      sum += Math.min(time - plan.start, plan.duration);
    }
    return sum;
  };
  const activePlan = (plans: readonly GymDropPlan[], time: number): GymDropPlan | undefined =>
    plans.find(plan => time >= plan.start && time < plan.start + plan.duration);
  /** The last drop this juggler has finished dealing with by `time`. */
  const lastPlanBefore = (plans: readonly GymDropPlan[], time: number): GymDropPlan | undefined => {
    let found: GymDropPlan | undefined;
    for (const plan of plans) {
      if (plan.start + plan.duration > time) break;
      found = plan;
    }
    return found;
  };
  const wrap = (value: number, size: number): number => ((value % size) + size) % size;
  const ease = (u: number): number => { const c = THREE.MathUtils.clamp(u, 0, 1); return c * c * (3 - 2 * c); };
  const blendAngle = (from: number, to: number, u: number): number =>
    from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * THREE.MathUtils.clamp(u, 0, 1);
  /** The beat of the juggler's walk at `time`, which sets where they are on their path. */
  const walkBeatAt = (actorIndex: number, plans: readonly GymDropPlan[], time: number): number =>
    (time - pausedBefore(plans, time)) * 2.15 + actors[actorIndex].cfg.phase * 1.9;

  /** Where a juggler's pattern is at `time`, outside a drop. */
  const phaseAt = (actorIndex: number, plans: readonly GymDropPlan[], time: number): GymPhase => {
    const actor = actors[actorIndex];
    const previous = lastPlanBefore(plans, time);
    if (!previous) {
      const rawBeat = (time - pausedBefore(plans, time)) / actor.spb + actor.cfg.phase * 3.7;
      return { track: actor.loop, beat: 16 + wrap(rawBeat, actor.loopBeats), propOf: id => id };
    }
    // Started again from the hands after the last drop, then on into the loop.
    const exit = previous.exit;
    const since = (time - previous.start - previous.duration) / actor.spb;
    if (since < actor.warm) return { track: actor.cold, beat: since, propOf: id => exit.get(id) ?? id };
    return {
      track: actor.loop,
      beat: 16 + wrap(actor.join - 16 + since - actor.warm, actor.loopBeats),
      propOf: id => exit.get(actor.coldFromLoop.get(id) ?? id) ?? id,
    };
  };

  /**
   * Follows a fallen prop from `from` (seconds into its drop) until it has lain still for half a
   * second, giving it each kick's velocity and spin at its moment (a collision). `bump`, looked
   * at every few steps, can bounce it off something; each bounce is added to `kicks`, so the fall
   * comes out the same when it is simulated again from them alone.
   */
  const simulateFall = (
    kind: DropKind,
    start: DroppedProp,
    from: number,
    kicks: GymKick[],
    bump?: (at: number, body: DroppedProp) => GymKick | undefined,
  ): { samples: GymFallSample[]; restAt: number } => {
    const body: DroppedProp = {
      position: start.position.clone(),
      velocity: start.velocity.clone(),
      angularVelocity: start.angularVelocity.clone(),
      quaternion: start.quaternion.clone(),
    };
    const pending = [...kicks].sort((a, b) => a.at - b.at);
    const samples: GymFallSample[] = [{ at: from, position: body.position.clone(), quaternion: body.quaternion.clone() }];
    let at = from;
    let still = 0;
    let steps = 0;
    while (at < from + GYM_FALL_LONGEST && still < 0.5) {
      while (pending.length > 0 && at >= pending[0].at - 1e-9) {
        const kick = pending.shift()!;
        body.velocity.copy(kick.velocity);
        body.angularVelocity.copy(kick.spin);
      }
      const next = pending[0];
      const step = next && at + GYM_FALL_STEP > next.at ? Math.max(next.at - at, 1e-6) : GYM_FALL_STEP;
      stepDroppedProp(kind, body, step);
      at += step;
      steps += 1;
      still = body.velocity.length() < 0.02 && body.angularVelocity.length() < 0.3 ? still + step : 0;
      if (bump && steps % 4 === 0) {
        const bounce = bump(at, body);
        if (bounce) {
          kicks.push(bounce);
          body.velocity.copy(bounce.velocity);
          body.angularVelocity.copy(bounce.spin);
        }
      }
      // Kept at 120 a second.
      if (steps % 2 === 0) {
        samples.push({ at, position: body.position.clone(), quaternion: body.quaternion.clone() });
      }
    }
    samples.push({ at, position: body.position.clone(), quaternion: body.quaternion.clone() });
    return { samples, restAt: at - still };
  };
  /** Where a fallen prop is at `at`, between the samples either side. */
  const fallSample = (samples: GymFallSample[], at: number): { position: THREE.Vector3; quaternion: THREE.Quaternion } => {
    if (at <= samples[0].at) return samples[0];
    const last = samples[samples.length - 1];
    if (at >= last.at) return last;
    let low = 0;
    let high = samples.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (samples[middle].at <= at) low = middle; else high = middle;
    }
    const a = samples[low];
    const b = samples[high];
    const u = (at - a.at) / Math.max(1e-9, b.at - a.at);
    return {
      position: a.position.clone().lerp(b.position, u),
      quaternion: a.quaternion.clone().slerp(b.quaternion, u),
    };
  };
  /** A drop's falls, simulated again if they were let go to save memory. */
  const fallOf = (plan: GymDropPlan): Map<number, GymFallSample[]> => {
    if (!plan.fall) {
      plan.fall = new Map();
      for (const [prop, launch] of plan.launches) {
        plan.fall.set(prop, simulateFall(actors[plan.actor].cfg.prop, launch.body, launch.from, launch.kicks).samples);
      }
    }
    return plan.fall;
  };

  /** Where a juggler is standing, `elapsed` seconds into one of their drops. */
  const dropBodyAt = (plan: GymDropPlan, elapsed: number): THREE.Vector3 => {
    for (const leg of plan.legs) {
      if (elapsed < leg.start) break;
      if (elapsed < leg.end) return leg.from.clone().lerp(leg.to, ease((elapsed - leg.start) / (leg.end - leg.start)));
      if (leg === plan.legs.at(-1) || elapsed < plan.legs[plan.legs.indexOf(leg) + 1].start) return leg.to.clone();
    }
    return plan.home.clone();
  };
  /** Where a juggler is standing at `time`, from the drops worked out so far. */
  const bodyAt = (actorIndex: number, time: number): THREE.Vector3 => {
    const plans = plansByActor[actorIndex];
    const plan = activePlan(plans, time);
    if (plan) return dropBodyAt(plan, time - plan.start);
    const root = samplePosition(actors[actorIndex].cfg, walkBeatAt(actorIndex, plans, time));
    return new THREE.Vector3(root.x, 0, root.z);
  };
  /** How near a flying prop has to come to a juggler's middle to hit them, and over what height. */
  const BODY_RADIUS = 0.28;
  const BODY_LOW = 0.3;
  const BODY_HIGH = 1.85;
  /**
   * A prop hitting a juggler standing at `centre`: it bounces off, losing most of its speed into
   * them. Undefined if it is not touching them, or is already moving away.
   */
  const bounceOffBody = (position: THREE.Vector3, velocity: THREE.Vector3, centre: THREE.Vector3): THREE.Vector3 | undefined => {
    if (position.y < BODY_LOW || position.y > BODY_HIGH) return undefined;
    const offset = position.clone().sub(centre).setY(0);
    const distance = offset.length();
    if (distance > BODY_RADIUS || distance < 1e-6) return undefined;
    const normal = offset.divideScalar(distance);
    const towards = velocity.dot(normal);
    if (towards >= 0) return undefined;
    return velocity.clone().addScaledVector(normal, -towards * 1.3).multiplyScalar(0.8);
  };

  /** Works out how a drop plays out (see GymDropPlan). */
  const makePlan = (actorIndex: number, episode: GymDrop, start: number, plans: readonly GymDropPlan[]): GymDropPlan => {
    const actor = actors[actorIndex];
    const { cfg, spb, cold } = actor;
    const entry = phaseAt(actorIndex, plans, start);
    const walkBeat = walkBeatAt(actorIndex, plans, start);
    const root = samplePosition(cfg, walkBeat);
    const home = new THREE.Vector3(root.x, 0, root.z);
    const toWorld = (local: THREE.Vector3): THREE.Vector3 => local.applyAxisAngle(upAxis, root.yaw).add(home);
    const rootQuat = new THREE.Quaternion().setFromAxisAngle(upAxis, root.yaw);
    const { schedule } = entry.track;
    const secondsAt = (beat: number): number => (beat - entry.beat) * spb;
    const previousSetProp = currentPropType;
    const previousFit = liveFit();
    setPropType(cfg.prop);
    setLiveFit({ ...USUAL_FIT, catchWidth: defaultCatchWidthCm(cfg.prop, actor.schedule.ballCount) / 100 });

    // How it starts: a throw of their own that goes wrong, the next real throw from here; or,
    // knocked, straight away.
    const badEvent = episode.knock ? undefined : schedule.events
      .filter(ev => ev.value > 2 && !isHoldEvent(ev) && throwReleaseBeat(ev) >= entry.beat + 0.25)
      .reduce((a, b) => (throwReleaseBeat(b) < throwReleaseBeat(a) ? b : a));
    const releaseBeat = badEvent ? throwReleaseBeat(badEvent) : entry.beat;
    const releaseAt = secondsAt(releaseBeat);
    /** How a prop is turned leaving a hand, in the world. */
    const releaseQuaternion = (hand: Hand): THREE.Quaternion => {
      if (cfg.prop === "club") {
        const inward = hand === "right" ? 0.3 : -0.3;
        return rootQuat.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.2, inward, inward)));
      }
      if (cfg.prop === "ring") return rootQuat.clone().multiply(new THREE.Quaternion().setFromAxisAngle(upAxis, Math.PI * 0.5));
      return new THREE.Quaternion();
    };

    // Every ball's event at that moment.
    const eventsNow = new Map<number, HandEvent>();
    for (const [ballId, events] of schedule.eventsByBall) {
      const ev = eventAtBeat(events, releaseBeat);
      if (ev) eventsNow.set(ballId, ev);
    }
    const flying = (ev: HandEvent): boolean =>
      !isHoldEvent(ev) && releaseBeat >= throwReleaseBeat(ev) && releaseBeat < throwContactBeat(ev) &&
      throwContactBeat(ev) > throwReleaseBeat(ev);

    const side = new THREE.Vector3(Math.cos(episode.direction), 0, Math.sin(episode.direction));
    const launches: GymDropPlan["launches"] = new Map();
    let bad: number;
    let hitAt: number | undefined;
    const flights: GymDropPlan["flights"] = new Map();
    if (!badEvent) {
      // Knocked: the prop nearest where it struck is sent on its way with some of the blow, in
      // the air or out of the hand.
      const knock = episode.knock!;
      const dBeat = 0.02;
      const where = [...eventsNow].map(([ballId, ev]) => {
        if (flying(ev)) {
          const position = toWorld(sampleThrow(ev, releaseBeat, spb));
          const velocity = toWorld(sampleThrow(ev, releaseBeat + dBeat, spb))
            .sub(toWorld(sampleThrow(ev, releaseBeat - dBeat, spb)))
            .divideScalar(2 * dBeat * spb);
          return { ballId, position, velocity, hand: ev.destinationHand };
        }
        const hand = isHoldEvent(ev) || releaseBeat < throwReleaseBeat(ev) ? ev.sourceHand : ev.destinationHand;
        const track = entry.track;
        const position = toWorld(sampleHandTarget(hand, track.outgoingByHand[hand], track.incomingByReleaseBeat[hand], releaseBeat, spb));
        return { ballId, position, velocity: new THREE.Vector3(), hand };
      });
      where.sort((a, b) => a.position.distanceTo(knock.point) - b.position.distanceTo(knock.point));
      const struck = where[0];
      bad = entry.propOf(struck.ballId);
      const blow = knock.velocity.clone().setY(0);
      launches.set(bad, {
        from: 0,
        body: {
          position: struck.position,
          velocity: struck.velocity.clone().addScaledVector(blow, 0.5).add(new THREE.Vector3(0, 0.8, 0)),
          angularVelocity: new THREE.Vector3().crossVectors(upAxis, blow).multiplyScalar(4),
          quaternion: releaseQuaternion(struck.hand),
        },
        kicks: [],
      });
    } else {
      bad = entry.propOf(badEvent.ballId);
      const badFrom = toWorld(sampleThrow(badEvent, releaseBeat, spb));
      const badSpin = cfg.prop === "club"
        ? new THREE.Vector3(Math.cos(root.yaw), 0, -Math.sin(root.yaw)).multiplyScalar(-8)
        : new THREE.Vector3();
      // What it hits: the prop up there longest still to fly, so there is time to reach it.
      const target = [...eventsNow]
        .filter(([ballId, ev]) => ballId !== badEvent.ballId && flying(ev) && throwContactBeat(ev) > releaseBeat + 1.2)
        .sort((a, b) => throwContactBeat(b[1]) - throwContactBeat(a[1]))[0];
      const badVelocity = new THREE.Vector3();
      if (target) {
        const [hitBall, event] = target;
        const hit = entry.propOf(hitBall);
        const flight = throwContactBeat(event) - releaseBeat;
        const hitBeat = releaseBeat + THREE.MathUtils.clamp(flight * 0.4, 0.6, flight - 0.6);
        hitAt = secondsAt(hitBeat);
        flights.set(hit, { event, until: hitAt });
        const t = hitAt - releaseAt;
        const hitFrom = toWorld(sampleThrow(event, hitBeat, spb));
        // The bad throw is aimed, wrongly, so it meets the other prop side on: under gravity
        // alone it arrives touching it, `contact` apart.
        const contact = cfg.prop === "ball" ? BALL_RADIUS_METRES * 2 : 0.09;
        const aim = hitFrom.clone().addScaledVector(side, contact);
        badVelocity.copy(aim).sub(badFrom).addScaledVector(upAxis, 0.5 * EARTH_GRAVITY_METRES_PER_SECOND_SQUARED * t * t).divideScalar(t);
        const dBeat = 0.02;
        const hitVelocity = toWorld(sampleThrow(event, hitBeat + dBeat, spb))
          .sub(toWorld(sampleThrow(event, hitBeat - dBeat, spb)))
          .divideScalar(2 * dBeat * spb);
        const badAtHit = badVelocity.clone().addScaledVector(upAxis, -EARTH_GRAVITY_METRES_PER_SECOND_SQUARED * t);
        // Equal masses meeting along the line between them: each takes the same impulse, opposite ways.
        const normal = side.clone().negate();
        const closing = Math.max(0.6, badAtHit.clone().sub(hitVelocity).dot(normal));
        const impulse = normal.clone().multiplyScalar(((1 + GYM_PROP_RESTITUTION) / 2) * closing);
        const twist = new THREE.Vector3().crossVectors(normal, upAxis).multiplyScalar(6);
        let hitQuaternion = releaseQuaternion(event.destinationHand);
        if (cfg.prop === "club") {
          const releaseLocal = new THREE.Quaternion().setFromEuler(
            new THREE.Euler(-0.2, event.sourceHand === "right" ? 0.3 : -0.3, event.sourceHand === "right" ? 0.3 : -0.3),
          );
          const catchLocal = releaseLocal.clone();
          if (event.sourceHand !== event.destinationHand) catchLocal.set(catchLocal.x, -catchLocal.y, -catchLocal.z, catchLocal.w);
          const local = sampleClubFlightOrientation(
            releaseLocal, catchLocal,
            clubFlightPlaneNormal(clubFlightAxis(event.style, event.value, event.sourceHand, event.destinationHand)),
            (hitBeat - throwReleaseBeat(event)) / (throwContactBeat(event) - throwReleaseBeat(event)),
            clubFlightTurns(event.value, event.style, event.patternBallCount, event.spin),
            new THREE.Quaternion(),
          );
          hitQuaternion = rootQuat.clone().multiply(local);
        }
        launches.set(bad, {
          from: releaseAt,
          body: { position: badFrom, velocity: badVelocity, angularVelocity: badSpin, quaternion: releaseQuaternion(badEvent.sourceHand) },
          kicks: [{ at: hitAt, velocity: badAtHit.clone().sub(impulse), spin: badSpin.clone().sub(twist) }],
        });
        launches.set(hit, {
          from: hitAt,
          body: { position: hitFrom, velocity: hitVelocity.clone().add(impulse), angularVelocity: twist, quaternion: hitQuaternion },
          kicks: [],
        });
      } else {
        // Nothing up there to hit: the throw just goes astray, out to the side.
        badVelocity.copy(side).multiplyScalar(1.2).addScaledVector(upAxis, 2.5);
        launches.set(bad, {
          from: releaseAt,
          body: { position: badFrom, velocity: badVelocity, angularVelocity: badSpin, quaternion: releaseQuaternion(badEvent.sourceHand) },
          kicks: [],
        });
      }
    }

    // With a high number up, one or two more slip through the hands in the scramble.
    if (badEvent) {
      const scrambled = [...eventsNow]
        .filter(([ballId, ev]) => !launches.has(entry.propOf(ballId)) && ballId !== badEvent.ballId && flying(ev) && throwContactBeat(ev) > releaseBeat + 0.8)
        .sort((a, b) => throwContactBeat(b[1]) - throwContactBeat(a[1]))
        .slice(0, Math.floor(Math.max(0, actor.schedule.ballCount - 5) / 2 + 0.5));
      for (const [ballId, event] of scrambled) {
        const contactBeat = throwContactBeat(event);
        const until = secondsAt(contactBeat) - 0.03;
        const at = contactBeat - 0.03 / spb;
        const position = toWorld(sampleThrow(event, at, spb));
        const before = toWorld(sampleThrow(event, at - 0.02, spb));
        // Off the fingers, out in front.
        const velocity = position.clone().sub(before).divideScalar(0.02 * spb).multiplyScalar(0.55)
          .add(new THREE.Vector3(Math.sin(root.yaw), 0, Math.cos(root.yaw)).multiplyScalar(0.5 + episode.prop * 0.6))
          .addScaledVector(side, 0.4);
        const prop = entry.propOf(ballId);
        flights.set(prop, { event, until });
        launches.set(prop, {
          from: until,
          body: { position, velocity, angularVelocity: new THREE.Vector3().crossVectors(upAxis, velocity).multiplyScalar(2), quaternion: releaseQuaternion(event.destinationHand) },
          kicks: [],
        });
      }
    }

    // The falls. A prop that flies into another juggler bounces off them and knocks them in
    // turn; into the main juggler too, while playing live.
    const knocks: GymDropPlan["knocks"] = [];
    const mainHits: GymDropPlan["mainHits"] = [];
    const neighbours = actors.map((_, index) => index)
      .filter(index => index !== actorIndex && bodyAt(index, start).distanceTo(home) < 6);
    group.updateWorldMatrix(true, false);
    const mainAt = live && mainJuggler ? group.worldToLocal(mainJuggler.position.clone()).setY(0) : undefined;
    const struck = new Set<number>();
    let mainStruck = false;
    const bump = (at: number, body: DroppedProp): GymKick | undefined => {
      // Off the front of the bleachers.
      const { x, z } = body.position;
      if (Math.abs(x) > GYM_BLEACHER_X && Math.abs(z) < GYM_BLEACHER_Z && body.position.y < 1.9 && body.velocity.x * x > 0) {
        const velocity = body.velocity.clone();
        velocity.x *= -0.4;
        return { at, velocity, spin: body.angularVelocity.clone().multiplyScalar(0.5) };
      }
      // Off the walls, and the kit along the foot of them.
      const outX = Math.abs(x) > HALL.width / 2 - 1.9 && body.velocity.x * x > 0;
      const outZ = Math.abs(z) > HALL.length / 2 - 1.3 && body.velocity.z * z > 0;
      if (outX || outZ) {
        const velocity = body.velocity.clone();
        if (outX) velocity.x *= -0.4;
        if (outZ) velocity.z *= -0.4;
        return { at, velocity, spin: body.angularVelocity.clone().multiplyScalar(0.5) };
      }
      if (body.position.y < BODY_LOW || body.position.y > BODY_HIGH) return undefined;
      for (const other of neighbours) {
        const velocity = bounceOffBody(body.position, body.velocity, bodyAt(other, start + at));
        if (!velocity) continue;
        if (!struck.has(other)) {
          struck.add(other);
          knocks.push({ actor: other, at, point: body.position.clone(), velocity: body.velocity.clone() });
        }
        return { at, velocity, spin: body.angularVelocity.clone().multiplyScalar(0.5) };
      }
      const velocity = mainAt && bounceOffBody(body.position, body.velocity, mainAt);
      if (velocity) {
        if (!mainStruck) {
          mainStruck = true;
          mainHits.push({ at, point: body.position.clone(), velocity: body.velocity.clone() });
        }
        return { at, velocity, spin: body.angularVelocity.clone().multiplyScalar(0.5) };
      }
      return undefined;
    };
    const fall = new Map<number, GymFallSample[]>();
    const restAt = new Map<number, number>();
    for (const [prop, launch] of launches) {
      const result = simulateFall(cfg.prop, launch.body, launch.from, launch.kicks, bump);
      fall.set(prop, result.samples);
      restAt.set(prop, result.restAt);
    }

    // Everything else carries on: what is in the air is caught where it was going, and what
    // is in the hands stays there, as no more throws are made.
    const kept = new Map<number, { event: HandEvent; hand: Hand; caughtAt: number }>();
    const handFree: Record<Hand, number> = { left: releaseAt, right: releaseAt };
    for (const [ballId, ev] of eventsNow) {
      const prop = entry.propOf(ballId);
      if (launches.has(prop)) continue;
      if (flying(ev)) {
        const caughtAt = secondsAt(throwContactBeat(ev));
        kept.set(prop, { event: ev, hand: ev.destinationHand, caughtAt });
        handFree[ev.destinationHand] = Math.max(handFree[ev.destinationHand], caughtAt);
      } else {
        const hand = isHoldEvent(ev) || releaseBeat < throwReleaseBeat(ev) ? ev.sourceHand : ev.destinationHand;
        kept.set(prop, { event: ev, hand, caughtAt: -Infinity });
      }
    }
    const nerve = seededRandom(Math.floor(start * 977) + actorIndex)() < (cfg.nerve ?? 0) ? 20 : 0;
    const walkAt = Math.max(Math.max(handFree.left, handFree.right) + 0.5, Math.max(hitAt ?? releaseAt, ...[...flights.values()].map(flight => flight.until)) + 1) + nerve;

    // The fallen props go into whichever hands leave the props split as the held start wants them.
    const startHand = (ballId: number): Hand => cold.schedule.eventsByBall.get(ballId)?.[0]?.sourceHand ?? "right";
    const wanted: Record<Hand, number> = { left: 0, right: 0 };
    for (const ballId of cold.schedule.eventsByBall.keys()) wanted[startHand(ballId)] += 1;
    const have: Record<Hand, number> = { left: 0, right: 0 };
    for (const keep of kept.values()) have[keep.hand] += 1;
    const pickHands = new Map<number, Hand>();
    for (const prop of launches.keys()) {
      const hand: Hand = wanted.right - have.right >= wanted.left - have.left ? "right" : "left";
      pickHands.set(prop, hand);
      have[hand] += 1;
    }
    const pool: Record<Hand, number[]> = { left: [], right: [] };
    for (const [prop, keep] of kept) pool[keep.hand].push(prop);
    for (const [prop, hand] of pickHands) pool[hand].push(prop);
    const exit = new Map<number, number>();
    for (const ballId of cold.schedule.eventsByBall.keys()) {
      const hand = startHand(ballId);
      exit.set(ballId, pool[hand].shift() ?? pool[hand === "left" ? "right" : "left"].shift()!);
    }

    // The walk: to each fallen prop where it came to rest, nearest first, a step short of it
    // with it in front of the hand that picks it up, stooping once it is still; then home.
    const legs: GymDropPlan["legs"] = [];
    const stoops: GymDropPlan["stoops"] = [];
    let at = walkAt;
    let here = home.clone();
    let facing = root.yaw;
    const walkTo = (to: THREE.Vector3): void => {
      const length = here.distanceTo(to);
      const heading = length > 0.05 ? Math.atan2(to.x - here.x, to.z - here.z) : facing;
      const duration = Math.max(GYM_SHORTEST_WALK, length / GYM_WALK_SPEED);
      legs.push({ from: here.clone(), to: to.clone(), start: at, end: at + duration, heading });
      at += duration;
      here = to.clone();
      facing = heading;
    };
    const grabOf = (prop: number): THREE.Vector3 => {
      const rest = fall.get(prop)!.at(-1)!;
      return cfg.prop === "club"
        ? rest.position.clone().add(new THREE.Vector3(0, CLUB_GRIP_Y, 0).applyQuaternion(rest.quaternion))
        : rest.position.clone();
    };
    const toPick = [...launches.keys()];
    while (toPick.length > 0) {
      toPick.sort((a, b) => grabOf(a).setY(0).distanceTo(here) - grabOf(b).setY(0).distanceTo(here));
      const prop = toPick.shift()!;
      const hand = pickHands.get(prop)!;
      const grab = grabOf(prop);
      const ground = grab.clone().setY(0);
      const approach = ground.clone().sub(here);
      if (approach.lengthSq() < 1e-6) approach.set(Math.sin(facing), 0, Math.cos(facing));
      approach.normalize();
      const bodyLeft = new THREE.Vector3(approach.z, 0, -approach.x);
      walkTo(ground.addScaledVector(approach, -0.42).addScaledVector(bodyLeft, hand === "left" ? -0.2 : 0.2));
      at = Math.max(at, restAt.get(prop)!);
      stoops.push({ prop, hand, grab, start: at, pickAt: at + GYM_PICKUP_STOOP / 2, end: at + GYM_PICKUP_STOOP });
      at += GYM_PICKUP_STOOP;
    }
    walkTo(home);
    const turnAt = at;
    const duration = turnAt + GYM_TURN_BACK + GYM_RESTART;
    setPropType(previousSetProp);
    setLiveFit(previousFit);

    return {
      actor: actorIndex, start, entry, home, homeYaw: root.yaw, walkBeat, releaseAt, hitAt, flights,
      kept, handFree, walkAt, pickHands, exit, launches, fall, legs, stoops, turnAt, duration, knocks, mainHits,
    };
  };

  /** How near the walk of a drop comes to anyone else in the hall, the main juggler's place or the bleachers. */
  const walkClearance = (plan: GymDropPlan): number => {
    let clearance = Infinity;
    for (let elapsed = plan.walkAt; elapsed < plan.turnAt; elapsed += 0.25) {
      const body = dropBodyAt(plan, elapsed);
      if (Math.abs(body.x) > GYM_BLEACHER_X - 0.3 && Math.abs(body.z) < GYM_BLEACHER_Z + 0.3) return 0;
      clearance = Math.min(clearance, Math.hypot(body.x - GYM_MAIN_PLACE.x, body.z - GYM_MAIN_PLACE.z) - 1);
      for (let other = 0; other < actors.length; other++) {
        if (other !== plan.actor) clearance = Math.min(clearance, bodyAt(other, plan.start + elapsed).distanceTo(body));
      }
    }
    return clearance;
  };
  /** The drop played out so that the walk keeps clear of everyone: with the props knocked another way if need be. */
  const clearestPlan = (drop: GymDrop, plans: readonly GymDropPlan[]): GymDropPlan => {
    let best = makePlan(drop.actor, drop, drop.start, plans);
    if (drop.knock) return best;
    let clearance = walkClearance(best);
    for (let turn = 1; turn < 10 && clearance < 1; turn++) {
      const plan = makePlan(drop.actor, { ...drop, direction: drop.direction + turn * 2.4 }, drop.start, plans);
      const clear = walkClearance(plan);
      if (clear > clearance) [best, clearance] = [plan, clear];
    }
    return best;
  };

  /** The same kind of throw between the same hands: a prop's catch carries on as the loop comes round to it. */
  const sameThrow = (a: HandEvent | undefined, b: HandEvent): boolean =>
    a === b || (a !== undefined && a.value === b.value && a.sourceHand === b.sourceHand && a.destinationHand === b.destinationHand);
  /**
   * Poses one prop from its event: in the air on its path, or in a hand. `inHand` keeps it in
   * that hand whatever the event says, at `offset` from the hand's centre.
   */
  const poseProp = (
    actor: (typeof actors)[number],
    propObj: THREE.Object3D,
    ev: HandEvent | undefined,
    localBeat: number,
    yaw: number,
    rootQuat: THREE.Quaternion,
    inHand?: { hand: Hand; offset?: THREE.Vector3 },
  ): void => {
    const { cfg, juggler, spb } = actor;
    const relBeat = ev ? throwReleaseBeat(ev) : 0;
    const conBeat = ev ? throwContactBeat(ev) : 0;
    const inFlight = !inHand && ev !== undefined && !isHoldEvent(ev) && localBeat >= relBeat && localBeat < conBeat && conBeat > relBeat;

    if (!inFlight) {
      const hand = inHand?.hand ?? (isHoldEvent(ev!) || localBeat < relBeat ? ev!.sourceHand : ev!.destinationHand);
      juggler.getBallPositionInHand(hand, inHand?.offset, propObj.position);
      if (cfg.prop === "club") {
        const grippingLocal = juggler.getPropQuaternionInHand(hand);
        const arrivingLocal =
          ev && !isHoldEvent(ev) && sameThrow(propObj.userData.clubCatchEvent, ev)
            ? (propObj.userData.clubCatchLocalQuat as THREE.Quaternion | undefined)
            : undefined;
        const settle =
          arrivingLocal && localBeat >= conBeat
            ? THREE.MathUtils.smoothstep(localBeat - conBeat, 0, 0.25)
            : 1;
        const localClubQuat = scratchClubQuat.copy(grippingLocal);
        if (settle < 1 && arrivingLocal) {
          localClubQuat.copy(arrivingLocal).slerp(grippingLocal, settle);
          scratchHandle.set(0, CLUB_GRIP_Y, 0).applyQuaternion(grippingLocal);
          scratchHandle2.set(0, CLUB_GRIP_Y, 0).applyQuaternion(localClubQuat);
          propObj.position.add(scratchHandle).sub(scratchHandle2);
        }
        const savedRelease = propObj.userData.clubReleaseLocalQuat as THREE.Quaternion | undefined;
        if (savedRelease) savedRelease.copy(localClubQuat);
        else propObj.userData.clubReleaseLocalQuat = localClubQuat.clone();
        propObj.userData.clubReleaseEvent = ev;
        propObj.position.applyAxisAngle(upAxis, yaw).add(juggler.group.position);
        propObj.quaternion.multiplyQuaternions(rootQuat, localClubQuat);
      } else if (cfg.prop === "ring") {
        propObj.position.applyAxisAngle(upAxis, yaw).add(juggler.group.position);
        propObj.quaternion.multiplyQuaternions(rootQuat, ringYawQuat);
      } else {
        propObj.position.applyAxisAngle(upAxis, yaw).add(juggler.group.position);
      }
      return;
    }

    sampleThrow(ev, localBeat, spb, propObj.position);
    propObj.position.applyAxisAngle(upAxis, yaw).add(juggler.group.position);

    const flightDuration = conBeat - relBeat;
    const t = (localBeat - relBeat) / flightDuration;

    if (cfg.prop === "club") {
      let releaseLocalQuat = propObj.userData.clubReleaseLocalQuat as THREE.Quaternion | undefined;
      if (!releaseLocalQuat) {
        const inwardSrc = ev.sourceHand === "right" ? 0.3 : -0.3;
        releaseLocalQuat = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(-0.2, inwardSrc, inwardSrc),
        );
        propObj.userData.clubReleaseLocalQuat = releaseLocalQuat.clone();
      }
      let catchLocalQuat =
        propObj.userData.clubCatchEvent === ev
          ? (propObj.userData.clubCatchLocalQuat as THREE.Quaternion | undefined)
          : undefined;
      if (!catchLocalQuat) {
        catchLocalQuat = releaseLocalQuat.clone();
        if (ev.sourceHand !== ev.destinationHand) {
          catchLocalQuat.set(
            catchLocalQuat.x,
            -catchLocalQuat.y,
            -catchLocalQuat.z,
            catchLocalQuat.w,
          );
        }
        propObj.userData.clubCatchLocalQuat = catchLocalQuat.clone();
        propObj.userData.clubCatchEvent = ev;
      }
      const turns = clubFlightTurns(ev.value, ev.style, ev.patternBallCount, ev.spin);
      const planeNormal = clubFlightPlaneNormal(
        clubFlightAxis(ev.style, ev.value, ev.sourceHand, ev.destinationHand),
      );
      const flightLocalQuat = sampleClubFlightOrientation(
        releaseLocalQuat,
        catchLocalQuat,
        planeNormal,
        t,
        turns,
        scratchFlightQuat,
      );
      propObj.quaternion.multiplyQuaternions(rootQuat, flightLocalQuat);

      const convergeFrom = Math.max(0.88, 1 - 0.3 / flightDuration);
      if (t > convergeFrom) {
        const rawAlpha = THREE.MathUtils.clamp((t - convergeFrom) / (1 - convergeFrom), 0, 1);
        const alpha = rawAlpha * rawAlpha * (3 - 2 * rawAlpha);
        juggler.getBallPositionInHand(ev.destinationHand, undefined, scratchInHand);
        scratchInHand.applyAxisAngle(upAxis, yaw).add(juggler.group.position);
        scratchClubQuat.multiplyQuaternions(rootQuat, juggler.getPropQuaternionInHand(ev.destinationHand));
        const gripPoint = scratchHandle.set(0, CLUB_GRIP_Y, 0).applyQuaternion(scratchClubQuat).add(scratchInHand);
        const flightHandle = scratchHandle2.set(0, CLUB_GRIP_Y, 0).applyQuaternion(propObj.quaternion);
        propObj.position.add(flightHandle).lerp(gripPoint, alpha).sub(flightHandle);
      }
    } else if (cfg.prop === "ring") {
      propObj.quaternion.multiplyQuaternions(rootQuat, ringYawQuat);
    }
  };

  /** How far a juggler leans after a wide throw, at a beat of `track`. */
  const leanAt = (actor: (typeof actors)[number], track: GymTrack, beat: number): { side: number; forward: number } =>
    actor.cfg.skill < 4
      ? wobbleLean(throwsBetween(track.schedule.events, beat - LONGEST_FLIGHT_BEATS, beat), beat)
      : { side: 0, forward: 0 };

  /** Poses a juggler juggling, and their props, at a phase of their pattern. */
  const poseJuggling = (
    actor: (typeof actors)[number],
    phase: GymPhase,
    root: { x: number; z: number; yaw: number },
    leftFoot: THREE.Vector3,
    rightFoot: THREE.Vector3,
    bounce: number,
  ): void => {
    const { juggler, spb, props } = actor;
    const { track, beat: localBeat } = phase;
    const { incomingByReleaseBeat, schedule } = track;
    const outgoingByHand = { left: track.near.left(localBeat), right: track.near.right(localBeat) };
    juggler.group.position.set(root.x, 0, root.z);
    juggler.group.rotation.y = root.yaw;
    const rootQuat = scratchRootQuat.setFromAxisAngle(upAxis, root.yaw);

    const leftPos = sampleHandTarget("left", outgoingByHand.left, incomingByReleaseBeat.left, localBeat, spb);
    const rightPos = sampleHandTarget("right", outgoingByHand.right, incomingByReleaseBeat.right, localBeat, spb);
    const dt = 0.02;
    const leftPrev = sampleHandTarget("left", outgoingByHand.left, incomingByReleaseBeat.left, localBeat - dt, spb);
    const rightPrev = sampleHandTarget("right", outgoingByHand.right, incomingByReleaseBeat.right, localBeat - dt, spb);
    const invDt = 1 / (dt * spb);
    const leftVel = scratchLeftVel.subVectors(leftPos, leftPrev).multiplyScalar(invDt);
    const rightVel = scratchRightVel.subVectors(rightPos, rightPrev).multiplyScalar(invDt);

    const leftGrip = sampleHandGrip(outgoingByHand.left, incomingByReleaseBeat.left, localBeat);
    const rightGrip = sampleHandGrip(outgoingByHand.right, incomingByReleaseBeat.right, localBeat);
    const leftPalm = sampleOneThrowPalmTurn(outgoingByHand.left, localBeat);
    const rightPalm = sampleOneThrowPalmTurn(outgoingByHand.right, localBeat);

    juggler.update(
      leftPos,
      rightPos,
      leftVel,
      rightVel,
      leftGrip,
      rightGrip,
      leftPalm,
      rightPalm,
      localBeat,
      schedule.ballCount,
      bounce,
      -0.12,
      zero,
      zero,
      false,
      leftFoot,
      rightFoot,
      0, undefined, undefined, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      leanAt(actor, track, localBeat),
    );

    for (const [ballId, events] of schedule.eventsByBall) {
      const ev = eventAtBeat(events, localBeat);
      if (!ev) continue;
      // Held at a start each prop has its own place in the hand, and moves into the palm to be thrown.
      const slot = ev.openingHold ? actor.startSlots.get(ballId) : undefined;
      const inHand = slot && { hand: ev.sourceHand, offset: slot.clone().multiplyScalar(ease((ev.catchBeat - localBeat) / 0.8)) };
      poseProp(actor, props[phase.propOf(ballId)], ev, localBeat, root.yaw, rootQuat, inHand);
    }
  };

  /** Where a juggler's feet are, planted, at a beat of their walk. */
  const plantedFeet = (cfg: (typeof configs)[number], walkBeat: number): [THREE.Vector3, THREE.Vector3] => [
    samplePlantedFoot(cfg, "left", walkBeat).setY(0),
    samplePlantedFoot(cfg, "right", walkBeat).setY(0),
  ];

  /** Poses a juggler, and their props, part way through a drop (see GymDropPlan). */
  const poseDrop = (actor: (typeof actors)[number], plan: GymDropPlan, time: number): void => {
    const { cfg, juggler, props, spb, cold } = actor;
    const elapsed = time - plan.start;
    const track = plan.entry.track;
    const beat = plan.entry.beat + elapsed / spb;
    const frozenFeet = plantedFeet(cfg, plan.walkBeat);

    // Up to the bad throw it is the pattern as usual, stood still.
    if (elapsed < plan.releaseAt) {
      poseJuggling(
        actor, { ...plan.entry, beat },
        { x: plan.home.x, z: plan.home.z, yaw: plan.homeYaw }, frozenFeet[0], frozenFeet[1], 0,
      );
      return;
    }
    const fall = fallOf(plan);

    // Where the body is: stood at home, then walking to each fallen prop and stooping to pick
    // it up, then walking back home and turning to face the way they were going.
    const position = plan.home.clone();
    let yaw = plan.homeYaw;
    let walking: { from: THREE.Vector3; to: THREE.Vector3; travelled: number; since: number; left: number; facing: number; heading: number; first: boolean } | undefined;
    let hinge = 0;
    let reach: THREE.Vector3 | undefined;
    let reachHand: Hand | undefined;
    let facing = plan.homeYaw;
    for (const [index, leg] of plan.legs.entries()) {
      if (elapsed < leg.start) break;
      if (elapsed < leg.end) {
        const u = ease((elapsed - leg.start) / (leg.end - leg.start));
        position.lerpVectors(leg.from, leg.to, u);
        walking = { from: leg.from, to: leg.to, travelled: u * leg.from.distanceTo(leg.to), since: elapsed - leg.start, left: leg.end - elapsed, facing, heading: leg.heading, first: index === 0 };
        yaw = blendAngle(facing, leg.heading, (elapsed - leg.start) / 0.5);
        break;
      }
      position.copy(leg.to);
      yaw = facing = leg.heading;
      const stoop = plan.stoops[index];
      if (stoop && elapsed >= stoop.start && elapsed < stoop.end) {
        // Down and up again, easing at each end, with a moment at the bottom to take hold.
        const u = (elapsed - stoop.start) / (stoop.end - stoop.start);
        hinge = u < 0.5 ? ease(u / 0.35) : ease((1 - u) / 0.35);
        reachHand = stoop.hand;
        const local = stoop.grab.clone().sub(position).applyAxisAngle(upAxis, -yaw);
        local.y += 0.03;
        const rest = stoop.hand === "left" ? new THREE.Vector3(0.2, 1.0, 0.28) : new THREE.Vector3(-0.2, 1.0, 0.28);
        reach = position.clone().add(rest.lerp(local, Math.min(1, hinge * 1.4)));
      }
    }
    if (elapsed >= plan.turnAt) yaw = blendAngle(facing, plan.homeYaw, (elapsed - plan.turnAt) / GYM_TURN_BACK);
    const side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const feet = ([1, -1] as const).map((which, index) => {
      if (walking) {
        const length = walking.from.distanceTo(walking.to);
        const along = walking.to.clone().sub(walking.from).setY(0).normalize();
        const across = new THREE.Vector3(along.z, 0, -along.x);
        const foot = pickupFootStep(walking.travelled, which > 0 ? 0 : 0.5, length);
        const step = walking.from.clone().addScaledVector(along, foot.along).addScaledVector(across, which * 0.1625).setY(foot.lift);
        const stood = (at: THREE.Vector3, turned: number): THREE.Vector3 =>
          at.clone().add(new THREE.Vector3(which * 0.1625, 0, -0.025).applyAxisAngle(upAxis, turned));
        // Out of where the feet stood before the walk, and into where they stand after it.
        if (walking.since < 0.4) step.lerp(walking.first ? frozenFeet[index] : stood(walking.from, walking.facing), 1 - ease(walking.since / 0.4));
        if (walking.left < 0.4) step.lerp(stood(walking.to, walking.heading), 1 - ease(walking.left / 0.4));
        return step;
      }
      if (elapsed < plan.walkAt) return frozenFeet[index].clone();
      const standing = position.clone().addScaledVector(side, which * 0.1625).addScaledVector(forward, -0.025).setY(0);
      // Back home, the feet settle where they were when it went, ready to walk on.
      return standing.lerp(frozenFeet[index], ease((elapsed - plan.turnAt - GYM_TURN_BACK) / 0.4));
    });

    // The hands: catching what is still coming down, then held in front with the props in
    // them, and at the very end moving to where the held start begins.
    const hold: Record<Hand, THREE.Vector3> = { left: new THREE.Vector3(0.2, 1.0, 0.28), right: new THREE.Vector3(-0.2, 1.0, 0.28) };
    const restart = (at: number): number => ease((at - (plan.duration - GYM_RESTART)) / GYM_RESTART);
    const handAt = (hand: Hand, at: number): { target: THREE.Vector3; grip: number; palm: number } => {
      const free = ease((at - plan.handFree[hand]) / 0.4);
      const target = hold[hand].clone();
      let grip = 1;
      let palm = 0;
      if (free < 1) {
        const b = plan.entry.beat + at / spb;
        target.copy(sampleHandTarget(hand, track.near[hand](b), track.incomingByReleaseBeat[hand], b, spb)).lerp(hold[hand], free);
        grip = THREE.MathUtils.lerp(sampleHandGrip(track.near[hand](b), track.incomingByReleaseBeat[hand], b), 1, free);
        palm = (1 - free) * sampleOneThrowPalmTurn(track.near[hand](b), b);
      }
      const into = restart(at);
      if (into > 0) {
        target.lerp(sampleHandTarget(hand, cold.outgoingByHand[hand], cold.incomingByReleaseBeat[hand], 0, spb), into);
        grip = THREE.MathUtils.lerp(grip, sampleHandGrip(cold.outgoingByHand[hand], cold.incomingByReleaseBeat[hand], 0), into);
      }
      return { target, grip, palm };
    };
    const left = handAt("left", elapsed);
    const right = handAt("right", elapsed);
    const dt = 0.02;
    const leftVel = left.target.clone().sub(handAt("left", elapsed - dt).target).divideScalar(dt);
    const rightVel = right.target.clone().sub(handAt("right", elapsed - dt).target).divideScalar(dt);
    // Straightening up from any lean the pattern left them in.
    const upright = 1 - ease((elapsed - plan.releaseAt) / 0.6);
    const lean = leanAt(actor, track, beat);
    juggler.group.position.copy(position);
    juggler.group.rotation.y = yaw;
    juggler.update(
      left.target, right.target, leftVel, rightVel, left.grip, right.grip, left.palm, right.palm,
      beat, track.schedule.ballCount, 0, -0.12, zero, zero, false,
      feet[0], feet[1], 0, reach, reach ? reachHand : undefined,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, hinge, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      { side: lean.side * upright, forward: lean.forward * upright },
    );

    // The props: the rest on their own paths until caught, then held; the fallen ones on
    // theirs until picked up into the hand that reached for them.
    const turn = new THREE.Quaternion().setFromAxisAngle(upAxis, yaw);
    const holding: Record<Hand, number[]> = { left: [], right: [] };
    for (const [prop, keep] of plan.kept) {
      if (elapsed >= keep.caughtAt) holding[keep.hand].push(prop);
      else poseProp(actor, props[prop], keep.event, beat, yaw, turn);
    }
    const pickedAt = new Map(plan.stoops.map(stoop => [stoop.prop, stoop.pickAt]));
    for (const [prop, hand] of plan.pickHands) {
      if (elapsed >= pickedAt.get(prop)!) holding[hand].push(prop);
    }
    // Held props sit side by side in the hand, each moving to its place for the held start.
    const settling = restart(elapsed);
    const slotOf = new Map([...plan.exit].map(([ballId, prop]) => [prop, actor.startSlots.get(ballId)]));
    for (const hand of ["left", "right"] as const) {
      const offsets = heldBallOffsets(holding[hand].length);
      holding[hand].forEach((prop, k) => {
        const propObj = props[prop];
        poseProp(actor, propObj, plan.kept.get(prop)?.event, beat, yaw, turn, { hand, offset: offsets[k].clone().lerp(slotOf.get(prop) ?? offsets[k], settling) });
        const at = pickedAt.get(prop);
        if (at !== undefined && elapsed < at + 0.3) {
          const from = fallSample(fall.get(prop)!, at);
          const u = ease((elapsed - at) / 0.3);
          propObj.position.lerpVectors(from.position, propObj.position.clone(), u);
          propObj.quaternion.slerpQuaternions(from.quaternion, propObj.quaternion.clone(), u);
        }
      });
    }
    for (const [prop, samples] of fall) {
      if (elapsed >= pickedAt.get(prop)! || elapsed < samples[0].at) continue;
      const now = fallSample(samples, elapsed);
      props[prop].position.copy(now.position);
      props[prop].quaternion.copy(now.quaternion);
    }
    // One hit, or about to be missed, flies on along its own path until then.
    for (const [prop, { event, until }] of plan.flights) {
      if (elapsed < until) poseProp(actor, props[prop], event, beat, yaw, turn);
    }
  };

  /** What the gym sounded like at the last update, taken by the renderer (see takeSounds). */
  let pendingSounds: LocationSound[] = [];
  /** A sound `height` above where a juggler stands, in world space. */
  const soundAt = (actor: (typeof actors)[number], kind: LocationSound["kind"], intensity: number, height: number): void => {
    const position = actor.juggler.group.position.clone();
    position.y += height;
    pendingSounds.push({ kind, intensity, position: group.localToWorld(position) });
  };
  /** The catches and throws a juggler made from `from` to `to`, on the pattern they were juggling. */
  const patternSounds = (actorIndex: number, plans: readonly GymDropPlan[], from: number, to: number): void => {
    const actor = actors[actorIndex];
    const now = phaseAt(actorIndex, plans, to);
    const windows: [GymTrack, number, number][] = [];
    const before = activePlan(plans, from) ? undefined : phaseAt(actorIndex, plans, from);
    if (before && before.track === now.track && now.beat >= before.beat) {
      windows.push([now.track, before.beat, now.beat]);
    } else if (before && before.track === now.track && now.track === actor.loop) {
      // Round the end of the loop and back to its start.
      windows.push([now.track, before.beat, 16 + actor.loopBeats], [now.track, 16, now.beat]);
    } else {
      windows.push([now.track, Math.max(0, now.beat - (to - from) / actor.spb), now.beat]);
    }
    for (const [track, start, end] of windows) {
      for (const sound of collectSoundEvents({ ...track.schedule, events: track.near.all(end) }, start, end, actor.spb)) soundAt(actor, sound.type, sound.intensity, 1.3);
    }
  };
  /** Now and then a trainer squeaks on the court as a step lands. Seeded by juggler and step. */
  const stepSounds = (actorIndex: number, fromWalkBeat: number, toWalkBeat: number): void => {
    for (let step = Math.floor(fromWalkBeat) + 1; step <= toWalkBeat; step++) {
      const roll = Math.abs(Math.sin(actorIndex * 91.7 + step * 12.9898) * 43758.5453) % 1;
      if (roll < GYM_SQUEAK_CHANCE) soundAt(actors[actorIndex], "squeak", 0.4 + roll / GYM_SQUEAK_CHANCE * 0.6, 0.05);
    }
  };
  /** A fallen prop hitting the floor, from `from` to `to` seconds into its drop. */
  const landingSounds = (plan: GymDropPlan, from: number, to: number): void => {
    if (!plan.fall) return;
    for (const samples of plan.fall.values()) {
      for (let index = 1; index < samples.length - 1; index++) {
        const at = samples[index].at;
        if (at <= from || at > to) continue;
        const falling = (samples[index].position.y - samples[index - 1].position.y) / Math.max(1e-6, at - samples[index - 1].at);
        const rising = (samples[index + 1].position.y - samples[index].position.y) / Math.max(1e-6, samples[index + 1].at - at);
        // Coming down fast, then stopped or bouncing: it has hit the floor.
        if (falling < -0.6 && rising > -0.05) {
          pendingSounds.push({ kind: "drop", intensity: Math.min(1, -falling / 6), position: group.localToWorld(samples[index].position.clone()) });
        }
      }
    }
  };

  /** How each juggler is to be posed at the time of the last update, until they have been: `arriving` if they were not before it. */
  const poses: (((arriving: boolean) => void) | undefined)[] = actors.map(() => undefined);
  const posed = actors.map(() => true);
  /** Works in a juggler's own prop and width, with their throws' timing kept to hand. */
  const asJuggler = (actor: (typeof actors)[number], work: () => void): void => {
    setPropType(actor.cfg.prop);
    setLiveFit({ ...USUAL_FIT, catchWidth: defaultCatchWidthCm(actor.cfg.prop, actor.schedule.ballCount) / 100 });
    // Each throw's timing is asked for many times over in posing one juggler. Begun again for
    // each, as it holds only for their own prop and width.
    beginThrowBeatCache();
    work();
  };
  const seenFrustum = new THREE.Frustum();
  const seenMatrix = new THREE.Matrix4();
  const seenSphere = new THREE.Sphere();
  /** Whether a juggler, their props or their shadow could be in the camera's picture. */
  const inView = (actor: (typeof actors)[number]): boolean => {
    const { x, z } = actor.juggler.group.position;
    // The juggler and the tallest pattern, then where the key light lays the shadow of both.
    seenSphere.set(seenSphere.center.set(x, 3, z), 3.8);
    if (seenFrustum.intersectsSphere(seenSphere)) return true;
    seenSphere.set(seenSphere.center.set(x + GYM_SHADOW_REACH.x / 2, 0, z + GYM_SHADOW_REACH.z / 2), GYM_SHADOW_REACH.length() / 2 + 1);
    return seenFrustum.intersectsSphere(seenSphere);
  };
  /**
   * Poses the jugglers the camera can see, or all of them without one, where the last update left
   * them. Posing is most of the gym's work, and from most views most of them are out of the picture.
   */
  const poseSeen = (camera?: THREE.Camera): void => {
    if (camera) {
      camera.updateMatrixWorld();
      group.updateWorldMatrix(true, false);
      seenFrustum.setFromProjectionMatrix(seenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(group.matrixWorld));
    }
    const previousProp = currentPropType;
    const previousFit = liveFit();
    try {
      actors.forEach((actor, index) => {
        const seen = !camera || inView(actor);
        const pose = seen ? poses[index] : undefined;
        if (pose) {
          asJuggler(actor, () => pose(!posed[index]));
          poses[index] = undefined;
        }
        posed[index] = seen;
      });
      endThrowBeatCache();
      for (const sync of syncs) sync(posed);
    } finally {
      endThrowBeatCache();
      setPropType(previousProp);
      setLiveFit(previousFit);
    }
  };

  const update = (beat: number, mainSecondsPerBeat = 60 / 130, environmentSeconds?: number): void => {
    const timeSeconds = environmentSeconds ?? beat * mainSecondsPerBeat;
    const prevProp = currentPropType;
    const previousFit = liveFit();
    pendingSounds = [];
    // Only a small step forward makes a sound: a seek or a restart is silent.
    const stepped = timeSeconds > lastTime && timeSeconds - lastTime < 0.5;
    if (stepped) group.updateWorldMatrix(true, false);
    try {
      // Back in time (a restart, a seek, the start of an export): the drops are worked out again
      // from the start, so the ones the main juggler set off live are forgotten.
      if (timeSeconds < lastTime - 0.5) resetPlans();
      planUpTo(timeSeconds);
      for (const [actorIndex, actor] of actors.entries()) asJuggler(actor, () => {
        const { cfg } = actor;
        const plans = plansByActor[actorIndex];
        // A drop's falls are let go once it is well past, and simulated again if it is seen again.
        for (const plan of plans) {
          if (plan.fall && (plan.start + plan.duration < timeSeconds - 5 || plan.start > timeSeconds + 5)) plan.fall = undefined;
        }
        const plan = activePlan(plans, timeSeconds);
        if (plan) {
          // A drop is posed at once, seen or not: where the juggler has walked to comes of it.
          poseDrop(actor, plan, timeSeconds);
          poses[actorIndex] = undefined;
          if (stepped) landingSounds(plan, lastTime - plan.start, timeSeconds - plan.start);
          return;
        }
        const walkBeat = walkBeatAt(actorIndex, plans, timeSeconds);
        const root = samplePosition(cfg, walkBeat);
        actor.juggler.group.position.set(root.x, 0, root.z);
        poses[actorIndex] = arriving => {
          const leftFoot = samplePlantedFoot(cfg, "left", walkBeat, scratchLeftFoot);
          const rightFoot = samplePlantedFoot(cfg, "right", walkBeat, scratchRightFoot);
          const stepPhase = (((walkBeat % 2) + 2) % 2) / 2;
          const bounce = Math.sin(stepPhase * Math.PI) * 0.01;
          const phase = phaseAt(actorIndex, plans, timeSeconds);
          if (arriving && cfg.prop === "club") {
            // A club spins from the way it was held, and settles in the hand from the way it came
            // down, so each one in the air or just caught is first seen leaving, and landing.
            const moments = [...phase.track.schedule.eventsByBall.values()].flatMap(events => {
              const event = eventAtBeat(events, phase.beat);
              if (!event || isHoldEvent(event)) return [];
              const release = throwReleaseBeat(event), contact = throwContactBeat(event);
              if (release >= phase.beat || contact + 0.25 <= phase.beat) return [];
              return contact < phase.beat ? [release, contact] : [release];
            }).sort((a, b) => a - b);
            for (const prop of actor.props) prop.userData.clubCatchEvent = undefined;
            for (const moment of moments) poseJuggling(actor, { ...phase, beat: moment - 1e-3 }, root, leftFoot, rightFoot, bounce);
          }
          // The arms find their place from where they last were, so a first time brings them near.
          if (arriving) poseJuggling(actor, phase, root, leftFoot, rightFoot, bounce);
          poseJuggling(actor, phase, root, leftFoot, rightFoot, bounce);
        };
        if (stepped) {
          patternSounds(actorIndex, plans, lastTime, timeSeconds);
          stepSounds(actorIndex, walkBeatAt(actorIndex, plans, lastTime), walkBeat);
        }
      });
      endThrowBeatCache();
      if (live) touchMainJuggler(timeSeconds);
      if (!group.userData.posedWhenDrawn) poseSeen();
    } finally {
      endThrowBeatCache();
      setPropType(prevProp);
      setLiveFit(previousFit);
      lastTime = timeSeconds;
    }
  };

  /**
   * The main juggler and the gym, while playing live: a gym prop that flies into them knocks
   * them (the renderer drops one of theirs), and one of their dropped props that flies into a
   * gym juggler bounces off and knocks them.
   */
  const touchMainJuggler = (time: number): void => {
    const stepped = time > lastTime && time - lastTime < 1;
    group.updateWorldMatrix(true, false);
    const turn = group.getWorldQuaternion(new THREE.Quaternion());
    if (stepped) {
      for (const plans of plansByActor) {
        for (let index = plans.length - 1; index >= 0 && plans[index].start > time - 20; index--) {
          const plan = plans[index];
          for (const hit of plan.mainHits) {
            const at = plan.start + hit.at;
            if (at <= lastTime || at > time) continue;
            const knocked = group.userData.onMainKnocked as ((point: THREE.Vector3, velocity: THREE.Vector3) => void) | undefined;
            knocked?.(group.localToWorld(hit.point.clone()), hit.velocity.clone().applyQuaternion(turn));
          }
        }
      }
    }
    if (!mainJuggler) return;
    const untwist = turn.clone().invert();
    for (const dropped of mainJuggler.dropped) {
      const position = group.worldToLocal(dropped.position.clone());
      const velocity = dropped.velocity.clone().applyQuaternion(untwist);
      for (const [actorIndex, actor] of actors.entries()) {
        const bounced = bounceOffBody(position, velocity, actor.juggler.group.position.clone().setY(0));
        if (!bounced) continue;
        dropped.velocity.copy(bounced.applyQuaternion(turn));
        const plans = plansByActor[actorIndex];
        const busy = activePlan(plans, time) || queue.some(drop => drop.actor === actorIndex && drop.knock && drop.start <= time + 0.5);
        if (!busy) enqueue({ actor: actorIndex, start: time, prop: 0, direction: 0, knock: { point: position, velocity } });
        break;
      }
    }
  };

  /** Turns the main juggler's part in the gym on or off (see `live`); the drops are worked out again. */
  group.userData.setGymLive = (on: boolean): void => {
    if (on === live) return;
    live = on;
    mainJuggler = undefined;
    resetPlans();
  };
  /** Where the main juggler and their dropped props are, set by the renderer each frame (world space). */
  group.userData.setGymMainJuggler = (state: typeof mainJuggler): void => { mainJuggler = state; };

  group.userData.updateLocation = update;
  /** Set `posedWhenDrawn` and call this before each draw to have only the jugglers in the picture posed. */
  group.userData.poseSeen = poseSeen;
  /** The sounds the last update made, each where it happened (world space). */
  group.userData.takeSounds = (): LocationSound[] => pendingSounds;
  update(0);
}

/**
 * Adds a potted three-ball boxwood topiary at `(x, floorY, z)` — three clipped green
 * spheres stacked on a central woody stem in a dark architectural planter.
 */
function addPottedTopiary(
  group: THREE.Group,
  x: number,
  floorY: number,
  z: number,
  scale = 1.2,
): void {
  const plant = new THREE.Group();
  plant.position.set(x, floorY, z);

  const potH = 0.42 * scale;
  const potR = 0.22 * scale;
  const potMat = new THREE.MeshStandardMaterial({ color: 0x282c32, roughness: 0.78 });
  const soilMat = new THREE.MeshStandardMaterial({ color: 0x2b1e14, roughness: 0.95 });
  const stemMat = new THREE.MeshStandardMaterial({ color: 0x5a422c, roughness: 0.9 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x2d5e28, roughness: 0.82 });

  const pot = new THREE.Mesh(new THREE.CylinderGeometry(potR, potR * 0.8, potH, 18), potMat);
  pot.position.y = potH / 2;
  pot.castShadow = true;
  pot.receiveShadow = true;
  plant.add(pot);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(potR * 0.98, 0.018 * scale, 8, 24), potMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = potH - 0.01 * scale;
  plant.add(rim);

  const soil = new THREE.Mesh(new THREE.CircleGeometry(potR * 0.92, 18), soilMat);
  soil.rotation.x = -Math.PI / 2;
  soil.position.y = potH - 0.02 * scale;
  plant.add(soil);

  const radii = [0.29 * scale, 0.24 * scale, 0.19 * scale];
  const gaps = [0.14 * scale, 0.09 * scale, 0.08 * scale];
  let y = potH - 0.02 * scale;
  const centres: number[] = [];
  for (let b = 0; b < 3; b += 1) {
    y += gaps[b] + radii[b];
    centres.push(y);
    y += radii[b];
  }

  const stemH = centres[2] - (potH - 0.04 * scale);
  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.018 * scale, 0.026 * scale, stemH, 8),
    stemMat,
  );
  stem.position.y = potH - 0.04 * scale + stemH / 2;
  stem.castShadow = true;
  plant.add(stem);

  for (let b = 0; b < 3; b += 1) {
    const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(radii[b], 2), leafMat);
    ball.position.y = centres[b];
    ball.castShadow = true;
    ball.receiveShadow = true;
    plant.add(ball);
  }

  group.add(plant);
}

/**
 * Builds a four-chord aluminum box-truss span with end plates and diagonal lattice bracing
 * between `start` and `end`.
 */
function addBoxTruss(
  group: THREE.Group,
  start: THREE.Vector3,
  end: THREE.Vector3,
  size: number,
  material: THREE.Material,
): void {
  const delta = end.clone().sub(start);
  const length = delta.length();
  if (length < 0.01) return;

  const span = new THREE.Group();
  span.position.copy(start).addScaledVector(delta, 0.5);
  span.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.clone().normalize());

  const half = size / 2;
  const chordRadius = 0.018;
  const chordGeo = new THREE.CylinderGeometry(chordRadius, chordRadius, length, 6);
  for (const cx of [-half, half]) {
    for (const cz of [-half, half]) {
      const chord = new THREE.Mesh(chordGeo, material);
      chord.position.set(cx, 0, cz);
      span.add(chord);
    }
  }

  // Cross-rungs and diagonal bracing along the four faces of the truss.
  const bays = Math.max(2, Math.round(length / 0.55));
  const bayLen = length / bays;
  const diagLen = Math.hypot(size, bayLen);
  const diagAngle = Math.atan2(size, bayLen);
  const braceRadius = 0.009;
  const rungGeo = new THREE.CylinderGeometry(braceRadius, braceRadius, size, 5);
  const diagGeo = new THREE.CylinderGeometry(braceRadius, braceRadius, diagLen, 5);

  for (let i = 0; i <= bays; i += 1) {
    const y = -length / 2 + i * bayLen;
    for (const side of [-half, half]) {
      const rungX = new THREE.Mesh(rungGeo, material);
      rungX.rotation.z = Math.PI / 2;
      rungX.position.set(0, y, side);
      span.add(rungX);

      const rungZ = new THREE.Mesh(rungGeo, material);
      rungZ.rotation.x = Math.PI / 2;
      rungZ.position.set(side, y, 0);
      span.add(rungZ);
    }
    if (i < bays) {
      const midY = y + bayLen / 2;
      const flip = i % 2 === 0 ? 1 : -1;
      for (const cz of [-half, half]) {
        const diag = new THREE.Mesh(diagGeo, material);
        diag.position.set(0, midY, cz);
        diag.rotation.z = flip * diagAngle;
        span.add(diag);
      }
      for (const cx of [-half, half]) {
        const diag = new THREE.Mesh(diagGeo, material);
        diag.position.set(cx, midY, 0);
        diag.rotation.x = -flip * diagAngle;
        span.add(diag);
      }
    }
  }

  group.add(span);
}

/** Adds a skirted competition judges' table at `(x, floorY, z)`. */
function addDrapedTable(
  group: THREE.Group,
  x: number,
  floorY: number,
  z: number,
  width: number,
  depth: number,
  skirtMaterial: THREE.Material,
  topMaterial: THREE.Material,
): void {
  const height = 0.75;
  const base = new THREE.Mesh(new THREE.BoxGeometry(width, height - 0.03, depth - 0.02), skirtMaterial);
  base.position.set(x, floorY + (height - 0.03) / 2, z);
  base.receiveShadow = true;
  group.add(base);

  const top = new THREE.Mesh(new THREE.BoxGeometry(width + 0.04, 0.035, depth + 0.04), topMaterial);
  top.position.set(x, floorY + height - 0.015, z);
  top.receiveShadow = true;
  group.add(top);
}

/** Adds an upholstered hotel banquet chair at `(x, floorY, z)` facing `yaw`. */
function addBanquetChair(
  group: THREE.Group,
  x: number,
  floorY: number,
  z: number,
  yaw: number,
  frameMaterial: THREE.Material,
  cushionMaterial: THREE.Material,
): void {
  const chair = new THREE.Group();
  chair.position.set(x, floorY, z);
  chair.rotation.y = yaw;

  const seatY = 0.45;
  const seatW = 0.44;
  const seatD = 0.44;
  const legGeo = new THREE.BoxGeometry(0.026, seatY, 0.026);
  for (const lx of [-seatW / 2 + 0.03, seatW / 2 - 0.03]) {
    for (const lz of [-seatD / 2 + 0.03, seatD / 2 - 0.03]) {
      const leg = new THREE.Mesh(legGeo, frameMaterial);
      leg.position.set(lx, seatY / 2, lz);
      chair.add(leg);
    }
  }

  const seat = new THREE.Mesh(new THREE.BoxGeometry(seatW, 0.055, seatD), cushionMaterial);
  seat.position.set(0, seatY + 0.025, 0);
  chair.add(seat);

  const backFrame = new THREE.Mesh(new THREE.BoxGeometry(seatW - 0.02, 0.44, 0.03), frameMaterial);
  backFrame.position.set(0, seatY + 0.25, -seatD / 2 + 0.02);
  backFrame.rotation.x = -0.1;
  chair.add(backFrame);

  const backPad = new THREE.Mesh(new THREE.BoxGeometry(seatW - 0.07, 0.36, 0.04), cushionMaterial);
  backPad.position.set(0, seatY + 0.26, -seatD / 2 + 0.03);
  backPad.rotation.x = -0.1;
  chair.add(backPad);

  group.add(chair);
}

/**
 * The walls, ceiling and floor of a room as one box, seen from the inside, with separate
 * materials for the side walls (+x/-x) and end walls (+z/-z) so textured walls repeat cleanly.
 * Back faces are the only ones drawn, so a camera that pulls back outside the room looks
 * straight in through the wall between it and the juggler instead of being shut out by it.
 */
function createRoomShellWithWalls(options: {
  width: number;
  length: number;
  height: number;
  floorY?: number;
  centerZ?: number;
  sideWall: THREE.Material;
  leftWall?: THREE.Material;
  endWall: THREE.Material;
  frontWall?: THREE.Material;
  ceiling: THREE.Material;
  floor: THREE.Material;
}): THREE.Group {
  const shell = new THREE.Mesh(
    new THREE.BoxGeometry(options.width, options.height, options.length),
    // The box's faces in order: +x, -x, +y (ceiling), -y (floor), +z, -z.
    [
      options.sideWall,
      options.leftWall ?? options.sideWall,
      options.ceiling,
      options.floor,
      options.endWall,
      options.frontWall ?? options.endWall,
    ],
  );
  shell.position.set(0, (options.floorY ?? 0) + options.height / 2, options.centerZ ?? 0);
  shell.receiveShadow = true;
  const group = new THREE.Group();
  group.add(shell);
  return group;
}

/** A flat, unlit panel: ceiling lights and windows glow without needing a light of their own. */
function flatMaterial(colour: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: colour,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
}

/**
 * A painted line or architectural panel on a floor or wall: lit, and drawn from its front
 * side so a camera that pulls back outside a wall looks straight through that wall's panels.
 * `layer` counts up from the surface: where two overlap, the higher is always drawn in front.
 */
function lineMaterial(colour: number, layer = 1): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: colour,
    roughness: 0.7,
    polygonOffset: true,
    polygonOffsetFactor: -layer,
    polygonOffsetUnits: -2 * layer,
  });
}

/** Adds a rectangular panel at a position, lying flat in the XZ plane when rotated -90°/90°. */
function addPanel(
  group: THREE.Group,
  width: number,
  height: number,
  material: THREE.Material,
  position: THREE.Vector3,
  rotationX = 0,
  rotationY = 0,
): void {
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  panel.position.copy(position);
  panel.rotation.set(rotationX, rotationY, 0);
  group.add(panel);
}

/**
 * Builds a tangent-space normal map canvas from the luminance of a colour canvas, so wood
 * seams, acoustic slats, plaster joints and carpet pile catch directional light in 3D.
 */
const normalCanvases = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();

/**
 * Context options for a texture whose pixels are read back, as every one with a normal map is:
 * painted in memory rather than on the GPU. On a phone, painting on the GPU and reading the
 * result back took several times as long as painting in memory.
 */
const READ_BACK: CanvasRenderingContext2DSettings = { willReadFrequently: true };

/**
 * Has a canvas draw what it has been told to, now. A canvas draws lazily, when its pixels are
 * next wanted, so a texture's painting would otherwise land in whichever build step first
 * reads it, on top of that step's own work.
 */
function paintNow(canvas: HTMLCanvasElement): HTMLCanvasElement {
  canvas.getContext("2d")!.getImageData(0, 0, 1, 1);
  return canvas;
}

/**
 * In a painter's loop, every so many shapes while a build is being sliced: has the canvas draw
 * what it has been told so far, so the drawing is done in this step and not piled onto a later
 * one, and says whether the slice is used and the painter should pause.
 */
function painted(canvas: HTMLCanvasElement, drawn: number, every = 64): boolean {
  if (!slicing() || drawn % every !== every - 1) return false;
  paintNow(canvas);
  return sliceUsed();
}

function normalCanvasFor(source: HTMLCanvasElement, strength: number): HTMLCanvasElement {
  return normalCanvases.get(source) ?? finish(buildNormalCanvas(source, strength));
}

/**
 * A tiling texture's normal map, from its brightness, made in steps: a few rows at a time, as
 * a large texture's took a phone most of a frame. Kept for the texture, so making it ahead in
 * a build leaves `normalCanvasFor` only to find it.
 */
function* buildNormalCanvas(source: HTMLCanvasElement, strength: number): Build<HTMLCanvasElement> {
  const cached = normalCanvases.get(source);
  if (cached) return cached;

  const width = source.width;
  const height = source.height;
  const srcCtx = source.getContext("2d")!;
  // Each texel's brightness worked out once, not once for each of its four neighbours, from the
  // picture read a strip at a time: a large one read whole held a phone for three frames.
  const luma = new Float64Array(width * height);
  const strip = 64;
  for (let top = 0; top < height; top += strip) {
    const pixels = srcCtx.getImageData(0, top, width, Math.min(strip, height - top)).data;
    for (let i = 0; i < pixels.length / 4; i++) {
      luma[top * width + i] = (pixels[i * 4] * 0.299 + pixels[i * 4 + 1] * 0.587 + pixels[i * 4 + 2] * 0.114) / 255;
    }
    if (sliceUsed()) yield "normals: read";
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", READ_BACK)!;
  const out = context.createImageData(width, height);

  const lumaAt = (x: number, y: number): number => {
    const wx = x < 0 ? x + width : x >= width ? x - width : x;
    const wy = y < 0 ? y + height : y >= height ? y - height : y;
    return luma[wy * width + wx];
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = (lumaAt(x + 1, y) - lumaAt(x - 1, y)) * strength;
      const dy = (lumaAt(x, y + 1) - lumaAt(x, y - 1)) * strength;
      const invLen = 1 / Math.hypot(dx, dy, 1);
      const idx = (y * width + x) * 4;
      out.data[idx] = (-dx * invLen * 0.5 + 0.5) * 255;
      out.data[idx + 1] = (dy * invLen * 0.5 + 0.5) * 255;
      out.data[idx + 2] = (invLen * 0.5 + 0.5) * 255;
      out.data[idx + 3] = 255;
    }
    if (y % 16 === 15 && sliceUsed()) yield "normals: rows";
  }
  context.putImageData(out, 0, 0);
  normalCanvases.set(source, canvas);
  return canvas;
}

function makeTiledTextures(
  colourCanvas: HTMLCanvasElement,
  anisotropy: number,
  repeat: [number, number],
  wrapT: THREE.Wrapping,
  normalStrength: number,
): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const map = new THREE.CanvasTexture(colourCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const normalMap = new THREE.CanvasTexture(normalCanvasFor(colourCanvas, normalStrength));
  for (const tex of [map, normalMap]) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = wrapT;
    tex.repeat.set(repeat[0], repeat[1]);
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = anisotropy;
  }
  return { map, normalMap };
}

type WoodKind = "court" | "hall";

/**
 * Two wooden strip floors, painted once each into a tiling texture with strips running
 * lengthwise along Z (vertical on the canvas). The squash court is pale, matte beech/maple
 * in narrow strips; the gym is warm varnished maple.
 */
const WOOD: Record<WoodKind, {
  seed: number;
  base: [number, number, number];
  grain: [number, number, number];
  seam: [number, number, number];
  stripWidth: number;
  /** A strip's length as a multiple of its width: from this many to twice this many. */
  strips: number;
}> = {
  "court": {
    seed: 20261019, stripWidth: 16, strips: 5,
    base: [232, 208, 174], grain: [198, 170, 134], seam: [186, 158, 122],
  },
  "hall": {
    seed: 20261020, stripWidth: 20, strips: 5,
    base: [204, 156, 102], grain: [166, 120, 74], seam: [150, 108, 66],
  },
};

const woodCanvases = new Map<WoodKind, HTMLCanvasElement>();
const WOOD_NORMAL_STRENGTH = 2.5;

function woodCanvas(kind: WoodKind): HTMLCanvasElement {
  return woodCanvases.get(kind) ?? finish(paintWood(kind));
}

/** Paints a wooden floor and its normal map, in steps (see buildNormalCanvas). */
function* paintWood(kind: WoodKind): Build<HTMLCanvasElement> {
  const cached = woodCanvases.get(kind);
  if (cached) return cached;

  const palette = WOOD[kind];
  const random = seededRandom(palette.seed);
  const size = 512;
  const strip = palette.stripWidth;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", READ_BACK)!;

  context.fillStyle = woodTone(palette.base, 1);
  context.fillRect(0, 0, size, size);
  let drawn = 0;
  for (let col = 0; col < size / strip; col += 1) {
    const x = col * strip;
    // Each column of strips starts at a different point, so board ends stagger lengthwise.
    let y = -((col % 3) * strip * 2.5);
    while (y < size) {
      const length = strip * (palette.strips + random() * palette.strips);
      context.fillStyle = woodTone(palette.base, 0.94 + random() * 0.12);
      context.fillRect(x, y, strip, length);
      // Fine grain running lengthwise along the strip.
      for (let line = 0; line < 8; line += 1) {
        if (painted(canvas, drawn++, 96)) yield "wood: grain";
        const grainX = x + 2 + random() * (strip - 4);
        context.strokeStyle = `rgba(${palette.grain[0]},${palette.grain[1]},${palette.grain[2]},${0.04 + random() * 0.09})`;
        context.lineWidth = 0.5 + random() * 0.9;
        context.beginPath();
        context.moveTo(grainX, y);
        for (let step = 1; step <= 6; step += 1) {
          context.lineTo(grainX + Math.sin(step * 1.3 + random()) * 1.1, y + length * step / 6);
        }
        context.stroke();
      }
      context.fillStyle = woodTone(palette.seam, 1);
      context.fillRect(x, y, strip, 1);
      y += length;
    }
    context.fillStyle = woodTone(palette.seam, 1);
    context.fillRect(x, 0, 1, size);
  }
  paintNow(canvas);
  yield "wood: painted";

  woodCanvases.set(kind, canvas);
  yield* buildNormalCanvas(canvas, WOOD_NORMAL_STRENGTH);
  return canvas;
}

function woodMaterial(
  kind: WoodKind,
  anisotropy: number,
  repeat: [number, number],
  roughness: number,
): THREE.MeshStandardMaterial {
  const { map, normalMap } = makeTiledTextures(
    woodCanvas(kind),
    anisotropy,
    repeat,
    THREE.RepeatWrapping,
    WOOD_NORMAL_STRENGTH,
  );
  return new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness,
    metalness: 0,
    side: THREE.BackSide,
  });
}

let cachedCourtWallCanvas: HTMLCanvasElement | undefined;

/**
 * Squash court wall texture: bright white plastered court panels up to the 5.6 m play-wall
 * coping line, and a recessed dark slate acoustic upper hall plenum above it to 9.5 m.
 */
function courtWallCanvas(): HTMLCanvasElement {
  if (cachedCourtWallCanvas) return cachedCourtWallCanvas;
  const width = 256;
  const height = 512;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", READ_BACK)!;
  const random = seededRandom(20261101);

  const playTopPx = Math.round(height * (1 - COURT.playHeight / COURT.height));

  // Upper acoustic plenum (from ceiling down to 5.6 m).
  const upperGrad = context.createLinearGradient(0, 0, 0, playTopPx);
  upperGrad.addColorStop(0, "rgb(36, 41, 47)");
  upperGrad.addColorStop(1, "rgb(48, 54, 62)");
  context.fillStyle = upperGrad;
  context.fillRect(0, 0, width, playTopPx);
  for (let x = 0; x < width; x += 16) {
    context.fillStyle = "rgba(22, 26, 30, 0.35)";
    context.fillRect(x, 0, 3, playTopPx);
  }

  // Lower white plaster play wall (from 5.6 m down to the floor).
  const lowerGrad = context.createLinearGradient(0, playTopPx, 0, height);
  lowerGrad.addColorStop(0, "rgb(235, 232, 225)");
  lowerGrad.addColorStop(0.15, "rgb(244, 242, 236)");
  lowerGrad.addColorStop(0.92, "rgb(241, 238, 232)");
  lowerGrad.addColorStop(1, "rgb(226, 222, 214)");
  context.fillStyle = lowerGrad;
  context.fillRect(0, playTopPx, width, height - playTopPx);

  // Subtle plaster grain and vertical panel expansion joints.
  for (let i = 0; i < 900; i += 1) {
    const x = random() * width;
    const y = playTopPx + random() * (height - playTopPx);
    const shade = 228 + Math.floor(random() * 20);
    context.fillStyle = `rgba(${shade},${shade - 2},${shade - 6},0.22)`;
    context.fillRect(x, y, 2 + random() * 4, 2 + random() * 4);
  }
  for (const jointX of [0, 128]) {
    context.fillStyle = "rgba(196, 192, 184, 0.55)";
    context.fillRect(jointX, playTopPx, 1.5, height - playTopPx);
  }

  // Coping shadow band at the top of the 5.6 m play wall.
  context.fillStyle = "rgb(175, 172, 165)";
  context.fillRect(0, playTopPx, width, 4);
  context.fillStyle = "rgba(0, 0, 0, 0.25)";
  context.fillRect(0, playTopPx + 4, width, 3);

  cachedCourtWallCanvas = canvas;
  return canvas;
}

const COURT_WALL_NORMAL_STRENGTH = 2.2;

function courtWallMaterial(anisotropy: number, wallLengthMetres: number): THREE.MeshStandardMaterial {
  const { map, normalMap } = makeTiledTextures(
    courtWallCanvas(),
    anisotropy,
    [wallLengthMetres / 2.13, 1],
    THREE.ClampToEdgeWrapping,
    COURT_WALL_NORMAL_STRENGTH,
  );
  return new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughness: 0.9,
    side: THREE.BackSide,
  });
}

let cachedGymWallCanvas: HTMLCanvasElement | undefined;

/**
 * Gymnasium wall texture: a dark slate-blue lower wainscot up to 2.5 m, a crisp datum rail,
 * and painted acoustic block/slat masonry above up to the 12.5 m roof trusses.
 */
function gymWallCanvas(): HTMLCanvasElement {
  if (cachedGymWallCanvas) return cachedGymWallCanvas;
  const width = 256;
  const height = 512;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", READ_BACK)!;

  const wainscotTopPx = Math.round(height * (1 - 2.5 / HALL.height));

  // Upper painted acoustic masonry blocks.
  const upperGrad = context.createLinearGradient(0, 0, 0, wainscotTopPx);
  upperGrad.addColorStop(0, "rgb(204, 209, 214)");
  upperGrad.addColorStop(0.2, "rgb(222, 225, 222)");
  upperGrad.addColorStop(1, "rgb(214, 217, 214)");
  context.fillStyle = upperGrad;
  context.fillRect(0, 0, width, wainscotTopPx);

  const courseH = 14;
  const blockW = 32;
  context.fillStyle = "rgba(175, 180, 178, 0.45)";
  for (let row = 0; row * courseH < wainscotTopPx; row += 1) {
    const y = row * courseH;
    context.fillRect(0, y, width, 1);
    const offset = (row % 2) * (blockW / 2);
    for (let x = offset; x < width; x += blockW) {
      context.fillRect(x, y, 1, courseH);
    }
  }

  // Lower dark slate-blue gym wainscot and datum rail.
  context.fillStyle = "rgb(74, 88, 102)";
  context.fillRect(0, wainscotTopPx, width, height - wainscotTopPx);
  context.fillStyle = "rgb(52, 62, 74)";
  context.fillRect(0, wainscotTopPx, width, 5);
  context.fillRect(0, height - 8, width, 8);

  cachedGymWallCanvas = canvas;
  return canvas;
}

const GYM_WALL_NORMAL_STRENGTH = 1.1;

function gymWallMaterial(anisotropy: number, wallLengthMetres: number): THREE.MeshStandardMaterial {
  const { map, normalMap } = makeTiledTextures(
    gymWallCanvas(),
    anisotropy,
    [wallLengthMetres / 3.2, 1],
    THREE.ClampToEdgeWrapping,
    GYM_WALL_NORMAL_STRENGTH,
  );
  return new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.16, 0.16),
    roughness: 0.9,
    side: THREE.BackSide,
  });
}

let cachedGymWindowCanvas: HTMLCanvasElement | undefined;
let cachedGymWindowEmissiveCanvas: HTMLCanvasElement | undefined;

/**
 * Clerestory window texture for the gymnasium: dark charcoal frame, bright sky-lit frosted
 * glass panes, and center vertical/horizontal mullions baked into a single mipmapped canvas
 * so the window never Z-fights or shimmers during camera damping.
 */
function gymWindowCanvas(): HTMLCanvasElement {
  if (cachedGymWindowCanvas) return cachedGymWindowCanvas;
  const width = 512;
  const height = 256;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;

  // Outer charcoal frame.
  context.fillStyle = "rgb(52, 59, 66)";
  context.fillRect(0, 0, width, height);

  // Frosted daylight glass pane.
  const padX = 22;
  const padY = 20;
  const glassGrad = context.createLinearGradient(0, padY, 0, height - padY);
  glassGrad.addColorStop(0, "rgb(236, 246, 255)");
  glassGrad.addColorStop(0.55, "rgb(228, 242, 255)");
  glassGrad.addColorStop(1, "rgb(214, 232, 248)");
  context.fillStyle = glassGrad;
  context.fillRect(padX, padY, width - padX * 2, height - padY * 2);

  // Soft inner frame shadow bevel.
  context.strokeStyle = "rgba(96, 112, 128, 0.45)";
  context.lineWidth = 3;
  context.strokeRect(padX + 1.5, padY + 1.5, width - padX * 2 - 3, height - padY * 2 - 3);

  // Center vertical and horizontal mullions with soft edge falloff for clean mipmapping.
  const vGrad = context.createLinearGradient(width / 2 - 7, 0, width / 2 + 7, 0);
  vGrad.addColorStop(0, "rgba(180, 190, 200, 0.35)");
  vGrad.addColorStop(0.2, "rgb(207, 213, 220)");
  vGrad.addColorStop(0.8, "rgb(207, 213, 220)");
  vGrad.addColorStop(1, "rgba(180, 190, 200, 0.35)");
  context.fillStyle = vGrad;
  context.fillRect(width / 2 - 7, padY, 14, height - padY * 2);

  const hGrad = context.createLinearGradient(0, height / 2 - 6, 0, height / 2 + 6);
  hGrad.addColorStop(0, "rgba(180, 190, 200, 0.35)");
  hGrad.addColorStop(0.2, "rgb(207, 213, 220)");
  hGrad.addColorStop(0.8, "rgb(207, 213, 220)");
  hGrad.addColorStop(1, "rgba(180, 190, 200, 0.35)");
  context.fillStyle = hGrad;
  context.fillRect(padX, height / 2 - 6, width - padX * 2, 12);

  cachedGymWindowCanvas = canvas;
  return canvas;
}

function gymWindowEmissiveCanvas(): HTMLCanvasElement {
  if (cachedGymWindowEmissiveCanvas) return cachedGymWindowEmissiveCanvas;
  const width = 512;
  const height = 256;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;

  context.fillStyle = "rgb(0, 0, 0)";
  context.fillRect(0, 0, width, height);

  const padX = 22;
  const padY = 20;
  context.fillStyle = "rgb(224, 238, 252)";
  context.fillRect(padX, padY, width - padX * 2, height - padY * 2);

  context.fillStyle = "rgb(36, 42, 48)";
  context.fillRect(width / 2 - 5, padY, 10, height - padY * 2);
  context.fillRect(padX, height / 2 - 4, width - padX * 2, 8);

  cachedGymWindowEmissiveCanvas = canvas;
  return canvas;
}

function gymWindowMaterial(anisotropy: number): THREE.MeshStandardMaterial {
  const map = new THREE.CanvasTexture(gymWindowCanvas());
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = anisotropy;

  const emissiveMap = new THREE.CanvasTexture(gymWindowEmissiveCanvas());
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.generateMipmaps = true;
  emissiveMap.minFilter = THREE.LinearMipmapLinearFilter;
  emissiveMap.magFilter = THREE.LinearFilter;
  emissiveMap.anisotropy = anisotropy;

  return new THREE.MeshStandardMaterial({
    map,
    emissive: new THREE.Color(0xe8f4ff),
    emissiveMap,
    emissiveIntensity: 0.72,
    roughness: 0.55,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
}

let cachedGymWallPadCanvas: HTMLCanvasElement | undefined;

/**
 * Royal-blue padded safety wall mat texture (16 vertical vinyl cushions across the 10.4 m
 * pad bank). Baked into a single mipmapped texture so the vertical seams between cushions
 * filter smoothly rather than sub-pixel aliasing or Z-fighting during camera damping.
 */
function gymWallPadCanvas(): HTMLCanvasElement {
  if (cachedGymWallPadCanvas) return cachedGymWallPadCanvas;
  const width = 512;
  const height = 256;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;

  // Dark navy backing & border seam.
  context.fillStyle = "rgb(18, 43, 74)";
  context.fillRect(0, 0, width, height);

  const cushions = 16;
  const slotW = width / cushions;
  const padTop = 9;
  const padH = height - padTop * 2;
  for (let i = 0; i < cushions; i += 1) {
    const x0 = i * slotW + 2.5;
    const w = slotW - 5;
    const grad = context.createLinearGradient(x0, 0, x0 + w, 0);
    grad.addColorStop(0, "rgb(23, 55, 94)");
    grad.addColorStop(0.18, "rgb(31, 72, 120)");
    grad.addColorStop(0.5, "rgb(34, 78, 128)");
    grad.addColorStop(0.82, "rgb(29, 68, 114)");
    grad.addColorStop(1, "rgb(21, 51, 88)");
    context.fillStyle = grad;
    context.fillRect(x0, padTop, w, padH);
  }

  cachedGymWallPadCanvas = canvas;
  return canvas;
}

function gymWallPadMaterial(anisotropy: number): THREE.MeshStandardMaterial {
  const map = new THREE.CanvasTexture(gymWallPadCanvas());
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = anisotropy;

  return new THREE.MeshStandardMaterial({
    map,
    roughness: 0.72,
    metalness: 0.02,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
}

let cachedGymDoorCanvas: HTMLCanvasElement | undefined;

/**
 * Double gym exit door texture: dark steel frame, twin door leaves, center astragal,
 * upper glazed vision lites and horizontal crash bars baked into a single mipmapped canvas.
 */
function gymDoorCanvas(): HTMLCanvasElement {
  if (cachedGymDoorCanvas) return cachedGymDoorCanvas;
  const width = 256;
  const height = 256;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;

  // Outer door frame.
  context.fillStyle = "rgb(52, 59, 66)";
  context.fillRect(0, 0, width, height);

  // Twin steel door leaves.
  const padX = 10;
  const padTop = 10;
  context.fillStyle = "rgb(45, 52, 59)";
  context.fillRect(padX, padTop, width - padX * 2, height - padTop);

  // Center astragal seam.
  context.fillStyle = "rgb(207, 213, 220)";
  context.fillRect(width / 2 - 2.5, padTop, 5, height - padTop);

  // Upper vision glass lites and horizontal crash bars on each leaf.
  for (const leafCenter of [width * 0.28, width * 0.72]) {
    context.fillStyle = "rgb(218, 232, 245)";
    context.fillRect(leafCenter - 18, 42, 36, 70);
    context.strokeStyle = "rgb(165, 175, 185)";
    context.lineWidth = 2;
    context.strokeRect(leafCenter - 18, 42, 36, 70);

    // Crash bar.
    context.fillStyle = "rgb(207, 213, 220)";
    context.fillRect(leafCenter - 40, 142, 80, 6);
  }

  cachedGymDoorCanvas = canvas;
  return canvas;
}

function gymDoorMaterial(anisotropy: number): THREE.MeshStandardMaterial {
  const map = new THREE.CanvasTexture(gymDoorCanvas());
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = anisotropy;

  return new THREE.MeshStandardMaterial({
    map,
    roughness: 0.68,
    metalness: 0.15,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
}

let cachedBallroomWallCanvas: HTMLCanvasElement | undefined;
let cachedBallroomWallEmissiveCanvas: HTMLCanvasElement | undefined;
let cachedBallroomPlainWallCanvas: HTMLCanvasElement | undefined;
let cachedBallroomPlainWallEmissiveCanvas: HTMLCanvasElement | undefined;

/**
 * Ballroom feature wood-veneer wall texture:
 * - Upper slatted wood-veneer wall (3.4 m to 10.45 m): full-height vertical plain-sliced
 *   white-oak, medium walnut, and dark charcoal-brown vertical accent strips of varying
 *   widths, with crisp narrow vertical warm-white LED light strips spaced every 2.6 m and
 *   a soft ceiling-wash glow at the top where each vertical LED meets the ceiling tracks.
 * - Lower wainscot (0 to 3.4 m): rich dark walnut architectural wood panelling with a
 *   clean horizontal datum rail at 3.4 m.
 */
function ballroomWallCanvas(): HTMLCanvasElement {
  return cachedBallroomWallCanvas ?? finish(paintBallroomWall());
}

/** Paints it in steps (see buildSteps.ts), for a build to do ahead. */
function* paintBallroomWall(): Build<HTMLCanvasElement> {
  if (cachedBallroomWallCanvas) return cachedBallroomWallCanvas;
  const width = 512;
  const height = 512;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", READ_BACK)!;
  const random = seededRandom(20261214);

  const wainscotTopPx = Math.round(height * (1 - 3.4 / BALLROOM.height));

  // 1. Upper full-height vertical wood-veneer slats (3.4 m to 10.45 m) in honey oak,
  // medium warm walnut, and narrow dark charcoal-brown vertical accent strips.
  context.fillStyle = "rgb(24, 19, 15)";
  context.fillRect(0, 0, width, wainscotTopPx);
  let x = 0;
  while (x < width) {
    const roll = random();
    const isDarkStripe = roll < 0.22;
    const isMediumWalnut = !isDarkStripe && roll < 0.42;
    const slatW = isDarkStripe
      ? 5 + Math.floor(random() * 7)
      : 10 + Math.floor(random() * 18);
    const base: [number, number, number] = isDarkStripe
      ? [46, 35, 27]
      : isMediumWalnut
        ? [138, 98, 64]
        : [204, 156, 106];
    const factor = 0.88 + random() * 0.24;
    context.fillStyle = woodTone(base, factor);
    context.fillRect(x, 0, Math.max(2, slatW - 1.5), wainscotTopPx - 2);

    // Fine vertical wood grain streaks running the full height of each veneer strip.
    context.fillStyle = woodTone(
      isDarkStripe ? [30, 22, 17] : [148, 106, 68],
      factor * 0.92,
    );
    for (let g = 0; g < 3; g += 1) {
      const gx = x + 1 + random() * Math.max(1, slatW - 3.5);
      context.fillRect(gx, 0, 0.9, wainscotTopPx - 2);
    }

    // Subtle horizontal veneer butt joint on occasional boards.
    if (!isDarkStripe && random() < 0.45) {
      const jointY = Math.round((0.28 + random() * 0.44) * wainscotTopPx);
      context.fillStyle = "rgba(32, 24, 18, 0.45)";
      context.fillRect(x, jointY, Math.max(2, slatW - 1.5), 1.5);
    }
    x += slatW;
  }

  // 2. Lower dark walnut wood wainscot (0 to 3.4 m).
  context.fillStyle = "rgb(52, 39, 30)";
  context.fillRect(0, wainscotTopPx, width, height - wainscotTopPx);
  for (let px = 0; px < width; px += 32) {
    const tone = 0.92 + random() * 0.16;
    context.fillStyle = woodTone([64, 48, 36], tone);
    context.fillRect(px + 1, wainscotTopPx + 5, 30, height - wainscotTopPx - 15);
  }
  // Crisp horizontal datum trim rail at 3.4 m and dark base plinth.
  context.fillStyle = "rgb(86, 65, 48)";
  context.fillRect(0, wainscotTopPx - 3, width, 6);
  context.fillStyle = "rgb(26, 20, 16)";
  context.fillRect(0, height - 10, width, 10);

  // Compute and cache the wood normal map before painting the flush diffused LED channels,
  // so the normal map stays smooth across the LED diffusers.
  yield* buildNormalCanvas(canvas, 1.2);

  // 3. Integrated vertical warm-white LED channels in the upper wood-slat frieze (two per
  // 5.2 m tile = 2.6 m spacing at cx = 128, 384, aligned with the ceiling LED tracks).
  const ledTop = 0;
  const ledH = wainscotTopPx - 4;
  for (const cx of [128, 384]) {
    const halo = context.createLinearGradient(cx - 14, 0, cx + 14, 0);
    halo.addColorStop(0, "rgba(255, 242, 216, 0)");
    halo.addColorStop(0.34, "rgba(255, 242, 216, 0.22)");
    halo.addColorStop(0.5, "rgba(255, 250, 238, 0.96)");
    halo.addColorStop(0.66, "rgba(255, 242, 216, 0.22)");
    halo.addColorStop(1, "rgba(255, 242, 216, 0)");
    context.fillStyle = halo;
    context.fillRect(cx - 14, ledTop, 28, ledH);

    // Subtle bright grazing pool near the ceiling soffit where the vertical and ceiling LEDs meet.
    const topPool = context.createRadialGradient(cx, 6, 2, cx, 6, 28);
    topPool.addColorStop(0, "rgba(255, 250, 238, 0.55)");
    topPool.addColorStop(1, "rgba(255, 242, 216, 0)");
    context.fillStyle = topPool;
    context.fillRect(cx - 28, 0, 56, 36);

    context.fillStyle = "rgb(32, 25, 20)";
    context.fillRect(cx - 5, ledTop, 10, ledH);
    const lens = context.createLinearGradient(cx - 3.5, 0, cx + 3.5, 0);
    lens.addColorStop(0, "rgb(238, 224, 198)");
    lens.addColorStop(0.5, "rgb(255, 252, 244)");
    lens.addColorStop(1, "rgb(238, 224, 198)");
    context.fillStyle = lens;
    context.fillRect(cx - 3.5, ledTop, 7, ledH - 2);
  }

  paintNow(canvas);
  yield "ballroomwall: painted";
  cachedBallroomWallCanvas = canvas;
  return canvas;
}

function ballroomWallEmissiveCanvas(): HTMLCanvasElement {
  if (cachedBallroomWallEmissiveCanvas) return cachedBallroomWallEmissiveCanvas;
  const width = 512;
  const height = 512;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  const wainscotTopPx = Math.round(height * (1 - 3.4 / BALLROOM.height));

  context.fillStyle = "rgb(0, 0, 0)";
  context.fillRect(0, 0, width, height);

  const ledTop = 0;
  const ledH = wainscotTopPx - 4;
  for (const cx of [128, 384]) {
    const glow = context.createLinearGradient(cx - 11, 0, cx + 11, 0);
    glow.addColorStop(0, "rgb(0, 0, 0)");
    glow.addColorStop(0.32, "rgb(52, 46, 38)");
    glow.addColorStop(0.5, "rgb(255, 248, 232)");
    glow.addColorStop(0.68, "rgb(52, 46, 38)");
    glow.addColorStop(1, "rgb(0, 0, 0)");
    context.fillStyle = glow;
    context.fillRect(cx - 11, ledTop, 22, ledH - 2);
  }

  cachedBallroomWallEmissiveCanvas = canvas;
  return canvas;
}

/**
 * Plain end/side wall texture for the far end of the ballroom: smooth matte charcoal-taupe upper wall (3.4 m to 10.45 m) with no wood slats or
 * LED strips, over the matching dark walnut wood-veneer lower wainscot (0 to 3.4 m).
 */
function ballroomPlainWallCanvas(): HTMLCanvasElement {
  return cachedBallroomPlainWallCanvas ?? finish(paintBallroomPlainWall());
}

/** Paints it in steps (see buildSteps.ts), for a build to do ahead. */
function* paintBallroomPlainWall(): Build<HTMLCanvasElement> {
  if (cachedBallroomPlainWallCanvas) return cachedBallroomPlainWallCanvas;
  const width = 512;
  const height = 512;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", READ_BACK)!;
  const random = seededRandom(20261221);

  const wainscotTopPx = Math.round(height * (1 - 3.4 / BALLROOM.height));

  // 1. Plain matte pale grey-taupe upper wall (3.4 m to 10.45 m).
  const upperGrad = context.createLinearGradient(0, 0, 0, wainscotTopPx);
  upperGrad.addColorStop(0, "rgb(150, 142, 133)");
  upperGrad.addColorStop(0.5, "rgb(160, 152, 142)");
  upperGrad.addColorStop(1, "rgb(152, 144, 135)");
  context.fillStyle = upperGrad;
  context.fillRect(0, 0, width, wainscotTopPx);

  // Very subtle architectural acoustic-panel vertical seams.
  for (let px = 0; px < width; px += 128) {
    context.fillStyle = "rgba(112, 105, 97, 0.45)";
    context.fillRect(px, 0, 1.5, wainscotTopPx);
  }

  // The ceiling's oak carried round the top of the wall as a frieze, with an LED line under it
  // (lit in ballroomPlainWallEmissiveCanvas).
  for (let px = 0; px < width; px += 9) {
    context.fillStyle = woodTone([212, 166, 112], 0.9 + random() * 0.2);
    context.fillRect(px, 0, 8, BALLROOM_FRIEZE_PX);
  }
  context.fillStyle = "rgb(30, 26, 22)";
  context.fillRect(0, BALLROOM_FRIEZE_PX, width, 5);
  context.fillStyle = "rgb(255, 250, 238)";
  context.fillRect(0, BALLROOM_FRIEZE_PX + 1, width, 3);

  // 2. Lower dark walnut wood wainscot (0 to 3.4 m) matching the rest of the ballroom.
  context.fillStyle = "rgb(52, 39, 30)";
  context.fillRect(0, wainscotTopPx, width, height - wainscotTopPx);
  for (let px = 0; px < width; px += 32) {
    const tone = 0.92 + random() * 0.16;
    context.fillStyle = woodTone([64, 48, 36], tone);
    context.fillRect(px + 1, wainscotTopPx + 5, 30, height - wainscotTopPx - 15);
  }
  context.fillStyle = "rgb(86, 65, 48)";
  context.fillRect(0, wainscotTopPx - 3, width, 6);
  context.fillStyle = "rgb(26, 20, 16)";
  context.fillRect(0, height - 10, width, 10);

  yield* buildNormalCanvas(canvas, 0.9);
  paintNow(canvas);
  yield "ballroomplainwall: painted";
  cachedBallroomPlainWallCanvas = canvas;
  return canvas;
}

/** How deep the end walls' oak frieze is, in their 512 px canvas: about 0.9 m. */
const BALLROOM_FRIEZE_PX = 44;

/** The end walls' LED line under the frieze, and a soft wash of its light down the wall. */
function ballroomPlainWallEmissiveCanvas(): HTMLCanvasElement {
  if (cachedBallroomPlainWallEmissiveCanvas) return cachedBallroomPlainWallEmissiveCanvas;
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "rgb(0, 0, 0)";
  context.fillRect(0, 0, size, size);
  const wash = context.createLinearGradient(0, BALLROOM_FRIEZE_PX, 0, BALLROOM_FRIEZE_PX + 90);
  wash.addColorStop(0, "rgb(70, 62, 50)");
  wash.addColorStop(1, "rgb(0, 0, 0)");
  context.fillStyle = wash;
  context.fillRect(0, BALLROOM_FRIEZE_PX, size, 90);
  context.fillStyle = "rgb(255, 250, 238)";
  context.fillRect(0, BALLROOM_FRIEZE_PX, size, 5);
  cachedBallroomPlainWallEmissiveCanvas = canvas;
  return canvas;
}

function ballroomPlainWallMaterial(
  anisotropy: number,
  wallLengthMetres: number,
): THREE.MeshStandardMaterial {
  const repeat: [number, number] = [wallLengthMetres / 5.2, 1];
  const { map, normalMap } = makeTiledTextures(
    ballroomPlainWallCanvas(),
    anisotropy,
    repeat,
    THREE.ClampToEdgeWrapping,
    0.9,
  );
  const emissiveMap = new THREE.CanvasTexture(ballroomPlainWallEmissiveCanvas());
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.ClampToEdgeWrapping;
  emissiveMap.repeat.set(repeat[0], repeat[1]);
  emissiveMap.anisotropy = anisotropy;
  return new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.12, 0.12),
    emissive: new THREE.Color(0xfff4df),
    emissiveMap,
    emissiveIntensity: 1,
    roughness: 0.86,
    side: THREE.BackSide,
  });
}

function ballroomWallMaterial(anisotropy: number, wallLengthMetres: number): THREE.MeshStandardMaterial {
  const repeat: [number, number] = [wallLengthMetres / 5.2, 1];
  const { map, normalMap } = makeTiledTextures(
    ballroomWallCanvas(),
    anisotropy,
    repeat,
    THREE.ClampToEdgeWrapping,
    1.2,
  );
  const emissiveMap = new THREE.CanvasTexture(ballroomWallEmissiveCanvas());
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.ClampToEdgeWrapping;
  emissiveMap.repeat.set(repeat[0], repeat[1]);
  emissiveMap.generateMipmaps = true;
  emissiveMap.minFilter = THREE.LinearMipmapLinearFilter;
  emissiveMap.magFilter = THREE.LinearFilter;
  emissiveMap.anisotropy = anisotropy;

  return new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.18, 0.18),
    emissive: new THREE.Color(0xfff4df),
    emissiveMap,
    emissiveIntensity: 0.85,
    roughness: 0.78,
    side: THREE.BackSide,
  });
}

let cachedBallroomCeilingCanvas: HTMLCanvasElement | undefined;
let cachedBallroomCeilingEmissiveCanvas: HTMLCanvasElement | undefined;

/**
 * The ceiling's LED bars, in its 512 px tile (10.4 m across X, 5.2 m along Z): long staggered
 * lines on the main tracks at cy = 128 and 384 (in line with the long walls' vertical LEDs),
 * and a shorter one on the secondary track at cy = 256. Long, near-continuous lines across the
 * room.
 */
const BALLROOM_CEILING_LED_BARS: readonly { cy: number; xStart: number; xLen: number }[] = [
  { cy: 128, xStart: 10, xLen: 470 },
  { cy: 384, xStart: 40, xLen: 450 },
  { cy: 256, xStart: 64, xLen: 330 },
];

/**
 * Ballroom ceiling texture (laid
 * so the wood veneer bands, dark multi-louver slots and linear LED bars span across X
 * between the two long wood-veneer side walls ±X, perpendicular to the short plain end walls):
 * Wide bands of warm honey-oak wood veneer planks running along X (canvas horizontal axis),
 * subdivided by narrow recessed black multi-louver acoustic/HVAC slot bands and thin, long
 * staggered linear white LED bars aligned at `cy = 128, 384` (every 2.6 m along Z) with the
 * long walls' vertical LED strips.
 */
function ballroomCeilingCanvas(): HTMLCanvasElement {
  return cachedBallroomCeilingCanvas ?? finish(paintBallroomCeiling());
}

/** Paints it in steps (see buildSteps.ts), for a build to do ahead. */
function* paintBallroomCeiling(): Build<HTMLCanvasElement> {
  if (cachedBallroomCeilingCanvas) return cachedBallroomCeilingCanvas;
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", READ_BACK)!;
  const random = seededRandom(20261215);

  // Deep matte black acoustic plenum backing.
  context.fillStyle = "rgb(18, 20, 23)";
  context.fillRect(0, 0, size, size);

  // Helper to paint a horizontal band (along X) of staggered honey-oak veneer planks from y0 to y1.
  const fillVeneerBand = (y0: number, y1: number, plankW: number) => {
    let y = y0;
    let row = 0;
    while (y < y1 - 1) {
      const h = Math.min(plankW, y1 - y);
      let x = -((row * 67) % 140);
      while (x < size) {
        const len = 140 + Math.floor(random() * 150);
        const factor = 0.88 + random() * 0.22;
        context.fillStyle = woodTone([218, 172, 118], factor);
        context.fillRect(x, y, len - 1.5, Math.max(2, h - 1.2));
        // Subtle longitudinal wood-grain lines along X.
        context.fillStyle = woodTone([156, 114, 72], factor * 0.93);
        context.fillRect(x, y + h * 0.35, len - 1.5, 0.8);
        if (h > 8) {
          context.fillRect(x, y + h * 0.72, len - 1.5, 0.8);
        }
        x += len;
      }
      y += h;
      row += 1;
    }
  };

  // Helper to paint a narrow dark multi-louver acoustic slot band along X (thin wood blades over black plenum).
  const fillLouverSlot = (yCenter: number, slotW: number, blades: number) => {
    const y0 = yCenter - slotW / 2;
    context.fillStyle = "rgb(14, 16, 19)";
    context.fillRect(0, y0, size, slotW);
    const step = slotW / (blades + 1);
    for (let i = 1; i <= blades; i += 1) {
      const by = y0 + i * step - 1.1;
      context.fillStyle = woodTone([158, 116, 74], 0.85);
      context.fillRect(0, by, size, 2.2);
    }
  };

  // Two 2.6 m structural ceiling bays per 5.2 m (512 px) tile along Z, centered on the LED tracks at cy = 128, 384.
  for (const bayStart of [0, 256]) {
    fillVeneerBand(bayStart + 10, bayStart + 112, 14.5);
    fillVeneerBand(bayStart + 144, bayStart + 246, 14.5);
    fillLouverSlot(bayStart + 60, 14, 2);
    fillLouverSlot(bayStart + 196, 14, 2);
    fillLouverSlot(bayStart + 128, 30, 4);
  }
  // Louver slots along the tile edges (y = 0 / 512 and y = 256).
  fillLouverSlot(0, 18, 2);
  fillLouverSlot(256, 18, 2);
  fillLouverSlot(512, 18, 2);

  yield* buildNormalCanvas(canvas, 1.4);

  // Crisp, thin staggered linear warm-white LED light bars running along X inside the tracks.
  for (const bar of BALLROOM_CEILING_LED_BARS) {
    const halo = context.createLinearGradient(0, bar.cy - 9, 0, bar.cy + 9);
    halo.addColorStop(0, "rgba(255, 246, 228, 0)");
    halo.addColorStop(0.32, "rgba(255, 246, 228, 0.25)");
    halo.addColorStop(0.5, "rgba(255, 252, 244, 0.98)");
    halo.addColorStop(0.68, "rgba(255, 246, 228, 0.25)");
    halo.addColorStop(1, "rgba(255, 246, 228, 0)");
    context.fillStyle = halo;
    context.fillRect(bar.xStart, bar.cy - 9, bar.xLen, 18);

    const core = context.createLinearGradient(0, bar.cy - 3, 0, bar.cy + 3);
    core.addColorStop(0, "rgb(235, 224, 204)");
    core.addColorStop(0.5, "rgb(255, 253, 248)");
    core.addColorStop(1, "rgb(235, 224, 204)");
    context.fillStyle = core;
    context.fillRect(bar.xStart, bar.cy - 3, bar.xLen, 6);
  }

  paintNow(canvas);
  yield "ballroomceiling: painted";
  cachedBallroomCeilingCanvas = canvas;
  return canvas;
}

function ballroomCeilingEmissiveCanvas(): HTMLCanvasElement {
  if (cachedBallroomCeilingEmissiveCanvas) return cachedBallroomCeilingEmissiveCanvas;
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "rgb(0, 0, 0)";
  context.fillRect(0, 0, size, size);

  // The oak itself glows faintly: the light the bars and the room throw back up onto it, which
  // keeps the ceiling honey-coloured rather than brown in the dim house light.
  // The louver slots stay dark, since this is the ceiling's own picture, dimmed.
  context.globalAlpha = 0.3;
  context.drawImage(ballroomCeilingCanvas(), 0, 0);
  context.globalAlpha = 1;

  // The bars glow wider than they are drawn, so a line still shows across the room once the
  // texture is shrunk for the distance.
  for (const bar of BALLROOM_CEILING_LED_BARS) {
    const glow = context.createLinearGradient(0, bar.cy - 9, 0, bar.cy + 9);
    glow.addColorStop(0, "rgba(255, 250, 238, 0)");
    glow.addColorStop(0.3, "rgba(255, 246, 228, 0.35)");
    glow.addColorStop(0.5, "rgb(255, 252, 244)");
    glow.addColorStop(0.7, "rgba(255, 246, 228, 0.35)");
    glow.addColorStop(1, "rgba(255, 250, 238, 0)");
    context.fillStyle = glow;
    context.fillRect(bar.xStart, bar.cy - 9, bar.xLen, 18);
  }

  cachedBallroomCeilingEmissiveCanvas = canvas;
  return canvas;
}

function ballroomCeilingMaterial(
  anisotropy: number,
  repeat: [number, number],
): THREE.MeshStandardMaterial {
  const { map, normalMap } = makeTiledTextures(
    ballroomCeilingCanvas(),
    anisotropy,
    repeat,
    THREE.RepeatWrapping,
    1.5,
  );
  const emissiveMap = new THREE.CanvasTexture(ballroomCeilingEmissiveCanvas());
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.repeat.set(repeat[0], repeat[1]);
  emissiveMap.generateMipmaps = true;
  emissiveMap.minFilter = THREE.LinearMipmapLinearFilter;
  emissiveMap.magFilter = THREE.LinearFilter;
  emissiveMap.anisotropy = anisotropy;

  return new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.22, 0.22),
    emissive: new THREE.Color(0xfff9ee),
    emissiveMap,
    emissiveIntensity: 1.4,
    roughness: 0.72,
    side: THREE.BackSide,
  });
}

let cachedCurtainCanvas: HTMLCanvasElement | undefined;

/**
 * Matte-black pleated stage backdrop curtain texture: deep charcoal-black velour folds
 * that absorb glare and give juggled balls, clubs and rings crisp contrast.
 */
const CURTAIN_NORMAL_STRENGTH = 3.5;

function curtainCanvas(): HTMLCanvasElement {
  return cachedCurtainCanvas ?? finish(paintCurtain());
}

/** Paints it in steps (see buildSteps.ts), for a build to do ahead. */
function* paintCurtain(): Build<HTMLCanvasElement> {
  if (cachedCurtainCanvas) return cachedCurtainCanvas;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", READ_BACK)!;
  const random = seededRandom(20261218);

  const image = context.createImageData(size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = (x / size) * Math.PI * 2;
      const pleat = Math.sin(u * 8) * 0.55 + Math.sin(u * 16 + 0.8) * 0.3 + Math.cos(u * 24) * 0.15;
      const weave = (random() - 0.5) * 2.2;
      const v = Math.max(8, Math.min(34, Math.round(18 + pleat * 8 + weave)));
      const idx = (y * size + x) * 4;
      image.data[idx] = v;
      image.data[idx + 1] = v + 1;
      image.data[idx + 2] = v + 3;
      image.data[idx + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  paintNow(canvas);
  yield "curtain: painted";
  cachedCurtainCanvas = canvas;
  yield* buildNormalCanvas(canvas, CURTAIN_NORMAL_STRENGTH);
  return canvas;
}

function curtainMaterial(anisotropy: number, repeat: [number, number]): THREE.MeshStandardMaterial {
  const { map, normalMap } = makeTiledTextures(
    curtainCanvas(),
    anisotropy,
    repeat,
    THREE.ClampToEdgeWrapping,
    CURTAIN_NORMAL_STRENGTH,
  );
  return new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.55, 0.15),
    roughness: 0.96,
    metalness: 0,
  });
}

let cachedStageDeckCanvas: HTMLCanvasElement | undefined;

/** Dark matte non-slip stage deck panels for the competition stage platform. */
const STAGE_DECK_NORMAL_STRENGTH = 2.0;

function stageDeckCanvas(): HTMLCanvasElement {
  return cachedStageDeckCanvas ?? finish(paintStageDeck());
}

/** Paints it in steps (see buildSteps.ts), for a build to do ahead. */
function* paintStageDeck(): Build<HTMLCanvasElement> {
  if (cachedStageDeckCanvas) return cachedStageDeckCanvas;
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", READ_BACK)!;
  const random = seededRandom(20261219);

  context.fillStyle = "rgb(34, 37, 43)";
  context.fillRect(0, 0, size, size);
  const image = context.getImageData(0, 0, size, size);
  for (let i = 0; i < image.data.length; i += 4) {
    const grain = (random() - 0.5) * 8;
    image.data[i] = Math.max(0, Math.min(255, image.data[i] + grain));
    image.data[i + 1] = Math.max(0, Math.min(255, image.data[i + 1] + grain));
    image.data[i + 2] = Math.max(0, Math.min(255, image.data[i + 2] + grain));
  }
  context.putImageData(image, 0, 0);
  context.fillStyle = "rgb(20, 22, 26)";
  context.fillRect(0, 0, size, 2);
  context.fillRect(0, 0, 2, size);
  context.fillRect(0, 128, size, 1.5);

  paintNow(canvas);
  yield "stagedeck: painted";
  cachedStageDeckCanvas = canvas;
  yield* buildNormalCanvas(canvas, STAGE_DECK_NORMAL_STRENGTH);
  return canvas;
}

function stageDeckMaterial(anisotropy: number): THREE.MeshStandardMaterial {
  const { map, normalMap } = makeTiledTextures(
    stageDeckCanvas(),
    anisotropy,
    [4, 2],
    THREE.RepeatWrapping,
    STAGE_DECK_NORMAL_STRENGTH,
  );
  return new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.25, 0.25),
    roughness: 0.78,
    metalness: 0.05,
  });
}

let cachedBallroomCarpetCanvas: HTMLCanvasElement | undefined;

/**
 * Ballroom carpet texture: a seamless periodic network of large
 * faceted triangles subdivided into nested offset sub-triangles in Pacific blue, burnt
 * amber/ochre, charcoal slate and warm greige, separated by crisp pale warm-grey lines.
 */
const CARPET_NORMAL_STRENGTH = 2.4;

function ballroomCarpetCanvas(): HTMLCanvasElement {
  return cachedBallroomCarpetCanvas ?? finish(paintBallroomCarpet());
}

/** Paints it in steps (see buildSteps.ts), for a build to do ahead. */
function* paintBallroomCarpet(): Build<HTMLCanvasElement> {
  if (cachedBallroomCarpetCanvas) return cachedBallroomCarpetCanvas;
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", READ_BACK)!;
  const random = seededRandom(20261216);

  context.fillStyle = "rgb(98, 94, 88)";
  context.fillRect(0, 0, size, size);

  const palettes: readonly [string, string, string][] = [
    ["rgb(29, 78, 112)", "rgb(44, 98, 134)", "rgb(118, 112, 104)"],   // Deep Pacific blue
    ["rgb(36, 86, 120)", "rgb(72, 76, 82)", "rgb(138, 130, 120)"],    // Slate blue & taupe
    ["rgb(184, 102, 34)", "rgb(204, 124, 46)", "rgb(112, 106, 98)"],  // Burnt amber accent
    ["rgb(68, 72, 78)", "rgb(92, 96, 102)", "rgb(136, 128, 118)"],    // Charcoal & greige
    ["rgb(122, 114, 104)", "rgb(82, 86, 92)", "rgb(152, 144, 132)"],  // Warm taupe & slate
    ["rgb(168, 92, 32)", "rgb(34, 82, 116)", "rgb(96, 92, 86)"],      // Amber & Pacific blue
  ];

  const grid = 4;
  const step = size / grid;
  const offsets: [number, number][][] = [];
  for (let gy = 0; gy < grid; gy += 1) {
    const row: [number, number][] = [];
    for (let gx = 0; gx < grid; gx += 1) {
      row.push([
        (random() - 0.5) * step * 0.52,
        (random() - 0.5) * step * 0.52,
      ]);
    }
    offsets.push(row);
  }

  const pointAt = (gx: number, gy: number): [number, number] => {
    const wx = ((gx % grid) + grid) % grid;
    const wy = ((gy % grid) + grid) % grid;
    const [ox, oy] = offsets[wy][wx];
    return [gx * step + ox, gy * step + oy];
  };

  const drawFacetedTriangle = (
    p0: [number, number],
    p1: [number, number],
    p2: [number, number],
    palette: readonly [string, string, string],
    styleSeed: number,
  ) => {
    const cx = (p0[0] + p1[0] + p2[0]) / 3;
    const cy = (p0[1] + p1[1] + p2[1]) / 3;
    const apex: [number, number] = [
      cx * 0.65 + p0[0] * 0.35,
      cy * 0.65 + p0[1] * 0.35,
    ];

    context.fillStyle = palette[2];
    context.beginPath();
    context.moveTo(p0[0], p0[1]);
    context.lineTo(p1[0], p1[1]);
    context.lineTo(p2[0], p2[1]);
    context.closePath();
    context.fill();

    const corners: [number, number][] = [p0, p1, p2];
    for (let k = 0; k < 3; k += 1) {
      const a = corners[k];
      const b = corners[(k + 1) % 3];
      context.fillStyle = palette[(k + styleSeed) % 3];
      context.beginPath();
      context.moveTo(apex[0], apex[1]);
      context.lineTo(a[0], a[1]);
      context.lineTo(b[0], b[1]);
      context.closePath();
      context.fill();

      if (k === styleSeed % 3) {
        const shrink = 0.58;
        const ia: [number, number] = [apex[0] + (a[0] - apex[0]) * shrink, apex[1] + (a[1] - apex[1]) * shrink];
        const ib: [number, number] = [apex[0] + (b[0] - apex[0]) * shrink, apex[1] + (b[1] - apex[1]) * shrink];
        context.fillStyle = palette[0];
        context.beginPath();
        context.moveTo(apex[0], apex[1]);
        context.lineTo(ia[0], ia[1]);
        context.lineTo(ib[0], ib[1]);
        context.closePath();
        context.fill();
      }
    }

    context.strokeStyle = "rgba(204, 198, 188, 0.72)";
    context.lineWidth = 2.0;
    for (const corner of corners) {
      context.beginPath();
      context.moveTo(apex[0], apex[1]);
      context.lineTo(corner[0], corner[1]);
      context.stroke();
    }
    context.strokeStyle = "rgba(216, 210, 200, 0.88)";
    context.lineWidth = 3.2;
    context.beginPath();
    context.moveTo(p0[0], p0[1]);
    context.lineTo(p1[0], p1[1]);
    context.lineTo(p2[0], p2[1]);
    context.closePath();
    context.stroke();
  };

  for (let gy = -1; gy <= grid; gy += 1) {
    for (let gx = -1; gx <= grid; gx += 1) {
      const cellIndex = (((gy % grid) + grid) % grid) * grid + (((gx % grid) + grid) % grid);
      const p00 = pointAt(gx, gy);
      const p10 = pointAt(gx + 1, gy);
      const p01 = pointAt(gx, gy + 1);
      const p11 = pointAt(gx + 1, gy + 1);
      const palA = palettes[(cellIndex * 5 + 1) % palettes.length];
      const palB = palettes[(cellIndex * 7 + 3) % palettes.length];
      if (cellIndex % 2 === 0) {
        drawFacetedTriangle(p00, p10, p11, palA, cellIndex);
        drawFacetedTriangle(p00, p11, p01, palB, cellIndex + 1);
      } else {
        drawFacetedTriangle(p10, p11, p01, palA, cellIndex);
        drawFacetedTriangle(p00, p10, p01, palB, cellIndex + 2);
      }
    }
    if (painted(canvas, gy, 1)) yield "carpet: facets";
  }

  const image = context.getImageData(0, 0, size, size);
  for (let i = 0; i < image.data.length; i += 4) {
    const tuft = (random() - 0.5) * 16;
    image.data[i] = Math.max(0, Math.min(255, image.data[i] + tuft));
    image.data[i + 1] = Math.max(0, Math.min(255, image.data[i + 1] + tuft));
    image.data[i + 2] = Math.max(0, Math.min(255, image.data[i + 2] + tuft));
    if (i % 65536 === 65532 && sliceUsed()) yield "carpet: tufts";
  }
  context.putImageData(image, 0, 0);

  paintNow(canvas);
  yield "ballroomcarpet: painted";
  cachedBallroomCarpetCanvas = canvas;
  yield* buildNormalCanvas(canvas, CARPET_NORMAL_STRENGTH);
  return canvas;
}

function ballroomCarpetMaterial(
  anisotropy: number,
  repeat: [number, number],
): THREE.MeshStandardMaterial {
  const { map, normalMap } = makeTiledTextures(
    ballroomCarpetCanvas(),
    anisotropy,
    repeat,
    THREE.RepeatWrapping,
    CARPET_NORMAL_STRENGTH,
  );
  return new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.9,
    metalness: 0,
    side: THREE.BackSide,
  });
}

function woodTone(colour: [number, number, number], factor: number): string {
  const channel = (value: number) => Math.max(0, Math.min(255, Math.round(value * factor)));
  return `rgb(${channel(colour[0])},${channel(colour[1])},${channel(colour[2])})`;
}

/** The same small deterministic generator the rest of the scenery uses. */

