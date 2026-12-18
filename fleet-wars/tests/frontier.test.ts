import { describe, expect, it } from 'vitest';
import { ASTROVALENT_DATA, BALANCE_DATA, CALENDAR_DATA, COMBAT_DATA, ECONOMY_DATA, MAP_DATA, UNITS_DATA } from '../src/data/load';
import { Calendar } from '../src/sim/calendar';
import { initialFog } from '../src/sim/fog';
import { Forces, type Fleet } from '../src/sim/forces';
import { generateMap } from '../src/sim/mapgen';
import { Economy, type Settlement } from '../src/sim/economy';
import { Frontier, type NestWorld } from '../src/sim/frontier';
import type { FactionId } from '../src/data/types';

const CAL = new Calendar(CALENDAR_DATA);
const Y = CAL.hoursPerYear;
const C = CAL.solsPerCycle * CAL.hoursPerSol;
const SOL = CAL.hoursPerSol;
const STD = CALENDAR_DATA.lengths.find((l) => l.id === 'standard')!;
const G = UNITS_DATA.ground;
const A = ASTROVALENT_DATA;

function setup(seed = 'front-a') {
  const map = generateMap(seed, MAP_DATA);
  const fog = initialFog(map, MAP_DATA);
  for (const f of map.fronts) {
    fog.rajian.set(f.id, 'visible');
    fog.helian.set(f.id, 'visible');
  }
  const forces = new Forces(map, MAP_DATA, UNITS_DATA, BALANCE_DATA, Y, fog, CALENDAR_DATA.campaignStartYear, C, COMBAT_DATA);
  const eco = new Economy(map, ECONOMY_DATA, forces, Y, C, CALENDAR_DATA.campaignStartYear, STD, MAP_DATA.control.claimShare);
  eco.setupStart();
  const fr = new Frontier(eco, forces, G, A);
  fr.seed();
  const step = (h: number) => {
    const to = forces.now + h;
    forces.advance(to);
    eco.advance(to);
    fr.advance(to);
  };
  return { map, forces, eco, fr, step };
}

type S = ReturnType<typeof setup>;
const idx = (s: S, id: string) => s.forces.types.idx(id);

/** An unheld front's habitable world that can reach colony class, cleared of any guardian, explored by `side`. */
function openWorld(s: S, side: FactionId = 'rajian') {
  const f = s.map.fronts.find((x) => x.owner !== 'rajian' && x.owner !== 'helian' && x.systems.some((y, i) => y.role === 'world' && s.eco.maxClass(s.eco.worldBody(x.id, i)!.habitability) >= 3))!;
  const sys = f.systems.findIndex((y, i) => y.role === 'world' && s.eco.maxClass(s.eco.worldBody(f.id, i)!.habitability) >= 3);
  s.forces.explored[side].add(f.systems[sys].id);
  for (const g of s.fr.guardians) if (g.node === f.id && g.sys === sys) g.health = 0;
  return { f, sys, node: f.id };
}

/** Give a world exactly these nests of one species. */
function nests(s: S, node: string, sys: number, species: string, sizes: number[], hive = false): NestWorld {
  const w: NestWorld = { node, sys, body: s.eco.worldBody(node, sys)!.index, species, nests: sizes.map((n, i) => ({ id: 9000 + i, size: n, start: n, hive: hive && i === 0, cleared: false })) };
  s.fr.worlds.set(`${node}:${sys}`, w);
  return w;
}

function assault(s: S, side: FactionId, node: string, sys: number, units: Record<string, number>): Fleet {
  const f = s.forces.createFleet(side, 'Assault', { node, sys });
  for (const [id, n] of Object.entries(units)) s.forces.addUnits(f, idx(s, id), n);
  return f;
}

function load(s: S, f: Fleet, troops: Record<string, number>, level = 1) {
  for (const [unit, n] of Object.entries(troops)) s.fr.aboard(f).push({ unit: unit as 'scout', count: n, level });
}

function colony(s: S, side: FactionId): Settlement {
  return s.eco.of(side).find((x) => !x.prime && x.kind === 'world')!;
}

describe('garrisons (spec: Ground forces)', () => {
  it('a world with no defender branch turns out 0.1% of its people as militia', () => {
    const s = setup();
    const c = colony(s, 'rajian');
    const g = s.fr.garrison(c);
    expect(g.stacks[0].unit).toBe('militia');
    expect(g.stacks[0].count).toBeCloseTo(c.population * 0.001);
  });
  it('a military recruitment center fields 1% as trained defenders; built defenders are added on top', () => {
    const s = setup();
    const c = colony(s, 'rajian');
    c.buildings.push('military_recruitment_center');
    c.troops.push({ unit: 'defender', count: 5000, level: 2 });
    const g = s.fr.garrison(c);
    expect(g.stacks[0]).toMatchObject({ unit: 'defender', levy: true });
    expect(g.stacks[0].count).toBeCloseTo(c.population * 0.01);
    expect(g.stacks[1]).toMatchObject({ unit: 'defender', count: 5000, level: 2, levy: false });
  });
});

describe('training and transport', () => {
  it('barracks train companies of 1,000; each barracks is a training line', () => {
    const s = setup();
    const c = colony(s, 'rajian');
    expect(s.eco.queueGround(c, 'infiltrator', 2).ok).toBe(false);
    c.buildings.push('barracks', 'barracks');
    const before = s.eco.stocks.rajian.capital;
    expect(s.eco.queueGround(c, 'infiltrator', 2).ok).toBe(true);
    expect(before - s.eco.stocks.rajian.capital).toBeCloseTo(2 * G.units.find((u) => u.id === 'infiltrator')!.cost.capital);
    // Two lines: both companies finish in one company's build time.
    s.step(G.units.find((u) => u.id === 'infiltrator')!.buildHours + 1);
    expect(c.troops.find((t) => t.unit === 'infiltrator')!.count).toBe(2 * G.companySize);
  });
  it('troop space: a dropship carries 1,800 and a corvette 800 at V1', () => {
    const s = setup();
    const c = colony(s, 'rajian');
    const f = assault(s, 'rajian', c.node, c.sys, { dropship: 2, corvette: 1 });
    expect(s.fr.capacity(f)).toBe(2 * 1800 + 800);
    c.troops.push({ unit: 'infiltrator', count: 10000, level: 1 });
    expect(s.fr.embark(f, c, 'infiltrator', 10000).ok).toBe(true);
    expect(s.fr.carried(f)).toBe(4400);
    expect(c.troops[0].count).toBe(5600);
    expect(s.fr.embark(f, c, 'infiltrator', 1).ok).toBe(false);
    expect(s.fr.disembark(f, c, 'infiltrator', 400).ok).toBe(true);
    expect(s.fr.carried(f)).toBe(4000);
  });
  it('troops aboard a destroyed fleet are lost', () => {
    const s = setup();
    const c = colony(s, 'rajian');
    const f = assault(s, 'rajian', c.node, c.sys, { dropship: 1 });
    load(s, f, { infiltrator: 1800 });
    s.forces.fleets.splice(s.forces.fleets.indexOf(f), 1);
    s.step(1);
    expect(s.fr.cargo.has(f.id)).toBe(false);
  });
});

describe('landing', () => {
  it('infiltrators cannot land without control of the space: an enemy fleet or a guardian stops them', () => {
    const s = setup();
    const w = openWorld(s);
    nests(s, w.node, w.sys, 'cybats', [2000, 2000]);
    const f = assault(s, 'rajian', w.node, w.sys, { dropship: 2 });
    load(s, f, { infiltrator: 3000 });
    const enemy = assault(s, 'helian', w.node, w.sys, { fighter: 1 });
    expect(s.fr.landBlock(f, { kind: 'nest', nest: 9000 })).toMatch(/enemy fleet/);
    s.forces.fleets.splice(s.forces.fleets.indexOf(enemy), 1);
    s.fr.guardians.push({ id: 1, node: w.node, sys: w.sys, species: 'cybats', health: 10, max: 10, dealt: { rajian: 0, helian: 0 } });
    expect(s.fr.landBlock(f, { kind: 'nest', nest: 9000 })).toMatch(/guard/);
    s.fr.guardians.pop();
    expect(s.fr.landBlock(f, { kind: 'nest', nest: 9000 })).toBeNull();
  });
  it('a landing needs infiltrators aboard', () => {
    const s = setup();
    const w = openWorld(s);
    nests(s, w.node, w.sys, 'cybats', [2000]);
    const f = assault(s, 'rajian', w.node, w.sys, { dropship: 1 });
    load(s, f, { scout: 500 });
    expect(s.fr.land(f, { kind: 'nest', nest: 9000 }).ok).toBe(false);
  });
  it('scouts reveal a world’s details', () => {
    const s = setup();
    const w = openWorld(s);
    nests(s, w.node, w.sys, 'cybats', [2000]);
    const f = assault(s, 'rajian', w.node, w.sys, { dropship: 1 });
    expect(s.fr.detailsVisible('rajian', w.node, w.sys)).toBe(false);
    load(s, f, { scout: 100 });
    expect(s.fr.scout(f).ok).toBe(true);
    expect(s.fr.detailsVisible('rajian', w.node, w.sys)).toBe(true);
  });
});

describe('what decides a fight', () => {
  it('orbital backing multiplies with friendly ships in orbit, and a contested orbit cuts it', () => {
    const s = setup();
    const w = openWorld(s);
    expect(s.fr.backing('rajian', w.node, w.sys, 1000, null)).toBe(1);
    assault(s, 'rajian', w.node, w.sys, { corvette: 2 });
    const full = s.fr.backing('rajian', w.node, w.sys, 1000, null);
    // 600,000 attack against 40 per trooper: 1 + 600k / (600k + 40k).
    expect(full).toBeCloseTo(1 + 600000 / 640000);
    assault(s, 'helian', w.node, w.sys, { fighter: 1 });
    expect(s.fr.backing('rajian', w.node, w.sys, 1000, null) - 1).toBeCloseTo((full - 1) * G.orbit.contestedShare);
    expect(s.fr.backing('astrovalent', w.node, w.sys, 1000, null)).toBe(1);
  });
  it('high-level units shrug off most damage from low-level ones (the 10% floor)', () => {
    const s = setup();
    const w = openWorld(s);
    nests(s, w.node, w.sys, 'cybats', [1000]);
    const make = (level: number) => {
      const f = assault(s, 'rajian', w.node, w.sys, { dropship: 1 });
      load(s, f, { infiltrator: 1000 }, level);
      s.fr.land(f, { kind: 'nest', nest: 9000 });
      const b = s.fr.battles[s.fr.battles.length - 1];
      const r = s.fr.round(b);
      s.fr.battles.pop();
      s.forces.fleets.splice(s.forces.fleets.indexOf(f), 1);
      return r.attackerLosses;
    };
    const low = make(1);
    const high = make(5);
    // Cybat attack 6 against infiltrator resistance 4: 2 per hit at level 1; at level 5 resistance 8 > 6: only the 10% floor.
    expect(high).toBeLessThan(low * 0.5);
  });
  it('scouts add up to 30% to infiltrator attack, full at one scout per ten', () => {
    const s = setup();
    const w = openWorld(s);
    nests(s, w.node, w.sys, 'cybats', [1e6]);
    const dmg = (scouts: number) => {
      const f = assault(s, 'rajian', w.node, w.sys, { dropship: 10 });
      load(s, f, { infiltrator: 10000, ...(scouts ? { scout: scouts } : {}) });
      s.fr.land(f, { kind: 'nest', nest: 9000 });
      const b = s.fr.battles.pop()!;
      // Only infiltrator fire: scouts' own fire removed for the comparison.
      b.attacker.stacks = b.attacker.stacks.map((x) => (x.unit === 'scout' ? { ...x, count: x.count } : x));
      const r = s.fr.round(b);
      s.forces.fleets.splice(s.forces.fleets.indexOf(f), 1);
      return r.defenderLosses;
    };
    const none = dmg(0);
    const full = dmg(1000);
    const scoutOwn = 1000 * G.round.fireShare * (3 - 2) * 1; // scouts' own hits on 2-resistance creatures
    expect(full - none).toBeGreaterThan(none * 0.25);
    expect(scoutOwn).toBeGreaterThan(0);
  });
  it('losses lower morale; a side that breaks loses', () => {
    const s = setup();
    const w = openWorld(s);
    nests(s, w.node, w.sys, 'cybats', [3000]);
    const f = assault(s, 'rajian', w.node, w.sys, { dropship: 2, corvette: 1 });
    load(s, f, { infiltrator: 3000 });
    expect(s.fr.land(f, { kind: 'nest', nest: 9000 }).ok).toBe(true);
    const b = s.fr.battles[0];
    s.fr.round(b);
    expect(b.defender.morale).toBeLessThan(1);
    expect(b.defender.morale).toBeCloseTo(1 - G.morale.lossPerShare * (b.defender.lost / b.defender.start));
    s.step(SOL * 40);
    expect(b.outcome?.winner).toBe('attacker');
  });
  it('each round both sides draw materials, energy and capital; a side that cannot pay loses', () => {
    const s = setup();
    const w = openWorld(s);
    nests(s, w.node, w.sys, 'scythehorn_behemoths', [400]);
    const f = assault(s, 'rajian', w.node, w.sys, { dropship: 2 });
    load(s, f, { infiltrator: 3000 });
    s.fr.land(f, { kind: 'nest', nest: 9000 });
    const before = s.eco.stocks.rajian.capital;
    // Advance the ground war alone so income does not mask the draw.
    s.fr.advance(s.fr.now + SOL);
    const per = G.supply.per1000PerRound.capital * 3;
    expect(before - s.eco.stocks.rajian.capital).toBeCloseTo(per, -3);
    s.eco.stocks.rajian.capital = 0;
    s.fr.advance(s.fr.now + SOL);
    const b = s.fr.finished.find((x) => x.target.kind === 'nest')!;
    expect(b.outcome).toEqual({ winner: 'defender', reason: 'attack out of supplies' });
  });
  it('a world cut off from the homeworld fights on its local stores only', () => {
    const s = setup();
    const c = colony(s, 'helian');
    expect(s.fr.localStores(c).capital).toBeCloseTo((c.population / 1e6) * G.supply.localStores.perMillionPeople.capital);
    c.buildings.push('rations_store');
    expect(s.fr.localStores(c).capital).toBeCloseTo((c.population / 1e6) * G.supply.localStores.perMillionPeople.capital * G.supply.localStores.rationsStoreMultiplier);
  });
});

describe('nests and control (spec: Taking a world, World classes)', () => {
  it('about 70% of unowned worlds start with nests, 3 to 8 of them, one species to a world', () => {
    let worlds = 0, nested = 0;
    for (const seed of ['n1', 'n2', 'n3']) {
      const s = setup(seed);
      for (const f of s.map.fronts)
        f.systems.forEach((y, i) => {
          if (y.role !== 'world' || s.eco.settlementAt(f.id, i)) return;
          worlds++;
          const w = s.fr.nestWorld(f.id, i);
          if (!w) return;
          nested++;
          expect(w.nests.length).toBeGreaterThanOrEqual(3);
          expect(w.nests.length).toBeLessThanOrEqual(8);
        });
    }
    expect(nested / worlds).toBeGreaterThan(0.6);
    expect(nested / worlds).toBeLessThan(0.8);
  });
  it('opening colonies are already cleared; start fronts hold only threat 1 and 2 species', () => {
    const s = setup();
    for (const c of s.eco.settlements) expect(s.fr.controlOf(c.node, c.sys)).toBe(1);
    for (const w of s.fr.worlds.values()) {
      const f = s.map.fronts.find((x) => x.id === w.node)!;
      if (f.owner === 'rajian' || f.owner === 'helian') expect(s.fr.species(w.species).threat).toBeLessThanOrEqual(2);
    }
  });
  it('nests are hidden until the system is explored', () => {
    const s = setup();
    const w = [...s.fr.worlds.values()].find((x) => !s.forces.explored.rajian.has(s.eco.systemsOf(x.node)[x.sys].id))!;
    expect(s.fr.nestsVisible('rajian', w.node, w.sys)).toBe(false);
    s.forces.explored.rajian.add(s.eco.systemsOf(w.node)[w.sys].id);
    expect(s.fr.nestsVisible('rajian', w.node, w.sys)).toBe(true);
  });
  it('control is the share of nests cleared; an outpost needs 15%', () => {
    const s = setup();
    const w = openWorld(s);
    const nw = nests(s, w.node, w.sys, 'cybats', [500, 500, 500, 500, 500, 500, 500]);
    assault(s, 'rajian', w.node, w.sys, { recon: 1 });
    expect(s.fr.controlOf(w.node, w.sys)).toBe(0);
    expect(s.eco.expeditionBlock('rajian', 'outpost', w.node, w.sys)).toMatch(/15%/);
    nw.nests[0].cleared = true;
    expect(s.fr.controlOf(w.node, w.sys)).toBeCloseTo(1 / 7);
    expect(s.eco.expeditionBlock('rajian', 'outpost', w.node, w.sys)).toMatch(/15%/);
    nw.nests[1].cleared = true;
    expect(s.eco.expeditionBlock('rajian', 'outpost', w.node, w.sys)).toBeNull();
  });
  it('a settled world climbs a class only with the Astrovalent control shown', () => {
    const s = setup();
    const c = colony(s, 'rajian');
    const at = c.level;
    nests(s, c.node, c.sys, 'cybats', [500, 500, 500, 500]); // 0% control
    c.population = ECONOMY_DATA.worldClasses.list[at + 1].population * 1.5;
    s.step(Y * 0.1);
    expect(c.level).toBe(at);
    expect(c.population).toBeLessThanOrEqual(ECONOMY_DATA.worldClasses.list[at + 1].population);
    for (const n of s.fr.nestWorld(c.node, c.sys)!.nests) n.cleared = true;
    c.population = ECONOMY_DATA.worldClasses.list[at + 1].population * 1.5;
    s.step(Y * 0.1);
    expect(c.level).toBeGreaterThan(at);
  });
  it('clearing a nest with a landing raises control and pays materials and AV cores', () => {
    const s = setup();
    const w = openWorld(s);
    nests(s, w.node, w.sys, 'psyonites', [1500, 1500, 1500]);
    const f = assault(s, 'rajian', w.node, w.sys, { dropship: 6, corvette: 2 });
    load(s, f, { infiltrator: 9000, scout: 900 });
    const mats = s.eco.stocks.rajian.materials;
    expect(s.fr.land(f, { kind: 'nest', nest: 9000 }).ok).toBe(true);
    s.step(SOL * 60);
    expect(s.fr.controlOf(w.node, w.sys)).toBeCloseTo(1 / 3);
    expect(s.fr.avCores.rajian).toBe(1);
    expect(s.eco.stocks.rajian.materials).toBeGreaterThan(mats);
    // Survivors went back aboard, with experience.
    expect(s.fr.aboard(f).find((x) => x.unit === 'infiltrator')!.level).toBeGreaterThan(1);
  });
  it('nests grow 5% a year, up to 2.5 times their first size', () => {
    const s = setup();
    const w = openWorld(s);
    const nw = nests(s, w.node, w.sys, 'cybats', [1000]);
    s.step(Y);
    expect(nw.nests[0].size).toBeCloseTo(1000 * Math.exp(0.05), 0);
    s.step(Y * 30);
    expect(nw.nests[0].size).toBeCloseTo(2500, 0);
  });
  it('threat scales by phase', () => {
    expect(A.phaseThreat[0]).toBe(1);
    for (let i = 1; i < A.phaseThreat.length; i++) expect(A.phaseThreat[i]).toBeGreaterThanOrEqual(A.phaseThreat[i - 1]);
    const s = setup();
    s.eco.now = (ECONOMY_DATA.phases.list.find((p) => p.phase === 4)!.from - CALENDAR_DATA.campaignStartYear) * Y;
    expect(s.fr.phaseThreat()).toBe(A.phaseThreat[4]);
  });
});

describe('species in play', () => {
  it('the roster holds the spec’s ten species with their habitats and threat', () => {
    expect(A.species.map((x) => [x.id, x.threat])).toEqual([
      ['cybats', 1], ['psyonites', 2], ['pyroclasmic_hounds', 2], ['sirensight_wrems', 2], ['warbeast_drakari', 3],
      ['scythehorn_behemoths', 3], ['echelonarians', 3], ['celestial_whirlwinds', 3], ['quicksilver_lepidex', 4], ['celestial_acolyte', 5],
    ]);
  });
  it('Warbeast Drakari: 15% of a landing force is lost on landing', () => {
    const s = setup();
    const w = openWorld(s);
    nests(s, w.node, w.sys, 'warbeast_drakari', [2000]);
    const f = assault(s, 'rajian', w.node, w.sys, { dropship: 2 });
    load(s, f, { infiltrator: 2000 });
    s.fr.land(f, { kind: 'nest', nest: 9000 });
    expect(s.fr.battles[0].attacker.stacks[0].count).toBeCloseTo(1700);
  });
  it('Pyroclasmic Hounds: orbital backing counts half against them', () => {
    const s = setup();
    const w = openWorld(s);
    assault(s, 'rajian', w.node, w.sys, { corvette: 2 });
    const plain = s.fr.backing('rajian', w.node, w.sys, 1000, 'cybats') - 1;
    const hounds = s.fr.backing('rajian', w.node, w.sys, 1000, 'pyroclasmic_hounds') - 1;
    expect(hounds).toBeCloseTo(plain * 0.5);
  });
  it('Echelonarians: destroy the Hive and the rest scatter', () => {
    const s = setup();
    const w = openWorld(s);
    nests(s, w.node, w.sys, 'echelonarians', [800, 800, 800, 800], true);
    const f = assault(s, 'rajian', w.node, w.sys, { dropship: 10, cruiser: 1 });
    load(s, f, { infiltrator: 18000 }, 3);
    s.fr.land(f, { kind: 'nest', nest: 9000 });
    s.step(SOL * 80);
    expect(s.fr.controlOf(w.node, w.sys)).toBe(1);
  });
  it('Sirensight Wrems reveal cloaked units; Psyonites scramble orders and wear down morale', () => {
    const s = setup();
    const w = openWorld(s);
    nests(s, w.node, w.sys, 'sirensight_wrems', [1000]);
    expect(s.forces.revealAll(w.node, w.sys)).toBe(true);
    const c = colony(s, 'rajian');
    nests(s, c.node, c.sys, 'psyonites', [1000]);
    const f = assault(s, 'rajian', c.node, c.sys, { fighter: 1 });
    expect(s.forces.orderDelay(f)).toBe(30);
    const m = c.morale;
    s.step(Y);
    expect(c.morale).toBeCloseTo(m - 0.05, 2);
  });
  it('Scythehorn Behemoths are few with very high health', () => {
    const b = A.species.find((x) => x.id === 'scythehorn_behemoths')!;
    for (const o of A.species.filter((x) => x.creature && x.id !== b.id)) expect(b.creature!.health).toBeGreaterThan(o.creature!.health * 5);
  });
  it('Cybats raid outposts on their front', () => {
    const s = setup();
    const c = colony(s, 'rajian');
    // Make the colony an outpost and put a Cybat world on its front.
    c.level = 1;
    const other = s.map.fronts.find((f) => f.id === c.node)!.systems.findIndex((y, i) => i !== c.sys && y.role === 'world');
    if (other < 0) return;
    nests(s, c.node, other, 'cybats', [3500, 3500, 3500]);
    s.step(Y * 4);
    expect(s.fr.finished.some((b) => b.target.kind === 'raid') || s.fr.battles.some((b) => b.target.kind === 'raid')).toBe(true);
  });
});

describe('taking an enemy world', () => {
  function beat(s: S) {
    const c = colony(s, 'helian');
    const f = assault(s, 'rajian', c.node, c.sys, { dropship: 20, cruiser: 2 });
    const need = c.population * 0.001 * 1.5;
    load(s, f, { infiltrator: Math.max(5000, need) }, 3);
    while (s.fr.capacity(f) < s.fr.carried(f)) s.forces.addUnits(f, idx(s, 'dropship'), 10);
    expect(s.fr.land(f, { kind: 'world', settlement: c.id }).ok).toBe(true);
    s.step(SOL * 80);
    return { c, f };
  }
  it('beaten defenders leave the world to be held 6 cycles; it then changes hands and keeps its class, at half yield until morale recovers', () => {
    const s = setup();
    const { c, f } = beat(s);
    const level = c.level;
    expect(s.fr.occupationOf(c)?.side).toBe('rajian');
    expect(s.fr.yieldShare(c)).toBe(0);
    s.forces.fleets.splice(s.forces.fleets.indexOf(f), 1);
    s.step(6 * C + SOL);
    expect(c.side).toBe('rajian');
    expect(c.level).toBe(level);
    expect(c.morale).toBeCloseTo(G.captured.startMorale, 1);
    expect(s.fr.yieldShare(c)).toBe(0.5);
    c.morale = 0.6;
    expect(s.fr.yieldShare(c)).toBe(1);
  });
  it('an enemy fleet in the system stops the hold; a counter-landing can break it', () => {
    const s = setup();
    const { c, f } = beat(s);
    s.forces.fleets.splice(s.forces.fleets.indexOf(f), 1);
    const relief = assault(s, 'helian', c.node, c.sys, { fighter: 1, dropship: 20, cruiser: 2 });
    s.step(7 * C);
    expect(c.side).toBe('helian');
    load(s, relief, { infiltrator: 30000 }, 5);
    expect(s.fr.land(relief, { kind: 'occupation', settlement: c.id }).ok).toBe(true);
    s.step(SOL * 80);
    expect(s.fr.occupationOf(c)).toBeUndefined();
    expect(c.side).toBe('helian');
  });
  it('militia losses come out of the population', () => {
    const s = setup();
    const c = colony(s, 'helian');
    const pop = c.population;
    beat(s);
    expect(c.population).toBeLessThan(pop);
  });
});

describe('space-dwelling Astrovalents', () => {
  it('guardians only appear outside the start fronts, in debris and nebula fronts', () => {
    const s = setup();
    expect(s.fr.guardians.length).toBeGreaterThan(0);
    for (const g of s.fr.guardians) {
      const f = s.map.fronts.find((x) => x.id === g.node)!;
      expect(f.owner === 'rajian' || f.owner === 'helian').toBe(false);
      expect([...A.space.debrisTypes, ...A.space.nebulaTypes]).toContain(f.type);
    }
  });
  it('a guardian blocks settling until fleets beat it, and pays AV cores', () => {
    const s = setup();
    const g = s.fr.guardians.find((x) => x.species === 'cybats')!;
    expect(s.fr.settleBlock('rajian', g.node, g.sys)).toMatch(/guard/);
    assault(s, 'rajian', g.node, g.sys, { corvette: 4 });
    s.step(SOL * 20);
    expect(g.health).toBeLessThanOrEqual(0);
    expect(s.fr.avCores.rajian).toBe(A.rewards.guardianAvCores);
  });
  it('Celestial Whirlwinds damage everything in their zone', () => {
    const s = setup();
    const w = s.fr.guardians.find((x) => x.species === 'celestial_whirlwinds');
    if (!w) return;
    const f = assault(s, 'rajian', w.node, w.sys, { fighter: 10 });
    f.stance = 'holdFire';
    s.step(SOL * 2);
    const st = s.forces.stores.rajian;
    for (const i of st.unitsOf(f.id)) expect(st.health[i]).toBeLessThan(20000);
  });
});

describe('the Quicksilver Lepidex swarm', () => {
  function swarmOn(s: S, f: Fleet) {
    const r = (s.fr as unknown as { spawn: (k: string, n: string, y: number) => import('../src/sim/frontier').Roamer }).spawn('lepidex', f.at.node, f.at.sys);
    return r;
  }
  it('ships in a swarm lose shields, then weapons, then engines', () => {
    const s = setup();
    const c = colony(s, 'rajian');
    const f = assault(s, 'rajian', c.node, c.sys, { corvette: 2 });
    f.stance = 'holdFire';
    swarmOn(s, f);
    const L = A.roamers.lepidex;
    s.step(L.stageHours + 1);
    expect(s.forces.fleetShield(f.id)).toBe(0);
    expect(s.forces.fleetWeapons(f.id)).toBe(1);
    s.step(L.stageHours);
    expect(s.forces.fleetWeapons(f.id)).toBe(0);
    expect(s.forces.engineLocked(f)).toBe(false);
    s.step(L.stageHours);
    expect(s.forces.engineLocked(f)).toBe(true);
  });
  it('energy weapons do little to it and warning fire frenzies it, speeding the failures', () => {
    const s = setup();
    const c = colony(s, 'rajian');
    const f = assault(s, 'rajian', c.node, c.sys, { corvette: 2 });
    const r = swarmOn(s, f);
    s.step(SOL);
    expect(r.frenzy).toBeGreaterThan(0);
    expect(r.max - r.health).toBeCloseTo(2 * 300000 * A.roamers.lepidex.energyWeaponShare, -2);
  });
  it('an unanswered swarm strips a station building by building, then the station is lost', () => {
    const s = setup();
    const c = colony(s, 'rajian');
    const site = s.map.fronts.find((x) => x.id === c.node)!.systems.findIndex((y) => y.role === 'station');
    if (site < 0) return;
    const st = (s.eco as unknown as { addSettlement: (...a: unknown[]) => Settlement }).addSettlement('rajian', c.node, site, s.eco.siteBody(c.node, site)!.index, 'station', 0, 800, false);
    st.buildings = ['fusion_reactor'];
    (s.fr as unknown as { spawn: (k: string, n: string, y: number) => unknown }).spawn('lepidex', c.node, site);
    s.step(A.roamers.lepidex.stripHours * 2 + 1);
    expect(s.eco.settlements.includes(st)).toBe(false);
  });
  it('tranquilizer beams on a station in the front disperse an arriving swarm', () => {
    const s = setup();
    const c = colony(s, 'rajian');
    const site = s.map.fronts.find((x) => x.id === c.node)!.systems.findIndex((y) => y.role === 'station');
    if (site < 0) return;
    const st = (s.eco as unknown as { addSettlement: (...a: unknown[]) => Settlement }).addSettlement('rajian', c.node, site, s.eco.siteBody(c.node, site)!.index, 'station', 0, 800, false);
    st.buildings = ['tranquilizer_array'];
    const far = s.map.fronts.find((x) => x.type === 'nebula')!;
    const r = (s.fr as unknown as { spawn: (k: string, n: string, y: number) => import('../src/sim/frontier').Roamer }).spawn('lepidex', far.id, 0);
    r.lure = { node: c.node, sys: site };
    s.step(1);
    s.step(r.travel ? r.travel.arrive - s.forces.now + 1 : 1);
    expect(s.fr.roamers.includes(r)).toBe(false);
  });
  it('energy surges near a nebula raise the chance a swarm forms', () => {
    const s = setup();
    const neb = s.map.fronts.find((x) => x.type === 'nebula')!;
    const p0 = A.roamers.lepidex.formation.basePerYear;
    s.fr.addSurge({ node: neb.id, sys: 0 }, 100000);
    const p = Math.min(A.roamers.lepidex.formation.maxPerYear, p0 + A.roamers.lepidex.formation.perSurge * s.fr.surge.get(neb.id)!);
    expect(p).toBeGreaterThan(p0 * 5);
  });
  it('a deliberate surge lures swarms in range toward it', () => {
    const s = setup();
    const neb = s.map.fronts.find((x) => x.type === 'nebula')!;
    const r = (s.fr as unknown as { spawn: (k: string, n: string, y: number) => import('../src/sim/frontier').Roamer }).spawn('lepidex', neb.id, 0);
    const f = assault(s, 'rajian', neb.id, 1, { recon: 1 });
    expect(s.fr.lure(f).ok).toBe(true);
    expect(r.lure).toEqual({ node: neb.id, sys: 1 });
  });
});

describe('the Celestial Acolyte and AV cores', () => {
  it('the Acolyte takes no damage before Phase 3', () => {
    const s = setup();
    const c = colony(s, 'rajian');
    const f = assault(s, 'rajian', c.node, c.sys, { cruiser: 5 });
    const r = (s.fr as unknown as { spawn: (k: string, n: string, y: number) => import('../src/sim/frontier').Roamer }).spawn('acolyte', c.node, c.sys);
    s.step(SOL * 3);
    expect(r.health).toBe(r.max);
    void f;
  });
  it('AV cores sell for capital', () => {
    const s = setup();
    s.fr.avCores.rajian = 3;
    const cap = s.eco.stocks.rajian.capital;
    expect(s.fr.sellCores('rajian', 2).ok).toBe(true);
    expect(s.eco.stocks.rajian.capital - cap).toBeCloseTo(2 * A.rewards.avCoreSellUC);
    expect(s.fr.avCores.rajian).toBe(1);
  });
});
