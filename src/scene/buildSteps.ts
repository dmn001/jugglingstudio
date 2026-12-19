/**
 * Builds that can stop between steps, so a location can be built a few milliseconds a frame
 * instead of holding the page for a second (see JugglingRenderer.advanceLocationBuild).
 *
 * A build is a generator: each `yield` marks a point where it may be paused, and may name the
 * step just finished, which only helps when measuring where the time goes. `finish` runs one
 * to the end at once, as a build that is needed now must be.
 */
export type Build<T> = Generator<string | undefined, T, void>;

/**
 * When the time `advance` was given runs out, while it is running a build; Infinity otherwise,
 * so a build being finished at once never pauses.
 */
let sliceDeadline = Infinity;

/**
 * Whether the time `advance` was given has run out. A build's long loops check this and yield
 * when it has, so one step never holds a frame for longer than a single pass of its loop.
 */
export function sliceUsed(): boolean {
  return performance.now() >= sliceDeadline;
}

/** Whether a build is being run in slices: a painter only spends time making its canvas draw early when it is. */
export function slicing(): boolean {
  return sliceDeadline !== Infinity;
}

/** Runs a build to the end, now. */
export function finish<T>(build: Build<T>): T {
  const outer = sliceDeadline;
  sliceDeadline = Infinity;
  try {
    for (;;) {
      const step = build.next();
      if (step.done) return step.value;
    }
  } finally {
    sliceDeadline = outer;
  }
}

/**
 * Runs a build's steps until it ends or `deadline` (a `performance.now()` time) has passed,
 * and returns its result if it ended. A step is never cut short: one that outlasts the time
 * left still runs to its end, though its loops can see the time is up (`sliceUsed`) and yield.
 */
export function advance<T>(
  build: Build<T>,
  deadline: number,
  onStep?: (label: string | undefined, ms: number) => void,
): { value: T } | undefined {
  const outer = sliceDeadline;
  sliceDeadline = deadline;
  try {
    do {
      const start = performance.now();
      const step = build.next();
      onStep?.(step.done ? "end" : step.value, performance.now() - start);
      if (step.done) return { value: step.value };
    } while (performance.now() < deadline);
    return undefined;
  } finally {
    sliceDeadline = outer;
  }
}
