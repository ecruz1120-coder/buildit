import { describe, expect, it } from 'vitest';
import { MAP_DATA } from '../src/data/load';
import { generateMap } from '../src/sim/mapgen';
import { validateMap } from '../src/sim/mapValidate';
import type { GameMap } from '../src/sim/mapTypes';

const fresh = (): GameMap => structuredClone(generateMap('validator-base', MAP_DATA));

describe('the validator rejects maps that break the rules', () => {
  it('accepts a generated map', () => {
    expect(validateMap(fresh(), MAP_DATA)).toEqual([]);
  });
  it('rejects fronts closer than 600 ly', () => {
    const m = fresh();
    const a = m.fronts[3], b = m.fronts[20];
    b.pos = [a.pos[0] + 300, a.pos[1], a.pos[2]];
    expect(validateMap(m, MAP_DATA).some((p) => p.includes('apart'))).toBe(true);
  });
  it('rejects homeworlds within 4,000 ly', () => {
    const m = fresh();
    const r = m.homeworlds.find((h) => h.id === 'rajia')!;
    const h = m.homeworlds.find((x) => x.id === 'helio')!;
    h.pos = [r.pos[0] + 3000, r.pos[1], r.pos[2]];
    expect(validateMap(m, MAP_DATA).some((p) => p.includes('within 4000'))).toBe(true);
  });
  it('rejects a moved gate or a midpoint key outside the middle third', () => {
    const m = fresh();
    const lane = m.lanes[0];
    const k = lane.midKeySlot - 1;
    [lane.order[1], lane.order[k]] = [lane.order[k], lane.order[1]];
    expect(validateMap(m, MAP_DATA).some((p) => p.includes('middle third'))).toBe(true);
  });
  it('rejects a named front that changed type', () => {
    const m = fresh();
    m.fronts.find((f) => f.id === 'D3')!.type = 'resource_field';
    expect(validateMap(m, MAP_DATA)).toContain('named front D3 changed type');
  });
  it('rejects unbalanced home yields', () => {
    const m = fresh();
    const gate = m.fronts.find((f) => f.id === 'V1')!;
    gate.yields = { ...gate.yields, materials: gate.yields.materials + 100000 };
    expect(validateMap(m, MAP_DATA).some((p) => p.includes('home yields'))).toBe(true);
  });
  it('rejects a front outside the play volume', () => {
    const m = fresh();
    m.fronts.find((f) => f.id === 'D5')!.pos = [90000, 0, 0];
    expect(validateMap(m, MAP_DATA)).toContain('D5 outside play volume');
  });
  it('rejects the wrong starting owner', () => {
    const m = fresh();
    m.fronts.find((f) => f.id === 'R1')!.owner = 'astrovalent';
    expect(validateMap(m, MAP_DATA)).toContain('R1 has the wrong starting owner');
  });
});
