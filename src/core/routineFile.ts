/**
 * Reading and writing routine files, so a routine library can be exported and
 * imported as JSON. The shape is the one Export writes - a script is a list of its
 * lines, which reads far better in a file than one string full of newlines. Import
 * also accepts a script as a newline string (files written before the list shape),
 * the shape the browser stores, and a bare list of routines.
 */

export type SavedRoutine = {
  name: string;
  script: string;
};

export const ROUTINES_FILE_FORMAT = "juggling.routines";
/** 2 writes each script as a list of lines; 1 wrote it as one newline string. */
export const ROUTINES_FILE_VERSION = 2;

/** The file Export writes: every routine, in name order, scripts as line lists. */
export function serializeRoutines(routines: SavedRoutine[]): string {
  const sorted = [...routines].sort((a, b) => a.name.localeCompare(b.name));
  return `${JSON.stringify({
    format: ROUTINES_FILE_FORMAT,
    version: ROUTINES_FILE_VERSION,
    routines: sorted.map(routine => ({ name: routine.name, script: scriptLines(routine.script) })),
  }, null, 2)}\n`;
}

/**
 * Reads a routine file. Entries that are not a named routine are counted as
 * skipped rather than failing the whole file, since one bad entry is no reason to
 * lose the rest.
 */
export function parseRoutineFile(text: string): { routines: SavedRoutine[]; skipped: number } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error("That file is not valid JSON.");
  }
  const routines: SavedRoutine[] = [];
  let skipped = 0;
  for (const candidate of candidatesIn(data)) {
    const routine = asRoutine(candidate);
    if (routine === undefined) {
      skipped += 1;
      continue;
    }
    routines.push(routine);
  }
  if (routines.length === 0) throw new Error("That file has no routines in it.");
  return { routines, skipped };
}

/**
 * Merges imported routines into the saved ones. A name that is free is added, one
 * that already holds the same script is left alone, and one that holds a different
 * script replaces the saved copy only when `replace` says so.
 */
export function mergeRoutines(
  saved: SavedRoutine[],
  incoming: SavedRoutine[],
  replace: boolean,
): { routines: SavedRoutine[]; added: number; replaced: number; kept: number } {
  const merged = new Map(saved.map(routine => [routine.name, routine]));
  let added = 0;
  let replaced = 0;
  let kept = 0;
  for (const routine of incoming) {
    const existing = merged.get(routine.name);
    if (existing === undefined) {
      merged.set(routine.name, routine);
      added += 1;
      continue;
    }
    if (existing.script === routine.script) continue;
    if (replace) {
      merged.set(routine.name, routine);
      replaced += 1;
    } else {
      kept += 1;
    }
  }
  return {
    routines: [...merged.values()].sort((a, b) => a.name.localeCompare(b.name)),
    added,
    replaced,
    kept,
  };
}

/**
 * A free name for a copy of a routine: "5 club copy", then "5 club copy 2" while that one is
 * taken, so a Save As dialog can open on a name that is already usable. A routine with no name
 * yet suggests nothing, because there is no name to derive one from.
 */
export function copyNameFor(name: string, taken: Iterable<string>): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) return "";
  const names = new Set(taken);
  const base = `${trimmed} copy`;
  if (!names.has(base)) return base;
  let count = 2;
  while (names.has(`${base} ${count}`)) count += 1;
  return `${base} ${count}`;
}

/** The entries a file holds: the export's list, or a map of name to routine. */
function candidatesIn(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  if (data !== null && typeof data === "object") {
    const wrapped = (data as { routines?: unknown }).routines;
    if (Array.isArray(wrapped)) return wrapped;
    // The shape the browser stores (name to {name, script}), and a hand-written
    // map of name to script.
    return Object.entries(data as Record<string, unknown>)
      .map(([name, value]) => ({ name, script: value }));
  }
  return [];
}

/** One routine from a file entry, or undefined when it is not one. */
function asRoutine(candidate: unknown): SavedRoutine | undefined {
  if (candidate === null || typeof candidate !== "object") return undefined;
  const record = candidate as { name?: unknown; script?: unknown };
  const name = typeof record.name === "string" ? record.name.trim() : "";
  const script = scriptText(record.script);
  if (name.length === 0 || script === undefined || script.trim().length === 0) return undefined;
  return { name, script };
}

/** The script of a file entry: a list of lines, a newline string, or {script: ...}. */
function scriptText(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every(line => typeof line === "string")) return value.join("\n");
  if (value !== null && typeof value === "object") return scriptText((value as { script?: unknown }).script);
  return undefined;
}

/** The lines of a script, without the blank one a final newline leaves behind. */
function scriptLines(script: string): string[] {
  const lines = script.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}
