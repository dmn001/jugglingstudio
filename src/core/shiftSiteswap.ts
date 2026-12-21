import { parseSiteswap } from "./parseSiteswap";
import { splitSiteswapSequence } from "./splitSiteswapSequence";
import { validateSiteswap } from "./validateSiteswap";

/**
 * The same pattern with `amount` added to every throw, which is that many more props:
 * (6x,4)* becomes (8x,6)*, then (ax,8)*. Undefined when there is no such pattern.
 */
export function shiftSiteswap(source: string, amount: 2 | -2): string | undefined {
  try {
    const shifted = splitSiteswapSequence(source).map(part => {
      const pattern = parseSiteswap(part);
      if (!validateSiteswap(pattern).valid) return undefined;
      // Inside a pair an x is the crossing mark; anywhere else it is a throw of 33.
      const throws = pattern.synchronousPairs ? /[0-9a-wyz]x?/g : /[0-9a-z]/g;
      let possible = true;
      const next = pattern.source.replace(throws, token => {
        const value = parseInt(token[0], 36) + amount;
        const cross = token.slice(1);
        // An empty hand cannot cross, and z (35) is the highest throw there is a letter for.
        if (value < 0 || value > 35 || (value === 0 && cross)) possible = false;
        return value.toString(36) + cross;
      });
      return possible && validateSiteswap(parseSiteswap(next)).valid ? next : undefined;
    });
    return shifted.length === 0 || shifted.includes(undefined) ? undefined : shifted.join(", ");
  } catch {
    return undefined;
  }
}
