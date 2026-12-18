import { describe, expect, it } from 'vitest';
import { CALENDAR_DATA } from '../src/data/load';
import { Calendar } from '../src/sim/calendar';

const cal = new Calendar(CALENDAR_DATA);

describe('galactic calendar', () => {
  it('a sol is 30 hours, a week 10 sols, a cycle 3 weeks (30 sols)', () => {
    expect(cal.hoursPerSol).toBe(30);
    expect(cal.solsPerWeek).toBe(10);
    expect(cal.solsPerCycle).toBe(30);
  });
  it('a year is 16 cycles and 2 transition weeks: 500 sols', () => {
    expect(cal.cycleSols).toBe(480);
    expect(cal.transitionSols).toBe(20);
    expect(cal.solsPerYear).toBe(500);
    expect(cal.hoursPerYear).toBe(15000);
  });
  it('the campaign opens in 2210 RSY and runs about 720 years to 2930', () => {
    expect(CALENDAR_DATA.campaignStartYear).toBe(2210);
    expect(CALENDAR_DATA.campaignEndYear - CALENDAR_DATA.campaignStartYear).toBe(720);
  });
  it('reads dates as year, cycle and sol', () => {
    expect(cal.dateAt(0)).toMatchObject({ year: 2210, cycle: 1, sol: 1, week: 1, transition: false });
    expect(cal.dateAt(29)).toMatchObject({ cycle: 1, sol: 1, hour: 29 });
    expect(cal.dateAt(30)).toMatchObject({ cycle: 1, sol: 2 });
    expect(cal.dateAt(30 * 30)).toMatchObject({ cycle: 2, sol: 1 });
    expect(cal.dateAt(30 * 25)).toMatchObject({ cycle: 1, week: 3, sol: 26 });
    expect(cal.dateAt(30 * 479)).toMatchObject({ cycle: 16, sol: 30 });
    expect(cal.dateAt(30 * 480)).toMatchObject({ transition: true, cycle: 0, sol: 1, week: 1 });
    expect(cal.dateAt(30 * 499)).toMatchObject({ transition: true, sol: 20, week: 2 });
    expect(cal.dateAt(15000)).toMatchObject({ year: 2211, cycle: 1, sol: 1 });
    expect(cal.dateAt(cal.hoursAtYear(2248))).toMatchObject({ year: 2248, cycle: 1, sol: 1 });
  });
  it('formats dates for the top bar', () => {
    expect(cal.format(cal.dateAt(30 * 30 * 6 + 30 * 13))).toBe('2210 RSY · Cycle 7 · Sol 14');
    expect(cal.format(cal.dateAt(30 * 482))).toBe('2210 RSY · Transition · Sol 3');
  });
  it('can place the transition weeks at the start of the year', () => {
    const c = new Calendar({ ...CALENDAR_DATA, transitionPosition: 'start' });
    expect(c.dateAt(0)).toMatchObject({ transition: true, sol: 1 });
    expect(c.dateAt(30 * 20)).toMatchObject({ transition: false, cycle: 1, sol: 1 });
    expect(c.dateAt(30 * 499)).toMatchObject({ cycle: 16, sol: 30 });
  });
});
