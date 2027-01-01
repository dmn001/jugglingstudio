/**
 * Keeps compiled routine schedules to hand. Building one is pure work that only
 * depends on the script and on the settings a build reads, so a finished routine
 * is kept until one of those changes. A page loads its routines and compiles them
 * ahead of time, which is what makes the Play Routine button instant.
 */
import { buildRoutineScript } from "./buildRoutineScript";
import type { RoutineScriptResult } from "./buildRoutineScript";
import type { RoutineCompileRequest, RoutineCompileResponse, RoutineCompileSettings } from "./routineCompiler.worker";
import {
  catchWidth,
  crossingSpacing,
  currentPropType,
  dwellAdjustment,
  outsideColumnWidth,
  patternScale,
  releaseWidth,
  setCatchWidth,
  setCrossingSpacing,
  setDwellAdjustment,
  setPatternScale,
  setPropType,
  setReleaseWidth,
} from "../simulation/trajectory";
import { exportCustomTempos } from "../simulation/defaultTempo";

/** How many compiled routines to keep before the least useful ones are dropped. */
const CACHE_LIMIT = 80;

/**
 * The pattern width every routine is built at. Each line sets its own width as it plays, so
 * the live one is only what the sidebar was set to: with the throw style on Backcross, 115 %,
 * the checks that keep props apart passed for a width the routine is not juggled at, and two
 * props met when it played at the normal one.
 */
const BUILD_PATTERN_SCALE = 0.82;

/** The live settings a routine build reads, so the worker can match this page. */
function compileSettings(): RoutineCompileSettings {
  return {
    propType: currentPropType,
    // A routine line without a style is thrown the normal way, whatever the sidebar says.
    throwStyle: "standard",
    dwell: dwellAdjustment,
    crossingSpacing,
    releaseWidth,
    catchWidth,
    outsideColumnWidth,
    patternScale: BUILD_PATTERN_SCALE,
    customTempos: exportCustomTempos(),
  };
}

/** The settings an act of a routine brings with it, in place of the live ones. */
export type RoutineActSettings = Partial<Pick<
  RoutineCompileSettings,
  "propType" | "catchWidth" | "releaseWidth" | "crossingSpacing" | "dwell"
>>;

/** The settings an act is put on the stage with, caught at `catchWidthCm` (see routineCatchWidthCm). */
export function actCompileSettings(propType: RoutineCompileSettings["propType"], catchWidthCm: number | undefined): RoutineActSettings {
  return catchWidthCm === undefined
    ? { propType }
    : { propType, catchWidth: catchWidthCm / 100, releaseWidth: 0.22, crossingSpacing: 0.01, dwell: 0 };
}

/** What a build of this script depends on, with the live settings an act does not bring itself. */
export function routineBuildKey(script: string, settings: RoutineActSettings): string {
  return compileKey(script, { ...compileSettings(), ...settings });
}

/** A routine is only rebuilt when its script or one of those settings changes. */
function compileKey(script: string, settings: RoutineCompileSettings): string {
  return JSON.stringify([script, settings]);
}

type Pending = {
  resolve: (result: RoutineScriptResult) => void;
  reject: (error: Error) => void;
};

export class RoutineCompiler {
  private worker: Worker | undefined;
  private workerUnavailable = false;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly cache = new Map<string, RoutineScriptResult>();
  private readonly inFlight = new Map<string, Promise<RoutineScriptResult>>();
  /** `ready` fetches a routine that was made ahead of time for these settings, if there is one. */
  constructor(private readonly ready?: (script: string, settings: RoutineActSettings) => Promise<RoutineScriptResult> | undefined) {}

  /** Scripts waiting for a warm-up, in the order they were asked for. */
  private readonly waiting: string[] = [];
  private foreground = 0;
  private backgroundBusy = false;
  /** Called on this thread for every finished build, with the script it built. */
  private compiledListener?: (script: string, result: RoutineScriptResult) => void;

  /** The compiled routine when it is already to hand, so a play can start at once. */
  peek(script: string): RoutineScriptResult | undefined {
    return this.cache.get(compileKey(script, compileSettings()));
  }

  /**
   * The compiled routine, built now because a play is waiting on it. An act that is not on
   * the stage yet names its own settings: a club act built while balls are still being
   * juggled would otherwise get the balls' tempo and collision checks.
   */
  compile(script: string, actSettings: RoutineActSettings = {}): Promise<RoutineScriptResult> {
    const settings = { ...compileSettings(), ...actSettings };
    const key = compileKey(script, settings);
    const cached = this.cache.get(key);
    if (cached !== undefined) return Promise.resolve(cached);
    const running = this.inFlight.get(key);
    if (running !== undefined) return running;
    this.foreground += 1;
    const build = this.start(script, settings, key).finally(() => {
      this.foreground -= 1;
      this.pump();
    });
    this.inFlight.set(key, build);
    return build;
  }

  /**
   * Compiles without waiting for the result, so a later play is instant. Warm-ups
   * go one at a time and stand aside for a play: the worker builds in order, and
   * nineteen warm-ups must never queue in front of a click.
   */
  warm(script: string): void {
    if (script.trim().length === 0) return;
    if (this.peek(script) !== undefined) return;
    if (this.waiting.includes(script)) return;
    this.waiting.push(script);
    this.pump();
  }

  /** Compiles each script in turn, in the background. */
  warmAll(scripts: string[]): void {
    for (const script of scripts) this.warm(script);
  }

  /**
   * Sets the receiver for finished builds, so a caller can read something only the
   * build knows - a routine's object count, say - without building it again here.
   * Foreground plays and background warm-ups both report.
   */
  setCompiledListener(listener: (script: string, result: RoutineScriptResult) => void): void {
    this.compiledListener = listener;
  }

  /** Compiles this one ahead of the warm-ups already waiting, for the routine in view. */
  warmNext(script: string): void {
    if (script.trim().length === 0) return;
    if (this.peek(script) !== undefined) return;
    const queued = this.waiting.indexOf(script);
    if (queued >= 0) this.waiting.splice(queued, 1);
    this.waiting.unshift(script);
    this.pump();
  }

  /** Forgets every compiled routine, after a change the cache key cannot see. */
  forget(): void {
    this.cache.clear();
  }

  /** Starts the next warm-up, unless a play is waiting or one is already running. */
  private pump(): void {
    if (this.foreground > 0 || this.backgroundBusy) return;
    const script = this.waiting.shift();
    if (script === undefined) return;
    const settings = compileSettings();
    const key = compileKey(script, settings);
    if (this.cache.has(key) || this.inFlight.has(key)) {
      this.pump();
      return;
    }
    this.backgroundBusy = true;
    const build = this.start(script, settings, key).finally(() => {
      this.backgroundBusy = false;
      this.pump();
    });
    this.inFlight.set(key, build);
    void build.catch(() => {
      // A play reports the error if and when it asks for this routine.
    });
  }

  private start(
    script: string,
    settings: RoutineCompileSettings,
    key: string,
  ): Promise<RoutineScriptResult> {
    // One that cannot be fetched is built like any other.
    const made = this.ready?.(script, settings)?.catch(() => this.build(script, settings));
    return (made ?? this.build(script, settings))
      .then((result) => {
        this.inFlight.delete(key);
        this.cache.set(key, result);
        if (this.cache.size > CACHE_LIMIT) {
          const oldest = this.cache.keys().next().value;
          if (oldest !== undefined) this.cache.delete(oldest);
        }
        this.compiledListener?.(script, result);
        return result;
      })
      .catch((error: unknown) => {
        this.inFlight.delete(key);
        throw error;
      });
  }

  private build(script: string, settings: RoutineCompileSettings): Promise<RoutineScriptResult> {
    const worker = this.connect();
    if (worker === undefined) return this.buildHere(script, settings);
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      const request: RoutineCompileRequest = { id, script, settings };
      try {
        worker.postMessage(request);
      } catch (error) {
        // A worker that cannot take the request, or one that has since died, is no
        // reason to fail the play: this thread can build it the way it used to.
        this.pending.delete(id);
        this.workerUnavailable = true;
        this.worker = undefined;
        this.buildHere(script, settings).then(resolve, reject);
      }
    });
  }

  /** The build on this thread, which is only reached when no worker is available. */
  private buildHere(script: string, settings: RoutineCompileSettings): Promise<RoutineScriptResult> {
    const live = { ...compileSettings(), patternScale };
    const apply = (values: RoutineCompileSettings) => {
      setPropType(values.propType);
      setCatchWidth(values.catchWidth);
      setReleaseWidth(values.releaseWidth);
      setCrossingSpacing(values.crossingSpacing);
      setDwellAdjustment(values.dwell);
      setPatternScale(values.patternScale);
    };
    apply(settings);
    try {
      return Promise.resolve(buildRoutineScript(script));
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error("Unable to build this routine."));
    } finally {
      apply(live);
    }
  }

  private connect(): Worker | undefined {
    if (this.worker !== undefined) return this.worker;
    if (this.workerUnavailable) return undefined;
    try {
      const worker = new Worker(new URL("./routineCompiler.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<RoutineCompileResponse>) => this.receive(event.data);
      worker.onerror = () => this.abandon();
      this.worker = worker;
      return worker;
    } catch (error) {
      this.workerUnavailable = true;
      return undefined;
    }
  }

  private receive(response: RoutineCompileResponse): void {
    const pending = this.pending.get(response.id);
    if (pending === undefined) return;
    this.pending.delete(response.id);
    if (response.ok) pending.resolve(response.result);
    else pending.reject(new Error(response.error));
  }

  /** A worker that has stopped leaves its calls to this thread. */
  private abandon(): void {
    const waiting = [...this.pending.values()];
    this.pending.clear();
    this.workerUnavailable = true;
    this.worker = undefined;
    for (const pending of waiting) pending.reject(new Error("The routine compiler stopped."));
  }
}
