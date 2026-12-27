import type { ImportedClip } from "./importedMotion";

/**
 * Footsteps for catalogue patterns whose people move about. A clip only says where each body is
 * and which way it faces, so the steps are worked out from that: a foot is planted under where
 * its hip will be halfway through the time it bears weight, stays there while the body passes
 * over it, then swings to the next place. Everything is a function of time alone, so seeking,
 * looping and exporting all show the same steps.
 */

/** Where one foot is, in the clip's own coordinates, and which way it points. */
export type FootPlace = { x: number; y: number; z: number; yaw: number };
/** The feet at a moment, and how far the hips sink for the legs to reach them, in metres. */
export type Footing = { left: FootPlace; right: FootPlace; drop: number };

/** The part of a step cycle a foot stays on the ground; it swings for the rest. */
const STANCE = 0.55;
/** Metres walked, and radians turned, in one cycle (a step with each foot). */
const CYCLE_METRES = 0.8;
const CYCLE_RADIANS = 1.6;
/** Slowest and fastest cycles a second: an unhurried step and a run. */
const SLOWEST = 1;
const FASTEST = 2.8;
/** Turning faster than this is a spin on the spot, whose feet turn with the body. */
const SPIN = 7;
/** Seconds either side that the pace is averaged over, so the feet do not change pace in a jolt. */
const PACE_WINDOW = 0.2;
/** The foot's place under a standing body, as the rig stands: out to its side and back a little. */
const FOOT_SIDE = 0.1625;
const FOOT_BACK = -0.025;
/** How far apart, front to back, the feet track when walking sideways, so one passes the other. */
const CROSSOVER = 0.14;
const LIFT = 0.07;
/** The rig's hip height, ankle height, hip width and longest leg. */
const HIP = { height: 0.81, side: 0.13, back: -0.06 };
const ANKLE = 0.12;
const LEG = 0.715;
const DEEPEST_DROP = 0.14;
/** How high the feet are of someone standing on another's shoulders. */
const SHOULDERS = 1.45;

const GRID = 120;
const mod = (a: number, n: number) => ((a % n) + n) % n;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * Whether someone is carried throughout: there is always somebody under them, near enough and at
 * the right height for them to be standing on that person's shoulders.
 */
function isCarried(clip: ImportedClip, juggler: number): boolean {
  const own = clip.jugglers[juggler];
  return clip.times.every((_, s) => clip.jugglers.some(other => {
    const below = own[4 * s + 1] - other[4 * s + 1];
    return below > SHOULDERS - 0.15 && below < SHOULDERS + 0.15 &&
      Math.hypot(own[4 * s] - other[4 * s], own[4 * s + 2] - other[4 * s + 2]) < 0.75;
  }));
}

/**
 * The steps of one of a clip's people, or undefined for someone who needs none: standing still,
 * off the ground, carried on someone's shoulders, spinning on the spot, or jumping from place to
 * place when the loop repeats.
 */
export function planFootsteps(clip: ImportedClip, juggler: number): ((seconds: number) => Footing) | undefined {
  const track = clip.jugglers[juggler], { times, duration } = clip, last = times.length - 1;
  const count = Math.max(8, Math.round(duration * GRID)), step = duration / count;
  // The body on an even grid over one loop, its turning counted on past a full circle.
  const xs: number[] = [], zs: number[] = [], yaws: number[] = [];
  let low = Infinity, high = -Infinity;
  for (let i = 1; i < track.length; i += 4) { low = Math.min(low, track[i]); high = Math.max(high, track[i]); }
  if (high - low > 0.02 || isCarried(clip, juggler)) return undefined;
  for (let i = 0, s = 0; i <= count; i++) {
    const time = i * step;
    while (s < last - 1 && times[s + 1] <= time) s++;
    const part = clamp((time - times[s]) / (times[s + 1] - times[s]), 0, 1), a = 4 * s, b = a + 4;
    const turn = Math.atan2(Math.sin(track[b + 3] - track[a + 3]), Math.cos(track[b + 3] - track[a + 3]));
    const yaw = track[a + 3] + turn * part;
    xs.push(track[a] + (track[b] - track[a]) * part);
    zs.push(track[a + 2] + (track[b + 2] - track[a + 2]) * part);
    yaws.push(i === 0 ? yaw : yaws[i - 1] + Math.atan2(Math.sin(yaw - yaws[i - 1]), Math.cos(yaw - yaws[i - 1])));
  }
  const wind = yaws[count] - yaws[0], turns = Math.round(wind / (2 * Math.PI));
  if (Math.hypot(xs[count] - xs[0], zs[count] - zs[0]) > 0.02 || Math.abs(wind - turns * 2 * Math.PI) > 0.02) return undefined;

  // How fast the body goes and turns, averaged over a moment.
  const span = Math.min(Math.round(PACE_WINDOW / step), Math.floor(count / 2) - 1) || 1;
  const at = (i: number) => {
    const k = mod(i, count);
    return { x: xs[k], z: zs[k], yaw: yaws[k] + Math.floor(i / count) * wind };
  };
  const paces = Array.from({ length: count }, (_, i) => {
    let metres = 0, radians = 0;
    for (let k = i - span; k < i + span; k++) {
      const a = at(k), b = at(k + 1);
      metres += Math.hypot(b.x - a.x, b.z - a.z); radians += Math.abs(b.yaw - a.yaw);
    }
    return { speed: metres / (2 * span * step), turning: radians / (2 * span * step) };
  });
  if (!paces.some(p => p.speed > 0.05 || p.turning > 0.1) || paces.some(p => p.turning > SPIN)) return undefined;

  // Cycles gone by at each grid time: quicker steps for a quicker walk, a whole number a loop.
  const cycles = [0];
  for (const { speed, turning } of paces) {
    cycles.push(cycles[cycles.length - 1] + step * clamp(Math.max(speed / CYCLE_METRES, turning / CYCLE_RADIANS), SLOWEST, FASTEST));
  }
  const loopCycles = Math.max(1, Math.round(cycles[count])), stretch = loopCycles / cycles[count];
  for (let i = 0; i <= count; i++) cycles[i] *= stretch;
  // People who move alike would otherwise march in step.
  const start = (juggler * 0.382) % 1;

  /** Where a foot is planted for the cycle, under the middle of its time on the ground. */
  const plant = (cycle: number, side: -1 | 1) => {
    const middle = cycle + (side < 0 ? 0 : 0.5) + STANCE / 2 - start;
    const loop = Math.floor(middle / loopCycles), within = middle - loop * loopCycles;
    let lo = 0, hi = count;
    while (hi - lo > 1) { const m = (lo + hi) >>> 1; if (cycles[m] <= within) lo = m; else hi = m; }
    const part = (within - cycles[lo]) / (cycles[hi] - cycles[lo]), i = lo + loop * count;
    const a = at(i), b = at(i + 1);
    const yaw = a.yaw + (b.yaw - a.yaw) * part, cos = Math.cos(yaw), sin = Math.sin(yaw);
    const ahead = at(i + span), behind = at(i - span);
    const sideways = ((ahead.x - behind.x) * cos - (ahead.z - behind.z) * sin) / (2 * span * step);
    const x = side * FOOT_SIDE, z = FOOT_BACK - side * CROSSOVER * clamp(Math.abs(sideways), 0, 1);
    return { x: a.x + (b.x - a.x) * part + x * cos + z * sin, z: a.z + (b.z - a.z) * part - x * sin + z * cos, yaw };
  };
  const plants = ([-1, 1] as const).map(side => Array.from({ length: loopCycles + 1 }, (_, k) => plant(k, side)));

  const foot = (phase: number, side: -1 | 1): FootPlace => {
    const own = phase + start - (side < 0 ? 0 : 0.5), cycle = Math.floor(own), loop = Math.floor(cycle / loopCycles);
    const from = plants[side < 0 ? 0 : 1][cycle - loop * loopCycles], to = plants[side < 0 ? 0 : 1][cycle - loop * loopCycles + 1];
    const swing = clamp((own - cycle - STANCE) / (1 - STANCE), 0, 1), eased = swing ** 3 * (10 - 15 * swing + 6 * swing ** 2);
    // A foot with nowhere to go stays on the ground.
    const going = clamp((Math.hypot(to.x - from.x, to.z - from.z) + 0.15 * Math.abs(to.yaw - from.yaw)) / 0.15, 0, 1);
    return {
      x: from.x + (to.x - from.x) * eased, z: from.z + (to.z - from.z) * eased,
      y: low + Math.sin(Math.PI * swing) ** 2 * LIFT * going,
      yaw: from.yaw + (to.yaw - from.yaw) * eased + loop * wind,
    };
  };

  return seconds => {
    const grid = mod(seconds, duration) / step, i = Math.min(count - 1, Math.floor(grid)), part = grid - i;
    const phase = cycles[i] + (cycles[i + 1] - cycles[i]) * part;
    const left = foot(phase, 1), right = foot(phase, -1);
    const a = at(i), b = at(i + 1), yaw = a.yaw + (b.yaw - a.yaw) * part, cos = Math.cos(yaw), sin = Math.sin(yaw);
    const x = a.x + (b.x - a.x) * part, z = a.z + (b.z - a.z) * part;
    let drop = 0;
    for (const [place, side] of [[left, 1], [right, -1]] as const) {
      const hipX = x + side * HIP.side * cos + HIP.back * sin, hipZ = z - side * HIP.side * sin + HIP.back * cos;
      const across = Math.min(Math.hypot(place.x - hipX, place.z - hipZ), LEG);
      drop = Math.max(drop, HIP.height - (place.y - low + ANKLE + Math.sqrt(LEG ** 2 - across ** 2)));
    }
    return { left, right, drop: Math.min(drop, DEEPEST_DROP) };
  };
}
