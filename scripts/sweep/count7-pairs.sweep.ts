import { it } from "vitest";
import { writeSweep } from "../transitionSweep";

for (const prop of ["ball", "club"] as const) {
  it(`7 ${prop} pairs`, () => { writeSweep(7, prop, "pairs"); }, 3_600_000);
}
