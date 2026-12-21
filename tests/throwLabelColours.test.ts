import { describe, expect, it } from "vitest";
import { throwLabelColours } from "../src/scene/throwLabelColours";

const RED = "hsl(0, 100%, 65%)";
const YELLOW = "hsl(51, 100%, 65%)";
const BLUE = "hsl(210, 100%, 65%)";

describe("throw label colours", () => {
  it("runs from red for the highest throw to blue for the lowest, listed as written", () => {
    expect(throwLabelColours([4, 4, 1])).toEqual([{ value: 4, colour: RED }, { value: 1, colour: BLUE }]);
    expect(throwLabelColours([6, 4, 5])).toEqual([
      { value: 6, colour: RED },
      { value: 4, colour: BLUE },
      { value: 5, colour: YELLOW },
    ]);
    expect(throwLabelColours([3])).toEqual([{ value: 3, colour: RED }]);
    expect(throwLabelColours([])).toEqual([]);
  });

  it("gives every throw its own colour, however many there are", () => {
    const values = Array.from({ length: 12 }, (_, index) => index + 1);
    expect(new Set(throwLabelColours(values).map(entry => entry.colour)).size).toBe(12);
  });
});
