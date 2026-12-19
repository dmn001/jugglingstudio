import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { buildSchedule } from "../src/core/buildSchedule";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { findFlightCollision } from "../src/simulation/collisions";
import {
  applyThrowStyle, sampleBackcrossBlend, sampleHandGrip, sampleHandTarget, sampleShoulderBlend,
  sampleClubBackcrossWhip, sampleOverheadBlend, sampleOverheadWindup, setPatternScale, setPropType,
  setThrowStyle as setTrajectoryThrowStyle,
} from "../src/simulation/trajectory";
import type { Hand, Schedule, ThrowEvent, ThrowStyle } from "../src/core/types";
import { ProceduralJuggler } from "../src/scene/ProceduralJuggler";
import { defaultTempoForSiteswap } from "../src/simulation/defaultTempo";

type Prop = "ball" | "club";

/** Rebuilds the per-ball nextStyle annotations after a style change. */
function refreshNextStyle(schedule: Schedule): void {
  for (const events of schedule.eventsByBall.values()) {
    for (let i = 0; i < events.length - 1; i++) {
      events[i].nextStyle = events[i + 1].style ?? "standard";
    }
  }
}

type Run = {
  /** Largest frame-to-frame elbow movement, metres. */
  elbowStep: number;
  /** Largest frame-to-frame turn of the held prop, radians. */
  propTurn: number;
  /** Largest gap between where a held prop should be and where the hand has it, metres. */
  reachMiss: number;
  /** Largest frame-to-frame change in the overhead pose weight. */
  blendStep: number;
  /** Largest frame-to-frame turn of either hand, holding a prop or not, radians. */
  handTurn: number;
};

/**
 * Plays the schedule through the juggler at 60 frames a second, the way the
 * renderer does, and measures how smoothly both arms move.
 */
function play(
  schedule: Schedule,
  prop: Prop,
  startBeat: number,
  endBeat: number,
  secondsPerBeatAt: (beat: number) => number,
): Run {
  const outgoing: Record<Hand, ThrowEvent[]> = {
    left: schedule.events.filter(event => event.sourceHand === "left").sort((a, b) => a.beat - b.beat),
    right: schedule.events.filter(event => event.sourceHand === "right").sort((a, b) => a.beat - b.beat),
  };
  const incoming: Record<Hand, Map<number, ThrowEvent>> = { left: new Map(), right: new Map() };
  for (const event of schedule.events) incoming[event.destinationHand].set(event.catchBeat, event);
  const juggler = new ProceduralJuggler();
  juggler.propType = prop;
  const run: Run = { elbowStep: 0, propTurn: 0, reachMiss: 0, blendStep: 0, handTurn: 0 };
  let previous: {
    target: Record<Hand, THREE.Vector3>;
    elbow: Record<Hand, THREE.Vector3>;
    prop: Record<Hand, THREE.Quaternion>;
    hand: Record<Hand, THREE.Quaternion>;
    grip: Record<Hand, number>;
    overhead: Record<Hand, number>;
  } | undefined;
  for (let beat = startBeat; beat <= endBeat;) {
    const secondsPerBeat = secondsPerBeatAt(beat);
    const target = {} as Record<Hand, THREE.Vector3>;
    const grip = {} as Record<Hand, number>;
    const backcross = {} as Record<Hand, number>;
    const overhead = {} as Record<Hand, number>;
    for (const hand of ["left", "right"] as const) {
      target[hand] = sampleHandTarget(hand, outgoing[hand], incoming[hand], beat, secondsPerBeat, undefined, 1);
      grip[hand] = sampleHandGrip(outgoing[hand], incoming[hand], beat);
      backcross[hand] = sampleBackcrossBlend(outgoing[hand], incoming[hand], beat, secondsPerBeat);
      overhead[hand] = sampleOverheadBlend(outgoing[hand], incoming[hand], beat);
    }
    const dt = 1 / 60;
    const velocity = (hand: Hand) => previous
      ? target[hand].clone().sub(previous.target[hand]).divideScalar(dt)
      : new THREE.Vector3();
    juggler.update(
      target.left, target.right, velocity("left"), velocity("right"),
      grip.left, grip.right, 0, 0, beat, schedule.ballCount,
      0, 0, undefined, undefined, false, undefined, undefined, 0, undefined, undefined, 0,
      backcross.left, backcross.right, overhead.left, overhead.right,
      sampleShoulderBlend(outgoing.left, incoming.left, beat), sampleShoulderBlend(outgoing.right, incoming.right, beat),
      sampleOverheadWindup(outgoing.left, incoming.left, beat), sampleOverheadWindup(outgoing.right, incoming.right, beat),
      sampleClubBackcrossWhip(outgoing.left, incoming.left, beat), sampleClubBackcrossWhip(outgoing.right, incoming.right, beat),
    );
    const elbow = { left: juggler.leftArm.previousElbow!.clone(), right: juggler.rightArm.previousElbow!.clone() };
    const handOrientation = {
      left: juggler.leftArm.hand.group.quaternion.clone(),
      right: juggler.rightArm.hand.group.quaternion.clone(),
    };
    const propOrientation = {
      left: juggler.getPropQuaternionInHand("left"),
      right: juggler.getPropQuaternionInHand("right"),
    };
    for (const hand of ["left", "right"] as const) {
      // A hand that is gripping holds its prop where the throw needs it.
      if (grip[hand] > 0.6) {
        run.reachMiss = Math.max(run.reachMiss, juggler.getBallPositionInHand(hand).distanceTo(target[hand]));
      }
      if (previous) {
        run.elbowStep = Math.max(run.elbowStep, elbow[hand].distanceTo(previous.elbow[hand]));
        run.blendStep = Math.max(run.blendStep, Math.abs(overhead[hand] - previous.overhead[hand]));
        run.handTurn = Math.max(run.handTurn, handOrientation[hand].angleTo(previous.hand[hand]));
        if (grip[hand] > 0.6 && previous.grip[hand] > 0.6) {
          run.propTurn = Math.max(run.propTurn, propOrientation[hand].angleTo(previous.prop[hand]));
        }
      }
    }
    previous = { target, elbow, prop: propOrientation, hand: handOrientation, grip, overhead };
    beat += dt / secondsPerBeat;
  }
  return run;
}

/** A steady pattern in one style, switched to another part-way through, as the menu does. */
function switchedPattern(prop: Prop, siteswap: string, from: ThrowStyle, to: ThrowStyle, switchBeat: number): Schedule {
  setPropType(prop);
  setPatternScale(0.82);
  const schedule = buildSchedule(parseSiteswap(siteswap), { durationBeats: 64 });
  for (const event of schedule.events) {
    event.competence = 1;
    event.style = from;
  }
  setTrajectoryThrowStyle(from);
  applyThrowStyle(schedule.events, switchBeat, to);
  setTrajectoryThrowStyle(to);
  refreshNextStyle(schedule);
  return schedule;
}

const SECONDS_PER_BEAT = 60 / 130;

/** The same measurements for a pattern that never changes style, as the yardstick. */
function steady(prop: Prop, siteswap: string, style: ThrowStyle): Run {
  const schedule = switchedPattern(prop, siteswap, style, style, 0);
  return play(schedule, prop, 12, 34, () => SECONDS_PER_BEAT);
}

describe("overhead throws in transitions", () => {
  afterEach(() => {
    setPropType("ball");
    setTrajectoryThrowStyle("standard");
  });

  const switches: [ThrowStyle, ThrowStyle][] = [
    ["standard", "overhead"],
    ["overhead", "standard"],
    ["overhead", "backcross"],
    ["backcross", "overhead"],
  ];

  for (const prop of ["ball", "club"] as const) {
    for (const siteswap of ["3", "5"]) {
      for (const [from, to] of switches) {
        it(`switches ${prop} ${siteswap} from ${from} to ${to} smoothly and without collisions`, () => {
          const schedule = switchedPattern(prop, siteswap, from, to, 20.3);
          // No prop passes through another while the two styles overlap.
          expect(findFlightCollision(schedule, 12, 34, SECONDS_PER_BEAT, false)).toBeUndefined();
          const run = play(schedule, prop, 12, 34, () => SECONDS_PER_BEAT);
          const baseline = [steady(prop, siteswap, from), steady(prop, siteswap, to)];
          const worst = (key: keyof Run) => Math.max(...baseline.map(entry => entry[key]));
          // The switch is about as smooth as either style on its own: no elbow
          // jumps, no hand or prop flipping over, and the hands keep hold of their
          // props. A flip shows up as a turn of one to three radians in a frame.
          expect(run.elbowStep).toBeLessThanOrEqual(Math.max(worst("elbowStep") * 1.5, 0.04));
          expect(run.propTurn).toBeLessThanOrEqual(Math.max(worst("propTurn") * 1.5, 0.25));
          expect(run.handTurn).toBeLessThanOrEqual(Math.max(worst("handTurn") * 1.75, 0.35));
          expect(run.reachMiss).toBeLessThanOrEqual(Math.max(worst("reachMiss") * 1.25, 0.03));
          // The overhead pose eases in and out rather than switching on.
          expect(run.blendStep).toBeLessThan(0.12);
        }, 60000);
      }
    }
  }

  // Routines already move quickly where one line hands over to the next, so a
  // routine with overhead lines is measured against the same routine juggled with
  // normal throws in their place.
  it.each([
    ["ball", 3, ["3 overhead throws", "441", "3 backcrosses", "3 overhead throws", "531", "3 normal throws"]],
    ["club", 3, ["3 overhead throws", "441", "3 backcrosses", "3 overhead throws", "531", "3 normal throws"]],
    ["ball", 5, ["5 overhead throws", "645", "5 backcrosses", "5 overhead throws", "5 normal throws"]],
    ["club", 5, ["5 overhead throws", "5 backcrosses", "5 overhead throws", "5 normal throws"]],
  ] as const)(
    "joins overheads to other siteswaps and styles in a %s routine of %i",
    (prop, count, lines) => {
      const measure = (scriptLines: readonly string[], checkCollisions: boolean): Run => {
        setPropType(prop);
        const built = buildRoutineScript(["start", `${count} ${prop}`, ...scriptLines, "stop"].join("\n"));
        for (const event of built.schedule.events) event.competence = 1;
        if (checkCollisions) {
          expect(built.regions.some(region => region.style === "overhead")).toBe(true);
          // Collision-free across every line, at each line's own tempo.
          for (const region of built.regions) {
            const end = Number.isFinite(region.endBeat) ? region.endBeat : built.totalBeats;
            for (let beat = region.startBeat; beat < end; beat += 0.25) {
              const hit = findFlightCollision(built.schedule, beat, beat + 0.25, 60 / region.tempo, false);
              expect(hit === undefined, `${prop} at beat ${beat.toFixed(2)}`).toBe(true);
            }
          }
        }
        const regionAt = (beat: number) =>
          built.regions.find(region => beat >= region.startBeat && beat < region.endBeat) ?? built.regions.at(-1)!;
        return play(built.schedule, prop, Math.max(built.regions[0].startBeat, 0), built.totalBeats,
          beat => 60 / regionAt(beat).tempo);
      };
      const run = measure(lines, true);
      const baseline = measure(lines.map(line => line.replace("overhead throws", "normal throws")), false);
      expect(run.elbowStep).toBeLessThanOrEqual(Math.max(baseline.elbowStep * 1.3, 0.04));
      expect(run.propTurn).toBeLessThanOrEqual(Math.max(baseline.propTurn * 1.3, 0.25));
      expect(run.handTurn).toBeLessThanOrEqual(Math.max(baseline.handTurn * 1.3, 0.35));
      expect(run.reachMiss).toBeLessThanOrEqual(Math.max(baseline.reachMiss * 1.5, 0.03));
      expect(run.blendStep).toBeLessThan(0.3);
    },
    240000,
  );
});

describe("overhead cascades", () => {
  afterEach(() => {
    setPropType("ball");
    setTrajectoryThrowStyle("standard");
  });

  // Played as the menu plays them: at the pattern's own default tempo and the
  // competence slider's default of 95%, whose small throw errors used to knock
  // the crossing props of an overhead 5 together near the top. The mixed and
  // same-hand patterns used to collide even when every throw was perfect.
  for (const prop of ["ball", "club"] as const) {
    for (const siteswap of ["3", "4", "5", "6", "7", "8", "423", "441", "531", "534", "633", "645", "753", "84", "(6,6)", "(8,8)"]) {
      it(`keeps ${prop}s apart in ${siteswap} with overhead throws`, () => {
        const schedule = switchedPattern(prop, siteswap, "overhead", "overhead", 0);
        for (const event of schedule.events) {
          event.competence = 0.95;
          event.patternBallCount = schedule.ballCount;
        }
        const secondsPerBeat = 60 / defaultTempoForSiteswap(parseSiteswap(siteswap).values, "overhead");
        expect(findFlightCollision(schedule, 0, 60, secondsPerBeat, false)).toBeUndefined();
      }, 60000);
    }
  }
});

describe("going into overheads", () => {
  afterEach(() => {
    setPropType("ball");
    setTrajectoryThrowStyle("standard");
  });

  /** The fastest either hand moves between two beats, metres a second. */
  function peakHandSpeed(schedule: Schedule, secondsPerBeat: number, from: number, to: number): number {
    const outgoing: Record<Hand, ThrowEvent[]> = { left: [], right: [] };
    const incoming: Record<Hand, Map<number, ThrowEvent>> = { left: new Map(), right: new Map() };
    for (const event of schedule.events) {
      outgoing[event.sourceHand].push(event);
      incoming[event.destinationHand].set(event.catchBeat, event);
    }
    let peak = 0;
    const dt = 1 / 120;
    for (const hand of ["left", "right"] as const) {
      outgoing[hand].sort((a, b) => a.beat - b.beat);
      let previous: THREE.Vector3 | undefined;
      for (let seconds = from * secondsPerBeat; seconds < to * secondsPerBeat; seconds += dt) {
        const position = sampleHandTarget(hand, outgoing[hand], incoming[hand], seconds / secondsPerBeat, secondsPerBeat);
        if (previous) peak = Math.max(peak, position.distanceTo(previous) / dt);
        previous = position;
      }
    }
    return peak;
  }

  // The last ordinary throw before each prop's first overhead is caught up at the
  // overhead catch, so the hands rise during its flight. Caught low, a 5-ball
  // switch drove the hand two thirds faster than the cascade ever does.
  for (const siteswap of ["3", "5"]) {
    it(`raises the hands into a ${siteswap}-ball overhead pattern no faster than the cascade moves them`, () => {
      const secondsPerBeat = 60 / defaultTempoForSiteswap(parseSiteswap(siteswap).values, "standard");
      const steady = switchedPattern("ball", siteswap, "standard", "standard", 0);
      const switched = switchedPattern("ball", siteswap, "standard", "overhead", 20.3);
      expect(peakHandSpeed(switched, secondsPerBeat, 14, 30))
        .toBeLessThanOrEqual(peakHandSpeed(steady, secondsPerBeat, 14, 30) * 1.15);
    });
  }
});

describe("shoulder throws", () => {
  afterEach(() => {
    setPropType("ball");
    setTrajectoryThrowStyle("standard");
  });

  // An even backcross is a shoulder throw: the arm swings back past the hip and the prop
  // goes up over the same shoulder. The arm is nearly straight there and the forearm hangs
  // close to vertical, where a grip built on the forearm flipped the hand and the club over
  // between frames. The swing is a big one, so the elbow may move further each frame than in
  // a cascade, but the hand and the prop it holds must not flip.
  for (const prop of ["ball", "club"] as const) {
    for (const siteswap of ["4", "6", "534"]) {
      it(`swings ${prop}s through ${siteswap} shoulder throws without flipping the hand`, () => {
        const run = steady(prop, siteswap, "backcross");
        expect(run.handTurn).toBeLessThan(1.0);
        expect(run.propTurn).toBeLessThan(0.6);
        expect(run.elbowStep).toBeLessThan(0.25);
      }, 60000);
    }
  }
});
