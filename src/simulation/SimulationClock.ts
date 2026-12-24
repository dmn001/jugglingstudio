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
/** The size of each step of an eased change, small enough not to be heard or seen. */
const TEMPO_STEP_BPM = 2.5;

export class SimulationClock {
  beat = 0;
  playing = true;
  speed = 1;

  private currentTempo = 130;
  /** The steps of an eased change still to come, in order. */
  private steps: { beat: number; tempo: number }[] = [];

  private previousTime = performance.now();

  /** The tempo now. Setting it changes it at once and stops any ease. */
  get tempo(): number {
    return this.currentTempo;
  }

  set tempo(value: number) {
    this.currentTempo = value;
    this.steps = [];
  }

  /** The tempo the clock is at or heading to. */
  get targetTempo(): number {
    return this.steps.at(-1)?.tempo ?? this.currentTempo;
  }

  /**
   * Moves to a new tempo gradually as the beats play, for a change made while props are
   * in the air: the tempo slider, or a throw style's own tempo. A new pattern or a
   * routine's line sets `tempo` directly. It starts at the beat `from`, by when the props
   * already thrown have landed: they were thrown for the tempo before it. Steps due sooner,
   * from a change just before this one, stay as those throws were made for them.
   */
  easeTempoTo(value: number, from = this.beat): void {
    this.steps = this.steps.filter(step => step.beat < from);
    let tempo = this.targetTempo;
    for (let beat = Math.max(from, this.beat); tempo !== value; beat += TEMPO_STEP_BPM / TEMPO_EASE_BPM_PER_BEAT) {
      tempo += Math.sign(value - tempo) * Math.min(TEMPO_STEP_BPM, Math.abs(value - tempo));
      this.steps.push({ beat, tempo });
    }
  }

  /** The tempo changes still to come, for planning the throws they fall in. */
  get tempoChanges(): { beat: number; secondsPerBeat: number }[] {
    return this.steps.map(({ beat, tempo }) => ({ beat, secondsPerBeat: 60 / tempo }));
  }

  update(now = performance.now()): number {
    const elapsedSeconds = Math.min((now - this.previousTime) / 1000, 0.1);
    this.previousTime = now;

    if (this.playing) {
      this.advance(elapsedSeconds * this.speed);
    }
    return this.beat;
  }

  reset(): void {
    this.beat = 0;
    this.tempo = this.targetTempo;
    this.previousTime = performance.now();
  }

  stepFrame(framesPerSecond = 60): number {
    if (this.playing) {
      return this.beat;
    }
    const frameRate = Number.isFinite(framesPerSecond)
      ? Math.max(framesPerSecond, 1)
      : 60;
    this.advance(this.speed / frameRate);
    return this.beat;
  }

  toggle(): boolean {
    this.playing = !this.playing;
    this.previousTime = performance.now();
    return this.playing;
  }

  /** Plays on by some seconds, each step of a tempo change taken at its own beat within them. */
  private advance(seconds: number): void {
    let left = seconds;
    for (let step = this.steps[0]; step; step = this.steps[0]) {
      const until = Math.max(0, step.beat - this.beat) * 60 / this.currentTempo;
      if (until > left) break;
      left -= until;
      this.beat = Math.max(this.beat, step.beat);
      this.currentTempo = step.tempo;
      this.steps.shift();
    }
    this.beat += left * (this.currentTempo / 60);
  }
}
