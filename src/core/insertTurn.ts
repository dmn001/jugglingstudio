import { findFlightCollision } from "../simulation/collisions";
import {
  effectiveDwellBeats,
  eventAtBeat,
  isHoldEvent,
  throwContactBeat,
  throwReleaseBeat,
} from "../simulation/trajectory";
import { buildTurnRoutine, scheduledTurns, stampScheduleFacing } from "./buildFiveUp360";
import type { FiveUp360 } from "./buildFiveUp360";
import type { Hand, Schedule, ThrowEvent } from "./types";

/** One prop's material in the schedule being turned, and where its hand-back starts. */
type HandBack = { ballId: number; events: ThrowEvent[]; index: number; first: ThrowEvent };

/**
 * Beats in [from, to] where one hand holds two props at once, using the renderer's
 * own in-hand test. A hand takes its next prop one dwell before the beat it is
 * caught on, so a prop handed back less than a dwell after the hand's own throw
 * arrives while the hand is still carrying the club it has not released yet.
 */
function sharedHandBeats(eventsByBall: Map<number, ThrowEvent[]>, from: number, to: number): number {
  let shared = 0;
  for (let beat = from; beat <= to; beat += 0.05) {
    const held: Record<Hand, number> = { left: 0, right: 0 };
    for (const events of eventsByBall.values()) {
      const event = eventAtBeat(events, beat);
      if (event === undefined || event.openingHold) continue;
      if (isHoldEvent(event) || beat < throwReleaseBeat(event)) held[event.sourceHand] += 1;
      else if (beat >= throwContactBeat(event)) held[event.destinationHand] += 1;
    }
    if (held.left > 1 || held.right > 1) shared += 1;
  }
  return shared;
}

function mirrorTurnTemplate(turn: Schedule): Schedule {
  const mirror = (h: Hand) => h === "left" ? "right" : "left";
  const mapEvent = (e: ThrowEvent): ThrowEvent => ({
    ...e,
    sourceHand: mirror(e.sourceHand),
    destinationHand: mirror(e.destinationHand),
    nextDestinationHand: e.nextDestinationHand ? mirror(e.nextDestinationHand) : undefined,
  });
  const mappedEvents = turn.events.map(mapEvent);
  const eventsByBall = new Map([...turn.eventsByBall.entries()].map(([id, es]) => [id, es.map(mapEvent)]));
  return { ...turn, events: mappedEvents, eventsByBall };
}

/** Whether the pattern in force from this beat is an ordinary cascade. */
function isCascadeStretch(current: Schedule, now: number): boolean {
  return current.events
    .filter(e => e.beat >= now && e.beat < now + 25)
    .every(e => (e.value === current.ballCount && !e.synchronous) || isHoldEvent(e));
}

/**
 * Places a turn into a cascade the baseline way: the template's own recovery is a
 * normal throw, so nothing has to be spliced and no throw after the turn is needed.
 * The template is spotted to the hand that launches it.
 */
function insertCascadeTurn(
  current: Schedule,
  turn: Schedule,
  now: number,
  tempo: number,
  options: TurnOptions,
  isConsecutiveTurn: boolean,
): Schedule {
  // A scripted routine asks for the turn at an exact beat, so it passes 0.
  const delay = options.settleBeats ?? (isConsecutiveTurn ? 0 : current.ballCount);
  const candidates = [...current.eventsByBall.values()].flat()
    .filter(e => e.beat >= now + delay && Number.isFinite(e.catchBeat))
    .sort((a, b) => a.beat - b.beat);
  if (candidates.length === 0) throw new Error("Wait for the pattern to settle before turning.");
  const launchHand = candidates[0].sourceHand;
  const shaped = shapedTemplate(turn, launchHand, tempo, options);
  const templateHand = shaped.events.find(e => e.beat === shaped.fiveUp360!.launchStartBeat)?.sourceHand || "right";
  return insertBaselineTurn(current, launchHand === templateHand ? shaped : mirrorTurnTemplate(shaped), now + delay, tempo);
}

type TurnOptions = {
  settleBeats?: number;
  boundaryLead?: number;
  returnAtBeat?: number;
  /** The caller has laid enough cascade after `now` for the whole turn, whatever comes later. */
  inCascade?: boolean;
  /**
   * The hand that threw the tall throw of the (half) shower the turn comes out of.
   * The turn's ups keep that shape: that hand's ups are the taller ones.
   */
  tallHand?: Hand;
};

/**
 * The turn's template with its ups shaped for the pattern it leaves: when the turn
 * comes out of a (half) shower, the hand that threw tall throws the taller ups. The
 * template launches from its right hand and is mirrored onto the launching hand, so
 * the shape is chosen by whether the tall hand is the one launching.
 */
function shapedTemplate(turn: Schedule, launchHand: Hand, tempo: number, options: TurnOptions): Schedule {
  const move = turn.fiveUp360;
  if (options.tallHand === undefined || move === undefined || move.staged) return turn;
  const shape = launchHand === options.tallHand ? "tallOnLaunch" : "tallOnSecond";
  const shaped = buildTurnRoutine(move.id, move.tempo ?? tempo, shape);
  return shaped;
}

/** Replace future pattern throws with the turn, then resume the original slots.
 * There are no entrance/exit bridge throws and no intermediate base pattern.
 */
export function insertTurn(
  current: Schedule,
  idOrTemplate: string | Schedule,
  now: number,
  tempo: number,
  options: TurnOptions = {},
): Schedule {
  const result = insertTurnUnstamped(current, idOrTemplate, now, tempo, options);
  stampScheduleFacing(result);
  return result;
}

function insertTurnUnstamped(
  current: Schedule,
  idOrTemplate: string | Schedule,
  now: number,
  tempo: number,
  options: TurnOptions = {},
): Schedule {
  const existingTurns = scheduledTurns(current);
  const effectiveNow = Math.max(now, existingTurns.at(-1)?.resumeBeat ?? now);
  // Out of a synchronous pattern the turn's ups go up in synchronous pairs too.
  const synchronousNow = current.events
    .find(event => event.beat >= effectiveNow && Number.isFinite(event.catchBeat))?.synchronous === true;
  let turn = typeof idOrTemplate === "string"
    ? buildTurnRoutine(idOrTemplate, tempo, "uniform", synchronousNow)
    : idOrTemplate;
  if (turn.ballCount !== current.ballCount) throw new Error("Choose a " + current.ballCount + "-ball turn for the current pattern.");

  // Holds are not a different pattern: a ball simply stays in the hand, which is
  // what a collect or a slow pattern looks like. Only a genuinely different
  // throw style needs the bridging splice below.
  const isBaseline = options.inCascade === true ||
    turn.fiveUp360?.staged !== true && isCascadeStretch(current, effectiveNow);
  if (isBaseline) {
    return insertCascadeTurn(current, turn, effectiveNow, tempo, options, existingTurns.length > 0);
  }

  const count = current.ballCount;
  const transitionCompetence = current.events
    .find(event => event.beat >= effectiveNow)?.competence ?? 1;
  const move = turn.fiveUp360!;
  const start = move.launchStartBeat;
  let segments = [...turn.eventsByBall.values()].map(es => es.filter(e => e.beat >= start && e.beat < move.resumeBeat))
    .sort((a, b) => a[0].beat - b[0].beat);
  // Look ahead far enough that every adjusted setup throw has yet to launch. A caller
  // that knows its own boundary passes the airborne wait instead: at a routine line
  // boundary the only throws still up are the previous line's last ones, while the
  // pattern's longest flight can be a tall bridging throw from an earlier line that is
  // long gone, and counting it pushes the cut past the material the props have left.
  const isConsecutiveTurn = existingTurns.length > 0;
  const lead = isConsecutiveTurn
    ? 0
    : options.boundaryLead ?? Math.max(...current.events.filter(e => Number.isFinite(e.catchBeat)).map(e => e.catchBeat - e.beat)) + 2;
  // The splice below hands each prop's flight back to the throws that follow the
  // turn, so it needs a throw far enough ahead of the launch that nothing is still
  // in the air. A turn on the routine's last line has nothing to hand back to, and
  // a pattern whose throws have all launched has none either. A turn into a plain
  // cascade is placed the cascade way instead of failing.
  const minimumCutBeat = effectiveNow + lead;
  let selectedCutBoundary = minimumCutBeat;
  const currentBalls = [...current.eventsByBall.entries()];
  const cutIndexesAt = (boundary: number): number[] => currentBalls
    .map(([, events]) => events.findIndex(e => e.beat >= boundary && Number.isFinite(e.catchBeat)));
  let cutIndexes = cutIndexesAt(minimumCutBeat);

  // One cut is chosen per prop. In an odd-period pattern such as 756, taking each
  // prop's first event independently can yield four left-hand cuts and only two
  // right-hand cuts. A six-up template needs three of each, so the old fallback
  // silently re-aimed its final right-hand throw into the left hand. Move the
  // common boundary forward to the first set with the template's hand balance.
  // Synchronous ups leave both hands on the same beat, so the template is turned to
  // whichever hand throws more of them (the hand holding the odd prop) instead of
  // whichever happens to sort first.
  const synchronousTemplate = segments.some(events => events[0].synchronous === true);
  const majorityHand = (hands: Hand[]): Hand | undefined => {
    const right = hands.filter(hand => hand === "right").length;
    return right * 2 > hands.length ? "right" : right * 2 < hands.length ? "left" : undefined;
  };
  const leadHand = (sorted: HandBack[]): Hand =>
    (synchronousTemplate ? majorityHand(sorted.map(cut => cut.first.sourceHand)) : undefined) ?? sorted[0].first.sourceHand;
  const templateHand = (synchronousTemplate ? majorityHand(segments.map(events => events[0].sourceHand)) : undefined)
    ?? turn.events.find(e => e.beat === move.launchStartBeat)?.sourceHand ?? "right";
  const sourceCountsMatch = (indexes: number[]): boolean => {
    if (indexes.some(index => index < 1)) return false;
    const candidateCuts = currentBalls.map(([ballId, events], ballIndex) => ({
      ballId, events, index: indexes[ballIndex], first: events[indexes[ballIndex]],
    })).sort((a, b) => a.first.beat - b.first.beat);
    const mirrored = leadHand(candidateCuts) !== templateHand;
    const requiredRight = segments.filter(events => {
      const source = events[0].sourceHand;
      return mirrored ? source === "left" : source === "right";
    }).length;
    return candidateCuts.filter(cut => cut.first.sourceHand === "right").length === requiredRight;
  };
  if (!sourceCountsMatch(cutIndexes)) {
    const boundaries = [...new Set(current.events
      .filter(event => event.beat > minimumCutBeat && Number.isFinite(event.catchBeat))
      .map(event => event.beat))].sort((a, b) => a - b);
    for (const boundary of boundaries) {
      const candidate = cutIndexesAt(boundary);
      if (sourceCountsMatch(candidate)) {
        cutIndexes = candidate;
        selectedCutBoundary = boundary;
        break;
      }
    }
  }
  if (cutIndexes.some(index => index < 1) && isCascadeStretch(current, effectiveNow)) {
    return insertCascadeTurn(current, turn, effectiveNow, tempo, options, isConsecutiveTurn);
  }
  const cuts: HandBack[] = currentBalls.map(([ballId, events], ballIndex) => {
    const index = cutIndexes[ballIndex];
    if (index < 1) throw new Error("Start continuous juggling before running a turn.");
    return { ballId, events, index, first: events[index] };
  }).sort((a, b) => a.first.beat - b.first.beat);

  const launchHand = leadHand(cuts);
  const shaped = shapedTemplate(turn, launchHand, tempo, options);
  if (launchHand !== templateHand || shaped !== turn) {
    turn = launchHand !== templateHand ? mirrorTurnTemplate(shaped) : shaped;
    segments = [...turn.eventsByBall.values()].map(es => es.filter(e => e.beat >= start && e.beat < move.resumeBeat))
      .sort((a, b) => a[0].beat - b[0].beat);
  }
  // The turn's own throws are its rotation: the high throws that keep every prop
  // airborne through the spin, plus the props a lowered turn keeps in hand. The
  // template's post-spin recovery throws are dropped here because the props are
  // handed back by their own following throws instead: keeping both would land a
  // prop in a hand that the pattern is about to throw into, which puts two clubs in
  // one hand at the hand-back.
  segments = segments.map(events => {
    const rotation = events.filter(event => event.beat <= move.spinEndBeat || isHoldEvent(event));
    return rotation.length > 0 ? rotation : events;
  });

  const remaining = [...cuts];
  const assigned = segments.map(es => {
    const match = remaining.findIndex(c => c.first.sourceHand === es[0].sourceHand);
    return remaining.splice(Math.max(0, match), 1)[0];
  });
  const shift = Math.max(cuts[0].first.beat - start, ...assigned.map((c, i) => {
    const previous = c.events[c.index - 1];
    return previous.beat + effectiveDwellBeats(previous.value) + 0.15 / (60 / tempo) - segments[i][0].beat;
  }));
  // Allocate held props first so they stay in the same hand during rotation.
  const exitOrder = segments.map((es, i) => ({ i, last: es.at(-1)! }))
    .sort((a, b) => Number(isHoldEvent(b.last)) - Number(isHoldEvent(a.last)) || a.last.catchBeat - b.last.catchBeat);
  // Each template exit has to be handed back to a prop thrown from the hand it lands
  // in, so the props are matched to the hand-back material by hand.
  const desiredReturnHands = exitOrder.map(({ last }) => last.destinationHand);
  const materialAt = (boundary: number): HandBack[] => {
    const indexes = cutIndexesAt(boundary);
    return currentBalls.map(([ballId, events], ballIndex) => ({
      ballId, events, index: indexes[ballIndex], first: events[indexes[ballIndex]],
    })).sort((a, b) => a.first.beat - b.first.beat);
  };
  /**
   * Match each exit to the `skip`-th free candidate its landing hand can throw. A
   * later catch leaves the hand that much longer to release what it is carrying, but
   * the skipped throws are dropped from the pattern, so a plan is only as good as the
   * schedule it makes.
   */
  const matchByHand = (candidates: HandBack[], skip: number): HandBack[] | undefined => {
    const available = [...candidates];
    const matched: HandBack[] = [];
    for (const { i, last } of exitOrder) {
      const ofHand = available
        .map((candidate, index) => ({ candidate, index }))
        .filter(entry => entry.candidate.first.sourceHand === last.destinationHand);
      if (ofHand.length === 0) return undefined;
      const pick = ofHand[Math.min(skip, ofHand.length - 1)];
      matched[i] = available.splice(pick.index, 1)[0];
    }
    return matched;
  };
  // Hand-back arrangements, best first: the earliest hand-back of the props' own
  // material, then the same boundary handing each hand back one round later, and a
  // later common boundary after those. The splice tries them in order and keeps the
  // first that leaves no hand holding two props.
  const returnPlans: HandBack[][] = [];
  if (options.returnAtBeat !== undefined) {
    const requiredRight = desiredReturnHands.filter(hand => hand === "right").length;
    const boundaries = [...new Set(current.events
      .filter(event => event.beat >= options.returnAtBeat! &&
        event.beat <= options.returnAtBeat! + count * 4 && Number.isFinite(event.catchBeat))
      .map(event => event.beat))].sort((a, b) => a - b);
    for (const boundary of boundaries) {
      const indexes = cutIndexesAt(boundary);
      if (indexes.some((index, ballIndex) => index < cutIndexes[ballIndex])) continue;
      const candidates = materialAt(boundary);
      if (candidates.filter(candidate => candidate.first.sourceHand === "right").length !== requiredRight) continue;
      for (const skip of [0, 1, 2]) {
        const matched = matchByHand(candidates, skip);
        if (matched !== undefined) returnPlans.push(matched);
      }
    }
    if (returnPlans.length === 0) throw new Error("The turn cannot return cleanly to the next pattern.");
  } else {
    // Prefer one later common boundary whose chronological hand order matches the
    // template's exits. In 756 the entry boundary starts right, but the first
    // external return must start left because the first right-hand high throw
    // already has an internal recovery throw. Reusing the entry cuts compressed
    // the next right-hand catch to 0.22 beats after it.
    const returnBoundaries = move.up === count
      ? [...new Set(current.events
        .filter(event => event.beat >= selectedCutBoundary &&
          event.beat <= selectedCutBoundary + count * 4 &&
          Number.isFinite(event.catchBeat))
        .map(event => event.beat))].sort((a, b) => a - b)
      : [];
    for (const boundary of returnBoundaries) {
      const indexes = cutIndexesAt(boundary);
      if (indexes.some((index, ballIndex) => index < cutIndexes[ballIndex])) continue;
      const candidates = materialAt(boundary);
      if (!candidates.every((candidate, index) =>
        candidate.first.sourceHand === desiredReturnHands[index])) continue;
      const plan: HandBack[] = [];
      exitOrder.forEach(({ i }, index) => { plan[i] = candidates[index]; });
      returnPlans.push(plan);
    }
    // The entry cuts themselves, matched by hand, are the next resort: each hand
    // takes the earliest of its own props' material.
    for (const skip of [0, 1, 2]) {
      const matched = matchByHand(cuts, skip);
      if (matched !== undefined) returnPlans.push(matched);
    }
    // Where the pattern's throws and the template's exits do not balance hand for
    // hand, a prop doubles up on another's material rather than leaving the turn
    // unrunnable. This is the last resort.
    if (returnPlans.length === 0) {
      const available = [...cuts];
      const doubledUp: HandBack[] = [];
      for (const { i, last } of exitOrder) {
        const match = available.findIndex(candidate => candidate.first.sourceHand === last.destinationHand);
        doubledUp[i] = available.splice(Math.max(0, match), 1)[0];
      }
      returnPlans.push(doubledUp);
    }
  }

  /** Hand the props back from one arrangement and build the schedule it makes. */
  const splice = (returns: HandBack[]): Schedule => {
    const firstReturnBeat = Math.min(...returns.map(candidate => candidate.first.beat));
    const returnShift = Math.max(move.resumeBeat + shift - firstReturnBeat,
      ...segments.map((es, i) => {
        const last = es.at(-1)!;
        return isHoldEvent(last) ? -Infinity : move.spinEndBeat + shift + 0.3 + effectiveDwellBeats(last.value) - returns[i].first.beat;
      }));
    const eventsByBall = new Map<number, ThrowEvent[]>();
    const adjustable = new Map<number, ThrowEvent[]>();
    for (let i = 0; i < count; i++) {
      const cut = assigned[i];
      const prefix = cut.events.slice(0, cut.index).map(e => ({ ...e }));
      const middle = segments[i].map(e => ({
        ...e,
        ballId: cut.ballId,
        beat: e.beat + shift,
        catchBeat: e.catchBeat + shift,
        competence: transitionCompetence,
      }));
      const back = returns[i];
      const continuation = back.events.slice(back.index).map(e => ({ ...e, ballId: cut.ballId, beat: e.beat + returnShift, catchBeat: e.catchBeat + returnShift }));
      const previous = prefix.at(-1)!;
      previous.catchBeat = middle[0].beat;
      previous.destinationHand = middle[0].sourceHand;
      if (previous.value === 2 && previous.sourceHand !== previous.destinationHand) previous.cross = true;
      const last = middle.at(-1)!;
      last.catchBeat = continuation[0].beat;
      last.destinationHand = continuation[0].sourceHand;
      if (last.value === 2 && last.sourceHand !== last.destinationHand) last.cross = true;
      const events = [...prefix, ...middle, ...continuation];
      for (let j = 0; j < events.length - 1; j++) {
        const next = events[j + 1];
        Object.assign(events[j], { nextValue: next.value, nextCatchBeat: next.catchBeat,
          nextDestinationHand: next.destinationHand, nextCross: next.cross ?? false,
          nextOutside: next.outside ?? false,
          nextDepthOffset: next.depthOffset ?? 0, nextSynchronous: next.synchronous ?? false,
          nextCrossingPair: next.crossingPair === true });
      }
      adjustable.set(cut.ballId, [previous, ...middle]);
      eventsByBall.set(cut.ballId, events);
    }
    const insertedMove: FiveUp360 = { ...turn.fiveUp360!, launchStartBeat: start + shift, spinStartBeat: move.spinStartBeat + shift,
      spinEndBeat: move.spinEndBeat + shift, resumeBeat: firstReturnBeat + returnShift,
      windows: move.windows.map(w => ({ ...w, startBeat: w.startBeat + shift, endBeat: w.endBeat + shift })) };
    const schedule: Schedule = { ballCount: count, eventsByBall,
      events: [...eventsByBall.values()].flat().sort((a,b) => a.beat - b.beat || a.ballId - b.ballId),
      fiveUp360: insertedMove, turns: [...existingTurns, insertedMove], routineShift: returnShift };
    // Frame every throw before the depth lanes are chosen, so the new turn's throws
    // are separated against the flights that already share their frame.
    stampScheduleFacing(schedule);
    separateTransitionFlights(
      eventsByBall,
      adjustable,
      effectiveNow,
      move.resumeBeat + shift + count * 4,
      60 / tempo,
      // A hand's synchronous ups go up its own side one after another and pass each
      // other near the top, so their lanes are also cleared at the app's 95%.
      synchronousTemplate ? [...new Set([transitionCompetence, 0.95])] : transitionCompetence,
    );
    schedule.events = [...eventsByBall.values()].flat().sort((a,b) => a.beat - b.beat || a.ballId - b.ballId);
    for (const es of eventsByBall.values()) for (let i = 0; i < es.length - 1; i++) es[i].nextDepthOffset = es[i + 1].depthOffset ?? 0;
    return schedule;
  };

  // Take the first hand-back that leaves every hand free. If none is clean, keep the
  // one that shares a hand the least, so a turn still runs rather than refusing.
  let chosen: Schedule | undefined;
  let leastBlocked: { schedule: Schedule; blocked: number } | undefined;
  for (const plan of returnPlans) {
    const candidate = splice(plan);
    const candidateMove = candidate.fiveUp360!;
    const blocked = sharedHandBeats(candidate.eventsByBall, candidateMove.launchStartBeat, candidateMove.resumeBeat + count * 2);
    if (blocked === 0) { chosen = candidate; break; }
    if (leastBlocked === undefined || blocked < leastBlocked.blocked) leastBlocked = { schedule: candidate, blocked };
  }
  if (chosen !== undefined) return chosen;
  if (leastBlocked !== undefined) return leastBlocked.schedule;
  throw new Error("The turn cannot return cleanly to the next pattern.");
}

// Insert the same turn template into a cascade/fountain without changing any
// preceding flight. Ball IDs follow the receiving hand; template recovery is
// already the normal pattern, so no bridging or intermediate rounds exist.
function insertBaselineTurn(current: Schedule, template: Schedule, now: number, tempo: number): Schedule {
  const count = current.ballCount;
  const existingTurns = scheduledTurns(current);
  const transitionCompetence = current.events
    .find(event => event.beat >= now)?.competence ?? 1;

  // Find the first throw after `now` that matches the template launch hand.
  const move = template.fiveUp360!;
  const templateLaunchHand = template.events.find(e => e.beat === move.launchStartBeat)!.sourceHand;
  const candidates = [...current.eventsByBall.values()].flat()
    .filter(e => e.beat >= now && e.sourceHand === templateLaunchHand && Number.isFinite(e.catchBeat))
    .sort((a,b) => a.beat - b.beat);
  if (candidates.length === 0) throw new Error("Wait for the pattern to settle before turning.");
  const launch = candidates[0].beat;

  const shift = launch - move.launchStartBeat;

  const pending = [...current.eventsByBall.entries()].map(([ballId, es]) => ({ ballId, es, index: es.findIndex(e => e.beat >= launch - 1e-5 && Number.isFinite(e.catchBeat)) }));
  if (pending.some(c => c.index < 0)) throw new Error("Wait for the pattern to settle before turning.");
  const eventsByBall = new Map<number, ThrowEvent[]>();
  const adjustable = new Map<number, ThrowEvent[]>();

  pending.sort((a, b) => a.es[a.index].beat - b.es[b.index].beat);
  const templateTails = [...template.eventsByBall.values()]
    .map(original => original.filter(e => e.beat >= move.launchStartBeat).map(e => ({ ...e, beat: e.beat + shift, catchBeat: e.catchBeat + shift })))
    .sort((a, b) => a[0].beat - b[0].beat);

  // The template's set-up and recovery throws replace the prop's own material, so
  // the routine resumes where the template hands back. A hold is the prop staying
  // in hand and consumes no material, so the skip counts only real throws.
  const transitionFor = (tail: ThrowEvent[]): { transitionThrows: ThrowEvent[]; materialSkip: number } => {
    const transitionCount = tail.findIndex(e => e.beat >= move.resumeBeat + shift);
    const boundary = transitionCount < 0 ? tail.length : transitionCount;
    // A prop held through the turn comes straight back out on the template's
    // recovery throw. That throw is an extra one, not a replacement: the ball's own
    // material carries on where it left off, so holding two clubs never costs the
    // next line two of its catches.
    const heldThroughTurn = tail.slice(0, boundary).some(isHoldEvent);
    const transitionThrows = tail.slice(0, heldThroughTurn ? boundary + 1 : boundary);
    return { transitionThrows, materialSkip: transitionThrows.filter(event => !isHoldEvent(event)).length };
  };

  let routineShift = 0;
  if (pending[0].es[pending[0].index + 1] && templateTails[0][1]) {
     const { transitionThrows, materialSkip } = transitionFor(templateTails[0]);
     const firstPostTurn = templateTails[0][transitionThrows.length];
     const originalPostTurn = pending[0].es[pending[0].index + materialSkip];
     if (firstPostTurn && originalPostTurn) {
         routineShift = firstPostTurn.beat - originalPostTurn.beat;
     }
  }

  for (let i = 0; i < count; i++) {
    const tail = templateTails[i];
    const cut = pending[i];
    if (cut.es[cut.index].sourceHand !== tail[0].sourceHand) throw new Error("Wait for the normal pattern before starting this turn.");

    tail.forEach(e => {
      e.ballId = cut.ballId;
      e.depthOffset = 0;
      e.competence = transitionCompetence;
    });

    const { transitionThrows, materialSkip } = transitionFor(tail);

    const remainder = cut.es.slice(cut.index + materialSkip).map(e => ({
        ...e,
        beat: e.beat + routineShift,
        catchBeat: e.catchBeat + (Number.isFinite(e.catchBeat) ? routineShift : 0)
    }));

    // A set-up throw can leave the hand before the prop's own last throw has
    // landed, so hand that flight straight to the turn instead of letting the ball
    // freeze mid-air and jump: point the catch at the turn's first throw.
    const prefix = cut.es.slice(0, cut.index).map(e => ({ ...e }));
    const previous = prefix.at(-1);
    const firstTransition = transitionThrows[0];
    if (previous && firstTransition && previous.catchBeat > firstTransition.beat + 1e-6) {
      previous.catchBeat = firstTransition.beat;
      previous.destinationHand = firstTransition.sourceHand;
      if (previous.value === 2 && previous.sourceHand !== previous.destinationHand) previous.cross = true;
    }

    // The turn's last throw hands the prop back to the pattern's own material, so
    // its catch belongs on the beat the material resumes rather than wherever the
    // template's longer flight happened to land.
    const lastTransition = transitionThrows.at(-1);
    const firstRemainder = remainder[0];
    if (lastTransition && firstRemainder) {
      lastTransition.catchBeat = firstRemainder.beat;
      lastTransition.destinationHand = firstRemainder.sourceHand;
      if (lastTransition.value === 2 && lastTransition.sourceHand !== lastTransition.destinationHand) lastTransition.cross = true;
    }

    const events = [...prefix, ...transitionThrows, ...remainder];

    for (let j = 0; j < events.length - 1; j++) {
      const next = events[j + 1];
      Object.assign(events[j], { nextValue: next.value, nextCatchBeat: next.catchBeat,
        nextDestinationHand: next.destinationHand, nextCross: next.cross ?? false,
        nextOutside: next.outside ?? false,
        nextDepthOffset: next.depthOffset ?? 0, nextSynchronous: next.synchronous ?? false,
        nextCrossingPair: next.crossingPair === true });
    }
    eventsByBall.set(cut.ballId, events);
    adjustable.set(cut.ballId, tail.filter(e => e.beat < move.resumeBeat + shift));
  }
  const insertedMove: FiveUp360 = { ...move, launchStartBeat: launch, spinStartBeat: move.spinStartBeat + shift,
      spinEndBeat: move.spinEndBeat + shift, resumeBeat: move.resumeBeat + shift,
      windows: move.windows.map(w => ({ ...w, startBeat: w.startBeat + shift, endBeat: w.endBeat + shift })) };
  const schedule: Schedule = { ballCount: count, eventsByBall, events: [...eventsByBall.values()].flat().sort((a,b) => a.beat-b.beat),
    fiveUp360: insertedMove, turns: [...existingTurns, insertedMove], routineShift };
  // Frame every throw before the depth lanes are chosen, so the new turn's throws
  // are separated against the flights that already share their frame.
  stampScheduleFacing(schedule);
  separateTransitionFlights(
    eventsByBall,
    adjustable,
    now,
    move.resumeBeat + shift + count * 2,
    60 / tempo,
    transitionCompetence,
  );
  schedule.events = [...eventsByBall.values()].flat().sort((a,b) => a.beat-b.beat);
  for (const es of eventsByBall.values()) for (let i = 0; i < es.length - 1; i++) es[i].nextDepthOffset = es[i + 1].depthOffset ?? 0;
  return schedule;
}

// Choose shallow, constant flight planes for the transition. This moves only
// future tosses; existing flight paths and the resumed pattern stay intact.
export function separateTransitionFlights(
  all: Map<number, ThrowEvent[]>,
  adjustable: Map<number, ThrowEvent[]>,
  start: number,
  end: number,
  spb: number,
  competence: number | number[] = 1,
): void {
  // Lanes are checked at every competence asked for: a pair clear at perfect throws
  // can still clip at the app's 95%, and the other way round.
  const competences = Array.isArray(competence) ? competence : [competence];
  const ids = [...all.keys()];
  const candidates = [0, 0.074, -0.074, 0.148, -0.148, 0.222, -0.222, 0.296, -0.296];
  const initial = new Map([...adjustable].map(([id, es]) => [id, es.map(e => e.depthOffset ?? 0)]));
  const set = (id: number, lane: number) => adjustable.get(id)!.forEach((e, i) => { e.depthOffset = initial.get(id)![i] + lane; });
  if (ids.length >= 8) {
    // High-count collision graphs make exhaustive colouring needlessly
    // expensive. A unique physical lane per prop sweeps a massive visual arc, 
    // so we tightly pack into the core lanes instead.
    const coreLanes = [0, 0.074, -0.074, 0.148, -0.148];
    ids.forEach((id, index) => {
      set(id, coreLanes[index % coreLanes.length]);
    });
    return;
  }
  // Each ball's throws inside the window, picked out once: a lane only moves depthOffset.
  const windowed = new Map(ids.map(ball => [ball, all.get(ball)!.filter(e => e.catchBeat >= start && e.beat <= end)]));
  const compatible = new Map<string, boolean>();
  const choice: number[] = [];
  let checks = 0;
  const search = (index: number): boolean => {
    if (index === ids.length) return true;
    if (checks++ > 100000) return false;
    const id = ids[index];
    for (let lane = 0; lane < candidates.length; lane++) {
      set(id, candidates[lane]);
      let clear = true;
      for (let j = 0; j < index; j++) {
        const key = [index, lane, j, choice[j]].join(':');
        let safe = compatible.get(key);
        if (safe === undefined) {
          safe = competences.every(level => {
            const pair = new Map([id, ids[j]].map(ball => [ball, windowed.get(ball)!
              .map(e => ({ ...e, competence: level }))]));
            return !findFlightCollision({ ballCount: all.size, events: [], eventsByBall: pair }, start, end, spb, false);
          });
          compatible.set(key, safe);
        }
        if (!safe) { clear = false; break; }
      }
      if (clear) { choice[index] = lane; if (search(index + 1)) return true; }
    }
    return false;
  };
  if (!search(0)) {
    // Fallback: Tightly pack into the 5 core lanes to prevent freezing and wild deviations
    const coreLanes = [0, 0.074, -0.074, 0.148, -0.148];
    ids.forEach((id, index) => {
      set(id, coreLanes[index % coreLanes.length]);
    });
  }
}
