import type { RoutineCameraId, RoutineCameraSwitch } from "../core/buildRoutineScript";
import { Quaternion, Vector3 } from "three";
import type { CameraView } from "../scene/JugglingRenderer";
import { SHOT_ANGLES_V2, cutBeatClearOfTurns, type ShotAngle, type TurnSpan } from "./shotListV2";

/** The camera views a camera line can name as they are, rather than as an Auto shot V2 angle. */
const PLAIN_VIEWS: ReadonlySet<string> = new Set<CameraView>([
  "front", "back", "side", "three-quarter", "wide", "orbit", "orbit-2", "first-person", "drone",
]);

/** The angle a camera line names: a camera view as it is, or one of the Auto shot V2 angles. */
export function scriptCameraAngle(id: RoutineCameraId): ShotAngle {
  if (PLAIN_VIEWS.has(id)) return { id, view: id as CameraView };
  const angle = SHOT_ANGLES_V2.find(candidate => candidate.id === id);
  if (angle === undefined) throw new Error(`No camera angle for ${id}`);
  return angle;
}

/**
 * A cut the script asks for: to its angle, or, with none, back to the export's own camera. A
 * smooth one (camera side smooth) moves there instead, from its startBeat to its endBeat.
 */
export type ScriptCameraCut = { startBeat: number; angle: ShotAngle | undefined; endBeat?: number };

/**
 * Catches either side of a smooth move's own beat: half the object count, rounded up, so a
 * 5-club move runs six catches (3 + 3) of the line's ten, a 3-club one four and a 7-club one
 * eight: a little over half a line, whatever the count.
 */
export function smoothCatchesEachSide(objects: number): number {
  return Math.max(1, Math.ceil(objects / 2));
}

/**
 * The span of a smooth move centred on a beat: from the nth catch before it to the nth catch
 * after it, or as near as the routine has catches.
 */
export function smoothMoveSpan(
  beat: number,
  catchBeats: readonly number[],
  n: number,
): { startBeat: number; endBeat: number } {
  const before = catchBeats.filter(catchBeat => catchBeat < beat);
  const after = catchBeats.filter(catchBeat => catchBeat > beat);
  return {
    startBeat: before[Math.max(0, before.length - n)] ?? beat,
    endBeat: after[Math.min(after.length, n) - 1] ?? beat,
  };
}

/**
 * The cuts a routine's camera lines ask for: one where a line's camera differs from the line
 * before it, on that line's start, and one where a line names a camera of its own, part way
 * through it. Either waits, if a turn is in the air then, until its last catch has landed,
 * except a turn line's own camera, which is taken mid-spin on purpose. A smooth one runs from
 * `catchesEachSide` catches before that beat to as many after (`catchBeats` are the routine's, in order). A cut
 * that lands on or before an earlier one gives way to the later one.
 */
export function buildScriptCameraCuts(
  lines: readonly {
    startBeat: number;
    camera?: RoutineCameraId;
    cameraSmooth?: true;
    cameraSwitch?: RoutineCameraSwitch;
  }[],
  turns: readonly TurnSpan[],
  catchBeats: readonly number[] = [],
  catchesEachSide = 2,
): ScriptCameraCut[] {
  const cuts: ScriptCameraCut[] = [];
  let previous: RoutineCameraId | undefined;
  const cutTo = (beat: number, camera: RoutineCameraId | undefined, smooth: boolean | undefined, midSpin = false) => {
    if (camera === previous) return;
    previous = camera;
    const span = smooth ? smoothMoveSpan(beat, catchBeats, catchesEachSide) : undefined;
    // A smooth move must not pull its start back inside a turn that already waited to land.
    const turnFloor = midSpin
      ? -Infinity
      : turns.reduce((max, turn) => (turn.catchEndBeat <= beat ? Math.max(max, turn.catchEndBeat) : max), -Infinity);
    const startBeat = span !== undefined ? Math.max(span.startBeat, turnFloor) : beat;
    while (cuts.length > 0 && cuts[cuts.length - 1].startBeat >= startBeat) cuts.pop();
    cuts.push({
      startBeat,
      angle: camera === undefined ? undefined : scriptCameraAngle(camera),
      ...(span !== undefined && span.endBeat > startBeat ? { endBeat: span.endBeat } : {}),
    });
  };
  for (const line of lines) {
    cutTo(cutBeatClearOfTurns(line.startBeat, turns), line.camera, line.cameraSmooth);
    const own = line.cameraSwitch;
    if (own !== undefined) cutTo(own.midSpin ? own.beat : cutBeatClearOfTurns(own.beat, turns), own.camera, own.smooth, own.midSpin);
  }
  return cuts;
}

/** A camera as a smooth move holds it: where it stands and what it looks at. */
export type ViewFrame = { position: Vector3; target: Vector3 };

/**
 * A smooth move's camera part way through, `t` from 0 to 1, eased in and out. It swings round
 * what it looks at rather than cutting through it: the direction turns on the shortest arc
 * (round the vertical when the two face each other), the distance and the look-at point go
 * straight across.
 */
export function blendViewFrames(from: ViewFrame, to: ViewFrame, t: number): ViewFrame {
  const eased = Math.min(1, Math.max(0, t));
  const s = eased * eased * (3 - 2 * eased);
  const fromOffset = from.position.clone().sub(from.target);
  const toOffset = to.position.clone().sub(to.target);
  const fromLength = fromOffset.length();
  const toLength = toOffset.length();
  const fromDirection = fromOffset.clone().normalize();
  const toDirection = toOffset.clone().normalize();
  const turn = fromDirection.dot(toDirection) < -0.999
    ? new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI)
    : new Quaternion().setFromUnitVectors(fromDirection, toDirection);
  const direction = fromDirection.applyQuaternion(new Quaternion().slerp(turn, s));
  const target = from.target.clone().lerp(to.target, s);
  return { position: target.clone().addScaledVector(direction, fromLength + (toLength - fromLength) * s), target };
}
