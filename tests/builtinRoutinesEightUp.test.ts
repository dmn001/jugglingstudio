import { describe } from "vitest";
import { checkShippedRoutines } from "./shippedRoutineChecks";

describe("the routines the app ships with, of 8 props and more, or a changing number", () => {
  checkShippedRoutines(objects => objects === undefined || objects > 7);
});
