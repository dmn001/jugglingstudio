import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildSchedule } from "../src/core/buildSchedule";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { patternCatchWidthCm } from "../src/core/patternCatchWidth";
import type { Hand } from "../src/core/types";
import { findFlightCollision } from "../src/simulation/collisions";
import { stepDroppedProp, type DropKind, type DroppedProp } from "../src/simulation/dropPhysics";
import { isMissedCatch } from "../src/simulation/drops";
import { planWobble } from "../src/simulation/skill";
import { scatterKnocked, spillCatchChance, stepSpill, type SpilledProp } from "../src/simulation/spill";
import { catchPosition, setCatchWidth, setPropType, throwContactBeat } from "../src/simulation/trajectory";
import { sampleWorldThrow } from "../src/simulation/bodyMotion";

const SPB = 0.27;

/** Juggles a shaky run until something goes, then follows the spill until all is down. */
function spill(source: string, kind: DropKind, attempt: number): { cause: "collision" | "fumble"; onFloor: number } | undefined {
  const pattern = parseSiteswap(source);
  setPropType(kind);
  setCatchWidth(patternCatchWidthCm(pattern, kind) / 100);
  const schedule = buildSchedule(pattern, { durationBeats: 90 });
  for (const event of schedule.events) event.patternBallCount = schedule.ballCount;
  planWobble(schedule, 0.5, -Infinity, attempt);
  const missed = schedule.events.filter(isMissedCatch).sort((a, b) => throwContactBeat(a) - throwContactBeat(b))[0];
  const until = Math.min(80, missed ? throwContactBeat(missed) : Infinity);
  const collision = findFlightCollision(schedule, 0, until, SPB, false);
  const dropped = new Map<number, SpilledProp & DroppedProp>();
  const add = (id: number, prop: SpilledProp) =>
    dropped.set(id, {
      ...prop, angularVelocity: new THREE.Vector3(), quaternion: new THREE.Quaternion(),
      ...(prop.knocked ? scatterKnocked(kind, id, prop, attempt) : {}),
    });
  if (collision) {
    add(collision.ballA, { position: collision.positionA, velocity: collision.velocityA, dropBeat: collision.beat, knocked: true });
    add(collision.ballB, { position: collision.positionB, velocity: collision.velocityB, dropBeat: collision.beat, knocked: true });
  } else if (missed) {
    const contact = throwContactBeat(missed);
    add(missed.ballId, { position: sampleWorldThrow(missed, contact - 1e-6, SPB, false), velocity: new THREE.Vector3(0.5, 1, 0.5), dropBeat: contact });
  } else return undefined;
  const carried = new Map<number, Hand>();
  const hands = { left: catchPosition("left", new THREE.Vector3()), right: catchPosition("right", new THREE.Vector3()) };
  const start = [...dropped.values()][0].dropBeat;
  const step = 1 / 60 / SPB;
  for (let from = start; from < start + 3 / SPB; from += step) {
    const before = new Map([...dropped].map(([id, prop]) => [id, prop.position.clone()]));
    for (const [id, prop] of dropped) if (!carried.has(id)) for (let i = 0; i < 2; i++) stepDroppedProp(kind, prop, 1 / 120);
    const { fallen, grabbed } = stepSpill({
      eventsByBall: schedule.eventsByBall, kind, dropped, before, carried, hands,
      from, to: from + step, secondsPerBeat: SPB, walking: false, attempt,
    });
    fallen.forEach((prop, id) => add(id, prop));
    grabbed.forEach((hand, id) => carried.set(id, hand));
  }
  return { cause: collision ? "collision" : "fumble", onFloor: dropped.size - carried.size };
}

const spills = (source: string, kind: DropKind, attempts: number) =>
  Array.from({ length: attempts }, (_, attempt) => spill(source, kind, attempt)).filter(result => result !== undefined);

describe("what falls after something goes wrong", () => {
  it("makes a fuller hand less likely to catch another", () => {
    for (const kind of ["ball", "club", "ring"] as const) {
      expect(spillCatchChance(kind, 0)).toBe(1);
      for (let held = 1; held < 7; held++) expect(spillCatchChance(kind, held)).toBeLessThanOrEqual(spillCatchChance(kind, held - 1));
    }
  });

  it("mostly collects what is left of seven balls, but not always", () => {
    const seven = spills("7", "ball", 40).map(({ onFloor }) => onFloor);
    expect(new Set(seven).size).toBeGreaterThanOrEqual(3);
    expect(seven.filter(count => count <= 2).length).toBeGreaterThan(seven.length / 2);
    expect(seven.filter(count => count >= 4).length).toBeLessThan(seven.length / 5);
  });

  it("never has more than three of three balls on the floor", () => {
    expect(Math.max(...spills("3", "ball", 40).map(({ onFloor }) => onFloor))).toBeLessThanOrEqual(3);
  });

  it("does not always leave two on the floor after a collision", () => {
    const counts = [...spills("3", "ball", 40), ...spills("6", "ball", 20)].filter(({ cause }) => cause === "collision").map(({ onFloor }) => onFloor);
    expect(new Set(counts).size).toBeGreaterThanOrEqual(3);
  });

  it("sends a knocked club off spinning, and a ball cleanly", () => {
    const knocked = { position: new THREE.Vector3(0, 2, 0), velocity: new THREE.Vector3(1, 0, 0), dropBeat: 4 };
    const club = scatterKnocked("club", 1, knocked, 0), ball = scatterKnocked("ball", 1, knocked, 0);
    expect(ball.velocity).toEqual(knocked.velocity);
    expect(club.velocity.distanceTo(knocked.velocity)).toBeGreaterThan(0.1);
    expect(scatterKnocked("club", 1, knocked, 0)).toEqual(club);
    expect(scatterKnocked("club", 1, knocked, 1)).not.toEqual(club);
  });

  it("spills the same way every time for the same attempt", () => {
    expect(spills("7", "ball", 6)).toEqual(spills("7", "ball", 6));
  });
});
