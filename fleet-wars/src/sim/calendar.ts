/**
 * Galactic calendar (spec: Time and clocks). Time is an integer count of hours since the
 * start of the campaign's opening year; one sol is 30 hours.
 */
import type { CalendarData } from '../data/types';

export interface GalacticDate {
  year: number;
  /** 1..cyclesPerYear, or 0 while in the year's transition weeks. */
  cycle: number;
  /** Week within the cycle (1..3) or within the transition (1..2). */
  week: number;
  /** Sol within the cycle (1..30) or within the transition (1..20). */
  sol: number;
  /** Sol of the year, 1..500. */
  solOfYear: number;
  hour: number;
  transition: boolean;
}

export class Calendar {
  readonly hoursPerSol: number;
  readonly solsPerWeek: number;
  readonly solsPerCycle: number;
  readonly cycleSols: number;
  readonly transitionSols: number;
  readonly solsPerYear: number;
  readonly hoursPerYear: number;

  constructor(readonly data: CalendarData) {
    this.hoursPerSol = data.hoursPerSol;
    this.solsPerWeek = data.solsPerWeek;
    this.solsPerCycle = data.solsPerWeek * data.weeksPerCycle;
    this.cycleSols = this.solsPerCycle * data.cyclesPerYear;
    this.transitionSols = data.transitionWeeksPerYear * data.solsPerWeek;
    this.solsPerYear = this.cycleSols + this.transitionSols;
    this.hoursPerYear = this.solsPerYear * this.hoursPerSol;
  }

  /** Date at a number of hours after the start of the campaign's opening year. */
  dateAt(hours: number): GalacticDate {
    const h = Math.floor(hours);
    const yearIndex = Math.floor(h / this.hoursPerYear);
    const inYear = h - yearIndex * this.hoursPerYear;
    const solIndex = Math.floor(inYear / this.hoursPerSol);
    const hour = inYear - solIndex * this.hoursPerSol;
    const year = this.data.campaignStartYear + yearIndex;
    const transitionFirst = this.data.transitionPosition === 'start';
    const cycleStart = transitionFirst ? this.transitionSols : 0;
    const inCycles = solIndex - cycleStart;
    if (inCycles >= 0 && inCycles < this.cycleSols) {
      const cycle = Math.floor(inCycles / this.solsPerCycle) + 1;
      const solInCycle = inCycles % this.solsPerCycle;
      return {
        year,
        cycle,
        week: Math.floor(solInCycle / this.solsPerWeek) + 1,
        sol: solInCycle + 1,
        solOfYear: solIndex + 1,
        hour,
        transition: false,
      };
    }
    const t = transitionFirst ? solIndex : solIndex - this.cycleSols;
    return {
      year,
      cycle: 0,
      week: Math.floor(t / this.solsPerWeek) + 1,
      sol: t + 1,
      solOfYear: solIndex + 1,
      hour,
      transition: true,
    };
  }

  /** Hours from campaign start to the first hour of a given year. */
  hoursAtYear(year: number): number {
    return (year - this.data.campaignStartYear) * this.hoursPerYear;
  }

  /** "2210 RSY · Cycle 7 · Sol 14" or "2210 RSY · Transition · Sol 3". */
  format(d: GalacticDate): string {
    const part = d.transition ? 'Transition' : `Cycle ${d.cycle}`;
    return `${d.year} RSY · ${part} · Sol ${d.sol}`;
  }
}
