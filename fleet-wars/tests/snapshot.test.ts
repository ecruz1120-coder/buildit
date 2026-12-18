import { describe, expect, it } from 'vitest';
import { CALENDAR_DATA } from '../src/data/load';
import { emptyProfile } from '../src/sim/profile';
import { createRng } from '../src/sim/rng';
import { createWorld, loadWorld, saveWorld, stepSystems, type World } from '../src/sim/world';

const STD = CALENDAR_DATA.lengths.find((l) => l.id === 'standard')!;
const make = () => createWorld({ seed: 'front-a', faction: 'rajian', length: STD, difficulty: 'hard', profile: emptyProfile() });
function run(w: World, from: number, to: number) {
  for (let t = from + 2; t <= to; t += 2) stepSystems(w, t);
}
/** What a world looks like from outside: enough to tell two worlds apart. */
function digest(w: World) {
  return JSON.stringify({
    now: w.forces.now,
    fleets: w.forces.fleets.map((f) => [f.id, f.side, f.name, f.at, [...f.counts], f.orders.length, f.battle]),
    battles: w.forces.battles.map((b) => [b.id, b.node, b.sys]),
    stocks: w.economy.stocks,
    settlements: w.economy.settlements.map((s) => [s.id, s.side, s.node, s.sys, s.level, Math.round(s.population), s.buildings.length, s.production.length]),
    research: [...w.research.sides.rajian.done].sort(),
    xp: [w.research.sides.rajian.xp, w.research.sides.helian.xp],
    morale: w.morale.empire,
    owners: w.map.fronts.map((f) => `${f.owner}${Math.round(f.control)}`).join(','),
    act: w.campaign.act.id,
    intel: w.campaign.intel,
    roles: [...w.ai.roles].map(([k, v]) => [k, v.role, v.node]),
  });
}

describe('save and load (spec: saves are a snapshot of the simulation in IndexedDB)', () => {
  it('random generators can be saved and restored mid-stream', () => {
    const a = createRng('x');
    a.next();
    const b = createRng('y');
    b.setState(a.state());
    expect([a.next(), a.next()]).toEqual([b.next(), b.next()]);
  });

  it('a loaded world goes on exactly as the saved one', { timeout: 300_000 }, () => {
    const w = make();
    const yr = w.clock.calendar.hoursPerYear;
    expect(yr).toBeGreaterThan(0);
    w.campaign.firstContact(true);
    run(w, 0, yr * 2);
    const save = structuredClone(saveWorld(w, 'test', 0));
    const v = loadWorld(save, emptyProfile());
    expect(digest(v)).toBe(digest(w));
    run(w, yr * 2, yr * 3);
    run(v, yr * 2, yr * 3);
    expect(digest(v)).toBe(digest(w));
    expect(JSON.stringify(save).length).toBeLessThan(40_000_000);
  });

  it('a save made at the start loads to the same start', () => {
    const w = make();
    const v = loadWorld(structuredClone(saveWorld(w, 'start', 0)), emptyProfile());
    expect(digest(v)).toBe(digest(w));
  });

  it('the save keeps the seed, the choices and the hour', () => {
    const w = make();
    run(w, 0, 100);
    const s = saveWorld(w, 'x', 5);
    expect(s).toMatchObject({ seed: 'front-a', faction: 'rajian', lengthId: 'standard', difficulty: 'hard', hours: 100, label: 'x', savedAt: 5 });
  });

  it('a save from another version is refused', () => {
    const s = saveWorld(make(), 'x', 0);
    s.snapshot.version = 999;
    expect(() => loadWorld(s, emptyProfile())).toThrow(/another version/);
  });
});
