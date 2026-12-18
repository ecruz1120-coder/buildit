import { describe, expect, it } from 'vitest';
import { UNITS_DATA } from '../src/data/load';
import { UnitStore, UnitTypes } from '../src/sim/units';

describe('units.json roster', () => {
  const types = new UnitTypes(UNITS_DATA);
  const u = (id: string) => types.def(types.idx(id));
  it('holds the shared hull ladder in order of first appearance', () => {
    const ladder = ['corvette', 'frigate', 'destroyer', 'cruiser', 'battleship', 'carrier', 'dreadnought', 'mothership'];
    ladder.forEach((id, i) => expect(u(id).order).toBe(4 + i));
    expect(u('corvette').firstYear).toBe(2303);
    expect(u('frigate').firstYear).toBe(2383);
  });
  it('the carrier carries 40 craft at V1 and 120 at V5; the mothership 3x and 10x that', () => {
    expect([u('carrier').craftV1, u('carrier').craftV5]).toEqual([40, 120]);
    expect([u('mothership').craftV1, u('mothership').craftV5]).toEqual([120, 1200]);
  });
  it('corvettes and frigates carry interceptors only; destroyers and larger carry all three craft', () => {
    expect(u('corvette').carries).toEqual(['interceptor']);
    expect(u('frigate').carries).toEqual(['interceptor']);
    for (const id of ['destroyer', 'cruiser', 'battleship', 'carrier', 'dreadnought', 'mothership'])
      expect([...u(id).carries].sort()).toEqual(['bomber', 'fighter', 'interceptor']);
  });
  it('the stealth fighter is Rajian only and the swarm drone Helian only', () => {
    expect(u('stealth_fighter').faction).toBe('rajian');
    expect(u('swarm_drone').faction).toBe('helian');
  });
  it('keeps the V1 baseline from the spec, e.g. the fighter 20,000 / 4,000 / 1,500', () => {
    expect(u('fighter').stats).toMatchObject({ health: 20000, attack: 4000, resistance: 1500, range: 1, speed: 1 });
    expect(u('dreadnought').stats.health).toBe(100_000_000);
  });
  it('recon ships have the widest view of any ship and give communications', () => {
    const max = Math.max(...UNITS_DATA.units.filter((x) => x.id !== 'recon').map((x) => x.sensorLy));
    expect(u('recon').sensorLy).toBeGreaterThan(max);
    expect(u('recon').givesComms).toBe(true);
  });
  it('recon ships see past the longest lane hop the generator allows (2,200 ly)', () => {
    expect(u('recon').sensorLy).toBeGreaterThan(2200);
  });
});

describe('per-unit records', () => {
  it('stores type, version, health and group in typed arrays and grows past its capacity', () => {
    const s = new UnitStore(4);
    for (let i = 0; i < 10; i++) s.add(1, 1, 20000, 3, i % 2);
    expect(s.capacity).toBeGreaterThanOrEqual(10);
    expect(s.alive).toBe(10);
    expect(s.type).toBeInstanceOf(Uint8Array);
    expect(s.health).toBeInstanceOf(Float32Array);
    expect(s.unitsOf(3)).toHaveLength(10);
  });
  it('reuses freed records', () => {
    const s = new UnitStore(4);
    const a = s.add(1, 1, 1, 1);
    s.add(1, 1, 1, 1);
    s.remove(a);
    expect(s.isAlive(a)).toBe(false);
    expect(s.add(2, 1, 1, 2)).toBe(a);
    expect(s.alive).toBe(2);
  });
  it('holds a full side: 100 fleets of 12,000 units', () => {
    const s = new UnitStore();
    for (let f = 0; f < 100; f++) for (let i = 0; i < 12000; i++) s.add(i % 14, 1, 1, f);
    expect(s.alive).toBe(1_200_000);
  });
});
