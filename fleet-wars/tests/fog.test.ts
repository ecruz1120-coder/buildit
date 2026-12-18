import { describe, expect, it } from 'vitest';
import { MAP_DATA } from '../src/data/load';
import { generateMap } from '../src/sim/mapgen';
import { initialFog, isTargetable, updateFog } from '../src/sim/fog';

describe('fog of war', () => {
  const map = generateMap('fog-test', MAP_DATA);
  const fog = initialFog(map, MAP_DATA);

  it('each side sees its own homeworld and gate fronts', () => {
    for (const id of ['rajia', 'V1', 'R1', 'H1']) expect(fog.rajian.get(id)).toBe('visible');
    for (const id of ['helio', 'V9', 'R9', 'H9']) expect(fog.helian.get(id)).toBe('visible');
  });
  it('neither side knows where the enemy homeworld is, and Kundal stays hidden', () => {
    expect(fog.rajian.get('helio')).toBe('unknown');
    expect(fog.helian.get('rajia')).toBe('unknown');
    expect(fog.rajian.get('kundal')).toBe('unknown');
    expect(fog.helian.get('kundal')).toBe('unknown');
  });
  it('the enemy gates start unknown', () => {
    for (const id of ['V9', 'R9', 'H9']) expect(fog.rajian.get(id)).toBe('unknown');
    for (const id of ['V1', 'R1', 'H1']) expect(fog.helian.get(id)).toBe('unknown');
  });
  it('most of the 35 fronts start unexplored', () => {
    const unknown = [...fog.rajian.entries()].filter(([id, s]) => /^[VRHD]\d$/.test(id) && s === 'unknown').length;
    expect(unknown).toBeGreaterThanOrEqual(20);
  });
  it('a front that leaves sensor range drops to surveyed, never back to unknown', () => {
    const m = structuredClone(map);
    const f = structuredClone(fog);
    const target = m.fronts.find((x) => f.rajian.get(x.id) === 'unknown')!;
    updateFog(f, m, MAP_DATA, 'rajian', [{ pos: target.pos, radius: 10 }]);
    expect(f.rajian.get(target.id)).toBe('visible');
    updateFog(f, m, MAP_DATA, 'rajian');
    expect(f.rajian.get(target.id)).toBe('surveyed');
    updateFog(f, m, MAP_DATA, 'rajian');
    expect(f.rajian.get(target.id)).toBe('surveyed');
  });
  it('unknown fronts cannot be targeted', () => {
    expect(isTargetable('unknown')).toBe(false);
    expect(isTargetable('surveyed')).toBe(true);
    expect(isTargetable('visible')).toBe(true);
  });
});
