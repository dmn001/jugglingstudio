/**
 * The label colours, in the order they are handed out: the primaries first, then colours as
 * far from them and from each other as can be, so neighbours in a pattern never look alike.
 * All bright enough to read on the labels' dark disc.
 */
export const LABEL_COLOURS = [
  "#ff4d4d", // red
  "#4da6ff", // blue
  "#ffe14d", // yellow
  "#4cd964", // green
  "#ff5ce1", // magenta
  "#3fe0e0", // cyan
  "#ff9f1a", // orange
  "#ffffff", // white
] as const;

/**
 * A colour for each throw value, in the order the values come in `values`: the first red, the
 * next blue, then yellow and on through LABEL_COLOURS, starting again after the last. Given a
 * siteswap's values as written, 441 is 4 red and 1 blue.
 */
export function throwLabelColours(values: readonly number[]): { value: number; colour: string }[] {
  const order: { value: number; colour: string }[] = [];
  for (const value of values) {
    if (order.some(entry => entry.value === value)) continue;
    order.push({ value, colour: LABEL_COLOURS[order.length % LABEL_COLOURS.length] });
  }
  return order;
}
