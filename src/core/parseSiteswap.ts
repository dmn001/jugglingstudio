import type { ParsedSiteswap, SynchronousPair } from "./types";

export function parseSiteswap(input: string): ParsedSiteswap {
  const source = input.replace(/\s+/g, "").toLowerCase();

  if (source.length === 0) {
    throw new Error("Enter a siteswap pattern.");
  }

  if (source.includes("[") || source.includes("]")) {
    throw new Error("Multiplex siteswaps such as [33] are not supported yet.");
  }
  if (source.includes("<") || source.includes(">")) {
    throw new Error("Passing siteswaps such as <3|3> are not supported yet.");
  }
  if (source.includes("!")) {
    throw new Error(
      "Mixed synchronous/asynchronous '!' notation is not supported in a single siteswap. Put synchronous and asynchronous patterns on separate lines in a routine instead.",
    );
  }

  if (/^[0-9a-z]+$/.test(source)) {
    if (/[0-9]x/.test(source)) {
      throw new Error(
        "Crossing 'x' notation is only used inside synchronous pairs such as (6x,4)*. In asynchronous siteswaps, odd throws cross automatically and even throws stay in the same hand.",
      );
    }
    return {
      source,
      values: [...source].map((character) => parseInt(character, 36)),
    };
  }

  if (/\(\d{2,}x?,|,\d{2,}x?\)/.test(source)) {
    throw new Error(
      "Use single base-36 letters for throws of 10 or higher inside synchronous pairs (a=10, c=12; for example (a,8)).",
    );
  }

  const pairPattern = /\(([02468acegikmoqsuwy]x?),([02468acegikmoqsuwy]x?)\)/gy;
  const pairs: SynchronousPair[] = [];
  let pendingGroup: SynchronousPair[] = [];
  let cursor = 0;

  while (cursor < source.length) {
    if (source[cursor] === "*") {
      if (pendingGroup.length === 0) {
        pairs.length = 0;
        break;
      }
      const mirrored = pendingGroup.map((pair) => ({
        right: pair.left,
        left: pair.right,
      }));
      pairs.push(...pendingGroup, ...mirrored);
      pendingGroup = [];
      cursor += 1;
      continue;
    }
    pairPattern.lastIndex = cursor;
    const match = pairPattern.exec(source);
    if (!match) {
      pairs.length = 0;
      pendingGroup = [];
      break;
    }
    const parseThrow = (token: string) => ({
      value: parseInt(token[0], 36),
      cross: token.endsWith("x"),
    });
    // Pair notation is written from the performer's left to right. The
    // performer's left appears on the viewer's right in the front camera.
    pendingGroup.push({ left: parseThrow(match[1]), right: parseThrow(match[2]) });
    cursor = pairPattern.lastIndex;
  }
  pairs.push(...pendingGroup);

  if (pairs.length === 0 || cursor !== source.length) {
    throw new Error(
      "Use asynchronous digits or letters (a=10, b=11; for example db97531) or synchronous pairs such as (6x,4).",
    );
  }
  return {
    source,
    values: pairs.flatMap((pair) => [pair.left.value, pair.right.value]),
    synchronousPairs: pairs,
  };
}
