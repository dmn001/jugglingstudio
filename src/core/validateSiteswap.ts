import type { ParsedSiteswap, ValidationResult } from "./types";

export function validateSiteswap(
  pattern: ParsedSiteswap,
): ValidationResult {
  if (pattern.synchronousPairs) {
    const period = pattern.synchronousPairs.length * 2;
    const total = pattern.values.reduce((sum, value) => sum + value, 0);
    const ballCount = total / period;
    if (!Number.isInteger(ballCount)) {
      return {
        valid: false,
        reason: `The synchronous average is ${ballCount.toFixed(2)}, not a whole number of balls.`,
      };
    }
    if (ballCount < 1) {
      return {
        valid: false,
        reason: "A siteswap must juggle at least one ball.",
      };
    }
    const landingKeys: string[] = [];
    const landingSlots: number[] = [];
    pattern.synchronousPairs.forEach((pair, pairIndex) => {
      const beat = pairIndex * 2;
      for (const [sourceHand, specification] of [
        ["right", pair.right],
        ["left", pair.left],
      ] as const) {
        if (specification.value === 0) continue;
        const destinationHand = specification.cross
          ? sourceHand === "left" ? "right" : "left"
          : sourceHand;
        const landingBeat = (beat + specification.value) % period;
        landingKeys.push(`${landingBeat}:${destinationHand}`);
        landingSlots.push(landingBeat);
      }
    });
    if (new Set(landingKeys).size !== landingKeys.length) {
      return {
        valid: false,
        reason: "Two or more synchronous throws land in the same hand at the same time.",
      };
    }
    // Every prop has to land in a hand that throws on that beat: (6x,0) sends the
    // right hand's props to a left hand that never throws them again, so it is only
    // a pattern with its mirror, (6x,0)*.
    const throwingKeys = new Set(pattern.synchronousPairs.flatMap((pair, pairIndex) =>
      ([["right", pair.right], ["left", pair.left]] as const)
        .filter(([, specification]) => specification.value !== 0)
        .map(([hand]) => `${pairIndex * 2}:${hand}`)));
    if (landingKeys.some(key => !throwingKeys.has(key))) {
      return {
        valid: false,
        reason: "A synchronous throw lands in a hand that has no throw on that beat.",
      };
    }
    return { valid: true, ballCount, landingSlots };
  }

  const period = pattern.values.length;
  const total = pattern.values.reduce((sum, value) => sum + value, 0);
  const ballCount = total / period;

  if (!Number.isInteger(ballCount)) {
    return {
      valid: false,
      reason: `The average throw is ${ballCount.toFixed(2)}, not a whole number of balls.`,
    };
  }
  if (ballCount < 1) {
    return {
      valid: false,
      reason: "A siteswap must juggle at least one ball.",
    };
  }

  const landingSlots = pattern.values.map(
    (value, index) => (index + value) % period,
  );

  if (new Set(landingSlots).size !== period) {
    return {
      valid: false,
      reason: "Two or more throws land on the same beat.",
    };
  }

  return { valid: true, ballCount, landingSlots };
}
