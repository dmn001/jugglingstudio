import { describe } from "vitest";
import { checkShippedRoutines } from "./shippedRoutineChecks";

describe("the routines the app ships with, of 5 props", () => {
  checkShippedRoutines(objects => objects === 5);
});
