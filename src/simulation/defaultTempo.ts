import type { ParsedSiteswap, ThrowStyle } from "../core/types";
import { minimalAsyncPeriod, patternSlots } from "../core/throwOverrides";
import { currentPropType, effectiveDwellBeats } from "./trajectory";
import { EARTH_GRAVITY_METRES_PER_SECOND_SQUARED } from "./physicalModel";

/**
 * A backcross throw is loftier than a standard one, so club backcrosses need a
 * slightly slower tempo to keep the same catch timing. Calibrated so five club
 * backcrosses default to 155 BPM against 180 BPM for the standard cascade.
 */
const BACKCROSS_CLUB_TEMPO_SCALE = 155 / 180;
/**
 * Club Alberts run a little slower than the standard cascade, but not as slow as backcrosses:
 * at the backcross tempo the club climbed far over the juggler's head, where in the reference
 * footage it rises close behind the back and passes about head height.
 */
const ALBERT_CLUB_TEMPO_SCALE = 0.95;

export function defaultTempoForPatternLevel(level: number): number {
  const tempo =
    level <= 5
      ? 130 + (level - 3) * 45
      : 220 + (level - 5) * 20;
  return Math.round(Math.min(Math.max(tempo, 40), 360));
}

const CALIBRATED_PATTERN_TEMPOS = new Map<string, number>([
  ["3", 130],
  ["5", 220],
  ["7", 260],
  ["9", 300],
  ["144", 200],
  ["456", 175],
]);

const CALIBRATED_CLUB_TEMPOS = new Map<string, number>([
  ["3", 120],
  ["5", 180],
  ["7", 230],
  ["456", 175],
  ["4466", 190],
  ["6688", 210],
  ["19753", 220],
  ["15", 210],
  ["17", 210],
  ["19", 240],
]);

export type CustomPatternSettings = {
  tempo?: number;
  patternScale?: string;
  crossingSpacing?: string;
  dwellAdjustment?: string;
  releaseWidth?: string;
  catchWidth?: string;
  outsideColumnWidth?: string;
};

const CUSTOM_SETTINGS = new Map<string, CustomPatternSettings>();

export function saveCustomSettings(canonical: string, settings: CustomPatternSettings): void {
  CUSTOM_SETTINGS.set(canonical, settings);
}

export function getCustomSettings(canonical: string): CustomPatternSettings | undefined {
  return CUSTOM_SETTINGS.get(canonical);
}

export function exportCustomTempos(): string {
  return JSON.stringify(Object.fromEntries(CUSTOM_SETTINGS), null, 2);
}

export function importCustomTempos(json: string): void {
  try {
    const data: unknown = JSON.parse(json);
    if (data === null || typeof data !== "object") return;
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      if (value !== null && typeof value === "object") {
        CUSTOM_SETTINGS.set(key, value as CustomPatternSettings);
      } else if (typeof value === "number" && Number.isFinite(value)) {
        CUSTOM_SETTINGS.set(key, { tempo: value });
      }
    }
  } catch (err) {
    console.warn("Could not import custom tempos:", err);
  }
}

export function canonicalRotation(values: number[]): string {
  if (values.length === 0) {
    return "";
  }
  const encoded = values.map(v => v.toString(36));
  const rotations = encoded.map((_, offset) =>
    encoded.slice(offset).concat(encoded.slice(0, offset)).join(""),
  );
  return rotations.sort()[0];
}

function estimateTempo(values: number[]): number {
  const highestThrow = Math.max(...values, 0);
  const avgThrow = values.reduce((a, b) => a + b, 0) / (values.length || 1);

  const knownPoints: Array<{ h: number; a: number; tempo: number }> = [];

  // Base estimation always runs against ball patterns + custom overrides
  const allKnown = new Map(CALIBRATED_PATTERN_TEMPOS);
  for (const [k, v] of CUSTOM_SETTINGS.entries()) {
    if (typeof v.tempo === "number" && Number.isFinite(v.tempo)) {
      allKnown.set(k, v.tempo);
    }
  }

  let maxKnownH = 0;
  for (const [pattern, tempo] of allKnown.entries()) {
    const pValues = pattern.split("").map(c => parseInt(c, 36));
    const h = Math.max(...pValues, 0);
    const a = pValues.reduce((s, b) => s + b, 0) / (pValues.length || 1);
    knownPoints.push({ h, a, tempo });
    if (h > maxKnownH) maxKnownH = h;
  }

  if (knownPoints.length === 0) return defaultTempoForPatternLevel(highestThrow);

  // If pattern exceeds our highest known data point, clamp for IDW, then extrapolate
  const clampedH = Math.min(highestThrow, maxKnownH);

  let sumWeight = 0;
  let sumWeightedTempo = 0;

  for (const pt of knownPoints) {
    const distSq = 1.5 * Math.pow(pt.h - clampedH, 2) + Math.pow(pt.a - avgThrow, 2);

    if (distSq < 0.001) {
      // If we find an exact feature match, we'll collect them all and average them
      // (This handles cases like 19753 and 91 having the same h=9, a=5)
      sumWeight += 1000000; // Overwhelming weight
      sumWeightedTempo += 1000000 * pt.tempo;
      continue;
    }

    const weight = 1 / distSq;
    sumWeight += weight;
    sumWeightedTempo += weight * pt.tempo;
  }

  let estimated = sumWeightedTempo / sumWeight;

  // Extrapolate (no ceiling!) adding ~20 BPM for every level above maxKnownH
  if (highestThrow > maxKnownH) {
    estimated += (highestThrow - maxKnownH) * 20;
  }

  return Math.max(Math.round(estimated), 40);
}

/**
 * How high a throw of this value rises above the hand at this tempo: its flight is the
 * value's beats less the time it spends in the hand, and a flight of t seconds rises
 * g t² / 8.
 */
function throwHeight(value: number, tempo: number): number {
  const flightSeconds = (value - effectiveDwellBeats(value)) * 60 / tempo;
  return EARTH_GRAVITY_METRES_PER_SECOND_SQUARED * flightSeconds ** 2 / 8;
}

/**
 * The height a throw of this value naturally reaches: the height it has in its own
 * cascade. The cascades whose tempo is calibrated by hand (balls 3, 5, 7 and 9, clubs
 * 3, 5 and 7) set the scale; between them the height is interpolated, and past the
 * tallest it keeps climbing at the rate of the last two. The 5-ball cascade's 5 peaks
 * about 1.3 m above the hands, the "two or three feet above your head" jugglers teach.
 */
function naturalThrowHeight(value: number): number | undefined {
  const calibrated = currentPropType === "club" ? CALIBRATED_CLUB_TEMPOS : CALIBRATED_PATTERN_TEMPOS;
  const anchors = [...calibrated.entries()]
    .filter(([pattern]) => pattern.length === 1 && parseInt(pattern, 36) >= 3)
    .map(([pattern, tempo]) => ({ value: parseInt(pattern, 36), height: throwHeight(parseInt(pattern, 36), tempo) }))
    .sort((a, b) => a.value - b.value);
  if (anchors.length < 2 || value < anchors[0].value) return undefined;
  let segment = anchors.length - 2;
  for (let index = 0; index < anchors.length - 1; index += 1) {
    if (value <= anchors[index + 1].value) { segment = index; break; }
  }
  const [low, high] = [anchors[segment], anchors[segment + 1]];
  return low.height + (high.height - low.height) * (value - low.value) / (high.value - low.value);
}

/**
 * How much higher than in its own cascade a pattern's tallest throw may go: a little,
 * as a juggler lets a ladder's top throw (97531's 9) or a synchronous pattern's taller
 * throw ((8x,6)*'s 8) ride above the cascade's, but not the metres more the estimate
 * alone used to allow.
 */
const PATTERN_HEIGHT_ALLOWANCE = 0.2;

/**
 * The slowest tempo at which a cascade of this value keeps its throws at their natural
 * height (see naturalThrowHeight): the 6-ball cascade no higher than the 7's.
 */
function heightLimitedCascadeTempo(tallest: number): number {
  const height = naturalThrowHeight(tallest);
  if (height === undefined) return 0;
  const flightSeconds = Math.sqrt(8 * height / EARTH_GRAVITY_METRES_PER_SECOND_SQUARED);
  return Math.round((tallest - effectiveDwellBeats(tallest)) * 60 / flightSeconds);
}

/**
 * The object count of a two-throw half shower - one hand outside, one hand inside -
 * or undefined for anything else. Both throws are odd (each crosses) and neither is
 * a shower's low 1, which is what tells a half shower apart from a shower.
 */
function halfShowerObjectCount(values: number[]): number | undefined {
  const [a, b] = values;
  if (values.length !== 2 || a === b || Math.min(a, b) < 3 || a % 2 !== 1 || b % 2 !== 1) {
    return undefined;
  }
  return (a + b) / 2;
}

export function defaultTempoForSiteswap(
  values: number[],
  throwStyle: ThrowStyle = "standard",
): number {
  const canonical = canonicalRotation(values);

  // 1. Explicit user override always wins
  const settings = CUSTOM_SETTINGS.get(canonical);
  const customTempo = settings?.tempo;
  if (customTempo !== undefined) return customTempo;

  const isClub = currentPropType === "club";
  const clubScale = !isClub ? 1
    : throwStyle === "backcross" ? BACKCROSS_CLUB_TEMPO_SCALE
    : throwStyle === "albert" ? ALBERT_CLUB_TEMPO_SCALE
    : 1;

  // No throw goes much higher than it does in its own cascade: a cascade keeps to the
  // natural height of its value, and any other pattern's tallest throw goes at most
  // PATTERN_HEIGHT_ALLOWANCE higher than in its cascade, whichever way the tempo is found
  // below - 645's 6s used to climb above the 9-ball cascade and 801's 8 near six metres.
  // A throw's height goes as the square of the beat, hence the square root.
  const tallest = Math.max(0, ...values);
  const heightLimit = values.every(value => value === tallest)
    ? Math.round(heightLimitedCascadeTempo(tallest) * clubScale)
    : Math.round(defaultTempoForSiteswap([tallest], throwStyle) / Math.sqrt(1 + PATTERN_HEIGHT_ALLOWANCE));

  // 2. Explicit calibrated club defaults (if clubs); repeated periods like 55555 share 5's calibration.
  const lookupKey = minimalAsyncPeriod(canonical) ?? canonical;
  if (isClub) {
    const clubTempo = CALIBRATED_CLUB_TEMPOS.get(lookupKey);
    if (clubTempo !== undefined) return Math.max(Math.round(clubTempo * clubScale), heightLimit);
  }

  // 3. Explicit calibrated pattern defaults
  if (!isClub) {
    const exact = CALIBRATED_PATTERN_TEMPOS.get(lookupKey);
    if (exact !== undefined) return Math.max(exact, heightLimit);
  }

  // 4. Estimate based on base ball data + custom data
  let estimated = estimateTempo(values);

  // 5. Clubs are ~10% higher than balls, meaning ~5% slower tempo
  if (isClub) {
    estimated = Math.round(estimated * 0.95 * clubScale);
  }

  // 6. A two-throw half shower runs no slower than its object count's own cascade:
  // its hands throw as often and its average height is the same, while the estimate
  // reads the tall outside throw as a bigger pattern (73 came out slower than the 5
  // cascade, which left its outside 7s climbing above every cascade throw).
  const halfShowerCount = halfShowerObjectCount(values);
  if (halfShowerCount !== undefined) {
    estimated = Math.max(estimated, defaultTempoForSiteswap([halfShowerCount], throwStyle));
  }

  return Math.max(estimated, heightLimit);
}

/**
 * Default tempo for a pattern that may have per-slot style overrides: averages the
 * pattern's default tempo across all non-zero throw slots so 1/5, 3/5, and 5/5
 * backcrosses (or mixed styles on odd/even patterns like 645) blend smoothly.
 */
export function defaultTempoForPattern(
  pattern: ParsedSiteswap,
  baseStyle: ThrowStyle = "standard",
): number {
  const overrides = pattern.throwOverrides;
  if (!overrides || Object.keys(overrides).length === 0) {
    return defaultTempoForSiteswap(pattern.values, baseStyle);
  }
  const slots = patternSlots(pattern).filter(s => s.value > 0);
  if (slots.length === 0) return defaultTempoForSiteswap(pattern.values, baseStyle);
  const total = slots.reduce((sum, s) => {
    const style = overrides[s.slot]?.style ?? baseStyle;
    return sum + defaultTempoForSiteswap(pattern.values, style);
  }, 0);
  return Math.round(total / slots.length);
}
