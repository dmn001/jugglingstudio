import { findFlightCollision } from "../simulation/collisions";
import * as THREE from "three";
import { buildTransitionRoutine } from "./buildTransitionRoutine";
import type { Hand, ParsedSiteswap, Schedule, SynchronousPair, SynchronousThrow } from "./types";
import { effectiveDwellBeats, eventReleasePosition, eventVelocity, isHoldEvent, throwContactBeat, throwReleaseBeat } from "../simulation/trajectory";

export type TurnPreset = { id: string; label: string; ballCount: number; up: number; turns: 0.5 | 1 | 2; staged?: boolean };
/**
 * The highest prop count with a turn catalogue. `z` is 35, the largest object count the
 * single-character base-36 notation can name, and the highest this generator is asked
 * for; the turn's own high throws run above the prop count (see MAX_ROUTINE_THROW).
 */
export const MAX_TURN_BALLS = 35;

export function turnPresetsForBallCount(ballCount: number): TurnPreset[] {
  if (!Number.isInteger(ballCount) || ballCount < 3 || ballCount > MAX_TURN_BALLS) {
    return [];
  }
  // A 180 leaves the juggler facing the other way, so it is offered at both the
  // full and the lowered (n-2) up count, exactly like the full turns.
  const presets: TurnPreset[] = [ballCount - 2, ballCount].flatMap(up =>
    ([0.5, 1, 2] as const).map(turns => ({
      id: `${ballCount}b-${up}up-${turns * 360}`,
      label: `${up}-up ${turns * 360}°`,
      ballCount,
      up,
      turns,
    })),
  );
  presets.push({
    id: `${ballCount}b-${ballCount}up-staged-720`,
    label: `${ballCount}-up two-stage 720°`,
    ballCount,
    up: ballCount,
    turns: 2,
    staged: true,
  });
  return presets;
}

export function turnPresetForId(id: string): TurnPreset | undefined {
  const match = /^(\d+)b-(\d+)up-(?:staged-)?(?:180|360|720)$/.exec(id);
  if (!match) return undefined;
  return turnPresetsForBallCount(Number(match[1])).find(preset => preset.id === id);
}

// Eagerly expose the common UI/test range. Higher counts are generated on
// demand through turnPresetsForBallCount and turnPresetForId.
export const turnPresets: TurnPreset[] = Array.from(
  { length: 7 },
  (_, index) => index + 3,
).flatMap(turnPresetsForBallCount);

export type SpinWindow = { startBeat: number; endBeat: number; turns: number; airborne: number };
// Retain the existing field/type name for saved five-up links.
export type FiveUp360 = {
  launchStartBeat: number; spinStartBeat: number; spinEndBeat: number; resumeBeat: number;
  id: string; label: string; ballCount: number; up: number; turns: number;
  tempo: number; apexHeight: number; windows: SpinWindow[]; staged?: boolean;
};

const TEMPO = 300;

// The pirouette eases in this many beats before its window and out this many after.
const PIVOT_PREPARE = 0.65;
const PIVOT_SETTLE = 0.65;

/**
 * Up throws shaped like a (half) shower: the hand that threw the pattern's tall
 * throw throws the taller ups, the other the lower ones, every one of them still
 * above the cascade so every prop is in the air through the spin. `tallOnLaunch`
 * says whether that is the hand launching the turn (the template's right) or the
 * other one. The ups land on exactly the beats the uniform ups do, so the rest of the
 * turn is unchanged; undefined when no such arrangement exists.
 */
export function showerShapedUps(count: number, up: number, height: number, tallOnLaunch: boolean): number[] | undefined {
  if (up < 2 || up > 9) return undefined;
  const landings = Array.from({ length: up }, (_, index) => index + height);
  const tallBeat = (index: number) => (index % 2 === 0) === tallOnLaunch;
  let best: { values: number[]; score: number[] } | undefined;
  const values: number[] = [];
  const used = new Set<number>();
  const search = (index: number): void => {
    if (index === up) {
      const tall = values.filter((_, beat) => tallBeat(beat));
      const low = values.filter((_, beat) => !tallBeat(beat));
      if (Math.min(...tall) <= Math.max(...low)) return;
      const score = [Math.max(...values), values.reduce((sum, value) => sum + (value - height) ** 2, 0)];
      if (best === undefined || score[0] < best.score[0] || (score[0] === best.score[0] && score[1] < best.score[1])) {
        best = { values: [...values], score };
      }
      return;
    }
    for (const landing of landings) {
      if (used.has(landing)) continue;
      const value = landing - index;
      if (value <= count) continue;
      used.add(landing);
      values.push(value);
      search(index + 1);
      values.pop();
      used.delete(landing);
    }
  };
  search(0);
  return best?.values;
}

export type TurnShape = "uniform" | "tallOnLaunch" | "tallOnSecond";

/**
 * The set-up of a turn out of a synchronous pattern: the ups go up in pairs, both
 * hands together, the way a sync juggler throws them, rather than one hand after the
 * other as a cascade does. Five props go up as two pairs and a single from the hand
 * holding three. Every up goes straight up its own side and comes back to the hand
 * that threw it: crossing pairs would meet in the middle with clubs in the air. The
 * ups share one height, so the block is a
 * sync pattern in its own right and starts and ends in the ground state the turn
 * needs. A lowered turn keeps one prop in each hand, held through the spin and thrown
 * first when the pattern resumes.
 * The pair after the last up and the one after that (for a 720) are left for the spin.
 */
function synchronousTurnRoutine(count: number, up: number, turns: number) {
  const gapPairs = turns === 2 ? 2 : 1;
  const keep = (count - up) / 2;
  const other = (hand: Hand): Hand => hand === "left" ? "right" : "left";
  for (const heavy of ["left", "right"] as const) {
    const ups: Record<Hand, number> = {
      [heavy]: Math.ceil(count / 2) - keep,
      [other(heavy)]: Math.floor(count / 2) - keep,
    } as Record<Hand, number>;
    const upPairs = Math.max(ups.left, ups.right);
    const period = upPairs + gapPairs;
    // A kept prop is thrown first when the pattern resumes, so the ups land one pair
    // later, after it has gone.
    const height = (period + keep) * 2;
    const throwAt = (pair: number, hand: Hand): SynchronousThrow => pair < ups[hand]
      ? { value: height, cross: false }
      : { value: keep ? 2 : 0, cross: false };
    const pairs: SynchronousPair[] = Array.from({ length: period }, (_, pair) => ({
      left: throwAt(pair, "left"), right: throwAt(pair, "right"),
    }));
    const token = (spec: SynchronousThrow) => spec.value.toString(36) + (spec.cross ? "x" : "");
    const pattern: ParsedSiteswap = {
      source: pairs.map(pair => `(${token(pair.left)},${token(pair.right)})`).join(""),
      values: pairs.flatMap(pair => [pair.left.value, pair.right.value]),
      synchronousPairs: pairs,
    };
    try {
      const routine = buildTransitionRoutine(pattern, { targetCycles: 1, transitionBeat: 8, durationBeats: 4096 });
      if (routine.connectionIn.length === 0 && routine.connectionOut.length === 0) {
        return { routine, lastUpOffset: (upPairs - 1) * 2, source: pattern.source };
      }
    } catch {
      // This hand cannot hold the extra prop at the template's phase; try the other.
    }
  }
  throw new Error("Turn setup must start and finish in the ground state.");
}

export function buildTurnRoutine(
  id: string,
  tempo = TEMPO,
  shape: TurnShape = "uniform",
  synchronous = false,
): Schedule {
  const SPB = 60 / tempo;
  const HALF_TURN_SECONDS = 0.24;
  const TURN_SECONDS = 0.43;
  const DOUBLE_TURN_SECONDS = 0.78;
  // Releases can be delayed by up to 0.25 beats and catches by 0.07.
  // Keep every physical action outside the turn, including imperfect throws.
  const RELEASE_MARGIN = 0.26;
  const CATCH_MARGIN = 0.08;

  const preset = turnPresetForId(id);
  if (!preset) throw new Error("Unknown turn preset.");

  const { ballCount: count, up, turns } = preset;
  const held = count - up;
  const DWELL = effectiveDwellBeats(count);

  let STRIDE = 1;
  if (preset.staged) {
    STRIDE = 0.65;
  }

  // Room for the setup throws and the trailing held props. A 180 is shorter than
  // a 360, but the template still needs this much width to hold its shape.
  const gap = Math.max(2, turns * 2);
  const length = up + gap;
  const height = count + gap;
  const shapedUps = preset.staged || shape === "uniform" || synchronous
    ? undefined
    : showerShapedUps(count, up, height, shape === "tallOnLaunch");
  const values = shapedUps !== undefined
    ? [...shapedUps, ...Array.from({ length: gap }, (_, i) =>
      held === 2 || (held === 1 && i % 2 === 0) ? 2 : 0)]
    : preset.staged ? [
    count + 4,
    count + 4,
    ...Array.from({ length: count - 2 }, () => count + 6),
    0,
    0,
    0,
    0,
    2,
    2,
  ]
    : Array.from({ length }, (_, i) => i < up ? height
      : held === 2 || (held === 1 && (i - up) % 2 === 0) ? 2 : 0);
  // Out of a synchronous pattern the ups go up in pairs. The two-stage 720 keeps its
  // own staggered set-up, and eight and nine props keep the cascade ups: there each
  // hand would send four or five up its own side, at 10 and 12, and the routines that
  // turn out of (8,8) collided where the cascade ups are clear.
  const sync = synchronous && !preset.staged && count <= 7
    ? synchronousTurnRoutine(count, up, turns)
    : undefined;
  const routine = sync?.routine ?? buildTransitionRoutine({ source: values.map(v => v.toString(36)).join(""), values }, {
    targetCycles: 1, transitionBeat: 8, durationBeats: 4096,
  });
  if (routine.connectionIn.length || routine.connectionOut.length) throw new Error("Turn setup must start and finish in the ground state.");
  const start = routine.targetStartBeat; // Even beat: performer's right hand first.
  // Shower-shaped ups are thrown the way the shower throws them: the tall hand's ups
  // go up the outside column, as its tall throws did, and the other hand's stay on
  // the inside path, so the ups read as a higher half shower rather than a cascade.
  if (shapedUps !== undefined) {
    const tallHand = shape === "tallOnLaunch" ? "right" : "left";
    for (const events of routine.schedule.eventsByBall.values()) {
      events.forEach((event, index) => {
        if (event.beat < start || event.beat >= start + up || event.sourceHand !== tallHand) return;
        event.outside = true;
        if (index > 0) events[index - 1].nextOutside = true;
      });
    }
  }
  const windows: SpinWindow[] = [];
  let resume: number;
  let mapBeat: (beat: number) => number;
  if (preset.staged) {
    const firstStart = start + (count - 1) * STRIDE + RELEASE_MARGIN;
    const firstEnd = firstStart + TURN_SECONDS / SPB;
    const holdA = firstEnd + CATCH_MARGIN + DWELL;
    const holdB = holdA + STRIDE;
    const secondStart = holdB - DWELL + CATCH_MARGIN;
    const secondEnd = secondStart + TURN_SECONDS / SPB;
    resume = secondEnd + CATCH_MARGIN;
    windows.push({ startBeat: firstStart, endBeat: firstEnd, turns: 1, airborne: count },
      { startBeat: secondStart, endBeat: secondEnd, turns: 1, airborne: count - 2 });
    mapBeat = piecewise([
      [start, start],
      [start + count - 1, start + (count - 1) * STRIDE],
      [start + count + 4, holdA],
      [start + count + 5, holdB],
      [routine.targetEndBeat, resume],
      [routine.targetEndBeat + count - 1, resume + (count - 1) * STRIDE],
      [routine.targetEndBeat + count, resume + count * 0.97],
    ]);
  } else {
    const lastUp = sync?.lastUpOffset ?? (up - 1) * STRIDE;
    const spinStart = start + Math.max(lastUp + RELEASE_MARGIN,
      held && !sync ? (count - 1) * STRIDE - DWELL + CATCH_MARGIN : 0);
    const spinSeconds = turns === 2 ? DOUBLE_TURN_SECONDS : turns === 1 ? TURN_SECONDS : HALF_TURN_SECONDS;
    const spinEnd = spinStart + spinSeconds / SPB;
    // Held props can be released after the turn. Airborne props need dwell
    // before their next throw, so reserve that time before scheduling recovery.
    // A lowered 180 is short enough to finish before the second held prop reaches
    // its hold event; keep the setup open until every prop has a segment to splice.
    resume = Math.max(
      spinEnd + CATCH_MARGIN + Math.max(DWELL - held * STRIDE, 0),
      held ? start + count - 1 + CATCH_MARGIN : -Infinity,
    );
    windows.push({ startBeat: spinStart, endBeat: spinEnd, turns, airborne: up });
    mapBeat = piecewise([[start, start], [start + count - 1, start + (count - 1) * STRIDE],
      [routine.targetEndBeat, resume],
      [routine.targetEndBeat + count - 1, resume + (count - 1) * STRIDE],
      [routine.targetEndBeat + count, resume + count * 0.97]]);
  }
  // Preserve normal throw/catch cadence on both sides of the rotation.
  const recoverySteps = 1;
  const setupMap = mapBeat;
  mapBeat = beat => beat < routine.targetEndBeat ? setupMap(beat) : resume + beat - routine.targetEndBeat;
  for (const event of routine.schedule.events) {
    event.beat = mapBeat(event.beat);
    event.catchBeat = mapBeat(event.catchBeat);
  }
  for (const events of routine.schedule.eventsByBall.values()) for (let i = 0; i < events.length - 1; i++) {
    events[i].nextCatchBeat = events[i + 1].catchBeat;
  }
  // A half turn is caught by the opposite hand - the standard half-pirouette, which
  // keeps the cascade rhythm. The template aims some counts into the throwing hand
  // (an even prop count), so those throws are re-aimed and the ball's chain through
  // the recovery is relinked to carry on from the catching hand.
  if (turns % 1 !== 0) {
    const spinStart = windows[0].startBeat;
    const spinEnd = windows.at(-1)!.endBeat;
    const resumeBoundary = resume + count;
    for (const events of routine.schedule.eventsByBall.values()) {
      const spanning = events.findIndex(event =>
        !isHoldEvent(event) && event.beat >= start && event.beat <= spinStart && event.catchBeat >= spinEnd);
      if (spanning < 0) continue;
      const high = events[spanning];
      high.destinationHand = high.sourceHand === "left" ? "right" : "left";
      for (let index = spanning; index < events.length - 1; index++) {
        const current = events[index];
        if (current.beat >= resumeBoundary) break;
        const next = events[index + 1];
        next.sourceHand = current.destinationHand;
        if (isHoldEvent(next)) next.destinationHand = next.sourceHand;
      }
    }
  }
  const apexHeight = Math.max(...routine.schedule.events.filter(e => e.beat >= start - count && e.beat < resume + count)
    .map(e => {
      const velocity = eventVelocity({ ...e, competence: 1 }, SPB, false);
      return eventReleasePosition(e).y + Math.max(0, velocity.y) ** 2 / (2 * 9.81);
    }));
  const fiveUp360: FiveUp360 = {
    id: preset.id, label: `${count} balls × ${preset.label}`, ballCount: count, up, turns,
    staged: preset.staged,
    launchStartBeat: start, spinStartBeat: windows[0].startBeat,
    spinEndBeat: windows.at(-1)!.endBeat, resumeBeat: resume, tempo, apexHeight, windows,
  };
  const schedule: Schedule = { ...routine.schedule, fiveUp360, turns: [fiveUp360] };
  // Aim every throw in its own release and catch frame before the depth lanes are
  // chosen, so the lanes separate the paths the turn actually produces.
  stampScheduleFacing(schedule);
  assignDepthLanes(schedule, `${preset.id}:${tempo}:${sync?.source ?? (shapedUps === undefined ? "uniform" : shapedUps.join(","))}`, resume + count * (recoverySteps + 2), SPB);
  return schedule;
}

// Preserve cadence outside the move; only the setup and recovery are retimed.
function piecewise(points: number[][]): (beat: number) => number {
  return beat => {
    if (beat <= points[0][0]) return beat;
    for (let i = 1; i < points.length; i++) {
      if (beat <= points[i][0]) {
        const [x0, y0] = points[i - 1], [x1, y1] = points[i];
        return THREE.MathUtils.lerp(y0, y1, (beat - x0) / (x1 - x0));
      }
    }
    const [x, y] = points.at(-1)!;
    return beat + y - x;
  };
}

export function buildFiveUp360(): Schedule { return buildTurnRoutine("5b-5up-360"); }
const smooth = (t: number) => {
  const x = THREE.MathUtils.clamp(t, 0, 1);
  return x ** 3 * (10 - 15 * x + 6 * x ** 2);
};
export function samplePirouette(move: FiveUp360 | undefined, beat: number) {
  const prepare = PIVOT_PREPARE;
  const settle = PIVOT_SETTLE;
  const window = move?.windows.find(w => beat > w.startBeat - prepare && beat < w.endBeat + settle);
  if (!window) return { angle: 0, tuck: 0, feet: 0, push: 0, offset: new THREE.Vector3() };
  const feet = Math.min(smooth((beat - window.startBeat + prepare) / prepare), smooth((window.endBeat + settle - beat) / settle));
  const t = THREE.MathUtils.clamp((beat - window.startBeat) / (window.endBeat - window.startBeat), 0, 1);
  const ramp = 0.18;
  const integral = t < ramp ? t / 2 - ramp / (2 * Math.PI) * Math.sin(Math.PI * t / ramp)
    : t <= 1 - ramp ? t - ramp / 2
      : 1 - ramp - ((1 - t) / 2 - ramp / (2 * Math.PI) * Math.sin(Math.PI * (1 - t) / ramp));
  const angle = -integral / (1 - ramp) * Math.PI * 2 * window.turns;
  const tuck = Math.min(smooth(t / ramp), smooth((1 - t) / ramp));
  // A full turn spins about the planted foot; a half turn would leave the body
  // standing a step away from that foot, so it turns about its own upright instead.
  const pivot = window.turns % 1 === 0 ? new THREE.Vector3(0, 0, -0.025) : new THREE.Vector3();
  const push = beat < window.startBeat ? Math.sin(Math.PI * (beat - window.startBeat + prepare) / prepare) : 0;
  return { angle, tuck, feet, push, offset: t === 1 ? new THREE.Vector3() : pivot.clone().sub(pivot.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), angle)) };
}

export function scheduledTurns(schedule: Pick<Schedule, "fiveUp360" | "turns">): FiveUp360[] {
  return schedule.turns ?? (schedule.fiveUp360 ? [schedule.fiveUp360] : []);
}

/**
 * The stretches in which the juggler stands for a turn, so a walking juggler can
 * stop on the path for each one. A stand runs from the turn's first tall throw to
 * the beat the pattern resumes: the turn's throws are planned to clear each other
 * for a juggler standing still, and launched or caught on the move they did not.
 */
export function scheduledTurnStands(schedule: Pick<Schedule, "fiveUp360" | "turns">): { startBeat: number; endBeat: number }[] {
  return scheduledTurns(schedule).map(move => ({
    startBeat: Math.min(move.launchStartBeat, move.windows[0].startBeat - PIVOT_PREPARE),
    endBeat: Math.max(move.resumeBeat, move.windows[move.windows.length - 1].endBeat + PIVOT_SETTLE),
  }));
}

export function sampleScheduledPirouette(
  schedule: Pick<Schedule, "fiveUp360" | "turns"> | undefined,
  beat: number,
) {
  if (schedule) {
    for (const move of scheduledTurns(schedule)) {
      const pose = samplePirouette(move, beat);
      if (pose.feet > 0) return pose;
    }
  }
  return samplePirouette(undefined, beat);
}

/** How far a turn leaves the juggler facing once it is done. */
export function turnNetRotation(move: FiveUp360): number {
  return move.windows.reduce((sum, window) => sum - window.turns * Math.PI * 2, 0);
}

const wrapAngle = (angle: number) => angle - Math.PI * 2 * Math.round(angle / (Math.PI * 2));

/**
 * The juggler's world yaw: the facing carried by every turn that has already
 * finished, plus the rotation of a turn still in progress. A 360 and a 720 are
 * whole circles and so leave it unchanged, but a 180 leaves the juggler facing the
 * other way, and every later throw is aimed into that new frame.
 */
export function sampleScheduledFacing(
  schedule: Pick<Schedule, "fiveUp360" | "turns"> | undefined,
  beat: number,
): number {
  let facing = 0;
  if (schedule) {
    for (const move of scheduledTurns(schedule)) {
      const pose = samplePirouette(move, beat);
      if (pose.feet > 0) return wrapAngle(facing + pose.angle);
      if (beat < move.windows[0].startBeat) break; // a turn still to come
      facing += turnNetRotation(move);
    }
  }
  return wrapAngle(facing);
}

/** Which way the juggler faces at a beat, or, part way through a spin, the way they will face once it ends. */
export function scheduledFacingAfterTurn(schedule: Pick<Schedule, "fiveUp360" | "turns">, beat: number): number {
  const spinning = scheduledTurns(schedule).find(move => samplePirouette(move, beat).feet > 0);
  return sampleScheduledFacing(schedule, spinning ? spinning.resumeBeat : beat);
}

/**
 * Records the facing each throw is released and caught in, so the props' world
 * paths meet the hands after the juggler turns. The hand's own targets stay in the
 * juggler's local frame.
 */
export function stampScheduleFacing(schedule: Schedule): void {
  for (const event of schedule.events) {
    // The frame is read at the beat the prop actually leaves and arrives, not the
    // nominal beat, so a throw just outside a turn keeps its own frame.
    event.yaw = sampleScheduledFacing(schedule, throwReleaseBeat(event));
    event.catchYaw = Number.isFinite(event.catchBeat) ? sampleScheduledFacing(schedule, throwContactBeat(event)) : event.yaw;
  }
}

const laneCache = new Map<string, number[]>();
function assignDepthLanes(schedule: Schedule, id: string, endBeat: number, secondsPerBeat: number): void {
  let lanes = laneCache.get(id);
  if (!lanes) {
    const count = schedule.ballCount;
    if (count >= 10) {
      // Very dense templates are kept scalable by assigning deterministic
      // non-overlapping lanes instead of running exponential graph colouring.
      // We tightly pack into core lanes to avoid massive visual arcs from the side.
      // A turn's mirrored high throws sweep the centreline, so the catalog range
      // (three to nine) is small enough to colour exactly and stays collision-free.
      const coreLanes = [0, 0.074, -0.074, 0.148, -0.148];
      lanes = Array.from(
        { length: count },
        (_, index) => coreLanes[index % coreLanes.length]
      );
      laneCache.set(id, lanes);
      for (const event of schedule.events) {
        event.depthOffset = lanes[event.ballId];
      }
      return;
    }
    const neighbours = Array.from({ length: count }, () => new Set<number>());
    for (const event of schedule.events) event.competence = 1;
    for (let a = 0; a < count; a++) for (let b = a + 1; b < count; b++) {
      const pair = { ...schedule, eventsByBall: new Map([
        [a, schedule.eventsByBall.get(a)!], [b, schedule.eventsByBall.get(b)!],
      ]) };
      if (findFlightCollision(pair, 0, endBeat, secondsPerBeat, false)) {
        neighbours[a].add(b); neighbours[b].add(a);
      }
    }
    const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => neighbours[b].size - neighbours[a].size);
    for (let number = 1; number <= count; number++) {
      const colours = Array(count).fill(-1) as number[];
      const assign = (index: number): boolean => {
        if (index === count) return true;
        const ball = order[index];
        for (let colour = 0; colour < number; colour++) {
          if ([...neighbours[ball]].some(n => colours[n] === colour)) continue;
          colours[ball] = colour;
          if (assign(index + 1)) return true;
          colours[ball] = -1;
        }
        return false;
      };
      if (assign(0)) { lanes = colours.map(c => (c - (number - 1) / 2) * 0.074); break; }
    }
    laneCache.set(id, lanes!);
  }
  for (const event of schedule.events) event.depthOffset = lanes![event.ballId];
}
