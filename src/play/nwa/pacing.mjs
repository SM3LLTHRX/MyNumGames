// Keeps the calculator on the wall clock, on any computer. The worker's run loop (runtime.mjs) without the worker:
// plain module, the clock is passed in, so the tests drive it with a simulated slow computer.
//
// The calculator runs 216 million instructions a second. A recent laptop emulates that with room to spare; a school
// computer may manage a third of it. Letting calculator time fall behind (the first version) put every busy game in
// slow motion there. Instead the Pacer measures how many instructions this computer really runs per millisecond and,
// once a game has fallen behind, gives the calculator a processor of that speed (calculator.mjs `speed`), so the
// clock the game reads stays true: a game that draws as fast as it can shows as many images as before but each one
// covers more game time, a game that waits between images keeps its rhythm (the waits absorb the lost time), and
// neither slows down. A game this computer runs at full speed is left alone, and a game that stops needing the whole
// processor (back in a menu) gets the full-speed one back. Only below MIN_SHARE of the real speed does time itself
// stretch again, because a quarter-speed processor at full clock speed stops being playable.
import { FULL_SPEED } from './calculator.mjs';

const MAX_LAG_MS = 50;      // further behind than this, the game slows down instead of catching up
const SLICE_MS = 12;        // longest stretch of emulation between two looks at messages
const SLOW_LAG_MS = 20;     // this far behind after a full stretch of work: the computer cannot keep up with this game
const HEADROOM = 0.92;      // share of the measured speed given to the game (the rest: drawing, saving, messages)
const MIN_SHARE = 0.25;     // slowest calculator processor, as a share of the real one
const MEASURE_MS = 2;       // a stretch shorter than this is too short to time
const REVIEW_MS = 500;      // how often a slowed-down game is checked: does it still use the processor it gets?
const BUSY_SHARE = 0.6;     // using less than this share of what the computer can run: not held back any more

export class Pacer {
  /** calc: a Calculator in 'live' mode. steps: () => instructions run so far. now: () => wall clock in ms.
   *  pretendMips: for trying a slow computer on a fast one (the player's ?slow=70): the emulation is held back to that
   *  many million instructions a second, and everything else then behaves as it would there. */
  constructor(calc, steps, now = () => performance.now(), pretendMips = 0) {
    this.calc = calc;
    this.steps = steps;
    this.now = now;
    this.pretend = pretendMips > 0 ? pretendMips * 1000 : 0;   // instructions per millisecond
    this.base = now();        // wall time at calculator time 0
    this.rate = 0;            // instructions this computer runs per wall millisecond (smoothed), 0 = not measured yet
    this.slow = false;        // true while this game cannot run at full speed here: the processor follows `rate`
    this.reviewAt = this.base + REVIEW_MS;
    this.reviewSteps = 0;
  }

  /** Share of the calculator's real processor speed the game is getting, 0.25 to 1. */
  get share() { return this.calc.speed / FULL_SPEED; }

  /** Runs the calculator until it is level with the wall clock, for SLICE_MS at most.
   *  Returns how long to wait before the next call (ms, zero or less: call again at once). */
  slice() {
    const { calc, now } = this;
    const start = now(), sliceEnd = start + SLICE_MS, before = this.steps();
    for (let target; !calc.exited && calc.nowMs < (target = now() - this.base) && now() < sliceEnd;) {
      calc.deadline = target;
      calc.tick();
      if (this.pretend) for (const until = start + (this.steps() - before) / this.pretend; now() < until;);
    }
    const end = now(), took = end - start;
    const lag = end - this.base - calc.nowMs;
    if (lag > SLOW_LAG_MS) this.slow = true;
    if (took >= MEASURE_MS) this.measured((this.steps() - before) / took);
    if (lag > MAX_LAG_MS) this.base += lag - MAX_LAG_MS;
    if (end >= this.reviewAt) this.review(end);
    return calc.nowMs - (end - this.base);
  }

  // Every REVIEW_MS: a slowed-down game that now leaves most of the computer idle gets the full-speed processor back.
  // (If that was wrong it falls behind again within SLOW_LAG_MS and is slowed down again.)
  review(end) {
    const steps = this.steps(), used = (steps - this.reviewSteps) / (end - this.reviewAt + REVIEW_MS);
    this.reviewSteps = steps;
    this.reviewAt = end + REVIEW_MS;
    if (this.slow && used < BUSY_SHARE * this.rate) {
      this.slow = false;
      this.calc.speed = FULL_SPEED;
    }
  }

  // A slower reading counts at once (the game is falling behind now); a faster one slowly, so one lucky stretch
  // doesn't speed the processor up and down.
  measured(rate) {
    this.rate = this.rate ? this.rate + (rate - this.rate) * (rate < this.rate ? 0.3 : 0.05) : rate;
    if (this.slow) this.calc.speed = Math.round(Math.max(MIN_SHARE * FULL_SPEED, Math.min(FULL_SPEED, this.rate * HEADROOM)));
  }
}
