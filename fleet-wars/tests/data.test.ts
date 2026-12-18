import { describe, expect, it } from 'vitest';
import { MAP_DATA } from '../src/data/load';
import { dist } from '../src/sim/vec';

describe('map.json skeleton', () => {
  it('has 35 fronts: 27 on three lanes of 9 and 8 in deep space', () => {
    expect(MAP_DATA.fronts).toHaveLength(35);
    for (const lane of ['vetra', 'rift', 'hollow']) expect(MAP_DATA.fronts.filter((f) => f.lane === lane)).toHaveLength(9);
    expect(MAP_DATA.fronts.filter((f) => f.lane === null)).toHaveLength(8);
  });
  it('has three key fronts per lane: two fortress gates and the midpoint', () => {
    for (const lane of MAP_DATA.lanes) {
      const keys = MAP_DATA.fronts.filter((f) => f.lane === lane.id && f.key).map((f) => f.id);
      expect(keys.sort()).toEqual([lane.gateA, lane.gateB, lane.midKey].sort());
      for (const g of [lane.gateA, lane.gateB]) expect(MAP_DATA.fronts.find((f) => f.id === g)!.type).toBe('fortress');
    }
  });
  it('keeps the reference distances: homeworlds 9,200 ly apart, the Rift 1,000 ly in radius', () => {
    const p = (id: string) => MAP_DATA.homeworlds.find((h) => h.id === id)!.pos;
    expect(dist(p('rajia'), p('helio'))).toBeGreaterThan(9100);
    expect(dist(p('rajia'), p('helio'))).toBeLessThan(9300);
    expect(MAP_DATA.voidRift.radius).toBe(1000);
  });
  it('the Void Rift Core is nebula and debris, at the Rift', () => {
    const core = MAP_DATA.fronts.find((f) => f.id === 'R5')!;
    expect(core.type).toBe('nebula_debris');
    expect(core.pos).toEqual([0, 0, 0]);
  });
});
