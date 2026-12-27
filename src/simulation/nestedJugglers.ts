import { importedPropSettings, type ImportedCatalogue, type ImportedClip } from "./importedMotion";

/** "Juggler Juggling Jugglers Juggling Jugglers" in Dave's Remastered Collection, listed as V1. */
export const JUGGLING_JUGGLERS_ID = "c81874ed213e5dcd";
/** Its id when it was plain "Juggling Jugglers". Links to that still open it. */
export const OLD_JUGGLING_JUGGLERS_ID = "ee0df542dad3eaef";
/** The same, thrown in ordinary cascades. */
export const JUGGLING_JUGGLERS_V2_ID = "e4bd48811b5463ee";
/** One more layer of jugglers than those two. */
export const DEEPER_V1_ID = "3199f674be009b22";
export const DEEPER_V2_ID = "2546238016e8a6a6";
/** Juggling Lab's own "Juggling Jugglers", which stays as it is: five thrown jugglers with four balls each. */
export const ORIGINAL_JUGGLERS_ID = "9c1ae5e48280bedd";
/** That pattern with each ball a small juggler. */
export const ORIGINAL_NESTED_ID = "ed192fdc7ade67aa";

/**
 * The patterns made here from another pattern's clip, so the baked catalogue does not have them. Their
 * names are long, so each starts with a tag that fits the list: how many jugglers are in the last layer,
 * and which version. Everyone throws 3, so 3² is 3 jugglers who throw 9, and 3³ goes on to 27. It also
 * lists those from the fewest jugglers to the most.
 */
const NAME = "Juggler Juggling Jugglers Juggling Jugglers";
const ADDED_PATTERNS = [
  { id: JUGGLING_JUGGLERS_V2_ID, from: JUGGLING_JUGGLERS_ID, name: `[3² V2] ${NAME} V2` },
  { id: DEEPER_V1_ID, from: JUGGLING_JUGGLERS_ID, name: `[3³ V1] ${NAME} Juggling Jugglers V1` },
  { id: DEEPER_V2_ID, from: JUGGLING_JUGGLERS_ID, name: `[3³ V2] ${NAME} Juggling Jugglers V2` },
  { id: ORIGINAL_NESTED_ID, from: ORIGINAL_JUGGLERS_ID, name: "[5×4] Juggling Jugglers Juggling Jugglers" },
];
/**
 * Patterns whose balls are each a small juggler with three balls of their own, `scale` times the size of
 * the people throwing them. They come from Assembly Line, Waterfall, Standard Mills Mess, Hot Potato and
 * Pyramid Scheme, and unlike those above, whoever is thrown may go from one person to another.
 */
export const THROWN_PEOPLE = [
  { id: "b8fa823c8459140e", from: "1095397d8b08f5f3", name: "Human Resources", scale: 0.17 },
  { id: "a0eb4fedefc04915", from: "782c0daa968d8036", name: "It's Raining Men", scale: 0.17 },
  { id: "0cc8e0b995472afa", from: "1d963b628b1238da", name: "Mills Mess of People", scale: 0.26 },
  { id: "6e5ea32f20e29b87", from: "3a977c0afc673552", name: "Passing the Buck", scale: 0.34 },
  { id: "adc1a755df3452cb", from: "69555934d32c71b7", name: "Pyramid Scheme: Phase Two", scale: 0.18 },
] as const;
/** Adds them to the catalogue, in Dave's Remastered Collection, and lists the first one as V1. */
export function addNestedPatterns(catalogue: ImportedCatalogue): void {
  const own = catalogue.entries.find(entry => entry.id === JUGGLING_JUGGLERS_ID);
  if (!own) return;
  for (const { id, from, name } of [...ADDED_PATTERNS, ...THROWN_PEOPLE]) {
    const source = catalogue.entries.find(entry => entry.id === from);
    if (source) catalogue.entries.push({ ...source, id, name, collection: own.collection });
  }
  own.name = `[3² V1] ${NAME} V1`;
}
/** Whose clip a pattern plays: its own, unless it is one of those. */
export const clipFor = (id: string): string => [...ADDED_PATTERNS, ...THROWN_PEOPLE].find(pattern => pattern.id === id)?.from ?? id;

/** Gives a clip the smaller jugglers its pattern has, if any. Juggling Lab cannot resize a juggler. */
export function addNestedJugglers(clip: ImportedClip): ImportedClip {
  switch (clip.id) {
    case JUGGLING_JUGGLERS_ID: return holdFeet(replaceBalls(clip, [{ scale: 0.25, height: 0.8, late: 1.4, stagger: 93 }]));
    // A few of the smallest brush for a moment here.
    case DEEPER_V1_ID: return holdFeet(replaceBalls(clip, [
      { scale: 0.25, height: 1, late: 1.4, stagger: 106 }, { scale: 0.08, height: 1, late: 1.8, stagger: 220 },
    ]));
    case JUGGLING_JUGGLERS_V2_ID: return holdFeet(cascadeOfCascades(clip, THROWN, FIRST_BALLS));
    case DEEPER_V2_ID: return holdFeet(cascadeOfCascades(clip, [...THROWN, TINY], DEEPER_BALLS));
    // Its paths cross too closely for small jugglers to clear, so a few brush for a moment.
    case ORIGINAL_NESTED_ID: return replaceBalls(clip, [{ scale: 0.1, stagger: 0 }]);
    default: {
      const people = THROWN_PEOPLE.find(pattern => pattern.id === clip.id);
      return people ? throwPeople(clip, people.scale) : clip;
    }
  }
}

/** At true scale a small juggler's ball is a few pixels wide, so it is drawn this much bigger. */
const BALL_OVERSIZE = 1.6;
/** From the middle of a held ball down to the palm (metres), where a held juggler's feet go. */
const BALL_TO_PALM = 0.05;
const resizeBall = (mod: string, scale: number) =>
  mod.replace(/diam=([\d.]+)/, (_, diameter) => `diam=${Number(diameter) * scale * BALL_OVERSIZE}`);

/**
 * Lays the palms of the performer at the very bottom against the toes of the one on his shoulders. The
 * clip holds his hands in the air, 15 cm in front of them.
 */
function holdFeet(clip: ImportedClip): ImportedClip {
  const supporter = 1, back = 0.0117;
  const jugglers = [...clip.jugglers], hands = [...clip.hands];
  jugglers[supporter] = jugglers[supporter].map((value, i) => i % 4 === 2 ? value - back : value);
  for (const side of [0, 1]) {
    const moved = [side ? -0.015 : 0.015, 0.055, -0.12 - back];
    hands[supporter * 2 + side] = hands[supporter * 2 + side].map((value, i) => value + moved[i % 3]);
  }
  return { ...clip, jugglers, hands, nested: { ...clip.nested!, supporter } };
}

/**
 * Where a ball of the baked clip goes, with every throw made the same even arc. The baked throws
 * are uneven and low, because the juggler making them is rising and falling at the time, so each
 * arc here is drawn from hand to hand as that juggler sees it.
 */
function evenThrows(ball: ImportedClip["props"][number], thrower: readonly number[], height: number, late: number): number[] {
  const period = ball.owners.length - 1; // The last sample is the first of the next loop.
  const wrap = (i: number) => ((i % period) + period) % period;
  const held = (i: number) => ball.owners[wrap(i)] >= 0;
  /** The ball's place on one axis, from the thrower's feet. */
  const seen = (i: number, axis: number) => ball.positions[wrap(i) * 3 + axis] - thrower[wrap(i) * 4 + axis];
  return ball.owners.flatMap((_, i) => {
    if (held(i)) return ball.positions.slice(i * 3, i * 3 + 3);
    let before = 1, after = 1;
    while (!held(i - before)) before += 1;
    while (!held(i + after)) after += 1;
    const flight = before / (before + after);
    const across = flight ** late;
    const between = (axis: number, share: number) =>
      thrower[i * 4 + axis] + seen(i - before, axis) * (1 - share) + seen(i + after, axis) * share;
    return [between(0, across), between(1, flight) + 4 * height * flight * (1 - flight), between(2, flight)];
  });
}

/** A layer of small jugglers who take the place of the balls in a clip. */
interface SmallJugglers {
  /** Their size, where the clip's own jugglers are 1. */
  scale: number;
  /**
   * How high they are thrown, in metres for a full-size thrower and less for a small one: enough to
   * pass over the head of the one coming down. Left out, they follow the clip's own throws.
   */
  height?: number;
  /**
   * How late in a throw they move across: 1 is steady all the way, more goes up steeper first. It
   * puts the crossing where one is near its highest and the other is landing.
   */
  late?: number;
  /** How far each runs behind the last, in samples, so they do not all throw at once. Some values let their hands and balls touch. */
  stagger: number;
}

/**
 * Replaces every ball with a small juggler standing on the palm that holds it, and that juggler's
 * balls with smaller ones in turn if there is another layer. Everyone added repeats the movement of
 * one of the clip's jugglers, at their own size, and the last layer juggle the balls.
 *
 * Expects what those clips have: evenly spaced samples, balls that stay with one juggler and end each
 * loop on their own path, and jugglers with balls who face forward throughout.
 */
function replaceBalls(clip: ImportedClip, layers: SmallJugglers[]): ImportedClip {
  const period = clip.times.length - 1;
  const jugglers = [...clip.jugglers], hands = [...clip.hands], scales = clip.jugglers.map(() => 1);
  const throwerOf = (ball: ImportedClip["props"][number]) => Math.max(...ball.owners) >> 1;

  /** Someone who moves like the clip's juggler `model`, `shift` samples ahead. */
  type Mover = { index: number; model: number; shift: number };
  const source = ({ shift }: Mover, i: number) => (i + shift) % period;
  /** A track of the model's, resized around the mover's own feet. */
  const resize = (mover: Mover, track: readonly number[]) => clip.times.flatMap((_, i) => [0, 1, 2].map(axis =>
    jugglers[mover.index][i * 4 + axis] + scales[mover.index] *
      (track[source(mover, i) * 3 + axis] - clip.jugglers[mover.model][source(mover, i) * 4 + axis])));

  /** Everything the last layer holds, and who throws it: the clip's balls, to begin with. */
  let held = clip.props.map(ball => ({ ball, thrower: { index: throwerOf(ball), model: throwerOf(ball), shift: 0 } as Mover }));
  for (const { scale, height, late = 1, stagger } of layers) {
    const added = held.map(({ ball, thrower }, position): Mover => {
      const { model } = thrower, index = jugglers.length;
      const feet = resize(thrower, height ? evenThrows(ball, clip.jugglers[model], height, late) : ball.positions);
      jugglers.push(clip.times.flatMap((_, i) => [feet[i * 3], feet[i * 3 + 1] - BALL_TO_PALM * scales[thrower.index], feet[i * 3 + 2], 0]));
      scales.push(scale);
      const mover = { index, model, shift: thrower.shift + position * stagger };
      hands.push(resize(mover, clip.hands[model * 2]), resize(mover, clip.hands[model * 2 + 1]));
      return mover;
    });
    held = added.flatMap(thrower => clip.props.filter(ball => throwerOf(ball) === thrower.model).map(ball => ({ ball, thrower })));
  }

  const props = held.map(({ ball, thrower }) => ({
    type: "ball", mod: resizeBall(ball.mod!, scales[thrower.index]), positions: resize(thrower, ball.positions),
    owners: ball.owners.map((_, i) => {
      const owner = ball.owners[source(thrower, i)];
      return owner < 0 ? -1 : thrower.index * 2 + owner % 2;
    }),
  }));
  return { ...clip, jugglers, hands, props, nextPaths: props.map((_, i) => i), nested: { first: clip.jugglers.length, scales } };
}

/** An ordinary three-object cascade: thrown from the inside, caught outside, and falling freely between. */
interface Cascade {
  /** Seconds from one throw of an object to its next, from the other hand. The loop is a whole number of pairs of these. */
  cycle: number;
  /** Seconds of that in the air, which also settles how high it goes. */
  flight: number;
  /** Lengths are in metres for a full-size thrower: how far out it is thrown and caught. */
  throwAt: number;
  catchAt: number;
  /** How far the hand dips between the catch and the throw. */
  dip: number;
  /**
   * How far a throw bulges forwards, from the +x hand and from the other. While their thrower is in the
   * air too, objects cross level with the hands, and without this they would go through each other.
   */
  bulge?: [number, number];
  /** Where in the cycle each juggler of the layer is, in seconds. */
  start: (juggler: number) => number;
}
/** Where the hands work, from the feet: at elbow height, in front of the body. */
const HANDS_AT = { up: 1.1, forward: 0.4 };
const GRAVITY = 9.8;

const smooth = (u: number) => u * u * (3 - 2 * u);
const modulo = (value: number, size: number) => ((value % size) + size) % size;

/** Where a hand is, and how far out: `side` is 1 for the hand at +x and -1 for the other. */
function cascadeHand({ cycle, flight, throwAt, catchAt, dip }: Cascade, side: number, time: number): [number, number] {
  const carry = cycle - flight, empty = cycle * 2 / 3 - carry;
  // Each hand throws every two thirds of a cycle, and the two take turns.
  const since = modulo(time - (side > 0 ? 0 : cycle), cycle * 2 / 3);
  // The empty hand goes back over the top, so it never changes speed suddenly.
  if (since < empty) {
    const u = since / empty;
    return [side * (throwAt + (catchAt - throwAt) * smooth(u)), dip * empty / carry * Math.sin(Math.PI * u)];
  }
  const u = (since - empty) / carry;
  return [side * (catchAt + (throwAt - catchAt) * smooth(u)), -dip * Math.sin(Math.PI * u)];
}

/** Where something is at any time, over and over. */
type Path = (time: number) => [number, number, number];

/** The hands and the three objects of someone `scale` the size of a full-size juggler, whose feet follow `feet`. */
function juggle(cascade: Cascade, feet: Path, scale: number, start: number) {
  const { cycle, flight, bulge = [0, 0] } = cascade;
  const handAt = (side: number): Path => time => {
    const [x, y, z] = feet(time), [out, up] = cascadeHand(cascade, side, time + start);
    return [x + scale * out, y + scale * (HANDS_AT.up + up), z + scale * HANDS_AT.forward];
  };
  const objects = [0, 1, 2].map(which => {
    /** How long ago it was last thrown, and from which side: first from +x. */
    const thrown = (time: number) => {
      const since = modulo(time + start + which * cycle * 2 / 3, cycle * 2);
      return { since: since % cycle, from: since < cycle ? 1 : -1 };
    };
    const path: Path = time => {
      const { since, from } = thrown(time);
      if (since >= flight) return handAt(-from)(time);
      // It falls freely from the hand that threw it to the hand that catches it, whatever its thrower does meanwhile.
      const a = handAt(from)(time - since), b = handAt(-from)(time - since + flight), u = since / flight;
      return [
        a[0] + (b[0] - a[0]) * u,
        a[1] + (b[1] - a[1]) * u + GRAVITY / 2 * since * (flight - since),
        a[2] + (b[2] - a[2]) * u + scale * bulge[from > 0 ? 0 : 1] * Math.sin(Math.PI * u),
      ];
    };
    /** The side of the hand holding it, or 0 in the air. */
    const heldBy = (time: number) => {
      const { since, from } = thrown(time);
      return since >= flight ? -from : 0;
    };
    return { path, heldBy };
  });
  return { hands: [handAt(1), handAt(-1)], objects };
}

/** A layer of jugglers who are thrown: `scale` is their size, and `hold` is where they are held, from their feet at full size. */
interface Layer extends Cascade { scale: number; hold: [number, number, number] }
/** Where a full-size juggler is held: by the thighs. A smaller one stands on the palm. */
const THIGHS: Layer["hold"] = [0, 0.5, -0.1], FEET: Layer["hold"] = [0, 0, 0];

const LOOP_SECONDS = 6.75;
/**
 * Three full-size jugglers and nine smaller ones. All nine go round the same loop, evenly spaced, and
 * at these times they stay clear of everyone but their own thrower. Many others let them touch.
 */
const THROWN: Layer[] = [
  { scale: 1, hold: THIGHS, cycle: 3.375, flight: 1.7557, throwAt: 0.1561, catchAt: 0.9146, dip: 0.2, start: () => 0 },
  { scale: 0.34, hold: FEET, cycle: 3.375, flight: 1.5132, throwAt: 0.1005, catchAt: 0.3514, dip: 0.12, start: () => 2.7059 },
];
/** Their start times move one along from group to group, because the groups follow each other round. */
const TINY: Layer = {
  scale: 0.08, hold: FEET, cycle: 1.125, flight: 0.6649, throwAt: 0.2631, catchAt: 0.3631, dip: 0.08, bulge: [0.1885, -0.13],
  start: j => [1.1308, 0.8101, 1.88][(j + 2 * Math.floor(j / 3)) % 3],
};
const FIRST_BALLS: Cascade = { cycle: 1.125, flight: 0.5, throwAt: 0.12, catchAt: 0.32, dip: 0.08, bulge: [0.1, -0.1], start: j => j * 0.4 };
/** Someone 14 cm tall has to juggle fast. */
const DEEPER_BALLS: Cascade = { cycle: 0.5625, flight: 0.3, throwAt: 0.12, catchAt: 0.32, dip: 0.08, bulge: [0.1, -0.1], start: () => 0 };

/**
 * The bottom juggler throws the three jugglers of the first layer, who throw three of the next each,
 * and so on to the last layer, who juggle balls. Only the two at the bottom come from the clip:
 * everyone else's movement is worked out here, as cascades under real gravity.
 */
function cascadeOfCascades(clip: ImportedClip, layers: Layer[], balls: Cascade): ImportedClip {
  const samples = Math.round(LOOP_SECONDS * (clip.times.length - 1) / clip.duration);
  const times = Array.from({ length: samples + 1 }, (_, i) => i / samples * LOOP_SECONDS);
  const sampled = (path: Path) => times.flatMap(path);
  /** The two at the bottom stand still, so their tracks are one sample for the whole loop. */
  const still = (track: readonly number[], stride: number) => times.flatMap(() => track.slice(0, stride));
  const jugglers = clip.jugglers.slice(0, 2).map(track => still(track, 4));
  const hands = clip.hands.slice(0, 4).map(track => still(track, 3));
  const scales = [1, 1], props: ImportedClip["props"] = [];

  const [x, y, z] = clip.jugglers[0];
  let throwers = [{ index: 0, feet: (() => [x, y, z]) as Path }];
  for (const cascade of [...layers, balls]) {
    const added: typeof throwers = [];
    throwers.forEach(({ index, feet }, position) => {
      const { hands: [left, right], objects } = juggle(cascade, feet, scales[index], cascade.start(position));
      hands[index * 2] = sampled(left);
      hands[index * 2 + 1] = sampled(right);
      for (const { path, heldBy } of objects) {
        if (!("scale" in cascade)) {
          // Balls in the colour of the full-size juggler they started from.
          const mod = resizeBall(clip.props[Math.floor(position * 3 / throwers.length)].mod!, scales[index]);
          const owners = times.map(time => { const side = heldBy(time); return side ? index * 2 + (side > 0 ? 0 : 1) : -1; });
          props.push({ type: "ball", mod, positions: sampled(path), owners });
          continue;
        }
        const { scale, hold } = cascade as Layer;
        // Standing on a palm, their feet are where the bottom of a ball would be.
        const down = scale * hold[1] + (hold[1] ? 0 : BALL_TO_PALM * scales[index]);
        const own: Path = time => { const at = path(time); return [at[0] - scale * hold[0], at[1] - down, at[2] - scale * hold[2]]; };
        added.push({ index: jugglers.length, feet: own });
        jugglers.push(times.flatMap(time => [...own(time), 0]));
        scales.push(scale);
      }
    });
    throwers = added;
  }
  return { ...clip, duration: LOOP_SECONDS, times, jugglers, hands, props, nextPaths: props.map((_, i) => i), nested: { first: 5, scales } };
}

/** How someone small who is being thrown about juggles; the cycle is a little shorter or longer to fit the loop. */
const CARRIED_BALLS = { cycle: 0.9, inTheAir: 0.46, throwAt: 0.12, catchAt: 0.32, dip: 0.08, bulge: [0.1, -0.1] as [number, number] };

/**
 * Puts a small juggler in place of every ball, standing where the bottom of the ball was, with three
 * balls of their own. A ball of a passing pattern ends the loop where another one starts it, so each
 * small juggler takes over from another there, in the same pose and with the same balls.
 */
function throwPeople(clip: ImportedClip, scale: number): ImportedClip {
  const { times, duration, nextPaths } = clip, last = times.length - 1;
  const previous: number[] = [];
  nextPaths.forEach((next, path) => { previous[next] = path; });
  const feet = clip.props.map((prop, index) => {
    const down = importedPropSettings(prop, index).radius;
    return (time: number): [number, number, number] => {
      // Before the loop starts they were on the path that leads into this one, and after it on the next.
      let path = index, within = time;
      while (within < 0) { path = previous[path]; within += duration; }
      while (within > duration) { path = nextPaths[path]; within -= duration; }
      let low = 0, high = last;
      while (high - low > 1) { const middle = (low + high) >>> 1; if (times[middle] <= within) low = middle; else high = middle; }
      const part = (within - times[low]) / (times[high] - times[low]), { positions } = clip.props[path];
      const between = (axis: number) => positions[low * 3 + axis] + (positions[high * 3 + axis] - positions[low * 3 + axis]) * part;
      return [between(0), between(1) - down, between(2)];
    };
  });

  /** When each starts, and how fast they juggle, so that their hands match whoever they take over from. */
  const starts: number[] = [], cycles: number[] = [];
  for (let first = 0; first < clip.props.length; first++) {
    if (starts[first] !== undefined) continue;
    const chain = [first];
    while (nextPaths[chain[chain.length - 1]] !== first) chain.push(nextPaths[chain[chain.length - 1]]);
    // The hands and all three balls are back where they were after two cycles.
    const round = chain.length * duration, cycle = round / Math.max(1, Math.round(round / (2 * CARRIED_BALLS.cycle))) / 2;
    chain.forEach((path, turn) => { starts[path] = first * 0.37 + turn * duration; cycles[path] = cycle; });
  }

  const jugglers = [...clip.jugglers], hands = [...clip.hands], scales = clip.jugglers.map(() => 1), props: ImportedClip["props"] = [];
  clip.props.forEach((prop, path) => {
    const index = jugglers.length, cycle = cycles[path];
    const cascade: Cascade = { ...CARRIED_BALLS, cycle, flight: cycle * CARRIED_BALLS.inTheAir, start: () => 0 };
    const { hands: [left, right], objects } = juggle(cascade, feet[path], scale, starts[path]);
    jugglers.push(times.flatMap(time => [...feet[path](time), 0]));
    hands.push(times.flatMap(left), times.flatMap(right));
    scales.push(scale);
    const mod = `diam=${10 * scale * BALL_OVERSIZE};color=${prop.mod?.match(/color=([^;]+)/)?.[1] ?? "red"}`;
    for (const object of objects) props.push({
      type: "ball", mod, positions: times.flatMap(object.path),
      owners: times.map(time => { const side = object.heldBy(time); return side ? index * 2 + (side > 0 ? 0 : 1) : -1; }),
    });
  });
  return {
    ...clip, jugglers, hands, props, nested: { first: clip.jugglers.length, scales },
    nextPaths: props.map((_, i) => nextPaths[Math.floor(i / 3)] * 3 + i % 3),
  };
}
