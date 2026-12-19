import { describe, expect, it } from "vitest";
import { buildSchedule } from "../src/core/buildSchedule";
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { parseSiteswap } from "../src/core/parseSiteswap";
import type { ThrowEvent } from "../src/core/types";
import {
  BALL_RADIUS_METRES,
  DEFAULT_DWELL_BEATS,
  EARTH_GRAVITY_METRES_PER_SECOND_SQUARED,
} from "../src/simulation/physicalModel";
import {
  catchMissDistance,
  catchPosition,
  effectiveDwellBeats,
  eventCatchPosition,
  eventReleasePosition,
  eventVelocity,
  handPosition,
  isBallInHand,
  isHoldEvent,
  predictedCatchPosition,
  releasePosition,
  sampleHandTarget,
  sampleHandGrip,
  sampleOneThrowPalmTurn,
  sampleThrow,
  setPropType,
  throwVelocityDeviation,
  throwTimingVariation,
  throwReleaseBeat,
  throwContactBeat,
} from "../src/simulation/trajectory";

const cascadeThrow: ThrowEvent = {
  beat: 0,
  value: 3,
  sourceHand: "right",
  destinationHand: "left",
  ballId: 0,
  catchBeat: 3,
};

describe("sampleThrow", () => {
  it("gives clubs a higher apex than balls at the same tempo", () => {
    const secondsPerBeat = 1 / 3;
    setPropType("ball");
    const ballContact = throwContactBeat(cascadeThrow);
    const ballApex = sampleThrow(
      cascadeThrow,
      (throwReleaseBeat(cascadeThrow) + ballContact) / 2,
      secondsPerBeat,
    ).y;

    setPropType("club");
    const clubContact = throwContactBeat(cascadeThrow);
    const clubApex = sampleThrow(
      cascadeThrow,
      (throwReleaseBeat(cascadeThrow) + clubContact) / 2,
      secondsPerBeat,
    ).y;
    setPropType("ball");

    expect(clubApex).toBeGreaterThan(ballApex + 0.08);
  });

  it("sweeps the club centre downward after catch before the next release", () => {
    const secondsPerBeat = 1 / 3;
    setPropType("club");
    const contact = throwContactBeat(cascadeThrow);
    const atContact = sampleThrow(cascadeThrow, contact, secondsPerBeat).y;
    const downswing = sampleThrow(
      cascadeThrow,
      contact + (cascadeThrow.catchBeat - contact) * 0.38,
      secondsPerBeat,
    ).y;
    setPropType("ball");

    expect(downswing).toBeLessThan(atContact - 0.32);
  });

  it("eases a club into the bottom of the catch without a sharp downward step", () => {
    const secondsPerBeat = 60 / 130;
    setPropType("club");
    const contact = throwContactBeat(cascadeThrow);
    const dwell = cascadeThrow.catchBeat - contact;
    const samples = Array.from({ length: 31 }, (_, index) =>
      sampleThrow(
        cascadeThrow,
        contact + dwell * 0.5 * index / 30,
        secondsPerBeat,
      ),
    );
    setPropType("ball");

    const steps = samples.slice(1).map((position, index) =>
      position.distanceTo(samples[index]),
    );
    expect(Math.max(...steps)).toBeLessThan(0.04);
    expect(samples.at(-1)!.y).toBeGreaterThan(0.70);
  });

  it("extends the club hand forward and down in a shallow arm follow-through", () => {
    const schedule = buildSchedule(parseSiteswap("3"), { durationBeats: 12 });
    const outgoing = schedule.events.filter(event => event.sourceHand === "left");
    const incoming = new Map(
      schedule.events
        .filter(event => event.destinationHand === "left")
        .map(event => [event.catchBeat, event]),
    );
    const release = outgoing.find(event => event.beat > 0 && incoming.has(event.beat))!;
    setPropType("club");
    const atRelease = sampleHandTarget(
      "left",
      outgoing,
      incoming,
      release.beat,
      60 / 130,
    );
    const followingThrough = sampleHandTarget(
      "left",
      outgoing,
      incoming,
      release.beat + 0.29,
      60 / 130,
    );
    setPropType("ball");

    expect(followingThrough.z).toBeGreaterThan(atRelease.z + 0.04);
  });

  it.each([
    { value: 3, bpm: 130, minimumApex: 2.05, maximumApex: 2.45 },
    { value: 5, bpm: 180, minimumApex: 3.10, maximumApex: 3.65 },
    { value: 7, bpm: 230, minimumApex: 3.95, maximumApex: 4.55 },
  ])(
    "keeps a normal $value-club throw within its calculated apex range",
    ({ value, bpm, minimumApex, maximumApex }) => {
      const event: ThrowEvent = {
        ...cascadeThrow,
        value,
        catchBeat: value,
      };
      const secondsPerBeat = 60 / bpm;
      setPropType("club");
      const release = throwReleaseBeat(event);
      const contact = throwContactBeat(event);
      let apex = Number.NEGATIVE_INFINITY;
      for (let step = 0; step <= 100; step += 1) {
        const beat = release + (contact - release) * step / 100;
        apex = Math.max(apex, sampleThrow(event, beat, secondsPerBeat).y);
      }
      setPropType("ball");

      expect(apex).toBeGreaterThan(minimumApex);
      expect(apex).toBeLessThan(maximumApex);
    },
  );

  it("starts at the source hand and reaches the destination before dwell", () => {
    const secondsPerBeat = 1 / 3;
    expect(sampleThrow(cascadeThrow, 0, secondsPerBeat)).toEqual(
      eventReleasePosition(cascadeThrow),
    );
    expect(
      sampleThrow(
        cascadeThrow,
        throwContactBeat(cascadeThrow),
        secondsPerBeat,
      ).distanceTo(predictedCatchPosition(cascadeThrow, secondsPerBeat)),
    ).toBeLessThan(1e-12);
  });

  it("marks balls as held from catch contact through collection", () => {
    const contactBeat =
      throwContactBeat(cascadeThrow);
    expect(isBallInHand(cascadeThrow, contactBeat - 0.001)).toBe(false);
    expect(isBallInHand(cascadeThrow, contactBeat)).toBe(true);
    expect(isBallInHand(cascadeThrow, cascadeThrow.catchBeat)).toBe(true);
    expect(
      isBallInHand(
        { ...cascadeThrow, value: 2, catchBeat: Infinity },
        0,
      ),
    ).toBe(true);
  });

  it("flies a synchronous 2x across instead of treating it as a hold", () => {
    const schedule = buildSchedule(parseSiteswap("(4,2x)*"), {
      durationBeats: 20,
    });
    const crossingTwo = schedule.events.find(
      (event) => event.value === 2 && event.cross,
    )!;
    const secondsPerBeat = 60 / 130;
    const contactBeat =
      throwContactBeat(crossingTwo);
    const releaseBeat = throwReleaseBeat(crossingTwo);
    const halfway = sampleThrow(
      crossingTwo,
      (releaseBeat + contactBeat) / 2,
      secondsPerBeat,
    );

    expect(crossingTwo.destinationHand).not.toBe(crossingTwo.sourceHand);
    expect(isBallInHand(crossingTwo, releaseBeat + 0.001)).toBe(false);
    expect(halfway.distanceTo(releasePosition(crossingTwo.sourceHand))).toBeGreaterThan(0.05);
    expect(sampleThrow(crossingTwo, contactBeat, secondsPerBeat).x).toBeCloseTo(
      predictedCatchPosition(crossingTwo, secondsPerBeat).x,
      8,
    );
  });

  it("has downward acceleration equal to Earth gravity", () => {
    const secondsPerBeat = 1 / 3;
    const stepBeats = 0.1;
    const p0 = sampleThrow(cascadeThrow, 0.8, secondsPerBeat).y;
    const p1 = sampleThrow(cascadeThrow, 0.8 + stepBeats, secondsPerBeat).y;
    const p2 = sampleThrow(cascadeThrow, 0.8 + stepBeats * 2, secondsPerBeat).y;
    const stepSeconds = stepBeats * secondsPerBeat;
    const measuredAcceleration = (p2 - 2 * p1 + p0) / stepSeconds ** 2;
    expect(measuredAcceleration).toBeCloseTo(
      -EARTH_GRAVITY_METRES_PER_SECOND_SQUARED,
      8,
    );
  });

  it("shortens dwell for a 1 without introducing a position discontinuity", () => {
    const oneThrow = { ...cascadeThrow, value: 1, catchBeat: 1 };
    const secondsPerBeat = 1 / 3;
    const effectiveDwell = effectiveDwellBeats(1);
    expect(effectiveDwell).toBeLessThan(1);
    expect(1 - effectiveDwell).toBeGreaterThan(0.5);
    const nextThrow: ThrowEvent = {
      beat: oneThrow.catchBeat, value: 3, catchBeat: 4,
      sourceHand: "left", destinationHand: "right", ballId: oneThrow.ballId,
    };
    const nextRelease = throwReleaseBeat(nextThrow);
    expect(sampleThrow(oneThrow, nextRelease, secondsPerBeat).distanceTo(
      eventReleasePosition(nextThrow),
    )).toBeLessThan(1e-12);
    const epsilon = 1e-6;
    expect(sampleThrow(oneThrow, nextRelease - epsilon, secondsPerBeat).distanceTo(
      sampleThrow(nextThrow, nextRelease + epsilon, secondsPerBeat),
    )).toBeLessThan(1e-5);
  });

  it("turns the palm through a 1 throw rather than snapping it", () => {
    const schedule = buildSchedule(parseSiteswap("531"), {
      durationBeats: 30,
    });
    const oneThrow = schedule.events.find(
      (event) => event.value === 1 && event.beat >= 3,
    )!;
    const outgoing = schedule.events.filter(
      (event) => event.sourceHand === oneThrow.sourceHand,
    );

    expect(sampleOneThrowPalmTurn(outgoing, oneThrow.beat - 0.3)).toBe(0);
    expect(sampleOneThrowPalmTurn(outgoing, oneThrow.beat - 0.15)).toBeGreaterThan(
      0,
    );
    expect(sampleOneThrowPalmTurn(outgoing, oneThrow.beat)).toBeCloseTo(1);
    expect(sampleOneThrowPalmTurn(outgoing, oneThrow.beat + 0.38)).toBeCloseTo(
      0,
    );
  });

  it("uses a deeper loading motion before a higher outgoing throw", () => {
    const secondsPerBeat = 1 / 3;
    const lowEffort = {
      ...cascadeThrow,
      nextValue: 3,
      nextDestinationHand: "right" as const,
    };
    const highEffort = {
      ...cascadeThrow,
      nextValue: 5,
      nextDestinationHand: "right" as const,
    };
    const veryHighEffort = {
      ...cascadeThrow,
      nextValue: 7,
      nextDestinationHand: "right" as const,
    };
    const middleOfDwell =
      cascadeThrow.catchBeat - DEFAULT_DWELL_BEATS / 2;
    const lowY = sampleThrow(lowEffort, middleOfDwell, secondsPerBeat).y;
    const highY = sampleThrow(highEffort, middleOfDwell, secondsPerBeat).y;
    const veryHighY = sampleThrow(
      veryHighEffort,
      middleOfDwell,
      secondsPerBeat,
    ).y;
    expect(highY).toBeLessThan(lowY);
    expect(veryHighY).toBeLessThan(highY);
  });

  it("carries the hand through a curved scoop rather than a vertical line", () => {
    const secondsPerBeat = 1 / 3;
    const event = {
      ...cascadeThrow,
      nextValue: 3,
      nextDestinationHand: "right" as const,
    };
    const middleOfDwell =
      event.catchBeat - DEFAULT_DWELL_BEATS / 2;
    const midpoint = sampleThrow(event, middleOfDwell, secondsPerBeat);
    const straightMidpoint = predictedCatchPosition(event, secondsPerBeat)
      .add(releasePosition("left"))
      .multiplyScalar(0.5);

    expect(midpoint.x).toBeGreaterThan(straightMidpoint.x + 0.01);
    expect(midpoint.z).toBeLessThan(straightMidpoint.z - 0.01);
  });

  it("catches outside the widened throw column before carrying inward", () => {
    const leftRelease = releasePosition("left");
    const leftCatch = catchPosition("left");
    const rightRelease = releasePosition("right");
    const rightCatch = catchPosition("right");

    expect(leftRelease.x).toBeCloseTo(0.22, 4);
    expect(rightRelease.x).toBeCloseTo(-0.22, 4);
    expect(leftCatch.x).toBeGreaterThan(leftRelease.x + 0.18);
    expect(rightCatch.x).toBeLessThan(rightRelease.x - 0.18);
  });

  it("opens a seven-club cascade at both the apex and the catch", () => {
    const rightThrow = {
      ...cascadeThrow,
      value: 7,
      catchBeat: 7,
      patternBallCount: 7,
      competence: 1,
    };
    const leftThrow = {
      ...rightThrow,
      sourceHand: "left" as const,
      destinationHand: "right" as const,
    };

    setPropType("club");
    const rightRelease = eventReleasePosition(rightThrow);
    const leftRelease = eventReleasePosition(leftThrow);
    const rightCatch = eventCatchPosition(rightThrow);
    const leftCatch = eventCatchPosition(leftThrow);
    const secondsPerBeat = 60 / 230;
    const rightApexBeat =
      throwReleaseBeat(rightThrow) +
      eventVelocity(rightThrow, secondsPerBeat, false).y /
        EARTH_GRAVITY_METRES_PER_SECOND_SQUARED /
        secondsPerBeat;
    const leftApexBeat =
      throwReleaseBeat(leftThrow) +
      eventVelocity(leftThrow, secondsPerBeat, false).y /
        EARTH_GRAVITY_METRES_PER_SECOND_SQUARED /
        secondsPerBeat;
    const rightApex = sampleThrow(
      rightThrow,
      rightApexBeat,
      secondsPerBeat,
    );
    const leftApex = sampleThrow(
      leftThrow,
      leftApexBeat,
      secondsPerBeat,
    );
    setPropType("ball");

    expect(leftRelease.x - rightRelease.x).toBeCloseTo(0.4264, 3);
    expect(rightCatch.x - leftCatch.x).toBeCloseTo(1.1316, 3);
    expect(rightApex.x - leftApex.x).toBeCloseTo(0.3646, 3);
  });

  it("keeps hand velocity continuous through release", () => {
    const schedule = buildSchedule(parseSiteswap("3"), {
      durationBeats: 20,
    });
    const outgoing = schedule.events.filter(
      (event) => event.sourceHand === "left",
    );
    const incoming = new Map(
      schedule.events
        .filter((event) => event.destinationHand === "left")
        .map((event) => [event.catchBeat, event]),
    );
    const releaseBeat = outgoing.find((event) => event.beat >= 1)!.beat;
    const secondsPerBeat = 1 / 3;
    const epsilonBeats = 0.0001;
    const before = sampleHandTarget(
      "left",
      outgoing,
      incoming,
      releaseBeat - epsilonBeats,
      secondsPerBeat,
    );
    const atRelease = sampleHandTarget(
      "left",
      outgoing,
      incoming,
      releaseBeat,
      secondsPerBeat,
    );
    const after = sampleHandTarget(
      "left",
      outgoing,
      incoming,
      releaseBeat + epsilonBeats,
      secondsPerBeat,
    );
    const sampleSeconds = epsilonBeats * secondsPerBeat;
    const velocityBefore = atRelease
      .clone()
      .sub(before)
      .multiplyScalar(1 / sampleSeconds);
    const velocityAfter = after
      .clone()
      .sub(atRelease)
      .multiplyScalar(1 / sampleSeconds);

    expect(velocityBefore.distanceTo(velocityAfter)).toBeLessThan(0.02);
  });

  it("moves smoothly from a 2 hold into the next 423 throw", () => {
    const schedule = buildSchedule(parseSiteswap("423"), {
      durationBeats: 24,
    });
    const outgoing = schedule.events.filter(
      (event) => event.sourceHand === "left",
    );
    const incoming = new Map(
      schedule.events
        .filter((event) => event.destinationHand === "left")
        .map((event) => [event.catchBeat, event]),
    );
    const hold = outgoing.find((event) => event.value === 2 && event.beat >= 0)!;
    const releaseBeat = hold.catchBeat;
    const secondsPerBeat = 60 / 130;
    const epsilonBeats = 0.0002;
    const before = sampleHandTarget(
      "left",
      outgoing,
      incoming,
      releaseBeat - epsilonBeats,
      secondsPerBeat,
    );
    const atRelease = sampleHandTarget(
      "left",
      outgoing,
      incoming,
      releaseBeat,
      secondsPerBeat,
    );
    const after = sampleHandTarget(
      "left",
      outgoing,
      incoming,
      releaseBeat + epsilonBeats,
      secondsPerBeat,
    );
    const beforeVelocity = atRelease
      .clone()
      .sub(before)
      .divideScalar(epsilonBeats * secondsPerBeat);
    const afterVelocity = after
      .clone()
      .sub(atRelease)
      .divideScalar(epsilonBeats * secondsPerBeat);
    const heldTargets = Array.from({ length: 81 }, (_, index) =>
      sampleHandTarget(
        "left",
        outgoing,
        incoming,
        hold.beat + ((hold.catchBeat - hold.beat) * index) / 80,
        secondsPerBeat,
      ),
    );

    expect(before.distanceTo(after)).toBeLessThan(0.002);
    expect(beforeVelocity.distanceTo(afterVelocity)).toBeLessThan(0.08);
    expect(Math.min(...heldTargets.map((position) => position.y))).toBeGreaterThan(1.02);
  });

  it("scoops a held club down and is already rising again at the release", () => {
    setPropType("club");
    // A pair pattern's own filler hold: the hand keeps a club for one beat and then
    // throws a 4 or a crossing 6x out of it. Parking the hand at the carry position
    // for the whole hold made the club look flung out of an arm that had not moved.
    const { schedule } = buildRoutineScript("club\n(6x,4)*\nstop");
    const outgoing = schedule.events.filter(
      (event) => event.sourceHand === "left",
    );
    const incoming = new Map(
      schedule.events
        .filter((event) => event.destinationHand === "left")
        .map((event) => [event.catchBeat, event]),
    );
    const secondsPerBeat = 60 / 130;
    const hold = outgoing.find(
      (event) =>
        isHoldEvent(event) &&
        event.beat >= 4 &&
        outgoing.some((throwEvent) => throwEvent.beat > event.beat),
    )!;
    const nextThrow = outgoing.find((event) => event.beat > hold.beat)!;
    const release = throwReleaseBeat(nextThrow);
    const at = (beat: number) =>
      sampleHandTarget("left", outgoing, incoming, beat, secondsPerBeat);
    const rest = handPosition("left");

    const held = Array.from({ length: 61 }, (_, index) =>
      at(hold.beat + ((release - hold.beat) * index) / 60),
    );
    const lowest = Math.min(...held.map((position) => position.y));
    const lowestIndex = held.findIndex((position) => position.y === lowest);

    // A real scoop rather than the few centimetres of drift the hand used to make,
    // and the low point comes before the release, so the club leaves a rising hand.
    expect(rest.y - lowest).toBeGreaterThan(0.12);
    expect(held[lowestIndex + 1].y).toBeGreaterThan(lowest);
    expect(at(release - 0.02).y).toBeGreaterThan(lowest);
    expect(at(release).y).toBeGreaterThan(at(release - 0.02).y);
    // The previous carry settles at that same carry position, so the hold hands over
    // to the scoop without the step it used to make between the scaled and unscaled
    // copies of the resting hand.
    expect(at(hold.beat - 0.001).distanceTo(at(hold.beat + 0.001))).toBeLessThan(0.002);
    setPropType("ball");
  });

  it("keeps each cold-start feed release continuous", () => {
    const schedule = buildSchedule(parseSiteswap("3"), {
      warmupBeats: 0,
      throwsCount: 9,
    });
    const outgoing = schedule.events.filter(
      (event) => event.sourceHand === "right",
    );
    const incoming = new Map(
      schedule.events
        .filter((event) => event.destinationHand === "right")
        .map((event) => [event.catchBeat, event]),
    );
    const secondsPerBeat = 60 / 130;
    const epsilonBeats = 0.0001;

    for (const releaseBeat of [3, 5]) {
      const before = sampleHandTarget(
        "right",
        outgoing,
        incoming,
        releaseBeat - epsilonBeats,
        secondsPerBeat,
      );
      const atRelease = sampleHandTarget(
        "right",
        outgoing,
        incoming,
        releaseBeat,
        secondsPerBeat,
      );
      const after = sampleHandTarget(
        "right",
        outgoing,
        incoming,
        releaseBeat + epsilonBeats,
        secondsPerBeat,
      );
      const sampleSeconds = epsilonBeats * secondsPerBeat;
      const beforeVelocity = atRelease
        .clone()
        .sub(before)
        .multiplyScalar(1 / sampleSeconds);
      const afterVelocity = after
        .clone()
        .sub(atRelease)
        .multiplyScalar(1 / sampleSeconds);
      expect(beforeVelocity.distanceTo(afterVelocity)).toBeLessThan(0.02);
    }
  });

  it("gives every held-club feed the full opening arm stroke", () => {
    // A routine opens with every club in hand, so one hand may hold three of them.
    // Only the first feed from a hand used to scoop; the rest fell into the shallow
    // in-pattern hold, because the hold that owns the club is the incoming event for
    // those throws rather than the previous outgoing one. Each feed is measured
    // against its own hand's first feed, which was never shallow.
    setPropType("club");
    const { schedule } = buildRoutineScript("start\n5 club\nstop");
    const secondsPerBeat = 60 / 220;
    const openingHolds = schedule.events.filter(event => event.openingHold);
    expect(openingHolds).toHaveLength(5);

    for (const hand of ["left", "right"] as const) {
      const outgoing = schedule.events.filter(event => event.sourceHand === hand);
      const incoming = new Map(
        schedule.events
          .filter(event => event.destinationHand === hand)
          .map(event => [event.catchBeat, event]),
      );
      const feeds = outgoing.filter(event =>
        !isHoldEvent(event) && openingHolds.some(hold => hold.catchBeat === event.beat));
      expect(feeds.length).toBeGreaterThanOrEqual(2);

      const strokes = feeds.map(feed => {
        const release = throwReleaseBeat(feed);
        const heights = Array.from({ length: 13 }, (_, index) =>
          sampleHandTarget(hand, outgoing, incoming, release - 1.2 + index * 0.1, secondsPerBeat).y);
        return Math.max(...heights) - Math.min(...heights);
      });
      // Two clubs in one hand, three in the other: every feed scoops like the first.
      for (const [index, stroke] of strokes.entries()) {
        expect(stroke, `${hand} feed ${index} of ${feeds.length}`).toBeGreaterThan(strokes[0] * 0.6);
      }
    }
    setPropType("ball");
  });

  it("absorbs a catch without snapping the arm downward", () => {
    const schedule = buildSchedule(parseSiteswap("3"), {
      durationBeats: 20,
    });
    const outgoing = schedule.events.filter(
      (event) => event.sourceHand === "left",
    );
    const incoming = new Map(
      schedule.events
        .filter((event) => event.destinationHand === "left")
        .map((event) => [event.catchBeat, event]),
    );
    const releaseBeat = outgoing.find((event) => event.beat >= 1)!.beat;
    const catchBeat = releaseBeat - DEFAULT_DWELL_BEATS;
    const secondsPerBeat = 1 / 3;
    const epsilonBeats = 0.002;
    const before = sampleHandTarget(
      "left",
      outgoing,
      incoming,
      catchBeat - epsilonBeats,
      secondsPerBeat,
    );
    const after = sampleHandTarget(
      "left",
      outgoing,
      incoming,
      catchBeat + epsilonBeats,
      secondsPerBeat,
    );
    const verticalSpeed =
      (after.y - before.y) / (epsilonBeats * 2 * secondsPerBeat);

    expect(verticalSpeed).toBeGreaterThan(-1);
  });

  it("dips for a high terminal catch and stabilises at the resting position", () => {
    const incoming = {
      ...cascadeThrow,
      value: 9,
      catchBeat: 12,
      nextValue: 2,
      destinationHand: "left" as const,
    };
    const terminalHold = {
      beat: 12,
      value: 2,
      sourceHand: "left" as const,
      destinationHand: "left" as const,
      ballId: incoming.ballId,
      catchBeat: Infinity,
      nextValue: 2,
    };
    const incomingMap = new Map([[terminalHold.beat, incoming]]);
    const secondsPerBeat = 60 / 300;
    const contactBeat = terminalHold.beat - effectiveDwellBeats(incoming.value);
    const atContact = sampleHandTarget(
      "left",
      [terminalHold],
      incomingMap,
      contactBeat,
      secondsPerBeat,
    );
    const duringAbsorption = sampleHandTarget(
      "left",
      [terminalHold],
      incomingMap,
      contactBeat + effectiveDwellBeats(incoming.value) * 0.65,
      secondsPerBeat,
    );
    const atRest = sampleHandTarget(
      "left",
      [terminalHold],
      incomingMap,
      terminalHold.beat,
      secondsPerBeat,
    );
    const settled = sampleHandTarget(
      "left",
      [terminalHold],
      incomingMap,
      terminalHold.beat + 0.5,
      secondsPerBeat,
    );

    expect(duringAbsorption.y).toBeLessThan(atContact.y - 0.04);
    expect(atRest.distanceTo(handPosition("left"))).toBeLessThan(1e-8);
    expect(settled.distanceTo(handPosition("left"))).toBeLessThan(1e-8);
  });

  it("uses repeatable imperfect release velocities and follows the landing", () => {
    const secondsPerBeat = 1 / 3;
    const repeatedVelocity = eventVelocity(
      cascadeThrow,
      secondsPerBeat,
      false,
    );
    expect(
      eventVelocity(cascadeThrow, secondsPerBeat, false).distanceTo(
        repeatedVelocity,
      ),
    ).toBe(0);
    expect(
      predictedCatchPosition(cascadeThrow, secondsPerBeat).distanceTo(
        catchPosition(cascadeThrow.destinationHand),
      ),
    ).toBeGreaterThan(0.001);
  });

  it("gives higher throws greater height variation", () => {
    let threeVariation = 0;
    let fiveVariation = 0;
    for (let beat = 0; beat < 64; beat += 1) {
      threeVariation += Math.abs(
        throwVelocityDeviation({ ...cascadeThrow, beat, value: 3 }).y,
      );
      fiveVariation += Math.abs(
        throwVelocityDeviation({ ...cascadeThrow, beat, value: 5 }).y,
      );
    }
    expect(fiveVariation).toBeGreaterThan(threeVariation);
  });

  it("makes 100% competence exact and varies timing per ball below 100%", () => {
    const perfect = { ...cascadeThrow, competence: 1 };
    expect(throwVelocityDeviation(perfect).length()).toBe(0);
    expect(throwTimingVariation(perfect)).toEqual({
      dwellDeviationBeats: 0,
      throwDelayBeats: 0,
    });

    const first = throwTimingVariation({ ...cascadeThrow, competence: 0.8 });
    const second = throwTimingVariation({
      ...cascadeThrow,
      ballId: 1,
      competence: 0.8,
    });
    expect(first).not.toEqual(second);
  });

  it("keeps the selected competence constant after hundreds of throws", () => {
    const early = {
      ...cascadeThrow,
      competence: 0.95,
      patternBallCount: 7,
      throwIndex: 0,
    };
    const late = { ...early, throwIndex: 500 };

    expect(throwTimingVariation(late)).toEqual(throwTimingVariation(early));
    expect(throwVelocityDeviation(late).toArray())
      .toEqual(throwVelocityDeviation(early).toArray());
  });

  it("keeps imperfect seven-ball throws within catch correction instead of scheduling misses", () => {
    const schedule = buildSchedule(parseSiteswap("7"), {
      coldStart: true,
      durationBeats: 180,
    });
    let throwIndex = 0;
    let firstMiss: number | undefined;
    for (const event of schedule.events) {
      if (event.beat < 0 || event.value === 2) continue;
      event.throwIndex = throwIndex;
      event.patternBallCount = 7;
      event.competence = 0.8;
      if (
        firstMiss === undefined &&
        catchMissDistance(event, 60 / 260) > BALL_RADIUS_METRES * 1.4
      ) {
        firstMiss = throwIndex;
      }
      throwIndex += 1;
    }
    expect(firstMiss).toBeUndefined();
  });

  it("opens for contact, closes during dwell, and opens at release", () => {
    const schedule = buildSchedule(parseSiteswap("3"), {
      durationBeats: 20,
    });
    const outgoing = schedule.events.filter(
      (event) => event.sourceHand === "left",
    );
    const incoming = new Map(
      schedule.events
        .filter((event) => event.destinationHand === "left")
        .map((event) => [event.catchBeat, event]),
    );
    const releaseBeat = outgoing.find((event) => event.beat >= 1)!.beat;
    const catchBeat = releaseBeat - DEFAULT_DWELL_BEATS;
    const atCatch = sampleHandGrip(outgoing, incoming, catchBeat);
    const holding = sampleHandGrip(outgoing, incoming, catchBeat + 0.35);
    const atRelease = sampleHandGrip(outgoing, incoming, releaseBeat);

    expect(holding).toBeGreaterThan(atCatch + 0.4);
    expect(holding).toBeGreaterThan(atRelease + 0.4);
  });
});

it.each(["3", "423", "531"])("keeps the hand continuous at actual delayed releases in %s", source => {
  const schedule = buildSchedule(parseSiteswap(source), { durationBeats: 30 });
  const secondsPerBeat = 1 / 3;
  const epsilon = 1e-6;
  for (const competence of [0, 0.8, 1]) {
    for (const event of schedule.events) event.competence = competence;
    for (const hand of ["left", "right"] as const) {
      const outgoing = schedule.events.filter(event => event.sourceHand === hand);
      const incoming = new Map(schedule.events.filter(event => event.destinationHand === hand)
        .map(event => [event.catchBeat, event]));
      for (const event of outgoing.filter(event => event.value !== 2 && event.beat >= 3 && event.beat < 15)) {
        const release = throwReleaseBeat(event);
        const before = sampleHandTarget(hand, outgoing, incoming, release - epsilon, secondsPerBeat);
        const atRelease = sampleHandTarget(hand, outgoing, incoming, release, secondsPerBeat);
        const after = sampleHandTarget(hand, outgoing, incoming, release + epsilon, secondsPerBeat);
        expect(before.distanceTo(after), `${source} ${hand} beat ${event.beat} skill ${competence}`)
          .toBeLessThan(0.00002);
        const velocityBefore = atRelease.clone().sub(before).divideScalar(epsilon * secondsPerBeat);
        const velocityAfter = after.clone().sub(atRelease).divideScalar(epsilon * secondsPerBeat);
        expect(velocityBefore.distanceTo(velocityAfter)).toBeLessThan(0.02);
      }
    }
  }
});
