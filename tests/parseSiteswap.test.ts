import { describe, expect, it } from "vitest";
import { parseSiteswap } from "../src/core/parseSiteswap";

describe("parseSiteswap", () => {
  it("parses a trimmed digit pattern", () => {
    expect(parseSiteswap(" 531 ")).toEqual({ source: "531", values: [5, 3, 1] });
  });

  it("rejects empty input", () => {
    expect(() => parseSiteswap("  ")).toThrow("Enter a siteswap pattern");
  });

  it("parses synchronous pairs and crossing throws", () => {
    expect(parseSiteswap(" (6x, 4)(4, 6x) ")).toMatchObject({
      source: "(6x,4)(4,6x)",
      values: [6, 4, 4, 6],
      synchronousPairs: [
        { left: { value: 6, cross: true }, right: { value: 4, cross: false } },
        { left: { value: 4, cross: false }, right: { value: 6, cross: true } },
      ],
    });
  });

  it("expands synchronous star notation by mirroring the pair", () => {
    expect(parseSiteswap("(6x,4)*")).toMatchObject({
      values: [6, 4, 4, 6],
      synchronousPairs: [
        { left: { value: 6, cross: true }, right: { value: 4, cross: false } },
        { left: { value: 4, cross: false }, right: { value: 6, cross: true } },
      ],
    });
  });

  it("expands synchronous star notation by mirroring a pair sequence", () => {
    expect(parseSiteswap("(6x,4)(2,0)(2,4)*")).toMatchObject({
      values: [6, 4, 2, 0, 2, 4, 4, 6, 0, 2, 4, 2],
      synchronousPairs: [
        { left: { value: 6, cross: true }, right: { value: 4, cross: false } },
        { left: { value: 2, cross: false }, right: { value: 0, cross: false } },
        { left: { value: 2, cross: false }, right: { value: 4, cross: false } },
        { left: { value: 4, cross: false }, right: { value: 6, cross: true } },
        { left: { value: 0, cross: false }, right: { value: 2, cross: false } },
        { left: { value: 4, cross: false }, right: { value: 2, cross: false } },
      ],
    });
  });

  it("expands compound starred synchronous sequences", () => {
    expect(parseSiteswap("(4,2x)*(6x,4)*")).toMatchObject({
      values: [4, 2, 2, 4, 6, 4, 4, 6],
      synchronousPairs: [
        { left: { value: 4, cross: false }, right: { value: 2, cross: true } },
        { left: { value: 2, cross: true }, right: { value: 4, cross: false } },
        { left: { value: 6, cross: true }, right: { value: 4, cross: false } },
        { left: { value: 4, cross: false }, right: { value: 6, cross: true } },
      ],
    });
    expect(parseSiteswap("(4,2x)*(4,4)")).toMatchObject({
      values: [4, 2, 2, 4, 4, 4],
    });
    expect(() => parseSiteswap("(4,4)**")).toThrow("synchronous pairs");
  });

  it("gives targeted errors for unsupported notations and async x", () => {
    expect(() => parseSiteswap("[33]")).toThrow("Multiplex");
    expect(() => parseSiteswap("<3|3>")).toThrow("Passing");
    expect(() => parseSiteswap("(4,2x)!")).toThrow("Mixed synchronous/asynchronous");
    expect(() => parseSiteswap("(10,8)")).toThrow("base-36");
    expect(() => parseSiteswap("4x")).toThrow("Crossing 'x' notation");
    expect(() => parseSiteswap("5x1")).toThrow("Crossing 'x' notation");
  });

  it("rejects malformed synchronous notation", () => {
    expect(() => parseSiteswap("(5,4)")).toThrow("synchronous pairs");
  });
});
