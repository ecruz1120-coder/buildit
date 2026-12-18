import { describe, expect, it } from 'vitest';
import { ASTROVALENT_DATA, BALANCE_DATA, CALENDAR_DATA, COMBAT_DATA, ECONOMY_DATA, MAP_DATA, TECH_DATA, UNITS_DATA, checkTechData } from '../src/data/load';
import { Calendar } from '../src/sim/calendar';
import { initialFog } from '../src/sim/fog';
import { Forces, type Fleet } from '../src/sim/forces';
import { generateMap } from '../src/sim/mapgen';
import { Economy, type Settlement } from '../src/sim/economy';
import { Frontier } from '../src/sim/frontier';
import { Research } from '../src/sim/research';
import type { FactionId, TechData } from '../src/data/types';

const CAL = new Calendar(CALENDAR_DATA);
const Y = CAL.hoursPerYear;
const C = CAL.solsPerCycle * CAL.hoursPerSol;
const STD = CALENDAR_DATA.lengths.find((l) => l.id === 'standard')!;
const T = TECH_DATA;
const P = T.progression;
const START = CALENDAR_DATA.campaignStartYear;

function setup(seed = 'front-a') {
  const map = generateMap(seed, MAP_DATA);
  const fog = initialFog(map, MAP_DATA);
  const forces = new Forces(map, MAP_DATA, UNITS_DATA, BALANCE_DATA, Y, fog, START, C, COMBAT_DATA);
  const eco = new Economy(map, ECONOMY_DATA, forces, Y, C, START, STD, MAP_DATA.control.claimShare);
  eco.setupStart();
  const fr = new Frontier(eco, forces, UNITS_DATA.ground, ASTROVALENT_DATA);
  fr.seed();
  const rs = new Research(eco, forces, fr, T);
  const step = (h: number) => {
    const to = forces.now + h;
    forces.advance(to);
    eco.advance(to);
    fr.advance(to);
    rs.advance(to);
  };
  /** Move the clock to a calendar year without simulating the years between. */
  const jump = (year: number) => {
    const h = (year - START) * Y;
    forces.now = h;
    eco.now = h;
    fr.now = h;
    rs.now = h;
  };
  return { map, forces, eco, fr, rs, step, jump };
}
type S = ReturnType<typeof setup>;
const idx = (s: S, id: string) => s.forces.types.idx(id);
const home = (s: S, side: FactionId = 'rajian'): Settlement => s.eco.of(side).find((x) => x.prime)!;
function fleetAt(s: S, side: FactionId, at: Settlement, units: Record<string, number>, name = 'Test Fleet'): Fleet {
  const f = s.forces.createFleet(side, name, { node: at.node, sys: at.sys });
  for (const [id, n] of Object.entries(units)) s.forces.addUnits(f, idx(s, id), n);
  return f;
}
/** Open every path to `phase` and research every node up to it that has nothing else in the way. */
function grant(s: S, side: FactionId, ids: string[]) {
  for (const id of ids) s.rs.sides[side].done.add(id);
}
function rich(s: S, side: FactionId = 'rajian') {
  s.eco.stocks[side].research = 1e9;
  s.eco.stocks[side].capital = 1e18;
  s.eco.stocks[side].materials = 1e15;
  s.eco.stocks[side].energy = 1e12;
  s.rs.sides[side].influence = 1e6;
  s.rs.sides[side].reputation = 1000;
}

describe('the trees (spec: Progression → Research trees)', () => {
  it('both trees load with five phase columns and three rows; pre-war foundations are starting nodes', () => {
    for (const side of ['rajian', 'helian'] as FactionId[]) {
      const t = T[side];
      expect(new Set(t.map((n) => n.phase))).toEqual(new Set([0, 1, 2, 3, 4, 5]));
      expect(new Set(t.map((n) => n.row))).toEqual(new Set(['development', 'military', 'expansion']));
      expect(t.filter((n) => n.start).every((n) => n.phase === 0)).toBe(true);
    }
    const s = setup();
    expect(s.rs.has('rajian', 'r_warp_fold')).toBe(true);
    expect(s.rs.has('helian', 'h_conduit_reactors')).toBe(true);
    expect(s.rs.has('rajian', 'r_fold_navigation')).toBe(false);
  });

  it('every building and every hull of a side is unlocked by exactly one of its technologies', () => {
    const bad = JSON.parse(JSON.stringify(T)) as TechData;
    bad.rajian[0].unlocks!.buildings!.push('shipyard');
    expect(() => checkTechData(bad, UNITS_DATA, ECONOMY_DATA)).toThrow(/unlocked twice/);
    const bad2 = JSON.parse(JSON.stringify(T)) as TechData;
    bad2.helian = bad2.helian.filter((n) => n.id !== 'h_bomber');
    for (const n of bad2.helian) n.prereqs = n.prereqs.filter((p) => p !== 'h_bomber');
    expect(() => checkTechData(bad2, UNITS_DATA, ECONOMY_DATA)).toThrow(/no technology unlocks bomber/);
  });

  it('a prerequisite cannot come from a later phase', () => {
    const bad = JSON.parse(JSON.stringify(T)) as TechData;
    bad.rajian.find((n) => n.id === 'r_interceptor')!.prereqs.push('r_battleship');
    expect(() => checkTechData(bad, UNITS_DATA, ECONOMY_DATA)).toThrow(/later phase/);
  });
});

describe('research points (spec: Progression → Research points)', () => {
  it('each phase starts at four times the phase before: 25, 100, 400, 1,600, 6,400, 25,600', () => {
    expect(T.firstCost).toEqual([25, 100, 400, 1600, 6400, 25600]);
  });

  it('each technology costs 15% more than the one before it in its phase', () => {
    const s = setup();
    const pre = T.rajian.filter((n) => n.phase === 0 && !n.start);
    expect(s.rs.cost('rajian', pre[0].id)).toBeCloseTo(25);
    expect(s.rs.cost('rajian', pre[1].id)).toBeCloseTo(28.75);
    expect(s.rs.cost('rajian', pre[2].id)).toBeCloseTo(33.0625);
    const p1 = T.helian.filter((n) => n.phase === 1);
    expect(s.rs.cost('helian', p1[0].id)).toBeCloseTo(100);
    expect(s.rs.cost('helian', p1[3].id)).toBeCloseTo(100 * 1.15 ** 3);
    expect(s.rs.cost('rajian', 'r_warp_fold')).toBe(0);
  });

  it('costs follow the campaign length (scaled once, as a cost)', () => {
    const s = setup();
    const fast = { ...STD, costMultiplier: 0.5 };
    (s.eco as unknown as { length: typeof STD }).length = fast;
    expect(s.rs.cost('rajian', 'r_orbital_docking')).toBeCloseTo(12.5);
  });

  it('in Phase 4 costs triple from 2870 until either side completes its breakthrough', () => {
    const s = setup();
    s.jump(2869);
    const base = s.rs.cost('rajian', 'r_lattice_materials');
    s.jump(2871);
    expect(s.rs.cost('rajian', 'r_lattice_materials')).toBeCloseTo(base * 3);
    s.rs.sides.helian.done.add('h_quantum_locked_comms');
    expect(s.rs.cost('rajian', 'r_lattice_materials')).toBeCloseTo(base);
    s.rs.sides.helian.done.delete('h_quantum_locked_comms');
    s.jump(2921);
    expect(s.rs.cost('rajian', 'r_lattice_materials')).toBeCloseTo(base);
  });

  it('researching spends the points and completes the node', () => {
    const s = setup();
    s.eco.stocks.rajian.research = 30;
    expect(s.rs.research('rajian', 'r_orbital_docking').ok).toBe(true);
    expect(s.eco.stocks.rajian.research).toBeCloseTo(5);
    expect(s.rs.has('rajian', 'r_orbital_docking')).toBe(true);
    const r = s.rs.research('rajian', 'r_survey_beacons');
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toMatch(/research points/);
  });

  it('the homeworld yields 20 research points a year before institutes', () => {
    const s = setup();
    const before = s.eco.stocks.rajian.research;
    s.rs.advance(s.rs.now + Y);
    expect(s.eco.stocks.rajian.research - before).toBeCloseTo(20 * STD.outputMultiplier);
  });
});

describe('gates (spec: Progression → Unlock rule, Story gates)', () => {
  it('nothing from a later phase can be researched', () => {
    const s = setup();
    rich(s);
    grant(s, 'rajian', ['r_orbital_docking']);
    expect(s.rs.researchBlock('rajian', 'r_quantum_shipyards')).toMatch(/Phase 1/);
    s.jump(2249);
    s.rs.sides.rajian.paths.add('1:development');
    expect(s.rs.researchBlock('rajian', 'r_quantum_shipyards')).toBeNull();
  });

  it('each hull must be researched, and nothing before its date', () => {
    const s = setup();
    rich(s);
    s.jump(2250);
    grant(s, 'rajian', ['r_fold_navigation']);
    s.rs.sides.rajian.paths.add('1:military');
    expect(s.rs.researchBlock('rajian', 'r_interceptor')).toMatch(/2265/);
    s.jump(2265);
    expect(s.rs.researchBlock('rajian', 'r_interceptor')).toBeNull();
  });

  it('the four story gates hold their technologies until the year', () => {
    const s = setup();
    rich(s);
    s.jump(2400);
    for (const p of ['2:military']) s.rs.sides.rajian.paths.add(p);
    grant(s, 'rajian', ['r_light_warships']);
    expect(s.rs.researchBlock('rajian', 'r_early_cloaking')).toMatch(/first cloak \(2425\)/);
    s.jump(2425);
    expect(s.rs.researchBlock('rajian', 'r_early_cloaking')).toBeNull();
    grant(s, 'rajian', ['r_adaptive_shielding']);
    s.jump(2389);
    expect(s.rs.researchBlock('rajian', 'r_gravitic_displacement')).toMatch(/2390/);
    expect(T.storyGates.rajian_qlc.year).toBe(2915);
    expect(T.storyGates.helian_parity.year).toBe(2925);
  });

  it('prerequisites from another row count', () => {
    const s = setup();
    rich(s);
    s.jump(2310);
    s.rs.sides.rajian.paths.add('1:military');
    grant(s, 'rajian', ['r_interceptor']);
    expect(s.rs.researchBlock('rajian', 'r_light_warships')).toMatch(/Quantum shipyards/);
  });

  it('a path opens for influence once reputation meets the phase threshold; pre-war paths start open', () => {
    const s = setup();
    const sp = s.rs.sides.rajian;
    expect(s.rs.pathOpen('rajian', 0, 'military')).toBe(true);
    s.jump(2250);
    sp.reputation = P.pathReputation[1] - 1;
    sp.influence = 100;
    expect(s.rs.openPath('rajian', 1, 'military').ok).toBe(false);
    sp.reputation = P.pathReputation[1];
    expect(s.rs.openPath('rajian', 1, 'military').ok).toBe(true);
    expect(sp.influence).toBeCloseTo(100 - P.pathInfluence[1]);
    expect(s.rs.pathBlock('rajian', 2, 'military')).toMatch(/not reached/);
  });

  it('unresearched buildings and hulls cannot be queued', () => {
    const s = setup();
    rich(s);
    const h = home(s);
    expect(s.eco.buildingBlock(h, 'shipyard')).toMatch(/Research Quantum shipyards/);
    s.jump(2266);
    expect(s.eco.shipBlock(h, 'interceptor')).toMatch(/Research Interceptor/);
    grant(s, 'rajian', ['r_interceptor']);
    expect(s.eco.shipBlock(h, 'interceptor') ?? '').not.toMatch(/Research/);
    expect(s.eco.shipBlock(h, 'fighter')).toBeNull();
  });
});

describe('experience, reputation and influence (spec: Progression)', () => {
  it('seven ranks; experience never drops below the floor of the current rank', () => {
    const s = setup();
    expect(P.ranks).toEqual(['Commander', 'Captain', 'Commodore', 'Rear Admiral', 'Admiral', 'Fleet Admiral', 'Grand Admiral']);
    s.rs.addXp('rajian', 120);
    expect(s.rs.rankName('rajian')).toBe('Captain');
    s.rs.addXp('rajian', -100);
    expect(s.rs.sides.rajian.xp).toBe(100);
    expect(s.rs.rankName('rajian')).toBe('Captain');
  });

  it('rank opens a share of the phase fleet ceiling', () => {
    const s = setup();
    s.jump(2310);
    expect(s.rs.ceiling('rajian').share).toBe(0.4);
    expect(s.rs.ceiling('rajian').warships).toBe(Math.floor(200 * 0.4));
    s.rs.addXp('rajian', 6000);
    expect(s.rs.ceiling('rajian')).toMatchObject({ fleets: 15, warships: 200, spacecraft: 1000, share: 1 });
  });

  it('influence accrues each year from reputation and held lane keys', () => {
    const s = setup();
    for (const f of s.map.fronts) if (f.key) f.owner = 'neutral' as typeof f.owner;
    const keys = s.map.fronts.filter((f) => f.key).slice(0, 2);
    for (const f of keys) f.owner = 'rajian';
    (s.rs as unknown as { owners: Map<string, string> }).owners.clear();
    for (const f of s.map.fronts) (s.rs as unknown as { owners: Map<string, string> }).owners.set(f.id, f.owner);
    const sp = s.rs.sides.rajian;
    sp.reputation = 100;
    const i0 = sp.influence;
    s.rs.advance(s.rs.now + Y);
    const rate = P.influencePerYear.base + P.influencePerYear.perReputation * 100 + P.influencePerYear.perLaneKey * 2;
    expect(sp.influence - i0).toBeCloseTo(rate, 1);
    expect(sp.reputation).toBeCloseTo(100 + 2 * P.reputation.laneKeyPerYear, 5);
  });

  it('a won battle pays experience, reputation, capital, salvage and research; a defeat costs reputation', () => {
    const s = setup();
    const h = home(s);
    const raj = fleetAt(s, 'rajian', h, { fighter: 5 });
    const hel = fleetAt(s, 'helian', h, { fighter: 10 });
    hel.battle = 77;
    const st = s.forces.stores.helian;
    for (const i of st.unitsOf(hel.id)) s.forces.kill('helian', hel.id, i);
    const before = { ...s.eco.stocks.rajian };
    const rep = s.rs.sides.helian.reputation;
    const battle = { id: 77, node: h.node, sys: h.sys, outcome: { winner: 'rajian', reason: 'destroyed' }, losses: { rajian: 0, helian: 10 }, fleets: new Map([[raj.id, { id: raj.id, side: 'rajian' }], [hel.id, { id: hel.id, side: 'helian' }]]) };
    s.forces.finished.push({ battle: battle as never, endedAt: s.forces.now });
    s.rs.advance(s.rs.now + 1);
    const lostUC = 10 * UNITS_DATA.units.find((u) => u.id === 'fighter')!.costUC[0];
    expect(s.rs.sides.rajian.xp).toBeCloseTo(P.experience.victory + P.experience.victoryPerEnemyLoss * 10);
    expect(s.rs.sides.rajian.reputation).toBeGreaterThan(P.startReputation);
    expect(s.eco.stocks.rajian.capital - before.capital).toBeGreaterThan(lostUC * P.victoryCapitalShare * STD.outputMultiplier * 0.99);
    expect(s.eco.stocks.rajian.research - before.research).toBeGreaterThanOrEqual(10 * P.salvage.researchSpacecraft * STD.outputMultiplier - 1e-6);
    expect(s.rs.sides.helian.reputation).toBeCloseTo(rep + P.reputation.defeat);
    // The fleet is gone; it is remembered for rebuilding.
    s.forces.fleets.splice(s.forces.fleets.indexOf(hel), 1);
    s.rs.advance(s.rs.now + 1);
    expect(s.rs.sides.helian.lostFleets.map((x) => x.name)).toContain('Test Fleet');
  });

  it('clearing Astrovalents gives experience and reputation', () => {
    const s = setup();
    s.fr.onReward('rajian', 'nest', 2);
    expect(s.rs.sides.rajian.xp).toBe(P.experience.nestPerThreat * 2);
    expect(s.rs.sides.rajian.reputation).toBe(P.startReputation + P.reputation.nestPerThreat * 2);
  });

  it('influence buys emergency funds, captured maps and reinforcements', () => {
    const s = setup();
    const sp = s.rs.sides.rajian;
    sp.influence = 100;
    const cap = s.eco.stocks.rajian.capital;
    const income = s.eco.rates('rajian').income.capital;
    expect(s.rs.emergencyFunds('rajian').ok).toBe(true);
    expect(s.eco.stocks.rajian.capital - cap).toBeCloseTo(income * 0.5, -3);
    const target = s.rs.mapTarget('rajian')!;
    expect(s.rs.buyMap('rajian').ok).toBe(true);
    expect(s.forces.fog.rajian.get(target)).toBe('surveyed');
    const n = s.forces.fleets.length;
    expect(s.rs.requestReinforcements('rajian').ok).toBe(true);
    expect(s.forces.fleets.length).toBe(n + 1);
    expect(s.forces.size(s.forces.fleets[n])).toBe(12);
    expect(sp.influence).toBeCloseTo(100 - P.emergencyFunds.influence - P.capturedMap.influence - P.reinforcements.influence);
  });
});

describe('versions and the retrofit (spec: Upgrade versions, Fleet-wide retrofit)', () => {
  it('version caps come from research: navigation gives spacecraft V2', () => {
    const s = setup();
    expect(s.rs.versionCap('rajian', idx(s, 'fighter'))).toBe(1);
    grant(s, 'rajian', ['r_fold_navigation']);
    expect(s.rs.versionCap('rajian', idx(s, 'fighter'))).toBe(2);
    grant(s, 'rajian', ['r_quantum_lattice_armor']);
    expect(s.rs.versionCap('rajian', idx(s, 'corvette'))).toBe(5);
  });

  it('an upgrade needs all five: tier, reputation, opened path, research and capital', () => {
    const s = setup();
    rich(s);
    const fighter = idx(s, 'fighter');
    expect(s.rs.upgradeBlock('rajian', fighter)).toMatch(/Research Fold navigation/);
    grant(s, 'rajian', ['r_fold_navigation']);
    expect(s.rs.upgradeBlock('rajian', fighter)).toBeNull();
    s.rs.sides.rajian.target.set(fighter, 2);
    grant(s, 'rajian', ['r_light_hull_production']);
    expect(s.rs.upgradeBlock('rajian', fighter)).toMatch(/Tier/);
    s.jump(2250);
    s.rs.sides.rajian.reputation = 10;
    expect(s.rs.upgradeBlock('rajian', fighter)).toMatch(/reputation 40/);
    s.rs.sides.rajian.reputation = 50;
    expect(s.rs.upgradeBlock('rajian', fighter)).toMatch(/path/);
    s.rs.sides.rajian.paths.add('1:development');
    expect(s.rs.upgradeBlock('rajian', fighter)).toBeNull();
    s.eco.stocks.rajian.capital = 0;
    expect(s.rs.upgradeBlock('rajian', fighter)).toMatch(/capital|Capital/);
  });

  it('a version step costs research 40 × 4^(n−2) and 30 × the V1 hull price per step', () => {
    const s = setup();
    const f = idx(s, 'fighter');
    const c = s.rs.upgradeCost('rajian', f);
    expect(c.research).toBeCloseTo(40);
    expect(c.cost.capital).toBeCloseTo(3e8 * 30);
    s.rs.sides.rajian.target.set(f, 3);
    expect(s.rs.upgradeCost('rajian', f).research).toBeCloseTo(40 * 16);
    expect(s.rs.upgradeCost('rajian', f).cost.capital).toBeCloseTo(3e8 * 30 * 3);
  });

  it('the rollout takes 5 to 10 years, sooner for a compact empire with yards', () => {
    const s = setup();
    expect(s.rs.rolloutYears('rajian', 0)).toBe(5);
    expect(s.rs.rolloutYears('rajian', 1e6)).toBe(10);
    const y = s.rs.rolloutYears('rajian', 7000);
    const yards = s.eco.of('rajian').reduce((k, x) => k + x.buildings.filter((b) => ['light_shipyard', 'shipyard', 'capital_shipyard', 'overhaul_dock'].includes(b)).length, 0);
    expect(y).toBeCloseTo(Math.max(5, 7.5 - 0.25 * yards));
  });

  it('the sphere reaches nearer fleets first; until then a fleet fights with the old version, keeping its health share', () => {
    const s = setup();
    rich(s);
    grant(s, 'rajian', ['r_fold_navigation']);
    const h = home(s);
    const near = fleetAt(s, 'rajian', h, { fighter: 3 });
    const far = s.forces.createFleet('rajian', 'Far', { node: s.map.fronts.slice().sort((a, b) => Math.hypot(...b.pos.map((v, i) => v - s.forces.placePos({ node: h.node, sys: h.sys })[i])) - Math.hypot(...a.pos.map((v, i) => v - s.forces.placePos({ node: h.node, sys: h.sys })[i])))[0].id, sys: 0 });
    s.forces.addUnits(far, idx(s, 'fighter'), 3);
    const st = s.forces.stores.rajian;
    const i0 = st.unitsOf(near.id)[0];
    st.health[i0] *= 0.5;
    expect(s.rs.startUpgrade('rajian', idx(s, 'fighter')).ok).toBe(true);
    const ver = (f: Fleet) => st.unitsOf(f.id).map((i) => st.version[i]);
    // The credited settlement is the homeworld: the fleet there is reached at once.
    expect(ver(near)).toEqual([2, 2, 2]);
    expect(ver(far)).toEqual([1, 1, 1]);
    expect(st.health[i0] / s.forces.stat(idx(s, 'fighter'), 2, 'health')).toBeCloseTo(0.5);
    const r = s.rs.sides.rajian.rollouts[0];
    s.rs.advance(r.start + r.hours + 1);
    expect(ver(far)).toEqual([2, 2, 2]);
    expect(s.rs.sides.rajian.fielded.get(idx(s, 'fighter'))).toBe(2);
    expect(s.rs.deliverVersion('rajian', idx(s, 'fighter'), { node: far.at.node, sys: 0 })).toBe(2);
  });

  it('one rollout per hull at a time', () => {
    const s = setup();
    rich(s);
    grant(s, 'rajian', ['r_fold_navigation', 'r_light_hull_production']);
    s.rs.sides.rajian.paths.add('1:development');
    s.jump(2250);
    expect(s.rs.startUpgrade('rajian', idx(s, 'fighter')).ok).toBe(true);
    expect(s.rs.upgradeBlock('rajian', idx(s, 'fighter'))).toMatch(/still spreading/);
  });
});

describe('the recon line (spec: Ship details → The recon line)', () => {
  it('recon → science ship → research ship, each with a wider view', () => {
    const s = setup();
    rich(s);
    const recon = idx(s, 'recon');
    const f = fleetAt(s, 'rajian', home(s), { recon: 1 });
    const base = s.forces.sensorOf(f);
    expect(s.rs.upgradeBlock('rajian', recon)).toMatch(/Tier/);
    s.jump(2250);
    s.rs.sides.rajian.paths.add('1:expansion');
    expect(s.rs.upgradeBlock('rajian', recon)).toMatch(/Research Science ship/);
    grant(s, 'rajian', ['r_science_ship']);
    expect(s.rs.startUpgrade('rajian', recon).ok).toBe(true);
    const r = s.rs.sides.rajian.rollouts[0];
    s.rs.advance(r.start + r.hours + 1);
    expect(s.rs.reconVersion(f)).toBe(2);
    expect(s.forces.sensorOf(f)).toBeCloseTo(base * 1.5);
    expect(s.rs.reconName(3)).toBe('Research ship');
  });

  it('science ships produce research in uncontested territory and energy in contested territory', () => {
    const s = setup();
    const h = home(s);
    const f = fleetAt(s, 'rajian', h, { recon: 1 });
    const st = s.forces.stores.rajian;
    st.version[st.unitsOf(f.id)[0]] = 2;
    const n = s.forces.fleets.filter((x) => x.side === 'rajian' && !x.transit && s.rs.reconVersion(x) >= 2).length;
    expect(s.rs.shipOutput('rajian').research).toBeCloseTo(T.research.scienceShipPerYear * n * STD.outputMultiplier);
    fleetAt(s, 'helian', h, { fighter: 1 });
    expect(s.rs.shipOutput('rajian').energy).toBeCloseTo(T.research.scienceShipEnergyPerYear * STD.outputMultiplier);
  });

  it('research ships watching enemy territory work on what the enemy has, shields first', () => {
    const s = setup();
    s.jump(2440);
    grant(s, 'helian', ['h_adaptive_shielding', 'h_hull_penetrating_missiles']);
    grant(s, 'rajian', ['r_reinforced_hulls', 'r_ai_maneuvering', 'r_light_warships', 'r_precision_armor_foundries']);
    const lead = s.rs.enemyLead('rajian');
    expect(lead[0].id).toBe('r_adaptive_shielding');
    const enemyFront = s.map.fronts.find((f) => f.owner === 'helian')!;
    const f = s.forces.createFleet('rajian', 'Watcher', { node: enemyFront.id, sys: 0 });
    s.forces.addUnits(f, idx(s, 'recon'), 1);
    const st = s.forces.stores.rajian;
    st.version[st.unitsOf(f.id)[0]] = 3;
    const out = s.rs.shipOutput('rajian');
    expect(out.leadTarget).toBe('r_adaptive_shielding');
    expect(out.lead).toBeCloseTo(T.research.researchShipPerYear * STD.outputMultiplier);
    // Without the path open or a point spent, the work finishes it.
    s.rs.sides.rajian.progress.set('r_adaptive_shielding', s.rs.cost('rajian', 'r_adaptive_shielding') - 0.01);
    s.rs.advance(s.rs.now + 30);
    expect(s.rs.has('rajian', 'r_adaptive_shielding')).toBe(true);
  });

  it('a science ship flies to a body, studies it for a cycle, and earns points by phase and body type', () => {
    const s = setup();
    const h = home(s);
    const f = fleetAt(s, 'rajian', h, { recon: 1 });
    expect(s.rs.studyBlock('rajian', f, 1)).toMatch(/science ship/);
    const st = s.forces.stores.rajian;
    st.version[st.unitsOf(f.id)[0]] = 2;
    const bodies = s.eco.bodies(h.node, h.sys).bodies;
    const b = bodies.find((x) => x.kind !== 'site' && x.index !== h.body)!;
    expect(s.rs.study('rajian', f, b.index).ok).toBe(true);
    const job = s.rs.studyOf(f)!;
    expect(job.done - job.arrive).toBe(C);
    expect(job.arrive - s.rs.now).toBe(s.eco.flightHours(h.node, h.sys, b.index));
    const before = s.eco.stocks.rajian.research;
    s.rs.advance(job.done);
    const want = T.research.studyByPhase[0] * (T.research.studyTypes[b.type] ?? 1) * STD.outputMultiplier;
    expect(s.eco.stocks.rajian.research - before).toBeGreaterThanOrEqual(want);
    expect(s.rs.studyBlock('rajian', f, b.index)).toMatch(/Already studied/);
  });

  it('an AV core is worth half the current phase first cost in research points', () => {
    const s = setup();
    s.fr.avCores.rajian = 1;
    const before = s.eco.stocks.rajian.research;
    expect(s.rs.spendCore('rajian').ok).toBe(true);
    expect(s.eco.stocks.rajian.research - before).toBeCloseTo(12.5);
    s.jump(2260);
    expect(s.rs.coreValue()).toBeCloseTo(50);
  });
});

describe('repair and replacement (spec: Repair and replacement)', () => {
  it('repair costs 10% of the ship cost times its damage share: 90% damage costs 9%', () => {
    const s = setup();
    const h = home(s);
    const f = fleetAt(s, 'rajian', h, { fighter: 1 });
    const st = s.forces.stores.rajian;
    const i = st.unitsOf(f.id)[0];
    st.health[i] *= 0.1;
    const q = s.rs.repairQuote(f)!;
    expect(q.cost.capital).toBeCloseTo(3e8 * 0.09, -2);
  });

  it('a yard restores 15% of a ship per cycle; an overhaul dock doubles it; leaving refunds the rest', () => {
    const s = setup();
    rich(s);
    const h = home(s);
    const f = fleetAt(s, 'rajian', h, { fighter: 1 });
    const st = s.forces.stores.rajian;
    const i = st.unitsOf(f.id)[0];
    const max = s.forces.stat(idx(s, 'fighter'), 1, 'health');
    st.health[i] = max * 0.5;
    expect(s.rs.repair(f).ok).toBe(true);
    s.rs.advance(s.rs.now + C);
    expect(st.health[i] / max).toBeCloseTo(0.65, 3);
    expect(s.rs.healRate('rajian', { ...h, buildings: [...h.buildings, 'overhaul_dock'] })).toBeCloseTo((0.15 * 2) / C);
    const cap = s.eco.stocks.rajian.capital;
    const paid = s.rs.repairJob(f)!.paid.capital;
    f.at = { node: s.map.fronts[0].id, sys: 0 };
    s.rs.advance(s.rs.now + 1);
    expect(s.eco.stocks.rajian.capital - cap).toBeCloseTo(paid * 0.7, -2);
  });

  it('repairs only where a yard handles the hull: light shipyards spacecraft, capital yards the largest', () => {
    const s = setup();
    const h = home(s);
    expect(s.rs.yardHandles({ ...h, buildings: ['light_shipyard'] }, idx(s, 'fighter'))).toBe(true);
    expect(s.rs.yardHandles({ ...h, buildings: ['light_shipyard'] }, idx(s, 'corvette'))).toBe(false);
    expect(s.rs.yardHandles({ ...h, buildings: ['shipyard'] }, idx(s, 'cruiser'))).toBe(true);
    expect(s.rs.yardHandles({ ...h, buildings: ['shipyard'] }, idx(s, 'battleship'))).toBe(false);
    expect(s.rs.yardHandles({ ...h, buildings: ['capital_shipyard'] }, idx(s, 'mothership'))).toBe(true);
  });

  it('a lost ship is replaced at 50% of its cost; a lost fleet is rebuilt at 90%', () => {
    const s = setup();
    rich(s);
    const h = home(s);
    const f = fleetAt(s, 'rajian', h, { fighter: 4 });
    const st = s.forces.stores.rajian;
    const ids = st.unitsOf(f.id);
    s.forces.kill('rajian', f.id, ids[0]);
    s.forces.kill('rajian', f.id, ids[1]);
    const q = s.rs.replaceQuote(f)!;
    expect(q.ships).toBe(2);
    expect(q.cost.capital).toBeCloseTo(2 * 3e8 * 0.5);
    expect(s.rs.replace(f).ok).toBe(true);
    s.rs.advance(s.rs.now + q.hours + 1);
    expect(s.forces.size(f)).toBe(4);
    // Destroy a whole fleet and rebuild it.
    const g = fleetAt(s, 'rajian', h, { fighter: 3 }, 'Doomed');
    for (const i of st.unitsOf(g.id)) s.forces.kill('rajian', g.id, i);
    s.forces.fleets.splice(s.forces.fleets.indexOf(g), 1);
    s.rs.advance(s.rs.now + 1);
    const lf = s.rs.sides.rajian.lostFleets.find((x) => x.name === 'Doomed')!;
    expect(s.rs.rebuildQuote('rajian', lf.id, h).cost.capital).toBeCloseTo(3 * 3e8 * 0.9);
    expect(s.rs.rebuild('rajian', lf.id, h).ok).toBe(true);
    s.rs.advance(s.rs.now + 1000);
    const back = s.forces.fleets.find((x) => x.name === 'Doomed')!;
    expect(s.forces.size(back)).toBe(3);
  });
});

describe('effects reach the economy', () => {
  it('Helian reserve power raises energy yields by 10%', () => {
    const s = setup();
    const h = home(s, 'helian');
    const e0 = s.eco.yieldOf(h).energy;
    grant(s, 'helian', ['h_reserve_power']);
    expect(s.eco.yieldOf(h).energy).toBeCloseTo(e0 * 1.1);
  });

  it('neural link interfaces train ground troops a level higher', () => {
    const s = setup();
    grant(s, 'rajian', ['r_neural_link']);
    expect(s.rs.effect('rajian', 'groundLevel')).toBe(1);
  });
});
