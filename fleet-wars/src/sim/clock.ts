/**
 * The world clock and the battle clock (spec: Time and clocks).
 *
 * The simulation advances in fixed integer ticks of `tickHours`. Real time is converted to
 * in-world hours at the rate set by the campaign length, the active clock and the speed step;
 * whole ticks are stepped and the remainder carries to the next frame. Stepping is deterministic
 * for a given tick count, whatever the frame timing.
 */
import type { CalendarData, CampaignLength } from '../data/types';
import { Calendar } from './calendar';

export type ClockMode = 'world' | 'battle';

export class GameClock {
  readonly calendar: Calendar;
  /** Whole in-world hours since the start of the campaign's opening year. */
  hours = 0;
  ticks = 0;
  mode: ClockMode = 'world';
  speedIndex: number;
  private carry = 0;
  /** Speed to return to after unpausing. */
  private lastRunningSpeed: number;

  constructor(readonly data: CalendarData, public length: CampaignLength) {
    this.calendar = new Calendar(data);
    this.speedIndex = data.speeds.findIndex((s) => s.factor === 1);
    this.lastRunningSpeed = this.speedIndex;
  }

  get speed() {
    return this.data.speeds[this.speedIndex];
  }
  get paused(): boolean {
    return this.speed.factor === 0;
  }

  /** In-world hours per real second at 1x on the given clock. */
  baseHoursPerSecond(mode: ClockMode = this.mode): number {
    if (mode === 'world') return this.calendar.hoursPerYear / this.length.secondsPerYear;
    return (this.length.battleSolsPerMinute * this.calendar.hoursPerSol) / 60;
  }

  hoursPerSecond(): number {
    return this.baseHoursPerSecond() * this.speed.factor;
  }

  setSpeed(index: number): void {
    this.speedIndex = Math.max(0, Math.min(this.data.speeds.length - 1, index));
    if (!this.paused) this.lastRunningSpeed = this.speedIndex;
  }
  faster(): void {
    this.setSpeed(this.paused ? this.lastRunningSpeed : this.speedIndex + 1);
  }
  slower(): void {
    if (this.speedIndex > 1) this.setSpeed(this.speedIndex - 1);
  }
  togglePause(): void {
    this.setSpeed(this.paused ? this.lastRunningSpeed : 0);
  }
  setMode(mode: ClockMode): void {
    this.mode = mode;
  }

  /**
   * Advance by real elapsed seconds. Calls `step` once per whole tick and returns the number of
   * ticks taken.
   */
  advance(realSeconds: number, step?: (tick: number, hours: number) => void): number {
    if (realSeconds <= 0 || this.paused) return 0;
    const tickHours = this.data.tickHours;
    this.carry += this.hoursPerSecond() * realSeconds;
    const ticks = Math.floor(this.carry / tickHours + 1e-9);
    this.carry -= ticks * tickHours;
    if (this.carry < 0) this.carry = 0;
    for (let i = 0; i < ticks; i++) {
      this.ticks++;
      this.hours += tickHours;
      step?.(this.ticks, this.hours);
    }
    return ticks;
  }

  date() {
    return this.calendar.dateAt(this.hours);
  }
}
