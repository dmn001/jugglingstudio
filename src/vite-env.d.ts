/// <reference types="vite/client" />

/** The app's version, v0 and the commit count (vite.config.ts). */
declare const __APP_VERSION__: string;
/** Short hash of the commit the app was served or built from (vite.config.ts). */
declare const __APP_COMMIT__: string;

/** The built-in routines the build compiled ahead of time, by readyRoutineId (vite.config.ts). */
declare module "virtual:ready-routines" {
  const routines: Record<string, import("./core/readyRoutine").ReadyRoutine | undefined>;
  export default routines;
}
