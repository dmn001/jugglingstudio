import { describe } from "vitest";
import { checkShippedRoutines } from "./shippedRoutineChecks";

describe("the routines the app ships with, of 6 and 7 props", () => {
  checkShippedRoutines(objects => objects === 6 || objects === 7, 2, 2);
});
