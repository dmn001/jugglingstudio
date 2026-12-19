/**
 * The routine's stage overlay, burned into the exported frame.
 *
 * The trick list and the catch count are DOM elements over the WebGL canvas, so an encoded
 * frame - which is the canvas alone - has never carried them. This module lays the same two
 * things out in frame pixels so an export can draw them onto the canvas the writer reads.
 *
 * The list is a **column down the left edge, under the catch count, one trick to a line**. The
 * stage can afford a run of names strung along the bottom of the frame because the eye is on the
 * juggler and the run is over a strip of floor; a burned-in list has to sit somewhere that does
 * not cover the performer, and the left edge is the one part of the frame a centred juggler never
 * uses - a column there grows into the only space that is reliably empty, and a line per trick
 * means a name is never measured against the frame's width to decide where it goes.
 *
 * The text is sized from the frame's **width**, never its height: that keeps a 1080p file and a
 * 4K one identical in proportion, and a 9:16 frame's extra height becomes more room for lines
 * rather than bigger text - which is what a vertical video wants, since its lines are the shortest
 * of any shape.
 *
 * The layout is pure - it measures through the callback it is given - so the shrink and drop rules
 * can be tested without a canvas. Only `draw*` and `contextMeasure` need one.
 */

/** One trick as the overlay writes it: the label the list shows, and whether it has landed. */
export type OverlayTerm = { text: string; done: boolean; ellipsis?: boolean };

/**
 * The frame the overlay is drawn into, and whether it is watched as a Short. The flag is the
 * caller's, not `height > width`: a two-view pass draws each tall half of a 16:9 frame, and
 * those halves are not Shorts, so the outer-edge insets a phone app needs do not apply to them.
 */
export type OverlayGeometry = { width: number; height: number; portrait: boolean };

/** A term measured through a 2D context, so the layout sizes against the real font. */
export type OverlayMeasure = (text: string, fontSize: number) => number;

/** One line of the column where it goes in the frame, so a caller only has to fill text. */
export type OverlayTermBox = {
  text: string;
  done: boolean;
  ellipsis: boolean;
  /** Left edge of the line, in frame pixels. Every line shares the column's own left edge. */
  x: number;
  /** Baseline of the line, in frame pixels. */
  y: number;
};

/** The column as it stands in one frame: its lines, and how much of the list is missing. */
export type OverlayLayout = {
  fontSize: number;
  /** One trick to a line, top to bottom, in the order they were juggled. */
  lines: OverlayTermBox[];
  /** Terms left out of the front of the list, stood in for by a leading ellipsis. */
  hidden: number;
  /** Top of the column's first line box, for a caller that wants to check it clears something. */
  top: number;
};

/** The catch count's own box, so the list can be kept clear of it and a test can check that. */
export type CatchCountBox = {
  fontSize: number;
  x: number;
  baseline: number;
  top: number;
  bottom: number;
};

/** Before the front of the list is dropped, the text shrinks to this much of its size. */
const FONT_FLOOR_RATIO = 0.72;
/** Trick text as a share of the frame's width. The stage's own `clamp(1rem, 2.1vw, 1.7rem)`
 *  lands between 2.1 and 2.5 per cent of a 1080-wide stage; this sits a little above it, so a
 *  burned-in line reads at a glance on a phone as well as on a desktop. */
const TRICK_FONT_RATIO = 0.026;
/** The column's own right inset. A Short's column of controls takes the right edge of the frame,
 *  so a vertical list keeps well clear of it; a landscape one only keeps clear of the edge. */
const LIST_RIGHT_INSET_RATIO = 0.06;
const PORTRAIT_LIST_RIGHT_INSET_RATIO = 0.2;
/** How far down the frame the column may run, as a share of its height. The lines stack from the
 *  top left, so this is what stops a routine with a dozen lines walking down the frame: a Short's
 *  caption and profile block own its lowest fifth. A landscape frame has nothing over its lowest
 *  quarter but the progress bar, so its column may run further - what keeps the list off the
 *  juggler is that it is at the left edge, not how far down it stops. */
const LIST_LIMIT_RATIO = 0.76;
const PORTRAIT_LIST_LIMIT_RATIO = 0.62;
/** CSS `line-height: 1.15`, and where a baseline sits in that line box: the box is 1.15 em
 *  tall and roughly 0.32 em of it hangs below the alphabetic baseline. */
const LINE_HEIGHT_RATIO = 1.15;
const BASELINE_IN_LINE = 0.72;
/** CSS `letter-spacing: 0.03em` inside a name. */
const LETTER_SPACING_RATIO = 0.03;
/** The catch count's own size, about the stage's `3rem` on a 1080-wide stage. */
const CATCH_FONT_RATIO = 0.04;
const CATCH_TOP_RATIO = 0.035;
/**
 * Lines of the count's own text its box is pushed down from the frame's top edge by, on top of
 * that inset. The top-left corner of a video a phone plays belongs to the player: YouTube puts its
 * back button there over a Short, and it reaches about a line into the picture, so the count - and
 * the column hanging under it - starts clear of it.
 */
const CATCH_TOP_CLEARANCE_LINES = 1;
const CATCH_LEFT_RATIO = 0.03;
const CATCH_PORTRAIT_LEFT_RATIO = 0.06;
const BASELINE_IN_CATCH = 0.8;
const CATCH_BOX_HEIGHT_RATIO = 1.25;
/** Clear space kept between the bottom of the count and the first line of the column. */
const CATCH_GAP_RATIO = 0.02;

const TRICK_COLOR = "#ffffff";
const DONE_COLOR = "#3ee06a";
const DROPPED_COLOR = "#ff5964";
const OUTLINE_COLOR = "rgba(0, 0, 0, 0.9)";
const SHADOW_COLOR = "rgba(0, 0, 0, 0.6)";

/** The stack the stylesheet names first, so a burned-in frame reads like the stage. */
const FONT_STACK = 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

/**
 * How long the pass runs past the routine's own last beat, and so how long the finished list is
 * held on screen. It is not decoration: a script's last line ends when the routine ends, so a
 * pass that stopped on that beat would end one frame before its own last trick turned green -
 * the stage only shows it because live playback keeps the clock running. Zero would cut the
 * file one frame short of the green.
 */
export const SIGN_OFF_SECONDS = 1;
/**
 * The last part of that hold, over which the list fades away, so the file does not end on a hard
 * cut of the text. Zero holds the finished list at full strength to the last frame instead.
 */
export const SIGN_OFF_FADE_SECONDS = 0.4;

/**
 * How strongly the list is drawn `elapsedSeconds` into the sign-off hold: full strength until
 * the fade starts, then a straight ramp to nothing at the end of it. Clamped at both ends, so a
 * frame past the tail draws a fully transparent list rather than a negative alpha.
 */
export function signOffOpacity(elapsedSeconds: number): number {
  if (SIGN_OFF_FADE_SECONDS <= 0 || elapsedSeconds <= SIGN_OFF_SECONDS - SIGN_OFF_FADE_SECONDS) return 1;
  if (elapsedSeconds >= SIGN_OFF_SECONDS) return 0;
  return (SIGN_OFF_SECONDS - elapsedSeconds) / SIGN_OFF_FADE_SECONDS;
}

/** The font a trick line is measured and drawn in. Uppercase is the caller's, as the CSS does it. */
export function trickFont(fontSize: number): string {
  return `900 ${fontSize}px ${FONT_STACK}`;
}

/** The font the catch count is measured and drawn in. */
export function catchCountFont(fontSize: number): string {
  return `700 ${fontSize}px ${FONT_STACK}`;
}

/** Puts a context in the state a trick line is measured in, spacing included. */
export function configureTrickText(context: CanvasRenderingContext2D, fontSize: number): void {
  context.font = trickFont(fontSize);
  context.letterSpacing = `${fontSize * LETTER_SPACING_RATIO}px`;
}

/** A measure backed by a context, so a layout sizes against that context's own metrics. */
export function contextMeasure(context: CanvasRenderingContext2D): OverlayMeasure {
  return (text, fontSize) => {
    configureTrickText(context, fontSize);
    return context.measureText(text).width;
  };
}

/** The list's font at a share of the frame's width, which is what a line's width is measured in. */
function baseFontSize(geometry: OverlayGeometry): number {
  return Math.max(1, Math.round(geometry.width * TRICK_FONT_RATIO));
}

/** The smallest the list's font may shrink to before the front of it is dropped. */
function fontSizeFloor(geometry: OverlayGeometry): number {
  return Math.max(1, Math.round(baseFontSize(geometry) * FONT_FLOOR_RATIO));
}

function lineHeightFor(fontSize: number): number {
  return fontSize * LINE_HEIGHT_RATIO;
}

/** Where the catch count sits in a frame: top left, clear of the edge and of the list. */
export function catchCountBox(geometry: OverlayGeometry): CatchCountBox {
  const fontSize = Math.max(1, Math.round(geometry.width * CATCH_FONT_RATIO));
  const top = geometry.height * CATCH_TOP_RATIO + fontSize * LINE_HEIGHT_RATIO * CATCH_TOP_CLEARANCE_LINES;
  return {
    fontSize,
    x: geometry.width * (geometry.portrait ? CATCH_PORTRAIT_LEFT_RATIO : CATCH_LEFT_RATIO),
    top,
    baseline: top + fontSize * BASELINE_IN_CATCH,
    bottom: top + fontSize * CATCH_BOX_HEIGHT_RATIO,
  };
}

/**
 * The column's own box: the left edge it shares with the count, how wide a line may be, where it
 * starts, and how far down it may run. The rest of the frame is the juggler's.
 */
export function trickListBox(geometry: OverlayGeometry): {
  x: number;
  contentWidth: number;
  top: number;
  limit: number;
} {
  const count = catchCountBox(geometry);
  const x = count.x;
  const rightInset = geometry.width * (geometry.portrait ? PORTRAIT_LIST_RIGHT_INSET_RATIO : LIST_RIGHT_INSET_RATIO);
  return {
    x,
    contentWidth: Math.max(1, geometry.width - x - rightInset),
    // The column starts under the count, which is the one thing above it.
    top: count.bottom + geometry.height * CATCH_GAP_RATIO,
    limit: geometry.height * (geometry.portrait ? PORTRAIT_LIST_LIMIT_RATIO : LIST_LIMIT_RATIO),
  };
}

/** Stands in for the tricks the list had no room for. */
const ELLIPSIS_TERM: OverlayTerm = { text: "…", done: false, ellipsis: true };

/** Where each line of the column sits: one left edge, one baseline per line box. */
function placeLines(
  terms: readonly OverlayTerm[],
  geometry: OverlayGeometry,
  fontSize: number,
): OverlayTermBox[] {
  const lineHeight = lineHeightFor(fontSize);
  const box = trickListBox(geometry);
  return terms.map((term, index) => ({
    text: term.text,
    done: term.done,
    ellipsis: term.ellipsis === true,
    x: box.x,
    y: box.top + lineHeight * (index + BASELINE_IN_LINE),
  }));
}

/**
 * The list at a beat, laid out for one frame as a column.
 *
 * A list that does not fit - too many lines for the space under the count, or a single name too
 * wide for the frame - is first made to fit by shrinking the text towards its floor, and only then
 * by dropping terms off the front: the latest tricks are what the run is about, and in a column
 * they are the ones at the bottom, so what is shown always reads up to the last trick that landed.
 * What was dropped is reported as `hidden`, and the ellipsis that stands in for it is the column's
 * first line rather than something painted into the margin.
 */
export function layoutTrickList(
  terms: readonly OverlayTerm[],
  geometry: OverlayGeometry,
  measure: OverlayMeasure,
): OverlayLayout {
  const box = trickListBox(geometry);
  const floorFont = fontSizeFloor(geometry);
  let fontSize = baseFontSize(geometry);
  let hidden = 0;
  let visible: readonly OverlayTerm[] = terms;
  for (;;) {
    visible = hidden === 0 ? terms : [ELLIPSIS_TERM, ...terms.slice(hidden)];
    // One trick to a line, so the lines that fit are what the room under the count allows, and a
    // name too wide for the frame has to be shrunk rather than wrapped: a name is one unit.
    const room = Math.max(1, Math.floor((box.limit - box.top) / lineHeightFor(fontSize)));
    const tooWide = visible.some(term => measure(term.text, fontSize) > box.contentWidth);
    if (visible.length <= room && !tooWide) break;
    if (fontSize > floorFont) {
      fontSize = Math.max(floorFont, Math.round(fontSize * 0.9));
      continue;
    }
    // One term is always kept: cutting the last trick would empty the overlay.
    const spare = terms.length - 1 - hidden;
    if (spare < 1) break;
    // A line's worth of the front at a time rather than a term at a time, so a long list is not
    // measured over and over on its way to the same answer.
    const overflow = Math.ceil(((terms.length - hidden) * (visible.length - room)) / visible.length);
    hidden += Math.min(spare, Math.max(1, overflow));
  }
  return {
    fontSize,
    lines: placeLines(visible, geometry, fontSize),
    hidden,
    top: box.top,
  };
}

/** Draws the column: white while a trick runs, green once it has landed, all red after a drop. */
export function drawTrickList(
  context: CanvasRenderingContext2D,
  layout: OverlayLayout,
  dropped: boolean,
  opacity = 1,
): void {
  configureTrickText(context, layout.fontSize);
  context.globalAlpha = opacity;
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
  context.lineWidth = Math.max(1, layout.fontSize * 0.12);
  context.strokeStyle = OUTLINE_COLOR;
  context.shadowColor = SHADOW_COLOR;
  context.shadowBlur = layout.fontSize * 0.5;
  context.shadowOffsetY = layout.fontSize * 0.2;
  for (const line of layout.lines) {
    context.fillStyle = dropped
      ? DROPPED_COLOR
      : line.done && !line.ellipsis
        ? DONE_COLOR
        : TRICK_COLOR;
    // An outline and a soft shadow: what the stage's own list leans on to stay readable
    // over a bright sky.
    context.strokeText(line.text, line.x, line.y);
    context.fillText(line.text, line.x, line.y);
  }
  // The shadow belongs to the list, not to whatever is drawn after it.
  context.shadowBlur = 0;
  context.shadowOffsetY = 0;
  context.globalAlpha = 1;
}

/** Draws the catch count in the top left, in the same white the stage shows it in. */
export function drawCatchCount(
  context: CanvasRenderingContext2D,
  count: number,
  geometry: OverlayGeometry,
): void {
  const box = catchCountBox(geometry);
  context.font = catchCountFont(box.fontSize);
  context.letterSpacing = "0px";
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
  context.lineWidth = Math.max(1, box.fontSize * 0.1);
  context.strokeStyle = OUTLINE_COLOR;
  context.shadowColor = SHADOW_COLOR;
  context.shadowBlur = box.fontSize * 0.4;
  context.shadowOffsetY = box.fontSize * 0.15;
  context.fillStyle = TRICK_COLOR;
  const text = String(count);
  context.strokeText(text, box.x, box.baseline);
  context.fillText(text, box.x, box.baseline);
  context.shadowBlur = 0;
  context.shadowOffsetY = 0;
}
