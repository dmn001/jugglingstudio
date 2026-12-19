import { it } from "vitest";
import { writeSweep } from "../transitionSweep";

for (const prop of ["ball", "club"] as const) {
  it(`9 ${prop} styles`, () => { writeSweep(9, prop, "styles"); }, 3_600_000);
}
