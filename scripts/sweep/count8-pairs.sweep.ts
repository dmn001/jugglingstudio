import { it } from "vitest";
import { writeSweep } from "../transitionSweep";

for (const prop of ["ball", "club"] as const) {
  it(`8 ${prop} pairs`, () => { writeSweep(8, prop, "pairs"); }, 3_600_000);
}
