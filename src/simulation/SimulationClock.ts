/**
 * How fast an eased tempo change moves, in BPM for each beat played. A throw takes the
 * tempo it was thrown at, so a sudden change put two throws of the same height a beat
 * apart at different speeds: slowing 9 clubs from 285 to 245 BPM when switching to
 * backcrosses sent the next 9 up fast enough to catch the one before it in mid-air.
 * Moving at most this much per beat keeps neighbouring throws alike; twice as fast was
 * still clear of collisions for 3 to 9 balls or clubs in every style, and for tempo jumps
 * of 30% either way.
 */
export const TEMPO_EASE_BPM_PER_BEAT = 10;

export class SimulationClock {
  beat = 0;
  playing = true;
  speed = 1;

  private currentTempo = 130;
  /** Where an eased change is heading, while one is under way. */
  private easingTo: number | undefined;

  private previousTime = performance.now();

  /** The tempo now. Setting it changes it at once and stops any ease. */
  get tempo(): number {
    return this.currentTempo;
  }

  set tempo(value: number) {
    this.currentTempo = value;
    this.easingTo = undefined;
  }

  /** The tempo the clock is at or heading to. */
  get targetTempo(): number {
    return this.easingTo ?? this.currentTempo;
  }

  /**
   * Moves to a new tempo gradually as the beats play, for a change made while props are
   * in the air: the tempo slider, or a throw style's own tempo. A new pattern or a
   * routine's line sets `tempo` directly.
   */
  easeTempoTo(value: number): void {
    this.easingTo = value === this.currentTempo ? undefined : value;
  }

  update(now = performance.now()): number {
    const elapsedSeconds = Math.min((now - this.previousTime) / 1000, 0.1);
    this.previousTime = now;

    if (this.playing) {
      this.advance(elapsedSeconds * (this.currentTempo / 60) * this.speed);
    }
    return this.beat;
  }

  reset(): void {
    this.beat = 0;
    this.previousTime = performance.now();
  }

  stepFrame(framesPerSecond = 60): number {
    if (this.playing) {
      return this.beat;
    }
    const frameRate = Number.isFinite(framesPerSecond)
      ? Math.max(framesPerSecond, 1)
      : 60;
    this.advance((this.currentTempo / 60) * this.speed / frameRate);
    return this.beat;
  }

  toggle(): boolean {
    this.playing = !this.playing;
    this.previousTime = performance.now();
    return this.playing;
  }

  private advance(beats: number): void {
    this.beat += beats;
    if (this.easingTo === undefined) return;
    const gap = this.easingTo - this.currentTempo;
    const step = TEMPO_EASE_BPM_PER_BEAT * beats;
    if (Math.abs(gap) <= step) {
      this.currentTempo = this.easingTo;
      this.easingTo = undefined;
    } else {
      this.currentTempo += Math.sign(gap) * step;
    }
  }
}
