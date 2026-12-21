/** The hues of the label colours from the highest throw to the lowest: red, orange, yellow, green, blue. */
const LABEL_HUES = [0, 33, 51, 130, 210];

/**
 * A colour for each throw value, by height: the highest red, the lowest blue, and any between
 * spread evenly along LABEL_HUES, so 6, 4 and 5 are as far apart as 9, 1 and 5. The values are
 * listed in the order they first come in `values`: 441 is 4 red, then 1 blue.
 */
export function throwLabelColours(values: readonly number[]): { value: number; colour: string }[] {
  const listed = [...new Set(values)];
  const highestFirst = [...listed].sort((a, b) => b - a);
  return listed.map(value => {
    const position = highestFirst.indexOf(value) / Math.max(highestFirst.length - 1, 1) * (LABEL_HUES.length - 1);
    const from = Math.floor(position);
    const to = Math.min(from + 1, LABEL_HUES.length - 1);
    const hue = LABEL_HUES[from] + (LABEL_HUES[to] - LABEL_HUES[from]) * (position - from);
    return { value, colour: `hsl(${Math.round(hue)}, 100%, 65%)` };
  });
}
