import type { FiveUp360 } from "./buildFiveUp360";
export type ThrowStyle = "standard" | "backcross" | "overhead" | "millsMess" | "albert" | "trebla";
export type Hand = "left" | "right";
/**
 * The way a throw goes: normal, up on the inside and down further out, as in a cascade or a fountain; reverse, up on
 * the outside and down on the inside; or column, straight up and down on the outside, which only a throw back to its own
 * hand can do.
 */
export type ThrowPath = "normal" | "reverse" | "column";

/** Per-slot throw customization (style, club spin, or path). */
export type ThrowOverride = {
  style?: Exclude<ThrowStyle, "millsMess">;
  spin?: number;
  path?: ThrowPath;
};

/** A way to keep a pattern's throws clear of each other that its usual paths do not give. */
export type ThrowLanes = {
  /** Metres forward for each throw in turn, over one round of the pattern, or two when its length is odd. */
  depths: readonly number[];
  /** Same-hand throws come down on the other side from where they went up, so one going up clears the one before it. */
  circling: boolean;
  /** Metres between where a column's throws go up and where they come down, still on the outside, so that two pass side by side. */
  columnGap: number;
};

export type SynchronousThrow = {
  value: number;
  cross: boolean;
};

export type SynchronousPair = {
  right: SynchronousThrow;
  left: SynchronousThrow;
};

export type ParsedSiteswap = {
  source: string;
  values: number[];
  synchronousPairs?: SynchronousPair[];
  /**
   * Positions in the pattern thrown to the outside column because of the hand that
   * throws them rather than their value: the three-object half shower is 33 with one
   * hand's throws over the top. Unset, the values decide (see outsideThrowValues).
   */
  outsideIndexes?: number[];
  /**
   * Per-slot overrides keyed by 0-based throw slot index (async: index into `values`;
   * sync: `2 * pairIndex` for left, `2 * pairIndex + 1` for right).
   */
  throwOverrides?: Record<number, ThrowOverride>;
  /** How its throws are kept apart when the overrides make them collide (see settleThrowLanes). */
  throwLanes?: ThrowLanes;
};

export type ValidationResult =
  | { valid: true; ballCount: number; landingSlots: number[] }
  | { valid: false; reason: string };

export type ThrowEvent = {
  style?: ThrowStyle;
  /** True when `style` came from a per-slot throw override and should not be overwritten by the pattern-wide style picker. */
  customStyle?: true;
  nextStyle?: ThrowStyle;
  /** A notated short hold, such as mixed async/sync 1x, that never leaves the hand. */
  hold?: boolean;
  /** A prop held before the routine began, so it can be thrown from settled hands. */
  openingHold?: boolean;
  /** Explicit spin count for this throw (club only); unset follows the selector. */
  spin?: number;
  /** Automatic outside release for the high side of a half-shower. */
  outside?: boolean;
  nextOutside?: boolean;
  /**
   * Thrown in a line whose throws all stay in their own hand (a fountain: 4, 6, 8, a6),
   * which opens each hand's column a little (see isFountainThrow in trajectory.ts).
   */
  fountain?: boolean;
  /** Caught on the inside because this hand has just thrown to the outside column. */
  catchInside?: boolean;
  /** Comes down on the other side from where it went up, whatever is thrown next: every reverse throw, and see ThrowLanes. */
  circling?: boolean;
  /** How far in from where it goes up an outside throw to its own hand comes down (see ThrowLanes). */
  columnGap?: number;
  beat: number;
  value: number;
  sourceHand: Hand;
  destinationHand: Hand;
  ballId: number;
  catchBeat: number;
  nextValue?: number;
  nextCatchBeat?: number;
  nextDestinationHand?: Hand;
  cross?: boolean;
  nextCross?: boolean;
  nextHold?: boolean;
  nextDepthOffset?: number;
  nextSynchronous?: boolean;
  /** One of two crossing throws of the same height made together, which would meet in the middle. */
  crossingPair?: true;
  nextCrossingPair?: boolean;
  /**
   * How many beats before its nominal catch the hand takes the prop, overriding
   * the value-based dwell. A cadence change can re-time a hand to throw again
   * within a beat, and the ordinary dwell would then put the next prop in a hand
   * that is still holding one.
   */
  dwellBeats?: number;
  /**
   * Beats the release is delayed by, on top of the throw's own timing. A cadence
   * change does not land the hands perfectly together: the hand that has been
   * throwing alone leads and the other catches up over the first pairs. Shifting
   * only the release keeps both props landing on the beat, so the follower's throw
   * just flies a little higher over a shorter arc.
   */
  staggerBeats?: number;
  secondsPerBeat?: number;
  /**
   * The tempo of the routine line the throw belongs to, as the routine was built. A jump
   * through the routine puts `secondsPerBeat` back to this rather than taking whatever tempo
   * is playing where it lands, so the throws in the air there fly as they do in playback.
   */
  lineSecondsPerBeat?: number;
  /**
   * Where the routine changes tempo while this throw is in the air. It is thrown to land in the
   * time that really leaves it, so it goes on under gravity as the pattern beneath it speeds up.
   */
  tempoChanges?: { beat: number; secondsPerBeat: number }[];
  /** Zero-based physical throw count in the current run. */
  throwIndex?: number;
  /** Zero-based slot index within the pattern that produced this throw. */
  patternSlot?: number;
  /** Which throw of the run this is, counted through every repeat of the pattern. A turn moves its beat, not this. */
  patternIndex?: number;
  /** How much of depthOffset the pattern itself gave it, rather than a turn or a style switch. */
  patternDepth?: number;
  /** Facing (yaw, radians) of the throw frame at release. */
  yaw?: number;
  /** Facing (yaw, radians) of the throw frame at the catch; defaults to `yaw`. */
  catchYaw?: number;
  /** Pattern size and skill are renderer annotations used by the error model. */
  patternBallCount?: number;
  competence?: number;
  /** The competence of this prop's next throw, where it differs. */
  nextCompetence?: number;
  /** How far from its catch a throw lands below 95 % skill, in metres (see skill.ts). */
  landingError?: { x: number; y: number; z: number };
  /** The landing error of this prop's next throw, which the hand carries it to. */
  nextLandingError?: { x: number; y: number; z: number };
  /** Lands too far off to reach, so the prop is dropped. */
  missed?: true;
  synchronous?: boolean;
  depthOffset?: number;
  patternScale?: number;
  /** A routine line's own settings, where its siteswap collides at the live ones. */
  fit?: PatternFit;
  /** The fit of this prop's next throw, which the hand carries it to. */
  nextFit?: PatternFit;
  /** Thrown without error: the routine line's siteswap only juggles clear at perfect throws. */
  perfect?: true;
};

/** The slider settings that place a pattern's throws and catches, in metres and beats. */
export type PatternFit = {
  patternScale: number;
  catchWidth: number;
  releaseWidth: number;
  crossingSpacing: number;
  dwell: number;
  /** Only for a Mills Mess that collides with its usual lanes. */
  millsDepth?: MillsDepth;
};

/** How far forward or back Mills Mess arcs are moved to pass in front of each other. */
export type MillsDepth = {
  /** Times the usual distance between the two hands' arcs. */
  handLanes: number;
  /** Metres forward for a throw on each beat of the three-beat wave (see millsMessRole). */
  slots: readonly [number, number, number];
};

export type Schedule = {
  fiveUp360?: FiveUp360;
  turns?: FiveUp360[];
  ballCount: number;
  events: ThrowEvent[];
  eventsByBall: Map<number, ThrowEvent[]>;
  routineShift?: number;
};
