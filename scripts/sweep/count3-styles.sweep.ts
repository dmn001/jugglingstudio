import { it } from "vitest";
import { writeSweep } from "../transitionSweep";

for (const prop of ["ball", "club"] as const) {
  it(`3 ${prop} styles`, () => { writeSweep(3, prop, "styles"); }, 3_600_000);
}
