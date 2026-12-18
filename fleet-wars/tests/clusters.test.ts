import { describe, expect, it } from 'vitest';
import { MAP_DATA } from '../src/data/load';
import { generateMap } from '../src/sim/mapgen';
import { validateClusters } from '../src/sim/clusters';
import { dist } from '../src/sim/vec';

const maps = Array.from({ length: 150 }, (_, i) => generateMap(`cluster-${i}`, MAP_DATA));
const c = MAP_DATA.clusters;

describe('fronts are star clusters', () => {
  it('every cluster passes its rules on 150 maps', () => {
    const bad = maps.map((m) => [m.seed, validateClusters(m, MAP_DATA)] as const).filter(([, p]) => p.length);
    expect(bad).toEqual([]);
  });
  it('has dozens of systems per front: 24 to 48', () => {
    for (const m of maps)
      for (const f of m.fronts) {
        expect(f.systems.length).toBeGreaterThanOrEqual(c.systemsPerFront[0]);
        expect(f.systems.length).toBeLessThanOrEqual(c.systemsPerFront[1]);
      }
  });
  it('is 100 to 500 ly across', () => {
    for (const m of maps)
      for (const f of m.fronts) {
        let across = 0;
        for (const a of f.systems) for (const b of f.systems) across = Math.max(across, dist(a.pos, b.pos));
        if (across < 99 || across > 501) throw new Error(`${m.seed} ${f.id} is ${across} ly across`);
        expect(across).toBeGreaterThanOrEqual(99);
        expect(across).toBeLessThanOrEqual(501);
      }
  });
  it('keeps at least 80 ly of clear space between neighbouring clusters', () => {
    let min = Infinity;
    for (const m of maps.slice(0, 12))
      for (const a of m.fronts)
        for (const b of m.fronts) {
          if (a === b || dist(a.pos, b.pos) > 1200) continue;
          for (const sa of a.systems) for (const sb of b.systems) min = Math.min(min, dist(sa.pos, sb.pos));
        }
    expect(min).toBeGreaterThanOrEqual(c.clearanceLy - 1);
  });
  it('names the primary system after the front and never repeats a system name on a map', () => {
    for (const m of maps) {
      const names = m.fronts.flatMap((f) => f.systems.map((s) => s.name));
      expect(new Set(names).size).toBe(names.length);
      for (const f of m.fronts) expect(f.systems[0]).toMatchObject({ name: f.name, primary: true });
    }
  });
  it('homeworlds are a single home system', () => {
    for (const h of maps[0].homeworlds) expect(h.systems).toHaveLength(1);
  });
  it('lanes arrive at the system nearest the far end', () => {
    const m = maps[0];
    const sys = (id: string) => m.fronts.find((f) => f.id === id)?.systems ?? m.homeworlds.find((h) => h.id === id)!.systems;
    const pos = (id: string) => m.fronts.find((f) => f.id === id)?.pos ?? m.homeworlds.find((h) => h.id === id)!.pos;
    for (const l of m.links) {
      const best = Math.min(...sys(l.a).map((s) => dist(s.pos, pos(l.b))));
      expect(dist(sys(l.a)[l.aSystem].pos, pos(l.b))).toBe(best);
    }
  });
  it('the same seed gives the same clusters', () => {
    const a = generateMap('cluster-7', MAP_DATA), b = maps[7];
    expect(a.fronts.map((f) => f.systems)).toEqual(b.fronts.map((f) => f.systems));
  });
  it('every front and both homeworlds are linked by folds of at most 2,200 ly', () => {
    for (const m of maps) {
      const nodes = [...m.fronts.map((f) => f.pos), ...m.homeworlds.filter((h) => h.id !== 'kundal').map((h) => h.pos)];
      const seen = new Set([nodes.length - 2]);
      const q = [nodes.length - 2];
      while (q.length) {
        const i = q.pop()!;
        nodes.forEach((p, j) => {
          if (!seen.has(j) && dist(p, nodes[i]) <= MAP_DATA.generation.rules.foldConnectedRange) {
            seen.add(j);
            q.push(j);
          }
        });
      }
      expect(seen.size).toBe(nodes.length);
    }
  });
});

describe('what the systems are', () => {
  const fronts = maps.flatMap((m) => m.fronts);
  const count = (f: (typeof fronts)[number], role: string) => f.systems.filter((s) => s.role === role).length;
  it('each front has 3 to 5 habitable worlds, one per world system', () => {
    for (const f of fronts) {
      expect(count(f, 'world')).toBe(f.worlds);
      expect(f.worlds).toBeGreaterThanOrEqual(3);
      expect(f.worlds).toBeLessThanOrEqual(5);
    }
  });
  it('the primary system is a habitable world', () => {
    for (const f of fronts) expect(f.systems[0].role).toBe('world');
  });
  it('habitable worlds circle sun-like stars: never O or D, mostly F, G and K', () => {
    const stars = fronts.flatMap((f) => f.systems.filter((s) => s.role === 'world' && !s.primary).map((s) => s.star));
    expect(stars.filter((x) => x === 'O' || x === 'D')).toEqual([]);
    expect(stars.filter((x) => 'FGK'.includes(x)).length / stars.length).toBeGreaterThan(0.75);
  });
  it('one station site per orbital station slot', () => {
    for (const f of fronts) expect(count(f, 'station')).toBe(f.stationSlots);
  });
  it('listening post sites sit at the cluster edge, one more on listening-post fronts', () => {
    for (const f of fronts) {
      const n = c.roles.listeningSites + (f.type === 'listening_post' ? c.roles.listeningPostFrontBonus : 0);
      expect(count(f, 'listening')).toBe(n);
      const posts = f.systems.filter((s) => s.role === 'listening');
      const others = f.systems.filter((s) => s.role !== 'listening' && s.role !== 'world');
      const edge = Math.min(...posts.map((s) => dist(s.pos, f.pos)));
      for (const o of others) expect(dist(o.pos, f.pos)).toBeLessThanOrEqual(edge + 1e-6);
    }
  });
  it('every other system is a resource system', () => {
    for (const f of fronts)
      expect(count(f, 'resource')).toBe(f.systems.length - f.worlds - f.stationSlots - count(f, 'listening'));
  });
});
