import { describe, expect, it } from 'vitest';
import { CALENDAR_DATA } from '../src/data/load';
import { scaleBattleSeconds, scaleCost, scaleOutput } from '../src/sim/scaling';

const L = (id: string) => CALENDAR_DATA.lengths.find((l) => l.id === id)!;

describe('campaign-length scaling', () => {
  it('costs: 60 / 80 / 100 / 120 / 140 %', () => {
    expect(['rapid', 'fast', 'standard', 'long', 'endless'].map((id) => scaleCost(100, L(id)))).toEqual([60, 80, 100, 120, 140]);
  });
  it('output: 140 / 120 / 100 / 85 / 70 %', () => {
    const out = ['rapid', 'fast', 'standard', 'long', 'endless'].map((id) => scaleOutput(100, L(id)));
    expect(out.map((x) => Math.round(x))).toEqual([140, 120, 100, 85, 70]);
  });
  it('real-second figures follow the battle clock', () => {
    expect(scaleBattleSeconds(3, L('rapid'), L('standard'))).toBeCloseTo(0.75);
    expect(scaleBattleSeconds(3, L('endless'), L('standard'))).toBeCloseTo(12);
  });
});
