import * as THREE from "three";
import type { MillsDepth, PatternFit, Hand, ThrowEvent, ThrowStyle } from "../core/types";
import {
  DEFAULT_DWELL_BEATS,
  EARTH_GRAVITY_METRES_PER_SECOND_SQUARED,
} from "./physicalModel";

function getReleaseX(hand: Hand, width = releaseWidth): number {
  return hand === "left" ? width : -width;
}

// Receive outside the throwing column, then scoop inward during dwell. Four
// extra centimetres gives the pattern breathing room without nearing the
// anatomical reach limit, including the deterministic deviation on 9s.
function getCatchX(hand: Hand, width = catchWidth): number {
  return hand === "left" ? width : -width;
}

export const HAND_Y = 1.17;
export let currentPropType: "ball" | "club" | "ring" = "ball";
export function setPropType(type: "ball" | "club" | "ring") { currentPropType = type; }
export let currentThrowStyle: ThrowStyle = "standard";
export function setThrowStyle(style: ThrowStyle) { currentThrowStyle = style; }
export let outsideColumnWidth = 0.15;
export function setOutsideColumnWidth(width: number) { outsideColumnWidth = width; }
export let patternScale = 0.82;
export function setPatternScale(scale: number) { patternScale = scale; }
export let crossingSpacing = 0.010;
export function setCrossingSpacing(spacing: number) { crossingSpacing = spacing; }
export let dwellAdjustment = 0.0;
export function setDwellAdjustment(adj: number) { dwellAdjustment = adj; }
export let releaseWidth = 0.22;
export let catchWidth = 0.65;
export function setReleaseWidth(w: number) { releaseWidth = w; }
export function setCatchWidth(w: number) { catchWidth = w; }
/** Set for a pattern whose Mills Mess collides in its usual lanes (see patternFit). */
let millsDepth: MillsDepth | undefined;
export function setMillsDepth(depth: MillsDepth | undefined) { millsDepth = depth; }
/** The sliders' defaults. */
export const USUAL_FIT: Readonly<PatternFit> = {
  patternScale: 0.82, catchWidth: 0.65, releaseWidth: 0.22, crossingSpacing: 0.010, dwell: 0,
};
export function liveFit(): PatternFit {
  return { patternScale, catchWidth, releaseWidth, crossingSpacing, dwell: dwellAdjustment, millsDepth };
}
export function setLiveFit(fit: PatternFit): void {
  ({ patternScale, catchWidth, releaseWidth, crossingSpacing, dwell: dwellAdjustment, millsDepth } = fit);
}
/**
 * The catch width, in centimetres, a pattern starts with on the Catch width slider. Balls
 * of up to four are caught at 42 cm, closer in than the clubs' 65 cm, which looked far
 * too wide; the width then opens with the count, 50 cm for five, 53 for six and 55 for
 * seven, and eight and more keep 65.
 */
export function defaultCatchWidthCm(prop: "ball" | "club" | "ring", ballCount: number): number {
  if (prop !== "ball") return 65;
  if (ballCount <= 4) return 42;
  return ({ 5: 50, 6: 53, 7: 55 } as Record<number, number>)[ballCount] ?? 65;
}
// Keep throws and catches clearly in front of the torso. This gives the
// forearms room to swing while the upper arms remain relaxed at the sides.
const JUGGLING_PLANE_Z = 0.36;
const CLUB_JUGGLING_PLANE_Z = 0.50;
const CLUB_RELEASE_CENTRE_Y = 1.32;
const CLUB_CATCH_CENTRE_Y = 1.50;
const MAX_CATCH_HAND_SPEED = 0.9;
const MAX_RELEASE_HAND_SPEED = 3.2;
const CATCH_VELOCITY_TRANSFER = 0.18;
/**
 * The overhead stroke is a short press from neck height, so its hand moves slower
 * than a cascade's scoop. A faster hand carried the Hermite path into a deep dip
 * before each tall throw, which folded the arm in against the shoulder.
 */
const MAX_OVERHEAD_HAND_SPEED = 1.5;
const MAX_CATCH_TRACKING_CORRECTION = 0.18;
/** How far the hand goes after a throw with a planned landing error (see skill.ts). */
const MAX_STRAY_REACH = 0.5;

export function handPosition(
  hand: Hand,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  // Every style rests in the cascade stance, a backcross included: props held in
  // front, elbows in at the sides. The first backcross swings back from here the
  // way every backcross carry does from a front catch.
  return target.set(
    (getReleaseX(hand) + getCatchX(hand)) / 2,
    currentPropType === "club"
      ? (CLUB_RELEASE_CENTRE_Y + CLUB_CATCH_CENTRE_Y) / 2
      : HAND_Y,
    currentPropType === "club" ? CLUB_JUGGLING_PLANE_Z : JUGGLING_PLANE_Z,
  );
}

export function releasePosition(
  hand: Hand,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  return target.set(
    getReleaseX(hand),
    currentPropType === "club" ? CLUB_RELEASE_CENTRE_Y : HAND_Y,
    currentPropType === "club" ? CLUB_JUGGLING_PLANE_Z : JUGGLING_PLANE_Z,
  );
}

export function catchPosition(
  hand: Hand,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  return target.set(
    getCatchX(hand),
    currentPropType === "club" ? CLUB_CATCH_CENTRE_Y : HAND_Y + 0.045,
    currentPropType === "club" ? CLUB_JUGGLING_PLANE_Z : JUGGLING_PLANE_Z,
  );
}

/**
 * In a fountain (4, 6, 8) every throw stays in its own hand's column, so each hand's
 * rising prop passes its own falling one at the same height, and with the cascade's
 * release and catch points the columns were narrow: a six fountain passed props 14 cm
 * apart against a seven cascade's 26. A fountain line's throws leave a little further
 * inside and land a little further out, which opens each column's arc. Only a line
 * whose throws all stay in their hands does this: in a crossing pattern the inside is
 * where the other hand's props come across.
 */
const FOUNTAIN_RELEASE_INSET = 0.06;
const FOUNTAIN_CATCH_OUTSET = 0.04;

function isFountainThrow(event: ThrowEvent): boolean {
  return event.fountain === true && !event.cross && !event.synchronous &&
    event.sourceHand === event.destinationHand && !event.outside &&
    (event.style === undefined || event.style === "standard");
}

/**
 * How far out to each side an overhead throw is released and caught.
 *
 * In a cascade two props thrown a beat apart from opposite hands fly mirrored
 * arcs, and they pass each other at the same height with the gap between the
 * catch and the release between them. Caught only 8 cm outside the release, an
 * overhead 5 or 7 passed its props within one ball's width of each other at the
 * top, so the slightest error in a throw knocked two together and dropped them.
 * The gap is also where a crossing throw comes down past the other hand's
 * release: too narrow, and in 423 or 633 the 3 fell through the 4 or 6 just as
 * it went up. Released at 15 cm and caught at 40 cm, every preset pattern stays
 * apart, and the ball still sits on an upturned palm at the catch.
 */
const OVERHEAD_RELEASE_X = 0.15;
/**
 * How far a club's centre rises against the hand as a backcross whips it up in the fingers,
 * from hanging below the handle to standing above it: twice the handle-to-centre distance.
 * The hand's own path is the same as a ball's; the club carries on up from where it is.
 */
const CLUB_BACKCROSS_LIFT = 0;

/** How far round a club backcross has been whipped, 0 hanging to 1 standing, over its carry. */
function clubBackcrossTurn(progress: number): number {
  return THREE.MathUtils.smoothstep(minimumJerk(THREE.MathUtils.clamp(progress, 0, 1)), 0.15, 1);
}

/**
 * How far a club's centre has risen against the hand for that turn, 0 to 1. The forearm only
 * lifts the club late in the carry, so the centre rises late too: risen early, it asked for
 * the hand high behind the back while the club still hung, and the elbow went up behind.
 */
function clubBackcrossWhip(progress: number): number {
  return clubBackcrossTurn(progress) ** 2;
}
const OVERHEAD_CATCH_X = 0.40;

/**
 * A same-hand overhead throw (the 4 of 423, every throw of a 6 fountain) rises
 * and falls in its own hand's column, so a column only as wide as the crossing
 * throws' gap passed a rising prop within centimetres of a falling one. It
 * leaves a little further in, lands a little further out, and travels in a lane
 * in front of the crossing throws, which come down through that column.
 */
const OVERHEAD_SAME_HAND_INSET = 0.04;
const OVERHEAD_SAME_HAND_OUTSET = 0.10;
const OVERHEAD_SAME_HAND_DEPTH = 0.08;
/**
 * Overhead throws of different heights travel in different depth lanes, the
 * taller ones further forward: in 753 or 645 the low throw is still on its way
 * down past a hand as that hand presses a tall one up through the same spot.
 * Per throw height above or below the pattern's own, as its object count.
 */
const OVERHEAD_DEPTH_PER_HEIGHT = 0.03;

/** The forward lane an overhead throw travels in, added to its release and catch. */
function overheadLaneDepth(event: ThrowEvent): number {
  const sameHand = event.sourceHand === event.destinationHand ? OVERHEAD_SAME_HAND_DEPTH : 0;
  const height = event.value - (event.patternBallCount ?? event.value);
  return sameHand + height * OVERHEAD_DEPTH_PER_HEIGHT;
}

/**
 * Where an overhead throw is caught and released, as the prop's centre.
 *
 * Footage of real overhead juggling with the elbows in shows the upper arm
 * raised forward, the elbow in front of the chest and the forearm upright, with
 * the hand at about neck height and roughly shoulder width apart. A ball sits on
 * the upturned palm, so its centre is at about chin height. A club is held by the
 * handle and leans up and back over the shoulder, so its centre is higher and
 * further back than the hand.
 */
function overheadPropPosition(x: number, isCatch: boolean, target: THREE.Vector3): THREE.Vector3 {
  const side = Math.sign(x) || 1;
  const sideways = side * (isCatch ? OVERHEAD_CATCH_X : OVERHEAD_RELEASE_X);
  if (currentPropType === "club") {
    return isCatch
      ? target.set(sideways, 1.74, 0.18)
      : target.set(sideways, 1.78, 0.12);
  }
  return isCatch
    ? target.set(sideways, 1.60, 0.28)
    : target.set(sideways, 1.64, 0.22);
}

/**
 * How close to the body an overhead throw may be released or caught. A routine's
 * depth lanes move some throws back towards the body at a line join; a standard
 * throw a forearm's length out in front has room for that, but a ball held palm up
 * at the neck pushed that far back needs the arm folded past its limit, and the
 * hand let go of it.
 */
function overheadMinimumDepth(): number {
  return currentPropType === "club" ? 0.08 : 0.16;
}

/**
 * An overhead club is wound back between the catch and the throw, the way an axe is
 * drawn back behind the head before it is thrown: the club's weight carries the hand
 * back and down beside the head after the catch, and the arm then drives it forward and
 * up into the release. Without it the club rose from in front of the face with nothing
 * behind it. How far the club's centre goes back, up and out at the top of the wind-up,
 * in metres, and when in the carry that is, as a share of it.
 */
const OVERHEAD_WINDUP_BACK = 0.26;
const OVERHEAD_WINDUP_UP = 0.16;
const OVERHEAD_WINDUP_OUT = 0.05;
const OVERHEAD_WINDUP_PEAK = 0.55;

/** How far into the wind-up an overhead club carry is, from 0 at the catch and release to 1. */
function overheadWindupEnvelope(progress: number): number {
  const t = THREE.MathUtils.clamp(progress, 0, 1);
  return t < OVERHEAD_WINDUP_PEAK
    ? minimumJerk(t / OVERHEAD_WINDUP_PEAK)
    : 1 - minimumJerk((t - OVERHEAD_WINDUP_PEAK) / (1 - OVERHEAD_WINDUP_PEAK));
}

/** Whether the carry from this catch winds a club back for an overhead throw. */
function windsUpOverhead(incomingEvent: ThrowEvent, nextEvent: ThrowEvent): boolean {
  return currentPropType === "club" &&
    !isNextHoldEvent(incomingEvent) && !isHoldEvent(nextEvent) &&
    isOverheadCatch(incomingEvent) && isOverheadThrow(nextEvent);
}

// Opposing synchronous throws occupy separate depth lanes. The receiving
// hand carries between lanes before its next release, avoiding an artificial
// head-on collision in otherwise valid crossing patterns.
export function eventReleasePosition(
  event: ThrowEvent,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  if (isHoldEvent(event)) {
    handPosition(event.sourceHand, target);
  } else {
    releasePosition(event.sourceHand, target);
    target.x = getReleaseX(event.sourceHand, event.fit?.releaseWidth);
    if (event.value > 3 && event.value % 2 !== 0) {
      target.x += Math.sign(target.x) * (event.value - 3) * (event.fit?.crossingSpacing ?? crossingSpacing);
    }
    if (isFountainThrow(event)) target.x -= Math.sign(target.x) * FOUNTAIN_RELEASE_INSET;
    const inside = event.crossingPair ? crossingGap(event.value).release : undefined;
    if (inside !== undefined) target.x = Math.sign(target.x) * inside;
    if (event.outside && (event.style === undefined || event.style === "standard")) {
      target.x = getCatchX(event.sourceHand, event.fit?.catchWidth);
      if (event.sourceHand === event.destinationHand) {
        target.x += Math.sign(target.x) * outsideColumnWidth;
      }
    }
    // An overhead throw is pressed up from the inside of the pattern with the
    // hand at neck height, the elbow forward under it and the palm turned up.
    if (event.value >= 3 && event.style === "overhead") {
      overheadPropPosition(target.x, false, target);
      if (event.sourceHand === event.destinationHand) target.x -= Math.sign(target.x) * OVERHEAD_SAME_HAND_INSET;
    }
    if (event.value >= 3 && event.style === "backcross" && event.sourceHand !== event.destinationHand) {
      // A club leaves from the small of the back, in line with a forearm swung across it from
      // an elbow kept in at the side: level, or a little down, like a cascade club leaving the
      // hand, only behind the back.
      if (currentPropType === "club") target.set(-Math.sign(target.x) * 0.17, 1.12, -0.35);
      else target.set(-Math.sign(target.x) * 0.15, 1.15, -0.45);
    }
    // A shoulder throw is the even-numbered backcross: the arm swings down and back on its
    // own side and releases behind the hip, so the prop comes up over the same shoulder.
    // A club hangs from the hand along the forearm there, so its centre is lower than a ball's.
    if (isShoulderThrow(event)) {
      const from = currentPropType === "club" ? SHOULDER_THROW_CLUB_RELEASE : SHOULDER_THROW_RELEASE;
      target.set(Math.sign(target.x) * from.x, from.y, from.z);
    }
    if (isMillsMessThrow(event)) {
      const role = millsMessRole(event.beat, event.sourceHand);
      const isClub = currentPropType === "club";
      const isLarge = currentPropType !== "ball";
      const offsets = millsMessOffsets(role, isClub);
      const baseX = isLarge ? MILLS_CLUB_RELEASE_X : MILLS_BALL_RELEASE_X;
      const heightExtra = Math.max(0, event.value - 3) * (isLarge ? 0.055 : 0.045);
      // In real Mills Mess the sweeping crossed-over throw releases slightly outside
      // while the under-arm throw releases tighter in; this also keeps adjacent arcs
      // in 5-object Mills Mess cleanly separated in flight.
      const roleExtra = role.crossed
        ? (isLarge ? 0.06 : 0.05)
        : role.under
          ? (isLarge ? -0.05 : -0.04)
          : 0;
      target.x = role.sideSign * (baseX + heightExtra + roleExtra);
      target.y += offsets.dy;
      target.z += offsets.dz + millsMessHandLaneDepth(event);
    }
    if (isAlbertThrow(event)) {
      // Albert (front-to-back): the hand swings low in front of the crotch, the club pointing down
      // and back under it (see ALBERT_RELEASE_Y). A club's arc starts further back than this,
      // behind the legs (see eventLaunchPosition).
      const side = event.sourceHand === "left" ? 1 : -1;
      const isClub = currentPropType === "club";
      target.set(-side * (isClub ? 0.10 : 0), isClub ? ALBERT_RELEASE_Y : 0.38, isClub ? ALBERT_RELEASE_Z : -0.26);
    }
    if (isTreblaThrow(event)) {
      // Trebla (reverse body throw): the arm hangs behind its own thigh, the hand at the base
      // of the buttocks, and the club points forward under the crotch. This is the club's centre
      // as it leaves, just below and in front of the crotch; the hand stays behind.
      const side = event.sourceHand === "left" ? 1 : -1;
      const isClub = currentPropType === "club";
      target.set(side * (isClub ? -0.01 : 0.03), isClub ? TREBLA_CLUB_RELEASE_Y : TREBLA_BALL_RELEASE_Y, isClub ? TREBLA_CLUB_RELEASE_Z : 0);
    }
  }
  if (event.synchronous) target.z += synchronousLane(event);
  target.z += event.depthOffset ?? 0;
  if (isOverheadThrow(event) && !isHoldEvent(event)) {
    target.z += overheadLaneDepth(event);
    target.z = Math.max(target.z, overheadMinimumDepth());
  }
  target.x *= event.fit?.patternScale ?? event.patternScale ?? patternScale;
  return target;
}

/**
 * Whether the hand catching this prop throws it next across the pattern from the
 * outside column, as a half shower's tall throws go: that prop is caught on the inside
 * and carried out. Before an outside throw back to the same hand (the 4 of 450, the 8
 * of 867) the catch stays where it is, or the prop comes down through the inside just
 * as that hand's own crossing throw goes up.
 */
function nextThrowCrossesOutside(event: ThrowEvent): boolean {
  if (!event.nextOutside) return false;
  return event.nextDestinationHand === undefined || event.nextDestinationHand !== event.destinationHand;
}

export function eventCatchPosition(
  event: ThrowEvent,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  if (isHoldEvent(event)) {
    handPosition(event.destinationHand, target);
  } else {
    catchPosition(event.destinationHand, target);
    target.x = getCatchX(event.destinationHand, event.fit?.catchWidth);
    if (event.value > 3 && event.value % 2 !== 0) {
      target.x += Math.sign(target.x) * (event.value - 3) * (event.fit?.crossingSpacing ?? crossingSpacing);
    }
    if (isFountainThrow(event)) target.x += Math.sign(target.x) * FOUNTAIN_CATCH_OUTSET;
    if (event.outside && event.sourceHand === event.destinationHand && (event.style === undefined || event.style === "standard")) {
      target.x = getCatchX(event.destinationHand, event.fit?.catchWidth);
      target.x += Math.sign(target.x) * outsideColumnWidth;
    } else if ((nextThrowCrossesOutside(event) || event.catchInside) && (event.style === undefined || event.style === "standard")) {
      target.x = getReleaseX(event.destinationHand, event.fit?.releaseWidth);
    }
    // The catch is a little further out and forward than the release, so the
    // stroke carries the prop in and back before pressing it up again. A prop
    // going on into a backcross is caught normally instead; see isOverheadCatch.
    if (isOverheadCatch(event)) {
      overheadPropPosition(target.x, true, target);
      if (event.sourceHand === event.destinationHand) target.x += Math.sign(target.x) * OVERHEAD_SAME_HAND_OUTSET;
    }
    // A shoulder throw comes down over its own shoulder in a vertical line, caught in front
    // at the width it was thrown from.
    if (isShoulderThrow(event)) {
      const line = currentPropType === "club" ? SHOULDER_THROW_CLUB_RELEASE.x : SHOULDER_THROW_RELEASE.x;
      target.set(Math.sign(target.x) * line, target.y, SHOULDER_THROW_CATCH_Z);
    }
    // Catch wide, on the receiving hand's side, so the arm can extend out to the
    // side instead of arriving cramped with the elbow driven up beside the ribs.
    if (event.value >= 3 && event.style === "backcross" && event.sourceHand !== event.destinationHand) target.set(Math.sign(target.x) * 0.62, 1.24, 0.28);
    if (isMillsMessCatch(event)) {
      const role = millsMessRole(event.catchBeat, event.destinationHand);
      const isClub = currentPropType === "club";
      const isLarge = currentPropType !== "ball";
      const offsets = millsMessOffsets(role, isClub);
      const catchExtra = Math.max(0, event.value - 3) * (isLarge ? 0.02 : 0.015);
      target.x = role.sideSign * ((isLarge ? MILLS_CLUB_CATCH_X : MILLS_BALL_CATCH_X) + catchExtra);
      // Level club catch base Y with release base Y so an under-arm catch never rises above an over-arm release.
      if (isClub) target.y = CLUB_RELEASE_CENTRE_Y - (role.crossed ? MILLS_CLUB_CATCH_DROP.crossed : MILLS_CLUB_CATCH_DROP.low);
      target.y += offsets.dy;
      target.z += offsets.dz + millsMessHandLaneDepth(event);
    }
    if (isAlbertThrow(event)) {
      // Caught far out in front at the top of the swing, the arm reaching out and the club lying
      // forward and a little up, as jugglers do; the next swing starts from here.
      const side = event.destinationHand === "left" ? 1 : -1;
      const isClub = currentPropType === "club";
      target.set(side * (isClub ? 0.47 : 0.36), isClub ? 1.02 : 0.94, isClub ? 1.05 : 0.58);
    }
    if (isTreblaThrow(event)) {
      // Trebla catch: an ordinary catch in front on the far side, low (about waist height)
      // and a little outside the knee.
      const side = event.destinationHand === "left" ? 1 : -1;
      const isClub = currentPropType === "club";
      target.set(side * (isClub ? 0.40 : 0.34), isClub ? 0.92 : 0.90, isClub ? 0.38 : 0.32);
    }
  }
  if (event.synchronous) target.z += synchronousLane(event);
  target.z += event.depthOffset ?? 0;
  if (!isHoldEvent(event) && isOverheadCatch(event)) {
    target.z += overheadLaneDepth(event);
    target.z = Math.max(target.z, overheadMinimumDepth());
  }
  target.x *= event.fit?.patternScale ?? event.patternScale ?? patternScale;
  return target;
}

const YAW_AXIS = new THREE.Vector3(0, 1, 0);

function rotatedByYaw(target: THREE.Vector3, yaw: number | undefined): THREE.Vector3 {
  return yaw ? target.applyAxisAngle(YAW_AXIS, yaw) : target;
}

// A throw's world path is aimed using the facing in force at its release and at
// its catch. For a turn the two differ, so the club travels a new arc that meets
// the hands once the juggler has turned. The hand's own targets stay in the
// juggler's local frame, which carries that same facing.
function ballReleasePosition(event: ThrowEvent, target = new THREE.Vector3()): THREE.Vector3 {
  return rotatedByYaw(eventLaunchPosition(event, target), event.yaw);
}

/**
 * Where a prop's ballistic arc starts. That is where the hand lets go, except for a Trebla:
 * there the hand stays behind the buttocks while the flick shoots the club forward out from
 * between the legs, so the arc starts in front of the body and the club eases out to it over
 * the first moment of flight (see sampleThrow). Thrown straight up from under the crotch, the
 * club rose through the belly and face.
 */
function eventLaunchPosition(event: ThrowEvent, target = new THREE.Vector3()): THREE.Vector3 {
  eventReleasePosition(event, target);
  const lead = launchLead(event);
  if (lead) target.add(lead);
  return target;
}

/**
 * How far from the hand a body throw's arc starts, in the juggler's frame, or undefined for
 * a throw whose arc starts in the hand. An Albert club leaves the bottom of the swing pointing
 * down and back and carries on back under the legs before it climbs behind the back.
 */
function launchLead(event: ThrowEvent): THREE.Vector3 | undefined {
  if (isTreblaThrow(event)) return treblaLaunchLead();
  if (isAlbertThrow(event) && currentPropType === "club") {
    return new THREE.Vector3(0, ALBERT_ARC_START_Y - ALBERT_RELEASE_Y, ALBERT_ARC_START_Z - ALBERT_RELEASE_Z);
  }
  return undefined;
}

/** How far in front of the hand a Trebla's arc starts, in the juggler's frame. */
function treblaLaunchLead(): THREE.Vector3 {
  return new THREE.Vector3(0, currentPropType === "club" ? 0.12 : 0.02, currentPropType === "club" ? 0.41 : 0.2);
}

/** How long a body-throw prop takes to shoot out from the hand onto its arc, in seconds. */
const BODY_THROW_LAUNCH_SECONDS = 0.12;

/**
 * How long a throw's prop takes to ease from the hand onto its arc, in seconds: 0 for a throw
 * whose arc starts in the hand. The renderer starts that ease from where the prop really is in
 * the hand, which the arm's own solve can put a little off the hand's path.
 */
export function launchEaseSeconds(event: ThrowEvent): number {
  return launchLead(event) ? BODY_THROW_LAUNCH_SECONDS : 0;
}

function ballCatchPosition(event: ThrowEvent, target = new THREE.Vector3()): THREE.Vector3 {
  return rotatedByYaw(eventCatchPosition(event, target), event.catchYaw ?? event.yaw);
}

function minimumJerk(progress: number): number {
  const t = THREE.MathUtils.clamp(progress, 0, 1);
  return 10 * t ** 3 - 15 * t ** 4 + 6 * t ** 5;
}

export function effectiveDwellBeats(throwValue: number, adjustment = dwellAdjustment): number {
  if (throwValue === 1) {
    // A 1 is a quick cross-body handoff, but still has visible flight.
    // It is thrown slightly early and caught relatively late in the beat.
    return 0.38;
  }
  let dwell = Math.min(DEFAULT_DWELL_BEATS, Math.max(throwValue - 0.15, 0));
  if (currentPropType === "club") {
    // A club is driven earlier than a ball, leaving a longer ballistic flight
    // and a visibly higher apex at the same siteswap value and tempo.
    dwell -= 0.22;
  }
  dwell += adjustment;
  return Math.max(0.1, dwell);
}

export function isBallInHand(event: ThrowEvent, beat: number): boolean {
  return isHoldEvent(event) ||
    beat < throwReleaseBeat(event) ||
    beat >= throwContactBeat(event);
}

/** The dwell for one event, honouring a schedule's per-event override. */
export function eventDwellBeats(event: ThrowEvent): number {
  return event.dwellBeats ?? effectiveDwellBeats(event.value, event.fit?.dwell);
}

export function isHoldEvent(event: ThrowEvent): boolean {
  return event.hold === true || (event.value === 2 && event.cross !== true);
}

export function isNextHoldEvent(event: ThrowEvent): boolean {
  return event.nextHold === true || (event.nextValue === 2 && event.nextCross !== true);
}

function cappedVelocity(
  velocity: THREE.Vector3,
  maximum: number,
): THREE.Vector3 {
  if (velocity.length() > maximum) {
    velocity.setLength(maximum);
  }
  return velocity;
}

export function effortFromVerticalVelocity(verticalVelocity: number): number {
  const apexRise =
    Math.max(verticalVelocity, 0) ** 2 /
    (2 * EARTH_GRAVITY_METRES_PER_SECOND_SQUARED);
  return THREE.MathUtils.clamp((apexRise - 0.22) / 2.2, 0, 1);
}

function signedDeterministicNoise(seed: number): number {
  let value = seed | 0;
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
  value ^= value >>> 16;
  return ((value >>> 0) / 0xffffffff) * 2 - 1;
}

function eventNoiseSeed(event: ThrowEvent): number {
  return Math.imul(event.beat | 0, 73856093) ^
    Math.imul(event.ballId + 1, 19349663) ^
    Math.imul(event.value, 83492791);
}

function competenceErrorScale(event: ThrowEvent): number {
  const competence = THREE.MathUtils.clamp(event.competence ?? 0.8, 0, 1);
  return (1 - competence) * 5;
}

export type ThrowTimingVariation = {
  dwellDeviationBeats: number;
  throwDelayBeats: number;
};

export function throwTimingVariation(event: ThrowEvent): ThrowTimingVariation {
  if (isHoldEvent(event)) {
    return { dwellDeviationBeats: 0, throwDelayBeats: 0 };
  }
  const errorScale = competenceErrorScale(event);
  if (errorScale === 0) {
    return { dwellDeviationBeats: 0, throwDelayBeats: 0 };
  }
  const seed = eventNoiseSeed(event);
  return {
    dwellDeviationBeats:
      signedDeterministicNoise(seed ^ 0x51f15e) * 0.008 * errorScale,
    throwDelayBeats:
      (0.008 + signedDeterministicNoise(seed ^ 0x17b7d1) * 0.003) *
      errorScale,
  };
}

/**
 * A short-lived cache for the two beats that depend only on an event. Looking for
 * a transition that keeps every prop apart samples the same flights many times,
 * and redoing this timing maths on each sample was the bulk of that cost. It is
 * only valid while the events and the settings are held still, so a read-only
 * sweep brackets itself with these two functions.
 */
type ThrowBeatCache = Map<ThrowEvent, CachedThrow>;
/**
 * What a sweep remembers about one event: its two beats, and, once asked for, where the
 * prop leaves the hand and how fast. Working those out is most of the cost of sampling a
 * flight, and a sweep samples every flight many times over.
 */
type CachedThrow = {
  releaseBeat: number;
  contactBeat: number;
  start?: THREE.Vector3;
  velocity?: THREE.Vector3;
  velocitySecondsPerBeat?: number;
};
let throwBeatCache: ThrowBeatCache | undefined;

export function beginThrowBeatCache(): void {
  throwBeatCache = new Map();
}

export function endThrowBeatCache(): void {
  throwBeatCache = undefined;
}

/** Both beats of one event, worked out together and remembered while a cache is open. */
function cachedThrowBeats(event: ThrowEvent): CachedThrow {
  const beats: CachedThrow = {
    releaseBeat: isHoldEvent(event) ? event.beat : computeThrowReleaseBeat(event),
    contactBeat: computeThrowContactBeat(event),
  };
  throwBeatCache?.set(event, beats);
  return beats;
}

export function throwReleaseBeat(event: ThrowEvent): number {
  if (isHoldEvent(event)) return event.beat;
  const cached = throwBeatCache?.get(event);
  if (cached !== undefined) return cached.releaseBeat;
  return cachedThrowBeats(event).releaseBeat;
}

export function throwContactBeat(event: ThrowEvent): number {
  const cached = throwBeatCache?.get(event);
  if (cached !== undefined) return cached.contactBeat;
  return cachedThrowBeats(event).contactBeat;
}

/**
 * The launch of a thrown prop, its release point and velocity, remembered while a sweep's
 * cache is open and worked out afresh otherwise. The vectors are shared: read, never change.
 */
function throwLaunch(event: ThrowEvent, secondsPerBeat: number): { start: THREE.Vector3; velocity: THREE.Vector3 } {
  if (!throwBeatCache) {
    return { start: ballReleasePosition(event), velocity: ballEventVelocity(event, secondsPerBeat, false) };
  }
  const cached = throwBeatCache.get(event) ?? cachedThrowBeats(event);
  cached.start ??= ballReleasePosition(event);
  if (cached.velocity === undefined || cached.velocitySecondsPerBeat !== secondsPerBeat) {
    cached.velocity = ballEventVelocity(event, secondsPerBeat, false);
    cached.velocitySecondsPerBeat = secondsPerBeat;
  }
  return { start: cached.start, velocity: cached.velocity };
}

/** A prop's launch velocity, as ballEventVelocity gives it, from the sweep's cache when one is open. */
export function cachedLaunchVelocity(event: ThrowEvent, secondsPerBeat: number, target = new THREE.Vector3()): THREE.Vector3 {
  if (isHoldEvent(event)) return target.set(0, 0, 0);
  return target.copy(throwLaunch(event, secondsPerBeat).velocity);
}

/**
 * The launch of a throw that is in free fall from the hand to the catch, at one tempo all the way. A body
 * throw that eases out of the hand, or a throw whose tempo changes on its way, gives undefined. The vectors
 * are shared: read, never change.
 */
export function freeFlight(event: ThrowEvent, secondsPerBeat: number): { start: THREE.Vector3; velocity: THREE.Vector3; secondsPerBeat: number } | undefined {
  if (event.tempoChanges || launchLead(event)) return undefined;
  const spb = event.secondsPerBeat ?? secondsPerBeat;
  return { ...throwLaunch(event, spb), secondsPerBeat: spb };
}

function computeThrowReleaseBeat(event: ThrowEvent): number {
  const timing = throwTimingVariation(event);
  let offset = timing.dwellDeviationBeats + timing.throwDelayBeats;

  const competence = THREE.MathUtils.clamp(event.competence ?? 0.8, 0, 1);
  const clumsiness = (1 - competence);
  if (event.sourceHand === "left") {
    offset += 0.05 * clumsiness; // left hand releases slightly late
  } else {
    offset -= 0.02 * clumsiness; // right hand releases slightly early
  }

  offset = THREE.MathUtils.clamp(offset, -0.05, 0.25);
  // A shoulder throw leaves the hand a little early, as the arm swings up behind, so it has
  // longer in the air for the same catch and goes up in a higher arc.
  if (isShoulderThrow(event)) offset -= SHOULDER_THROW_EARLY_BEATS;
  return event.beat + offset + (event.staggerBeats ?? 0) + pairStagger(event);
}

/**
 * How a crossing pair of clubs or rings gets past itself: `apart` is how many beats the left
 * hand's throw is ahead of the right's, and `lane` how far each flies from the middle, front to
 * back, in metres. Each throw is caught as much early or late as it was let go, so the two arcs
 * mirror each other with the same peak. A club's tumble as it crosses depends on the tempo, the
 * spins and how it left the hand, so its values are ones that clear at any angle: `release` lets
 * it go near the middle, to cross while it is rising fast and a short delay sets it well apart.
 */
function crossingGap(value: number): { apart: number; lane: number; release?: number } {
  if (currentPropType === "ball") return { apart: 0, lane: 0.045 };
  if (currentPropType === "ring") return { apart: 0.1, lane: 0.17 };
  return { apart: value <= 4 || value >= 10 ? 0.35 : 0.3, lane: 0.18, release: 0.075 };
}

function pairStagger(event: ThrowEvent): number {
  if (!event.crossingPair) return 0;
  return crossingGap(event.value).apart * (event.sourceHand === "left" ? -0.5 : 0.5);
}

/** How far behind or in front of the middle a synchronous throw flies, in metres. */
function synchronousLane(event: ThrowEvent): number {
  const lane = event.crossingPair ? crossingGap(event.value).lane : 0.045;
  return event.sourceHand === "left" ? -lane : lane;
}

/**
 * How much earlier a shoulder throw is let go than the beat it is thrown on. About 15%
 * higher an arc for a 4 at the default tempo; caught on its beat as ever.
 */
const SHOULDER_THROW_EARLY_BEATS = 0.22;

function computeThrowContactBeat(event: ThrowEvent): number {
  const competence = THREE.MathUtils.clamp(event.competence ?? 0.8, 0, 1);
  const clumsiness = (1 - competence);
  const seed = eventNoiseSeed(event) ^ 0x9a8b7c;

  let catchDelay = signedDeterministicNoise(seed) * 0.03 * clumsiness;
  if (event.destinationHand === "left") {
     catchDelay += 0.04 * clumsiness; // left hand catches slightly late
  } else {
     catchDelay -= 0.015 * clumsiness; // right hand catches slightly early
  }

  return event.catchBeat - eventDwellBeats(event) + catchDelay + pairStagger(event);
}

function eventFlightBeats(event: ThrowEvent): number {
  return Math.max(0.05, throwContactBeat(event) - throwReleaseBeat(event));
}

/** The seconds a throw has been in the air at a beat, through any tempo changes on the way. */
export function flightSeconds(event: ThrowEvent, beat: number, secondsPerBeat: number): number {
  let from = throwReleaseBeat(event);
  let spb = event.secondsPerBeat ?? secondsPerBeat;
  if (!event.tempoChanges) return (beat - from) * spb;
  let seconds = 0;
  for (const change of event.tempoChanges) {
    if (change.beat >= beat) break;
    if (change.beat > from) {
      seconds += (change.beat - from) * spb;
      from = change.beat;
    }
    spb = change.secondsPerBeat;
  }
  return seconds + (beat - from) * spb;
}

/** The beat a throw has been in the air this many seconds at: flightSeconds the other way round. */
export function flightBeatAt(event: ThrowEvent, seconds: number, secondsPerBeat: number): number {
  let beat = throwReleaseBeat(event);
  let spb = event.secondsPerBeat ?? secondsPerBeat;
  let left = seconds;
  for (const change of event.tempoChanges ?? []) {
    const until = Math.max(0, change.beat - beat) * spb;
    if (until >= left) break;
    left -= until;
    beat = Math.max(beat, change.beat);
    spb = change.secondsPerBeat;
  }
  return beat + left / spb;
}

/** How far through its flight a throw is at a beat, in time: 0 as it is let go, 1 as it is caught. */
export function flightProgress(event: ThrowEvent, beat: number): number {
  return flightSeconds(event, beat, 1) / flightDurationSeconds(event, 1);
}

function flightDurationSeconds(event: ThrowEvent, secondsPerBeat: number): number {
  if (!event.tempoChanges) return eventFlightBeats(event) * (event.secondsPerBeat ?? secondsPerBeat);
  return flightSeconds(event, throwReleaseBeat(event) + eventFlightBeats(event), secondsPerBeat);
}

export function throwVelocityDeviation(
  event: ThrowEvent,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  if (isHoldEvent(event)) {
    return target.set(0, 0, 0);
  }
  const errorScale = competenceErrorScale(event);
  // A perfectly competent throw has no deviation to add, and the noise is
  // multiplied by that scale anyway.
  if (errorScale === 0) {
    return target.set(0, 0, 0);
  }
  const seed = eventNoiseSeed(event);
  const verticalVariation = event.value >= 3 ? 0.08 + (event.value - 3) * 0.005 : 0.08;
  const lateralVariation =
    event.value >= 3
      ? 0.015 + (event.value - 3) * 0.012
      : 0.015;
  const depthVariation =
    event.value >= 3
      ? 0.015 + (event.value - 3) * 0.008
      : 0.015;
  return target.set(
    signedDeterministicNoise(seed) * lateralVariation * errorScale,
    signedDeterministicNoise(seed ^ 0x68bc21eb) * verticalVariation * errorScale,
    signedDeterministicNoise(seed ^ 0x2c1b3c6d) * depthVariation * errorScale,
  );
}

function velocityBetween(
  event: ThrowEvent,
  secondsPerBeat: number,
  atCatch: boolean,
  start: THREE.Vector3,
  end: THREE.Vector3,
  target: THREE.Vector3,
  errorYaw = 0,
): THREE.Vector3 {
  const durationSeconds = flightDurationSeconds(event, secondsPerBeat);
  target.copy(end).sub(start).multiplyScalar(1 / durationSeconds);
  target.y =
    (end.y - start.y +
      0.5 * EARTH_GRAVITY_METRES_PER_SECOND_SQUARED * durationSeconds ** 2) /
    durationSeconds;
  const deviation = throwVelocityDeviation(event);
  const maximumDeviation = 0.16 / durationSeconds;
  if (deviation.length() > maximumDeviation) deviation.setLength(maximumDeviation);
  if (event.landingError) {
    const { x, y, z } = event.landingError;
    deviation.set(x, y, z).applyAxisAngle(YAW_AXIS, errorYaw).divideScalar(durationSeconds);
  }
  target.add(deviation);
  if (atCatch) {
    target.y -=
      EARTH_GRAVITY_METRES_PER_SECOND_SQUARED * durationSeconds;
  }
  return target;
}

/** The throwing/catching hand's local velocity, in the juggler's own frame. */
export function eventVelocity(
  event: ThrowEvent,
  secondsPerBeat: number,
  atCatch: boolean,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  if (isHoldEvent(event)) {
    return target.set(0, 0, 0);
  }
  return velocityBetween(event, secondsPerBeat, atCatch, eventLaunchPosition(event), eventCatchPosition(event), target);
}

/** The prop's world velocity, aimed with its release and catch facings. */
export function ballEventVelocity(
  event: ThrowEvent,
  secondsPerBeat: number,
  atCatch: boolean,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  if (isHoldEvent(event)) {
    return target.set(0, 0, 0);
  }
  return velocityBetween(event, secondsPerBeat, atCatch, ballReleasePosition(event), ballCatchPosition(event), target,
    event.catchYaw ?? event.yaw ?? 0);
}

export function predictedCatchPosition(
  event: ThrowEvent,
  secondsPerBeat: number,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  if (isHoldEvent(event)) {
    return eventReleasePosition(event, target);
  }
  const spb = event.secondsPerBeat ?? secondsPerBeat;
  const durationSeconds = flightDurationSeconds(event, spb);
  target
    .copy(eventLaunchPosition(event))
    .addScaledVector(eventVelocity(event, spb, false), durationSeconds);
  target.y -=
    0.5 *
    EARTH_GRAVITY_METRES_PER_SECOND_SQUARED *
    durationSeconds ** 2;
  return target;
}

export function trackedCatchPosition(
  event: ThrowEvent,
  secondsPerBeat: number,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  const nominal = eventCatchPosition(event);
  const correction = predictedCatchPosition(event, secondsPerBeat)
    .sub(nominal);
  const reach = event.landingError ? MAX_STRAY_REACH : MAX_CATCH_TRACKING_CORRECTION;
  if (correction.length() > reach) {
    correction.setLength(reach);
  }
  return target.copy(nominal).add(correction);
}

export function catchMissDistance(
  event: ThrowEvent,
  secondsPerBeat: number,
): number {
  return predictedCatchPosition(event, secondsPerBeat).distanceTo(
    trackedCatchPosition(event, secondsPerBeat),
  );
}

function followingThrow(event: ThrowEvent): ThrowEvent {
  const value = event.nextValue ?? 3;
  return {
    style: event.nextStyle ?? event.style,
    outside: event.nextOutside,
    beat: event.catchBeat,
    value,
    sourceHand: event.destinationHand,
    destinationHand:
      event.nextDestinationHand ??
      (event.destinationHand === "left" ? "right" : "left"),
    ballId: event.ballId,
    catchBeat: event.nextCatchBeat ?? event.catchBeat + value,
    cross: event.nextCross,
    hold: event.nextHold,
    throwIndex: event.throwIndex === undefined ? undefined : event.throwIndex + 1,
    patternBallCount: event.patternBallCount,
    competence: event.nextCompetence ?? event.competence,
    landingError: event.nextLandingError,
    synchronous: event.nextSynchronous ?? event.synchronous,
    crossingPair: event.nextCrossingPair ? true : undefined,
    depthOffset: event.nextDepthOffset ?? event.depthOffset,
    fit: event.nextFit,
  };
}

/**
 * How fast the hand is travelling as it lets a prop go. The hand only follows the
 * prop part of the way, so it moves at about half the throw's own speed. An
 * overhead throw is a short press from neck height rather than a scoop, so its
 * hand moves slower still: at the full share it dipped to the shoulders before
 * every release, which pulled the elbow out to the side.
 */
function releaseHandVelocity(event: ThrowEvent, secondsPerBeat: number): THREE.Vector3 {
  const overhead = isOverheadThrow(event);
  const millsOver = isMillsMessThrow(event) && millsMessRole(event.beat, event.sourceHand).crossed;
  // A shoulder throw is bowled backwards: the arm swings down past the hip and on back and
  // up behind it, with the elbow in at the side, and lets go as the hand rises behind the
  // body. The prop goes on up in a high arc over the shoulder; the hand carries on back and
  // up a little, not after it.
  const shoulder = isShoulderThrow(event);
  if (shoulder) return SHOULDER_THROW_HAND_VELOCITY.clone();
  if (isAlbertThrow(event)) return ALBERT_THROW_HAND_VELOCITY.clone();
  if (isTreblaThrow(event)) return TREBLA_THROW_HAND_VELOCITY.clone();
  return cappedVelocity(
    eventVelocity(event, secondsPerBeat, false).multiplyScalar(overhead || shoulder ? 0.3 : millsOver ? (currentPropType === "club" ? MILLS_OVER_CLUB_HAND_SHARE : 0.22) : 0.48),
    overhead || (millsOver && currentPropType !== "club") ? MAX_OVERHEAD_HAND_SPEED : shoulder ? MAX_SHOULDER_HAND_SPEED : MAX_RELEASE_HAND_SPEED,
  );
}

/** The share of a crossed-over Mills Mess throw's own speed the hand is moving at as it lets go. */
const MILLS_OVER_CLUB_HAND_SHARE = 0.52;
/** How far a crossed-over Mills Mess club carry is lifted over the lower forearm, m. */
const MILLS_OVER_CLUB_LIFT = 0.12;
/** How far a crossed-over Mills Mess club carry is pushed forward, in front of the lower forearm, m. */
const MILLS_OVER_CLUB_FORWARD = 0.48;
/** The share of its release speed a lower Mills Mess club hand carries on with after the release. */
const MILLS_LOW_CLUB_FOLLOW = 0.4;
/** How fast the hand may be moving as it lets a shoulder throw go, m/s. */
const MAX_SHOULDER_HAND_SPEED = 0.6;
/** The hand's swing as it lets a shoulder throw go: back and up, along the arm's arc, m/s. */
const SHOULDER_THROW_HAND_VELOCITY = new THREE.Vector3(0, 1.3, -0.75);
/** The hand's swing as it bowls an Albert back and up between the legs, m/s. */
const ALBERT_THROW_HAND_VELOCITY = new THREE.Vector3(0, 1.6, -1.3);
/**
 * Where an Albert club's hand is on its path as it lets go: low in front of the crotch, just
 * short of where the arm can reach, so the hand is still swinging back and up through the
 * release and follows through after it. Aimed further back, the hand reached the end of its
 * reach early and stopped dead for a moment before every release.
 */
const ALBERT_RELEASE_Y = 0.36;
const ALBERT_RELEASE_Z = -0.11;
/** Where an Albert club's arc starts, behind the legs: it eases there from the hand. */
const ALBERT_ARC_START_Y = 0.36;
const ALBERT_ARC_START_Z = -0.72;
/** The hand's flick forward and up behind the buttocks on a Trebla release, m/s. */
const TREBLA_THROW_HAND_VELOCITY = new THREE.Vector3(0, 0.4, 0.5);
/**
 * A Trebla's forward lean: only a slight tilt, about 7 degrees. The body stays upright and the
 * knees bend instead (the stance's squat); leaning further pushed the shoulders forward, away
 * from the hand reaching behind the thigh.
 */
const TREBLA_HINGE = 0.1;
/**
 * An Albert's forward bend at the hips. Deep, as jugglers do it: it brings the shoulders
 * forward and down so the swinging arm angles back under the crotch instead of past the hip.
 */
const ALBERT_HINGE = 0.60;
/** Heights of the prop's centre as a Trebla leaves the hand, under the crotch. */
const TREBLA_CLUB_RELEASE_Y = 0.48;
const TREBLA_CLUB_RELEASE_Z = -0.1;
const TREBLA_BALL_RELEASE_Y = 0.56;

/**
 * Where a Trebla hand passes on its way between the catch in front and the release under the
 * crotch: first beside the outside of its own thigh, then behind it. The same points serve the
 * empty hand on its way back out, in the other order. They are prop centres, like every hand
 * target: a club hangs down along the forearm there, so the hand is about 20 cm higher.
 */
function treblaWaypoints(hand: Hand): [THREE.Vector3, THREE.Vector3] {
  const side = hand === "left" ? 1 : -1;
  const isClub = currentPropType === "club";
  return [
    new THREE.Vector3(side * (isClub ? 0.42 : 0.34), isClub ? 0.72 : 0.74, isClub ? -0.08 : -0.04),
    new THREE.Vector3(side * (isClub ? 0.06 : 0.18), isClub ? 0.56 : 0.66, isClub ? -0.28 : -0.22),
  ];
}

/**
 * A smooth path through several points at set fractions of the duration, with each inner
 * point's velocity taken from its neighbours (Catmull-Rom), so the hand never stops on one.
 */
function sampleWaypointPath(
  points: THREE.Vector3[],
  fractions: number[],
  startVelocity: THREE.Vector3,
  endVelocity: THREE.Vector3,
  elapsedSeconds: number,
  durationSeconds: number,
  target: THREE.Vector3,
): THREE.Vector3 {
  const times = fractions.map((f) => f * durationSeconds);
  const velocities = points.map((_, i) => {
    if (i === 0) return startVelocity;
    if (i === points.length - 1) return endVelocity;
    return points[i + 1].clone().sub(points[i - 1]).divideScalar(Math.max(times[i + 1] - times[i - 1], 1e-6));
  });
  let i = 0;
  while (i < points.length - 2 && elapsedSeconds > times[i + 1]) i++;
  return sampleHermite(points[i], points[i + 1], velocities[i], velocities[i + 1], elapsedSeconds - times[i], times[i + 1] - times[i], target);
}

/**
 * How fast the hand is travelling as it meets a falling prop: it gives a little
 * with the catch. An overhead catch gives less, for the same reason an overhead
 * release is slower: the hand stays up by the neck instead of sinking with the prop.
 */
function catchHandVelocity(event: ThrowEvent, secondsPerBeat: number): THREE.Vector3 {
  return cappedVelocity(
    eventVelocity(event, secondsPerBeat, true).multiplyScalar(CATCH_VELOCITY_TRANSFER),
    isOverheadCatch(event) ? MAX_OVERHEAD_HAND_SPEED * 0.3 : MAX_CATCH_HAND_SPEED,
  );
}

function sampleHermite(
  start: THREE.Vector3,
  end: THREE.Vector3,
  startVelocity: THREE.Vector3,
  endVelocity: THREE.Vector3,
  elapsedSeconds: number,
  durationSeconds: number,
  target: THREE.Vector3,
): THREE.Vector3 {
  const t = THREE.MathUtils.clamp(elapsedSeconds / durationSeconds, 0, 1);
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  const startTangent = startVelocity.clone().multiplyScalar(durationSeconds);
  if (startTangent.lengthSq() > 2.25) startTangent.setLength(1.5);

  const endTangent = endVelocity.clone().multiplyScalar(durationSeconds);
  if (endTangent.lengthSq() > 2.25) endTangent.setLength(1.5);

  return target
    .copy(start)
    .multiplyScalar(h00)
    .addScaledVector(startTangent, h10)
    .addScaledVector(end, h01)
    .addScaledVector(endTangent, h11);
}

function applyClubArmFollowThrough(
  position: THREE.Vector3,
  beat: number,
  releaseEvent: ThrowEvent,
): THREE.Vector3 {
  // A backcross recoils outward and behind after the release; its recovery path
  // already provides that, so the forward cascade follow-through must not fight
  // it. Adding it here pushed the hand forward and reversed the path mid-swing,
  // which flipped the elbow to the far IK branch. The decision follows the throw
  // that was released rather than the selected style, so a throw keeps its own
  // follow-through while the rest of the pattern changes style around it.
  const backcross = releaseEvent.style === "backcross" &&
    releaseEvent.value >= 3 &&
    releaseEvent.sourceHand !== releaseEvent.destinationHand;
  if (currentPropType !== "club" || backcross || isAlbertThrow(releaseEvent) || isTreblaThrow(releaseEvent) || isMillsMessThrow(releaseEvent)) return position;
  const durationBeats = 0.58;
  const progress = THREE.MathUtils.clamp(
    (beat - throwReleaseBeat(releaseEvent)) / durationBeats,
    0,
    1,
  );
  const envelope = Math.sin(progress * Math.PI) ** 2;
  // Extend forward and settle slightly after release. Because the hand and
  // club axes follow the forearm, this motion is driven by the elbow/shoulder
  // and leaves a shallow, straight wrist-to-forearm follow-through.
  position.z += 0.14 * envelope;
  position.y -= 0.19 * envelope;
  return position;
}

function sampleCarry(
  incomingEvent: ThrowEvent,
  beat: number,
  secondsPerBeat: number,
  target = new THREE.Vector3(),
  heldCount = 1,
): THREE.Vector3 {
  const catchBeat = throwContactBeat(incomingEvent);
  const nextEvent = followingThrow(incomingEvent);
  const dwellBeats = throwReleaseBeat(nextEvent) - catchBeat;
  const durationSeconds = Math.max(dwellBeats * secondsPerBeat, 0.001);
  const elapsedSeconds = (beat - catchBeat) * secondsPerBeat;
  const hand = incomingEvent.destinationHand;
  const incomingSpb = incomingEvent.secondsPerBeat ?? secondsPerBeat;
  const incomingVelocity = catchHandVelocity(incomingEvent, incomingSpb);
  const terminalCatch = isNextHoldEvent(incomingEvent);
  const rawOutgoingVelocity = eventVelocity(
    nextEvent,
    secondsPerBeat,
    false,
  );
  const incomingEffort = effortFromVerticalVelocity(
    Math.abs(eventVelocity(incomingEvent, incomingSpb, true).y),
  );
  const outgoingEffort = effortFromVerticalVelocity(
    rawOutgoingVelocity.y,
  );
  const outgoingVelocity = releaseHandVelocity(nextEvent, secondsPerBeat);

  const progress = THREE.MathUtils.clamp(
    elapsedSeconds / durationSeconds,
    0,
    1,
  );

  const catchPosition = trackedCatchPosition(incomingEvent, incomingSpb);
  const release = terminalCatch ? handPosition(hand) : eventReleasePosition(nextEvent);
  const backcross = !terminalCatch && nextEvent.style === "backcross" && nextEvent.value >= 3 && nextEvent.sourceHand !== nextEvent.destinationHand;
  // Overhead throwing keeps the hand up in the overhead position between throws:
  // there is no scoop down to the chest, and the stroke travels backwards from
  // the outside catch to the inside release. Dropping the hand instead steepens
  // the forearm until the palm has no roll at all, and the hand rolls inwards
  // towards the head.
  const overhead = !terminalCatch && nextEvent.style === "overhead" && nextEvent.value >= 3;
  const millsOverNext = !terminalCatch && isMillsMessThrow(nextEvent) && millsMessRole(nextEvent.beat, hand).crossed;
  const shoulderNext = !terminalCatch && isShoulderThrow(nextEvent);
  const albertNext = !terminalCatch && isAlbertThrow(nextEvent);
  const treblaNext = !terminalCatch && isTreblaThrow(nextEvent);
  if (albertNext) {
    // Albert (front-to-back): the pendulum swing from the catch out in front, down low in front
    // of the shorts (z = +0.46) and back between the legs to the release.
    const side = hand === "left" ? 1 : -1;
    const isClub = currentPropType === "club";
    const waypoint = new THREE.Vector3(-side * (isClub ? 0.08 : 0), isClub ? 0.32 : 0.44, 0.46);
    // Matched to the short way left to the release: faster, the hand overshot and crawled to it.
    const tangent = new THREE.Vector3(0, -0.05, -0.9);
    const split = durationSeconds * 0.52;
    if (elapsedSeconds < split) sampleHermite(catchPosition, waypoint, incomingVelocity, tangent, elapsedSeconds, split, target);
    else sampleHermite(waypoint, release, tangent, outgoingVelocity, elapsedSeconds - split, durationSeconds - split, target);
  } else if (treblaNext) {
    // Trebla: from the catch in front, the straight arm swings down past the outside of its own
    // thigh and on behind it, then the club tips forward under the crotch to the release.
    const [outside, behind] = treblaWaypoints(hand);
    sampleWaypointPath(
      [catchPosition, outside, behind, release],
      [0, 0.4, 0.75, 1],
      incomingVelocity.clone().multiplyScalar(0.35),
      outgoingVelocity,
      elapsedSeconds,
      durationSeconds,
      target,
    );
  } else if (shoulderNext) {
    // The arm swings like a pendulum: down from the catch to hang straight below the
    // shoulder, then on back and up to the release.
    const side = Math.sign(handPosition(hand).x);
    const waypoint = new THREE.Vector3(side * (currentPropType === "club" ? SHOULDER_THROW_CLUB_RELEASE.x : SHOULDER_THROW_RELEASE.x) * (nextEvent.patternScale ?? patternScale),
      currentPropType === "club" ? 0.60 : 0.80, -0.10);
    const tangent = new THREE.Vector3(0, 0, -1.8);
    const split = durationSeconds * 0.5;
    if (elapsedSeconds < split) sampleHermite(catchPosition, waypoint, incomingVelocity, tangent, elapsedSeconds, split, target);
    else sampleHermite(waypoint, release, tangent, outgoingVelocity, elapsedSeconds - split, durationSeconds - split, target);
  } else if (backcross) {
    // Carry low beside the hip, so the forearm drops and the club hangs pointing
    // at the ground, before folding up to a 90 degree elbow and releasing. A
    // direct interpolation from the front catch to the rear release cuts through
    // the torso instead.
    const side = Math.sign(handPosition(hand).x);
    // A club hangs from a hand let down beside the hip on an elbow kept in at the side; the
    // forearm then pivots it back and up across the back. Held out behind at a ball's
    // waypoint, the club hanging under the hand drew the elbow up and back behind the body.
    const waypoint = currentPropType === "club"
      ? new THREE.Vector3(side * 0.30, 0.62, -0.20)
      : new THREE.Vector3(side * 0.35, 0.95, -0.35);
    const tangent = new THREE.Vector3(-side * 2.0, 0.5, -2.0);
    const split = durationSeconds * 0.55;
    // The hand follows the same path for a club as for a ball; the club stands up from it.
    const lift = currentPropType === "club" ? CLUB_BACKCROSS_LIFT : 0;
    const handRelease = release.clone();
    handRelease.y -= lift;
    if (elapsedSeconds < split) sampleHermite(catchPosition, waypoint, incomingVelocity, tangent, elapsedSeconds, split, target);
    else sampleHermite(waypoint, handRelease, tangent, outgoingVelocity, elapsedSeconds - split, durationSeconds - split, target);
    target.y += lift * clubBackcrossWhip(progress);
  } else {
    sampleHermite(catchPosition, release, incomingVelocity, outgoingVelocity, elapsedSeconds, durationSeconds, target);
  }
  if (windsUpOverhead(incomingEvent, nextEvent)) {
    const windup = overheadWindupEnvelope(progress);
    const side = Math.sign(handPosition(hand).x) || 1;
    target.x += side * OVERHEAD_WINDUP_OUT * windup * (nextEvent.patternScale ?? patternScale);
    target.y += OVERHEAD_WINDUP_UP * windup;
    target.z -= OVERHEAD_WINDUP_BACK * windup;
  }

  // Catching based on weight of ball (incoming velocity) and stacking.
  const combinedEffort = terminalCatch
    ? incomingEffort * 0.82
    : incomingEffort * 0.4 + outgoingEffort * 0.6;

  // A real scoop drops slowly to absorb, then accelerates sharply upwards to launch.
  // Shift the peak of the dip later in the dwell time based on effort.
  const peakTime = 0.5 + 0.2 * Math.min(combinedEffort * 1.5, 1);
  const skewedProgress = progress < peakTime
    ? 0.5 * (progress / peakTime)
    : 0.5 + 0.5 * ((progress - peakTime) / (1 - peakTime));
  const loadingEnvelope = Math.sin(skewedProgress * Math.PI) ** 2;

  // The hand follows a compact oval during dwell. Higher throws enlarge it,
  // but the movement remains primarily in the forearm instead of pumping the
  // entire arm vertically or flaring the elbow away from the torso.
  const clubThrowScale = currentPropType === "club" ? 1.28 : 1;
  target.y -=
    (0.030 +
      (overhead ? 0.03 : millsOverNext ? 0.02 : backcross ? 0.07 : shoulderNext || albertNext || treblaNext ? 0 : 0.22) * combinedEffort +
      (heldCount - 1) * 0.02) *
    loadingEnvelope *
    clubThrowScale;
  if (millsOverNext) {
    // Arc the crossed-over carry gently over and in front of the lower forearm instead of dipping into it.
    // A club's lift and forward push fade out flat into the release, so they leave the hand's
    // throw alone: on the plain arc the lift was sinking at the release and the hand let go
    // moving down while the club went up.
    const arc = currentPropType === "club" ? Math.sin(progress * Math.PI) ** 2 : Math.sin(progress * Math.PI);
    target.y += (currentPropType === "club" ? MILLS_OVER_CLUB_LIFT : 0.04) * arc;
    target.z += (currentPropType === "club" ? MILLS_OVER_CLUB_FORWARD : 0.03) * arc;
  }
  target.z -=
    (0.013 + 0.03 * outgoingEffort) *
    loadingEnvelope *
    clubThrowScale;
  // A club caught overhead is already coming down from the neck to the next
  // release, so it has no fall of its own to absorb and skips the downswing. With
  // it, the hand sank to the hip with the club still leaning back from the catch.
  if (currentPropType === "club" && !backcross && !overhead && !shoulderNext && !albertNext && !treblaNext && !isOverheadCatch(incomingEvent)) {
    // Absorb the catch through a rounded, arm-driven downswing. Keeping the
    // low point near the middle of dwell gives the elbow time to fold instead
    // of snapping a nearly straight arm down immediately after contact.
    const downswingPeak = 0.50;
    const downswingEnvelope = progress < downswingPeak
      ? minimumJerk(progress / downswingPeak)
      : 1 - minimumJerk((progress - downswingPeak) / (1 - downswingPeak));
    target.y -= 0.26 * downswingEnvelope;
    target.z -= 0.085 * downswingEnvelope;
  }
  return target;
}

/**
 * How far a hold's scoop sinks below the carry position: half the stroke the prop's
 * own dwell makes, driven by the throw the hold is preparing rather than by the
 * catch, so a taller throw is scooped deeper. A club's dwell carries it down and up
 * through an arm-driven downswing, a ball's is the loading dip alone, and half is
 * enough because a hold is not a throw - the hand is already rising again by the
 * time the release comes. A hold shorter than that throw's own dwell gets a
 * proportionally shorter scoop, so a fast pattern cannot snap the arm through a
 * whole stroke.
 */
function holdScoopDepth(
  nextThrow: ThrowEvent,
  holdBeats: number,
  secondsPerBeat: number,
): number {
  const effort = effortFromVerticalVelocity(
    eventVelocity(nextThrow, secondsPerBeat, false).y,
  );
  const clubScale = currentPropType === "club" ? 1.28 : 1;
  const downswing = currentPropType === "club" ? 0.26 : 0;
  const loading = (0.03 + 0.2 * effort) * clubScale;
  const dwellShare = THREE.MathUtils.clamp(
    holdBeats / eventDwellBeats(nextThrow),
    0.3,
    1,
  );
  return 0.5 * (downswing + loading) * dwellShare;
}

function sampleHold(
  event: ThrowEvent,
  beat: number,
  secondsPerBeat: number,
  target = new THREE.Vector3(),
  holdIndex = 0,
  totalHeld = 1,
): THREE.Vector3 {
  if (isNextHoldEvent(event)) {
    return handPosition(event.sourceHand, target);
  }
  const nextThrow = followingThrow(event);
  const holdBeats = Math.max(throwReleaseBeat(nextThrow) - event.beat, 0.001);
  const progress = THREE.MathUtils.clamp((beat - event.beat) / holdBeats, 0, 1);
  const releaseVelocity = releaseHandVelocity(nextThrow, secondsPerBeat);
  const preparationBeats = Math.min(0.42, holdBeats * 0.3);
  const settlingBeats = Math.max(holdBeats - preparationBeats, 0.001);
  const elapsedBeats = progress * holdBeats;
  // The hand absorbs the catch with the scoop a dwell makes and is already rising
  // when the next throw leaves it. Parking it at the carry position until the
  // release flick - which is what this sampler used to do, because the hold's own
  // release position *is* the carry position - made the club look flung out of a
  // hand that had not moved.
  const rest = handPosition(event.sourceHand);
  const scoop = rest.clone();
  scoop.y -= holdScoopDepth(nextThrow, holdBeats, secondsPerBeat);
  if (elapsedBeats < settlingBeats) {
    sampleHermite(
      rest,
      scoop,
      new THREE.Vector3(),
      new THREE.Vector3(),
      elapsedBeats * secondsPerBeat,
      settlingBeats * secondsPerBeat,
      target,
    );
  } else {
    sampleHermite(
      scoop,
      eventReleasePosition(nextThrow),
      new THREE.Vector3(),
      releaseVelocity,
      (elapsedBeats - settlingBeats) * secondsPerBeat,
      preparationBeats * secondsPerBeat,
      target,
    );
  }

  if (totalHeld > 1) {
    const offsetZ = 0.032; 
    const offsetY = 0.025; 
    target.z += holdIndex * offsetZ;
    target.y += holdIndex * offsetY;
  }

  // This compact loop has zero endpoint slope, so a held 2 cannot inject a
  // sideways/depth jerk just as the next real throw begins.
  target.z +=
    0.026 *
    Math.sin(progress * Math.PI) ** 2 *
    Math.cos(progress * Math.PI);
  return target;
}

function sampleColdStartCarry(
  event: ThrowEvent,
  previousEvent: ThrowEvent | undefined,
  beat: number,
  secondsPerBeat: number,
  target: THREE.Vector3,
): THREE.Vector3 {
  const releaseBeat = throwReleaseBeat(event);
  const preparationBeats = 1.2;
  const preparationStart = releaseBeat - preparationBeats;
  if (beat <= preparationStart) {
    if (previousEvent) {
      const recoveryBeats = Math.max(
        preparationStart - throwReleaseBeat(previousEvent),
        0.01,
      );
      const recoverySeconds = recoveryBeats * secondsPerBeat;
      return sampleHermite(
        eventReleasePosition(event),
        handPosition(event.sourceHand),
        releaseHandVelocity(previousEvent, secondsPerBeat),
        new THREE.Vector3(),
        THREE.MathUtils.clamp(
          (beat - throwReleaseBeat(previousEvent)) * secondsPerBeat,
          0,
          recoverySeconds,
        ),
        recoverySeconds,
        target,
      );
    }
    return handPosition(event.sourceHand, target);
  }
  const durationSeconds = preparationBeats * secondsPerBeat;
  const elapsedSeconds = THREE.MathUtils.clamp(
    (beat - preparationStart) * secondsPerBeat,
    0,
    durationSeconds,
  );
  const releaseVelocity = releaseHandVelocity(event, secondsPerBeat);
  sampleHermite(
    handPosition(event.sourceHand),
    eventReleasePosition(event),
    new THREE.Vector3(),
    releaseVelocity,
    elapsedSeconds,
    durationSeconds,
    target,
  );
  const progress = elapsedSeconds / durationSeconds;
  target.y -= 0.025 * Math.sin(progress * Math.PI) ** 2;
  return target;
}

function sampleTerminalSettle(
  event: ThrowEvent,
  beat: number,
  target: THREE.Vector3,
): THREE.Vector3 {
  const progress = minimumJerk((beat - event.beat) / 1.2);
  return target
    .copy(handPosition(event.sourceHand))
    .lerp(handPosition(event.sourceHand), progress);
}

export function sampleThrow(
  event: ThrowEvent,
  beat: number,
  secondsPerBeat: number,
  target = new THREE.Vector3(),
  heldCount = 1,
): THREE.Vector3 {
  if (isHoldEvent(event)) {
    // A held prop stays in the hand.
    return rotatedByYaw(target.copy(eventReleasePosition(event)), event.catchYaw ?? event.yaw);
  }

  const spb = event.secondsPerBeat ?? secondsPerBeat;
  const releaseBeat = throwReleaseBeat(event);
  const contactBeat = throwContactBeat(event);
  const elapsedBeats = THREE.MathUtils.clamp(beat - releaseBeat, 0, eventFlightBeats(event));
  // Sampled many times over while a routine is built, so the usual throw takes the short way.
  const elapsedSeconds = event.tempoChanges ? flightSeconds(event, releaseBeat + elapsedBeats, spb) : elapsedBeats * spb;

  if (beat > contactBeat) {
    // The carry after the catch is in the juggler's local frame, so it is turned
    // into the catch frame; otherwise a half turn's path line would sweep from the
    // new side back across the body to the old one. Exactly on contact the prop is
    // still on its parabola, so the flight endpoint is used there.
    return rotatedByYaw(sampleCarry(event, beat, secondsPerBeat, target, heldCount), event.catchYaw ?? event.yaw);
  }

  const { start, velocity } = throwLaunch(event, spb);
  target.copy(start).addScaledVector(velocity, elapsedSeconds);
  target.y -=
    0.5 *
    EARTH_GRAVITY_METRES_PER_SECOND_SQUARED *
    elapsedSeconds ** 2;
  if (launchLead(event) && elapsedSeconds < BODY_THROW_LAUNCH_SECONDS) {
    // Leaves from the hand behind the buttocks and shoots forward onto the arc: the club
    // eases from the hand onto the arc, rise and all, so it comes out low and forward from
    // between the legs before it climbs.
    const handPoint = rotatedByYaw(eventReleasePosition(event), event.yaw);
    const onArc = 1 - (1 - elapsedSeconds / BODY_THROW_LAUNCH_SECONDS) ** 2;
    target.sub(handPoint).multiplyScalar(onArc).add(handPoint);
  }
  return target;
}

export function sampleHandTarget(
  hand: Hand,
  outgoingEvents: ThrowEvent[],
  incomingByReleaseBeat: Map<number, ThrowEvent>,
  beat: number,
  secondsPerBeat: number,
  target = new THREE.Vector3(),
  heldCount = 1,
): THREE.Vector3 {
  const nextIndex = outgoingEvents.findIndex((event) => throwReleaseBeat(event) >= beat);
  if (nextIndex < 0) {
    const lastEvent = outgoingEvents.at(-1);
    if (lastEvent && isHoldEvent(lastEvent) && lastEvent.catchBeat === Infinity) {
      return sampleTerminalSettle(lastEvent, beat, target);
    }
    if (lastEvent && beat < throwReleaseBeat(lastEvent) + 0.75) {
      const durationSeconds = 0.75 * secondsPerBeat;
      sampleHermite(
        eventReleasePosition(lastEvent),
        handPosition(lastEvent.sourceHand),
        releaseHandVelocity(lastEvent, secondsPerBeat),
        new THREE.Vector3(),
        (beat - throwReleaseBeat(lastEvent)) * secondsPerBeat,
        durationSeconds,
        target,
      );
      return applyClubArmFollowThrough(target, beat, lastEvent);
    }
    return handPosition(hand, target);
  }

  const nextEvent = outgoingEvents[nextIndex];
  const previousEvent = outgoingEvents[nextIndex - 1];

  if (
    previousEvent && isHoldEvent(previousEvent) &&
    beat >= throwReleaseBeat(previousEvent) &&
    beat < throwReleaseBeat(nextEvent)
  ) {
    // An opening hold is a prop held before the routine began: the hands have
    // settled, so its throw gets the full down-and-up scoop, the way the arms
    // swing for any other throw. A timed hold inside a pattern keeps its own
    // shallow preparation.
    if (!previousEvent.openingHold) {
      return sampleHold(previousEvent, beat, secondsPerBeat, target);
    }
    const release = throwReleaseBeat(nextEvent);
    const dwell = eventDwellBeats(nextEvent);
    if (beat < release - dwell) {
      return sampleHold(previousEvent, beat, secondsPerBeat, target);
    }
    const lifted: ThrowEvent = { ...previousEvent, beat: release - dwell, catchBeat: release };
    return sampleCarry(lifted, beat, secondsPerBeat, target, heldCount);
  }

  const incomingEvent = incomingByReleaseBeat.get(nextEvent.beat);
  if (!incomingEvent && !isHoldEvent(nextEvent)) {
    return sampleColdStartCarry(
      nextEvent,
      previousEvent,
      beat,
      secondsPerBeat,
      target,
    );
  }
  const dwellBeats = incomingEvent
    ? eventDwellBeats(incomingEvent)
    : DEFAULT_DWELL_BEATS;
  const catchBeat = incomingEvent ? throwContactBeat(incomingEvent) : nextEvent.beat - dwellBeats;

  if (incomingEvent && isHoldEvent(incomingEvent)) {
    // An opening hold is a prop held before the routine began, and this is the
    // path its throw takes whenever the hand holds more than one prop: the hold
    // that owns the prop is the incoming event, not the previous outgoing one.
    // It gets the same down-and-up scoop as any other throw; a timed hold inside
    // a pattern keeps its own shallow preparation.
    if (!incomingEvent.openingHold) {
      return sampleHold(incomingEvent, beat, secondsPerBeat, target);
    }
    const release = throwReleaseBeat(nextEvent);
    const dwell = eventDwellBeats(nextEvent);
    if (beat < release - dwell) {
      return sampleHold(incomingEvent, beat, secondsPerBeat, target);
    }
    const lifted: ThrowEvent = { ...incomingEvent, beat: release - dwell, catchBeat: release };
    return sampleCarry(lifted, beat, secondsPerBeat, target, heldCount);
  }
  if (incomingEvent && beat >= catchBeat) {
    return sampleCarry(incomingEvent, beat, secondsPerBeat, target, heldCount);
  }

  const recoveryStart = previousEvent ? throwReleaseBeat(previousEvent) : catchBeat - 1;
  const maxRecoveryBeats = 1.25;
  const incomingSpb = incomingEvent?.secondsPerBeat ?? secondsPerBeat;
  const catchVelocity = incomingEvent
    ? catchHandVelocity(incomingEvent, incomingSpb)
    : new THREE.Vector3(0, -0.35, 0);

  if (catchBeat - recoveryStart > maxRecoveryBeats + 0.75) {
    if (beat < catchBeat - maxRecoveryBeats) {
      const rest = handPosition(hand);
      if (previousEvent && beat < throwReleaseBeat(previousEvent) + 0.75) {
        sampleHermite(
          eventReleasePosition(previousEvent),
          rest,
          releaseHandVelocity(previousEvent, secondsPerBeat),
          new THREE.Vector3(),
          (beat - throwReleaseBeat(previousEvent)) * secondsPerBeat,
          0.75 * secondsPerBeat,
          target,
        );
        return applyClubArmFollowThrough(target, beat, previousEvent);
      }
      return rest;
    }

    const durationSeconds = maxRecoveryBeats * secondsPerBeat;
    const elapsedSeconds = THREE.MathUtils.clamp(
      (beat - (catchBeat - maxRecoveryBeats)) * secondsPerBeat,
      0,
      durationSeconds,
    );

    const hermitePosition = sampleHermite(
      handPosition(hand),
      incomingEvent
        ? trackedCatchPosition(incomingEvent, incomingSpb)
        : catchPosition(hand),
      new THREE.Vector3(),
      catchVelocity,
      elapsedSeconds,
      durationSeconds,
      target,
    );

    const progress = minimumJerk(elapsedSeconds / durationSeconds);
    hermitePosition.z -= 0.018 * Math.sin(progress * Math.PI);
    return previousEvent
      ? applyClubArmFollowThrough(hermitePosition, beat, previousEvent)
      : hermitePosition;
  }

  const recoveryBeats = Math.max(catchBeat - recoveryStart, 0.01);
  const durationSeconds = recoveryBeats * secondsPerBeat;
  const elapsedSeconds = THREE.MathUtils.clamp(
    (beat - recoveryStart) * secondsPerBeat,
    0,
    durationSeconds,
  );
  const startVelocity = previousEvent
    ? releaseHandVelocity(previousEvent, secondsPerBeat)
    : new THREE.Vector3();

  const release = previousEvent ? eventReleasePosition(previousEvent) : releasePosition(hand);
  const catchTarget = incomingEvent
    ? trackedCatchPosition(incomingEvent, incomingSpb)
    : catchPosition(hand);
  // A backcross is released behind the spine, so the hand has to swing out
  // around the hip to reach the next catch. A direct interpolation drags it up
  // past the ribs, which pins the elbow against the body and folds the arm.
  const recoveringFromBackcross = previousEvent !== undefined &&
    previousEvent.style === "backcross" &&
    previousEvent.sourceHand !== previousEvent.destinationHand &&
    previousEvent.value >= 3;
  let hermitePosition: THREE.Vector3;
  const lowerMillsRecovery = previousEvent !== undefined && isMillsMessThrow(previousEvent) &&
    !millsMessRole(previousEvent.beat, hand).crossed &&
    !(incomingEvent !== undefined && isMillsMessCatch(incomingEvent) && millsMessRole(incomingEvent.catchBeat, hand).crossed);
  // A club follows its throw out of the hand instead of stopping dead at the release, which
  // snapped the arm; a ball's lower hand still starts back from rest.
  const recoveryStartVelocity = lowerMillsRecovery
    ? startVelocity.clone().multiplyScalar(currentPropType === "club" ? MILLS_LOW_CLUB_FOLLOW : 0)
    : startVelocity;
  if (previousEvent && isAlbertThrow(previousEvent)) {
    // Straight-arm pendulum return forward (z = +0.48, clear of both shorts legs) and up to the
    // catch out in front, coming back up on its own side: through the middle it met the other
    // hand swinging down across it at the same moment.
    const side = hand === "left" ? 1 : -1;
    const isClub = currentPropType === "club";
    const waypoint = new THREE.Vector3(side * (isClub ? 0.10 : 0), isClub ? 0.34 : 0.50, 0.48);
    const tangent = new THREE.Vector3(side * 0.65, 0.5, 1.5);
    const split = durationSeconds * 0.48;
    hermitePosition = elapsedSeconds < split
      // It leaves the release at the hand's full speed and follows through: cut to a third, the
      // hand braked to a stop the moment it let go.
      ? sampleHermite(release, waypoint, startVelocity, tangent, elapsedSeconds, split, target)
      : sampleHermite(waypoint, catchTarget, tangent, catchVelocity, elapsedSeconds - split, durationSeconds - split, target);
  } else if (previousEvent && isTreblaThrow(previousEvent)) {
    // Empty-hand return: back out the way it came, behind the thigh and past the outside of
    // it, then forward and up to the next catch in front.
    const [outside, behind] = treblaWaypoints(hand);
    hermitePosition = sampleWaypointPath(
      [release, behind, outside, catchTarget],
      [0, 0.25, 0.6, 1],
      startVelocity.clone().multiplyScalar(0.25),
      catchVelocity,
      elapsedSeconds,
      durationSeconds,
      target,
    );
  } else if (previousEvent && isShoulderThrow(previousEvent)) {
    // After a shoulder throw the straight arm swings back down through the bottom of its
    // arc and forward to the catch. Let go of straight towards the catch, the hand went up
    // past the shoulder and the elbow folded over the top of it.
    const side = Math.sign(handPosition(hand).x);
    const line = currentPropType === "club" ? SHOULDER_THROW_CLUB_RELEASE.x : SHOULDER_THROW_RELEASE.x;
    const waypoint = new THREE.Vector3(side * line * (previousEvent.patternScale ?? patternScale),
      currentPropType === "club" ? 0.60 : 0.80, -0.10);
    const tangent = new THREE.Vector3(0, 0, 1.8);
    const split = durationSeconds * 0.45;
    hermitePosition = elapsedSeconds < split
      ? sampleHermite(release, waypoint, startVelocity, tangent, elapsedSeconds, split, target)
      : sampleHermite(waypoint, catchTarget, tangent, catchVelocity, elapsedSeconds - split, durationSeconds - split, target);
  } else if (recoveringFromBackcross) {
    // A club left the hand in line with the forearm; the empty hand recovers from where it
    // was, and eases out of that line on the way.
    const clubLift = currentPropType === "club" && previousEvent
      ? CLUB_BACKCROSS_LIFT * clubBackcrossRecovery(previousEvent, incomingEvent, beat)
      : 0;
    if (currentPropType === "club") release.y -= CLUB_BACKCROSS_LIFT;
    const side = Math.sign(handPosition(hand).x);
    // The waypoint and its tangent are sized so the hand keeps its speed through
    // the knot: a small tangent there stalls the curve and reverses its z, which
    // flips the elbow to the far IK branch mid-recovery. The hand starts from
    // rest because it has to reverse out of the throw, not follow it.
    const waypoint = new THREE.Vector3(side * 0.46, 1.10, -0.06);
    const tangent = new THREE.Vector3(side * 1.0, 0.15, 0.5);
    const split = durationSeconds * 0.45;
    hermitePosition = elapsedSeconds < split
      ? sampleHermite(release, waypoint, new THREE.Vector3(), tangent, elapsedSeconds, split, target)
      : sampleHermite(waypoint, catchTarget, tangent, catchVelocity, elapsedSeconds - split, durationSeconds - split, target);
    hermitePosition.y += clubLift;
  } else {
    hermitePosition = sampleHermite(
      release,
      catchTarget,
      recoveryStartVelocity,
      catchVelocity,
      elapsedSeconds,
      durationSeconds,
      target,
    );
  }

  const progress = minimumJerk(elapsedSeconds / durationSeconds);
  hermitePosition.z -= 0.018 * Math.sin(progress * Math.PI);
  const crossingOverRecovery =
    (previousEvent !== undefined && isMillsMessThrow(previousEvent) && millsMessRole(previousEvent.beat, hand).crossed) ||
    (incomingEvent !== undefined && isMillsMessCatch(incomingEvent) && millsMessRole(incomingEvent.catchBeat, hand).crossed);
  if (crossingOverRecovery) {
    const arc = Math.sin(progress * Math.PI);
    const liftY = currentPropType === "club" ? 0.045 : 0.055;
    const liftZ = currentPropType === "club" ? 0.095 : 0.085;
    hermitePosition.y += liftY * arc;
    hermitePosition.z += liftZ * arc;
  } else if (previousEvent !== undefined && isMillsMessThrow(previousEvent)) {
    // Keep the empty lower Mills Mess hand low during recovery so it never arches up into
    // the crossing forearm above it.
    const arc = Math.sin(progress * Math.PI);
    hermitePosition.y -= (currentPropType === "club" ? 0.18 : 0.06) * arc;
  }
  return previousEvent
    ? applyClubArmFollowThrough(hermitePosition, beat, previousEvent)
    : hermitePosition;
}

export function sampleHandGrip(
  outgoingEvents: ThrowEvent[],
  incomingByReleaseBeat: Map<number, ThrowEvent>,
  beat: number,
): number {
  const nextIndex = outgoingEvents.findIndex((event) => throwReleaseBeat(event) >= beat);
  if (nextIndex < 0) {
    const terminalHold = outgoingEvents.at(-1);
    if (terminalHold && isHoldEvent(terminalHold) && terminalHold.catchBeat === Infinity) {
      return 0.68;
    }
    return 0.32;
  }

  const nextEvent = outgoingEvents[nextIndex];
  const previousEvent = outgoingEvents[nextIndex - 1];

  if (
    previousEvent && isHoldEvent(previousEvent) &&
    beat >= previousEvent.beat &&
    beat < throwReleaseBeat(nextEvent)
  ) {
    const holdProgress =
      (beat - previousEvent.beat) / (throwReleaseBeat(nextEvent) - previousEvent.beat);
    return holdProgress > 0.88
      ? THREE.MathUtils.lerp(
          0.62,
          0.08,
          minimumJerk((holdProgress - 0.88) / 0.12),
        )
      : 0.62;
  }

  const incomingEvent = incomingByReleaseBeat.get(nextEvent.beat);
  if (!incomingEvent) {
    if (!isHoldEvent(nextEvent)) {
      const releaseDuration = 0.2;
      if (beat > nextEvent.beat - releaseDuration) {
        return THREE.MathUtils.lerp(
          0.68,
          0.06,
          minimumJerk(
            (beat - (nextEvent.beat - releaseDuration)) / releaseDuration,
          ),
        );
      }
      return 0.68;
    }
    return 0.32;
  }

  const catchBeat = throwContactBeat(incomingEvent);
  const releaseBeat = throwReleaseBeat(nextEvent);
  const holdBeats = releaseBeat - catchBeat;
  const closeDuration = Math.min(0.22, holdBeats * 0.28);
  const releaseDuration = Math.min(0.2, holdBeats * 0.26);

  if (beat < catchBeat) {
    const anticipation = THREE.MathUtils.clamp(
      (beat - (catchBeat - 0.28)) / 0.28,
      0,
      1,
    );
    return THREE.MathUtils.lerp(0.32, 0.08, minimumJerk(anticipation));
  }

  if (beat < catchBeat + closeDuration) {
    return THREE.MathUtils.lerp(
      0.08,
      0.68,
      minimumJerk((beat - catchBeat) / closeDuration),
    );
  }

  if (beat > releaseBeat - releaseDuration) {
    return THREE.MathUtils.lerp(
      0.68,
      0.06,
      minimumJerk(
        (beat - (releaseBeat - releaseDuration)) / releaseDuration,
      ),
    );
  }

  return 0.68;
}

export function sampleOneThrowPalmTurn(
  outgoingEvents: ThrowEvent[],
  beat: number,
): number {
  const oneThrow = outgoingEvents.find(
    (event) =>
      event.value === 1 &&
      !isHoldEvent(event) &&
      beat >= event.beat - 0.3 &&
      beat <= event.beat + 0.38,
  );
  if (!oneThrow) {
    return 0;
  }

  if (beat <= oneThrow.beat) {
    return minimumJerk(
      (beat - (oneThrow.beat - 0.3)) / 0.3,
    );
  }
  return 1 - minimumJerk((beat - oneThrow.beat) / 0.38);
}

/** Longer than any throw stays up: the highest, z, is 35 beats. */
export const LONGEST_FLIGHT_BEATS = 40;
/** More than any hand does while one prop is in the air. */
const THROWS_EACH_SIDE = 24;

/** The index of the first throw at or after a beat. */
function firstThrowFrom(events: readonly ThrowEvent[], beat: number): number {
  let low = 0;
  let high = events.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (events[middle].beat < beat) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The throws on either side of a beat, however far off they are: enough to place a hand between them. */
export function throwsAround(events: ThrowEvent[], beat: number): ThrowEvent[] {
  const index = firstThrowFrom(events, beat);
  return events.slice(Math.max(0, index - THROWS_EACH_SIDE), index + THROWS_EACH_SIDE);
}

/** The throws made from one beat to another, both included. */
export function throwsBetween(events: ThrowEvent[], from: number, to: number): ThrowEvent[] {
  let end = firstThrowFrom(events, to);
  while (end < events.length && events[end].beat <= to) end++;
  return events.slice(firstThrowFrom(events, from), end);
}

/** When a prop's throw takes over from the hold before it: on the beat, or as a crossing pair's hand lets go. */
function takesOverAt(event: ThrowEvent): number {
  return event.beat + pairStagger(event);
}

export function eventAtBeat(
  events: ThrowEvent[],
  beat: number,
): ThrowEvent | undefined {
  if (events.length > 0 && beat < takesOverAt(events[0])) {
    // Generate a pseudo-hold event so balls start in hand
    return {
      beat: -10000,
      value: 2,
      sourceHand: events[0].sourceHand,
      destinationHand: events[0].sourceHand,
      ballId: events[0].ballId,
      catchBeat: events[0].beat,
      nextValue: events[0].value,
      nextDestinationHand: events[0].destinationHand,
    };
  }

  let low = 0;
  let high = events.length - 1;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const event = events[middle];
    const next = events[middle + 1];
    if (beat < takesOverAt(event)) {
      high = middle - 1;
    } else if (beat >= (next?.crossingPair ? takesOverAt(next) : event.catchBeat)) {
      low = middle + 1;
    } else {
      return event;
    }
  }

  // If we fall out of the binary search, return the last known event to prevent the club from vanishing completely
  return events.length > 0 ? events[events.length - 1] : undefined;
}

/**
 * Moves a run of throws to a new style at the earliest clean boundary.
 *
 * The carry leading to a throw starts one dwell before its release, so a carry
 * already in progress keeps the style it was planned with; retargeting one
 * mid-stroke sweeps the hand and club through the torso. Every throw from the
 * first available carry on is switched together, which leaves no half
 * transitioned club: a backcross is always released low and behind the spine
 * and travels sideways, and a standard throw is always released in front of the
 * torso. Loading a pattern passes a beat below every release and switches all of
 * them.
 */
export function applyThrowStyle(
  events: ThrowEvent[],
  beat: number,
  style: ThrowStyle,
): void {
  for (const event of events) {
    if (beat >= throwReleaseBeat(event) - eventDwellBeats(event)) continue;
    event.style = style;
  }
}

/**
 * Points every throw at the style of the throw that follows it, which shapes the carry into
 * that throw and how the prop is caught: an overhead catch is high and the prop flies to
 * it, a normal one low. At a live switch (`beat`), a prop already in the air whose catch
 * would change keeps it, and throws once more in the old style before switching.
 * Retargeting it moved its whole flight at once: a ball on its way to an overhead catch
 * jumped half a metre towards a low one. Caught overhead and thrown straight on as a
 * backcross instead, the hand had to dash from above the head to behind the back in one
 * dwell. Mills Mess catches at its own places, so it is the same into and out of that. A
 * switch that leaves the catch alone, standard to backcross, is immediate as before. The routine builder knows every style in advance and points them all.
 */
export function refreshNextStyles(eventsByBall: Map<number, ThrowEvent[]>, beat = -Infinity): void {
  for (const events of eventsByBall.values()) {
    for (let i = 0; i < events.length - 1; i++) {
      const event = events[i];
      const following = events[i + 1];
      const proposed = following.style ?? "standard";
      if (beat > -Infinity && !isHoldEvent(event) && throwReleaseBeat(event) <= beat && proposed !== event.nextStyle) {
        const thrownFor = event.nextStyle ?? event.style ?? "standard";
        const caughtAt = eventCatchPosition(event);
        const contact = throwContactBeat(event);
        event.nextStyle = proposed;
        if (eventCatchPosition(event).distanceTo(caughtAt) > 1e-6 || throwContactBeat(event) !== contact) {
          event.nextStyle = thrownFor;
          following.style = thrownFor;
        }
        continue;
      }
      event.nextStyle = proposed;
    }
  }
}

/**
 * The style the run is being juggled in: the style of the first throw still to be made
 * whose carry has not started. A scripted routine sets a style per line, and the sidebar
 * picker does not follow it, so anything that has to keep the run's own style - a live
 * turn inserted into it, above all - has to read it from the throws themselves. Holds are
 * skipped: a hold keeps whatever style it was stamped with and never says how the pattern
 * is being thrown. Undefined when no throw is left to read, as in a finished run.
 */
export function runningThrowStyle(events: ThrowEvent[], beat: number): ThrowStyle | undefined {
  const upcoming = events
    .filter((event) =>
      event.beat >= beat - 1e-6 && Number.isFinite(event.catchBeat) && !isHoldEvent(event) &&
      beat < throwReleaseBeat(event) - eventDwellBeats(event))
    .sort((a, b) => a.beat - b.beat);
  return upcoming.find((event) => event.style !== undefined)?.style;
}

/**
 * Gives the throws that carry no style yet - the ones a caller has just inserted into the
 * schedule - the style the run is being juggled in, and leaves every throw already planned
 * with a style of its own exactly as it was. A live turn is added to whatever is playing,
 * so its own throws would otherwise render as ordinary throws in the middle of a
 * backcross line (see JugglingRenderer.adoptRunStyle).
 */
export function styleNewThrows(events: ThrowEvent[], style: ThrowStyle): void {
  for (const event of events) {
    if (event.style === undefined) event.style = style;
  }
}

/** Whether a throw is made or its stroke has begun, so that nothing about it may change any more. */
function isUnderWay(event: ThrowEvent, beat: number): boolean {
  return beat >= throwReleaseBeat(event) - eventDwellBeats(event);
}

/** The beat by which every prop thrown so far, or on its way to being thrown, has been caught. */
export function landingBeat(events: ThrowEvent[], beat: number): number {
  return events.reduce((last, event) =>
    isHoldEvent(event) || !Number.isFinite(event.catchBeat) || !isUnderWay(event, beat) ? last : Math.max(last, throwContactBeat(event)), beat);
}

/**
 * Tells the throws still to come of the tempo they will be made at, `secondsPerBeat` now and the
 * `changes` after it, so that each is thrown for the seconds it really has in the air.
 */
export function planTempo(
  events: ThrowEvent[], beat: number, secondsPerBeat: number, changes: { beat: number; secondsPerBeat: number }[],
): void {
  for (const event of events) {
    if (isHoldEvent(event) || !Number.isFinite(event.catchBeat) || isUnderWay(event, beat)) continue;
    event.secondsPerBeat = changes.findLast(change => change.beat <= event.beat)?.secondsPerBeat ?? secondsPerBeat;
    const during = changes.filter(change => change.beat > event.beat && change.beat < event.catchBeat);
    event.tempoChanges = during.length > 0 ? during : undefined;
  }
}

export function applyPatternScale(
  events: ThrowEvent[],
  beat: number,
  scale: number,
): void {
  for (const event of events) {
    if (beat >= throwReleaseBeat(event) - eventDwellBeats(event)) continue;
    event.patternScale = scale;
  }
}

/**
 * Where a shoulder throw leaves the hand, as the prop's centre, on the throwing hand's
 * side. The throw is bowled backwards: a nearly straight arm swings down from the catch,
 * past the hip with the elbow in at the side, and on back and up behind the body, letting
 * go about 60 degrees back from hanging. The prop then rises behind the shoulder in a
 * wide, high sagittal-plane arc and comes down in front, in line with where it left. A
 * club hangs on in line with the arm, so its centre is further out along it than a ball's.
 * Released just behind the hip with the arm bent, the arc was a narrow column.
 */
const SHOULDER_THROW_RELEASE = new THREE.Vector3(0.30, 1.11, -0.67);
const SHOULDER_THROW_CLUB_RELEASE = new THREE.Vector3(0.42, 1.01, -0.84);
/**
 * How far in front a shoulder throw is caught. The arm bowls it from well behind the hip
 * and it comes over the shoulder in a wide arc front to back; caught close in, the arc was
 * a narrow column straight up and down beside the body.
 */
const SHOULDER_THROW_CATCH_Z = 0.36;

/**
 * Whether this throw is a shoulder throw: a backcross of an even number, which lands back
 * in the hand that threw it. It cannot cross behind the back the way an odd one does, so
 * it is thrown from behind the hip on its own side, up over the same shoulder, and caught
 * on that side in front.
 */
export function isShoulderThrow(event: ThrowEvent | undefined): boolean {
  return event !== undefined && event.style === "backcross" && event.value >= 3 &&
    event.sourceHand === event.destinationHand && !isHoldEvent(event);
}

/** Whether this throw is released behind the back, as sampleBackcrossBlend poses it. */
function isBackcrossThrow(event: ThrowEvent | undefined): boolean {
  return event !== undefined && event.style === "backcross" && event.value >= 3 &&
    event.sourceHand !== event.destinationHand;
}

/** Whether this throw is made from the overhead position. Holds never are. */
function isOverheadThrow(event: ThrowEvent | undefined): boolean {
  return event !== undefined && event.style === "overhead" && event.value >= 3 && !isHoldEvent(event);
}

/**
 * Mills Mess 6-beat mirrored hand-path cycle (Juggling Lab `hands=(-25)(2.5).(25)(-2.5).(-25)(0).`).
 * Every 3 beats, all throws release from one side of the body (`sideSign`) while catches land
 * near the centreline on that same side:
 *   slot 0: uncrossed lead throw on own side, settling low as the other arm prepares to cross over
 *   slot 1: crossed-OVER throw on the opposite side, swept above and in front of the lower arm
 *   slot 2: uncrossed-UNDER throw on own side, released underneath the uncrossing arm
 * Because slot 1 always picks the opposite side of `hand`, the 6-beat mirror works regardless of
 * which hand starts on beat 0.
 */
const MILLS_BALL_RELEASE_X = 0.34;
const MILLS_CLUB_RELEASE_X = 0.44;
const MILLS_BALL_CATCH_X = 0.07;
const MILLS_CLUB_CATCH_X = 0.10;

export type MillsMessRole = {
  slot: 0 | 1 | 2;
  crossed: boolean;
  under: boolean;
  sideSign: -1 | 1;
};

export function millsMessRole(beat: number, hand: Hand): MillsMessRole {
  const slot = (((Math.round(beat) % 3) + 3) % 3) as 0 | 1 | 2;
  const crossed = slot === 1;
  const sideSign: -1 | 1 = crossed
    ? (hand === "right" ? 1 : -1)
    : (hand === "left" ? 1 : -1);
  return { slot, crossed, under: slot === 2, sideSign };
}

const MILLS_CLUB_CROSSED = { dy: 0.02, dz: 0.19 };
const MILLS_CLUB_UNDER = { dy: -0.15, dz: 0.14 };
const MILLS_CLUB_LEAD = { dy: -0.13, dz: 0.12 };
/** How much lower than its own throw's release height each Mills Mess club is caught, m. */
const MILLS_CLUB_CATCH_DROP = { crossed: 0.08, low: 0.24 };

function millsMessOffsets(role: MillsMessRole, isClub: boolean): { dy: number; dz: number } {
  // Keep both arms cleanly in front of the torso (never pulling the under wrist back into
  // the shirt) and separate over vs under primarily by forward Z and a natural chest/waist Y gap.
  if (role.crossed) {
    return isClub ? { ...MILLS_CLUB_CROSSED } : { dy: 0.105, dz: 0.145 };
  }
  if (role.under) {
    return isClub ? { ...MILLS_CLUB_UNDER } : { dy: -0.08, dz: -0.02 };
  }
  return isClub ? { ...MILLS_CLUB_LEAD } : { dy: -0.06, dz: -0.005 };
}

/**
 * In 5+ Mills Mess, consecutive throws from alternating hands share the same side column
 * and would otherwise cross in Z near the apex; separating left-hand and right-hand arcs
 * into shallow parallel depth lanes (just like synchronous crossing pairs) keeps them clear.
 * Two throws of one hand can meet as well: in 7 the first lands on its own side and the next,
 * two beats later, crosses past it near the top. A pattern like that has a MillsDepth, which
 * gives each beat of the wave a lane of its own.
 */
function millsMessHandLaneDepth(event: ThrowEvent): number {
  const depth = event.fit ? event.fit.millsDepth : millsDepth;
  if (event.value < 5 && !depth) return 0;
  const lane = (currentPropType === "club" ? 0.075 : 0.06) * (depth?.handLanes ?? 1);
  return (event.sourceHand === "left" ? -lane : lane) + (depth?.slots[millsMessRole(event.beat, event.sourceHand).slot] ?? 0);
}

export function isMillsMessThrow(event: ThrowEvent | undefined): boolean {
  return event !== undefined && event.style === "millsMess" && event.value >= 3 && !isHoldEvent(event);
}

/** Albert: arm drops in front and reaches backward between the legs, throwing up behind the back. */
export function isAlbertThrow(event: ThrowEvent | undefined): boolean {
  return event !== undefined && event.style === "albert" && event.value >= 3 && !isHoldEvent(event);
}

/** Trebla: arm reaches behind the thigh and forward between the legs, throwing up in front. */
export function isTreblaThrow(event: ThrowEvent | undefined): boolean {
  return event !== undefined && event.style === "trebla" && event.value >= 3 && !isHoldEvent(event);
}

/**
 * How far one hand is into a between-the-legs pose (Albert or Trebla), from 0 to 1,
 * used to keep the elbow low beside the hip/thigh during the carry and recovery.
 */
export function sampleBetweenLegsBlend(
  outgoingEvents: ThrowEvent[],
  incomingByReleaseBeat: Map<number, ThrowEvent>,
  beat: number,
): number {
  return sampleBodyThrowBlend(outgoingEvents, incomingByReleaseBeat, beat, (e) => isAlbertThrow(e) || isTreblaThrow(e));
}

/**
 * How far one hand has tipped its club forward under the crotch for a Trebla, from 0 to 1.
 * Through most of the carry the club hangs down along the swinging arm; it comes up to point
 * forward only once the hand is behind the thigh, and is fully forward at the release.
 */
export function sampleTreblaAimBlend(
  outgoingEvents: ThrowEvent[],
  incomingByReleaseBeat: Map<number, ThrowEvent>,
  beat: number,
): number {
  const blend = sampleBodyThrowBlend(outgoingEvents, incomingByReleaseBeat, beat, isTreblaThrow);
  return THREE.MathUtils.smoothstep(blend, 0.7, 1);
}

function sampleBodyThrowBlend(
  outgoingEvents: ThrowEvent[],
  incomingByReleaseBeat: Map<number, ThrowEvent>,
  beat: number,
  isBodyThrow: (event: ThrowEvent | undefined) => boolean,
): number {
  const nextIndex = outgoingEvents.findIndex((event) => throwReleaseBeat(event) >= beat);
  if (nextIndex < 0) return 0;
  const nextEvent = outgoingEvents[nextIndex];
  const previousEvent = outgoingEvents[nextIndex - 1];
  const incomingEvent = incomingByReleaseBeat.get(nextEvent.beat);
  const catchBeforeNext = incomingEvent ? throwContactBeat(incomingEvent) : -Infinity;
  const releaseOfPrev = previousEvent ? throwReleaseBeat(previousEvent) : -Infinity;
  const nextIs = isBodyThrow(nextEvent);
  const prevIs = isBodyThrow(previousEvent);
  if (!nextIs && !prevIs) return 0;
  if (beat < catchBeforeNext && releaseOfPrev > -Infinity) {
    if (!prevIs) return 0;
    const t = THREE.MathUtils.clamp((beat - releaseOfPrev) / Math.max(catchBeforeNext - releaseOfPrev, 0.001), 0, 1);
    return 1 - minimumJerk(t);
  }
  if (!nextIs) return 0;
  const releaseNext = throwReleaseBeat(nextEvent);
  const startBeat = Math.max(catchBeforeNext, releaseNext - 2);
  const t = THREE.MathUtils.clamp((beat - startBeat) / Math.max(releaseNext - startBeat, 0.001), 0, 1);
  return minimumJerk(t);
}

/**
 * Smooth wide-stance and forward hip-hinge weights for between-the-legs throws (Albert / Trebla).
 * Returns all zeros outside Albert/Trebla so other styles are completely untouched.
 */
export function sampleLegStanceBlend(
  leftOutgoing: ThrowEvent[],
  rightOutgoing: ThrowEvent[],
  beat: number,
): { wide: number; hinge: number; squat: number } {
  const forHand = (events: ThrowEvent[]): { wide: number; hinge: number; squat: number } => {
    const idx = events.findIndex((e) => throwReleaseBeat(e) >= beat);
    if (idx < 0) {
      const last = events.at(-1);
      if (!isAlbertThrow(last) && !isTreblaThrow(last)) return { wide: 0, hinge: 0, squat: 0 };
      const t = THREE.MathUtils.clamp((beat - throwReleaseBeat(last!)) / 1.0, 0, 1);
      const w = 1 - minimumJerk(t);
      return { wide: w, hinge: w * (isAlbertThrow(last) ? ALBERT_HINGE : TREBLA_HINGE), squat: isTreblaThrow(last) ? w : 0 };
    }
    const next = events[idx];
    const prev = events[idx - 1];
    const nextHinge = isAlbertThrow(next) ? ALBERT_HINGE : isTreblaThrow(next) ? TREBLA_HINGE : 0;
    const prevHinge = isAlbertThrow(prev) ? ALBERT_HINGE : isTreblaThrow(prev) ? TREBLA_HINGE : 0;
    if (nextHinge === 0 && prevHinge === 0) return { wide: 0, hinge: 0, squat: 0 };
    const start = prev ? throwReleaseBeat(prev) : throwReleaseBeat(next) - 1.5;
    const end = throwReleaseBeat(next);
    const t = minimumJerk(THREE.MathUtils.clamp((beat - start) / Math.max(end - start, 0.001), 0, 1));
    const prevWide = prevHinge > 0 ? 1 : 0;
    const nextWide = nextHinge > 0 ? 1 : 0;
    // A Trebla is thrown from a low, wide squat: the knees bend and the hips sink so the hand,
    // hanging behind the thigh, reaches the base of the buttocks.
    const prevSquat = isTreblaThrow(prev) ? 1 : 0;
    const nextSquat = isTreblaThrow(next) ? 1 : 0;
    return {
      wide: prevWide + (nextWide - prevWide) * t,
      hinge: prevHinge + (nextHinge - prevHinge) * t,
      squat: prevSquat + (nextSquat - prevSquat) * t,
    };
  };
  const l = forHand(leftOutgoing);
  const r = forHand(rightOutgoing);
  return {
    wide: Math.max(l.wide, r.wide),
    hinge: Math.max(l.hinge, r.hinge),
    squat: Math.max(l.squat, r.squat),
  };
}

function isMillsMessCatch(event: ThrowEvent): boolean {
  if (isHoldEvent(event)) return false;
  const next = followingThrow(event);
  if (isBackcrossThrow(next) || isOverheadThrow(next)) return false;
  if (isMillsMessThrow(event)) {
    return next === undefined || next.style === undefined || next.style === "millsMess";
  }
  return event.value >= 3 && !isBackcrossThrow(event) && !isOverheadThrow(event) && isMillsMessThrow(next);
}

/**
 * How much a hand is currently the crossed-OVER arm in Mills Mess (0 to 1),
 * used to open its elbow slightly so the upper forearm clears the lower arm.
 */
export function sampleMillsMessOverBlend(
  outgoingEvents: ThrowEvent[],
  incomingByReleaseBeat: Map<number, ThrowEvent>,
  beat: number,
  hand: Hand,
): number {
  const nextIndex = outgoingEvents.findIndex((event) => throwReleaseBeat(event) >= beat);
  if (nextIndex < 0) return 0;
  const nextEvent = outgoingEvents[nextIndex];
  const previousEvent = outgoingEvents[nextIndex - 1];
  const incomingEvent = incomingByReleaseBeat.get(nextEvent.beat);
  const nextOver = isMillsMessThrow(nextEvent) && millsMessRole(nextEvent.beat, hand).crossed;
  const prevOver = previousEvent !== undefined && isMillsMessThrow(previousEvent) && millsMessRole(previousEvent.beat, hand).crossed;
  const catchOver = incomingEvent !== undefined && isMillsMessCatch(incomingEvent) && millsMessRole(incomingEvent.catchBeat, hand).crossed;
  if (!nextOver && !prevOver && !catchOver) return 0;
  const ease = (from: boolean, to: boolean, start: number, end: number): number => {
    const t = THREE.MathUtils.clamp((beat - start) / Math.max(end - start, 0.001), 0, 1);
    return (from ? 1 : 0) + ((to ? 1 : 0) - (from ? 1 : 0)) * minimumJerk(t);
  };
  const releaseBeat = throwReleaseBeat(nextEvent);
  if (!incomingEvent) {
    return ease(prevOver, nextOver, previousEvent ? throwReleaseBeat(previousEvent) : releaseBeat - 1, releaseBeat);
  }
  const catchBeat = throwContactBeat(incomingEvent);
  if (beat < catchBeat) {
    const start = previousEvent ? throwReleaseBeat(previousEvent) : catchBeat - 1;
    return ease(prevOver, catchOver, start, catchBeat);
  }
  return ease(catchOver, nextOver, catchBeat, releaseBeat);
}

/**
 * How much a hand is currently the lower/under arm in Mills Mess (0 to 1),
 * used to keep its elbow tucked low beside the ribs while the other arm crosses over it.
 */
export function sampleMillsMessUnderBlend(
  outgoingEvents: ThrowEvent[],
  incomingByReleaseBeat: Map<number, ThrowEvent>,
  beat: number,
  hand: Hand,
): number {
  const nextIndex = outgoingEvents.findIndex((event) => throwReleaseBeat(event) >= beat);
  if (nextIndex < 0) return 0;
  const nextEvent = outgoingEvents[nextIndex];
  const previousEvent = outgoingEvents[nextIndex - 1];
  const incomingEvent = incomingByReleaseBeat.get(nextEvent.beat);
  const isLowRole = (b: number) => !millsMessRole(b, hand).crossed;
  const nextLow = isMillsMessThrow(nextEvent) && isLowRole(nextEvent.beat);
  const prevLow = previousEvent !== undefined && isMillsMessThrow(previousEvent) && isLowRole(previousEvent.beat);
  const catchLow = incomingEvent !== undefined && isMillsMessCatch(incomingEvent) && isLowRole(incomingEvent.catchBeat);
  if (!nextLow && !prevLow && !catchLow) return 0;
  const ease = (from: boolean, to: boolean, start: number, end: number): number => {
    const t = THREE.MathUtils.clamp((beat - start) / Math.max(end - start, 0.001), 0, 1);
    return (from ? 1 : 0) + ((to ? 1 : 0) - (from ? 1 : 0)) * minimumJerk(t);
  };
  const releaseBeat = throwReleaseBeat(nextEvent);
  if (!incomingEvent) {
    return ease(prevLow, nextLow, previousEvent ? throwReleaseBeat(previousEvent) : releaseBeat - 1, releaseBeat);
  }
  const catchBeat = throwContactBeat(incomingEvent);
  if (beat < catchBeat) {
    const start = previousEvent ? throwReleaseBeat(previousEvent) : catchBeat - 1;
    return ease(prevLow, catchLow, start, catchBeat);
  }
  return ease(catchLow, nextLow, catchBeat, releaseBeat);
}

/**
 * Gentle torso yaw (radians) following the 6-beat Mills Mess wave, returning 0 outside Mills Mess.
 */
export function sampleMillsMessSway(
  leftOutgoing: ThrowEvent[],
  rightOutgoing: ThrowEvent[],
  beat: number,
): number {
  const activeFor = (events: ThrowEvent[], hand: Hand): { weight: number; side: number } => {
    const idx = events.findIndex((e) => throwReleaseBeat(e) >= beat);
    if (idx < 0) return { weight: 0, side: 0 };
    const next = events[idx];
    const prev = events[idx - 1];
    const nextIs = isMillsMessThrow(next);
    const prevIs = isMillsMessThrow(prev);
    if (!nextIs && !prevIs) return { weight: 0, side: 0 };
    const start = prev ? throwReleaseBeat(prev) : throwReleaseBeat(next) - 2;
    const end = throwReleaseBeat(next);
    const t = minimumJerk(THREE.MathUtils.clamp((beat - start) / Math.max(end - start, 0.001), 0, 1));
    const weight = (prevIs ? 1 : 0) + ((nextIs ? 1 : 0) - (prevIs ? 1 : 0)) * t;
    const prevSide = prevIs ? millsMessRole(prev.beat, hand).sideSign : 0;
    const nextSide = nextIs ? millsMessRole(next.beat, hand).sideSign : 0;
    return { weight, side: prevSide + (nextSide - prevSide) * t };
  };
  const left = activeFor(leftOutgoing, "left");
  const right = activeFor(rightOutgoing, "right");
  const weight = Math.max(left.weight, right.weight);
  if (weight <= 0) return 0;
  const side = (left.side + right.side) * 0.5;
  return side * weight * 0.18;
}

/**
 * Whether a prop is caught overhead. An overhead throw is, unless its prop is
 * thrown next as a backcross: that one is caught at the ordinary catch instead, in
 * front of the chest, the way a juggler lowers the hands before going behind the
 * back. Caught overhead, the one carry had to swing the club from leaning back over
 * the shoulder to hanging at the hip, and the arm could not follow it.
 *
 * Going the other way, into overheads, the last ordinary throw before a prop's
 * first overhead throw is caught up at the overhead catch. It is the transition
 * throw: thrown higher to land there in the same time, it gives the hand the
 * prop's whole flight to rise into the overhead pose. Caught low, the hand had
 * one carry to lift the prop 60 cm and press it up, and in a 5-ball cascade it
 * moved two thirds faster than anywhere else in the pattern.
 */
function isOverheadCatch(event: ThrowEvent): boolean {
  if (isHoldEvent(event)) return false;
  const next = followingThrow(event);
  if (isBackcrossThrow(next)) return false;
  if (isOverheadThrow(event)) return true;
  // A backcross comes round from behind the back and is caught in front as before:
  // caught overhead, the club arrived turned half over from how the hand held it.
  return event.value >= 3 && !isBackcrossThrow(event) && isOverheadThrow(next);
}

/**
 * How far one hand is into the overhead arm pose, from 0 (standard) to 1.
 *
 * Each throw carries its own style, so the pose follows the hand's own props rather
 * than the style selected in the menu: an overhead throw is caught overhead and an
 * overhead release is made overhead, whatever comes before or after it. A switch to
 * or from overheads, or a routine line that changes style, therefore eases the arm
 * between poses across the carry or the empty-handed recovery that joins the two,
 * exactly where the hand's own path moves between the two heights.
 */
export function sampleOverheadBlend(
  outgoingEvents: ThrowEvent[],
  incomingByReleaseBeat: Map<number, ThrowEvent>,
  beat: number,
): number {
  const nextIndex = outgoingEvents.findIndex((event) => throwReleaseBeat(event) >= beat);
  if (nextIndex < 0) {
    // After the last throw the hand settles back to rest over the same 0.75 beats
    // the hand path takes.
    const last = outgoingEvents.at(-1);
    if (!isOverheadThrow(last)) return 0;
    const t = THREE.MathUtils.clamp((beat - throwReleaseBeat(last!)) / 0.75, 0, 1);
    return 1 - minimumJerk(t);
  }
  const nextEvent = outgoingEvents[nextIndex];
  const previousEvent = outgoingEvents[nextIndex - 1];
  const incomingEvent = incomingByReleaseBeat.get(nextEvent.beat);
  const ease = (from: boolean, to: boolean, start: number, end: number): number => {
    const t = THREE.MathUtils.clamp((beat - start) / Math.max(end - start, 0.001), 0, 1);
    return (from ? 1 : 0) + ((to ? 1 : 0) - (from ? 1 : 0)) * minimumJerk(t);
  };
  const releaseBeat = throwReleaseBeat(nextEvent);
  if (!incomingEvent) {
    return ease(isOverheadThrow(previousEvent), isOverheadThrow(nextEvent),
      previousEvent ? throwReleaseBeat(previousEvent) : releaseBeat - 1, releaseBeat);
  }
  const catchBeat = throwContactBeat(incomingEvent);
  if (beat < catchBeat) {
    // Empty-handed: from the last release to the coming catch.
    const start = previousEvent ? throwReleaseBeat(previousEvent) : catchBeat - 1;
    const from = previousEvent ? isOverheadThrow(previousEvent) : isOverheadCatch(incomingEvent);
    return ease(from, isOverheadCatch(incomingEvent), start, catchBeat);
  }
  // Carrying: from the catch to the release of the same prop.
  return ease(isOverheadCatch(incomingEvent), isOverheadThrow(nextEvent), catchBeat, releaseBeat);
}

/**
 * How far one hand has wound an overhead club back, from 0 to 1: the same wind-up its
 * carry's path makes, see OVERHEAD_WINDUP_BACK, so the club can lean back with it.
 */
export function sampleOverheadWindup(
  outgoingEvents: ThrowEvent[],
  incomingByReleaseBeat: Map<number, ThrowEvent>,
  beat: number,
): number {
  if (currentPropType !== "club") return 0;
  const nextEvent = outgoingEvents.find((event) => throwReleaseBeat(event) >= beat);
  if (!nextEvent) return 0;
  const incomingEvent = incomingByReleaseBeat.get(nextEvent.beat);
  if (!incomingEvent) return 0;
  const following = followingThrow(incomingEvent);
  if (!windsUpOverhead(incomingEvent, following)) return 0;
  const catchBeat = throwContactBeat(incomingEvent);
  const releaseBeat = throwReleaseBeat(following);
  if (beat < catchBeat) return 0;
  return overheadWindupEnvelope((beat - catchBeat) / Math.max(releaseBeat - catchBeat, 0.001));
}

function isClubBackcross(event: ThrowEvent): boolean {
  return event.style === "backcross" && event.value >= 3 && event.sourceHand !== event.destinationHand;
}

/** The whip's weight while the empty hand recovers from a club backcross: 1 at release, easing to 0. */
function clubBackcrossRecovery(released: ThrowEvent, incoming: ThrowEvent | undefined, beat: number): number {
  const releaseBeat = throwReleaseBeat(released);
  const span = Math.min(0.5, incoming ? Math.max(throwContactBeat(incoming) - releaseBeat, 0.05) : 0.5);
  return 1 - minimumJerk(THREE.MathUtils.clamp((beat - releaseBeat) / span, 0, 1));
}

/**
 * How far round one hand has whipped a club backcross in its fingers, from 0 hanging below
 * the handle to 1 standing up along the throw: the same turn the carry's path lifts the
 * club's centre for, see CLUB_BACKCROSS_LIFT. Once the club has gone the empty hand eases
 * back out of it on the way to the next catch, rather than snapping round.
 */
export function sampleClubBackcrossWhip(
  outgoingEvents: ThrowEvent[],
  incomingByReleaseBeat: Map<number, ThrowEvent>,
  beat: number,
): number {
  if (currentPropType !== "club") return 0;
  const nextEvent = outgoingEvents.find((event) => throwReleaseBeat(event) >= beat);
  if (!nextEvent) return 0;
  const incomingEvent = incomingByReleaseBeat.get(nextEvent.beat);
  const previousEvent = outgoingEvents[outgoingEvents.indexOf(nextEvent) - 1];
  if (previousEvent && isClubBackcross(previousEvent) && (!incomingEvent || beat < throwContactBeat(incomingEvent))) {
    return clubBackcrossRecovery(previousEvent, incomingEvent, beat);
  }
  if (!incomingEvent || isNextHoldEvent(incomingEvent)) return 0;
  const following = followingThrow(incomingEvent);
  if (!(following.style === "backcross" && following.value >= 3 && following.sourceHand !== following.destinationHand)) return 0;
  const catchBeat = throwContactBeat(incomingEvent);
  if (beat < catchBeat) return 0;
  return clubBackcrossTurn((beat - catchBeat) / Math.max(throwReleaseBeat(following) - catchBeat, 0.001));
}

/**
 * How far one hand is into the shoulder-throw pose, from 0 (standard) to 1: the arm swung
 * back past the hip with the hand behind it. It eases in across the carry that leads to a
 * shoulder throw and back out while the hand is empty on its way to the next catch, which
 * is always made in front, the way sampleBackcrossBlend paces a backcross.
 */
export function sampleShoulderBlend(
  outgoingEvents: ThrowEvent[],
  incomingByReleaseBeat: Map<number, ThrowEvent>,
  beat: number,
): number {
  const nextIndex = outgoingEvents.findIndex((event) => throwReleaseBeat(event) >= beat);
  if (nextIndex < 0) return 0;
  const nextEvent = outgoingEvents[nextIndex];
  const previousEvent = outgoingEvents[nextIndex - 1];
  const incomingEvent = incomingByReleaseBeat.get(nextEvent.beat);
  const catchBeforeNext = incomingEvent ? throwContactBeat(incomingEvent) : -Infinity;
  const releaseOfPrevious = previousEvent ? throwReleaseBeat(previousEvent) : -Infinity;
  if (beat < catchBeforeNext && releaseOfPrevious > -Infinity) {
    if (!isShoulderThrow(previousEvent)) return 0;
    const t = THREE.MathUtils.clamp((beat - releaseOfPrevious) / Math.max(catchBeforeNext - releaseOfPrevious, 0.001), 0, 1);
    return 1 - minimumJerk(t);
  }
  if (!isShoulderThrow(nextEvent)) return 0;
  const releaseNext = throwReleaseBeat(nextEvent);
  const startBeat = Math.max(catchBeforeNext, releaseNext - 2);
  const t = THREE.MathUtils.clamp((beat - startBeat) / Math.max(releaseNext - startBeat, 0.001), 0, 1);
  return minimumJerk(t);
}

export function sampleBackcrossBlend(
  outgoingEvents: ThrowEvent[],
  incomingByReleaseBeat: Map<number, ThrowEvent>,
  beat: number,
  _secondsPerBeat: number,
): number {
  const nextIndex = outgoingEvents.findIndex((event) => throwReleaseBeat(event) >= beat);
  if (nextIndex < 0) return 0;
  const nextEvent = outgoingEvents[nextIndex];
  const previousEvent = outgoingEvents[nextIndex - 1];

  const nextIsBackcross = nextEvent.style === "backcross" && nextEvent.value >= 3 && nextEvent.sourceHand !== nextEvent.destinationHand;

  const incomingEvent = incomingByReleaseBeat.get(nextEvent.beat);
  const catchBeforeNext = incomingEvent ? throwContactBeat(incomingEvent) : -Infinity;

  const releaseOfPrev = previousEvent ? throwReleaseBeat(previousEvent) : -Infinity;
  const prevIsBackcross = previousEvent !== undefined && previousEvent.style === "backcross" && previousEvent.value >= 3 && previousEvent.sourceHand !== previousEvent.destinationHand;

  // If beat < catchBeforeNext, the hand is in empty flight from releaseOfPrev to catchBeforeNext.
  if (beat < catchBeforeNext && releaseOfPrev > -Infinity) {
    const flightDuration = Math.max(catchBeforeNext - releaseOfPrev, 0.001);
    const t = THREE.MathUtils.clamp((beat - releaseOfPrev) / flightDuration, 0, 1);
    const startVal = prevIsBackcross ? 1 : 0;
    const endVal = 0; // All catches are standard, in front of the body
    return startVal + (endVal - startVal) * minimumJerk(t);
  }

  // If beat >= catchBeforeNext, the hand is carrying the club from catchBeforeNext to throwReleaseBeat(nextEvent).
  const releaseNext = throwReleaseBeat(nextEvent);
  const startBeat = Math.max(catchBeforeNext, releaseNext - 2); // default max dwell if no catch
  const dwellDuration = Math.max(releaseNext - startBeat, 0.001);
  const t = THREE.MathUtils.clamp((beat - startBeat) / dwellDuration, 0, 1);

  const startVal = 0; // All catches start standard
  const endVal = nextIsBackcross ? 1 : 0; // Blend to backcross posture if throwing a backcross
  return startVal + (endVal - startVal) * minimumJerk(t);
}
