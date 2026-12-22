import type { SavedRoutine } from "./routineFile";

/** The parts of localStorage the store uses, so a test can stand in for it. */
export type RoutineStorage = Pick<Storage, "getItem" | "setItem">;

/** Changes by routine name: the script it now holds, or undefined for a routine taken out. */
export type RoutineChanges = ReadonlyMap<string, string | undefined>;

export const ROUTINES_STORAGE_KEY = "juggling.routines";
/** Where stored data that cannot be read is copied before anything is written in its place. */
export const UNREADABLE_ROUTINES_KEY = "juggling.routines.unreadable";

/**
 * The routines saved in this browser, which every open tab shares. A change is made to what is
 * stored at that moment, never to what this tab read earlier, so a tab left open cannot put
 * back an old list over routines saved since in another.
 */
export class RoutineStore {
  /** The stored routines by name, with any change the browser would not store laid over them. */
  routines: Record<string, SavedRoutine> = {};
  /** Whether some of what is stored could not be read. */
  damaged = false;
  /** Changes the browser refused: they last as long as the page, and go in with the next change. */
  private readonly unsaved = new Map<string, string | undefined>();

  /** Takes a function because a browser that blocks storage throws on `localStorage` itself. */
  constructor(private readonly storage: () => RoutineStorage) {}

  /** Whether this page holds changes the browser would not store. */
  get hasUnsaved(): boolean {
    return this.unsaved.size > 0;
  }

  /** Reads the stored routines again, for what another tab has changed. */
  refresh(): void {
    try {
      this.load();
    } catch {
      // Storage is blocked: carry on with what this page holds.
    }
  }

  /** Makes changes and stores them. False when the browser would not, so they last only as long as the page. */
  change(changes: RoutineChanges): boolean {
    for (const [name, script] of changes) this.unsaved.set(name, script);
    try {
      const raw = this.load();
      if (this.damaged && raw !== null) this.keepUnreadable(raw);
      this.storage().setItem(ROUTINES_STORAGE_KEY, JSON.stringify(this.routines));
    } catch {
      this.routines = this.withUnsaved(this.routines);
      return false;
    }
    this.unsaved.clear();
    this.damaged = false;
    return true;
  }

  private load(): string | null {
    const raw = this.storage().getItem(ROUTINES_STORAGE_KEY);
    const stored = readStored(raw);
    this.damaged = stored.damaged;
    this.routines = this.withUnsaved(stored.routines);
    return raw;
  }

  private withUnsaved(routines: Record<string, SavedRoutine>): Record<string, SavedRoutine> {
    const all = new Map(Object.entries(routines));
    for (const [name, script] of this.unsaved) {
      if (script === undefined) all.delete(name);
      else all.set(name, { name, script });
    }
    return Object.fromEntries(all);
  }

  /** Copies unreadable data to a key of its own, leaving any earlier copy as it is. */
  private keepUnreadable(raw: string): void {
    const storage = this.storage();
    for (let copy = 1; ; copy += 1) {
      const key = copy === 1 ? UNREADABLE_ROUTINES_KEY : `${UNREADABLE_ROUTINES_KEY}.${copy}`;
      const kept = storage.getItem(key);
      if (kept === raw) return;
      if (kept !== null) continue;
      storage.setItem(key, raw);
      return;
    }
  }
}

/** The routines in the stored text, and whether any of it could not be read. */
function readStored(raw: string | null): { routines: Record<string, SavedRoutine>; damaged: boolean } {
  if (!raw) return { routines: {}, damaged: false };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { routines: {}, damaged: true };
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return { routines: {}, damaged: true };
  const entries = Object.entries(data as Record<string, { script?: unknown } | null>);
  const readable = entries.flatMap(([name, routine]) =>
    typeof routine?.script === "string" ? [[name, { name, script: routine.script }] as const] : []);
  return { routines: Object.fromEntries(readable), damaged: readable.length < entries.length };
}
