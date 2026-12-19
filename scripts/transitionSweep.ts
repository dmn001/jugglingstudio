/**
 * Transition sweep: builds every ordered pair of a catalogue of async and sync
 * siteswaps as a routine (A, then B, optionally with a turn between) and records the
 * ones that fail to build or whose props collide. Run with `npm run sweep`; the
 * report is written to transition_sweep_report.txt.
 *
 * Competence follows the app: 95% (the default), or 100% once a line throws 13 or
 * above, where no juggler is expected to be imperfect and still clear.
 */
import { buildRoutineScript } from "../src/core/buildRoutineScript";
import { findFlightCollision } from "../src/simulation/collisions";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { validateSiteswap } from "../src/core/validateSiteswap";
import { setCatchWidth, setPropType } from "../src/simulation/trajectory";
import { routineCatchWidthCm } from "../src/core/patternCatchWidth";
import { mkdirSync, writeFileSync } from "node:fs";

export type Prop = "ball" | "club";

/** Realistic patterns per object count, async then sync. Sources: Aidan's page, the siteswap catalogue. */
export const SWEEP_PATTERNS: Record<number, string[]> = {
  3: ["3", "441", "531", "51", "423", "42", "52512", "612", "4413", "630",
    "(4,2x)*", "(4x,2x)", "(4,2x)(2x,4)", "(6x,0)*"],
  4: ["4", "53", "534", "552", "633", "642", "741", "71", "5551", "6451", "7531",
    "(4,4)", "(4x,4x)", "(6x,2x)*", "(6,2)", "(4,4)(4x,4x)"],
  5: ["5", "645", "744", "753", "73", "91", "66661", "7562", "564", "663", "771", "97531", "7571",
    "(6x,4)*", "(6,4)", "(6x,4x)", "(8x,2x)", "(8,2x)*"],
  6: ["6", "75", "756", "7746", "93", "b1", "774", "855", "666",
    "(6,6)", "(6x,6x)", "(8x,4x)", "(8,4)", "(6x,6x)(6,6)"],
  7: ["7", "867", "966", "86", "95", "b3", "d1",
    "(8x,6)*", "(8,6)", "(8x,6x)", "(8x,6)(6,8x)"],
  // The high counts: the patterns people actually juggle at eight and nine.
  8: ["8", "97", "a6", "b5", "(8,8)", "(8x,8x)"],
  9: ["9", "a8", "b7", "(a,8)", "(ax,8)*"],
};

export type SweepResult = {
  script: string; prop: Prop; count: number; ok: boolean; reason?: string; competence: number;
  /** How long the routine took to build, in milliseconds. */
  buildMs?: number;
};

const maxThrow = (source: string) => {
  const pattern = parseSiteswap(source);
  const values = pattern.synchronousPairs
    ? pattern.synchronousPairs.flatMap(pair => [pair.right.value, pair.left.value])
    : pattern.values;
  return Math.max(...values);
};

export function checkScript(script: string, prop: Prop, count: number, highest: number): SweepResult {
  setPropType(prop);
  // At the catch width the app gives the routine: its count's own, or wider where a line
  // needs the room (src/core/patternCatchWidth.ts).
  setCatchWidth((routineCatchWidthCm(script, prop) ?? 65) / 100);
  const competence = highest >= 13 ? 1 : 0.95;
  let built;
  const started = performance.now();
  try {
    built = buildRoutineScript(script);
  } catch (error) {
    return { script, prop, count, ok: false, reason: `build: ${(error as Error).message}`, competence };
  }
  const buildMs = Math.round(performance.now() - started);
  for (const event of built.schedule.events) {
    event.competence = competence;
    event.patternBallCount = built.schedule.ballCount;
  }
  const lines = script.split("\n");
  for (const region of built.regions) {
    const end = Number.isFinite(region.endBeat) ? region.endBeat : built.totalBeats;
    const hit = findFlightCollision(built.schedule, region.startBeat, end, 60 / region.tempo, false);
    if (hit) {
      return {
        script, prop, count, ok: false, competence, buildMs,
        reason: `collision in "${lines[region.lineIndex]}" at beat ${hit.beat.toFixed(2)} (props ${hit.ballA}, ${hit.ballB})`,
      };
    }
  }
  return { script, prop, count, ok: true, competence, buildMs };
}

export type SweepKind = "pairs" | "turns" | "styles";

/** The turns a sweep tries out of each pattern, at the full and the lowered up count. */
const SWEEP_TURNS = ["n up 360", "n-2 up 360", "n up 180", "n-2 up 180"];

export function sweepCount(count: number, prop: Prop, kind: SweepKind): SweepResult[] {
  const patterns = SWEEP_PATTERNS[count].filter(source => {
    const validation = validateSiteswap(parseSiteswap(source));
    if (!validation.valid || validation.ballCount !== count) throw new Error(`Sweep pattern ${source} is not ${count} objects`);
    return true;
  });
  const results: SweepResult[] = [];
  for (const a of patterns) {
    if (kind === "pairs") {
      for (const b of patterns) {
        if (a === b) continue;
        const script = `start\n${count} ${prop}\n${a}\n${b}\nstop`;
        results.push(checkScript(script, prop, count, Math.max(maxThrow(a), maxThrow(b))));
      }
    } else if (kind === "styles") {
      // Each pattern thrown from behind the back, then normal throws again.
      if (parseSiteswap(a).synchronousPairs) continue;
      const script = `start\n${count} ${prop}\n${a}\n${a} backcrosses\nnormal\nstop`;
      results.push(checkScript(script, prop, count, maxThrow(a)));
    } else {
      // A turn out of each pattern and back into the cascade, at the full and the
      // lowered up count.
      for (const turn of SWEEP_TURNS) {
        const script = `start\n${count} ${prop}\n${a}\n${turn}\nnormal\nstop`;
        results.push(checkScript(script, prop, count, Math.max(maxThrow(a), count + 4)));
      }
    }
  }
  return results;
}

export function formatReport(results: SweepResult[]): string {
  const failing = results.filter(result => !result.ok);
  const lines = [
    "TRANSITION SWEEP",
    "================",
    `Built ${results.length} routines; ${failing.length} fail.`,
    "Each entry is a routine script (lines joined with \" / \"), the prop, the competence it was",
    "checked at, and why it fails.",
    "",
  ];
  const byCount = new Map<string, SweepResult[]>();
  for (const result of failing) {
    const key = `${result.count} ${result.prop}`;
    byCount.set(key, [...(byCount.get(key) ?? []), result]);
  }
  const slow = results.filter(result => (result.buildMs ?? 0) >= 5000)
    .sort((a, b) => (b.buildMs ?? 0) - (a.buildMs ?? 0));
  const times = results.map(result => result.buildMs ?? 0).sort((a, b) => a - b);
  if (times.length > 0) {
    lines.splice(3, 0, `Build time: median ${times[Math.floor(times.length / 2)]} ms, ` +
      `95th percentile ${times[Math.floor(times.length * 0.95)]} ms, slowest ${times.at(-1)} ms.`);
  }
  for (const [key, group] of [...byCount].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))) {
    lines.push(`--- ${key} (${group.length}) ---`);
    for (const result of group) {
      const body = result.script.split("\n").slice(2, -1).join(" / ");
      lines.push(`${body}  [${Math.round(result.competence * 100)}%]  ${result.reason}`);
    }
    lines.push("");
  }
  if (slow.length > 0) {
    lines.push(`--- slow builds (5 s or more, ${slow.length}) ---`);
    for (const result of slow.slice(0, 40)) {
      lines.push(`${result.count} ${result.prop}: ${result.script.split("\n").slice(2, -1).join(" / ")}  ${result.buildMs} ms`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

/** Runs one prop's sweep for a count and kind and writes its JSON results. */
export function writeSweep(count: number, prop: Prop, kind: SweepKind): SweepResult[] {
  const results = sweepCount(count, prop, kind);
  mkdirSync("test-results/sweep", { recursive: true });
  writeFileSync(`test-results/sweep/${count}-${prop}-${kind}.json`, JSON.stringify(results));
  return results;
}
