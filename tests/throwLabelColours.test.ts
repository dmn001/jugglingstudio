import { describe, expect, it } from "vitest";
import { LABEL_COLOURS, throwLabelColours } from "../src/scene/throwLabelColours";

describe("throw label colours", () => {
  it("colours each value in the order it comes, primaries first", () => {
    expect(throwLabelColours([4, 4, 1])).toEqual([
      { value: 4, colour: LABEL_COLOURS[0] },
      { value: 1, colour: LABEL_COLOURS[1] },
    ]);
    expect(throwLabelColours([6, 4, 5]).map(entry => entry.colour)).toEqual(LABEL_COLOURS.slice(0, 3));
    expect(throwLabelColours([])).toEqual([]);
  });

  it("starts the colours again after the last", () => {
    const values = Array.from({ length: LABEL_COLOURS.length + 2 }, (_, index) => index + 1);
    expect(throwLabelColours(values).map(entry => entry.colour)).toEqual([...LABEL_COLOURS, LABEL_COLOURS[0], LABEL_COLOURS[1]]);
  });
});
