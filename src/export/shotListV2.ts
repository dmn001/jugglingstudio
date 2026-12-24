import type { ThrowStyle } from "../core/types";
import type { CameraView } from "../scene/JugglingRenderer";
import type { LocationId } from "../scene/locations";
import { secondsAtBeat, type FrameRegion } from "./frameTimeline";

/**
 * One camera angle of the Auto shot V2 edit. A static angle is a direction the camera looks
 * from, relative to the way the juggler faces (+z in front of them, +x to their left as seen
 * from the front, +y up), with a zoom on the view's own fit; it is laid over the front view.
 * A moving angle (the orbit) is a view of its own and has no direction.
 */
export type ShotAngle = {
  id: string;
  view: CameraView;
  back?: readonly [number, number, number];
  zoom?: number;
};

export type ShotV2 = {
  /** Beat the shot begins on: a line's start, or after the catches of a turn running into it. */
  startBeat: number;
  angle: ShotAngle;
};

/** Straight in front of the juggler: used for opening variety and tricks that flatten from the side. */
const FRONT: ShotAngle = { id: "front", view: "front", back: [0, 0, 1] };

/** Low straight-on front view: part of the close front set for Mills Mess and synchronous patterns. */
const LOW_FRONT: ShotAngle = { id: "low-front", view: "front", back: [0, -0.22, 1] };

/** Elevated front-top view: shows backcrosses, Mills Mess and crossing depth clearly from above. */
const HIGH_FRONT: ShotAngle = { id: "high-front", view: "front", back: [0, 0.65, 1], zoom: 1.05 };

/** Three-quarter front angles: fallback for body throws in narrow rooms where pure side clips outside the walls. */
const THREE_QUARTER_LEFT: ShotAngle = { id: "three-quarter-left", view: "front", back: [-0.64, 0.05, 0.77] };
const THREE_QUARTER_RIGHT: ShotAngle = { id: "three-quarter-right", view: "front", back: [0.64, 0.05, 0.77] };

/** Pure side profile angles: show body throws and reverse body throws clearly in profile. */
const SIDE_LEFT: ShotAngle = { id: "side-left", view: "front", back: [-1, 0.05, 0] };
const SIDE_RIGHT: ShotAngle = { id: "side-right", view: "front", back: [1, 0.05, 0] };

/** The location's own wide shot: the routine opens and closes on it where it is wide. */
const WIDE: ShotAngle = { id: "wide", view: "wide" };

/** Straight behind the juggler: used for backcrosses, and occasionally on normal lines. */
const BACK: ShotAngle = { id: "back", view: "back" };

/** High sweeping drone view: used on open outdoor locations, led by the rooftop city view. */
const DRONE: ShotAngle = { id: "drone", view: "drone" };

/** Open outdoor locations where a sweeping drone shot frames the surroundings well. */
const DRONE_LOCATIONS: ReadonlySet<LocationId> = new Set<LocationId>(["rooftop", "beach", "lawn", "park"]);

/**
 * A high corner shot from well back, for a room too small for its wide shot to stand back
 * from the front view's fit (the squash court's is no further back at all, the studio's only
 * half as far again): the room's walls are then in shot round the juggler instead.
 */
const CORNER_WIDE: ShotAngle = { id: "corner-wide", view: "front", back: [0.35, 0.42, 0.84], zoom: 1.6 };

/** The rooms whose wide shot is too cramped to open an edit on (see CORNER_WIDE). */
const CRAMPED_WIDE: ReadonlySet<LocationId> = new Set<LocationId>(["squash-court", "studio"]);

/** Straight-on front angles that preserve left-right symmetry for synchronous patterns. */
const FRONT_SYMMETRIC_ANGLES: ReadonlySet<string> = new Set(["front", "low-front", "high-front", "wide"]);

/** Close straight-on front angles for Mills Mess (excludes wide, which is too far to read the weave). */
const MILLS_MESS_ANGLES: readonly ShotAngle[] = [FRONT, LOW_FRONT, HIGH_FRONT];

/** Pure side angles for body throws and reverse body throws. */
const BODY_THROW_ANGLES: readonly ShotAngle[] = [SIDE_LEFT, SIDE_RIGHT];

/** Fallback angled side views where pure side angles are unsuited (e.g. squash court). */
const BODY_THROW_FALLBACK_ANGLES: readonly ShotAngle[] = [THREE_QUARTER_LEFT, THREE_QUARTER_RIGHT];

/** The angles the edit cuts between, after the opening shot. */
export const SHOT_ANGLES_V2: readonly ShotAngle[] = [
  FRONT,
  LOW_FRONT,
  HIGH_FRONT,
  THREE_QUARTER_LEFT,
  THREE_QUARTER_RIGHT,
  SIDE_LEFT,
  SIDE_RIGHT,
  { id: "behind-left", view: "front", back: [-0.55, 0.3, -0.78] },
  { id: "behind-right", view: "front", back: [0.55, 0.3, -0.78] },
  BACK,
  { id: "orbit", view: "orbit" },
  DRONE,
];

/**
 * Angles that frame a location badly: in the squash court a side angle stands outside the
 * narrow court and leaves the juggler cut off at the edge of the frame.
 */
const UNSUITED: Partial<Record<LocationId, ReadonlySet<string>>> = {
  "squash-court": new Set(["side-left", "side-right", "wide"]),
  // The wide shot is cramped in the small rooms (see CRAMPED_WIDE), so it only opens and closes.
  "studio": new Set(["wide"]),
};

/**
 * What a cut can go to: the angles, and the place's own wide shot, so a long routine pulls back
 * to show the room or the view part way through rather than only at its two ends.
 */
const CUT_CHOICES: readonly ShotAngle[] = [...SHOT_ANGLES_V2, WIDE];

/**
 * Relative weight of each angle on ordinary lines: orbit, front, and wide are favoured
 * while pure side and behind-the-shoulder angles stay rarer in the normal mix.
 */
const ANGLE_WEIGHTS: Readonly<Record<string, number>> = {
  "orbit": 3,
  "front": 2.2,
  "wide": 1.4,
  "side-left": 0.45,
  "side-right": 0.45,
  "behind-left": 0.45,
  "behind-right": 0.45,
  "back": 0.45,
  "drone": 0.8,
};

function angleWeight(angle: ShotAngle): number {
  return ANGLE_WEIGHTS[angle.id] ?? 1;
}

function isMovingAngle(angle: ShotAngle): boolean {
  return angle.view === "orbit" || angle.view === "orbit-2" || angle.view === "drone";
}

/** Shortest a shot is held, in seconds: a line shorter than this keeps the shot before it. */
export const MIN_SHOT_SECONDS = 3.5;

/** The least a cut turns the camera, in degrees, so the cut reads as a new angle. */
export const MIN_CUT_DEGREES = 30;

/** A turn's span: from its launch to the beat its last catch lands on. */
export type TurnSpan = { launchStartBeat: number; catchEndBeat: number };

export type ShotListV2Options = {
  /** The routine's line spans, in order. */
  regions: readonly FrameRegion[];
  /** The routine's last beat. */
  totalBeats: number;
  /** The routine's turns, so no cut lands while one is in the air. */
  turns: readonly TurnSpan[];
  /** Where the routine is at a beat, for the angles that suit it. */
  locationAt: (beat: number) => LocationId;
  /** Throw style at a beat, so backcrosses are filmed from behind or front-top. */
  styleAt?: (beat: number) => ThrowStyle | undefined;
  /** True for lines whose siteswap/trick reads poorly in pure side profile (avoids side-left/side-right). */
  preferFrontAt?: (beat: number) => boolean;
  /** True for synchronous patterns, which are framed straight-on from the front to show their symmetry. */
  synchronousAt?: (beat: number) => boolean;
  /** Seeded so the same routine always cuts the same way. */
  seed?: number;
};

/** The wide shot an edit opens and closes on, in this location. */
export function openingShot(location: LocationId): ShotAngle {
  return CRAMPED_WIDE.has(location) ? CORNER_WIDE : WIDE;
}

/** The angle between two shots' directions, in degrees; undefined if either one moves. */
export function angleBetween(a: ShotAngle, b: ShotAngle): number | undefined {
  const first = directionOf(a);
  const second = directionOf(b);
  if (!first || !second) return undefined;
  const dot = first[0] * second[0] + first[1] * second[1] + first[2] * second[2];
  return Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI;
}

function directionOf(angle: ShotAngle): [number, number, number] | undefined {
  // The location's wide shot looks from in front and a little above; back looks straight from behind.
  const back = angle.back
    ?? (angle.view === "wide" ? [0, 0.3, 1]
      : angle.view === "back" ? [0, 0, -1]
      : undefined);
  if (!back) return undefined;
  const length = Math.hypot(back[0], back[1], back[2]);
  return [back[0] / length, back[1] / length, back[2] / length];
}

/** FNV-1a over the script, so each routine gets its own edit and keeps it. */
export function seedFromScript(script: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < script.length; index += 1) {
    hash ^= script.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash === 0 ? 1 : hash;
}

/** A small deterministic generator, the same form the audio noise uses. */
function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/**
 * The beat a cut planned for `beat` can be taken on: there, or, if a turn is in the air then,
 * once that turn's last catch has landed.
 */
export function cutBeatClearOfTurns(beat: number, turns: readonly TurnSpan[]): number {
  let cut = beat;
  // A turn's catches can run into the next one's launch, so keep going until none overlaps.
  for (let moved = true; moved;) {
    moved = false;
    for (const turn of turns) {
      if (cut > turn.launchStartBeat && cut < turn.catchEndBeat) {
        cut = turn.catchEndBeat;
        moved = true;
      }
    }
  }
  return cut;
}

/** Whether a throw style is a behind-the-back / under-the-leg body throw that reads best in profile. */
function isBodyThrowStyle(style: ThrowStyle | undefined): boolean {
  return style === "albert" || style === "trebla";
}

/** Whether a throw style claims its own camera framing (overriding minimum hold and rooftop drone). */
function isDedicatedStyle(style: ThrowStyle | undefined): boolean {
  return style === "backcross" || isBodyThrowStyle(style) || style === "millsMess";
}

/** Suited side angles for body throws in `location`: pure sides, or 3/4 where pure sides clip outside the room. */
function bodyThrowCandidates(location: LocationId): readonly ShotAngle[] {
  const unsuited = UNSUITED[location];
  const pure = BODY_THROW_ANGLES.filter(angle => !unsuited?.has(angle.id));
  return pure.length > 0 ? pure : BODY_THROW_FALLBACK_ANGLES.filter(angle => !unsuited?.has(angle.id));
}

/**
 * Auto shot V2: a director's edit. It opens on a wide shot of
 * the place (a high corner shot where the place's wide shot is cramped) and closes on one.
 * Between, it cuts on the line boundaries, but:
 * - never while a turn is in the air: a cut that would land there waits for its last catch;
 * - never on a shot shorter than MIN_SHOT_SECONDS: a short line keeps the shot before it
 *   (backcross, body-throw and Mills Mess lines still cut to their preferred framing);
 * - always to an angle at least MIN_CUT_DEGREES from the last, and not one used in the last
 *   few shots, drawn from the seed so the same routine always cuts the same way;
 * - backcross lines get a straight `back` or `high-front` view;
 * - body throw and reverse body throw lines get pure side views (`side-left` / `side-right`,
 *   falling back to three-quarter in narrow rooms where side angles are unsuited);
 * - Mills Mess lines get close front views (`front`, `low-front`, `high-front`, never `wide`);
 * - open outdoor locations (`rooftop`, `beach`, `lawn`, `park`) can take a `drone` shot, with the
 *   `rooftop` city view guaranteed one when visited;
 * - only to angles that frame the place the routine is in at that moment.
 */
export function buildShotListV2(options: ShotListV2Options): ShotV2[] {
  const { regions, totalBeats, turns, locationAt, styleAt, preferFrontAt, synchronousAt } = options;
  const secondsAt = (beat: number) => secondsAtBeat(beat, regions);
  const lines = regions.filter(region => region.endBeat > region.startBeat && region.startBeat < totalBeats);
  const random = makeRandom(options.seed ?? 1);
  const openLocation = locationAt(0);
  // Multi-line edits deterministically mix `front` and `wide` openers in spacious rooms
  // rather than always opening on `wide`. Mix the seed with a multiplicative hash so small
  // consecutive seeds (1, 2, 3, ...) spread evenly instead of clustering on the first LCG step.
  const openRoll = ((Math.imul((options.seed ?? 1) ^ 0x9e3779b9, 2654435761) >>> 0) / 0x100000000);
  const openStyle = styleAt?.(0);
  const firstAngle = isBodyThrowStyle(openStyle)
    ? bodyThrowCandidates(openLocation)[openRoll < 0.5 ? 0 : Math.min(1, bodyThrowCandidates(openLocation).length - 1)]
    : openStyle === "millsMess"
      ? FRONT
      : synchronousAt?.(0)
        ? (lines.length > 1 && !CRAMPED_WIDE.has(openLocation) && openRoll >= 0.4 ? openingShot(openLocation) : FRONT)
        : lines.length > 1 && !CRAMPED_WIDE.has(openLocation) && openRoll < 0.4
          ? FRONT
          : openingShot(openLocation);
  const shots: ShotV2[] = [{ startBeat: 0, angle: firstAngle }];
  if (lines.length <= 1) return shots;

  const lastLine = lines[lines.length - 1];
  const closingBeat = cutBeatClearOfTurns(lastLine.startBeat, turns);
  const recent: string[] = [shots[0].angle.id];
  const middleLines = lines.slice(1, -1);
  const hasRooftopCut = middleLines.some(line => {
    const beat = cutBeatClearOfTurns(line.startBeat, turns);
    return beat < line.endBeat && locationAt(beat) === "rooftop"
      && !isDedicatedStyle(styleAt?.(beat)) && synchronousAt?.(beat) !== true;
  });
  let droneUsed = false;

  const pickWeighted = (pool: readonly ShotAngle[]): ShotAngle => {
    const total = pool.reduce((sum, angle) => sum + angleWeight(angle), 0);
    let target = random() * total;
    for (const angle of pool) {
      target -= angleWeight(angle);
      if (target <= 0) return angle;
    }
    return pool[pool.length - 1];
  };

  const canCutBetween = (from: ShotAngle, candidate: ShotAngle): boolean => {
    if (candidate.id === from.id) return false;
    const between = angleBetween(from, candidate);
    return between === undefined || between >= MIN_CUT_DEGREES;
  };

  /** An angle for a cut at `beat` after `previous`, and before `next` if that is known. */
  const pick = (beat: number, previous: ShotAngle, next?: ShotAngle): ShotAngle => {
    const location = locationAt(beat);
    const unsuited = UNSUITED[location];
    const avoidSide = preferFrontAt?.(beat) === true;
    const frontOnly = synchronousAt?.(beat) === true;
    const suits = (angle: ShotAngle) => {
      if (unsuited?.has(angle.id)) return false;
      if (frontOnly && !FRONT_SYMMETRIC_ANGLES.has(angle.id)) return false;
      if (avoidSide && (angle.id === "side-left" || angle.id === "side-right")) return false;
      if (angle.view === "drone") {
        // Reserve the drone shot for open outdoor venues, and for rooftop when the routine visits it.
        return !droneUsed && !hasRooftopCut && DRONE_LOCATIONS.has(location);
      }
      return true;
    };
    const turnsFrom = (from: ShotAngle, angle: ShotAngle) => {
      if (isMovingAngle(angle) && isMovingAngle(from)) return false;
      const between = angleBetween(from, angle);
      return between === undefined || between >= MIN_CUT_DEGREES;
    };
    const turnsEnough = (angle: ShotAngle) => turnsFrom(previous, angle) && (!next || turnsFrom(angle, next));
    const tiers = [
      CUT_CHOICES.filter(angle => suits(angle) && turnsEnough(angle) && !recent.slice(-3).includes(angle.id)),
      CUT_CHOICES.filter(angle => suits(angle) && turnsEnough(angle) && angle.id !== previous.id),
      CUT_CHOICES.filter(angle => suits(angle) && angle.id !== previous.id),
    ];
    const pool = tiers.find(tier => tier.length > 0)!;
    return pickWeighted(pool);
  };

  for (const line of middleLines) {
    const beat = cutBeatClearOfTurns(line.startBeat, turns);
    if (beat >= line.endBeat) continue;
    const previous = shots[shots.length - 1];
    const style = styleAt?.(beat);
    const isBackcross = style === "backcross";
    const isBodyThrow = isBodyThrowStyle(style);
    const isMillsMess = style === "millsMess";
    const isForcedStyle = isBackcross || isBodyThrow || isMillsMess;
    const isSynchronous = synchronousAt?.(beat) === true;
    const isRooftopDrone = !isForcedStyle && !isSynchronous && !droneUsed && locationAt(beat) === "rooftop";
    // Held long enough, and leaving the next shot (the close) long enough too.
    // Backcross, body-throw and Mills Mess lines always cut to their preferred framing.
    if (!isForcedStyle && !isRooftopDrone) {
      if (secondsAt(beat) - secondsAt(previous.startBeat) < MIN_SHOT_SECONDS) continue;
      if (secondsAt(closingBeat) - secondsAt(beat) < MIN_SHOT_SECONDS) continue;
    } else if (beat >= closingBeat) {
      continue;
    }

    if (isBackcross) {
      const alreadyBackcross = styleAt?.(previous.startBeat) === "backcross"
        && (previous.angle.id === BACK.id || previous.angle.id === HIGH_FRONT.id);
      if (alreadyBackcross) continue;
      const canBack = canCutBetween(previous.angle, BACK);
      const canHighFront = canCutBetween(previous.angle, HIGH_FRONT);
      const backcrossAngle = canBack && canHighFront
        ? (random() < 0.65 ? BACK : HIGH_FRONT)
        : canBack ? BACK
        : HIGH_FRONT;
      shots.push({ startBeat: beat, angle: backcrossAngle });
      recent.push(backcrossAngle.id);
      continue;
    }

    if (isBodyThrow) {
      const candidates = bodyThrowCandidates(locationAt(beat));
      const alreadyBodyThrow = isBodyThrowStyle(styleAt?.(previous.startBeat))
        && candidates.some(candidate => candidate.id === previous.angle.id);
      if (alreadyBodyThrow) continue;
      const fresh = candidates.filter(candidate => canCutBetween(previous.angle, candidate) && !recent.slice(-3).includes(candidate.id));
      const clear = candidates.filter(candidate => canCutBetween(previous.angle, candidate));
      const other = candidates.filter(candidate => candidate.id !== previous.angle.id);
      const pool = fresh.length > 0 ? fresh : clear.length > 0 ? clear : other.length > 0 ? other : candidates;
      const sideAngle = pickWeighted(pool);
      shots.push({ startBeat: beat, angle: sideAngle });
      recent.push(sideAngle.id);
      continue;
    }

    if (isMillsMess) {
      const alreadyMillsMess = styleAt?.(previous.startBeat) === "millsMess"
        && MILLS_MESS_ANGLES.some(candidate => candidate.id === previous.angle.id);
      if (alreadyMillsMess) continue;
      const fresh = MILLS_MESS_ANGLES.filter(candidate => canCutBetween(previous.angle, candidate) && !recent.slice(-3).includes(candidate.id));
      const clear = MILLS_MESS_ANGLES.filter(candidate => canCutBetween(previous.angle, candidate));
      const other = MILLS_MESS_ANGLES.filter(candidate => candidate.id !== previous.angle.id);
      const pool = fresh.length > 0 ? fresh : clear.length > 0 ? clear : other;
      const frontAngle = pickWeighted(pool);
      shots.push({ startBeat: beat, angle: frontAngle });
      recent.push(frontAngle.id);
      continue;
    }

    if (isRooftopDrone) {
      droneUsed = true;
      shots.push({ startBeat: beat, angle: DRONE });
      recent.push(DRONE.id);
      continue;
    }

    const angle = pick(beat, previous.angle);
    if (angle.view === "drone") droneUsed = true;
    shots.push({ startBeat: beat, angle });
    recent.push(angle.id);
  }

  // The close: the wide shot again, unless the shot before it has not been held long enough,
  // in which case the close takes over from it rather than cutting twice in quick succession.
  const close = openingShot(locationAt(closingBeat));
  if (closingBeat < totalBeats) {
    const beforeClose = shots[shots.length - 1];
    const beforeStyle = styleAt?.(beforeClose.startBeat);
    const keepForStyle =
      (beforeStyle === "backcross" && (beforeClose.angle.id === BACK.id || beforeClose.angle.id === HIGH_FRONT.id)) ||
      (isBodyThrowStyle(beforeStyle) && bodyThrowCandidates(locationAt(beforeClose.startBeat)).some(c => c.id === beforeClose.angle.id)) ||
      (beforeStyle === "millsMess" && MILLS_MESS_ANGLES.some(c => c.id === beforeClose.angle.id));
    if (shots.length > 1 && !keepForStyle && secondsAt(closingBeat) - secondsAt(beforeClose.startBeat) < MIN_SHOT_SECONDS) {
      shots.pop();
    }
    const last = shots[shots.length - 1];
    const lastStyle = styleAt?.(last.startBeat);
    const lockLastForStyle =
      (lastStyle === "backcross" && (last.angle.id === BACK.id || last.angle.id === HIGH_FRONT.id)) ||
      (isBodyThrowStyle(lastStyle) && bodyThrowCandidates(locationAt(last.startBeat)).some(c => c.id === last.angle.id)) ||
      (lastStyle === "millsMess" && MILLS_MESS_ANGLES.some(c => c.id === last.angle.id));
    // The cut into the close turns the camera as far as every other cut does.
    const into = angleBetween(last.angle, close);
    if (shots.length > 1 && !lockLastForStyle && into !== undefined && into < MIN_CUT_DEGREES) {
      last.angle = pick(last.startBeat, shots[shots.length - 2].angle, close);
    }
    if (shots[shots.length - 1].angle.id !== close.id) shots.push({ startBeat: closingBeat, angle: close });
  }
  return shots;
}
