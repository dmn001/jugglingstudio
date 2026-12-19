/**
 * Compiles routine scripts off the main thread. Assembling a routine with turns
 * costs the better part of a second, which used to freeze the page on the Play
 * Routine click. The page sends the script with every setting the build reads,
 * so the schedule that comes back is the one a page-side build would have made.
 */
import { buildRoutineScript } from "./buildRoutineScript";
import type { RoutineScriptResult } from "./buildRoutineScript";
import type { ThrowStyle } from "./types";
import {
  setCatchWidth,
  setCrossingSpacing,
  setDwellAdjustment,
  setOutsideColumnWidth,
  setPatternScale,
  setPropType,
  setReleaseWidth,
  setThrowStyle,
} from "../simulation/trajectory";
import { importCustomTempos } from "../simulation/defaultTempo";

/** Everything a routine build reads besides the script itself. */
export type RoutineCompileSettings = {
  propType: "ball" | "club" | "ring";
  throwStyle: ThrowStyle;
  dwell: number;
  crossingSpacing: number;
  releaseWidth: number;
  catchWidth: number;
  outsideColumnWidth: number;
  patternScale: number;
  customTempos: string;
};

export type RoutineCompileRequest = {
  id: number;
  script: string;
  settings: RoutineCompileSettings;
};

export type RoutineCompileResponse =
  | { id: number; ok: true; result: RoutineScriptResult }
  | { id: number; ok: false; error: string };

function applySettings(settings: RoutineCompileSettings): void {
  setPropType(settings.propType);
  setThrowStyle(settings.throwStyle);
  setDwellAdjustment(settings.dwell);
  setCrossingSpacing(settings.crossingSpacing);
  setReleaseWidth(settings.releaseWidth);
  setCatchWidth(settings.catchWidth);
  setOutsideColumnWidth(settings.outsideColumnWidth);
  setPatternScale(settings.patternScale);
  importCustomTempos(settings.customTempos);
}

// Typed by hand so the worker does not need the webworker library beside the DOM
// one; the messages are the only part of the scope this file touches.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<RoutineCompileRequest>) => void) | null;
  postMessage: (message: RoutineCompileResponse) => void;
};

scope.onmessage = (event) => {
  const { id, script, settings } = event.data;
  try {
    applySettings(settings);
    scope.postMessage({ id, ok: true, result: buildRoutineScript(script) });
  } catch (error) {
    scope.postMessage({
      id,
      ok: false,
      error: error instanceof Error ? error.message : "Unable to build this routine.",
    });
  }
};
