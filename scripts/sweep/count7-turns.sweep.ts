import { it } from "vitest";
import { writeSweep } from "../transitionSweep";

for (const prop of ["ball", "club"] as const) {
  it(`7 ${prop} turns`, () => { writeSweep(7, prop, "turns"); }, 3_600_000);
}
