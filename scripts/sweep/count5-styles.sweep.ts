import { it } from "vitest";
import { writeSweep } from "../transitionSweep";

for (const prop of ["ball", "club"] as const) {
  it(`5 ${prop} styles`, () => { writeSweep(5, prop, "styles"); }, 3_600_000);
}
