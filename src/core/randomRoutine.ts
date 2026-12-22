import { presetGroups } from "./presets";

const PLACES = ["lawn", "park", "squash court", "gym", "conference room", "beach", "rooftop", "studio"];
const PROPS = ["club", "ball", "ring"];
/** Mostly the numbers people juggle; the big ones now and then. */
const COUNTS = [3, 3, 4, 4, 5, 5, 5, 6, 7];
const CAMERAS = ["front", "three-quarter", "side", "wide", "orbit", "low front", "three-quarter left", "three-quarter right"];
/** Looks that suit each number. An even count goes back to the same hand, so it keeps to normal throws. */
const LOOKS: Record<number, string[]> = {
  3: ["backcrosses", "overhead throws", "mills mess", "shower", "half shower"],
  5: ["backcrosses", "overhead throws", "half shower"],
  7: ["half shower"],
};

const asyncPresets = presetGroups.flatMap(group => group.patterns).filter(pattern => /^[0-9a-z]+$/.test(pattern));
/** A pattern's throws average out to its number of props. */
const propCount = (pattern: string) => [...pattern].reduce((sum, value) => sum + parseInt(value, 36), 0) / pattern.length;
const patternsFor = (count: number) => asyncPresets.filter(pattern => pattern.length > 1 && propCount(pattern) === count);

/** A short routine made up on the spot: a place, a prop, a few patterns, a turn and camera changes. */
export function randomRoutineScript(random: () => number = Math.random): string {
  const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)];
  const count = pick(COUNTS);
  const tricks = patternsFor(count);
  const first = pick(tricks);
  const others = tricks.filter(pattern => pattern !== first);
  const camera = pick(CAMERAS);
  const lines = [pick(PLACES), pick(PROPS), `camera ${camera}`, String(count), first];
  const look = LOOKS[count];
  if (look && random() < 0.7) lines.push(pick(look));
  // Back to the plain pattern before the turn, so it is thrown the ordinary way.
  lines.push("normal", `camera ${pick(CAMERAS.filter(name => name !== camera))}`, "360");
  lines.push(others.length > 0 ? pick(others) : first, "normal", "stop");
  return lines.join("\n");
}
