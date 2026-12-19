import { describe, expect, it } from "vitest";
import { parseSiteswap } from "../src/core/parseSiteswap";
import { validateSiteswap } from "../src/core/validateSiteswap";

describe("validateSiteswap", () => {
  it.each([
    ["3", 3],
    ["423", 3],
    ["441", 3],
    ["531", 3],
    ["534", 4],
  ])("accepts %s as a %i-ball pattern", (source, ballCount) => {
    expect(validateSiteswap(parseSiteswap(source))).toMatchObject({
      valid: true,
      ballCount,
    });
  });

  it("rejects a non-integer average", () => {
    expect(validateSiteswap(parseSiteswap("32"))).toMatchObject({ valid: false });
  });

  it("rejects zero-object siteswaps", () => {
    for (const source of ["0", "00", "(0,0)"]) {
      expect(validateSiteswap(parseSiteswap(source)), source).toMatchObject({ valid: false });
    }
  });

  it("rejects colliding landing slots", () => {
    expect(validateSiteswap(parseSiteswap("21"))).toMatchObject({ valid: false });
  });

  it("rejects a synchronous pattern that throws into a hand with no throw", () => {
    // (6x,0) sends the right hand's props to a left hand that never throws them on:
    // only its mirrored form (6x,0)* is a pattern, and building (6x,0) used to fail
    // deep inside the routine builder instead of saying so here.
    expect(validateSiteswap(parseSiteswap("(6x,0)"))).toMatchObject({ valid: false });
    expect(validateSiteswap(parseSiteswap("(4x,0)"))).toMatchObject({ valid: false });
    expect(validateSiteswap(parseSiteswap("(6x,0)*"))).toMatchObject({ valid: true, ballCount: 3 });
    expect(validateSiteswap(parseSiteswap("(4,0)"))).toMatchObject({ valid: true, ballCount: 2 });
  });

  it.each([
    ["(4,4)", 4],
    ["(4,2x)*", 3],
    ["(6x,4)(2,0)(2,4)*", 3],
    ["(6x,4)*", 5],
    ["(6,6)", 6],
  ])("accepts synchronous pattern %s as %i balls", (source, ballCount) => {
    expect(validateSiteswap(parseSiteswap(source))).toMatchObject({
      valid: true,
      ballCount,
    });
  });

  it.each(["5", "645", "744", "753", "8444", "97531"])(
    "accepts five-ball preset %s",
    (source) => {
      expect(validateSiteswap(parseSiteswap(source))).toMatchObject({
        valid: true,
        ballCount: 5,
      });
    },
  );
});
