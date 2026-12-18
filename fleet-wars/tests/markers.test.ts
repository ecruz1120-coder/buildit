import { describe, expect, it } from 'vitest';
import { BALANCE_DATA, UNITS_DATA } from '../src/data/load';
import { apportion, fleetMarkers, stackScale, type MarkerInput } from '../src/sim/markers';
import { UnitTypes } from '../src/sim/units';

const types = new UnitTypes(UNITS_DATA);
const cat = (t: number) => types.def(t).category;
const cfg = BALANCE_DATA.markers;
const T = (id: string) => types.idx(id);
const fleet = (loose: Record<string, number>, groups: { id: number; units: Record<string, number> }[] = []): MarkerInput => ({
  loose: new Map(Object.entries(loose).map(([k, v]) => [T(k), v])),
  groups: groups.map((g) => ({ id: g.id, units: new Map(Object.entries(g.units).map(([k, v]) => [T(k), v])) })),
});
const total = (ms: { count: number }[]) => ms.reduce((s, m) => s + m.count, 0);

describe('the 50-marker display', () => {
  it('up to 50 units: one marker per ship (thirty ships show as thirty ships)', () => {
    const m = fleetMarkers(fleet({ corvette: 18, fighter: 12 }), cat, cfg);
    expect(m).toHaveLength(30);
    expect(m.every((x) => x.count === 1)).toBe(true);
    expect(fleetMarkers(fleet({ fighter: 50 }), cat, cfg)).toHaveLength(50);
  });
  it('above 50: warships share up to 30 markers and spacecraft up to 20', () => {
    const m = fleetMarkers(fleet({ corvette: 400, frigate: 100, fighter: 600, bomber: 90 }), cat, cfg);
    expect(m.filter((x) => x.category === 'warship')).toHaveLength(30);
    expect(m.filter((x) => x.category === 'spacecraft')).toHaveLength(20);
    expect(total(m)).toBe(1190);
  });
  it('never shows more than 50 markers per fleet', () => {
    const big = fleetMarkers(fleet({ corvette: 900, frigate: 700, destroyer: 400, fighter: 6000, interceptor: 3000, bomber: 1000 }), cat, cfg);
    expect(big.length).toBeLessThanOrEqual(50);
  });
  it('splits markers among types by their numbers, at least one per type present', () => {
    const m = fleetMarkers(fleet({ corvette: 990, frigate: 10, fighter: 100, recon: 1 }), cat, cfg);
    const per = (id: string) => m.filter((x) => x.type === T(id)).length;
    expect(per('frigate')).toBe(1);
    expect(per('corvette')).toBe(29);
    expect(per('recon')).toBe(1);
    expect(per('fighter')).toBe(19);
  });
  it('a full fleet of 2,000 warships and 10,000 spacecraft shows about 67 warships or 500 craft per marker', () => {
    const m = fleetMarkers(fleet({ cruiser: 2000, fighter: 10000 }), cat, cfg);
    const w = m.filter((x) => x.category === 'warship'), s = m.filter((x) => x.category === 'spacecraft');
    for (const x of w) expect(Math.abs(x.count - 2000 / 30)).toBeLessThan(1);
    for (const x of s) expect(x.count).toBe(500);
  });
  it('a hand-made group keeps its own marker', () => {
    const m = fleetMarkers(fleet({ corvette: 200, fighter: 300 }, [{ id: 7, units: { corvette: 4 } }]), cat, cfg);
    const g = m.filter((x) => x.group === 7);
    expect(g).toHaveLength(1);
    expect(g[0].count).toBe(4);
    expect(m.filter((x) => x.category === 'warship')).toHaveLength(30);
  });
  it('groups never squeeze a type off the display; extra groups merge into the stacks', () => {
    const groups = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, units: { corvette: 4 } }));
    const m = fleetMarkers(fleet({ frigate: 300 }, groups), cat, cfg);
    expect(m.filter((x) => x.category === 'warship')).toHaveLength(30);
    expect(m.some((x) => x.type === T('frigate'))).toBe(true);
    expect(m.some((x) => x.type === T('corvette') && x.group === 0)).toBe(true);
    expect(total(m)).toBe(460);
  });
  it('a fleet that falls back to 50 or fewer returns to 1 to 1', () => {
    expect(fleetMarkers(fleet({ corvette: 51 }), cat, cfg).length).toBeLessThan(51);
    expect(fleetMarkers(fleet({ corvette: 50 }), cat, cfg).every((x) => x.count === 1)).toBe(true);
  });
  it('a stack is drawn larger as it grows', () => {
    expect(stackScale(1, cfg)).toBe(1);
    expect(stackScale(500, cfg)).toBeGreaterThan(stackScale(67, cfg));
  });
  it('apportion keeps the total and never gives a type more markers than ships', () => {
    const a = apportion(new Map([[1, 3], [2, 1000]]), 20);
    expect(a.get(1)).toBeLessThanOrEqual(3);
    expect([...a.values()].reduce((x, y) => x + y)).toBe(20);
  });
});
