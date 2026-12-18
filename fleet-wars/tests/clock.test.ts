import { describe, expect, it } from 'vitest';
import { CALENDAR_DATA } from '../src/data/load';
import { GameClock } from '../src/sim/clock';

const L = (id: string) => CALENDAR_DATA.lengths.find((l) => l.id === id)!;
const expected: Record<string, { hours: number; yearSeconds: number; battleSolsPerMin: number }> = {
  rapid: { hours: 5, yearSeconds: 25, battleSolsPerMin: 4 },
  fast: { hours: 10, yearSeconds: 50, battleSolsPerMin: 2 },
  standard: { hours: 20, yearSeconds: 100, battleSolsPerMin: 1 },
  long: { hours: 40, yearSeconds: 200, battleSolsPerMin: 0.5 },
  endless: { hours: 80, yearSeconds: 400, battleSolsPerMin: 0.25 },
};
const SPEEDS = { pause: 0, quarter: 0.25, half: 0.5, normal: 1, double: 2, quad: 4 };

describe('campaign lengths', () => {
  it('the five presets match the spec', () => {
    expect(CALENDAR_DATA.lengths.map((l) => l.id)).toEqual(Object.keys(expected));
    for (const [id, e] of Object.entries(expected)) {
      expect(L(id).secondsPerYear).toBe(e.yearSeconds);
      expect(L(id).battleSolsPerMinute).toBe(e.battleSolsPerMin);
      // ~720 years of world clock fill the stated campaign length.
      expect((720 * L(id).secondsPerYear) / 3600).toBeCloseTo(e.hours, 6);
    }
  });
  it('the battle clock scales with the world clock in the same proportion', () => {
    const std = L('standard');
    for (const l of CALENDAR_DATA.lengths) {
      expect(l.battleSolsPerMinute / std.battleSolsPerMinute).toBeCloseTo(std.secondsPerYear / l.secondsPerYear, 9);
    }
  });
  it('the speed steps are pause, quarter, half, normal, double and 4x', () => {
    expect(Object.fromEntries(CALENDAR_DATA.speeds.map((s) => [s.id, s.factor]))).toEqual(SPEEDS);
  });
});

describe('the clocks advance at the right rate', () => {
  for (const [id, e] of Object.entries(expected)) {
    for (const [speedId, factor] of Object.entries(SPEEDS)) {
      it(`world clock: ${id} at ${speedId}`, () => {
        const c = new GameClock(CALENDAR_DATA, L(id));
        c.setSpeed(CALENDAR_DATA.speeds.findIndex((s) => s.id === speedId));
        // Feed one in-world year of real time at 1x, in uneven frames.
        let t = 0;
        const frames = [1 / 60, 1 / 144, 0.033, 0.02];
        let i = 0;
        while (t < e.yearSeconds - 1e-9) {
          const dt = Math.min(frames[i++ % frames.length], e.yearSeconds - t);
          c.advance(dt);
          t += dt;
        }
        expect(Math.abs(c.hours - factor * 15000)).toBeLessThanOrEqual(1);
      });
      it(`battle clock: ${id} at ${speedId}`, () => {
        const c = new GameClock(CALENDAR_DATA, L(id));
        c.setMode('battle');
        c.setSpeed(CALENDAR_DATA.speeds.findIndex((s) => s.id === speedId));
        for (let i = 0; i < 60 * 60; i++) c.advance(1 / 60); // one real minute
        expect(Math.abs(c.hours - factor * e.battleSolsPerMin * 30)).toBeLessThanOrEqual(1);
      });
    }
  }

  it('steps whole ticks and calls the simulation once per tick', () => {
    const c = new GameClock(CALENDAR_DATA, L('standard'));
    let calls = 0;
    const n = c.advance(1, () => calls++);
    expect(n).toBe(150); // 15,000 hours per 100 s
    expect(calls).toBe(150);
    expect(c.ticks).toBe(150);
  });
  it('a campaign-length change keeps the in-world date and changes only the rate', () => {
    const c = new GameClock(CALENDAR_DATA, L('standard'));
    c.advance(10);
    const before = c.hours;
    c.length = L('rapid');
    c.advance(1);
    expect(c.hours - before).toBe(600);
  });
  it('pause, + and - step through the speeds', () => {
    const c = new GameClock(CALENDAR_DATA, L('standard'));
    expect(c.speed.id).toBe('normal');
    c.faster();
    expect(c.speed.id).toBe('double');
    c.faster();
    c.faster();
    expect(c.speed.id).toBe('quad');
    c.togglePause();
    expect(c.paused).toBe(true);
    expect(c.advance(10)).toBe(0);
    c.togglePause();
    expect(c.speed.id).toBe('quad');
    for (let i = 0; i < 10; i++) c.slower();
    expect(c.speed.id).toBe('quarter');
  });
});
