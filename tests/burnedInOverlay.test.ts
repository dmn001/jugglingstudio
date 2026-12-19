import { describe, expect, it } from "vitest";
import {
  catchCountBox,
  layoutTrickList,
  SIGN_OFF_FADE_SECONDS,
  SIGN_OFF_SECONDS,
  signOffOpacity,
  trickListBox,
  type OverlayGeometry,
  type OverlayMeasure,
  type OverlayTerm,
} from "../src/export/burnedInOverlay";

/**
 * A stand-in for a real font. The layout is only ever as right as its wrap, and no font can be
 * measured under vitest, so every character is a fixed share of the font size wide and the
 * rules are checked against that.
 */
const measure: OverlayMeasure = (text, fontSize) => text.length * fontSize * 0.55;

/** A frame at the picker's long side, shaped the way `orientedDimensions` shapes one. */
const landscape = (long: number): OverlayGeometry => ({
  width: long,
  height: Math.round((long * 9) / 16),
  portrait: false,
});

const portrait = (long: number): OverlayGeometry => ({
  width: Math.round((long * 9) / 16),
  height: long,
  portrait: true,
});

/** A short routine: the case that always fits the column whole, with names of real widths. */
const routineTerms: OverlayTerm[] = ["3 BALL", "423", "441", "531"].map(text => ({ text, done: true }));

/**
 * A routine whose lines reach the bottom of the room the count leaves at 1080p: ten lines of
 * names as wide as the widest a script writes, which is what the column has to hold and no more.
 */
const longRoutineTerms: OverlayTerm[] = [
  "3 BALL", "423", "441", "531", "5 CLUB", "645", "BACKCROSSES", "5-UP 360 x2", "720", "7 CLUB",
].map(text => ({ text, done: true }));

/** A list no frame holds whole: what the shrink and the drop rules are there for. */
function endlessTerms(count: number): OverlayTerm[] {
  const names = ["3 BALL", "5 CLUB", "BACKCROSSES", "5-UP 360 x2", "DB97531", "5-UP 720 x3"];
  return Array.from({ length: count }, (_, index) => ({
    text: names[index % names.length],
    done: index % 2 === 0,
  }));
}

/** The line boxes that fit under the count at a text size, which is what the column is held to. */
const roomFor = (geometry: OverlayGeometry, fontSize: number) => {
  const box = trickListBox(geometry);
  return Math.max(1, Math.floor((box.limit - box.top) / (fontSize * 1.15)));
};

describe("burned-in overlay layout", () => {
  it("puts one trick to a line, in the order they were juggled", () => {
    const layout = layoutTrickList(longRoutineTerms, landscape(1920), measure);
    expect(layout.lines.map(line => line.text)).toEqual(longRoutineTerms.map(term => term.text));
    // Nothing is joined or wrapped, so no line carries a separator or half a name.
    expect(layout.lines.some(line => line.text.includes(" + "))).toBe(false);
    expect(layout.hidden).toBe(0);
  });

  it("sizes from the frame's width, so 1080p and 4K lay out alike", () => {
    // Text is a share of the frame's width, so a 4K file is exactly twice the size of a 1080p one
    // and holds the same lines; a vertical frame's extra height buys more lines instead.
    const hd = layoutTrickList(routineTerms, landscape(1920), measure);
    const uhd = layoutTrickList(routineTerms, landscape(3840), measure);
    const short = layoutTrickList(routineTerms, portrait(1920), measure);
    const tall = layoutTrickList(routineTerms, portrait(3840), measure);
    expect(uhd.fontSize).toBe(hd.fontSize * 2);
    expect(tall.fontSize).toBe(short.fontSize * 2);
    expect(uhd.lines.length).toBe(hd.lines.length);
    expect(tall.lines.length).toBe(short.lines.length);
  });

  it("hangs the column off the catch count, sharing its left edge", () => {
    for (const geometry of [landscape(1920), landscape(3840), portrait(1920), portrait(3840)]) {
      const layout = layoutTrickList(routineTerms, geometry, measure);
      const count = catchCountBox(geometry);
      // Under the count, aligned with it, and clear of it: the count is the one thing above.
      expect(layout.top).toBeGreaterThanOrEqual(count.bottom);
      expect(trickListBox(geometry).x).toBe(count.x);
      expect(layout.lines.every(line => line.x === count.x)).toBe(true);
      expect(layout.lines[0].y).toBeGreaterThan(count.bottom);
    }
  });

  it("keeps the column in the top left, well clear of where the juggler is", () => {
    // The whole point of the column: it grows into the left edge, the one part of the frame a
    // centred juggler never uses. So it must stay in the upper left rather than walk down the
    // frame, which is what a long routine used to do at the bottom of it.
    for (const geometry of [landscape(1920), landscape(3840), portrait(1920), portrait(3840)]) {
      const layout = layoutTrickList(longRoutineTerms, geometry, measure);
      const box = trickListBox(geometry);
      const widths = layout.lines.map(line => measure(line.text, layout.fontSize));
      const rightEdge = Math.max(...layout.lines.map((line, index) => line.x + widths[index]));
      const lastLineBoxBottom = box.top + layout.lines.length * layout.fontSize * 1.15;
      expect(rightEdge).toBeLessThan(geometry.width * 0.45);
      expect(lastLineBoxBottom).toBeLessThanOrEqual(box.limit);
      // The column stays in the frame's upper half: the bottom quarter is where a Short's own
      // caption sits, and the left edge is what keeps it off the juggler.
      expect(box.limit).toBeLessThan(geometry.height * 0.8);
    }
  });

  it("keeps every line inside the frame and inside the column's own width", () => {
    for (const geometry of [landscape(1920), landscape(3840), portrait(1920), portrait(3840)]) {
      const layout = layoutTrickList(longRoutineTerms, geometry, measure);
      const box = trickListBox(geometry);
      for (const line of layout.lines) {
        const width = measure(line.text, layout.fontSize);
        expect(width).toBeLessThanOrEqual(box.contentWidth);
        expect(line.x).toBeGreaterThan(0);
        expect(line.x + width).toBeLessThan(geometry.width);
      }
    }
  });

  it("holds the column to the lines the room under the count allows", () => {
    const wide = layoutTrickList(endlessTerms(24), landscape(1920), measure);
    const tall = layoutTrickList(endlessTerms(24), portrait(1920), measure);
    expect(wide.lines.length).toBeLessThanOrEqual(roomFor(landscape(1920), wide.fontSize));
    expect(tall.lines.length).toBeLessThanOrEqual(roomFor(portrait(1920), tall.fontSize));
    // A vertical frame's own height is what buys it more lines for the same routine.
    expect(roomFor(portrait(1920), tall.fontSize))
      .toBeGreaterThan(roomFor(landscape(1920), wide.fontSize));
  });

  it("drops the top-left block a line clear of the player's own corner", () => {
    // A phone player puts its back button in that corner - YouTube over a Short - so the count,
    // and the column hanging under it, starts about one line of the count's text below the edge.
    for (const geometry of [landscape(1920), landscape(3840), portrait(1920), portrait(3840)]) {
      const count = catchCountBox(geometry);
      expect(count.top).toBeGreaterThan(count.fontSize * 1.1);
      expect(count.top).toBeLessThan(geometry.height * 0.13);
      expect(layoutTrickList(routineTerms, geometry, measure).top).toBeGreaterThanOrEqual(count.bottom);
    }
  });

  it("keeps a short list at its full size", () => {
    const geometry = landscape(1920);
    const layout = layoutTrickList([{ text: "3 BALL", done: true }], geometry, measure);
    expect(layout.lines.length).toBe(1);
    expect(layout.hidden).toBe(0);
    expect(layout.fontSize).toBeGreaterThan(0);
    // The base size is a share of the frame's width, so 4K is exactly twice 1080p.
    const uhd = layoutTrickList([{ text: "3 BALL", done: true }], landscape(3840), measure);
    expect(uhd.fontSize).toBe(layout.fontSize * 2);
  });

  it("shrinks the text before dropping any trick", () => {
    const geometry = landscape(1920);
    // A one-line list is never shrunk, so its size is the base a longer list starts from.
    const base = layoutTrickList([{ text: "3 BALL", done: true }], geometry, measure).fontSize;
    // Thirteen lines do not fit at that size, and they do fit once the text has shrunk - so none
    // of them is dropped: the shrink is what pays for a list a little too long for the frame.
    const layout = layoutTrickList(endlessTerms(13), geometry, measure);
    expect(layout.hidden).toBe(0);
    expect(layout.fontSize).toBeLessThan(base);
    expect(layout.lines.length).toBeLessThanOrEqual(roomFor(geometry, layout.fontSize));
  });

  it("drops the front of a list no frame can hold, and stands in for it", () => {
    const geometry = landscape(1920);
    const terms = endlessTerms(80);
    const layout = layoutTrickList(terms, geometry, measure);
    expect(layout.hidden).toBeGreaterThan(0);
    // The ellipsis is a line like the rest, and the column reads up to the last trick that landed:
    // the newest are at the bottom, so the oldest go first.
    expect(layout.lines[0].text).toBe("…");
    expect(layout.lines[0].ellipsis).toBe(true);
    expect(layout.lines[layout.lines.length - 1].text).toBe(terms[terms.length - 1].text);
    expect(layout.lines.length).toBeLessThanOrEqual(roomFor(geometry, layout.fontSize));
  });

  it("gives a vertical frame a narrower column, for a Short's own controls", () => {
    // The rule that keeps a Short readable: its right edge carries the app's controls, so a
    // vertical column keeps far more of the frame's width free than a landscape one.
    const wide = trickListBox(landscape(1920));
    const tall = trickListBox(portrait(1920));
    expect(tall.contentWidth / 1080).toBeLessThan(wide.contentWidth / 1920);
  });

  it("draws the count and the column inside the frame", () => {
    for (const geometry of [landscape(1920), landscape(3840), portrait(1920), portrait(3840)]) {
      const box = catchCountBox(geometry);
      expect(box.x).toBeGreaterThan(0);
      expect(box.bottom).toBeLessThan(geometry.height);
      const layout = layoutTrickList(routineTerms, geometry, measure);
      for (const line of layout.lines) {
        expect(line.y).toBeLessThan(trickListBox(geometry).limit);
        expect(line.y).toBeGreaterThan(0);
      }
    }
  });
});

describe("the sign-off the list fades out over", () => {
  it("holds the finished list at full strength, then ramps it away", () => {
    const hold = SIGN_OFF_SECONDS - SIGN_OFF_FADE_SECONDS;
    expect(signOffOpacity(0)).toBe(1);
    expect(signOffOpacity(hold)).toBe(1);
    // Halfway through the fade, half the strength.
    expect(signOffOpacity(hold + SIGN_OFF_FADE_SECONDS / 2)).toBeCloseTo(0.5, 9);
    expect(signOffOpacity(SIGN_OFF_SECONDS)).toBe(0);
  });

  it("clamps either side of the tail", () => {
    // A frame past the tail draws nothing rather than a negative alpha, and the fade is behind
    // the hold, so nothing before it is dimmed at all.
    expect(signOffOpacity(-1)).toBe(1);
    expect(signOffOpacity(SIGN_OFF_SECONDS + 5)).toBe(0);
    expect(SIGN_OFF_SECONDS).toBeGreaterThan(SIGN_OFF_FADE_SECONDS);
  });
});
