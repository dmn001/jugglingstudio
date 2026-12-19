import { it } from "vitest";
import { writeSweep } from "../transitionSweep";

for (const prop of ["ball", "club"] as const) {
  it(`5 ${prop} pairs`, () => { writeSweep(5, prop, "pairs"); }, 3_600_000);
}
