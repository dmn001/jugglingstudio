/**
 * The built-in routines come ready-made: the build compiles each one (scripts/readyRoutines.mjs),
 * and the page fetches the one that is picked instead of spending seconds on it.
 */
import type { RoutineScriptResult } from "./buildRoutineScript";
import { routineCatchWidthCm } from "./patternCatchWidth";
import { actCompileSettings, routineBuildKey, RoutineCompiler } from "./routineCompiler";
import { parseRoutineFile } from "./routineFile";
import { splitRoutineActs, type RoutinePropType } from "./splitRoutineActs";

/** What the page knows of a ready-made act before fetching it. */
export type ReadyRoutine = {
  /** The catch width it is juggled at, which takes up to a second to work out. */
  catchWidthCm?: number;
  /** A hash of the script and settings it was built for: with any others it is not the same routine. */
  key: string;
  /** Its file on the site. */
  file: string;
};

/** A short name for a text (cyrb53). */
export function textHash(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Which ready-made act this is: a routine's act and the prop it is juggled with. */
export const readyRoutineId = (script: string, prop: RoutinePropType): string => textHash(`${prop}\n${script}`);

/** Every act of a routine file, once each. */
export function actsToMake(routineFile: string): { id: string; script: string; prop: RoutinePropType }[] {
  const acts = parseRoutineFile(routineFile).routines
    .flatMap(routine => splitRoutineActs(routine.script, "ball"))
    .map(({ script, prop }) => ({ id: readyRoutineId(script, prop), script, prop }));
  return [...new Map(acts.map(act => [act.id, act])).values()];
}

/** Builds an act exactly as the page would with its settings left alone. */
export async function makeReadyRoutine(script: string, prop: RoutinePropType): Promise<Omit<ReadyRoutine, "file"> & { data: string }> {
  const catchWidthCm = routineCatchWidthCm(script, prop);
  const settings = actCompileSettings(prop, catchWidthCm);
  const result = await new RoutineCompiler().compile(script, settings);
  return {
    ...(catchWidthCm === undefined ? {} : { catchWidthCm }),
    key: textHash(routineBuildKey(script, settings)),
    data: packRoutine(result),
  };
}

/**
 * JSON for a build, which holds the same throws in several lists, a Map and an endless last beat:
 * each object is written once and pointed to by its place, so that they come back shared.
 */
export function packRoutine(result: RoutineScriptResult): string {
  const nodes: unknown[] = [];
  const places = new Map<object, number>();
  const pack = (value: unknown): unknown => {
    if (value === undefined || Object.is(value, -0) || (typeof value === "number" && !Number.isFinite(value))) {
      return [value === undefined ? "undefined" : Object.is(value, -0) ? "-0" : String(value)];
    }
    if (value === null || ["number", "string", "boolean"].includes(typeof value)) return value;
    if (typeof value !== "object") throw new Error(`A routine cannot hold a ${typeof value}.`);
    const seen = places.get(value);
    if (seen !== undefined) return [seen];
    const place = nodes.push(null) - 1;
    places.set(value, place);
    if (Array.isArray(value)) nodes[place] = ["list", ...value.map(pack)];
    else if (value instanceof Map) nodes[place] = ["map", ...[...value].flat().map(pack)];
    else if (Object.getPrototypeOf(value) === Object.prototype) {
      nodes[place] = Object.fromEntries(Object.entries(value).map(([name, item]) => [name, pack(item)]));
    } else throw new Error(`A routine cannot hold a ${value.constructor?.name}.`);
    return [place];
  };
  pack(result);
  return JSON.stringify(nodes);
}

export function unpackRoutine(text: string): RoutineScriptResult {
  const nodes = JSON.parse(text) as (unknown[] | Record<string, unknown>)[];
  const objects = nodes.map(node => (!Array.isArray(node) ? {} : node[0] === "map" ? new Map() : []));
  const unpack = (value: unknown): unknown => {
    if (!Array.isArray(value)) return value;
    const [place] = value as [number | string];
    return typeof place === "number" ? objects[place] : place === "undefined" ? undefined : Number(place);
  };
  nodes.forEach((node, index) => {
    const object = objects[index];
    if (!Array.isArray(node)) for (const [name, item] of Object.entries(node)) (object as Record<string, unknown>)[name] = unpack(item);
    else if (object instanceof Map) for (let i = 1; i < node.length; i += 2) object.set(unpack(node[i]), unpack(node[i + 1]));
    else (object as unknown[]).push(...node.slice(1).map(unpack));
  });
  return objects[0] as RoutineScriptResult;
}
