import { describe, expect, it } from 'vitest';
import { BALANCE_DATA, CALENDAR_DATA, COMBAT_DATA, ECONOMY_DATA, MAP_DATA, UNITS_DATA } from '../src/data/load';
import { Calendar } from '../src/sim/calendar';
import { initialFog } from '../src/sim/fog';
import { Forces } from '../src/sim/forces';
import { generateMap } from '../src/sim/mapgen';
import { Economy } from '../src/sim/economy';
import { systemBodies } from '../src/sim/bodies';
import type { FactionId } from '../src/data/types';

const CAL = new Calendar(CALENDAR_DATA);
const Y = CAL.hoursPerYear;
const C = CAL.solsPerCycle * CAL.hoursPerSol;
const STD = CALENDAR_DATA.lengths.find((l) => l.id === 'standard')!;
const RAPID = CALENDAR_DATA.lengths.find((l) => l.id === 'rapid')!;
const E = ECONOMY_DATA;

function setup(seed = 'econ-a', length = STD) {
  const map = generateMap(seed, MAP_DATA);
  const fog = initialFog(map, MAP_DATA);
  for (const f of map.fronts) {
    fog.rajian.set(f.id, 'visible');
    fog.helian.set(f.id, 'visible');
  }
  const forces = new Forces(map, MAP_DATA, UNITS_DATA, BALANCE_DATA, Y, fog, CALENDAR_DATA.campaignStartYear, C, COMBAT_DATA);
  const eco = new Economy(map, E, forces, Y, C, CALENDAR_DATA.campaignStartYear, length, MAP_DATA.control.claimShare);
  eco.setupStart();
  const step = (h: number) => {
    const to = forces.now + h;
    forces.advance(to);
    eco.advance(to);
  };
  return { map, forces, eco, step };
}

/** A front no one holds, with a habitable world system, for colonizing tests. */
function openWorld(eco: Economy, side: FactionId = 'rajian') {
  const f = eco.map.fronts.find((x) => x.owner !== 'rajian' && x.owner !== 'helian' && x.systems.some((s, i) => s.role === 'world' && eco.maxClass(eco.worldBody(x.id, i)!.habitability) >= 3))!;
  const sys = f.systems.findIndex((s, i) => s.role === 'world' && eco.maxClass(eco.worldBody(f.id, i)!.habitability) >= 3);
  eco.forces.explored[side].add(f.systems[sys].id);
  return { f, sys };
}

describe('system bodies', () => {
  const map = generateMap('bodies-a', MAP_DATA);
  it('are the same every time a system is opened', () => {
    const s = map.fronts[3].systems[5];
    expect(systemBodies(map.seed, s, E)).toEqual(systemBodies(map.seed, s, E));
  });
  it('each habitable-world system holds exactly one settleable world, terran or ocean', () => {
    for (const f of map.fronts)
      for (const s of f.systems.filter((x) => x.role === 'world')) {
        const worlds = systemBodies(map.seed, s, E).bodies.filter((b) => b.world);
        expect(worlds).toHaveLength(1);
        expect(['terran', 'ocean']).toContain(worlds[0].type);
      }
  });
  it('station, listening and resource systems each hold one orbital site of their kind', () => {
    for (const f of map.fronts.slice(0, 10))
      for (const s of f.systems.filter((x) => x.role !== 'world')) {
        const sites = systemBodies(map.seed, s, E).bodies.filter((b) => b.site);
        expect(sites).toHaveLength(1);
        expect(sites[0].site).toBe(s.role);
      }
  });
  it('every world has five ratings from 1 to 5', () => {
    const b = systemBodies(map.seed, map.fronts[0].systems[0], E).bodies;
    for (const x of b) for (const k of ['RS', 'E', 'T', 'R', 'M'] as const) expect(x.ratings[k]).toBeGreaterThanOrEqual(1), expect(x.ratings[k]).toBeLessThanOrEqual(5);
  });
});

describe('world classes and habitability (spec tables)', () => {
  it('the class table follows the Peacekeep classification', () => {
    const c = E.worldClasses.list;
    expect(c.map((x) => x.id)).toEqual(['O-1', 'O-2', 'O-3', 'C-1', 'C-2', 'C-3', 'S-1', 'S-2', 'S-3', 'P']);
    expect(c.map((x) => x.population).slice(0, 9)).toEqual([1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e9, 7e9, 1.5e10]);
    expect(c.map((x) => x.control).slice(0, 6)).toEqual([0.15, 0.3, 0.5, 0.65, 0.8, 0.95]);
    expect(c.map((x) => x.slots)).toEqual([2, 3, 4, 6, 8, 10, 12, 14, 16, 20]);
  });
  it('habitability caps the class: H-3 to S-3, H-2 to C-3, H-1 to O-3, UH-1 to O-1, UH-2 and UH-3 never', () => {
    const { eco } = setup();
    expect(['H-3', 'H-2', 'H-1', 'UH-1', 'UH-2', 'UH-3'].map((h) => eco.maxClass(h))).toEqual([8, 5, 2, 0, -1, -1]);
  });
  it('stations grow from S-1 (5,000 people) to S-5 (50 million) with 1, 2, 4, 6 and 8 slots', () => {
    expect(E.stations.levels.map((l) => l.slots)).toEqual([1, 2, 4, 6, 8]);
    expect(E.stations.levels[0].population).toBe(5000);
    expect(E.stations.levels[4].population).toBe(5e7);
  });
});

describe('start state', () => {
  it('each homeworld is a Prime world with 20 slots and its opening buildings', () => {
    const { eco } = setup();
    for (const side of ['rajian', 'helian'] as FactionId[]) {
      const prime = eco.of(side).find((s) => s.prime)!;
      expect(eco.classOf(prime).id).toBe('P');
      expect(eco.slots(prime)).toBe(20);
      expect(prime.buildings.length).toBeGreaterThan(0);
      expect(prime.population).toBe(E.population.homeworld);
    }
  });
  it('4 to 6 settled colonies stand on the held fronts of home territory', () => {
    const { eco, map } = setup();
    for (const side of ['rajian', 'helian'] as FactionId[]) {
      const home = map.homeworlds.find((h) => h.faction === side)!;
      const cols = eco.of(side).filter((s) => !s.prime);
      expect(cols.length).toBe(home.colonies);
      for (const c of cols) expect(map.fronts.find((f) => f.id === c.node)!.owner).toBe(side);
    }
  });
  it('the opening stocks are the data values', () => {
    const { eco } = setup();
    expect(eco.stocks.rajian.capital).toBe(E.start.capital);
  });
});

describe('stocks, upkeep and scaling', () => {
  it('a year adds income less upkeep to each stock', () => {
    const { eco, step } = setup();
    const r = eco.rates('rajian');
    const before = { ...eco.stocks.rajian };
    step(Y);
    // Population grows a little during the year, so allow a small drift.
    expect(eco.stocks.rajian.materials - before.materials).toBeCloseTo(r.net.materials, -3);
    expect(eco.stocks.rajian.capital / before.capital).toBeGreaterThan(1);
  });
  it('ships and structures cost capital and energy every year', () => {
    const { eco, forces } = setup();
    const u0 = eco.rates('rajian').upkeep.capital;
    const f = forces.createFleet('rajian', 'Upkeep', { node: 'rajia', sys: 0 });
    forces.addUnits(f, forces.types.idx('corvette'), 10);
    const u1 = eco.rates('rajian').upkeep.capital;
    expect(u1 - u0).toBeCloseTo(10 * 1.5e10 * E.upkeep.shipCapitalShare, -3);
    expect(eco.rates('rajian').upkeep.energy).toBeGreaterThan(0);
  });
  it('stocks never fall below zero', () => {
    const { eco, forces, step } = setup();
    const f = forces.createFleet('rajian', 'Huge', { node: 'rajia', sys: 0 });
    forces.addUnits(f, forces.types.idx('dreadnought'), 400);
    step(Y * 3);
    for (const v of Object.values(eco.stocks.rajian)) expect(v).toBeGreaterThanOrEqual(0);
  });
  it('a faster campaign yields more per year and costs less (the presets)', () => {
    const a = setup('econ-a', STD).eco, b = setup('econ-a', RAPID).eco;
    const s = a.of('rajian').find((x) => x.prime)!, t = b.of('rajian').find((x) => x.prime)!;
    expect(b.yieldOf(t).capital / a.yieldOf(s).capital).toBeCloseTo(1.4, 9);
    expect(b.buildingCost(t, 'fusion_reactor').capital / a.buildingCost(s, 'fusion_reactor').capital).toBeCloseTo(0.6, 9);
  });
  it('a rating scales what its buildings give: 0.8 at 1 up to 1.6 at 5', () => {
    const { eco } = setup();
    expect([1, 2, 3, 4, 5].map((r) => eco.ratingFactor(r))).toEqual([0.8, 1, 1.2000000000000002, 1.4, 1.6]);
  });
});

describe('supply and control', () => {
  it('the homeworld and the held gate fronts are supplied at the start', () => {
    const { eco, map } = setup();
    for (const side of ['rajian', 'helian'] as FactionId[]) {
      const net = eco.supplied(side);
      for (const f of map.fronts.filter((x) => x.owner === side)) expect(net.has(f.id)).toBe(true);
    }
  });
  it('a front cut off from the homeworld yields nothing and its people dwindle', () => {
    const { eco, step } = setup();
    const { f, sys } = openWorld(eco);
    const fleet = eco.forces.createFleet('rajian', 'Settlers', { node: f.id, sys });
    eco.forces.addUnits(fleet, eco.forces.types.idx('recon'), 1);
    expect(eco.launchExpedition('rajian', 'outpost', f.id, sys).ok).toBe(true);
    step(E.colonize.holdCycles * C + 500);
    const s = eco.settlementAt(f.id, sys)!;
    expect(s).toBeTruthy();
    // Supplied only if the chain reaches it; make sure the rule holds whichever way the map fell.
    if (!eco.isSupplied(s)) {
      expect(eco.yieldOf(s).capital).toBe(0);
      const p = s.population;
      step(Y);
      expect(s.population).toBeLessThan(p);
    } else expect(eco.yieldOf(s).capital).toBeGreaterThan(0);
  });
  it('Helian supply runs along lanes through held fronts; Rajian supply hops held fronts within fold range', () => {
    const { eco, map } = setup();
    const h = eco.supplied('helian');
    for (const id of h) {
      if (id === 'helio') continue;
      expect(map.links.some((l) => (l.a === id && h.has(l.b)) || (l.b === id && h.has(l.a)))).toBe(true);
    }
    const r = eco.supplied('rajian');
    expect(r.has('rajia')).toBe(true);
  });
  it('holding more worlds and stations than the other empire controls a front; an enemy fleet there contests it', () => {
    const { eco, forces } = setup();
    const own = eco.of('rajian').find((s) => !s.prime)!;
    expect(eco.controls('rajian', own.node)).toBe(true);
    const raid = forces.createFleet('helian', 'Raid', { node: own.node, sys: 0 });
    forces.addUnits(raid, forces.types.idx('fighter'), 3);
    expect(eco.controls('rajian', own.node)).toBe(false);
  });
  it('owning 65% of a front claims it', () => {
    const { eco, step, forces } = setup();
    const { f } = openWorld(eco);
    const total = f.worlds + f.stationSlots;
    const targets = f.systems.map((s, i) => ({ s, i })).filter((x) => x.s.role === 'world' || x.s.role === 'station');
    let n = 0;
    for (const t of targets) {
      if (n >= Math.ceil(total * 0.65)) break;
      const kind = t.s.role === 'world' ? 'outpost' : 'station';
      if (kind === 'outpost' && eco.maxClass(eco.worldBody(f.id, t.i)!.habitability) < 0) continue;
      forces.explored.rajian.add(t.s.id);
      const fl = forces.createFleet('rajian', `S${t.i}`, { node: f.id, sys: t.i });
      forces.addUnits(fl, forces.types.idx('recon'), 1);
      eco.stocks.rajian.capital = 1e15;
      eco.stocks.rajian.materials = 1e9;
      eco.stocks.rajian.energy = 1e9;
      if (eco.launchExpedition('rajian', kind, f.id, t.i).ok) n++;
    }
    step(12 * C);
    if (n / total >= 0.65) expect(f.owner).toBe('rajian');
  });
});

describe('population and growth', () => {
  it('a supplied world grows and climbs a class when it reaches the next population', () => {
    const { eco, step } = setup();
    const c = eco.of('rajian').filter((s) => !s.prime).sort((a, b) => eco.maxClass(b.habitability) - eco.maxClass(a.habitability))[0];
    c.population = E.worldClasses.list[c.level + 1].population * 0.98;
    const lvl = c.level;
    step(Y);
    if (eco.maxClass(c.habitability) > lvl) expect(c.level).toBe(lvl + 1);
  });
  it('a world never climbs past what its habitability allows', () => {
    const { eco, step } = setup();
    const c = eco.of('rajian').find((s) => !s.prime)!;
    c.habitability = 'UH-1';
    c.level = 0;
    c.population = 1e9;
    step(Y);
    expect(c.level).toBe(0);
  });
  it('growth stops when morale is at or below 50%', () => {
    const { eco, step } = setup();
    const c = eco.of('rajian').find((s) => !s.prime)!;
    c.morale = 0.4;
    const p = c.population;
    step(Y);
    expect(c.population).toBe(p);
  });
  it('Secondary S-1 also needs trade, military and government: a trade exchange and a shipyard', () => {
    const { eco, step } = setup();
    const c = eco.of('rajian').find((s) => !s.prime)!;
    c.habitability = 'H-3';
    c.level = 5;
    c.population = 1.2e9;
    step(Y / 10);
    expect(c.level).toBe(5);
    c.buildings.push('trade_exchange', 'shipyard');
    step(Y / 10);
    expect(c.level).toBe(6);
  });
});

describe('buildings', () => {
  it('a building needs its phase, the smallest world class and a free slot', () => {
    const { eco } = setup();
    const prime = eco.of('rajian').find((s) => s.prime)!;
    expect(eco.buildingBlock(prime, 'fusion_reactor')).toBeNull();
    expect(eco.buildingBlock(prime, 'shipyard')).toMatch(/Phase 1/);
    const c = eco.of('rajian').find((s) => !s.prime)!;
    c.level = 0;
    expect(eco.buildingBlock(c, 'barracks')).toMatch(/O-2/);
    c.buildings = ['fusion_reactor', 'extraction_works'];
    expect(eco.buildingBlock(c, 'garrison')).toMatch(/slot/);
  });
  it('construction is paid up front and completes after its build time', () => {
    const { eco, step } = setup();
    const prime = eco.of('rajian').find((s) => s.prime)!;
    const cap = eco.stocks.rajian.capital;
    const n = prime.buildings.length;
    expect(eco.queueBuilding(prime, 'fusion_reactor').ok).toBe(true);
    expect(eco.stocks.rajian.capital).toBeLessThan(cap);
    step(eco.building('fusion_reactor').buildCycles * C - 10);
    expect(prime.buildings.length).toBe(n);
    step(20);
    expect(prime.buildings.length).toBe(n + 1);
  });
  it('stations take only what fits: a mining station holds extraction works but not a survey station', () => {
    const { eco, forces, step } = setup();
    const f = eco.map.fronts.find((x) => x.systems.some((s) => s.role === 'resource'))!;
    const sys = f.systems.findIndex((s) => s.role === 'resource');
    forces.explored.rajian.add(f.systems[sys].id);
    const fl = forces.createFleet('rajian', 'Miners', { node: f.id, sys });
    forces.addUnits(fl, forces.types.idx('recon'), 1);
    expect(eco.launchExpedition('rajian', 'station', f.id, sys).ok).toBe(true);
    step(E.stations.buildCycles * C + 500);
    const st = eco.settlementAt(f.id, sys)!;
    expect(st.kind).toBe('station');
    expect(eco.buildingBlock(st, 'extraction_works')).toBeNull();
    expect(eco.buildingBlock(st, 'survey_station')).toMatch(/Not on/);
  });
  it('cancelling refunds what was paid', () => {
    const { eco } = setup();
    const prime = eco.of('rajian').find((s) => s.prime)!;
    const before = { ...eco.stocks.rajian };
    eco.queueBuilding(prime, 'extraction_works');
    eco.cancel(prime, 'construction', 0);
    expect(eco.stocks.rajian.capital).toBeCloseTo(before.capital, 0);
  });
});

describe('production', () => {
  it('light shipyards build fighters; each yard is a production line; new ships form a yard fleet', () => {
    const { eco, forces, step } = setup();
    const prime = eco.of('rajian').find((s) => s.prime)!;
    expect(eco.lines(prime, 'fighter')).toBe(2);
    expect(eco.queueShips(prime, 'fighter', 4).ok).toBe(true);
    step(E.buildHours.fighter * 2 + 1);
    const yard = forces.fleets.find((f) => f.name === `${prime.name} Yard`)!;
    expect(forces.size(yard)).toBe(4);
  });
  it('hulls wait for their year, the right yard, and hull materials', () => {
    const { eco } = setup();
    const prime = eco.of('rajian').find((s) => s.prime)!;
    expect(eco.shipBlock(prime, 'corvette')).toMatch(/2303/);
    expect(eco.shipBlock(prime, 'swarm_drone')).toMatch(/other empire/);
    expect(eco.shipBlock(prime, 'recon')).toBeNull();
  });
  it('a ship costs its UC price in capital, with materials and energy in proportion', () => {
    const { eco } = setup();
    const prime = eco.of('rajian').find((s) => s.prime)!;
    const c = eco.shipCost(prime, 'fighter');
    expect(c.capital).toBe(3e8);
    expect(c.materials).toBeCloseTo(3e8 * E.shipCosts.materialsPerUC, 6);
  });
});

describe('expeditions: outposts and stations', () => {
  it('founding an outpost needs an explored system and a fleet there', () => {
    const { eco, forces } = setup();
    const { f, sys } = openWorld(eco);
    forces.explored.rajian.delete(f.systems[sys].id);
    expect(eco.expeditionBlock('rajian', 'outpost', f.id, sys)).toMatch(/Explore/);
    forces.explored.rajian.add(f.systems[sys].id);
    expect(eco.expeditionBlock('rajian', 'outpost', f.id, sys)).toMatch(/fleet/);
  });
  it('the expedition flies to the world, then holds it 6 cycles before it becomes an O-1 outpost', () => {
    const { eco, forces, step } = setup();
    const { f, sys } = openWorld(eco);
    const fl = forces.createFleet('rajian', 'Settlers', { node: f.id, sys });
    forces.addUnits(fl, forces.types.idx('recon'), 1);
    expect(eco.launchExpedition('rajian', 'outpost', f.id, sys).ok).toBe(true);
    const e = eco.expeditions[0];
    expect(e.land - e.depart).toBe(eco.flightHours(f.id, sys, e.body));
    expect(e.done - e.land).toBe(6 * C);
    step(e.done - forces.now - 5);
    expect(eco.settlementAt(f.id, sys)).toBeUndefined();
    step(10);
    const s = eco.settlementAt(f.id, sys)!;
    expect(eco.classOf(s).id).toBe('O-1');
    expect(s.population).toBe(1e4);
  });
  it('an enemy fleet in the system stops the hold', () => {
    const { eco, forces, step } = setup();
    const { f, sys } = openWorld(eco);
    const fl = forces.createFleet('rajian', 'Settlers', { node: f.id, sys });
    forces.addUnits(fl, forces.types.idx('recon'), 1);
    eco.launchExpedition('rajian', 'outpost', f.id, sys);
    const done = eco.expeditions[0].done;
    const enemy = forces.createFleet('helian', 'Watcher', { node: f.id, sys });
    forces.addUnits(enemy, forces.types.idx('recon'), 1);
    forces.setStance(enemy, 'holdFire');
    forces.setStance(fl, 'holdFire');
    step(done - forces.now + 10);
    expect(eco.settlementAt(f.id, sys)).toBeUndefined();
    expect(eco.expeditions[0].paused).toBeGreaterThan(0);
  });
  it('a Rajian fleet recalibrates for a cycle after a flight inside a system', () => {
    const { eco, forces } = setup();
    const { f, sys } = openWorld(eco);
    const fl = forces.createFleet('rajian', 'Settlers', { node: f.id, sys });
    forces.addUnits(fl, forces.types.idx('recon'), 1);
    eco.launchExpedition('rajian', 'outpost', f.id, sys);
    expect(fl.driveReadyAt).toBe(eco.expeditions[0].land + C);
  });
  it('worlds unsafe for all life cannot be settled', () => {
    const { eco, forces } = setup();
    const { f, sys } = openWorld(eco);
    const fl = forces.createFleet('rajian', 'Settlers', { node: f.id, sys });
    forces.addUnits(fl, forces.types.idx('recon'), 1);
    eco.worldBody(f.id, sys)!.habitability = 'UH-2';
    expect(eco.expeditionBlock('rajian', 'outpost', f.id, sys)).toMatch(/Unsafe/);
  });
});

describe('energy', () => {
  it('folds draw on the energy stock; at zero there is no FTL', () => {
    const { eco, forces, step } = setup();
    forces.spawnStartForces();
    const recon = forces.fleets.find((f) => f.side === 'rajian' && f.name === 'Recon 1')!;
    const target = eco.map.fronts.find((f) => f.id !== recon.at.node && forces.isFoldTarget('rajian', f.id))!;
    eco.stocks.rajian.energy = 0;
    forces.issue(recon, { kind: 'move', target: { node: target.id, sys: 0 } });
    // Energy income comes back in through the year; check the very next hours.
    forces.advance(forces.now + 1);
    expect(recon.at.node).not.toBe(target.id);
    expect(forces.events.some((e) => e.text.includes('no energy'))).toBe(true);
    eco.stocks.rajian.energy = 1e6;
    step(10);
    expect(recon.at.node).toBe(target.id);
  });
  it('with no energy, shields drop to half their resistance', () => {
    const { eco, forces } = setup();
    eco.stocks.helian.energy = 0;
    expect(forces.shieldFactor('helian')).toBe(E.shields.resistanceShare);
    expect(forces.shieldFactor('rajian')).toBe(1);
  });
});
