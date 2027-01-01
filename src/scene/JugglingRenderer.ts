import {
  clubFlightAxis,
  clubFlightPlaneNormal,
  clubFlightTurns,
  sampleClubFlightOrientation,
} from "../simulation/clubSwing";
import { ImportedPerformance } from "./ImportedPerformance";
import { createNumberLabel, drawNumberLabel } from "./numberLabel";
import { throwLabelColours } from "./throwLabelColours";
import { SEEN_FROM_ABOVE, type ImportedClip } from "../simulation/importedMotion";
import type { ThrowStyle } from "../core/types";
import { sampleScheduledFacing, sampleScheduledPirouette, scheduledFacingAfterTurn, scheduledTurnStands, scheduledTurns, type FiveUp360 } from "../core/buildFiveUp360";

import { findFlightCollision, separateStyleSwitch } from "../simulation/collisions";
import { findShapeCollision } from "../simulation/propShapes";

import { RealisticComposer, createEnvironment } from "./realisticLighting";
import { placeSound, type PlacedSound } from "../audio/backgroundSounds";
import { spatialPlace, type SpatialPlace } from "../audio/JugglingAudio";
import { buildLocationScene, DEFAULT_WIDE_SHOT, LOCATION_IDS, precompileInSteps, precompileLocation, ROAM_BOUNDS, ROOM_BOUNDS, updateCutaways, WIDE_SHOTS, type CrowdDensity, type LocationId, type LocationScene, type LocationSound, type VirtualScreenSlot, type WideShot } from "./locations";

import { isMissedCatch } from "../simulation/drops";
import { flightInProgress, scatterKnocked, stepSpill } from "../simulation/spill";
import { clearWobble, planWobble, wobbleLean } from "../simulation/skill";
import { isPropAtRest, stepDroppedProp, type DroppedProp } from "../simulation/dropPhysics";
import { PICKUP_BEND_SECONDS, PICKUP_WALK_SPEED, pickupFootStep, planPickupRoute } from "../simulation/pickupWalk";
import { getMovementPath, sampleWorldThrow, setMovementPath, setMovementPauses, setRoamBounds, walkingFoot, walkingHipDrop, walkingRoot, type MovementPath } from "../simulation/bodyMotion";

import * as THREE from "three";

import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import type { Schedule, ThrowEvent } from "../core/types";
import {
  BALL_MASS_KILOGRAMS,
  BALL_RADIUS_METRES,
  EARTH_GRAVITY_METRES_PER_SECOND_SQUARED,
} from "../simulation/physicalModel";
import {
  heldBallOffsets,
  heldBallReleaseSlotOrder,
} from "../simulation/heldBallLayout";
import {
  throwContactBeat,
  throwReleaseBeat,
  ballEventVelocity,
  catchMissDistance,
  eventVelocity,
  eventAtBeat,
  isBallInHand,
  applyThrowStyle,
  flightBeatAt,
  flightProgress,
  landingBeat,
  planTempo,
  refreshNextStyles,
  styleNewThrows,
  isHoldEvent,

  isNextHoldEvent,

  sampleHandGrip,

  sampleHandTarget,

  sampleOneThrowPalmTurn,
  sampleBackcrossBlend,
  sampleOverheadBlend,
  sampleOverheadWindup,
  sampleClubBackcrossWhip,
  sampleShoulderBlend,
  sampleMillsMessOverBlend,
  sampleMillsMessUnderBlend,
  sampleMillsMessSway,
  sampleBetweenLegsBlend,
  sampleLegStanceBlend,
  sampleTreblaAimBlend,

  setPropType as setTrajectoryPropType,
  applyPatternScale,
  patternScale,
  setThrowStyle as setTrajectoryThrowStyle,
  launchEaseSeconds,
  LONGEST_FLIGHT_BEATS,
  throwsAround,
  throwsBetween,
} from "../simulation/trajectory";

import { CLUB_GRIP_Y, ProceduralJuggler } from "./ProceduralJuggler";
import { advance, finish, type Build } from "./buildSteps";

import {
  cappedDevicePixelRatio,
  PATH_LINE_WIDTH_PIXELS,
  safeRenderPixelRatio,
  shadowBlurTexels,
} from "./renderSizing";
import {
  applyViewPan,
  cameraNearForDistance,
  dampingAlpha,
  defaultPovForward,
  fitPerspectiveFrame,
  fitOverheadDistance,
  fitPerspectiveFramePoints,
  queuedTurnZoomAmount,
  stepOrbitFrameEase,
} from "./cameraMotion";
import { planRoutineZoom, routineZoomAt, type RoutineZoom } from "./routineZoom";

/** A location's scene, and the image-based light made from it. */
interface BuiltLocation {
  scene: LocationScene;
  environment: THREE.WebGLRenderTarget;
}

interface DroppedBall {
  /** Knocked in the air rather than fumbled, so it can still fall into a hand (see spill.ts). */
  knocked?: boolean;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  angularVelocity: THREE.Vector3;
  dropBeat: number;
  /** Its orientation as it falls and lies, taken from the prop when it is first stepped. */
  quaternion?: THREE.Quaternion;
}

export type CameraView = "front" | "back" | "side" | "three-quarter" | "wide" | "orbit" | "orbit-2" | "first-person" | "drone";

/**
 * How far the wide shot stands back, as a multiple of the front view's fit. The pattern
 * keeps the front view's centre, so the extra distance shows the floor and the room round
 * the juggler rather than empty sky above them.
 */
export const WIDE_SHOT_SCALE = 1.9;

/**
 * How far the camera can be zoomed out from what it looks at, in metres, for a pattern or a
 * routine (catalogue clips allow far more): enough to see a whole room from outside it.
 */
const MAX_ZOOM_OUT = 38;

/** A throw's carry begins this long before it: about one dwell. */
const CARRY_BEATS = 1.5;

/**
 * How far the POV's wheel zoom can go, in degrees: out from the eye's usual 90° to a wide
 * 130°, and never in past the usual view.
 */
const POV_FOV_MIN = 90;
const POV_FOV_MAX = 130;

/**
 * A viewer's own adjustment to a view's fitted frame, read off the stage for a "current view"
 * export: the direction the camera looks from, its zoom as a multiple of the fit along that
 * direction, and how far the target was panned from the fit's own. Kept relative to the fit,
 * so a pass in another frame shape, or one that re-fits per routine line, still shows the
 * pattern the way the stage did.
 */
export type ViewAdjustment = {
  back: THREE.Vector3;
  zoom: number;
  pan: THREE.Vector3;
};

/**
 * A scripted routine line the camera should frame: its beats, and the tempo its
 * throws are running at. Fitting one line at a time is what makes a line change
 * land the same framing the Front button gives a single pattern.
 */
/** A press that moves less than this is a click, and further is a drag of the camera. */
const CLICK_SLOP_PIXELS = 6;

export type FramingLine = { start: number; end: number; secondsPerBeat?: number };

/**
 * How long, at most, a club's flight is drawn in toward the catching hand before contact
 * (see the flight's convergence below): the 12% of a flight a cascade throw gets.
 */
const CLUB_CONVERGE_BEATS = 0.3;

/** The drone path was laid out for a pattern topping out at this height. */
const DRONE_PATH_TOP = 4.0;
/** The body-level passes and the dive through the legs fly at their own height, at or below this. */
const DRONE_BODY_HEIGHT = 1.5;
/** The lowest the path's top comes down to, clear of the juggler's head. */
const DRONE_MIN_TOP = 2.5;

/**
 * A prop's event at `beat` once props have been dropped: any throw after the drop becomes a
 * hold, and it is the first of them that counts, so a prop stays in the hand it was caught in
 * rather than following the throws the pattern would have made, from hand to hand.
 */
function settledEvent(events: ThrowEvent[], beat: number, firstDropBeat: number): ThrowEvent | undefined {
  const event = eventAtBeat(events, beat);
  if (!event || event.beat <= firstDropBeat) return event;
  const first = events.find(candidate => candidate.beat > firstDropBeat) ?? event;
  return { ...first, value: 2, cross: false, nextValue: 2, nextCross: false, catchBeat: Infinity };
}

export class JugglingRenderer {
  public propType: "ball" | "club" | "ring" = "ball";

  public setPropType(type: "ball" | "club" | "ring"): void {
    this.mirror?.setPropType(type);
    this.propType = type;
    this.juggler.propType = type;
    setTrajectoryPropType(type);
  }

  public clubColor: string = "#cc2222";

  public ringColor: string = "#ff3333";

  /** Recolours the clubs or rings where they are, without rebuilding them or touching playback. */
  public setPropColor(color: string): void {
    this.mirror?.setPropColor(color);
    if (this.propType === "club") this.clubColor = color;
    else if (this.propType === "ring") this.ringColor = color;
    else return;
    for (const prop of this.balls) {
      prop.traverse(child => {
        if (child instanceof THREE.Mesh && child.material.name === PROP_COLOUR_MATERIAL) child.material.color.set(color);
      });
    }
  }

  private readonly scene = new THREE.Scene();

  // The near plane is 5 cm rather than 1 cm: depth precision is set almost entirely by it, and
  // five times the precision is what keeps surfaces a few centimetres apart from flickering
  // against each other across a room. Nothing is ever framed closer than that.
  private readonly camera = new THREE.PerspectiveCamera(42, 1, 0.05, 100);

  private readonly renderer = new THREE.WebGLRenderer({ antialias: true });

  private readonly controls: OrbitControls;
  private readonly juggler = new ProceduralJuggler();
  private readonly resizeObserver: ResizeObserver;
  private resizeFrame: number | undefined;
  private disposed = false;
  private renderWidth = 0;
  private renderHeight = 0;
  private renderPixelRatio = 0;
  /** Fixed drawing-buffer size while a deterministic export pass runs. */
  private exportSize?: { width: number; height: number };
  private cameraView: CameraView = "front";
  private povYaw = 0;
  private povPitch = 0;
  /** Wall-clock time of the last POV frame, which times the look while the beat is paused. */
  private povWallTime = 0;
  private povPointerId: number | undefined;
  private povPointerX = 0;
  private povPointerY = 0;
  private povCameraInitialized = false;
  private droneCameraInitialized = false;

  /** Field of view for the first-person and drone views; an export can widen it. */
  private firstPersonFov = 90;

  /**
   * The POV's own field of view once the viewer has zoomed it with the wheel; unset follows
   * firstPersonFov. Held between POV_FOV_MIN and POV_FOV_MAX, so the zoom stays a person's
   * own eye - a little tighter or a little wider - and never pulls out of their head.
   */
  private povFov?: number;

  private readonly povSmoothedPosition = new THREE.Vector3();

  private readonly povSmoothedForward = new THREE.Vector3(0, 0, 1);
  private readonly povSmoothedUp = new THREE.Vector3(0, 1, 0);
  private readonly povBaseForward = new THREE.Vector3(0, 0.5, 1).normalize();
  private readonly povBaseUp = new THREE.Vector3(0, 1, 0);
  private labelsVisible = false;
  /** Each throw value's label colour (see throwLabelColours). */
  private labelColours = new Map<number, string>();
  /** The throw values the legend lists first, in this order: the siteswap as written (see setLabelOrder). */
  private labelOrder: number[] = [];
  /** Told the throw values in label-colour order whenever a schedule is set or replaced. */
  public onLabelOrderChange?: (order: { value: number; colour: string }[]) => void;
  private schedule?: Schedule;
  private imported?: ImportedPerformance;

  setImportedClip(clip: ImportedClip, groundContact = false): void {
    this.setSchedule({ ballCount: 0, events: [], eventsByBall: new Map() });
    this.schedule = undefined;
    this.imported = new ImportedPerformance(clip, groundContact);
    this.imported.setPathsVisible(this.pathsVisible);
    this.imported.setLabelsVisible(this.labelsVisible);
    this.scene.add(this.imported.group);
    this.juggler.group.visible = false;
    this.controls.maxDistance = 2000;
    this.povCameraInitialized = false;
    this.setCameraView(this.cameraView);
  }

  private balls: THREE.Object3D[] = [];
  private trajectoryLines: Line2[] = [];
  private pathsVisible = false;
  private pathsRemainingOnly = false;
  private droppedBalls = new Map<number, DroppedBall>();
  private initialHeldOffsets = new Map<number, THREE.Vector3>();
  private terminalHeldOffsets = new Map<number, THREE.Vector3>();
  private previousBeat = 0;
  /** Continuous environment clock in seconds so tempo changes between routine lines never jump birds, waves, or creatures. */
  private environmentSeconds = 0;

  /** Set by continueEnvironmentClock: how far the next frame moves the environment clock on, instead of restarting it. */
  private environmentCarrySeconds?: number;

  private lastSecondsPerBeat = 60 / 130;

  /** Pending framing an eased reframe is dollying towards. */
  private frameEase?: { position: THREE.Vector3; target: THREE.Vector3; remaining: number };

  /** Beat window of the routine line the camera is fitting while a script owns the view. */
  private routineLine?: FramingLine;

  /**
   * Whether the viewer has orbited or zoomed the camera by hand since a view was chosen
   * or a pattern loaded. Their camera is then left where they put it: hiding the sidebar,
   * resizing the window or moving to the next routine line used to re-fit it from the
   * view's own angle, which threw the viewer's aim away.
   */
  private userAimedCamera = false;

  /** Every line of the routine that owns the camera, for one steady framing across all of them. */
  private routineFramingLines?: FramingLine[];

  /** Where the routine's camera stands close and where it goes out, worked out once per routine and shape. */
  private routineZoomCache?: { aspect: number; zoom: RoutineZoom };
  /** The zoom the camera was last fitted to, so it is fitted again only as that changes. */
  private routineZoomShown?: { line: number; amount: number };

  /**
   * A line's frame, per view direction and shape, measured once. A throw's tempo is
   * stamped again when the clock jumps past it (a scrub, say), which made a re-measured
   * line look taller and pulled the steady shot out.
   */
  private steadyFrameSizes = new Map<string, { minY: number; maxY: number; width: number; horizontalCentre: THREE.Vector3 }>();

  /** The stage's own adjustment a pass frames with; set only while a pass runs. */
  private viewAdjustment?: ViewAdjustment;

  /** Whether the side view looks from the juggler's right rather than their left. */
  private sideFlipped = false;

  /** Whether the 3/4 view looks from the juggler's other side. */
  private threeQuarterFlipped = false;

  /** Whether each orbit view turns the opposite way from its usual direction. */
  private readonly orbitReversed = { "orbit": false, "orbit-2": false };

  /** Whether a turn has the camera dollied out right now, beyond the line's own frame. */
  private turnZoomActive = false;

  /** The launch beat of a turn the current view was found wide enough for, so it is left alone. */
  private turnFitsViewAt?: number;

  /** The frame a pass is held on; set only while a pass runs. */
  private heldViewFrame?: { position: THREE.Vector3; target: THREE.Vector3 };

  /**
   * Where the juggler stood when a view was last chosen while they fetch dropped props. From
   * then on the camera goes along with them, and eases back to the pattern's own
   * frame once they juggle again. Unset, the camera stays put.
   */
  private fetchFollow?: THREE.Vector3;

  /** How far the juggler is bent down to a prop on the floor, 0 to 1. */
  private pickupBend = 0;

  /** Set as a pattern restarts after a pickup the camera followed: its framing is eased to. */
  private easeFromFetch = false;

  /** When the user last zoomed by hand, so only their zoom re-bases the framing. */
  private lastUserZoomAt = -Infinity;
  private wideAutoZooming = false;
  private wideReturnDistance = 0;
  /** The direction the camera was last fitted from, which a turn's zoom or a routine's keeps. */
  private fittedBack?: THREE.Vector3;
  private lastFrameZoomDistance = 0;
  private readonly wideReturnTarget = new THREE.Vector3();
  private outgoingByHand = { left: [] as Schedule["events"], right: [] as Schedule["events"] };
  private incomingByReleaseBeat = {
    left: new Map<number, Schedule["events"][number]>(),
    right: new Map<number, Schedule["events"][number]>(),
  };

  private walking = false;

  private pickupState: "playing" | "waiting_physics" | "looking" | "walk_to_prop" | "bend_for_prop" | "walk_back" | "delay_before_resume" | "complete" = "playing";

  /**
   * The walk to pick up dropped props: the stops in order (each prop, then back to the spot the
   * routine starts from), which stop it is on, how far along that leg, and the body's own
   * position, facing and feet as it goes. Props already picked up ride in `carried`.
   */
  /** Just after a pick-up, where every prop was, so each eases into the restart's layout. */
  private resumeEase?: { elapsed: number; from: { position: THREE.Vector3; quaternion: THREE.Quaternion }[] };

  private readonly pickup = {
    route: [] as { ballId: number | undefined; stand: THREE.Vector3; prop?: THREE.Vector3; hand: "left" | "right" }[],
    leg: 0,
    from: new THREE.Vector3(),
    position: new THREE.Vector3(),
    travelled: 0,
    bendTime: 0,
    yaw: 0,
    feet: undefined as [THREE.Vector3, THREE.Vector3] | undefined,
    carried: new Map<number, "left" | "right">(),
    /** A picked-up prop easing from how it lay into the hand: where it started, and how far along. */
    settling: new Map<number, { position: THREE.Vector3; quaternion: THREE.Quaternion; t: number }>(),
  };

  private pickupPhase = 0;

  private jugglerRoot = new THREE.Vector3();

  private jugglerRotation = 0;

  /** The facing (world yaw) the juggler currently stands at, for the Front view. */
  private currentFacing = 0;
  /** The way the juggler faces, or will once the spin under way ends: a camera is placed by this, not by a moment of a spin. */
  private facingAfterTurn = 0;

  private competence = 0.95;

  public onCollision?: (ballA: number, ballB: number) => void;
  /** A catch was missed at low competence and the prop fell (see drops.ts). */
  public onDrop?: (ballId: number) => void;
  public onPickupComplete?: () => void;
  public onCatchCountChange?: (count: number) => void;
  private lastCatchCount = -1;

  getDroppedBalls(): Map<number, { dropBeat: number }> {
    return this.droppedBalls;
  }

  constructor(private readonly container: HTMLElement, initialLocation: LocationId = "lawn", initialCrowdDensity: CrowdDensity = "high", ambientOcclusion = true) {
    this.crowdDensity = initialCrowdDensity;
    // Known before the first location, whose shaders are compiled for how it will be drawn.
    this.liveAmbientOcclusion = ambientOcclusion;
    this.camera.position.set(0, 1.65, 4.7);

    this.renderer.setPixelRatio(this.windowPixelRatio());
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.append(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 1.35, 0);
    this.controls.enableDamping = true;
    this.controls.minDistance = 2.5;

    this.controls.maxDistance = MAX_ZOOM_OUT;

    // Only a real zoom gesture should re-base the framing: the turn camera zooms
    // out on its own, and treating that as the user's zoom stopped the camera
    // coming back in afterwards.
    this.renderer.domElement.addEventListener("wheel", (event) => {
      this.lastUserZoomAt = performance.now();
      if (this.controls.enabled) this.userAimedCamera = true;
      // The orbit controls are off in POV, so the wheel zooms the eye's lens instead.
      if (this.cameraView !== "first-person") return;
      event.preventDefault();
      this.zoomPov(event.deltaY);
    }, { passive: false });
    const canvas = this.renderer.domElement;
    // A drag, with any button or a finger, makes the camera the viewer's own. A press that goes
    // nowhere, such as a click on a prop, does not.
    const drags = new Map<number, { x: number; y: number }>();
    canvas.addEventListener("pointerdown", event => { drags.set(event.pointerId, { x: event.clientX, y: event.clientY }); });
    canvas.addEventListener("pointermove", event => {
      const from = drags.get(event.pointerId);
      if (from && this.controls.enabled && Math.hypot(event.clientX - from.x, event.clientY - from.y) >= CLICK_SLOP_PIXELS) this.userAimedCamera = true;
    });
    for (const end of ["pointerup", "pointercancel"] as const) canvas.addEventListener(end, event => { drags.delete(event.pointerId); });

    // A drag on the stage is always the camera. With text selected on the page, a
    // selection that reached the stage made the browser drag the canvas itself as
    // a drag-and-drop instead: the cursor showed "no drop" and the camera hardly
    // moved. Pressing on the stage clears the selection, and the canvas is never
    // dragged as an element.
    canvas.addEventListener("pointerdown", () => window.getSelection()?.removeAllRanges(), { capture: true });
    canvas.addEventListener("dragstart", event => event.preventDefault());
    // A press and release in one place is a click on a prop; anything longer is moving the camera.
    let pressed: { id: number; x: number; y: number } | undefined;
    let rightPressed: { x: number; y: number; prop: number | undefined } | undefined;
    canvas.addEventListener("pointerdown", event => {
      if (event.button === 2) {
        rightPressed = { x: event.clientX, y: event.clientY, prop: this.propAt(event.clientX, event.clientY) };
        return;
      }
      pressed = event.button === 0 && event.isPrimary ? { id: event.pointerId, x: event.clientX, y: event.clientY } : undefined;
      // Picked at the press: a prop in flight has moved on by the release.
      this.pressedProp = pressed && this.propAt(event.clientX, event.clientY);
      this.pressedJuggler = pressed && this.jugglerAt(event.clientX, event.clientY);
    });
    canvas.addEventListener("pointerup", event => {
      if (pressed?.id === event.pointerId && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < CLICK_SLOP_PIXELS) {
        if (this.pressedProp !== undefined) this.onPropClick?.(this.pressedProp);
        else if (this.pressedJuggler !== undefined) this.toggleChosenJuggler(this.pressedJuggler);
      }
      pressed = undefined;
    });
    canvas.addEventListener("contextmenu", event => {
      const rp = rightPressed;
      rightPressed = undefined;
      if (!rp || rp.prop === undefined) return;
      if (Math.hypot(event.clientX - rp.x, event.clientY - rp.y) >= CLICK_SLOP_PIXELS) return;
      event.preventDefault();
      this.onPropContextMenu?.(rp.prop, event.clientX, event.clientY);
    });

    canvas.addEventListener("pointerdown", event => {
      if (this.cameraView !== "first-person" || event.button !== 0) return;
      this.povPointerId = event.pointerId;
      this.povPointerX = event.clientX;
      this.povPointerY = event.clientY;

      canvas.setPointerCapture(event.pointerId);

      // Holding back the default also keeps the press from taking focus, so a button
      // clicked before (Pause, POV) stayed focused and the shortcuts that leave a
      // focused button alone, F among them, did nothing in POV. Let go of it the way
      // a press on the stage does in the other views.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();

      event.preventDefault();
    });
    canvas.addEventListener("pointermove", event => {
      if (event.pointerId !== this.povPointerId) return;
      const deltaX = event.clientX - this.povPointerX;
      const deltaY = event.clientY - this.povPointerY;
      this.povPointerX = event.clientX;
      this.povPointerY = event.clientY;
      this.povYaw = THREE.MathUtils.clamp(
        this.povYaw - deltaX * 0.0035,
        -Math.PI * 0.6,
        Math.PI * 0.6,
      );
      this.povPitch = THREE.MathUtils.clamp(
        this.povPitch - deltaY * 0.0035,
        -Math.PI / 3,
        Math.PI / 3,
      );
      event.preventDefault();
    });
    const finishPovPan = (event: PointerEvent): void => {
      if (event.pointerId !== this.povPointerId) return;
      this.povPointerId = undefined;
      if (canvas.hasPointerCapture(event.pointerId)) {
        canvas.releasePointerCapture(event.pointerId);
      }
    };
    canvas.addEventListener("pointerup", finishPovPan);
    canvas.addEventListener("pointercancel", finishPovPan);

    this.addEnvironment();
    this.setUpRealisticLighting();
    // The first location is the only one built here: this also makes the backdrop, the
    // environment map and the lights agree before the first frame is drawn.
    this.setLocation(initialLocation);
    this.scene.add(this.juggler.group);
    this.resizeObserver = new ResizeObserver(() => this.scheduleResize());
    this.resizeObserver.observe(this.container);
    window.addEventListener("resize", this.scheduleResize);
    this.resize();
  }

  /** The direction the camera sits behind the target for each orbit view. */
  private viewBackDirection(view: CameraView, target = new THREE.Vector3()): THREE.Vector3 {
    if (view === "side") return target.set(this.sideFlipped ? -1 : 1, 0, 0);
    if (view === "three-quarter") return target.set(this.threeQuarterFlipped ? -3.8 : 3.8, 0, 4.6).normalize();
    if (view === "orbit-2") return target.set(0, 0.6, 1).normalize();
    // Front looks at the performer's face, turning with any facing a 180 left; back is the
    // same view from the other side of them, so a 180 still reads as a turn.
    // A pattern that makes a picture on the ground is looked at from overhead, near enough upright
    // for the camera still to know which way is up.
    if (view === "front" && this.imported && SEEN_FROM_ABOVE.has(this.imported.clip.id)) return target.set(0, 1, 0.001).normalize();
    if (view === "front") return target.set(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.facingAfterTurn);
    if (view === "back") return target.set(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.facingAfterTurn);
    // The wide shot looks down a little from further back, so the floor round the juggler
    // is in shot; orbit looks straight at the performer.
    if (view === "wide") return target.set(0, this.wideShot().rise, 1).normalize();
    return target.set(0, 0, 1);
  }

  public setCameraView(view: CameraView): void {
    this.userAimedCamera = false;
    this.turnZoomActive = false;
    this.turnFitsViewAt = undefined;

    if (view === "first-person" && this.cameraView !== "first-person") {
      this.povYaw = 0;

      this.povPitch = 0;
      this.povCameraInitialized = false;
      // Coming into POV from another view starts from its full width again.
      this.povFov = undefined;
    }

    if (view === "drone" && this.cameraView !== "drone") {
      this.droneCameraInitialized = false;
    }
    this.cameraView = view;
    if (!this.usesWideTurnCamera()) this.wideAutoZooming = false;
    this.controls.enabled = view !== "first-person" && view !== "drone";
    this.controls.autoRotate = view === "orbit" || view === "orbit-2";
    this.controls.autoRotateSpeed = view === "orbit" || view === "orbit-2" ? this.orbitSpeed(view) : 1.0;
    this.juggler.setPovHeadHidden(view === "first-person");

    this.showChosenJuggler();

    this.camera.fov = view === "first-person"
      ? this.povFov ?? this.firstPersonFov
      : view === "drone" ? this.firstPersonFov
      : view === "wide" ? this.wideShot().fov : 42;

    this.camera.updateProjectionMatrix();

    this.fetchFollow = undefined;
    if (view === "first-person" || view === "drone") return;
    if (this.isFetching()) this.fetchFollow = this.juggler.group.position.clone();

    const back = this.viewBackDirection(view);

    this.applyFraming(back);
  }

  /** Turns a POV that was dragged to one side back to straight ahead. */
  public recentrePov(): void {
    this.povYaw = 0;
    this.povPitch = 0;
  }

  /**
   * Swaps the side view to the juggler's other side. Takes effect on the next setCameraView,
   * so pressing Side again re-frames from the opposite side.
   */
  public flipSideView(): void {
    this.sideFlipped = !this.sideFlipped;
  }

  /**
   * Swaps the 3/4 view to the juggler's other side. Takes effect on the next setCameraView,
   * so pressing 3/4 view again re-frames from the opposite side.
   */
  public flipThreeQuarterView(): void {
    this.threeQuarterFlipped = !this.threeQuarterFlipped;
  }

  /**
   * Slides the shot sideways or up and down without turning it, as a right-drag does: the
   * camera and the point it looks at move together by a twentieth of the distance between
   * them per step, so a step is the same size on screen however far out the camera is. The
   * shot is then the viewer's own, kept until a view or a pattern frames it again. POV and
   * Drone aim themselves, so they do not move.
   */
  public nudgeCamera(right: number, up: number): void {
    if (this.cameraView === "first-person" || this.cameraView === "drone") return;
    const step = this.camera.position.distanceTo(this.controls.target) * 0.05;
    this.camera.updateMatrixWorld();
    const offset = new THREE.Vector3()
      .addScaledVector(new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0), right * step)
      .addScaledVector(new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1), up * step);
    this.camera.position.add(offset);
    this.controls.target.add(offset);
    this.frameEase = undefined;
    this.userAimedCamera = true;
    this.controls.update();
  }

  /**
   * Moves the camera and OrbitControls target smoothly along horizontal right/forward and
   * world up (WASD + E/Q). Ignored in POV and Drone views, which aim themselves.
   */
  public moveCamera(right: number, forward: number, up: number, deltaSeconds: number): void {
    if (this.cameraView === "first-person" || this.cameraView === "drone") return;
    const mag = Math.hypot(right, forward, up);
    if (mag === 0) return;
    const speed = THREE.MathUtils.clamp(this.camera.position.distanceTo(this.controls.target) * 0.75, 1.5, 16);
    const step = (speed * Math.min(deltaSeconds, 0.1)) / Math.max(1, mag);
    this.camera.updateMatrixWorld();
    const rightVec = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).setY(0);
    if (rightVec.lengthSq() > 1e-6) rightVec.normalize();
    else rightVec.set(1, 0, 0);
    const forwardVec = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 2).negate().setY(0);
    if (forwardVec.lengthSq() > 1e-6) forwardVec.normalize();
    else forwardVec.set(0, 0, -1);
    const offset = new THREE.Vector3()
      .addScaledVector(rightVec, right * step)
      .addScaledVector(forwardVec, forward * step);
    offset.y += up * step;
    this.camera.position.add(offset);
    this.controls.target.add(offset);
    this.frameEase = undefined;
    this.userAimedCamera = true;
    this.controls.update();
  }

  /** How fast, and which way, an orbit view turns: Orbit 2 runs twice as fast, the other way. */
  private orbitSpeed(view: "orbit" | "orbit-2"): number {
    return (view === "orbit-2" ? -2.0 : 1.0) * (this.orbitReversed[view] ? -1 : 1);
  }

  /**
   * Turns an orbit view the other way round. If it is the view on the stage it reverses where
   * it is, without starting the orbit again; otherwise it takes effect when the view is next
   * chosen.
   */
  public flipOrbitDirection(view: "orbit" | "orbit-2"): void {
    this.setOrbitReversed(view, !this.orbitReversed[view]);
  }

  public isOrbitReversed(view: "orbit" | "orbit-2"): boolean {
    return this.orbitReversed[view];
  }

  public setOrbitReversed(view: "orbit" | "orbit-2", reversed: boolean): void {
    this.orbitReversed[view] = reversed;
    if (this.cameraView === view) this.controls.autoRotateSpeed = this.orbitSpeed(view);
  }

  /** Which side the side view looks from, so it can be saved and put back after a reload. */
  public isSideFlipped(): boolean {
    return this.sideFlipped;
  }

  public setSideFlipped(flipped: boolean): void {
    this.sideFlipped = flipped;
  }

  /** Which side the 3/4 view looks from, so it can be saved and put back after a reload. */
  public isThreeQuarterFlipped(): boolean {
    return this.threeQuarterFlipped;
  }

  public setThreeQuarterFlipped(flipped: boolean): void {
    this.threeQuarterFlipped = flipped;
  }

  /** The view currently in force, so an export can avoid wall-clock camera modes. */

  public getCameraView(): CameraView {
    return this.cameraView;
  }

  /**
   * Where the camera hears a hand's sounds from now: the point a prop sits in that hand, in
   * the camera's own frame, so the sound moves as the camera orbits or flies.
   */
  public handSoundPlace(hand: "left" | "right"): SpatialPlace {
    const point = this.juggler.getBallPositionInHand(hand)
      .applyQuaternion(this.juggler.group.quaternion)
      .add(this.juggler.group.position);
    this.camera.updateMatrixWorld();
    return spatialPlace(point, this.camera.matrixWorldInverse);
  }

  /** Where the camera hears a sound from a point of the loaded Juggling Lab clip (its own coordinates). */
  public importedSoundPlace(point: { x: number; y: number; z: number }): SpatialPlace {
    this.camera.updateMatrixWorld();
    return spatialPlace(this.imported ? this.imported.worldPoint(point) : point, this.camera.matrixWorldInverse);
  }

  /** Stereo pan (-1 left to +1 right) for the beach's ocean/waves (-z) relative to the camera's facing. */
  public wavePan(): number {
    const cameraRight = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    cameraRight.y = 0;
    if (cameraRight.lengthSq() < 1e-6) return 0;
    // The sea lies in the -z direction from the beach.
    return THREE.MathUtils.clamp(-cameraRight.normalize().z * 0.85, -0.85, 0.85);
  }

  /** Which way the juggler faces, or will once the spin under way ends, in radians about the vertical (a 180 turn adds π). */
  public getFacingAfterTurn(): number {
    return this.facingAfterTurn;
  }

  /** The location's sounds from the last frame drawn, placed against its camera (see placeSound). */
  private backgroundSounds: PlacedSound[] = [];

  /** The background sounds the last frame made, to play once: a second call returns none. */
  public takeBackgroundSounds(): PlacedSound[] {
    const sounds = this.backgroundSounds;
    this.backgroundSounds = [];
    return sounds;
  }

  /** Continuous environment clock in seconds (matches beach waves, birds, and creatures). */
  public getEnvironmentSeconds(): number {
    return this.environmentSeconds;
  }

  /**
   * Keeps the environment clock running into a new schedule rather than restarting it at
   * beat 0: the next frame drawn moves it on by `stepSeconds`. An export's next act uses this,
   * so birds, waves, crowds and the gym carry on from the previous act's last frame.
   */
  public continueEnvironmentClock(stepSeconds: number): void {
    this.mirror?.continueEnvironmentClock(stepSeconds);
    this.environmentCarrySeconds = stepSeconds;
  }

  /**
   * Whether a view's camera is the user's to aim, rather than one that moves on its own:
   * Orbit and Orbit 2 are turntables, Drone flies a path and POV follows the body. Only a
   * view that holds its camera can be handed to a pass as "the angle on the stage", and
   * leaving the moving ones to their own motion is what keeps a pass reproducible.
   */
  public isStaticCameraView(view: CameraView): boolean {
    return view === "front" || view === "back" || view === "side" ||
      view === "three-quarter" || view === "wide";
  }

  /**
   * The camera the stage is looking from, for a "current view" export: its position and target
   * as they stand, plus the direction and distance between them, which a pass that has to
   * re-fit per line - a routine - frames along instead.
   */
  public captureViewFrame(): {
    position: THREE.Vector3;
    target: THREE.Vector3;
    back: THREE.Vector3;
    distance: number;
  } {
    const position = this.camera.position.clone();
    const target = this.controls.target.clone();
    const offset = position.clone().sub(target);
    const distance = offset.length();
    return {
      position,
      target,
      back: distance > 1e-6 ? offset.divideScalar(distance) : new THREE.Vector3(0, 0, 1),
      distance,
    };
  }

  /**
   * Puts the camera exactly where a captured frame was - position, target and all - so a
   * "current view" export is the frame the stage was showing rather than a fresh fit from the
   * same angle: refitting would move the camera back, or raise what it looks at, and the
   * pattern would sit lower in the file than it does on the stage.
   */
  public applyViewFrame(frame: { position: THREE.Vector3; target: THREE.Vector3 }, aimed = false): void {
    this.copyViewFrame(frame);
    // A frame the viewer had aimed stays theirs: later re-fits leave it alone.
    if (aimed) this.userAimedCamera = true;
  }

  /** Whether the viewer has dragged or zoomed the camera since a view or pattern last framed it. */
  public isCameraAimed(): boolean {
    // One following a pickup is let go of when the pattern restarts, wherever it was dragged.
    return this.userAimedCamera && !this.fetchFollow;
  }

  /**
   * Holds a pass on a captured frame rather than only starting from it. Every rendered frame
   * runs the orbit controls, whose damping is still paying out a wheel or a drag for a moment
   * after it happened: unheld, that carries on into the first frames of the file and the shot
   * is not the one that was set up.
   */
  public holdViewFrame(frame: { position: THREE.Vector3; target: THREE.Vector3 }): void {
    this.heldViewFrame = { position: frame.position.clone(), target: frame.target.clone() };
    this.copyViewFrame(frame);
  }

  /** Lets go of a held frame; live playback frames from wherever the camera then is. */
  public releaseViewFrame(): void {
    this.heldViewFrame = undefined;
  }

  private copyViewFrame(frame: { position: THREE.Vector3; target: THREE.Vector3 }): void {
    this.camera.position.copy(frame.position);
    this.controls.target.copy(frame.target);
    this.camera.lookAt(frame.target);
    this.frameEase = undefined;
    this.controls.update();
  }

  /**
   * Reads the stage's camera as an adjustment of the fit its view would give along the same
   * direction, for a "current view" pass. Where the camera is settling is what counts: an
   * ease still under way, or a turn's dolly out, is not the shot the viewer set up.
   */
  public captureViewAdjustment(): ViewAdjustment {
    let position = this.camera.position.clone();
    let target = this.controls.target.clone();
    if (this.frameEase) {
      position = this.frameEase.position.clone();
      target = this.frameEase.target.clone();
    } else if (this.turnZoomActive) {
      const turning = position.clone().sub(target).normalize();
      target = this.wideReturnTarget.clone();
      position = target.clone().addScaledVector(turning, this.wideReturnDistance);
    }
    const offset = position.clone().sub(target);
    const distance = offset.length();
    const back = distance > 1e-6 ? offset.divideScalar(distance) : new THREE.Vector3(0, 0, 1);
    const fit = this.computeFraming(back, false);
    return {
      back,
      zoom: fit.distance > 1e-6 ? distance / fit.distance : 1,
      pan: target.sub(fit.target),
    };
  }

  /**
   * Frames a pass with the stage's own adjustment rather than a view's canonical frame, so a
   * pass that re-fits as it goes - a routine, one fit per line - keeps the angle, zoom and pan
   * the stage was watched from. Cleared when the pass ends, so the view buttons go back to
   * framing the way they always have. The second view is not handed it: it shows its own
   * view, as it does on the stage.
   */
  public setViewAdjustment(adjustment: ViewAdjustment | undefined): void {
    this.viewAdjustment = adjustment === undefined
      ? undefined
      : { back: adjustment.back.clone().normalize(), zoom: adjustment.zoom, pan: adjustment.pan.clone() };
  }

  /**
   * The field of view the first-person and drone views look through. An export widens it,
   * because standing inside the pattern wants more of it in frame than live playback does.
   */

  public setFirstPersonFov(fov: number): void {
    this.firstPersonFov = fov;
    if (this.cameraView === "first-person" || this.cameraView === "drone") {
      this.camera.fov = this.cameraView === "first-person" ? this.povFov ?? fov : fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** The POV's wheel zoom, or undefined when it has not been zoomed. */
  public getPovFov(): number | undefined {
    return this.povFov;
  }

  /** Sets or clears the POV's wheel zoom, so an export can put it back afterwards. */
  public setPovFov(fov: number | undefined): void {
    this.povFov = fov === undefined ? undefined : THREE.MathUtils.clamp(fov, POV_FOV_MIN, POV_FOV_MAX);
    if (this.cameraView === "first-person") {
      this.camera.fov = this.povFov ?? this.firstPersonFov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** One wheel step in POV: a notch narrows or widens the lens by about a sixth. */
  private zoomPov(deltaY: number): void {
    const current = this.povFov ?? this.firstPersonFov;
    this.setPovFov(current * Math.exp(deltaY * 0.0015));
  }

  /** The field of view in force, so a caller can put it back after a widened pass. */

  public getFirstPersonFov(): number {
    return this.firstPersonFov;
  }

  /**
   * Re-fits the camera. A scripted routine passes the active line so the fit uses
   * that line's own throws and tempo - the same framing the Front button gives a
   * single pattern - instead of the look-ahead horizon, which reaches into the
   * lines after it and frames the current line too wide.
   */
  public reframe(ease = false, line?: FramingLine): void {
    this.mirror?.reframe(ease, line);

    // A scripted line stays in force until the next line, or until a new schedule
    // replaces it: an unrelated reframe - a window resize, a slider, the style
    // dropdown - has to re-fit the line the routine is on, not the whole
    // look-ahead horizon, which reaches into the lines after it.
    if (line !== undefined) this.routineLine = line;
    this.fitView(ease);
  }

  /** Re-fits this camera alone; `reframe` fits the second view's too. */
  private fitView(ease: boolean, back = this.viewBackDirection(this.cameraView)): void {
    if (this.cameraView === "first-person" || this.cameraView === "drone") return;
    // A camera the viewer has aimed stays aimed; choosing a view or a pattern re-fits it.
    if (this.userAimedCamera) return;

    // Re-fit the way a camera-view button does: from the view's own direction, so a
    // routine line lands the same framing as pressing Front rather than keeping
    // whatever tilt the previous line left behind. A pass that carries the stage's own
    // angle frames along that instead, which the view's name alone cannot describe.
    // A turntable view re-fits from wherever it has turned to rather than snapping back
    // to its starting angle.
    const orbiting = this.controls.autoRotate
      ? this.camera.position.clone().sub(this.controls.target).normalize()
      : undefined;
    this.applyFraming(this.viewAdjustment?.back ?? orbiting ?? back, ease);
  }

  private applyFraming(back: THREE.Vector3, ease = false): void {
    const { position, target, distance } = this.computeFraming(back, true);
    this.fittedBack = back.clone();

    this.camera.up.set(0, 1, 0);

    // Easing leaves the camera where it is and hands the new framing to the render
    // loop, so one routine section zooms smoothly into the next instead of jumping.
    if (ease || this.easeFromFetch) {
      this.frameEase = { position, target: target.clone(), remaining: 1.2 };
    } else {
      this.camera.position.copy(position);
      this.controls.target.copy(target);
      this.camera.lookAt(target);
      this.frameEase = undefined;
    }

    this.controls.update();

    if (this.usesWideTurnCamera()) {
      // An ease already knows where the camera should return to, so claim the turn
      // camera's return rather than letting it re-capture a half-moved view.
      this.wideAutoZooming = true;
      this.wideReturnDistance = distance;
      this.wideReturnTarget.copy(target);

      this.lastFrameZoomDistance = distance;
    }
  }

  /** Whether the juggler is off the pattern because props are on the floor. */
  private isFetching(): boolean {
    return this.droppedBalls.size > 0 && !this.imported;
  }

  /** Moves a camera placed on a fetching juggler along with them. */
  private followFetch(): void {
    if (!this.fetchFollow) return;
    const step = this.juggler.group.position.clone().sub(this.fetchFollow).setY(0);
    this.fetchFollow.copy(this.juggler.group.position);
    for (const point of [this.camera.position, this.controls.target, this.wideReturnTarget]) point.add(step);
    this.frameEase?.position.add(step);
    this.frameEase?.target.add(step);
    if (this.isFetching()) return;
    // Done, and the pattern is about to restart: setSchedule eases the camera out to it.
    if (this.pickupState === "complete") return;
    this.fetchFollow = undefined;
    this.reframe(true, this.routineLine);
  }

  /**
   * The frame this view gives the pattern from a direction: where the camera goes, what it
   * looks at and how far apart they are. With `adjusted`, a pass's stage adjustment is laid
   * over the fit - its direction, its zoom and its pan - so the pass shows what the stage did.
   */
  private computeFraming(
    viewBack: THREE.Vector3,
    adjusted: boolean,
  ): { position: THREE.Vector3; target: THREE.Vector3; distance: number } {
    const adjustment = adjusted ? this.viewAdjustment : undefined;
    const back = adjustment?.back ?? viewBack;

    // A routine is held on one fit, going out only for lines much taller than the rest (see
    // planRoutineZoom): re-fitting every line zoomed the camera in and out at each line change,
    // from 5.6 m for a 5-club cascade to 7.7 m for 744 and back. Turns still widen the shot
    // while their throws are up.
    const steady = this.routineFrameSize(back);
    const line = this.routineLine;

    // A routine section is framed on its own pattern: the turn's seven- and
    // nine-height throws belong to the turn, which gets its own wider framing while
    // it runs. Including them here zoomed the whole section out to fit throws that
    // are only in the air for a moment. One routine line at a time is the exception
    // worth making: framing its own throws, turn throws included, is the fit that
    // line would get on its own.
    const framing = this.getPatternFraming(
      back,

      line ? { start: line.start, end: line.end } : undefined,
      !line || steady !== undefined,
      line?.secondsPerBeat,
    );
    // Held at the routine's own size, centred where the juggler is on this line.
    // Fetching dropped props, the juggler may be metres from the pattern, and its throws are
    // not happening: frame the juggler alone rather than the height of the pattern.
    const fetching = this.fetchFollow !== undefined;
    const size = fetching
      ? { minY: 0, maxY: 2.15, width: 1.6, horizontalCentre: this.juggler.group.position.clone().setY(0) }
      : steady ?? framing;

    // A Juggling Lab cast can stand at very different depths, so it is fitted point
    // by point at each performer's own distance; a procedural pattern keeps the
    // centre-plane fit it has always had. Turns only run in a scripted routine, so
    // the widened turn fit below never sees an imported clip.
    const frame = this.imported
      ? fitPerspectiveFramePoints(
          framing.points,
          framing.horizontalCentre,
          back,
          this.camera.fov,
          this.camera.aspect,
          framing.padding,
        )
      : fitPerspectiveFrame(
          size.minY,
          size.maxY,
          size.width,
          this.camera.fov,
          this.camera.aspect,
        );
    // The camera may dolly out as far as controls.maxDistance, which is a long

    // way past the framing distance (imported clips allow a 2000 m zoom), so the

    // far plane has to cover the whole zoom range plus the radius of the ground

    // disc. Deriving it from the framing distance alone let a zoomed-out clip

    // push the camera past the far plane, which clipped the entire stage away

    // and left nothing but sky on screen.

    // Far enough for the lawn's horizon, whose distant hills and tree line stand up to 170 m
    // out and fade into the haze before this, and past where a location's haze is complete
    // (the rooftop's city reaches further).
    const haze = this.scene.fog instanceof THREE.Fog ? this.scene.fog.far : 0;
    this.camera.far = Math.max(260, haze + 30, this.controls.maxDistance + 55 + framing.maxY * 2);

    this.camera.updateProjectionMatrix();

    let distance = frame.distance * (this.cameraView === "orbit-2" ? 1.3 : 1);
    // This view takes its zoom from its source view - the front view for the static named
    // views, or whichever view a second one sits beside - so stepping between views, or
    // showing two of them side by side, keeps the performer the same size. The view's own
    // fit is a floor: a pattern thrown deeply (backcrosses, say) needs more room from the
    // side than the front view's own width implies, and nothing may crop just to match.
    if (!fetching) {
      distance = Math.max(
        distance,
        this.zoomSourceDistance(line ? { start: line.start, end: line.end } : undefined, line?.secondsPerBeat) ?? 0,
      );
    }

    // A standing routine holds its horizontal centre on the steady fit too; otherwise
    // switching styles or siteswaps (e.g. backcrosses to normal throws from an angled
    // view) shifts the midpoint of the line's throws and nudges a fixed camera sideways.
    // While walking, the active line's centre follows the juggler along their path.
    const target = (fetching || (steady && !this.walking) ? size.horizontalCentre : framing.horizontalCentre).clone();

    // Reapply targetY calculation using the potentially scaled distance

    const tangent = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);

    target.y = this.imported
      // A point fit has already lowered the camera to bring its nearest members in,
      // so a view's dolly factor continues from that rather than re-pinning the cast.
      ? frame.targetY + (1 - 0.025) * (distance - frame.distance) * tangent
      : size.minY + (1 - 0.025) * distance * tangent;

    // The wide shot keeps the fit's centre and only stands further back along its own
    // (slightly raised) direction, so the pattern stays mid-frame with the room round it.
    if (this.cameraView === "wide") {
      distance = Math.max(distance * WIDE_SHOT_SCALE, this.wideShot().distance);
      // Indoors, stop short of the back wall and the ceiling, unless the walls cut away.
      const room = this.imported || this.wideShot().outside ? undefined : ROOM_BOUNDS[this.getLocation()];
      if (room) {
        const margin = 0.5;
        if (back.z > 0) distance = Math.min(distance, (room.maxZ - margin - target.z) / back.z);
        if (back.y > 0) distance = Math.min(distance, (room.maxY - margin - target.y) / back.y);
      }
    }

    // Looking straight down, the crowd is fitted across the ground rather than up the screen.
    if (this.imported && back.y > 0.99) {
      target.y = 1;
      distance = fitOverheadDistance(framing.points, target, this.camera.fov, this.camera.aspect);
    }

    if (adjustment) {
      distance *= adjustment.zoom;
      target.add(adjustment.pan);
    }

    return { position: target.clone().addScaledVector(back, distance), target, distance };
  }

  private getPatternFraming(
    back: THREE.Vector3,
    beatRange?: { start: number; end: number },
    excludeTurnThrows = false,
    fallbackSecondsPerBeat?: number,
  ): {
    minY: number;
    maxY: number;
    width: number;
    horizontalCentre: THREE.Vector3;
    /** The framed points, for a fit that evaluates each one at its own depth. */
    points: THREE.Vector3[];
    /** Prop padding already applied to minY, maxY and the width. */
    padding: number;
  } {
    const root = this.jugglerRoot;
    const points: THREE.Vector3[] = [];
    if (this.imported) {
      // Per-performer boxes and one box per prop track, not the cast's one bounding
      // box: a fit that reads each point's depth has to know where each performer
      // stands and how far each prop travels, or the near side of a wide ring is
      // measured as if it stood at the centre and a high throw leaves the frame.
      if (this.imported.framingPoints.length > 0) {
        // Appended one at a time: a 200-performer canvas gives this hundreds of thousands of
        // points, and spreading that many arguments into a call overflows the stack.
        for (const point of this.imported.framingPoints) points.push(point);
      }
      else {
        const bounds = this.imported.bounds;
        for (const x of [bounds.min.x, bounds.max.x])
          for (const y of [bounds.min.y, bounds.max.y])
            for (const z of [bounds.min.z, bounds.max.z]) points.push(new THREE.Vector3(x, y, z));
      }
    }
    for (const x of [-0.62, 0.62]) {
      for (const z of [-0.42, 0.42]) {
        points.push(new THREE.Vector3(root.x + x, 0, root.z + z));
        points.push(new THREE.Vector3(root.x + x, 2.15, root.z + z));
      }
    }

    if (this.schedule) {
      const horizon = Math.max(24, this.schedule.ballCount * 5);
      const moves = excludeTurnThrows
        ? scheduledTurns(this.schedule).filter(move => move.id !== "siteswap")
        : [];
      for (const event of this.schedule.events) {
        if (isHoldEvent(event)) continue;
        const releaseBeat = throwReleaseBeat(event);
        const contactBeat = throwContactBeat(event);
        if (
          // A line that follows a turn starts with throws of its own, while the turn's land.
          moves.some(move =>
            releaseBeat >= move.launchStartBeat &&
            (beatRange !== undefined ? event.beat < move.resumeBeat - 1e-6 : releaseBeat < move.resumeBeat + move.ballCount)
          )
        ) {
          continue;
        }

        // A range is half-open in beat space, and it is the event's own beat that
        // is compared rather than the release beat: a hand releases a little before or
        // after its beat, and a hair of early release used to leak the next line's first
        // throw - a turn's launch throw, say - into this line's fit. A whole-pattern fit
        // keeps whatever is airborne now.
        if (
          (beatRange !== undefined

            ? event.beat < beatRange.start - 1e-6
            : contactBeat < this.previousBeat - 0.25) ||
          event.beat > (beatRange?.end ?? this.previousBeat + horizon) - 1e-6
        ) {
          continue;
        }

        // A throw with no tempo stamp yet - every throw of the next line while a
        // routine plays - is framed at the tempo it will actually run at, not at the
        // tempo of the line being left behind.
        const spb = event.secondsPerBeat ?? fallbackSecondsPerBeat ?? this.lastSecondsPerBeat;

        const velocity = eventVelocity(event, spb, false);

        const apexBeat = THREE.MathUtils.clamp(
          flightBeatAt(event, Math.max(0, velocity.y) / EARTH_GRAVITY_METRES_PER_SECOND_SQUARED, spb),
          releaseBeat,
          contactBeat,
        );
        points.push(sampleWorldThrow(event, releaseBeat, spb, this.walking));
        points.push(sampleWorldThrow(event, apexBeat, spb, this.walking));
        points.push(sampleWorldThrow(event, contactBeat, spb, this.walking));
      }
    }

    const propPadding = this.propType === "club" ? 0.46 : this.propType === "ring" ? 0.2 : 0.1;
    let minY = 0;
    let maxY = 2.15;
    const forward = back.clone().multiplyScalar(-1);
    const right = forward.cross(new THREE.Vector3(0, 1, 0)).normalize();
    let minHorizontal = Infinity;
    let maxHorizontal = -Infinity;
    for (const point of points) {
      minY = Math.min(minY, point.y - propPadding);
      maxY = Math.max(maxY, point.y + propPadding);
      const horizontal = point.dot(right);
      minHorizontal = Math.min(minHorizontal, horizontal - propPadding);
      maxHorizontal = Math.max(maxHorizontal, horizontal + propPadding);
    }
    minY = Math.max(0, minY);
    const horizontalCentreValue = (minHorizontal + maxHorizontal) / 2;
    const horizontalCentre = new THREE.Vector3(root.x, 0, root.z);
    horizontalCentre.addScaledVector(
      right,
      horizontalCentreValue - horizontalCentre.dot(right),
    );
    return {
      minY,
      maxY,
      width: maxHorizontal - minHorizontal,
      horizontalCentre,
      points,
      padding: propPadding,
    };
  }

  /**
   * Hands the camera back to the pending reframe. A turn whose zoom window has not
   * started, or has finished, must not sit on the framing the active line asked
   * for, or a line would keep the previous line's zoom until the next turn.
   */
  private easeBackToFrame(): void {
    this.turnZoomActive = false;
    if (!this.wideAutoZooming) return;

    const currentBack = this.fittedBack && !this.userAimedCamera && !this.controls.autoRotate
      ? this.fittedBack
      : this.camera.position.clone().sub(this.controls.target).normalize();

    this.wideAutoZooming = false;
    // An orbiting camera keeps turning on its own; locking a fixed frameEase target would fight autoRotate.
    if (this.controls.autoRotate) return;
    this.frameEase = {
      position: this.wideReturnTarget.clone().addScaledVector(currentBack, this.wideReturnDistance),
      target: this.wideReturnTarget.clone(),
      remaining: 1.2,
    };
  }

  /**
   * Whether every throw above head height from `start` to `end`, padded for the prop, already
   * sits inside the view with a tenth of the frame to spare on each side. The view is where
   * the camera is settling: a pending ease's frame, or the camera itself.
   */
  private turnFitsCurrentView(start: number, end: number): boolean {
    const savedPosition = this.camera.position.clone();
    const savedQuaternion = this.camera.quaternion.clone();
    if (this.frameEase) {
      this.camera.position.copy(this.frameEase.position);
      this.camera.lookAt(this.frameEase.target);
    }
    const target = this.frameEase?.target ?? this.controls.target;
    const back = this.camera.position.clone().sub(target).normalize();
    const framing = this.getPatternFraming(back, { start, end }, false, undefined);
    this.camera.updateMatrixWorld();
    const limit = 0.9;
    const projected = new THREE.Vector3();
    let fits = true;
    for (const point of framing.points) {
      if (point.y <= 2.15) continue;
      for (const dy of [framing.padding, -framing.padding]) {
        projected.set(point.x, point.y + dy, point.z).project(this.camera);
        if (Math.abs(projected.x) > limit || Math.abs(projected.y) > limit || Math.abs(projected.z) > 1) fits = false;
      }
    }
    this.camera.position.copy(savedPosition);
    this.camera.quaternion.copy(savedQuaternion);
    this.camera.updateMatrixWorld();
    return fits;
  }

  /** When a turn's throws are all down: a round of catches after it, or later where a shower's tall ones still hang. */
  private turnLandedBeat(move: FiveUp360): number {
    let landed = this.turnLandedBeats.get(move);
    if (landed === undefined) {
      landed = move.resumeBeat + move.ballCount;
      for (const event of this.schedule?.events ?? []) {
        if (event.beat >= move.launchStartBeat && event.beat < move.resumeBeat && Number.isFinite(event.catchBeat)) landed = Math.max(landed, event.catchBeat);
      }
      this.turnLandedBeats.set(move, landed);
    }
    return landed;
  }
  private readonly turnLandedBeats = new WeakMap<FiveUp360, number>();

  private updateWideTurnCamera(beat: number, secondsPerBeat: number, moveSeconds: number): void {
    if (!this.schedule) return;
    const transitionSeconds = 0.7;
    const transitionBeats = transitionSeconds / Math.max(secondsPerBeat, 0.001);
    const moves = scheduledTurns(this.schedule)

      .filter(move => move.id !== "siteswap")

      // A routine line owns the camera while it plays, so a turn that finished before
      // the active line began must not hold the wide frame into the new line. The turn
      // that line starts on is the exception: its catch round is still coming down, and
      // zooming in before those props land cuts the top of them off.
      .filter(move => !this.routineLine || move.resumeBeat >= this.routineLine.start)

      .sort((a, b) => a.launchStartBeat - b.launchStartBeat);

    const turn = moves.find(
      move => this.turnLandedBeat(move) + transitionBeats >= beat,
    );
    if (turn === undefined) {
      this.easeBackToFrame();
      return;
    }
    // The turn's own zoom window: out before the launch, held through the catch
    // round. Zero means the camera is free, and the framing the active line asked

    // for has to be allowed through.

    // The turns queued with this one: any that launch before its own throws have landed. A
    // later turn in the routine is not queued - it gets a zoom of its own - so the frame
    // here ends at this turn's catch round.
    const queue = moves.filter(
      move => move.launchStartBeat >= turn.launchStartBeat &&
        move.launchStartBeat < this.turnLandedBeat(turn),
    );
    const queueEnd = Math.max(
      ...queue.map(move => this.turnLandedBeat(move)),
    );
    const amount = queuedTurnZoomAmount(
      beat,
      secondsPerBeat,

      turn.launchStartBeat,

      // The wide frame is held until the last turn in the queue resumes, which is the first
      // beat of the line after it: the zoom back in starts there, the moment the next line
      // does, and takes that turn's own catch round, so it lands as the last of the turn's
      // throws does rather than holding on and then nudging in. The frame itself still
      // covers the queue's throws to their own end.
      Math.max(...queue.map(move => move.resumeBeat)),

      transitionSeconds,

      (queueEnd - Math.max(...queue.map(move => move.resumeBeat))) * secondsPerBeat,
    );
    if (amount <= 0) {
      this.easeBackToFrame();
      return;
    }

    // A camera already wide enough for the turn - or easing to a frame that is - is left
    // as it is. This is decided once, as the turn's zoom would start; a dolly already under
    // way keeps going. Letting go of the turn camera's claim lets a pending ease finish.
    // Not while the routine's own zoom is on its way back in, which would cut the turn's throws off.
    const zoom = this.routineZoom();
    const staysOut = !zoom || routineZoomAt(zoom, queueEnd).amount >= routineZoomAt(zoom, beat).amount;
    if (!this.turnZoomActive && staysOut && this.turnFitsViewAt !== turn.launchStartBeat &&
        this.turnFitsCurrentView(turn.launchStartBeat - 0.25, queueEnd)) {
      this.turnFitsViewAt = turn.launchStartBeat;
    }
    if (this.turnFitsViewAt === turn.launchStartBeat) {
      this.wideAutoZooming = false;
      return;
    }

    this.turnZoomActive = true;
    if (!this.wideAutoZooming) {
      this.wideReturnDistance = this.camera.position.distanceTo(this.controls.target);
      this.wideReturnTarget.copy(this.controls.target);
      this.wideAutoZooming = true;
    }

    // Use current camera direction to allow manual rotation during turns. Left alone, it goes on
    // round to the side the line after a 180 is watched from (orbiting views keep their own spin).
    const currentBack = this.camera.position.clone().sub(this.controls.target).normalize();
    if (this.fittedBack && !this.userAimedCamera && !this.controls.autoRotate) {
      stepOrbitFrameEase(currentBack, new THREE.Vector3(), this.fittedBack, new THREE.Vector3(), dampingAlpha(moveSeconds, 5));
      currentBack.normalize();
    }

    // Allow user to zoom during turn, updating the base distance if they do

    const currentActualDistance = this.camera.position.distanceTo(this.controls.target);

    // A hand zoom during a turn becomes the new baseline; the turn camera's own
    // dolly out must not, or the camera never comes back in.
    if (Math.abs(currentActualDistance - this.lastFrameZoomDistance) > 0.1 &&
        performance.now() - this.lastUserZoomAt < 600) {
       // The current distance is a good enough baseline; there is no need to track
       // the user's wheel exactly.

       this.wideReturnDistance = currentActualDistance;
    }

    // The turn's own window, and it never changes: one frame, the widest the turn needs. The
    // camera widens to it before the launch, holds it still through the turn and its catch
    // round, then comes back in once, when the throws it was framing have landed. Nothing
    // inside the turn moves the camera but those two dollies. Reading the height from the
    // props still in the air instead rode the frame down with them, but it also left a frame
    // or two between the launch and the first throw, when nothing is up yet, where the frame
    // tried to fall back to the body's own height - the glitch at the start of a turn.
    const framing = this.getPatternFraming(
      currentBack,

      { start: turn.launchStartBeat - 0.25, end: queueEnd },
      false,
      undefined,
    );
    const expandedFrame = fitPerspectiveFrame(
      framing.minY,
      framing.maxY,
      framing.width,
      this.camera.fov,
      this.camera.aspect,
    );
    const expandedDistance = Math.max(
      this.wideReturnDistance,
      expandedFrame.distance * (this.cameraView === "orbit-2" ? 1.3 : 1.1),
      // The same zoom source through the turn, so a pair of views dollies out and back
      // together rather than to two different frames.
      (this.zoomSourceDistance({ start: turn.launchStartBeat - 0.25, end: queueEnd }) ?? 0) * 1.1,
    );
    const tangent = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const expandedTarget = framing.horizontalCentre.clone();
    expandedTarget.y = framing.minY + 0.975 * expandedDistance * tangent;
    // Followed rather than set: a turn that starts while the camera is still on its way somewhere
    // else, or straight after another turn, would jump to its own zoom in one frame.
    const follow = dampingAlpha(moveSeconds, 10);
    const target = this.controls.target.clone()
      .lerp(this.wideReturnTarget.clone().lerp(expandedTarget, amount), follow);
    const distance = THREE.MathUtils.lerp(
      currentActualDistance,
      THREE.MathUtils.lerp(this.wideReturnDistance, expandedDistance, amount),
      follow,
    );
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(currentBack, distance);
    this.camera.lookAt(target);
    this.lastFrameZoomDistance = distance;
  }

  /**
   * The top of every throw in the air now or released within `horizon` beats, in world
   * space: where the POV view looks and how high the drone flies.
   */
  private upcomingApexes(horizon: number): THREE.Vector3[] {
    const apexes: THREE.Vector3[] = [];
    if (!this.schedule) return apexes;
    for (const event of throwsBetween(this.schedule.events, this.previousBeat - LONGEST_FLIGHT_BEATS, this.previousBeat + horizon + 2)) {
      if (isHoldEvent(event)) continue;
      const releaseBeat = throwReleaseBeat(event);
      const contactBeat = throwContactBeat(event);
      if (contactBeat < this.previousBeat - 0.25 || releaseBeat > this.previousBeat + horizon) continue;
      const spb = event.secondsPerBeat ?? this.lastSecondsPerBeat;
      const velocity = eventVelocity(event, spb, false);
      const apexBeat = THREE.MathUtils.clamp(
        flightBeatAt(event, Math.max(0, velocity.y) / EARTH_GRAVITY_METRES_PER_SECOND_SQUARED, spb),
        releaseBeat,
        contactBeat,
      );
      apexes.push(sampleWorldThrow(event, apexBeat, spb, this.walking));
    }
    return apexes;
  }

  private getPovApexTarget(): THREE.Vector3 {
    // Someone who never throws looks level.
    if (this.imported) return this.imported.viewedApex() ?? new THREE.Vector3(0, 1.7, 5);

    const candidates = this.schedule
      ? this.upcomingApexes(Math.max(24, this.schedule.ballCount * 5))
      : [];
    const highestY = Math.max(-Infinity, ...candidates.map(apex => apex.y));
    if (!Number.isFinite(highestY)) {
      return new THREE.Vector3(0, 3.2, 0.5);
    }
    const target = new THREE.Vector3();
    let count = 0;
    for (const apex of candidates) {
      if (apex.y < highestY - 0.08) continue;
      target.add(apex);
      count += 1;
    }
    target.multiplyScalar(1 / Math.max(count, 1));
    target.y = highestY + (this.propType === "club" ? 0.4 : 0.1);
    this.juggler.group.updateWorldMatrix(true, false);
    return this.juggler.group.worldToLocal(target);
  }

  /**
   * The throw values to list first in the legend, in order: the siteswap as written, since a schedule may
   * start partway into it (441 starts on the 1). Takes effect with the next schedule.
   */
  setLabelOrder(values: readonly number[]): void {
    this.labelOrder = [...values];
    this.mirror?.setLabelOrder(values);
  }

  /**
   * Colours the throw values by height, and lists them: the label order's first, then any others as thrown.
   * Held props have no label, so a 2 is listed only where it is thrown.
   */
  private refreshLabelColours(schedule: Schedule): void {
    const values = schedule.events.filter(event => event.value > 0 && !isHoldEvent(event))
      .sort((a, b) => a.beat - b.beat).map(event => event.value);
    const written = this.labelOrder.filter(value => value !== 2 || values.includes(2));
    const order = throwLabelColours([...written, ...values]);
    this.labelColours = new Map(order.map(entry => [entry.value, entry.colour]));
    this.onLabelOrderChange?.(order);
  }

  /** Called with the prop a viewer left-clicks on (toggles persistent highlight). */
  public onPropClick?: (ballId: number) => void;
  /** Called with the prop a viewer right-clicks on and the click's viewport coordinates. */
  public onPropContextMenu?: (ballId: number, clientX: number, clientY: number) => void;
  private pressedProp?: number;
  private pressedJuggler?: number;
  /** The juggler a viewer clicked on in a group pattern, whose eyes POV looks through. */
  private chosenJuggler?: number;
  private highlighted = new Set<number>();

  /** The prop drawn at a point of the page, or the nearest within a finger's width: they move fast and look small. */
  private propAt(clientX: number, clientY: number): number | undefined {
    if (this.imported) return undefined;
    const rect = this.renderer.domElement.getBoundingClientRect();
    let nearest: number | undefined;
    let nearestDistance = 28;
    const centre = new THREE.Vector3();
    this.balls.forEach((prop, ballId) => {
      if (!prop.visible) return;
      const depth = this.camera.position.distanceTo(prop.position);
      centre.copy(prop.position).project(this.camera);
      if (centre.z > 1) return;
      const x = rect.left + (centre.x + 1) / 2 * rect.width;
      const y = rect.top + (1 - centre.y) / 2 * rect.height;
      const radius = (this.propType === "ball" ? 0.032 : 0.16) * rect.height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * depth);
      const distance = Math.max(0, Math.hypot(x - clientX, y - clientY) - radius);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = ballId;
      }
    });
    return nearest;
  }

  /** The juggler of a group pattern drawn at a point of the page, or the nearest within a finger's width. */
  private jugglerAt(clientX: number, clientY: number): number | undefined {
    if (!this.imported || this.imported.clip.jugglers.length < 2) return undefined;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const caster = new THREE.Raycaster();
    caster.setFromCamera(new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2), this.camera);
    const slack = 14 / rect.height * 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    return this.imported.jugglerAt(caster.ray, slack, this.cameraView === "first-person");
  }

  /** Lights one juggler up and gives POV their eyes, or goes back to the first juggler's. */
  private toggleChosenJuggler(index: number): void {
    this.imported!.viewer.setPovHeadHidden(false);
    this.imported!.viewer.setHighlighted(false);
    this.chosenJuggler = this.chosenJuggler === index ? undefined : index;
    this.imported!.setViewed(this.chosenJuggler ?? 0);
    this.povCameraInitialized = false;
    this.recentrePov();
    this.showChosenJuggler();
  }

  /** Lit from outside; in POV the head is hidden instead, and nothing of them glows. */
  private showChosenJuggler(): void {
    const viewer = this.imported?.viewer;
    if (!viewer) return;
    const pov = this.cameraView === "first-person";
    viewer.setPovHeadHidden(false);
    viewer.setHighlighted(!pov && this.chosenJuggler !== undefined);
    viewer.setPovHeadHidden(pov);
  }

  /** Lights one prop up so it can be followed through the pattern, or puts it back. */
  public toggleHighlight(ballId: number): void {
    this.mirror?.toggleHighlight(ballId);
    if (!this.highlighted.delete(ballId)) this.highlighted.add(ballId);
    this.showHighlight(ballId);
  }

  public isHighlighted(ballId: number): boolean {
    return this.highlighted.has(ballId);
  }

  private showHighlight(ballId: number): void {
    const lit = this.highlighted.has(ballId);
    this.balls[ballId]?.traverse(child => {
      if (!(child instanceof THREE.Mesh) || !(child.material instanceof THREE.MeshStandardMaterial)) return;
      child.material.emissive.set(lit ? 0xffc400 : 0x000000);
      child.material.emissiveIntensity = lit ? 0.9 : 1;
    });
  }

  public setLabelsVisible(visible: boolean): void {
    this.mirror?.setLabelsVisible(visible);
    this.labelsVisible = visible;
    this.imported?.setLabelsVisible(visible);
    for (const prop of this.balls) {
      const label = prop.getObjectByName("prop-number");
      if (label) label.visible = visible;
    }
  }

  public isFullyStopped(beat: number, secondsPerBeat: number): boolean {
    if (!this.schedule) return false;
    if (this.droppedBalls.size > 0) return false;
    let endBeat = Infinity;

    if (this.droppedBalls.size > 0) {
      let latestCatch = 0;
      const firstDropBeat = Math.min(...Array.from(this.droppedBalls.values()).map(d => d.dropBeat));
      for (const [ballId, events] of this.schedule.eventsByBall) {
        if (this.droppedBalls.has(ballId)) continue;
        let lastEvent = events[0];
        for (const ev of events) {
           if (ev.beat <= firstDropBeat) lastEvent = ev;
           else break;
        }
        if (lastEvent && lastEvent.catchBeat > latestCatch) {
           latestCatch = lastEvent.catchBeat;
        }
      }
      endBeat = Math.max(firstDropBeat, latestCatch);
    } else {
      let latestBeat = 0;
      let allHeld = true;
      for (const events of this.schedule.eventsByBall.values()) {
         const lastEvent = events[events.length - 1];
         if (!lastEvent || lastEvent.value !== 2 || lastEvent.catchBeat !== Infinity) {
            allHeld = false;
            break;
         }
         if (lastEvent.beat > latestBeat) {
            latestBeat = lastEvent.beat;
         }
      }
      if (allHeld && this.schedule.events.length > 0) {
         endBeat = latestBeat; 
      }
    }

    if (endBeat === Infinity) return false;
    return beat >= endBeat + 2.0 / secondsPerBeat;
  }

  replaceFutureSchedule(schedule: Schedule): void {
    // Re-index future events without touching the camera, balls, clock or drops.
    this.schedule = schedule;
    this.refreshLabelColours(schedule);
    // A walking juggler stops on the path for each turn now queued.
    setMovementPauses(scheduledTurnStands(schedule));
    let index = 0;
    for (const event of schedule.events) {
      event.patternBallCount = schedule.ballCount;
      if (!isHoldEvent(event) && event.beat >= 0) {
        event.throwIndex ??= index;
        index++;
      }
    }
    for (const hand of ["left", "right"] as const) {
      this.outgoingByHand[hand] = schedule.events.filter(e => e.sourceHand === hand);
      this.incomingByReleaseBeat[hand].clear();
    }
    for (const event of schedule.events) this.incomingByReleaseBeat[event.destinationHand].set(event.catchBeat, event);
    this.applyTempoPlan(this.previousBeat);
    this.stampSkill(this.previousBeat);
  }

  setSchedule(schedule: Schedule): void {
    this.dropTempoPlan();
    this.mirror?.setSchedule(schedule);
    setMovementPauses(scheduledTurnStands(schedule));
    for (const event of schedule.events) {
      if (event.patternScale === undefined) {
        event.patternScale = patternScale;
      }
    }

    this.imported?.dispose();

    this.imported = undefined;
    this.chosenJuggler = undefined;
    this.juggler.group.visible = true;
    this.controls.maxDistance = MAX_ZOOM_OUT;
    for (const ball of this.balls) {
      ball.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose();
          if (Array.isArray(child.material)) {
            for (const m of child.material) m.dispose();
          } else {
            child.material.dispose();
          }
        } else if (child instanceof THREE.Sprite) {
          child.material.map?.dispose();
          child.material.dispose();
        }
      });
      this.scene.remove(ball);
    }
    for (const line of this.trajectoryLines) {
      line.geometry.dispose();
      (line.material as THREE.Material).dispose();
      this.scene.remove(line);
    }

    this.pickupState = "playing";
    this.pickup.carried.clear();
    this.pickup.settling.clear();
    this.pickup.feet = undefined;

    this.jugglerRoot.set(0, 0, 0);

    this.jugglerRotation = 0;

    this.schedule = schedule;

    this.refreshLabelColours(schedule);

    if (this.cameraView === "first-person") {
      this.povCameraInitialized = false;
    }
    if (this.cameraView === "drone") {
      this.droneCameraInitialized = false;
    }

    this.previousBeat = 0;

    let throwIndex = 0;
    for (const event of schedule.events) {
      event.patternBallCount = schedule.ballCount;
      if (!isHoldEvent(event) && event.beat >= 0) event.throwIndex = throwIndex++;
    }
    this.stampSkill(-Infinity);
    this.droppedBalls.clear();
    this.initialHeldOffsets.clear();
    this.terminalHeldOffsets.clear();
    this.previousBeat = 0;
    const terminalHolds = (["left", "right"] as const).flatMap((hand) => {
      const holds = [...schedule.eventsByBall.values()]
        .flat()
        .filter(
          (event) =>
            isHoldEvent(event) &&
            event.catchBeat === Infinity &&
            event.sourceHand === hand &&
            event.beat > 0,
        )
        .sort((a, b) => a.beat - b.beat);
      return holds.map((event, index) => ({
        ...event,
        // Intermediate collection holds last until the next ball arrives in
        // this hand. The last hold remains the terminal resting state.
        catchBeat: holds[index + 1]?.beat ?? Infinity,
        nextValue: 2,
        nextDestinationHand: hand,
      }));
    });
    const motionEvents = schedule.events
      .concat(terminalHolds)
      .sort((a, b) => a.beat - b.beat);
    this.outgoingByHand.left = motionEvents.filter(
      (event) => event.sourceHand === "left",
    );
    this.outgoingByHand.right = motionEvents.filter(
      (event) => event.sourceHand === "right",
    );
    this.incomingByReleaseBeat.left.clear();
    this.incomingByReleaseBeat.right.clear();
    for (const event of schedule.events) {
      this.incomingByReleaseBeat[event.destinationHand].set(
        event.catchBeat,
        event,
      );
    }
    for (const phase of ["initial", "terminal"] as const) {
      for (const hand of ["left", "right"] as const) {
        const heldEntries = [...schedule.eventsByBall.entries()]
          .filter(([, events]) => {
            const event = phase === "initial" ? events[0] : events.at(-1);
            return event !== undefined && isHoldEvent(event) &&
              event.sourceHand === hand &&
              (phase === "initial" ? event.beat === 0 : event.catchBeat === Infinity);
          })
          .sort(([, firstEvents], [, secondEvents]) => {
            if (phase === "initial") {
              const firstRelease = firstEvents.find((event) => !isHoldEvent(event))?.beat ?? Infinity;
              const secondRelease = secondEvents.find((event) => !isHoldEvent(event))?.beat ?? Infinity;
              return firstRelease - secondRelease;
            }
            return firstEvents.at(-1)!.beat - secondEvents.at(-1)!.beat;
          });
        const heldIds = heldEntries.map(([ballId]) => ballId);
        const offsets = heldBallOffsets(heldIds.length);
        const destination = phase === "initial"
          ? this.initialHeldOffsets
          : this.terminalHeldOffsets;
        const slotOrder = phase === "initial"
          ? heldBallReleaseSlotOrder(heldIds.length)
          : offsets.map((_, index) => index);
        heldIds.forEach((ballId, index) => {
          destination.set(ballId, offsets[slotOrder[index]]);
        });
      }
    }
    this.balls = Array.from({ length: schedule.ballCount }, (_, ballId) => {
      let prop;
      if (this.propType === "club") {
        prop = createPX3Club(ballId, this.clubColor);
      } else if (this.propType === "ring") {
        prop = createRing(ballId, this.ringColor);
      } else {
        const geometry = createSoftBallGeometry(ballId);
        prop = new THREE.Mesh(
          geometry,
          new THREE.MeshStandardMaterial({
            map: createPanelTexture(),
            roughness: 0.88,
            metalness: 0,
          }),
        );
        prop.castShadow = true;
      }
      prop.userData.massKilograms = this.propType === "club" ? 0.220 : BALL_MASS_KILOGRAMS;
      const label = createPropNumberLabel(this.propType);
      label.visible = this.labelsVisible;
      prop.add(label);
      this.scene.add(prop);
      return prop;
    });
    for (const ballId of this.highlighted) this.showHighlight(ballId);
    this.trajectoryLines = Array.from(
      { length: schedule.ballCount },
      (_, ballId) => {
        const geometry = new LineGeometry();
        // Preallocate all 48 segments: updateTrajectoryLine() overwrites these
        // instance attributes in place, so the buffers never need rebuilding.
        geometry.setPositions(new Float32Array((48 + 1) * 3));
        const colour = new THREE.Color().setHSL(
          (0.56 + ballId * 0.17) % 1,

          0.8,

          0.1, // Darker
        );
        // `linewidth` is missing from the @types/three declaration for
        // LineMaterial, so the options are passed in as a variable.
        const materialOptions = {
          color: colour,
          linewidth: PATH_LINE_WIDTH_PIXELS,
          transparent: true,
          opacity: 1.0,
          depthWrite: false,
        };
        const line = new Line2(geometry, new LineMaterial(materialOptions));
        // Full-resolution samples for this ball, sampled once per throw and
        // shared by both path modes.
        line.userData.trajectoryPoints = new Float32Array((48 + 1) * 3);
        line.visible = this.pathsVisible;
        line.frustumCulled = false;
        this.scene.add(line);
        return line;
      },
    );

    // A new schedule is fitted as a whole until a script claims it line by line, and
    // from the view's own angle again even if the last pattern's camera was aimed.
    this.routineLine = undefined;
    this.userAimedCamera = false;
    this.routineFramingLines = undefined;
    this.routineZoomCache = undefined;
    this.routineZoomShown = undefined;
    this.steadyFrameSizes.clear();

    if (this.fetchFollow) this.easeFromFetch = true;
    this.fetchFollow = undefined;
    this.reframe();
  }

  private contactOffsetForHand(
    hand: "left" | "right",
    beat: number,
  ): THREE.Vector3 {
    if (!this.schedule) return new THREE.Vector3();
    let strongestWeight = 0;
    let strongestOffset: THREE.Vector3 | undefined;

    for (const [ballId, events] of this.schedule.eventsByBall) {
      const firstThrow = events.find((event) => !isHoldEvent(event));
      const initialOffset = this.initialHeldOffsets.get(ballId);
      if (firstThrow && initialOffset && firstThrow.sourceHand === hand) {
        const start = firstThrow.beat - 0.8;
        const end = firstThrow.beat + 0.55;
        if (beat >= start && beat <= end) {
          const weight = beat <= firstThrow.beat
            ? smoothStep((beat - start) / (firstThrow.beat - start))
            : 1 - smoothStep((beat - firstThrow.beat) / (end - firstThrow.beat));
          if (weight > strongestWeight) {
            strongestWeight = weight;
            strongestOffset = initialOffset;
          }
        }
      }

      const finalThrow = events
        .findLast((event) => !isHoldEvent(event) && isNextHoldEvent(event));
      const terminalOffset = this.terminalHeldOffsets.get(ballId);
      if (!finalThrow || !terminalOffset || finalThrow.destinationHand !== hand) continue;
      const contactBeat = throwContactBeat(finalThrow);
      const start = contactBeat - 0.8;
      const end = finalThrow.catchBeat + 0.65;
      if (beat < start || beat > end) continue;
      const weight = beat < contactBeat
        ? smoothStep((beat - start) / (contactBeat - start))
        : beat <= finalThrow.catchBeat
          ? 1
          : 1 - smoothStep((beat - finalThrow.catchBeat) / (end - finalThrow.catchBeat));
      if (weight > strongestWeight) {
        strongestWeight = weight;
        strongestOffset = terminalOffset;
      }
    }

    return strongestOffset?.clone().multiplyScalar(strongestWeight) ?? new THREE.Vector3();
  }

  /**
   * Gives the throws a caller has just inserted into the schedule the style the run is being
   * juggled in, and re-points the next-style links. A scripted routine sets its styles per
   * line and the sidebar picker does not follow it, so a live turn inserted into a backcross
   * line was styled from the picker and threw itself - and everything after it - as ordinary
   * throws. setThrowStyle cannot be used for this: it restarts every throw whose carry has not
   * begun, which would take the run's own later lines with it. Only the new throws change.
   */
  adoptRunStyle(style: ThrowStyle, beat: number): void {
    this.mirror?.adoptRunStyle(style, beat);
    if (!this.schedule) return;
    this.setRestingThrowStyle(style);
    styleNewThrows(this.schedule.events, style);
    refreshNextStyles(this.schedule.eventsByBall, beat);
    this.stampSkill(beat);
    // Eased, so the run is not left framed for a stance it has just left.
    this.reframe(true);
  }

  /**
   * The competence a throw is made at. A routine line that only juggles clear at perfect
   * throws gets them, unless the setting is below the usual 95 %, which asks for mistakes.
   */
  private competenceFor(event: ThrowEvent): number {
    return event.perfect && this.competence >= 0.95 ? 1 : this.competence;
  }

  setCompetence(value: number, currentBeat: number = 0): void {
    this.mirror?.setCompetence(value, currentBeat); 

    this.competence = THREE.MathUtils.clamp(value, 0, 1); 
    this.stampSkill(currentBeat);
  }

  /**
   * Which attempt at the pattern this is, counted from 0. Below 95 % skill each attempt goes
   * wrong in its own way, so picking up after a drop does not lead to the same drop again.
   */
  get attempt(): number { return this.skillAttempt; }
  set attempt(value: number) {
    this.skillAttempt = value;
    if (this.mirror) this.mirror.attempt = value;
  }
  private skillAttempt = 0;

  /**
   * Gives every throw after `beat` the current skill. Below 95 % a throw whose carry has begun
   * keeps what it has: a new landing error would move the hand part way through its stroke.
   */
  private stampSkill(beat: number): void {
    if (!this.schedule) return;
    const from = this.competence < 0.95 ? beat + CARRY_BEATS : beat;
    for (const event of this.schedule.events) {
      if (event.beat > from) event.competence = this.competenceFor(event);
    }
    planWobble(this.schedule, this.competence, beat + CARRY_BEATS, this.attempt);
  }

  /**
   * Runs work that plans throws clear of each other, with the strays of a lower skill left out:
   * they are mistakes, not something to plan round. They are put back afterwards.
   */
  withoutStrays<T>(beat: number, work: () => T): T {
    if (this.schedule) clearWobble(this.schedule, beat + CARRY_BEATS);
    try {
      return work();
    } finally {
      this.stampSkill(beat);
    }
  }

  /**
   * Selects the style for the resting stance without retargeting a single throw.
   * A scripted routine switches this per line so the arms and held clubs wait
   * where that line's throws come from, exactly as the style dropdown does for a
   * single pattern.
   */
  setRestingThrowStyle(style: ThrowStyle): void {
    this.mirror?.setRestingThrowStyle(style);
    setTrajectoryThrowStyle(style);
  }

  setThrowStyle(style: ThrowStyle, beat: number): void {
    this.mirror?.setThrowStyle(style, beat);

    if (!this.schedule) return;

    this.setRestingThrowStyle(style);

    // Every throw whose carry has not started is switched, so the run is never
    // left half transitioned. The only delay the switch needs is the stroke in
    // progress: the carry leading to a throw starts one dwell before its
    // release, and retargeting one mid-stroke swept the hand and club through
    // the torso. Everything after that boundary switches together.
    applyThrowStyle(this.schedule.events, beat, style);

    // A prop already in the air keeps the catch it was thrown for.
    refreshNextStyles(this.schedule.eventsByBall, beat);
    this.stampSkill(beat);

    // Eased, so switching style zooms to the new framing instead of jumping.
    this.reframe(true);
  }

  /**
   * Keeps a live style switch's first throws clear of the old style's flights still in the
   * air (see separateStyleSwitch), planned at the tempo the switch is heading to. A turn put into
   * the run is kept clear of it in the same way, over the `beats` it takes.
   */
  keepStyleSwitchApart(beat: number, secondsPerBeat: number, beats?: number): void {
    const schedule = this.schedule;
    if (schedule) this.withoutStrays(beat, () => separateStyleSwitch(schedule, beat, secondsPerBeat, this.walking, beats));
  }

  /** The tempo changes the viewer has set going, and what the throws planned for them had before. */
  private tempoPlan?: { secondsPerBeat: number; changes: { beat: number; secondsPerBeat: number }[] };
  private plannedThrows = new Map<ThrowEvent, ThrowEvent["tempoChanges"]>();

  /** The beat by which everything thrown so far has landed. */
  landingBeat(beat: number): number {
    return this.schedule ? landingBeat(this.schedule.events, beat) : beat;
  }

  /** Plans the throws still to come for a change of tempo. A second view shares them, so it needs no telling. */
  setTempoPlan(beat: number, secondsPerBeat: number, changes: { beat: number; secondsPerBeat: number }[]): void {
    this.tempoPlan = { secondsPerBeat, changes };
    this.applyTempoPlan(beat);
  }

  private applyTempoPlan(beat: number): void {
    if (!this.schedule || !this.tempoPlan) return;
    const { secondsPerBeat, changes } = this.tempoPlan;
    for (const event of this.schedule.events) {
      if (!this.plannedThrows.has(event)) this.plannedThrows.set(event, event.tempoChanges);
    }
    planTempo(this.schedule.events, beat, changes.findLast(change => change.beat <= beat)?.secondsPerBeat ?? secondsPerBeat, changes);
  }

  /** Puts the throws back to the tempo they were built for: a jump starts them again. */
  dropTempoPlan(): void {
    this.tempoPlan = undefined;
    for (const [event, tempoChanges] of this.plannedThrows) {
      event.tempoChanges = tempoChanges;
      event.secondsPerBeat = event.lineSecondsPerBeat;
    }
    this.plannedThrows.clear();
  }

  setPatternScale(scale: number, beat: number): void {
    this.mirror?.setPatternScale(scale, beat);
    if (!this.schedule) return;
    applyPatternScale(this.schedule.events, beat, scale);
    // Eased: a routine section changes the pattern width and hands the camera a new
    // framing, which has to dolly rather than snap.
    this.reframe(true);
  }

  /**

   * Flight plane for a club. Backcrosses sweep in the plane of the performer's
   * back and must rotate with the throw; standard throws keep the frontal
   * release-to-catch plane. Body-relative so a pirouette cannot twist the
   * plane sideways mid-flight.
   */
  private clubFlightNormalFor(event: Schedule["events"][number]): THREE.Vector3 {
    return clubFlightPlaneNormal(
      clubFlightAxis(event.style, event.value, event.sourceHand, event.destinationHand)
        .applyQuaternion(this.juggler.group.quaternion),
    );
  }

  /** The way a club or ring is turned at a beat of the flight it is drawn on, if it is on one. */
  private flightOrientation(event: ThrowEvent, beat: number): THREE.Quaternion | undefined {
    if (this.propType === "ring") return RING_FLIGHT_ORIENTATION;
    const { clubReleaseQuaternion, clubCatchQuaternion, clubFlightPlaneNormal: normal, clubCatchEvent } = this.balls[event.ballId].userData;
    if (clubCatchEvent !== event || !clubReleaseQuaternion || !clubCatchQuaternion || !normal) return undefined;
    return sampleClubFlightOrientation(
      clubReleaseQuaternion, clubCatchQuaternion, normal, flightProgress(event, beat),
      clubFlightTurns(event.value, event.style, event.patternBallCount, event.spin), new THREE.Quaternion(), turnsForwardToCatch(event),
    );
  }

  setWalking(walking: boolean): void { this.walking = walking; this.mirror?.setWalking(walking); }

  /** Standing still, or one of the paths the juggler walks while juggling. */
  setMovement(movement: "standing" | MovementPath): void {
    if (movement !== "standing") setMovementPath(movement);
    this.setWalking(movement !== "standing");
  }

  setPathsVisible(visible: boolean, remainingOnly: boolean = false): void {
    this.mirror?.setPathsVisible(visible, remainingOnly);

    this.pathsVisible = visible;
    this.imported?.setPathsVisible(visible);
    this.pathsRemainingOnly = remainingOnly;
    for (const line of this.trajectoryLines) {
      line.visible = visible;
    }
  }

  /** Whether the main juggler takes part in the gym (see render); main.ts turns it off for routines. */
  private gymLive = false;
  private ballSnapshots: { seconds: number; positions: THREE.Vector3[] }[] = [];

  setGymLive(on: boolean): void {
    this.gymLive = on;
  }

  /**
   * Something in the gym flew into the main juggler at `point` going at `blow`: the prop
   * nearest it is knocked away, with some of the blow, and they drop it and pick it up as
   * after any drop. Nothing happens while they are already dealing with a drop.
   */
  private knockProp(point: THREE.Vector3, blow: THREE.Vector3, beat: number): void {
    if (!this.schedule || this.balls.length === 0 || this.droppedBalls.size > 0 || this.pickupState !== "playing") return;
    let struck = 0;
    this.balls.forEach((ball, ballId) => {
      if (ball.position.distanceTo(point) < this.balls[struck].position.distanceTo(point)) struck = ballId;
    });
    const [last, older] = this.ballSnapshots;
    const velocity = last && older && last.seconds > older.seconds && last.positions[struck] && older.positions[struck]
      ? last.positions[struck].clone().sub(older.positions[struck]).divideScalar(last.seconds - older.seconds)
      : new THREE.Vector3();
    velocity.addScaledVector(blow.clone().setY(0), 0.5);
    velocity.y += 0.8;
    this.droppedBalls.set(struck, {
      position: this.balls[struck].position.clone(),
      velocity,
      dropBeat: beat,
      angularVelocity: new THREE.Vector3(velocity.z, 0, -velocity.x).multiplyScalar(6),
    });
    this.onDrop?.(struck);
  }

  render(beat: number, secondsPerBeat: number): void {
    this.mirror?.render(beat, secondsPerBeat);

    // Where the props were the last two frames, for how fast one is going if the gym knocks it.
    const shownAt = this.previousBeat * this.lastSecondsPerBeat;
    this.ballSnapshots = [{ seconds: shownAt, positions: this.balls.map(ball => ball.position.clone()) }, this.ballSnapshots[0]]
      .filter(snapshot => snapshot !== undefined);

    this.lastSecondsPerBeat = secondsPerBeat;

    this.imported?.update(beat * secondsPerBeat);
    // While playing live (not a routine or an export), the main juggler takes part in the gym:
    // its falling props can knock them, and theirs can knock the gym's jugglers.
    const environment = this.environmentGroup?.userData;
    const gymLive = this.gymLive && this.exportSize === undefined;
    environment?.setGymLive?.(gymLive);
    // While playing live, a place may hold something back until every environment is built
    // (the lawn's giant rabbit stays hidden); routine playback and exports never wait.
    environment?.setPreloading?.(gymLive && LOCATION_IDS.some(location => !this.builtLocations.has(location)));
    if (gymLive && environment?.setGymMainJuggler) {
      environment.setGymMainJuggler({
        position: this.juggler.group.getWorldPosition(new THREE.Vector3()),
        dropped: [...this.droppedBalls].filter(([ballId]) => !this.pickup.carried.has(ballId)).map(([, dropped]) => dropped),
      });
      environment.onMainKnocked = (point: THREE.Vector3, blow: THREE.Vector3) => this.knockProp(point, blow, beat);
    }
    const deltaBeats = beat - this.previousBeat;
    const deltaSeconds = deltaBeats * secondsPerBeat;
    if (this.environmentCarrySeconds !== undefined) {
      this.environmentSeconds += this.environmentCarrySeconds;
      this.environmentCarrySeconds = undefined;
    } else if (beat <= 1e-4) {
      this.environmentSeconds = 0;
    } else if (deltaBeats >= 0 && deltaBeats <= 2) {
      this.environmentSeconds += deltaSeconds;
    } else {
      this.environmentSeconds = Math.max(0, this.environmentSeconds + deltaSeconds);
    }
    // The gym's jugglers are posed as the frame is drawn, once the camera is where it will be.
    if (this.environmentGroup) this.environmentGroup.userData.posedWhenDrawn = true;
    this.environmentGroup?.userData.updateLocation?.(beat, secondsPerBeat, this.environmentSeconds);

    if (deltaBeats < 0 || deltaBeats > 2) {
      this.droppedBalls.clear();
      for (let ballId = 0; ballId < this.balls.length; ballId += 1) {
        this.balls[ballId].rotation.set(
          ballId * 0.37,
          ballId * 0.61,
          0,
        );
      }
      this.dropTempoPlan();
      if (this.schedule) {
        // A routine's throws keep the tempo of the line they belong to; the props in the air
        // where a jump lands were thrown at it, not at the tempo playing there.
        for (const event of this.schedule.events) {
          event.secondsPerBeat = event.lineSecondsPerBeat;
        }
      }
    }

    // A rewind - Restart, or the clock wrapping round - goes back over throws that were
    // stamped with whatever competence was set when they were last ahead of the playhead.
    // They take the current setting again, so a lower skill shows from the first throws.
    if (this.schedule && beat < this.previousBeat - 0.5) {
      this.stampSkill(-Infinity);
    }
    this.previousBeat = beat;

    const previousRoot = this.juggler.group.position.clone();
    this.juggler.group.position.copy(this.walking ? walkingRoot(beat) : new THREE.Vector3());
    if (
      this.walking &&
      this.droppedBalls.size === 0 &&
      getMovementPath() === "stroll" &&
      this.cameraView !== "first-person" &&
      this.cameraView !== "drone"
    ) {
      const roamDelta = this.juggler.group.position.clone().sub(previousRoot);
      this.controls.target.add(roamDelta);
      this.camera.position.add(roamDelta);
      this.wideReturnTarget.add(roamDelta);
      if (this.frameEase) {
        this.frameEase.position.add(roamDelta);
        this.frameEase.target.add(roamDelta);
      }
    }

    if (this.schedule) {
      // Record tempo dynamically as balls are thrown
      for (const event of this.schedule.events) {
        if (beat >= event.beat && !event.secondsPerBeat) {
          event.secondsPerBeat = secondsPerBeat;
        }
      }

      const firstDropBeat = this.droppedBalls.size > 0 ? Math.min(...Array.from(this.droppedBalls.values()).map(d => d.dropBeat)) : Infinity;
      // A prop picked up off the floor is held with the others in that hand.
      const carriedLeft = [...this.pickup.carried].filter(([, hand]) => hand === "left").map(([id]) => id);
      const carriedRight = [...this.pickup.carried].filter(([, hand]) => hand === "right").map(([id]) => id);

      const activeOutgoingByHand = { left: [] as Schedule["events"], right: [] as Schedule["events"] };

      const activeIncomingByReleaseBeat = {
        left: new Map<number, Schedule["events"][number]>(),
        right: new Map<number, Schedule["events"][number]>(),
      };

      // Only the throws around now: a long routine has thousands, and this runs every frame.
      for (const event of throwsAround(this.outgoingByHand.left, beat)) {
        if (!this.droppedBalls.has(event.ballId)) {
          if (event.beat > firstDropBeat) {
            activeOutgoingByHand.left.push({ ...event, value: 2, cross: false, nextValue: 2, nextCross: false, catchBeat: Infinity });
          } else {
            activeOutgoingByHand.left.push(event);
            activeIncomingByReleaseBeat[event.destinationHand].set(event.catchBeat, event);
          }
        }
      }
      for (const event of throwsAround(this.outgoingByHand.right, beat)) {
        if (!this.droppedBalls.has(event.ballId)) {
          if (event.beat > firstDropBeat) {
            activeOutgoingByHand.right.push({ ...event, value: 2, cross: false, nextValue: 2, nextCross: false, catchBeat: Infinity });
          } else {
            activeOutgoingByHand.right.push(event);
            activeIncomingByReleaseBeat[event.destinationHand].set(event.catchBeat, event);
          }
        }
      }
      const heldBallsLeft: number[] = [];
      const heldBallsRight: number[] = [];
      for (const [ballId, events] of this.schedule.eventsByBall) {
        if (this.droppedBalls.has(ballId)) continue;
        const event = settledEvent(events, beat, firstDropBeat);

        if (event && isHoldEvent(event)) {
          if (event.sourceHand === "left") heldBallsLeft.push(ballId);
          else heldBallsRight.push(ballId);
        }
      }
      heldBallsLeft.push(...carriedLeft);
      heldBallsRight.push(...carriedRight);
      heldBallsLeft.sort((a, b) => a - b);
      heldBallsRight.sort((a, b) => a - b);

      const leftWrist = sampleHandTarget(
        "left",
        activeOutgoingByHand.left,
        activeIncomingByReleaseBeat.left,
        beat,
        secondsPerBeat,
        undefined,
        Math.max(1, heldBallsLeft.length)
      );
      const velocitySampleBeats = 0.004;
      const leftPrevious = sampleHandTarget(
        "left",
        activeOutgoingByHand.left,
        activeIncomingByReleaseBeat.left,
        beat - velocitySampleBeats,
        secondsPerBeat,
        undefined,
        Math.max(1, heldBallsLeft.length)
      );

      const rightWrist = sampleHandTarget(
        "right",
        activeOutgoingByHand.right,
        activeIncomingByReleaseBeat.right,
        beat,
        secondsPerBeat,
        undefined,
        Math.max(1, heldBallsRight.length)
      );
      const rightPrevious = sampleHandTarget(
        "right",
        activeOutgoingByHand.right,
        activeIncomingByReleaseBeat.right,
        beat - velocitySampleBeats,
        secondsPerBeat,
        undefined,
        Math.max(1, heldBallsRight.length)
      );

      const sampleSeconds = velocitySampleBeats * secondsPerBeat;
      const leftVelocity = leftWrist
        .clone()
        .sub(leftPrevious)
        .multiplyScalar(1 / sampleSeconds);
      const rightVelocity = rightWrist
        .clone()
        .sub(rightPrevious)
        .multiplyScalar(1 / sampleSeconds);
      const leftGrip = sampleHandGrip(
        activeOutgoingByHand.left,
        activeIncomingByReleaseBeat.left,
        beat,
      );
      const rightGrip = sampleHandGrip(
        activeOutgoingByHand.right,
        activeIncomingByReleaseBeat.right,
        beat,
      );
      const leftPalmTurn = sampleOneThrowPalmTurn(
        activeOutgoingByHand.left,
        beat,
      );
      const rightPalmTurn = sampleOneThrowPalmTurn(
        activeOutgoingByHand.right,
        beat,
      );

      const leftBackcrossBlend = sampleBackcrossBlend(
        activeOutgoingByHand.left,
        activeIncomingByReleaseBeat.left,
        beat,
        secondsPerBeat,
      );

      const rightBackcrossBlend = sampleBackcrossBlend(
        activeOutgoingByHand.right,
        activeIncomingByReleaseBeat.right,
        beat,
        secondsPerBeat,
      );

      const activeBallCount = this.schedule.ballCount - this.droppedBalls.size;

      let maxCurrentThrow = 3;
      for (const event of activeOutgoingByHand.left.concat(activeOutgoingByHand.right)) {
         if (event.value > 2 && event.beat > beat - 1 && event.beat < beat + 1) {
            if (event.value > maxCurrentThrow) maxCurrentThrow = event.value;
         }
      }
      const bobPhase = (1 - Math.cos(beat * Math.PI * 2)) * 0.5;
      const bodyBob = bobPhase * (0.003 + (maxCurrentThrow - 3) * 0.002);

      const leftContactOffset = this.contactOffsetForHand("left", beat);
      const rightContactOffset = this.contactOffsetForHand("right", beat);

      let bendAmount = 0;
      let pickupHinge = 0;
      this.pickupBend = 0;
      let reachTarget: THREE.Vector3 | undefined = undefined;
      let reachHand: "left" | "right" | undefined = undefined;
      let leftFootTarget: THREE.Vector3 | undefined = undefined;

      let rightFootTarget: THREE.Vector3 | undefined = undefined;

      let baseRotation = 0;

      const fetchingProps = this.droppedBalls.size > 0;
      if (fetchingProps) {
        const pickup = this.pickup;
        const up = new THREE.Vector3(0, 1, 0);
        if (this.pickupState === "playing") {
          // The juggler stays where they were when the props fell until the props settle.
          this.pickupState = "waiting_physics";
          pickup.position.copy(this.juggler.group.position);
          pickup.yaw = this.juggler.group.rotation.y;
          pickup.feet = undefined;
          pickup.carried.clear();
          pickup.settling.clear();
          this.pickupPhase = 0;
        }
        if (this.pickupState === "waiting_physics") {
          this.pickupPhase += deltaSeconds;
          // Not before the last prop is down, and every one on the floor has stopped.
          let allStopped = ![...this.schedule.eventsByBall].some(([id, events]) =>
            !this.droppedBalls.has(id) && flightInProgress(events, beat, firstDropBeat));
          for (const [id, dropped] of this.droppedBalls) {
            if (pickup.carried.has(id)) continue;
            const resting = dropped.quaternion ? isPropAtRest(this.propType, dropped as DroppedProp) : false;
            if (!resting && !(this.pickupPhase > 3 && dropped.velocity.lengthSq() < 0.05)) allStopped = false;
          }
          if (allStopped) {
            this.pickupState = "looking";
            this.pickupPhase = 0;
          }
        }
        if (this.pickupState === "looking") {
          // A moment to see where they went, then off to fetch them, nearest first.
          this.pickupPhase += deltaSeconds;
          if (this.pickupPhase >= 0.6) {
            // Reached for where the hand closes on it: a club's handle, the middle of anything else.
            const grabPoints = new Map([...this.droppedBalls].filter(([id]) => !pickup.carried.has(id)).map(([id, dropped]) => [id, {
              position: this.propType === "club" && dropped.quaternion
                ? dropped.position.clone().add(new THREE.Vector3(0, CLUB_GRIP_Y, 0).applyQuaternion(dropped.quaternion))
                : dropped.position.clone(),
            }]));
            pickup.route = planPickupRoute(pickup.position, grabPoints, this.jugglerRoot);
            pickup.leg = 0;
            pickup.from.copy(pickup.position);
            pickup.travelled = 0;
            // With everything saved there is nothing to fetch.
            this.pickupState = pickup.route[0].ballId === undefined ? "walk_back" : "walk_to_prop";
          }
        }
        let targetYaw = pickup.yaw;
        const stop = pickup.route[pickup.leg];
        let walkDirection: THREE.Vector3 | undefined;
        if ((this.pickupState === "walk_to_prop" || this.pickupState === "walk_back") && stop) {
          const legLength = pickup.from.distanceTo(stop.stand);
          // An easy stroll that picks up from a standstill and slows into each stop.
          const ease = Math.min(1, 0.3 + pickup.travelled / 0.5, 0.3 + (legLength - pickup.travelled) / 0.5);
          pickup.travelled = Math.min(legLength, pickup.travelled + PICKUP_WALK_SPEED * ease * deltaSeconds);
          pickup.position.lerpVectors(pickup.from, stop.stand, legLength > 1e-6 ? pickup.travelled / legLength : 1);
          if (legLength > 0.05) {
            walkDirection = stop.stand.clone().sub(pickup.from).setY(0).normalize();
            targetYaw = Math.atan2(walkDirection.x, walkDirection.z);
          }
          if (pickup.travelled >= legLength - 1e-6) {
            if (this.pickupState === "walk_to_prop") {
              this.pickupState = "bend_for_prop";
              pickup.bendTime = 0;
            } else {
              this.pickupState = "delay_before_resume";
              this.pickupPhase = 0;
            }
          }
        }
        if (this.pickupState === "bend_for_prop" && stop?.prop) {
          // Face the prop, bend down to it, close the hand on it and straighten up.
          const toProp = stop.prop.clone().sub(pickup.position).setY(0);
          const handSide = new THREE.Vector3(Math.cos(pickup.yaw), 0, -Math.sin(pickup.yaw)).multiplyScalar(stop.hand === "left" ? 0.2 : -0.2);
          toProp.sub(handSide);
          if (toProp.lengthSq() > 1e-4) targetYaw = Math.atan2(toProp.x, toProp.z);
          pickup.bendTime += deltaSeconds;
          const t = Math.min(1, pickup.bendTime / PICKUP_BEND_SECONDS);
          // Down quickly, a moment at the bottom to take it, and up again.
          const dip = Math.sin(Math.PI * Math.min(1, t * 1.15 - 0.075 > 0 ? t * 1.15 - 0.075 : 0)) ** 0.7;
          pickupHinge = dip;
          this.pickupBend = dip;
          const restWrist = (stop.hand === "left" ? leftWrist : rightWrist).clone();
          const propLocal = stop.prop.clone().sub(pickup.position).applyAxisAngle(up, -pickup.yaw);
          propLocal.y += 0.03;
          reachTarget = pickup.position.clone().add(restWrist.lerp(propLocal, Math.min(1, dip * 1.4)));
          reachHand = stop.hand;
          if (t >= 0.5 && stop.ballId !== undefined) pickup.carried.set(stop.ballId, stop.hand);
          if (t >= 1) {
            pickup.leg += 1;
            pickup.from.copy(pickup.position);
            pickup.travelled = 0;
            this.pickupState = pickup.route[pickup.leg]?.ballId === undefined ? "walk_back" : "walk_to_prop";
          }
        }
        if (this.pickupState === "delay_before_resume") {
          // Back on the spot, turned to the front, and a breath before the routine starts again.
          targetYaw = this.jugglerRotation;
          this.pickupPhase += deltaSeconds;
          if (this.pickupPhase >= 0.8) {
            this.droppedBalls.clear();
            pickup.carried.clear();
            pickup.settling.clear();
            this.pickupState = "complete";
            // The restart lays the props out in the hands its own way; they ease there from
            // where they are rather than jumping.
            this.resumeEase = {
              elapsed: 0,
              from: this.balls.map(ball => ({ position: ball.position.clone(), quaternion: ball.quaternion.clone() })),
            };
            this.onPickupComplete?.();
          }
        }
        // Turn towards where the body is going, not snap to it.
        const turn = Math.atan2(Math.sin(targetYaw - pickup.yaw), Math.cos(targetYaw - pickup.yaw));
        pickup.yaw += turn * (1 - Math.exp(-deltaSeconds * 7));

        // The feet: stepping along the leg while walking, side by side under the hips otherwise.
        const facingSide = new THREE.Vector3(Math.cos(pickup.yaw), 0, -Math.sin(pickup.yaw));
        const facingForward = new THREE.Vector3(Math.sin(pickup.yaw), 0, Math.cos(pickup.yaw));
        const footTargets = ([1, -1] as const).map(side => {
          if (walkDirection && stop) {
            const legLength = pickup.from.distanceTo(stop.stand);
            const sideways = new THREE.Vector3(walkDirection.z, 0, -walkDirection.x);
            const step = pickupFootStep(pickup.travelled, side > 0 ? 0 : 0.5, legLength);
            return pickup.from.clone().addScaledVector(walkDirection, step.along)
              .addScaledVector(sideways, side * 0.1625).setY(step.lift);
          }
          return pickup.position.clone().addScaledVector(facingSide, side * 0.1625).addScaledVector(facingForward, -0.025).setY(0);
        });
        if (!pickup.feet) pickup.feet = [footTargets[0].clone(), footTargets[1].clone()];
        const follow = 1 - Math.exp(-deltaSeconds * 30);
        pickup.feet[0].lerp(footTargets[0], follow);
        pickup.feet[1].lerp(footTargets[1], follow);
        leftFootTarget = pickup.feet[0].clone();
        rightFootTarget = pickup.feet[1].clone();

        this.juggler.group.position.copy(pickup.position);
        baseRotation = this.jugglerRotation;
      } else {
        if (this.walking) {
          this.juggler.group.position.copy(walkingRoot(beat));
        } else {
          this.juggler.group.position.set(0, 0, 0);
        }
        baseRotation = 0;
      }

      const pirouette = sampleScheduledPirouette(
        this.droppedBalls.size === 0 ? this.schedule : undefined,
        beat,
      );

      // The juggler keeps the facing left by every completed 180, so the hands and
      // the props they meet turn into the new frame together.
      this.currentFacing = this.schedule ? sampleScheduledFacing(this.schedule, beat) : 0;
      this.facingAfterTurn = this.schedule ? scheduledFacingAfterTurn(this.schedule, beat) : 0;

      // Fetching dropped props, the body faces where it walks, whatever the routine's facing.
      this.juggler.group.rotation.y = fetchingProps ? this.pickup.yaw : baseRotation + this.currentFacing;

      if (pirouette.feet > 0) {
        // A walking juggler has stopped on the path for the turn, and spins there.
        const standing = this.walking && this.pickupState === "playing" ? walkingRoot(beat) : new THREE.Vector3();
        this.juggler.group.position.copy(pirouette.offset).add(standing);
        leftWrist.lerp(new THREE.Vector3(0.12, 1.14, 0.19), pirouette.tuck);
        rightWrist.lerp(new THREE.Vector3(-0.12, 1.14, 0.19), pirouette.tuck);
        leftVelocity.multiplyScalar(1 - pirouette.tuck);
        rightVelocity.multiplyScalar(1 - pirouette.tuck);
        rightFootTarget = new THREE.Vector3(-0.1625 * (1 - pirouette.feet), 0, -0.025).add(standing);
        bendAmount += pirouette.push * 0.08;
        leftFootTarget = new THREE.Vector3(0.1625 - pirouette.feet * 0.09,
          0.045 * pirouette.tuck, -0.025)
          .applyAxisAngle(new THREE.Vector3(0, 1, 0), pirouette.angle).add(pirouette.offset).add(standing);
        if (this.walking && this.pickupState === "playing") {
          // Ease from where the walk left each foot into the turn's stance.
          rightFootTarget.lerpVectors(walkingFoot(beat, -1), rightFootTarget, pirouette.feet);
          leftFootTarget.lerpVectors(walkingFoot(beat, 1), leftFootTarget, pirouette.feet);
        }
      }

      this.juggler.hipDrop = this.walking && this.pickupState === "playing" ? walkingHipDrop(beat) : 0;
      this.juggler.update(
        leftWrist,
        rightWrist,
        leftVelocity,
        rightVelocity,
        leftGrip,
        rightGrip,
        leftPalmTurn,
        rightPalmTurn,
        beat,
        activeBallCount,
        bodyBob,
        0,
        leftContactOffset,
        rightContactOffset,
        this.walking && this.pickupState === "playing",
        leftFootTarget,
        rightFootTarget,
        bendAmount,
        reachTarget,
        reachHand,
        pirouette.tuck,

        leftBackcrossBlend,

        rightBackcrossBlend,
        // A pirouette tucks both hands in to the chest, so it lowers the overhead
        // pose with the same weight it pulls the hands in by.
        sampleOverheadBlend(activeOutgoingByHand.left, activeIncomingByReleaseBeat.left, beat) * (1 - pirouette.tuck),
        sampleOverheadBlend(activeOutgoingByHand.right, activeIncomingByReleaseBeat.right, beat) * (1 - pirouette.tuck),
        // A shoulder throw swings the arm back past the hip; a pirouette tucks it in instead.
        sampleShoulderBlend(activeOutgoingByHand.left, activeIncomingByReleaseBeat.left, beat) * (1 - pirouette.tuck),
        sampleShoulderBlend(activeOutgoingByHand.right, activeIncomingByReleaseBeat.right, beat) * (1 - pirouette.tuck),
        // An overhead club is drawn back behind the head before each throw, like an axe.
        sampleOverheadWindup(activeOutgoingByHand.left, activeIncomingByReleaseBeat.left, beat) * (1 - pirouette.tuck),
        sampleOverheadWindup(activeOutgoingByHand.right, activeIncomingByReleaseBeat.right, beat) * (1 - pirouette.tuck),
        // A club backcross is whipped up in the fingers to leave the hand standing up.
        sampleClubBackcrossWhip(activeOutgoingByHand.left, activeIncomingByReleaseBeat.left, beat),
        sampleClubBackcrossWhip(activeOutgoingByHand.right, activeIncomingByReleaseBeat.right, beat),
        // Stooping to pick up a dropped prop, or wide athletic stance for Albert / Trebla.
        Math.max(
          pickupHinge,
          sampleLegStanceBlend(activeOutgoingByHand.left, activeOutgoingByHand.right, beat).hinge * (1 - pirouette.tuck),
        ),
        // Mills Mess crossed-over arm elbow clearance and subtle 6-beat torso sway.
        sampleMillsMessOverBlend(activeOutgoingByHand.left, activeIncomingByReleaseBeat.left, beat, "left") * (1 - pirouette.tuck),
        sampleMillsMessOverBlend(activeOutgoingByHand.right, activeIncomingByReleaseBeat.right, beat, "right") * (1 - pirouette.tuck),
        sampleMillsMessSway(activeOutgoingByHand.left, activeOutgoingByHand.right, beat) * (1 - pirouette.tuck),
        // Wide athletic stance and low-elbow clearance for between-the-legs throws (Albert / Trebla).
        sampleLegStanceBlend(activeOutgoingByHand.left, activeOutgoingByHand.right, beat).wide * (1 - pirouette.tuck),
        sampleBetweenLegsBlend(activeOutgoingByHand.left, activeIncomingByReleaseBeat.left, beat) * (1 - pirouette.tuck),
        sampleBetweenLegsBlend(activeOutgoingByHand.right, activeIncomingByReleaseBeat.right, beat) * (1 - pirouette.tuck),
        // Keep the lower Mills Mess elbow tucked beside the ribs while the crossing arm rides over it.
        sampleMillsMessUnderBlend(activeOutgoingByHand.left, activeIncomingByReleaseBeat.left, beat, "left") * (1 - pirouette.tuck),
        sampleMillsMessUnderBlend(activeOutgoingByHand.right, activeIncomingByReleaseBeat.right, beat, "right") * (1 - pirouette.tuck),
        // A Trebla's low squat, and each club tipped forward under the crotch before it leaves.
        sampleLegStanceBlend(activeOutgoingByHand.left, activeOutgoingByHand.right, beat).squat * (1 - pirouette.tuck),
        sampleTreblaAimBlend(activeOutgoingByHand.left, activeIncomingByReleaseBeat.left, beat) * (1 - pirouette.tuck),
        sampleTreblaAimBlend(activeOutgoingByHand.right, activeIncomingByReleaseBeat.right, beat) * (1 - pirouette.tuck),
        // Below 95 % skill the body goes after a wide throw as well as the arm.
        wobbleLean(throwsBetween(this.schedule.events, beat - LONGEST_FLIGHT_BEATS, beat), beat, firstDropBeat),
      );

      for (const [ballId, events] of this.schedule.eventsByBall) {
        if (this.droppedBalls.has(ballId)) continue;

        const ball = this.balls[ballId];
        const trajectoryLine = this.trajectoryLines[ballId];
        const event = settledEvent(events, beat, firstDropBeat);

        ball.visible = event !== undefined;
        const numberLabel = ball.getObjectByName("prop-number");
        if (event && numberLabel instanceof THREE.Sprite) {
          updatePropNumberLabel(numberLabel, event.value, this.labelColours.get(event.value));
          // A held 2 is not a throw, and its number would only cover the hand.
          numberLabel.visible = this.labelsVisible && !isHoldEvent(event);
        }
        trajectoryLine.visible =
          this.pathsVisible && event !== undefined && !isHoldEvent(event);
        if (event) {
          if (isHoldEvent(event)) {
            const heldIds = event.sourceHand === "left" ? heldBallsLeft : heldBallsRight;
            const heldOffset = firstDropBeat !== Infinity
              ? heldBallOffsets(heldIds.length)[heldIds.indexOf(ballId)]
              : event.catchBeat === Infinity
                ? this.terminalHeldOffsets.get(ballId)
                : this.initialHeldOffsets.get(ballId);
            this.juggler.getBallPositionInHand(
              event.sourceHand,
              heldOffset,
              ball.position,
            );
            ball.position.applyQuaternion(this.juggler.group.quaternion).add(this.juggler.group.position);
            if (this.propType === "club") {
              const heldQuat = this.juggler.getPropQuaternionInHand(event.sourceHand);
              ball.quaternion.multiplyQuaternions(this.juggler.group.quaternion, heldQuat);
              recordHeldClub(ball, beat);
              ball.userData.clubFlightPlaneNormal = undefined;
              ball.userData.clubCatchQuaternion = undefined;
              ball.userData.releaseHandoff = { position: ball.position.clone(), beat };
            } else if (this.propType === "ring") {
              ball.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
            }
          } else {
            const arr = event.destinationHand === "left" ? heldBallsLeft : heldBallsRight;
            const finalOffset = isNextHoldEvent(event)
              ? this.terminalHeldOffsets.get(ballId)
              : undefined;
            const contactBeat =
              throwContactBeat(event);
            if (beat >= contactBeat) {
              // Once contact occurs, use the rendered hand transform directly.
              // The ball has no independent translation or rotation in-hand.
              this.juggler.getBallPositionInHand(
                event.destinationHand,
                finalOffset,
                ball.position,
              );
              ball.position.applyQuaternion(this.juggler.group.quaternion).add(this.juggler.group.position);
              // Track hand rotation during carry so clubs/rings don't freeze orientation
              if (this.propType === "club") {
                const carryQuat = this.juggler.getPropQuaternionInHand(event.destinationHand);

                const gripping = new THREE.Quaternion().multiplyQuaternions(this.juggler.group.quaternion, carryQuat);

                // The club lands exactly where its spin left it and the hand then
                // absorbs it, so the flight stays a clean spin. Snapping straight
                // to the grip at contact was what looked like an inverted catch.
                const arriving = ball.userData.clubCatchEvent === event
                  ? ball.userData.clubCatchQuaternion as THREE.Quaternion | undefined
                  : undefined;

                const settle = arriving
                  ? THREE.MathUtils.smoothstep(beat - contactBeat, 0, 0.25)
                  : 1;

                if (settle >= 1) ball.quaternion.copy(gripping);

                else {
                  ball.quaternion.copy(arriving!).slerp(gripping, settle);
                  // It turns into the grip about its handle, which stays in the palm. Turned
                  // about its centre instead, the handle swung out of the hand and the hand
                  // passed through the club for a few frames after every catch.
                  const handle = new THREE.Vector3(0, CLUB_GRIP_Y, 0);
                  ball.position
                    .add(handle.clone().applyQuaternion(gripping))
                    .sub(handle.applyQuaternion(ball.quaternion));
                }

                recordHeldClub(ball, beat);

                ball.userData.clubFlightPlaneNormal = undefined;
                ball.userData.releaseHandoff = { position: ball.position.clone(), beat };
              } else if (this.propType === "ring") {
                ball.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
              }
            } else {
              sampleWorldThrow(event, beat, secondsPerBeat, this.walking, ball.position, Math.max(1, arr.length));

              // A body throw's club eases from the hand onto its arc. That ease starts from where the
              // club last was in the hand, not from the hand's path, which the arm's solve leaves a
              // hand's width away: starting from the path, the club jumped as it was let go.
              const handoff = ball.userData.releaseHandoff as { position: THREE.Vector3; beat: number } | undefined;
              const launchSeconds = this.propType === "club" ? launchEaseSeconds(event) : 0;
              if (handoff && launchSeconds > 0) {
                const releaseBeat = throwReleaseBeat(event);
                const launched = (beat - releaseBeat) * secondsPerBeat;
                if (launched < launchSeconds && handoff.beat <= releaseBeat && handoff.beat > releaseBeat - 0.25) {
                  const start = sampleWorldThrow(event, releaseBeat, secondsPerBeat, this.walking, new THREE.Vector3(), Math.max(1, arr.length));
                  ball.position.addScaledVector(handoff.position.clone().sub(start), (1 - Math.max(0, launched) / launchSeconds) ** 2);
                }
              }

              // Flight rotation logic

              const flightDuration = throwContactBeat(event) - throwReleaseBeat(event);
              const t = flightProgress(event, beat);
              if (this.propType === "club") {
                let releaseQuat = ball.userData.clubReleaseQuaternion as THREE.Quaternion | undefined;
                if (!releaseQuat) {
                  // If scrubbing directly into mid-flight, approximate the throwing orientation
                  // since we cannot easily run the full IK solver backwards in time for a single prop.
                  // A standard cascade throw leans slightly inward and forward.
                  const inward = event.sourceHand === "right" ? 0.3 : -0.3;
                  const euler = new THREE.Euler(-0.2, inward, inward);
                  releaseQuat = new THREE.Quaternion().setFromEuler(euler);

                  // Apply body rotation at the exact time of release
                  const schedule = this.droppedBalls.size === 0 ? this.schedule : undefined;
                  const rAngle = sampleScheduledFacing(schedule, throwReleaseBeat(event));
                  const rTurnQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rAngle);
                  releaseQuat.premultiply(rTurnQuat);

                  ball.userData.clubReleaseQuaternion = releaseQuat.clone();
                }
                if (event.landingError && ball.userData.clubLetGo !== event) {
                  ball.userData.clubLetGo = event;
                  releaseQuat = turnedAtRelease(ball, releaseQuat, throwReleaseBeat(event));
                  ball.userData.clubReleaseQuaternion = releaseQuat.clone();
                }
                const turns = clubFlightTurns(event.value, event.style, event.patternBallCount, event.spin);
                let planeNormal = ball.userData.clubFlightPlaneNormal as THREE.Vector3 | undefined;
                if (!planeNormal) {
                  planeNormal = this.clubFlightNormalFor(event);
                  ball.userData.clubFlightPlaneNormal = planeNormal.clone();
                }

                // The catch orientation belongs to this one throw. Kept from the club's
                // previous flight, every catch aimed for the first one's orientation,
                // even the other hand's, and the hand twisted the club round after it.
                let catchQuat = ball.userData.clubCatchEvent === event
                  ? ball.userData.clubCatchQuaternion as THREE.Quaternion | undefined
                  : undefined;

                const albertSpin = event.value >= 3 && event.style === "albert";
                if (!catchQuat) {
                  const schedule = this.droppedBalls.size === 0 ? this.schedule : undefined;
                  const releaseAngle = sampleScheduledFacing(schedule, throwReleaseBeat(event));
                  const catchAngle = sampleScheduledFacing(schedule, throwContactBeat(event));

                  // Derive catch orientation purely from release orientation + body turn.
                  // This prevents wild twisting caused by random IK hand postures mid-flight.

                  const crossingBackcross = event.value >= 3 && event.style === "backcross" &&
                    event.sourceHand !== event.destinationHand;

                  if (crossingBackcross) {
                    // Backcrosses release from behind the back but are caught in the front.
                    // Instead of incorrectly forcing the flight to target the behind-the-back releaseQuat
                    // (which causes a violent 180-degree slerp snap at the end of the flight),
                    // we target the actual front resting state. We force the correction positive so
                    // it consistently adds a half-spin (e.g. 2.5 spins) rather than randomly subtracting it (1.5 spins).
                    catchQuat = event.destinationHand === "right"
                      ? new THREE.Quaternion(0.060, -0.375, -0.200, 0.903)
                      : new THREE.Quaternion(0.060, 0.375, 0.200, 0.903);
                    catchQuat.normalize();
                    catchQuat = sampleClubFlightOrientation(releaseQuat, catchQuat, planeNormal, 1, turns, new THREE.Quaternion(), true);
                  } else if (event.style !== "backcross") {
                    catchQuat = releaseQuat.clone();
                    if (event.sourceHand !== event.destinationHand) {
                      catchQuat.set(catchQuat.x, -catchQuat.y, -catchQuat.z, catchQuat.w);
                    }
                    if (albertSpin) {
                      // An Albert leaves the bottom of the swing pointing down and back and is
                      // caught far out in front pointing forward: half a turn more in the air
                      // (forced forward below), not a flip in the hand after the catch.
                      catchQuat.premultiply(new THREE.Quaternion().setFromAxisAngle(planeNormal, Math.PI));
                    }
                  } else {
                    // Use the true IK solver resting state for standard catch to avoid snapping
                    catchQuat = event.destinationHand === "right"
                      ? new THREE.Quaternion(0.060, -0.375, -0.200, 0.903)
                      : new THREE.Quaternion(0.060, 0.375, 0.200, 0.903);
                    catchQuat.normalize();
                  }

                  const turnQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), catchAngle - releaseAngle);

                  catchQuat.premultiply(turnQuat);

                  ball.userData.clubCatchQuaternion = catchQuat.clone();
                  ball.userData.clubCatchEvent = event;
                }

                sampleClubFlightOrientation(
                  releaseQuat,
                  catchQuat,
                  planeNormal,
                  t,
                  turns,
                  ball.quaternion,
                  turnsForwardToCatch(event),
                );

                // The flight is a pure spin: nothing corrects the club's
                // orientation mid-air. The hand absorbs it after contact instead.

                // Only the flight's last moment is drawn toward the hand: 12% of a cascade
                // throw, but never more than CLUB_CONVERGE_BEATS, or a high throw caught just
                // after a turn is pulled round with the spinning body's hand for a beat or more.
                const convergeFrom = Math.max(0.88, 1 - CLUB_CONVERGE_BEATS / flightDuration);
                if (t > convergeFrom) {
                  const rawAlpha = THREE.MathUtils.clamp((t - convergeFrom) / (1 - convergeFrom), 0, 1);

                  const alpha = rawAlpha * rawAlpha * (3 - 2 * rawAlpha);
                  // Smoothly guide the club center toward the in-hand position so
                  // the handle converges to the grip rather than floating below it.
                  const inHandPos = new THREE.Vector3();
                  this.juggler.getBallPositionInHand(event.destinationHand, undefined, inHandPos);

                  inHandPos.applyQuaternion(this.juggler.group.quaternion).add(this.juggler.group.position);

                  // It is the handle that is brought into the palm, with the club still
                  // turned as its spin left it, so it meets the hand where the hand grips.
                  const handle = new THREE.Vector3(0, CLUB_GRIP_Y, 0);
                  const gripPoint = handle.clone()
                    .applyQuaternion(new THREE.Quaternion().multiplyQuaternions(
                      this.juggler.group.quaternion,
                      this.juggler.getPropQuaternionInHand(event.destinationHand),
                    ))
                    .add(inHandPos);
                  const flightHandle = handle.applyQuaternion(ball.quaternion);
                  ball.position.add(flightHandle).lerp(gripPoint, alpha).sub(flightHandle);
                }
              } else if (this.propType === "ring") {
                ball.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
              }
            }
          }

          if (!isBallInHand(event, beat) && this.propType !== "club" && this.propType !== "ring") {
            ball.rotation.x += deltaSeconds * 2.1;
            ball.rotation.y += deltaSeconds * 3.3;
          }
          if (trajectoryLine.visible) {
            this.updateTrajectoryLine(trajectoryLine, event, beat, secondsPerBeat);
          }
        }
      }

      // Test continuous flight sweeps, including contacts between rendered frames.
      // Held balls never trigger a failure. At a low skill a catch can also simply be missed
      // (see drops.ts and skill.ts): the prop pops off the hand and falls.
      if (deltaBeats > 0 && deltaBeats <= 2 && this.droppedBalls.size === 0) {
        const collision = findFlightCollision(this.schedule, beat - deltaBeats, beat,
          secondsPerBeat, this.walking);
        // A stray club or ring clips others by its real length and width.
        const clash = this.propType === "ball" ? undefined : findShapeCollision(this.schedule, beat - deltaBeats, beat,
          secondsPerBeat, this.walking, this.propType, (event, at) => this.flightOrientation(event, at));
        if (clash && !(collision && collision.beat <= clash.beat)) {
          for (const { ballId, ...prop } of clash.props) {
            this.droppedBalls.set(ballId, { ...prop, dropBeat: clash.beat, knocked: true });
          }
          this.onCollision?.(clash.props[0].ballId, clash.props[1].ballId);
        } else if (collision) {
          for (const [id, position, velocity] of [
            [collision.ballA, collision.positionA, collision.velocityA],
            [collision.ballB, collision.positionB, collision.velocityB],
          ] as const) {
            const prop = { position, velocity, dropBeat: collision.beat, knocked: true };
            this.droppedBalls.set(id, { ...prop, ...scatterKnocked(this.propType, id, prop, this.attempt) });
          }

          this.onCollision?.(collision.ballA, collision.ballB);
        } else {
          const missed = this.findMissedCatch(beat - deltaBeats, beat);
          if (missed) {
            const incoming = eventVelocity(missed, secondsPerBeat, true);
            // It glances off the palm: up a little, on with some of its way, and off to one side.
            const side = missed.destinationHand === "left" ? 1 : -1;
            // One that lands past the fingertips just carries on down.
            const velocity = catchMissDistance(missed, secondsPerBeat) > 0.05
              ? ballEventVelocity(missed, secondsPerBeat, true)
              : new THREE.Vector3(incoming.x * 0.35 + side * 0.9, 1.3, incoming.z * 0.35 + 0.6);
            this.droppedBalls.set(missed.ballId, {
              position: this.balls[missed.ballId].position.clone(),
              velocity,
              dropBeat: throwContactBeat(missed),
              angularVelocity: new THREE.Vector3(velocity.z, 0, -velocity.x).multiplyScalar(6),
            });
            this.onDrop?.(missed.ballId);
          }
        }
      }

      // Physics for dropped balls
      const fallingFrom = new Map([...this.droppedBalls].map(([id, dropped]) => [id, dropped.position.clone()]));
      for (const [ballId, dropped] of this.droppedBalls) {
        const ball = this.balls[ballId];
        ball.visible = true;

        this.trajectoryLines[ballId].visible = false;

        const carriedIn = this.pickup.carried.get(ballId);
        if (carriedIn) {
          // Held with the others in that hand, and the right way round, easing there from how it
          // lay on the floor over a moment rather than jumping.
          const heldIds = carriedIn === "left" ? heldBallsLeft : heldBallsRight;
          const offset = heldBallOffsets(heldIds.length)[heldIds.indexOf(ballId)];
          const target = this.juggler.getBallPositionInHand(carriedIn, offset, new THREE.Vector3())
            .applyQuaternion(this.juggler.group.quaternion).add(this.juggler.group.position);
          const turn = this.propType === "club"
            ? this.juggler.group.quaternion.clone().multiply(this.juggler.getPropQuaternionInHand(carriedIn))
            : this.propType === "ring"
              ? this.juggler.group.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2))
              : ball.quaternion.clone();
          let settle = this.pickup.settling.get(ballId);
          if (!settle) {
            settle = { position: ball.position.clone(), quaternion: ball.quaternion.clone(), t: 0 };
            this.pickup.settling.set(ballId, settle);
          }
          settle.t = Math.min(1, settle.t + deltaSeconds * 4);
          const ease = settle.t * settle.t * (3 - 2 * settle.t);
          ball.position.lerpVectors(settle.position, target, ease);
          ball.quaternion.slerpQuaternions(settle.quaternion, turn, ease);
          continue;
        }
        // Falling, landing and coming to rest as its kind does (see dropPhysics.ts).
        dropped.quaternion ??= ball.quaternion.clone();
        const elapsed = Math.max(0, Math.min(deltaSeconds, (beat - dropped.dropBeat) * secondsPerBeat));
        const steps = Math.max(1, Math.ceil(elapsed / (1 / 120)));
        const dt = elapsed / steps;
        for (let step = 0; step < steps; step++) stepDroppedProp(this.propType, dropped as DroppedProp, dt);
        ball.position.copy(dropped.position);
        ball.quaternion.copy(dropped.quaternion);
      }
      if (this.droppedBalls.size > 0 && deltaBeats > 0 && deltaBeats <= 2 &&
        (this.pickupState === "playing" || this.pickupState === "waiting_physics")) {
        this.followSpill(beat - deltaBeats, beat, secondsPerBeat, fallingFrom);
      }

      if (this.resumeEase) {
        // Timed by the frames, not the clock on the wall, so an export eases as playback does.
        this.resumeEase.elapsed += Math.max(0, deltaSeconds);
        const t = Math.min(1, this.resumeEase.elapsed / 0.35);
        const ease = t * t * (3 - 2 * t);
        this.resumeEase.from.forEach((from, ballId) => {
          const ball = this.balls[ballId];
          if (!ball) return;
          ball.position.lerpVectors(from.position, ball.position, ease);
          ball.quaternion.slerpQuaternions(from.quaternion, ball.quaternion.clone(), ease);
        });
        if (t >= 1) this.resumeEase = undefined;
      }

      if (this.onCatchCountChange) {
        let totalCatches = 0;
        // After a drop only what is already in the air is still caught.
        const firstDrop = Math.min(Infinity, ...[...this.droppedBalls.values()].map(dropped => dropped.dropBeat));
        for (const [ballId, events] of this.schedule.eventsByBall) {
          const dropBeat = this.droppedBalls.get(ballId)?.dropBeat ?? Infinity;
          for (const event of events) {
            if (event.beat >= 0 && event.beat <= firstDrop && event.catchBeat <= beat && event.catchBeat <= dropBeat && !isHoldEvent(event)) {
              totalCatches++;
            }
          }
        }
        if (totalCatches !== this.lastCatchCount) {
          this.lastCatchCount = totalCatches;
          this.onCatchCountChange(totalCatches);
        }
      }
    }

    const gaze = new THREE.Vector3();
    let gazeWeight = 0;
    for (const ball of this.balls) {
      if (!ball.visible || ball.position.y < 1.3) continue;
      const weight = Math.max(0.01, ball.position.y - 1.2) ** 2;
      gaze.addScaledVector(ball.position, weight);
      gazeWeight += weight;
    }
    if (gazeWeight > 0) gaze.divideScalar(gazeWeight).sub(this.juggler.group.position)
      .applyQuaternion(this.juggler.group.quaternion.clone().invert());

    else gaze.set(0, 1.65, 1.5);

    // Fetching dropped props, the juggler looks at the one they are going for.
    const fetching = this.droppedBalls.size > 0 ? this.pickupLookTarget() : undefined;
    if (fetching) {
      gaze.copy(fetching).sub(this.juggler.group.position).applyQuaternion(this.juggler.group.quaternion.clone().invert());
    }
    this.juggler.setGaze(gaze, beat, Math.min(Math.max(deltaSeconds, 0), 0.1));

    if (this.cameraView === "first-person") {
      const viewJuggler = this.imported?.viewer ?? this.juggler;
      const pose = viewJuggler.getFirstPersonCameraPoseInBodySpace();
      // Bent over a prop on the floor, the eyes sit forward of the collar, clear of the body.
      pose.position.z += 0.25 * this.pickupBend;
      if (!this.povCameraInitialized) {
        const apex = this.getPovApexTarget();
        // Straight ahead of the body, however far to one side the throws peak.
        const ahead = Math.max(0.12, Math.hypot(apex.x - pose.position.x, apex.z - pose.position.z));
        apex.set(pose.position.x, apex.y, pose.position.z + ahead);
        defaultPovForward(
          pose.position,
          apex,
          this.camera.fov,
          0.4,
          this.povBaseForward,
        );
        this.povBaseUp.set(0, 1, 0);
      }
      // Fetching a dropped prop, the eyes look ahead and down, further down with the bend.
      const lookingDown = this.isFetching() &&
        (this.pickupState === "looking" || this.pickupState === "walk_to_prop" || this.pickupState === "bend_for_prop" || this.pickupState === "walk_back");
      const down = THREE.MathUtils.degToRad(25 + 55 * this.pickupBend);
      const forward = applyViewPan(
        lookingDown ? new THREE.Vector3(0, -Math.sin(down), Math.cos(down)) : this.povBaseForward,
        this.povBaseUp,
        this.povYaw,
        this.povPitch,
      );

      // The frame's own time rather than the wall clock: the same beats give the same eye
      // position, so a POV pass repeats and a slow frame cannot make the view lurch.
      const frameSeconds = THREE.MathUtils.clamp(deltaSeconds, 0, 0.05);

      // Paused, the beat stands still and so would the smoother: a drag set the pan but
      // never reached the view. The look follows the wall clock then instead. A pass always
      // advances the beat, so its frames still repeat exactly.

      const wallNow = performance.now();
      const lookSeconds = deltaSeconds > 0
        ? frameSeconds
        : THREE.MathUtils.clamp((wallNow - this.povWallTime) / 1000, 0, 0.05);
      this.povWallTime = wallNow;
      if (!this.povCameraInitialized) {
        this.povSmoothedPosition.copy(pose.position);
        this.povSmoothedForward.copy(forward);
        this.povSmoothedUp.copy(this.povBaseUp);
        this.povCameraInitialized = true;
      } else {
        this.povSmoothedPosition.lerp(
          pose.position,
          // Keeping up with a bend to the floor, or the body would swing into view.
          dampingAlpha(frameSeconds, this.pickupBend > 0 ? 14 : 4),
        );
        this.povSmoothedForward
          .lerp(forward, dampingAlpha(lookSeconds, this.pickupBend > 0 ? 14 : 7))
          .normalize();
        this.povSmoothedUp
          .lerp(this.povBaseUp, dampingAlpha(lookSeconds, 7))
          .normalize();
      }
      viewJuggler.group.updateWorldMatrix(true, false);
      const bodyOrientation = viewJuggler.group.getWorldQuaternion(
        new THREE.Quaternion(),
      );
      const worldPosition = viewJuggler.group.localToWorld(
        this.povSmoothedPosition.clone(),
      );
      const worldForward = this.povSmoothedForward
        .clone()
        .applyQuaternion(bodyOrientation);
      const worldUp = this.povSmoothedUp
        .clone()
        .applyQuaternion(bodyOrientation);
      this.camera.position.copy(worldPosition);
      this.camera.up.copy(worldUp);
      this.camera.lookAt(
        worldPosition.clone().add(worldForward),
      );
    } else if (this.cameraView === "drone") {
      this.updateDroneCamera(beat, secondsPerBeat, deltaSeconds);
    } else {
      this.followFetch();
      if (deltaSeconds > 0) this.easeFromFetch = false;
      if (this.frameEase && !this.wideAutoZooming) {
        // Dolly towards the framing a routine section asked for, then hand the
        // camera back so the user keeps control. While a turn is driving the wide
        // camera this waits, rather than being spent behind its back.
        stepOrbitFrameEase(
          this.camera.position,
          this.controls.target,
          this.frameEase.position,
          this.frameEase.target,
          dampingAlpha(deltaSeconds, 5),
        );
        this.camera.lookAt(this.controls.target);
        this.frameEase.remaining -= deltaSeconds;
        if (this.frameEase.remaining <= 0 || this.camera.position.distanceTo(this.frameEase.position) < 0.02) {
          this.camera.position.copy(this.frameEase.position);
          this.controls.target.copy(this.frameEase.target);
          this.camera.lookAt(this.frameEase.target);
          this.frameEase = undefined;
        }
      }
      if (this.usesWideTurnCamera()) {
        this.updateWideTurnCamera(beat, secondsPerBeat, deltaBeats > 0 && deltaBeats <= 2 ? deltaSeconds : Infinity);
      }
      this.followRoutineZoom(deltaBeats <= 0 || deltaBeats > 2);
      this.controls.update();
      // A location with uneven ground (the lawn) keeps the camera above it, so a low orbit
      // or a wide shot never dips under the landscape and sees it from below.
      const groundAt = this.environmentGroup?.userData.groundHeightAt as ((x: number, z: number) => number) | undefined;
      if (groundAt) {
        const floor = groundAt(this.camera.position.x, this.camera.position.z) + 0.3;
        if (this.camera.position.y < floor) {
          this.camera.position.y = floor;
          this.camera.lookAt(this.controls.target);
        }
      }
      // A held frame is put back after the controls have had their say, so a wheel or a drag
      // that is still settling cannot carry on into the frames of a pass.
      if (this.heldViewFrame) {
        this.camera.position.copy(this.heldViewFrame.position);
        this.controls.target.copy(this.heldViewFrame.target);
        this.camera.lookAt(this.heldViewFrame.target);
      }
    }

    // The location's own sounds (the gym's other jugglers), placed against this frame's camera.
    const heard = this.environmentGroup?.userData.takeSounds?.() as LocationSound[] | undefined;
    this.backgroundSounds = [];
    if (heard && heard.length > 0) {
      this.camera.updateMatrixWorld();
      const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
      for (const sound of heard) {
        const placed = placeSound(sound.position.clone().sub(this.camera.position), right);
        this.backgroundSounds.push({ kind: sound.kind, intensity: sound.intensity, ...placed });
      }
    }

    // Walls the camera has pulled back through stop drawing their columns (the gym's cutaway).
    updateCutaways(this.environmentGroup, this.camera.position);
    // Scale the near plane with zoom distance so distant city surfaces do not z-fight
    // when zoomed out, while keeping first-person POV at 5 cm for props near the eyes.
    const desiredNear = cameraNearForDistance(
      this.camera.position.distanceTo(this.controls.target),
      this.cameraView === "first-person",
    );
    let projectionChanged = false;
    if (Math.abs(this.camera.near - desiredNear) / this.camera.near > 0.05) {
      this.camera.near = desiredNear;
      projectionChanged = true;
    }
    // In the rooftop city view, push the dusk fog back as the camera zooms out so the
    // skyline stays clear instead of disappearing into haze when viewing from afar.
    if (this.location === "rooftop" && this.scene.fog instanceof THREE.Fog && this.baseFog) {
      const pullBack = Math.max(0, this.camera.position.length() - 15);
      this.scene.fog.near = this.baseFog.near + pullBack;
      this.scene.fog.far = this.baseFog.far + pullBack;
      if (this.camera.far < this.scene.fog.far + 30) {
        this.camera.far = this.scene.fog.far + 30;
        projectionChanged = true;
      }
    }
    if (projectionChanged) this.camera.updateProjectionMatrix();
    this.drawFrame();
  }

  /**
   * Whether the live stage draws the ambient occlusion. It is most of a phone's frame (an A52s
   * draws the squash court at 7.5 fps with it and 60 without), so phones leave it to exports,
   * which step frame by frame and can afford it. Exports always draw it.
   */
  private liveAmbientOcclusion = true;

  /**
   * On phones/tablets, live playback uses a 1024 px shadow map updated every second frame
   * (30 Hz) to cut GPU fill and CPU draw-call heat while keeping 60 fps. Exports always
   * use full shadow resolution on every frame.
   */
  private liveMobileShadows = false;
  private shadowFrameCounter = 0;

  public setLiveMobileShadows(enabled: boolean): void {
    this.mirror?.setLiveMobileShadows(enabled);
    if (enabled === this.liveMobileShadows) return;
    this.liveMobileShadows = enabled;
    this.shadowFrameCounter = 0;
    this.applyShadowQuality();
  }

  /** Live render targets and broadcast cameras for the conference room's big screens (IMAG, image magnification). */
  private virtualScreenTargets?: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private virtualScreenTargetsMobile = false;
  private virtualScreenFrame = 0;
  private readonly virtualScreenRendered = new WeakSet<THREE.Mesh>();
  private readonly virtualScreenCameras: [THREE.PerspectiveCamera, THREE.PerspectiveCamera] = [
    new THREE.PerspectiveCamera(36, 16 / 9, 0.2, 60),
    new THREE.PerspectiveCamera(36, 16 / 9, 0.2, 60),
  ];
  private readonly virtualScreenFrustum = new THREE.Frustum();
  private readonly virtualScreenProjMatrix = new THREE.Matrix4();
  private readonly virtualScreenBox = new THREE.Box3();
  private readonly virtualScreenPos = new THREE.Vector3();
  private readonly virtualScreenQuat = new THREE.Quaternion();
  private readonly virtualScreenForward = new THREE.Vector3();
  private readonly virtualScreenToCam = new THREE.Vector3();
  private readonly virtualScreenJugglerPos = new THREE.Vector3();

  private ensureVirtualScreenTargets(mobileLive: boolean): [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] {
    if (this.virtualScreenTargets && this.virtualScreenTargetsMobile === mobileLive) {
      return this.virtualScreenTargets;
    }
    if (this.virtualScreenTargets) {
      for (const target of this.virtualScreenTargets) target.dispose();
    }
    const width = mobileLive ? 320 : 512;
    const height = mobileLive ? 180 : 288;
    const options: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
    };
    this.virtualScreenTargets = [
      new THREE.WebGLRenderTarget(width, height, options),
      new THREE.WebGLRenderTarget(width, height, options),
    ];
    this.virtualScreenTargetsMobile = mobileLive;
    return this.virtualScreenTargets;
  }

  /**
   * Renders the conference room's live IMAG virtual screens into compact offscreen targets.
   * Skips offscreen passes when neither screen faces or intersects the main camera, hides the
   * screen meshes during their own passes to avoid texture feedback loops, and alternates
   * one screen per frame on mobile live playback to keep 60 fps smooth.
   */
  private renderVirtualScreens(): void {
    const slots = this.environmentGroup?.userData.virtualScreens as VirtualScreenSlot[] | undefined;
    if (!slots || slots.length === 0) return;

    this.camera.updateMatrixWorld();
    this.virtualScreenProjMatrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.virtualScreenFrustum.setFromProjectionMatrix(this.virtualScreenProjMatrix);

    const visibleIndices: number[] = [];
    for (let index = 0; index < slots.length && index < 2; index++) {
      const mesh = slots[index].mesh;
      mesh.updateWorldMatrix(true, false);
      mesh.getWorldPosition(this.virtualScreenPos);
      mesh.getWorldQuaternion(this.virtualScreenQuat);
      this.virtualScreenForward.set(0, 0, 1).applyQuaternion(this.virtualScreenQuat);
      this.virtualScreenToCam.copy(this.camera.position).sub(this.virtualScreenPos).normalize();
      if (this.virtualScreenForward.dot(this.virtualScreenToCam) <= -0.15) continue;
      this.virtualScreenBox.setFromObject(mesh);
      if (!this.virtualScreenFrustum.intersectsBox(this.virtualScreenBox)) continue;
      visibleIndices.push(index);
    }
    if (visibleIndices.length === 0) return;

    const mobileLive = this.liveMobileShadows && !this.exportSize;
    const targets = this.ensureVirtualScreenTargets(mobileLive);

    // On mobile live playback, render at most one screen per frame (30 Hz each), except
    // always populate any visible screen that has never been rendered yet.
    let toRender = visibleIndices;
    if (mobileLive && visibleIndices.length > 1) {
      const unrendered = visibleIndices.filter(index => !this.virtualScreenRendered.has(slots[index].mesh));
      if (unrendered.length > 0) {
        toRender = unrendered;
      } else {
        const pick = this.virtualScreenFrame++ % visibleIndices.length;
        toRender = [visibleIndices[pick]];
      }
    }

    const viewJuggler = this.imported?.jugglers[0] ?? this.juggler;
    viewJuggler.group.updateWorldMatrix(true, false);
    viewJuggler.group.getWorldPosition(this.virtualScreenJugglerPos);

    const topY = THREE.MathUtils.clamp(this.dronePatternTop(), 2.4, 6.0);
    const centerY = Math.max(1.35, topY * 0.52);
    const spanY = Math.max(1.15, topY * 0.54);
    const distance = THREE.MathUtils.clamp(
      (spanY / Math.tan(THREE.MathUtils.degToRad(36 / 2))) * 1.18,
      3.6,
      8.2,
    );

    // Hide all screen faces during the offscreen passes to prevent WebGL feedback loops.
    for (const slot of slots) slot.mesh.visible = false;
    const prevTarget = this.renderer.getRenderTarget();
    const prevAutoReset = this.renderer.info.autoReset;
    this.renderer.info.autoReset = false;

    try {
      for (const index of toRender) {
        const slot = slots[index];
        const cam = this.virtualScreenCameras[index];
        const target = targets[index];
        if (slot.side === "left") {
          // Front-left 3/4 broadcast close-up.
          cam.position.set(
            THREE.MathUtils.clamp(this.virtualScreenJugglerPos.x - 0.42 * distance, -11.5, 11.5),
            THREE.MathUtils.clamp(centerY + 0.12 * distance, 1.2, 8.8),
            THREE.MathUtils.clamp(this.virtualScreenJugglerPos.z + 0.90 * distance, 1.8, 26.0),
          );
        } else {
          // Elevated opposite front-right 3/4 angle for visual contrast.
          cam.position.set(
            THREE.MathUtils.clamp(this.virtualScreenJugglerPos.x + 0.58 * distance, -11.5, 11.5),
            THREE.MathUtils.clamp(centerY + 0.42 * distance, 1.8, 8.8),
            THREE.MathUtils.clamp(this.virtualScreenJugglerPos.z + 0.72 * distance, 1.8, 26.0),
          );
        }
        cam.lookAt(this.virtualScreenJugglerPos.x, centerY, this.virtualScreenJugglerPos.z);
        cam.updateMatrixWorld();

        this.renderer.setRenderTarget(target);
        this.renderer.render(this.scene, cam);
        this.virtualScreenRendered.add(slot.mesh);

        if (slot.material.map !== target.texture) {
          slot.material.map = target.texture;
          slot.material.color.setHex(0xffffff);
          slot.material.needsUpdate = true;
        }
      }
    } finally {
      this.renderer.setRenderTarget(prevTarget);
      this.renderer.info.autoReset = prevAutoReset;
      for (const slot of slots) slot.mesh.visible = true;
    }
  }

  private drawsThroughComposer(): boolean {
    return this.liveAmbientOcclusion || this.exportSize !== undefined;
  }

  /** Draws the scene as it stands, through the lighting composer unless the live stage leaves it out. */
  private drawFrame(): void {
    // The shadow maps are drawn once a frame. Left to itself the renderer redraws them on
    // every pass that draws the scene, and the composer draws it twice (colour, then the
    // normals the ambient occlusion reads), so every shadow caster was drawn a third time
    // for a map that had not changed.
    this.renderer.shadowMap.autoUpdate = false;
    const updateShadows = !this.liveMobileShadows || Boolean(this.exportSize) || (this.shadowFrameCounter++ % 2 === 0);
    this.renderer.shadowMap.needsUpdate = updateShadows;
    // A video has everyone posed on every frame, so it is the same however it is filmed.
    this.environmentGroup?.userData.poseSeen?.(this.exportSize ? undefined : this.camera);
    this.renderVirtualScreens();
    if (this.lightingComposer && this.drawsThroughComposer()) {
      // The composer draws several passes; count them together for the HUD.
      this.renderer.info.autoReset = false;
      this.renderer.info.reset();
      this.lightingComposer.render();
    } else {
      this.renderer.info.autoReset = true;
      this.renderer.render(this.scene, this.camera);
    }
  }

  /** Whether the sun's shadow map is the full one. */
  private fullResolutionShadows = true;
  private lightingComposer?: RealisticComposer;
  private keyLight?: THREE.DirectionalLight;
  private skyLight?: THREE.HemisphereLight;
  /** Where the juggler looks while fetching dropped props: the next prop still on the floor. */
  private pickupLookTarget(): THREE.Vector3 | undefined {
    if (this.pickupState === "walk_back" || this.pickupState === "delay_before_resume") return undefined;
    const stop = this.pickup.route[this.pickup.leg];
    if (stop?.prop && !this.pickup.carried.has(stop.ballId ?? -1)) return stop.prop;
    for (const [ballId, dropped] of this.droppedBalls) {
      if (!this.pickup.carried.has(ballId)) return dropped.position;
    }
    return undefined;
  }

  /** Drops the props a spill brings down between two beats, and puts back in a hand the ones that land in it. */
  private followSpill(from: number, to: number, secondsPerBeat: number, before: Map<number, THREE.Vector3>): void {
    if (!this.schedule) return;
    const hand = (side: "left" | "right") => this.juggler.getBallPositionInHand(side, undefined, new THREE.Vector3())
      .applyQuaternion(this.juggler.group.quaternion).add(this.juggler.group.position);
    const { fallen, grabbed } = stepSpill({
      eventsByBall: this.schedule.eventsByBall, kind: this.propType, dropped: this.droppedBalls, before,
      carried: this.pickup.carried, hands: { left: hand("left"), right: hand("right") },
      from, to, secondsPerBeat, walking: this.walking, attempt: this.attempt,
    });
    for (const [id, prop] of fallen) {
      this.droppedBalls.set(id, {
        ...prop,
        ...(prop.knocked ? scatterKnocked(this.propType, id, prop, this.attempt)
          : { angularVelocity: new THREE.Vector3(prop.velocity.z, 0, -prop.velocity.x).multiplyScalar(6) }),
      });
    }
    for (const [id, side] of grabbed) this.pickup.carried.set(id, side);
  }

  /** The first throw caught between the two beats whose catch is missed, if any. */
  private findMissedCatch(fromBeat: number, toBeat: number): ThrowEvent | undefined {
    if (!this.schedule) return undefined;
    for (const event of throwsBetween(this.schedule.events, fromBeat - LONGEST_FLIGHT_BEATS, toBeat)) {
      const contact = throwContactBeat(event);
      if (contact > fromBeat && contact <= toBeat && isMissedCatch(event)) return event;
    }
    return undefined;
  }

  /** The place the routine is filmed in, and the scenery and lighting that belong to it. */
  private location?: LocationId;
  private environmentGroup?: THREE.Group;
  private baseFog?: { near: number; far: number };
  /**
   * Every location built so far, kept with the image-based light made from it. Building a room
   * is the slow part of changing location (hundreds of figures and fittings, then a light
   * probe), so a room is built once and afterwards only swapped in and out of the scene: a
   * routine that changes venue mid-turn must not stall there. There are seven at most.
   */
  private readonly builtLocations = new Map<LocationId, BuiltLocation>();

  /**
   * Realistic lighting, always on: light from the surroundings as well as the key light, softer
   * higher-resolution key shadows, and ambient occlusion (contact shading). The
   * environment map itself belongs to the location and is built when one is applied.
   */
  private setUpRealisticLighting(): void {
    // The sun's shadow map is sized by its own switch, so it is set in
    // one place with the rest of that switch rather than here as well.
    this.applyShadowQuality();
    this.lightingComposer = new RealisticComposer(
      this.renderer, this.scene, this.camera, Math.max(1, this.renderWidth), Math.max(1, this.renderHeight),
    );
  }

  /**
   * The place the routine is filmed in. Swapping it replaces the scenery, the backdrop and
   * the light together: an indoor court lit by a lawn's sun and blue sky reads as a stage
   * set rather than a room. Applies to the live stage, the second view and exports alike.
   */
  public setLocation(location: LocationId): void {
    this.mirror?.setLocation(location);
    if (location === this.location) return;
    this.location = location;
    this.applyLocation();
    this.environmentGroup?.userData.onEnterLocation?.();
    // The wide shot is each location's own, so it re-fits on arriving somewhere new.
    if (this.cameraView === "wide") {
      this.camera.fov = this.wideShot().fov;
      this.camera.updateProjectionMatrix();
      this.reframe();
    }
  }

  private wideShot(): WideShot {
    return WIDE_SHOTS[this.getLocation()] ?? DEFAULT_WIDE_SHOT;
  }

  public getLocation(): LocationId {
    return this.location ?? "lawn";
  }

  /** How full the conference room's audience is; the room is built again to change it. */
  private crowdDensity: CrowdDensity = "high";

  /**
   * Fills or thins the conference room's audience. The room is built again, now if it is
   * showing and otherwise when next shown, and the old one is freed. Applies to exports too.
   */
  public setCrowdDensity(density: CrowdDensity): void {
    this.mirror?.setCrowdDensity(density);
    if (density === this.crowdDensity) return;
    this.crowdDensity = density;
    // A crowd half built at the old density is dropped.
    if (this.inProgress?.location === "conference-room") {
      this.inProgress.environment?.dispose();
      this.inProgress = undefined;
    }
    const old = this.builtLocations.get("conference-room");
    if (!old) return;
    this.builtLocations.delete("conference-room");
    if (this.location === "conference-room") this.applyLocation();
    old.environment.dispose();
    JugglingRenderer.disposeObjectTree(old.scene.group);
  }

  private static readonly MATERIAL_TEXTURE_KEYS = [
    "map", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "emissiveMap", "alphaMap", "bumpMap", "envMap",
  ] as const;

  private static disposeMaterial(material: THREE.Material): void {
    const record = material as unknown as Record<string, unknown>;
    for (const key of JugglingRenderer.MATERIAL_TEXTURE_KEYS) {
      const texture = record[key];
      if (texture instanceof THREE.Texture) texture.dispose();
    }
    material.dispose();
  }

  private static disposeObjectTree(root: THREE.Object3D): void {
    root.traverse(node => {
      if (node instanceof THREE.Mesh || node instanceof THREE.Line || node instanceof THREE.Points) {
        if (node instanceof THREE.BatchedMesh) node.dispose();
        else node.geometry?.dispose();
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        for (const material of materials) {
          if (material) JugglingRenderer.disposeMaterial(material);
        }
      }
    });
  }

  /** Frees the WebGL context, DOM canvas, observers, and GPU resources owned by this renderer. */
  public dispose(): void {
    this.disposed = true;
    window.removeEventListener("resize", this.scheduleResize);
    this.endExport();
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.lightingComposer?.dispose();
    this.lightingComposer = undefined;
    if (this.inProgress) {
      this.inProgress.environment?.dispose();
      this.inProgress = undefined;
    }
    for (const built of this.builtLocations.values()) {
      built.environment.dispose();
      JugglingRenderer.disposeObjectTree(built.scene.group);
    }
    this.builtLocations.clear();
    JugglingRenderer.disposeObjectTree(this.scene);
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  public getCrowdDensity(): CrowdDensity {
    return this.crowdDensity;
  }

  private applyLocation(): void {
    const location = this.location ?? "lawn";
    setRoamBounds(ROAM_BOUNDS[location]);
    if (this.environmentGroup) this.scene.remove(this.environmentGroup);
    const built = this.buildLocation(location);
    const scene = built.scene;
    this.environmentGroup = scene.group;
    this.scene.add(scene.group);

    // The backdrop and the light from it are the location's own, and both are swapped.
    this.renderer.toneMappingExposure = scene.exposure;
    this.baseFog = scene.fog ? { near: scene.fog.near, far: scene.fog.far } : undefined;
    // Draw out to where the haze is complete straight away, not only from the next reframe.
    if (scene.fog && this.camera.far < scene.fog.far + 30) {
      this.camera.far = scene.fog.far + 30;
      this.camera.updateProjectionMatrix();
    }

    if (this.keyLight) {
      this.keyLight.color.setHex(scene.key.colour);
      this.keyLight.intensity = scene.key.intensity;
      // A location may widen the shadow to a whole room: the light then aims at the room's
      // centre, from the same direction, and its shadow box covers the room. Otherwise it is
      // the tight patch round the juggler, which keeps that shadow at its sharpest.
      const area = scene.key.shadowArea;
      const centre: readonly [number, number, number] = area?.centre ?? [0, 0, 0];
      this.keyLight.target.position.set(...centre);
      // A room-wide shadow is cast from well outside the room, along the same direction: the
      // shadow is drawn from the light's own position, and anything behind that - the far
      // corners and the upper walls, with the light only ten metres from the middle - would
      // be left out of it. A directional light is no dimmer for standing further off.
      const reach = area ? (area.halfSize * 2 + 15) / Math.hypot(...scene.key.position) : 1;
      this.keyLight.position.set(
        centre[0] + scene.key.position[0] * reach,
        centre[1] + scene.key.position[1] * reach,
        centre[2] + scene.key.position[2] * reach,
      );
      const shadowCamera = this.keyLight.shadow.camera;
      shadowCamera.left = area ? -area.halfSize : -4;
      shadowCamera.right = area ? area.halfSize : 4;
      shadowCamera.top = area ? area.halfSize : 7;
      shadowCamera.bottom = area ? -area.halfSize : -3;
      shadowCamera.far = area ? area.halfSize * 4 + 30 : 500;
      shadowCamera.updateProjectionMatrix();
      this.keyLight.shadow.normalBias = area?.normalBias ?? 0.015;
      this.applyShadowQuality();
    }
    if (this.skyLight) {
      this.skyLight.color.setHex(scene.fill.sky);
      this.skyLight.groundColor.setHex(scene.fill.ground);
      this.skyLight.intensity = scene.fill.intensity;
    }

    this.scene.environmentIntensity = scene.environmentIntensity;
    this.setShaderSurroundings(built);

    // Every material of the room compiled now, with its light, rather than mid-pan the first
    // time each wall or figure comes into view.
    this.precompile(scene.group);
  }

  /** The parts of a location's surroundings that decide which shaders its materials need. */
  private setShaderSurroundings({ scene, environment }: BuiltLocation, stage = this.scene, keyLight = this.keyLight): void {
    stage.background = scene.background;
    stage.fog = scene.fog ? new THREE.Fog(scene.fog.colour, scene.fog.near, scene.fog.far) : null;
    // Image-based light from the room (or the sky) the routine stands in, made once with
    // the room and kept with it.
    stage.environment = environment.texture;
    // A location whose own lights cast the shadows (the conference stage rig) turns this off.
    if (keyLight) keyLight.castShadow = scene.key.castShadow !== false;
  }

  /** What the live stage is drawn into, which its shaders are compiled for. */
  private liveTarget(): THREE.WebGLRenderTarget | null {
    return this.drawsThroughComposer() ? this.lightingComposer?.sceneTarget ?? null : null;
  }

  private precompile(root: THREE.Object3D): void {
    precompileLocation(this.renderer, this.scene, this.camera, root, this.liveTarget());
  }

  /**
   * Compiles the shaders of a location that is built but not showing, and of the juggler as lit
   * there, so that showing it does not stop the stage for them. The location stands meanwhile in a
   * scene of its own with lights like the stage's; shown before this ends, it moves to the stage.
   */
  private *precompileAhead(built: BuiltLocation): Build<void> {
    const stage = new THREE.Scene();
    const keyLight = this.keyLight?.clone();
    if (keyLight) stage.add(keyLight);
    if (this.skyLight) stage.add(this.skyLight.clone());
    this.setShaderSurroundings(built, stage, keyLight);
    const { group } = built.scene;
    stage.add(group);
    const others = this.scene.children.filter(child => child !== this.environmentGroup);
    const steps = precompileInSteps(this.renderer, stage, this.camera, [group, ...others], this.liveTarget());
    try {
      while (group.parent === stage && !steps.next().done) yield "shaders";
      if (group.parent === stage) this.warmShadows(built);
    } finally {
      if (group.parent === stage) stage.remove(group);
    }
  }

  /**
   * Has the next frame's shadow pass compile its shaders for `built`'s lights. They depend on how many
   * lights there are, and three.js draws shadows before it counts the new frame's: so the lights it
   * counted last are made this location's, by compiling nothing with them in the scene.
   */
  private warmShadows(built: BuiltLocation): void {
    const { background, fog, environment } = this.scene;
    const castShadow = this.keyLight?.castShadow;
    const showing = this.environmentGroup;
    const { parent } = built.scene.group;
    if (showing) this.scene.remove(showing);
    this.scene.add(built.scene.group);
    this.setShaderSurroundings(built);
    this.renderer.compile(new THREE.Object3D(), this.camera, this.scene);
    parent?.add(built.scene.group);
    if (showing) this.scene.add(showing);
    Object.assign(this.scene, { background, fog, environment });
    if (this.keyLight && castShadow !== undefined) this.keyLight.castShadow = castShadow;
  }

  /** The built location, from the ones kept or built now and kept from here on. */
  private buildLocation(location: LocationId): BuiltLocation {
    let built = this.builtLocations.get(location);
    if (!built) {
      const scene = this.inProgress?.location === location && this.inProgress.scene
        ? this.inProgress.scene
        : finish(this.takeBuild(location));
      const environment = (this.inProgress?.location === location ? this.inProgress.environment : undefined)
        ?? createEnvironment(this.renderer, scene.environment);
      if (this.inProgress?.location === location) this.inProgress = undefined;
      built = { scene, environment };
      this.builtLocations.set(location, built);
    }
    return built;
  }

  /**
   * A location being built a little at a time (see advanceLocationBuild): its steps still to
   * run, or, once they have all run, the scene waiting for its environment map and its shaders.
   */
  private inProgress: { location: LocationId; build: Build<LocationScene>; scene?: LocationScene; skySent?: boolean; environment?: THREE.WebGLRenderTarget; shaders?: Build<void> } | undefined;

  /** The build under way for `location`, picked up where it was left, or a new one. */
  private takeBuild(location: LocationId): Build<LocationScene> {
    if (this.inProgress?.location === location) return this.inProgress.build;
    return buildLocationScene(location, Math.min(8, this.renderer.capabilities.getMaxAnisotropy()), this.crowdDensity);
  }

  /**
   * Builds `location` until `deadline` (a `performance.now()` time), and returns whether it is
   * now built, here and in the second view. A location is built in steps of a few milliseconds
   * at most, its shaders a few at a time, and its environment map in a call of its own, so the
   * page's preload costs each frame a little rather than holding one frame for a second.
   * Building another location meanwhile, or showing this one, finishes or drops nothing.
   */
  public advanceLocationBuild(location: LocationId, deadline: number): boolean {
    if (!this.builtLocations.has(location)) {
      if (this.inProgress?.location !== location) {
        this.inProgress = { location, build: this.takeBuild(location) };
      }
      const progress = this.inProgress;
      if (!progress.scene) {
        const result = advance(progress.build, deadline);
        if (!result) return false;
        progress.scene = result.value;
        // The environment map waits for a frame of its own.
        return false;
      }
      const sky = progress.scene.environment.texture;
      if (sky && !progress.skySent) {
        // The sky's picture is large enough for its upload to need a frame of its own too.
        progress.skySent = true;
        this.renderer.initTexture(sky);
        return false;
      }
      if (!progress.environment) {
        progress.environment = createEnvironment(this.renderer, progress.scene.environment);
        return false;
      }
      progress.shaders ??= this.precompileAhead({ scene: progress.scene, environment: progress.environment });
      if (advance(progress.shaders, deadline)) this.buildLocation(location);
      return false;
    }
    return this.mirror?.advanceLocationBuild(location, deadline) ?? true;
  }

  /**
   * Builds locations ahead of their being shown, one at a time between frames, so a routine
   * that moves between venues has each ready when its line comes rather than building a room
   * in the middle of a turn. A location already built costs nothing. Each build holds the page
   * for a tenth of a second or more, so `gapMs` spaces them out: close together for a routine,
   * which needs its venues soon, and well apart for the page's own warm-up after it loads,
   * where a run of them back to back was a second of stutter.
   */
  public prepareLocations(locations: readonly LocationId[], gapMs = 60): void {
    this.mirror?.prepareLocations(locations, gapMs);
    const waiting = locations.filter(location => !this.builtLocations.has(location));
    const buildNext = () => {
      const location = waiting.shift();
      if (location === undefined) return;
      const built = this.buildLocation(location);
      setTimeout(() => {
        if (this.location !== location) finish(this.precompileAhead(built));
        if (waiting.length > 0) setTimeout(buildNext, gapMs);
      }, gapMs);
    };
    if (waiting.length > 0) setTimeout(buildNext, gapMs);
  }

  /** Whether `location` is already built, so showing it costs nothing. */
  public isLocationBuilt(location: LocationId): boolean {
    return this.builtLocations.has(location) && (this.mirror?.isLocationBuilt(location) ?? true);
  }

  /** The camera's position and direction, as a string that changes when the camera moves. */
  public cameraPoseKey(): string {
    const { position: p, quaternion: q } = this.camera;
    // Whole ten-thousandths, so float noise round zero (-0.00001 one frame, 0.00001 the next)
    // reads the same: as "-0.0000" against "0.0000" it looked like a camera move every frame.
    return [p.x, p.y, p.z, q.x, q.y, q.z, q.w].map(value => String(Math.round(value * 10000))).join(",");
  }

  /**
   * "Full-resolution shadows", the switch for the sun's shadow map.
   * The sun casts either way, so the ground keeps the juggler's shadow in both states: what
   * changes is the map it is drawn into, 4096 px against 1024 px, which is most of that
   * pass's fill cost, so the smaller one reads as a softer shadow. Nothing is ever drawn on the character either way: the
   * mannequin receives no shadow at all. Applies to the live view and exports alike.
   */
  public setFullResolutionShadows(enabled: boolean): void {
    this.mirror?.setFullResolutionShadows(enabled);
    if (enabled === this.fullResolutionShadows) return;
    this.fullResolutionShadows = enabled;
    this.applyShadowQuality();
  }

  public hasFullResolutionShadows(): boolean {
    return this.fullResolutionShadows;
  }

  /** The one place the sun's shadow map is sized, so both states are described together. */
  private applyShadowQuality(): void {
    if (!this.keyLight) return;
    this.shadowFrameCounter = 0;
    const mobileLive = this.liveMobileShadows && !this.exportSize;
    const full = !mobileLive && this.fullResolutionShadows;
    const pixels = full ? 4096 : 1024;
    if (this.keyLight.shadow.mapSize.x !== pixels) {
      this.keyLight.shadow.mapSize.set(pixels, pixels);
      // The map's own render target is built once and then kept, so dropping the old one is
      // what makes a new size take effect.
      this.keyLight.shadow.map?.dispose();
      this.keyLight.shadow.map = null;
    }
    const { left, right } = this.keyLight.shadow.camera;
    this.keyLight.shadow.radius = shadowBlurTexels(right - left, pixels);
  }

  private dronePath?: THREE.CatmullRomCurve3;
  private rooftopDronePath?: THREE.CatmullRomCurve3;
  private outdoorDronePath?: THREE.CatmullRomCurve3;
  private indoorDronePath?: THREE.CatmullRomCurve3;
  private droneWaypoints?: { pos: THREE.Vector3; focus: number }[];
  private dronePathLine?: THREE.Line;
  public dronePathVisible = false;

  public toggleDronePathVisible(): void {
    this.dronePathVisible = !this.dronePathVisible;
    if (this.dronePathLine) {
      this.dronePathLine.visible = this.dronePathVisible;
    }
  }

  private initDronePath() {
    if (this.dronePath) return;
    this.droneWaypoints = [
      // 1. Center swoop up (Front)
      { pos: new THREE.Vector3(0, 1.5, 4), focus: 1.0 },
      { pos: new THREE.Vector3(0, 0.5, 2), focus: 1.0 },
      { pos: new THREE.Vector3(0, 2.0, 0.25), focus: 0.5 },
      { pos: new THREE.Vector3(0, 3.5, -1), focus: 1.0 },
      { pos: new THREE.Vector3(0, 2.5, -3), focus: 1.0 },

      // 2. Side shot (Right -> Left) (between body and clubs)
      { pos: new THREE.Vector3(3, 1.5, -2), focus: 1.0 },
      { pos: new THREE.Vector3(4, 1.5, 0.25), focus: 1.0 },
      { pos: new THREE.Vector3(2, 1.5, 0.25), focus: 0.0 }, // Look forward
      { pos: new THREE.Vector3(0, 1.5, 0.25), focus: 0.0 }, // Cross between clubs and body
      { pos: new THREE.Vector3(-2, 1.5, 0.25), focus: 0.0 },
      { pos: new THREE.Vector3(-4, 1.5, 0.25), focus: 1.0 },

      // 3. Sweep to back
      { pos: new THREE.Vector3(-3, 1.5, -2), focus: 1.0 },
      { pos: new THREE.Vector3(0, 1.5, -4), focus: 1.0 },

      // 4. Overhead Back -> Front (Hold)
      { pos: new THREE.Vector3(0, 4.0, -1), focus: 1.0 },
      { pos: new THREE.Vector3(-0.2, 4.0, -0.2), focus: 1.0 },
      { pos: new THREE.Vector3(-0.3, 4.0, 0.0), focus: 1.0 },
      { pos: new THREE.Vector3(-0.2, 4.0, 0.2), focus: 1.0 },
      { pos: new THREE.Vector3(0, 4.0, 1), focus: 1.0 },

      // 5. Center swoop up (Back)
      { pos: new THREE.Vector3(2, 2.5, 3), focus: 1.0 },
      { pos: new THREE.Vector3(3, 1.5, 0), focus: 1.0 }, 
      { pos: new THREE.Vector3(0, 1.5, -4), focus: 1.0 }, // Arrive back
      { pos: new THREE.Vector3(0, 0.5, -2), focus: 1.0 }, // Dive low
      { pos: new THREE.Vector3(0, 2.0, -0.25), focus: 0.5 }, // Swoop up behind body
      { pos: new THREE.Vector3(0, 3.5, 1), focus: 1.0 },
      { pos: new THREE.Vector3(0, 2.5, 3), focus: 1.0 },

      // 6. Side shot (Left -> Right) (between body and clubs)
      { pos: new THREE.Vector3(-3, 1.5, 2), focus: 1.0 },
      { pos: new THREE.Vector3(-4, 1.5, 0.25), focus: 1.0 },
      { pos: new THREE.Vector3(-2, 1.5, 0.25), focus: 0.0 }, // Look forward
      { pos: new THREE.Vector3(0, 1.5, 0.25), focus: 0.0 }, // Cross between clubs and body
      { pos: new THREE.Vector3(2, 1.5, 0.25), focus: 0.0 }, 
      { pos: new THREE.Vector3(4, 1.5, 0.25), focus: 1.0 },

      // 7. Through legs (Back -> Front)
      { pos: new THREE.Vector3(3, 1.5, -3), focus: 1.0 }, // Curve to back
      { pos: new THREE.Vector3(0, 1.5, -4), focus: 1.0 },
      { pos: new THREE.Vector3(0, 0.4, -2), focus: 0.5 },
      { pos: new THREE.Vector3(0, 0.4, 0), focus: 0.0 }, // Through legs
      { pos: new THREE.Vector3(0, 0.4, 2), focus: 0.5 },
      { pos: new THREE.Vector3(0, 1.5, 4), focus: 1.0 },

      // 8. Overhead Front -> Back (Hold)
      { pos: new THREE.Vector3(0, 4.0, 1), focus: 1.0 },
      { pos: new THREE.Vector3(0.2, 4.0, 0.2), focus: 1.0 },
      { pos: new THREE.Vector3(0.3, 4.0, 0.0), focus: 1.0 },
      { pos: new THREE.Vector3(0.2, 4.0, -0.2), focus: 1.0 },
      { pos: new THREE.Vector3(0, 4.0, -1), focus: 1.0 },

      // 9. Spiral Orbit (Down -> Up -> Over)
      { pos: new THREE.Vector3(-3, 3.0, -3), focus: 1.0 },
      { pos: new THREE.Vector3(-4, 1.5, 0), focus: 1.0 },
      { pos: new THREE.Vector3(-3, 1.0, 3), focus: 1.0 },
      { pos: new THREE.Vector3(0, 1.0, 4), focus: 1.0 }, // Front low
      { pos: new THREE.Vector3(3, 1.5, 3), focus: 1.0 },
      { pos: new THREE.Vector3(4, 2.0, 0), focus: 1.0 },
      { pos: new THREE.Vector3(3, 2.5, -3), focus: 1.0 },
      { pos: new THREE.Vector3(0, 3.0, -4), focus: 1.0 },
      { pos: new THREE.Vector3(-3, 3.5, -3), focus: 1.0 },
      { pos: new THREE.Vector3(-4, 4.0, 0), focus: 1.0 },

      // Sweep back to start
      { pos: new THREE.Vector3(-2, 3.0, 3), focus: 1.0 },
      { pos: new THREE.Vector3(0, 1.5, 4), focus: 1.0 },
    ];
    this.dronePath = new THREE.CatmullRomCurve3(this.droneWaypoints.map(w => w.pos), true, 'catmullrom', 0.5);

    // Dedicated wide rooftop drone path: sweeps far out over the Manhattan skyline while
    // staying above the parapet sightline so the juggler is always clearly visible,
    // staying clear of the stairwell (x≈6.9, z≈-6.1) and festoon poles (x=±8.75).
    this.rooftopDronePath = new THREE.CatmullRomCurve3([
      // 1. Wide skyline approach from front-right -> smooth close pass across deck
      new THREE.Vector3(14, 9, 16),
      new THREE.Vector3(6, 3.8, 10),
      new THREE.Vector3(0, 1.8, 3.5),
      new THREE.Vector3(-6, 2.5, -1),
      // 2. Smooth arc over the left parapet, staying above parapet sightline
      new THREE.Vector3(-15, 4.2, 2),
      new THREE.Vector3(-17, 3.8, 9),
      new THREE.Vector3(-9, 3.4, 16),
      // 3. Glide back over the front parapet into a high wide orbit
      new THREE.Vector3(1, 2.6, 11),
      new THREE.Vector3(4, 3.2, 2),
      new THREE.Vector3(7, 8.5, -5),
      new THREE.Vector3(2, 14.5, -12),
      new THREE.Vector3(-10, 13.5, -13),
      // 4. Wide Manhattan skyline sweep around the back and right edge
      new THREE.Vector3(-18, 9.5, -6),
      new THREE.Vector3(-16, 10.5, -15),
      new THREE.Vector3(-3, 12.0, -19),
      new THREE.Vector3(11, 10.5, -15),
      new THREE.Vector3(18, 6.0, -4),
      new THREE.Vector3(17, 3.8, 7),
      new THREE.Vector3(12, 4.5, 14),
    ], true, 'catmullrom', 0.5);

    // Wide, smooth level-horizon drone path for open outdoor locations (beach, lawn):
    // sweeps 14-20 m out over the waves/meadow, climbs to 14 m aerials, and glides low past the juggler.
    this.outdoorDronePath = new THREE.CatmullRomCurve3([
      new THREE.Vector3(14, 8.5, 16),
      new THREE.Vector3(6, 3.2, 10),
      new THREE.Vector3(0.5, 1.8, 3.5),
      new THREE.Vector3(-6, 2.5, -1),
      new THREE.Vector3(-15, 3.8, 2),
      new THREE.Vector3(-18, 2.2, 10),
      new THREE.Vector3(-10, 2.0, 17),
      new THREE.Vector3(1, 2.2, 11),
      new THREE.Vector3(4.5, 3.2, 2),
      new THREE.Vector3(8, 8.5, -5),
      new THREE.Vector3(2, 14.0, -12),
      new THREE.Vector3(-10, 13.0, -14),
      new THREE.Vector3(-18, 8.5, -6),
      new THREE.Vector3(-16, 9.5, -15),
      new THREE.Vector3(-3, 11.5, -19),
      new THREE.Vector3(11, 10.0, -15),
      new THREE.Vector3(18, 5.5, -4),
      new THREE.Vector3(17, 2.4, 7),
      new THREE.Vector3(12, 4.0, 14),
    ], true, 'catmullrom', 0.5);

    // Normalized smooth sweeping drone path for enclosed rooms (x, z in [-1, 1], y in [0, 1]),
    // scaled proportionally to each room's ROOM_BOUNDS so gym, conference room, studio, and
    // squash court all get smooth wide arcs that stay cleanly inside the walls.
    this.indoorDronePath = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.75, 0.55, 0.80),
      new THREE.Vector3(0.35, 0.25, 0.50),
      new THREE.Vector3(-0.05, 0.15, 0.28),
      new THREE.Vector3(-0.55, 0.22, -0.10),
      new THREE.Vector3(-0.82, 0.35, 0.30),
      new THREE.Vector3(-0.65, 0.20, 0.78),
      new THREE.Vector3(0.05, 0.18, 0.68),
      new THREE.Vector3(0.45, 0.30, 0.15),
      new THREE.Vector3(0.72, 0.65, -0.45),
      new THREE.Vector3(0.15, 0.88, -0.78),
      new THREE.Vector3(-0.60, 0.80, -0.75),
      new THREE.Vector3(-0.85, 0.55, -0.25),
      new THREE.Vector3(-0.55, 0.65, -0.70),
      new THREE.Vector3(0.25, 0.72, -0.82),
      new THREE.Vector3(0.82, 0.45, -0.30),
      new THREE.Vector3(0.85, 0.22, 0.35),
    ], true, 'catmullrom', 0.5);

    const points = this.dronePath.getPoints(200);
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = new THREE.LineBasicMaterial({ color: 0xffaa00, linewidth: 2 });
    this.dronePathLine = new THREE.Line(geometry, material);
    this.dronePathLine.visible = this.dronePathVisible;
    this.scene.add(this.dronePathLine);
  }

  /** The height the drone path's top is easing to, once it has flown. */
  private droneTop?: number;

  /** How high the current pattern goes: the top of its highest prop, clear of the head. */
  private dronePatternTop(): number {
    if (this.imported) return Math.max(DRONE_MIN_TOP, this.imported.bounds.max.y);
    const roomCeiling = ROOM_BOUNDS[this.getLocation()]?.maxY;
    const clampCeiling = (y: number) => roomCeiling === undefined ? y : Math.min(y, roomCeiling);
    const apexes = this.upcomingApexes(8);
    if (apexes.length === 0) return clampCeiling(DRONE_PATH_TOP);
    const reach = this.propType === "club" ? 0.4 : this.propType === "ring" ? 0.2 : 0.1;
    return clampCeiling(Math.max(DRONE_MIN_TOP, Math.max(...apexes.map(apex => apex.y)) + reach));
  }

  private updateDroneCamera(_beat: number, _secondsPerBeat: number, deltaSeconds: number): void {
    this.initDronePath();
    const location = this.getLocation();
    const bounds = !this.imported ? ROOM_BOUNDS[location] : undefined;
    const isRooftop = location === "rooftop";
    const isIndoor = bounds !== undefined;

    const cycleDuration = isRooftop ? 52 : isIndoor ? 48 : 54;
    const t = this.environmentSeconds;
    const u = ((t % cycleDuration) + cycleDuration) % cycleDuration / cycleDuration;

    const top = this.dronePatternTop();
    const topEase = this.droneTop === undefined || !this.droneCameraInitialized
      ? 1
      : dampingAlpha(Math.min(Math.max(deltaSeconds, 0), 0.1), 1.5);
    this.droneTop = THREE.MathUtils.lerp(this.droneTop ?? top, top, topEase);

    const viewJuggler = this.imported?.jugglers[0] ?? this.juggler;
    viewJuggler.group.updateWorldMatrix(true, false);
    const jugglerWorldPos = new THREE.Vector3();
    viewJuggler.group.getWorldPosition(jugglerWorldPos);

    let worldPos: THREE.Vector3;
    if (isIndoor && bounds && this.indoorDronePath) {
      // Scale normalized path smoothly inside the room's own bounds (with margin from walls & ceiling).
      const margin = 0.55;
      const minX = (bounds.minX ?? -bounds.halfWidth) + margin;
      const maxX = (bounds.maxX ?? bounds.halfWidth) - margin;
      const minZ = bounds.minZ + margin;
      const maxZ = bounds.maxZ - margin;
      const minY = 1.3;
      const maxY = Math.max(minY + 1.5, Math.min(bounds.maxY - 0.6, Math.max(this.droneTop + 2.5, 6.5)));
      const norm = this.indoorDronePath.getPoint(u);
      const cx = (minX + maxX) / 2;
      const rx = Math.max(0.5, (maxX - minX) / 2);
      const cz = (minZ + maxZ) / 2;
      const rz = Math.max(0.5, (maxZ - minZ) / 2);
      // Cap horizontal reach to 14 m so huge halls (gym, conference room) stay visually connected to the juggler.
      const x = THREE.MathUtils.clamp(cx + norm.x * Math.min(rx, 14), minX, maxX);
      const z = THREE.MathUtils.clamp(cz + norm.z * Math.min(rz, 14), minZ, maxZ);
      const y = THREE.MathUtils.lerp(minY, maxY, THREE.MathUtils.clamp(norm.y, 0, 1));
      worldPos = new THREE.Vector3(x, y, z);
    } else {
      const activePath = isRooftop ? this.rooftopDronePath! : this.outdoorDronePath!;
      const localPos = activePath.getPoint(u);
      if (localPos.y > DRONE_BODY_HEIGHT) {
        localPos.y += Math.max(0, this.droneTop - DRONE_PATH_TOP) * 0.6;
      }
      worldPos = jugglerWorldPos.clone().add(localPos);
    }

    if (bounds) {
      worldPos.x = THREE.MathUtils.clamp(worldPos.x, bounds.minX ?? -bounds.halfWidth, bounds.maxX ?? bounds.halfWidth);
      worldPos.z = THREE.MathUtils.clamp(worldPos.z, bounds.minZ, bounds.maxZ);
      worldPos.y = Math.min(worldPos.y, bounds.maxY);
    }
    const worldJugglerTarget = jugglerWorldPos.clone().add(new THREE.Vector3(0.001, 1.4, 0.001));

    if (this.dronePathLine) {
      this.dronePathLine.position.copy(jugglerWorldPos);
    }

    const lerpFactor = Math.min(Math.max(deltaSeconds, 0), 0.1);
    if (!this.droneCameraInitialized) {
      this.camera.position.copy(worldPos);
      this.droneCameraInitialized = true;
    } else {
      this.camera.position.lerp(worldPos, dampingAlpha(lerpFactor, 3.5));
    }

    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(worldJugglerTarget);
  }

  getRenderStats(): {
    drawCalls: number;

    triangles: number;
    geometries: number;
    textures: number;
    /** The backing-buffer ratio the last frame was drawn at, for the stage's readout. */
    pixelRatio: number;
  } {
    return {
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      pixelRatio: this.renderer.getPixelRatio(),
    };
  }

  private updateTrajectoryLine(
    line: Line2,
    event: Schedule["events"][number],
    beat: number,
    secondsPerBeat: number,
  ): void {
    const spb = event.secondsPerBeat ?? secondsPerBeat;
    const key = `${event.beat}:${spb}:${event.competence ?? this.competence}:${event.yaw ?? 0}:${event.catchYaw ?? 0}:${event.landingError?.x ?? 0}`;
    const points = line.userData.trajectoryPoints as Float32Array;
    let resampled = false;
    if (line.userData.trajectoryKey !== key) {
      line.userData.trajectoryKey = key;
      resampled = true;
      const flightEndBeat =
        throwContactBeat(event);
      const point = new THREE.Vector3();
      for (let index = 0; index <= 48; index += 1) {
        const sampleBeat = THREE.MathUtils.lerp(
          event.beat,
          flightEndBeat,
          index / 48,
        );
        sampleWorldThrow(event, sampleBeat, spb, this.walking, point);
        points[index * 3] = point.x;
        points[index * 3 + 1] = point.y;
        points[index * 3 + 2] = point.z;
      }
    }

    // Fat lines always draw their instances from zero, so the visible window is
    // copied to the front of the instance attributes. "Remaining" keeps the
    // segments ahead of the ball.
    let startIndex = 0;
    if (this.pathsRemainingOnly) {
      const flightEndBeat = throwContactBeat(event);
      const progress = THREE.MathUtils.clamp((beat - event.beat) / (flightEndBeat - event.beat), 0, 1);
      startIndex = Math.floor(progress * 48);
    }
    const count = 48 - startIndex;
    if (
      resampled ||
      line.userData.trajectoryStart !== startIndex ||
      line.userData.trajectoryCount !== count
    ) {
      line.userData.trajectoryStart = startIndex;
      line.userData.trajectoryCount = count;
      writeTrajectorySegments(line, points, startIndex, count);
    }
  }

  /** The lights every location shares: a key light that casts, and a broad fill. */
  private addEnvironment(): void {
    const keyLight = new THREE.DirectionalLight(0xffefd6, 2.5);
    keyLight.position.set(-3, 7, 4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.left = -4;
    keyLight.shadow.camera.right = 4;
    keyLight.shadow.camera.top = 7;
    keyLight.shadow.camera.bottom = -3;
    keyLight.shadow.normalBias = 0.015;
    this.scene.add(keyLight);
    // In the scene so its matrix updates when a location moves where the light aims.
    this.scene.add(keyLight.target);
    this.keyLight = keyLight;
    this.skyLight = new THREE.HemisphereLight(0xc9e6ff, 0x8d8065, 2);
    this.scene.add(this.skyLight);
  }

  private readonly scheduleResize = (): void => {
    if (this.disposed || this.resizeFrame !== undefined) return;
    this.resizeFrame = requestAnimationFrame(() => {
      this.resizeFrame = undefined;
      if (!this.disposed) this.resize();
    });
    // Fallback for Chrome on Windows 11 where the final maximize dimensions
    // might settle slightly after the first animation frame.
    setTimeout(() => {
      if (!this.disposed && this.resizeFrame === undefined) {
        this.resize();
      }
    }, 150);
  }

  /** The adaptive-resolution cap on the live ratio (see setPixelRatioCap); exports ignore it. */
  private pixelRatioCap = Infinity;

  /**
   * Caps the ratio the live stage is drawn at, below 1 if need be, for adaptive resolution
   * on a GPU that cannot fill the screen at full resolution. Exports keep their own size.
   */
  public setPixelRatioCap(cap: number): void {
    if (cap === this.pixelRatioCap) return;
    this.pixelRatioCap = cap;
    this.resize();
  }

  /**
   * The ratio the stage is drawn at: what the window asks for, capped for Apple hardware
   * (see renderSizing.ts), where a 2x backing buffer is more than the frame needs. Read
   * fresh each time, so a window moved to a display with its own ratio follows it.
   */
  private windowPixelRatio(): number {
    return cappedDevicePixelRatio(window.devicePixelRatio, navigator.userAgent);
  }

  private resize(): void {
    // A deterministic export owns the drawing buffer until it finishes, so a live
    // window resize must not change the frames being encoded.
    if (this.exportSize) return;
    const width = Math.round(this.container.clientWidth);
    const height = Math.round(this.container.clientHeight);
    // Maximizing and responsive grid changes can briefly report a collapsed
    // stage. Keep the last valid framebuffer until the observer reports the
    // settled size instead of replacing it with a 1x1 black canvas.
    if (width < 2 || height < 2) return;
    const pixelRatio = Math.min(safeRenderPixelRatio(width, height, this.windowPixelRatio()), this.pixelRatioCap);
    if (
      width === this.renderWidth &&
      height === this.renderHeight &&
      Math.abs(pixelRatio - this.renderPixelRatio) < 0.001
    ) return;
    this.applyRenderSize(width, height, pixelRatio, true);
  }

  private applyRenderSize(width: number, height: number, pixelRatio: number, reframe: boolean): void {
    this.renderWidth = width;
    this.renderHeight = height;
    this.renderPixelRatio = pixelRatio;
    this.renderer.setPixelRatio(pixelRatio);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.renderer.setSize(width, height, false);

    this.lightingComposer?.setSize(width, height, pixelRatio);
    if (reframe) this.reframe();
    // Resizing the canvas wipes it, and the resize runs from its own animation frame or
    // timer, so the browser could show the wiped canvas before the next frame was drawn:
    // a black flash as the sidebar slid in or out. The frame is redrawn straight away at
    // the new size. An export draws its own frames, so it is left alone.
    if (!this.exportSize) this.drawFrame();
  }

  /**
   * Pins the drawing buffer to a fixed size for a deterministic, frame-stepped
   * export: every encoded frame then shares one resolution whatever the window
   * size, and a camera ease left over from live playback is dropped so the pass
   * starts from the same framing every time.
   */
  public beginExport(width: number, height: number): void {
    this.mirror?.beginExport(width, height);
    this.exportSize = { width, height };
    this.applyShadowQuality();
    // Clear the camera state live playback leaves behind, so a pass starts from the same
    // place every time: an eased dolly, a drone path mid-segment, a POV mid-smoother, and
    // the "the user just scrolled" guard that would otherwise let a stale zoom through.
    this.frameEase = undefined;
    this.fetchFollow = undefined;
    this.easeFromFetch = false;
    this.droneCameraInitialized = false;
    this.povCameraInitialized = false;
    this.lastUserZoomAt = -Infinity;
    this.userAimedCamera = false;
    this.applyRenderSize(width, height, 1, true);
  }

  /** Restores live sizing once an export pass is finished. */
  public endExport(): void {
    this.mirror?.endExport();

    this.exportSize = undefined;
    this.applyShadowQuality();

    // Zero the cache so the next resize re-applies the window's own size.
    this.renderWidth = 0;
    this.renderHeight = 0;
    this.renderPixelRatio = 0;
    this.resize();
  }

  /** The WebGL canvas, so an export can read the frames this renderer draws. */
  public getCanvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  /**
   * A second renderer kept in step with this one, so the stage can show the same routine
   * from two views at once. Only the calls that decide what a frame looks like are
   * forwarded - each renderer keeps its own camera, view and framing - and the callback
   * hooks deliberately are not: a mirror must not restart a routine or count catches twice.
   */
  private mirror?: JugglingRenderer;

  /**
   * Hands the camera every line of the routine now playing, so the whole routine is
   * framed on one fit instead of a new one per line; undefined goes back to fitting
   * whatever reframe is given. A new schedule clears it, so set it after setSchedule.
   */
  public setRoutineLines(lines: FramingLine[] | undefined): void {
    this.mirror?.setRoutineLines(lines);
    this.routineFramingLines = lines && lines.length > 0 ? lines.map(line => ({ ...line })) : undefined;
    this.routineZoomCache = undefined;
    this.routineZoomShown = undefined;
    this.steadyFrameSizes.clear();
  }

  /** Where the routine's camera stands close and where it goes out, by the front view's own fits. */
  private routineZoom(): RoutineZoom | undefined {
    const lines = this.routineFramingLines;
    if (!lines || !this.schedule || this.imported) return undefined;
    if (this.routineZoomCache?.aspect === this.camera.aspect) return this.routineZoomCache.zoom;
    const front = this.viewBackDirection("front");
    const { events } = this.schedule;
    // The turns' throws are left to the turn camera.
    const zoom = planRoutineZoom(lines.map(line => {
      const framing = this.getPatternFraming(front, { start: line.start, end: line.end }, true, line.secondsPerBeat);
      const catches = events.filter(event => event.beat >= line.start && event.beat < line.end && Number.isFinite(event.catchBeat));
      return {
        ...line,
        secondsPerBeat: line.secondsPerBeat ?? this.lastSecondsPerBeat,
        lastCatch: catches.reduce((last, event) => Math.max(last, event.catchBeat), line.end),
        distance: fitPerspectiveFrame(framing.minY, framing.maxY, framing.width, this.camera.fov, this.camera.aspect).distance,
      };
    }));
    this.routineZoomCache = { aspect: this.camera.aspect, zoom };
    return zoom;
  }

  /** The frame a routine is held on from a direction, part-way between two while the camera goes out or back. */
  private routineFrameSize(back: THREE.Vector3): { minY: number; maxY: number; width: number; horizontalCentre: THREE.Vector3 } | undefined {
    const zoom = this.routineZoom();
    if (!zoom) return undefined;
    const usual = this.steadyFrameSize(back, this.routineFramingLines![zoom.usual], zoom.usual);
    const { line, amount } = routineZoomAt(zoom, this.previousBeat);
    if (amount === 0) return usual;
    const wide = this.steadyFrameSize(back, this.routineFramingLines![line], line);
    return {
      minY: THREE.MathUtils.lerp(usual.minY, wide.minY, amount),
      maxY: THREE.MathUtils.lerp(usual.maxY, wide.maxY, amount),
      width: THREE.MathUtils.lerp(usual.width, wide.width, amount),
      horizontalCentre: usual.horizontalCentre.clone().lerp(wide.horizontalCentre, amount),
    };
  }

  /** Moves the camera out for a routine's high throws and back in after them; a jump goes straight there. */
  private followRoutineZoom(jumped: boolean): void {
    const zoom = this.routineZoom();
    if (!zoom || this.fetchFollow) return;
    const shown = this.routineZoomShown;
    const next = routineZoomAt(zoom, this.previousBeat);
    this.routineZoomShown = next;
    if (!shown || (shown.amount === next.amount && (shown.line === next.line || next.amount === 0))) return;
    // From where it was last fitted: the front view's own direction turns with a spin under way.
    // Fitting claims the camera for a turn's zoom, which holds the fit back until the turn is done.
    const turning = this.wideAutoZooming;
    this.fitView(!jumped, this.fittedBack);
    this.wideAutoZooming = turning;
  }

  /** A line's frame along a view direction, measured once per direction and shape. */
  private steadyFrameSize(back: THREE.Vector3, line: FramingLine, index: number): { minY: number; maxY: number; width: number; horizontalCentre: THREE.Vector3 } {
    const key = `${index}|${this.walking ? 1 : 0}|${this.camera.aspect.toFixed(4)}|${back.x.toFixed(3)},${back.y.toFixed(3)},${back.z.toFixed(3)}`;
    let size = this.steadyFrameSizes.get(key);
    if (!size) {
      const framing = this.getPatternFraming(back, { start: line.start, end: line.end }, true, line.secondsPerBeat);
      size = { minY: framing.minY, maxY: framing.maxY, width: framing.width, horizontalCentre: framing.horizontalCentre };
      this.steadyFrameSizes.set(key, size);
    }
    return size;
  }

  /** Points this renderer at a second one to keep in step, or clears it. */
  public setMirror(mirror: JugglingRenderer | undefined): void {
    this.mirror = mirror;
    if (!mirror) return;
    mirror.highlighted = new Set(this.highlighted);
    mirror.balls.forEach((_, ballId) => mirror.showHighlight(ballId));
  }

  /**
   * The view whose fit decides this camera's zoom, when another view owns it. A second view
   * beside a first one zooms like the first one, whatever either of them looks at, so the
   * pair reads as one shot rather than two sizes: the first view of a side-by-side pair is
   * the one that owns the scale.
   */
  private zoomSource?: CameraView;

  /** Gives this camera the zoom of another view, or clears it to frame on its own. */
  public setZoomSource(view: CameraView | undefined): void {
    if (view === this.zoomSource) return;

    this.zoomSource = view;

    this.reframe(false);
  }

  /** The view this camera takes its zoom from: a given source, or the front view for the
   * static named views, which are all the same shot from different sides. */
  private zoomSourceView(): CameraView | undefined {
    if (this.zoomSource !== undefined && this.zoomSource !== this.cameraView) return this.zoomSource;

    return this.cameraView === "side" || this.cameraView === "three-quarter" || this.cameraView === "back"
      ? "front"
      : undefined;
  }

  /**
   * Whether the wide turn camera drives this view. Front, back, wide and orbit views do; so
   * does any view taking its zoom from one of them, since the frame it is matching dollies out
   * for a turn and the pair must dolly together.
   */
  private usesWideTurnCamera(): boolean {
    return this.cameraView === "wide" || this.cameraView === "front" || this.cameraView === "back" ||
      this.cameraView === "orbit" || this.cameraView === "orbit-2" ||
      this.zoomSourceView() !== undefined;
  }

  /**
   * The distance that source view's own fit needs right now, so this camera can take the
   * same zoom. Undefined when this view frames on its own: an imported clip, an orbit, a
   * wide shot, or the front view itself.
   */
  private zoomSourceDistance(window?: { start: number; end: number }, secondsPerBeat?: number): number | undefined {
    const source = this.zoomSourceView();

    if (this.imported || source === undefined) return undefined;
    // A routine matches its source view's own frame, line after line.
    const size = this.routineFrameSize(this.viewBackDirection(source));
    if (size) {
      return fitPerspectiveFrame(size.minY, size.maxY, size.width, this.camera.fov, this.camera.aspect).distance;
    }

    const framing = this.getPatternFraming(
      this.viewBackDirection(source),
      window,
      window === undefined,
      secondsPerBeat,
    );

    return fitPerspectiveFrame(
      framing.minY,
      framing.maxY,
      framing.width,
      this.camera.fov,
      this.camera.aspect,
    ).distance;
  }

  /** Whether the camera can be orbited by hand: a mirror view is handed the view picker. */
  public setInteractive(interactive: boolean): void {
    this.controls.enabled = interactive;
  }
}

/** The label for one of the routine's props, sized to clear a ball, a club's body or a ring. */
function createPropNumberLabel(propType: "ball" | "club" | "ring"): THREE.Sprite {
  const sprite = createNumberLabel(propType === "ring" ? 0.16 : 0.04, propType === "ring");
  sprite.name = "prop-number";
  updatePropNumberLabel(sprite, 0);
  return sprite;
}

/** Shows a throw's number, larger for a higher throw, so a 9 stands out from a 1. */
function updatePropNumberLabel(sprite: THREE.Sprite, throwValue: number, colour = "#ffffff"): void {
  drawNumberLabel(sprite, throwValue, colour, 0.15 + 0.0075 * (THREE.MathUtils.clamp(throwValue, 1, 13) - 1));
}

function writeTrajectorySegments(
  line: Line2,
  points: Float32Array,
  startIndex: number,
  count: number,
): void {
  const start = line.geometry.getAttribute(
    "instanceStart",
  ) as THREE.InterleavedBufferAttribute;
  const end = line.geometry.getAttribute(
    "instanceEnd",
  ) as THREE.InterleavedBufferAttribute;
  // Both attributes share one interleaved buffer, so each segment writes its
  // own start/end pair and the whole window is copied to the front.
  for (let segment = 0; segment < count; segment += 1) {
    const from = (startIndex + segment) * 3;
    const to = from + 3;
    start.setXYZ(segment, points[from], points[from + 1], points[from + 2]);
    end.setXYZ(segment, points[to], points[to + 1], points[to + 2]);
  }

  start.data.needsUpdate = true;
  line.geometry.instanceCount = count;
  line.geometry.computeBoundingSphere();
}

function smoothStep(value: number): number {
  const t = THREE.MathUtils.clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

function createSoftBallGeometry(ballId: number): THREE.SphereGeometry {
  const geometry = new THREE.SphereGeometry(BALL_RADIUS_METRES, 32, 24);
  const positions = geometry.attributes.position;

  for (let index = 0; index < positions.count; index += 1) {
    const x = positions.getX(index);
    const y = positions.getY(index);
    const z = positions.getZ(index);
    const direction = new THREE.Vector3(x, y, z).normalize();
    const irregularity =
      1 +
      0.012 *
        Math.sin(direction.x * 11 + direction.y * 7 + direction.z * 13 + ballId);
    positions.setXYZ(
      index,
      x * irregularity,
      y * irregularity * 0.985,
      z * irregularity,
    );
  }

  positions.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

function createPanelTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const context = canvas.getContext("2d")!;
  const panelColours = ["#f8f7f2", "#e9e7df", "#f2f0e9", "#dedbd2"];
  const panelWidth = canvas.width / 4;
  const equator = canvas.height / 2;

  // In equirectangular UVs each full-width pole collapses to one point. Four
  // rectangular sectors per hemisphere therefore render as four spherical
  // triangles above and four below the equator: eight panels total.
  for (let panel = 0; panel < 4; panel += 1) {
    const left = panel * panelWidth;
    context.fillStyle = panelColours[panel % panelColours.length];
    context.fillRect(left, 0, panelWidth, equator);
    context.fillStyle = panelColours[(panel + 2) % panelColours.length];
    context.fillRect(left, equator, panelWidth, equator);
  }

  // Stitching sits on the panel boundaries
  context.strokeStyle = "rgba(255, 252, 238, 0.9)";
  context.lineWidth = 3;
  context.setLineDash([6, 6]);
  for (let seam = 0; seam < 4; seam += 1) {
    const x = seam * panelWidth;
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, canvas.height);
    context.stroke();
  }

  context.beginPath();
  context.moveTo(0, equator);
  context.lineTo(canvas.width, equator);
  context.stroke();
  context.setLineDash([]);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = thisRendererAnisotropyFallback();
  return texture;
}

function thisRendererAnisotropyFallback(): number {
  return 4;
}

/** A ring in the air stays edge-on to the front, whichever way the juggler faces. */
const RING_FLIGHT_ORIENTATION = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);

/** Whether a club makes up its last part turn forwards: a crossing backcross and an Albert do. */
function turnsForwardToCatch(event: ThrowEvent): boolean {
  return event.value >= 3 && ((event.style === "backcross" && event.sourceHand !== event.destinationHand) || event.style === "albert");
}

type HeldClub = { quaternion: THREE.Quaternion; beat: number };

/** Notes how a club is turned in the hand this frame, and keeps the frame before. */
function recordHeldClub(club: THREE.Object3D, beat: number): void {
  club.userData.clubReleaseQuaternion = club.quaternion.clone();
  club.userData.clubHeldBefore = club.userData.clubHeld;
  club.userData.clubHeld = { quaternion: club.quaternion.clone(), beat } satisfies HeldClub;
}

/**
 * How a club is turned at the moment it is let go, carried on from its last two frames in the hand.
 * The last frame alone is up to a frame early, so whether a stray club hits another could depend on
 * the frame rate.
 */
function turnedAtRelease(club: THREE.Object3D, last: THREE.Quaternion, releaseBeat: number): THREE.Quaternion {
  const { clubHeldBefore: before, clubHeld: held } = club.userData as { clubHeldBefore?: HeldClub; clubHeld?: HeldClub };
  if (!before || !held) return last;
  const step = held.beat - before.beat;
  const onwards = releaseBeat - held.beat;
  if (step <= 0 || step > 0.25 || onwards <= 0 || onwards > step * 1.5) return last;
  const turn = held.quaternion.clone().multiply(before.quaternion.clone().invert());
  if (turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
  const sine = Math.hypot(turn.x, turn.y, turn.z);
  if (sine < 1e-6) return last;
  const axis = new THREE.Vector3(turn.x, turn.y, turn.z).divideScalar(sine);
  return new THREE.Quaternion().setFromAxisAngle(axis, 2 * Math.atan2(sine, turn.w) * onwards / step).multiply(held.quaternion);
}

/** Marks the part of a club or ring that takes the chosen colour. */
const PROP_COLOUR_MATERIAL = "prop-colour";
function createPX3Club(_ballId: number, colorHex: string): THREE.Group {
  const group = new THREE.Group();
  const color = new THREE.Color(colorHex);

  const whiteMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  const colorMaterial = new THREE.MeshStandardMaterial({ name: PROP_COLOUR_MATERIAL, color: color, roughness: 0.7 });
  const blackMaterial = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.8 });

  // Knob (end cap of the handle, past the pinky when gripped)
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.017, 16, 12), blackMaterial);
  knob.position.y = -0.295;
  knob.castShadow = true;
  group.add(knob);

  // Handle (long, thin, white cylinder - gripped near y = -0.19)
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.008, 0.205, 24), whiteMaterial);
  handle.position.y = -0.1825;
  handle.castShadow = true;
  group.add(handle);

  // Tape collar (black ring between handle and bulb)
  const tape = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.0145, 0.018, 16), blackMaterial);
  tape.position.y = -0.071;
  tape.castShadow = true;
  group.add(tape);

  // Reference silhouette: long straight taper, broad shoulder, flat capped end.
  const profile = [
    [-0.062, 0.014], [-0.035, 0.019], [0.00, 0.027],
    [0.04, 0.036], [0.075, 0.043], [0.105, 0.045],
    [0.135, 0.044], [0.165, 0.040], [0.195, 0.035], [0.205, 0.033],
  ];
  const points = profile.map(([y, radius]) => new THREE.Vector2(radius, y));
  const bulbGeometry = new THREE.LatheGeometry(points, 28);
  const bulb = new THREE.Mesh(bulbGeometry, colorMaterial);
  bulb.castShadow = true;
  group.add(bulb);

  // Base cap (flat black ring at the end of the bulb)
  const baseCap = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.012, 28), blackMaterial);
  baseCap.position.y = 0.211;
  baseCap.castShadow = true;
  group.add(baseCap);

  return group;
}

function createRing(_ballId: number, colorHex: string): THREE.Mesh {
  const material = new THREE.MeshStandardMaterial({ name: PROP_COLOUR_MATERIAL, color: colorHex, roughness: 0.6 });
  // Standard juggling ring: ~32cm outer diameter, ~3.6cm width, ~0.4cm thick
  // Torus first param is radius to center of tube: 16cm - 1.8cm = 14.2cm
  const geometry = new THREE.TorusGeometry(0.142, 0.018, 16, 64);
  // Scale Z down to flatten the tube into a disc (thickness ~ 2 * 0.018 * 0.22 = 0.0079m)
  geometry.scale(1, 1, 0.22);
  const ring = new THREE.Mesh(geometry, material);
  ring.castShadow = true;
  return ring;
}
