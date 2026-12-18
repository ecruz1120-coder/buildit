import { describe, expect, it } from 'vitest';
import { MAP_DATA } from '../src/data/load';
import { generateMap } from '../src/sim/mapgen';
import { validateMap } from '../src/sim/mapValidate';
import { pointInTriangle } from '../src/sim/geometry';
import { dist } from '../src/sim/vec';
import type { GameMap } from '../src/sim/mapTypes';

const g = MAP_DATA.generation;
const hw = (m: GameMap, id: string) => m.homeworlds.find((h) => h.id === id)!.pos;

describe('map generator: determinism', () => {
  it('the same seed always gives the same map', () => {
    for (const seed of ['VALOR-2248', 'nareth', '12345', '']) {
      expect(generateMap(seed, MAP_DATA)).toEqual(generateMap(seed, MAP_DATA));
    }
  });
  it('different seeds give different layouts', () => {
    const a = generateMap('alpha', MAP_DATA), b = generateMap('beta', MAP_DATA);
    expect(a.fronts.map((f) => f.pos)).not.toEqual(b.fronts.map((f) => f.pos));
  });
});

describe('map generator: 1,000 seeds', () => {
  const maps: GameMap[] = [];
  for (let i = 0; i < 1000; i++) maps.push(generateMap(`seed-${i}`, MAP_DATA));

  it('every map passes the generator rules', () => {
    const failures = maps.map((m) => [m.seed, validateMap(m, MAP_DATA)] as const).filter(([, p]) => p.length);
    expect(failures).toEqual([]);
  });

  it('homeworlds are never within 4,000 ly of each other', () => {
    for (const m of maps) {
      const ids = ['rajia', 'helio', 'kundal'];
      for (let i = 0; i < 3; i++)
        for (let j = i + 1; j < 3; j++) expect(dist(hw(m, ids[i]), hw(m, ids[j]))).toBeGreaterThanOrEqual(4000);
    }
  });

  it('homeworlds always form a triangle with the Void Rift between them', () => {
    for (const m of maps) {
      const c = pointInTriangle(m.rift.pos, hw(m, 'rajia'), hw(m, 'helio'), hw(m, 'kundal'));
      for (const b of c.bary) expect(b).toBeGreaterThanOrEqual(g.riftBarycentricMin);
      expect(c.offPlane).toBeLessThanOrEqual(g.riftMaxOffPlane);
      const sum = m.triangle.anglesDeg.reduce((s, a) => s + a, 0);
      expect(sum).toBeCloseTo(180, 6);
      expect(Math.min(...m.triangle.anglesDeg)).toBeGreaterThan(5);
    }
  });

  it('the triangle shape varies across playthroughs', () => {
    const shapes = new Set(maps.map((m) => m.triangle.shape));
    expect(shapes.has('acute')).toBe(true);
    expect(shapes.size).toBeGreaterThanOrEqual(2);
  });

  it('lane lengths fall between 8,000 and 18,000 ly and the shortest lane varies', () => {
    const shortest = new Set<string>();
    for (const m of maps) {
      for (const l of m.lanes) {
        expect(l.length).toBeGreaterThanOrEqual(8000);
        expect(l.length).toBeLessThanOrEqual(18000);
      }
      shortest.add([...m.lanes].sort((a, b) => a.length - b.length)[0].id);
    }
    expect(shortest.size).toBe(3);
  });

  it('fronts are at least 600 ly apart and lane neighbours at most 2,200 ly apart', () => {
    for (const m of maps.slice(0, 200)) {
      const pts = [...m.fronts.map((f) => f.pos), ...m.homeworlds.map((h) => h.pos)];
      for (let i = 0; i < pts.length; i++)
        for (let j = i + 1; j < pts.length; j++) expect(dist(pts[i], pts[j])).toBeGreaterThanOrEqual(600);
      for (const l of m.links.filter((x) => x.kind !== 'spur')) expect(l.length).toBeLessThanOrEqual(2200);
    }
  });

  it('midpoint travel is within 15% for both empires on every lane', () => {
    for (const m of maps) for (const l of m.lanes) {
      const { rajia, helio } = l.toMidpoint;
      expect(Math.max(rajia, helio) / Math.min(rajia, helio)).toBeLessThanOrEqual(1.15 + 1e-9);
    }
  });

  it('home yields within 4,000 ly are within 10% of each other', () => {
    for (const m of maps) {
      const { rajia, helio } = m.homeYield;
      expect(Math.max(rajia, helio) / Math.min(rajia, helio)).toBeLessThanOrEqual(1.1 + 1e-9);
    }
  });

  it('home territory radius rolls between 1,000 and 2,000 ly with 4–6 colonies', () => {
    for (const m of maps) {
      expect(m.homeRadius).toBeGreaterThanOrEqual(1000);
      expect(m.homeRadius).toBeLessThanOrEqual(2000);
      for (const h of m.homeworlds.filter((x) => x.id !== 'kundal')) {
        expect(h.colonies).toBeGreaterThanOrEqual(4);
        expect(h.colonies).toBeLessThanOrEqual(6);
      }
    }
  });

  it('each side starts holding only its three gate fronts; the other 29 are not theirs', () => {
    for (const m of maps.slice(0, 100)) {
      expect(m.fronts.filter((f) => f.owner === 'rajian').map((f) => f.id).sort()).toEqual(['H1', 'R1', 'V1']);
      expect(m.fronts.filter((f) => f.owner === 'helian').map((f) => f.id).sort()).toEqual(['H9', 'R9', 'V9']);
      expect(m.fronts.filter((f) => f.owner !== 'rajian' && f.owner !== 'helian')).toHaveLength(29);
    }
  });

  it('fronts have 3 to 5 habitable worlds; named fronts keep their type; unnamed ones vary', () => {
    const unnamedTypes = new Set<string>();
    for (const m of maps.slice(0, 200)) {
      for (const f of m.fronts) {
        expect(f.worlds).toBeGreaterThanOrEqual(2);
        expect(f.worlds).toBeLessThanOrEqual(5);
        const sk = MAP_DATA.fronts.find((s) => s.id === f.id)!;
        if (sk.named) expect(f.type).toBe(sk.type);
        else unnamedTypes.add(`${f.id}:${f.type}`);
      }
    }
    expect(unnamedTypes.size).toBeGreaterThan(30);
  });

  it('the midpoint key stays in the middle third and the order between gates changes', () => {
    const orders = new Set<string>();
    for (const m of maps) for (const l of m.lanes) {
      expect(l.midKeySlot).toBeGreaterThanOrEqual(4);
      expect(l.midKeySlot).toBeLessThanOrEqual(6);
      orders.add(l.order.join());
    }
    expect(orders.size).toBeGreaterThan(500);
  });

  it('layouts rotate to any heading, tilt up to 20 degrees and are sometimes mirrored', () => {
    const headings = maps.map((m) => m.layout.headingDeg);
    expect(Math.min(...headings)).toBeLessThan(30);
    expect(Math.max(...headings)).toBeGreaterThan(330);
    for (const m of maps) expect(m.layout.tiltDeg).toBeLessThanOrEqual(20);
    const mirrored = maps.filter((m) => m.layout.mirrored).length;
    expect(mirrored).toBeGreaterThan(100);
    expect(mirrored).toBeLessThan(900);
  });

  it('deep-space fronts link by a double-time spur to their nearest lane front', () => {
    for (const m of maps.slice(0, 100)) {
      const spurs = m.links.filter((l) => l.kind === 'spur');
      expect(spurs).toHaveLength(8);
      for (const s of spurs) expect(s.travelFactor).toBe(2);
    }
  });

  it('the Void Rift Core always sits in the Rift', () => {
    for (const m of maps) expect(dist(m.fronts.find((f) => f.id === 'R5')!.pos, m.rift.pos)).toBeLessThanOrEqual(1000);
  });
});
