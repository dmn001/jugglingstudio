export function splitSiteswapSequence(input: string): string[] {
  const patterns: string[] = [];
  let depth = 0;
  let start = 0;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    if (depth < 0) {
      throw new Error("A synchronous pair has an unmatched closing parenthesis.");
    }
    if (character === "," && depth === 0) {
      const pattern = input.slice(start, index).trim();
      if (pattern.length > 0) patterns.push(pattern);
      start = index + 1;
    }
  }

  if (depth !== 0) {
    throw new Error("A synchronous pair has an unmatched opening parenthesis.");
  }
  const finalPattern = input.slice(start).trim();
  if (finalPattern.length > 0) patterns.push(finalPattern);
  return patterns;
}
