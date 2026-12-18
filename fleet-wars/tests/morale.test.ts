import { describe, expect, it } from 'vitest';
import { ASTROVALENT_DATA, BALANCE_DATA, CALENDAR_DATA, COMBAT_DATA, ECONOMY_DATA, MAP_DATA, MORALE_DATA, TECH_DATA, UNITS_DATA } from '../src/data/load';
import { Calendar } from '../src/sim/calendar';
import { initialFog } from '../src/sim/fog';
import { Forces, type Fleet } from '../src/sim/forces';
import { generateMap } from '../src/sim/mapgen';
import { Economy, type Settlement } from '../src/sim/economy';
import { Frontier } from '../src/sim/frontier';
import { Research } from '../src/sim/research';
import { Morale } from '../src/sim/morale';
import type { FactionId } from '../src/data/types';

const CAL = new Calendar(CALENDAR_DATA);
const Y = CAL.hoursPerYear;
const C = CAL.solsPerCycle * CAL.hoursPerSol;
const SOL = CAL.hoursPerSol;
const STD = CALENDAR_DATA.lengths.find((l) => l.id === 'standard')!;
const M = MORALE_DATA;
const START = CALENDAR_DATA.campaignStartYear;

function setup(seed = 'front-a') {
  const map = generateMap(seed, MAP_DATA);
  const fog = initialFog(map, MAP_DATA);
  const forces = new Forces(map, MAP_DATA, UNITS_DATA, BALANCE_DATA, Y, fog, START, C, COMBAT_DATA);
  forces.spawnStartForces();
  const eco = new Economy(map, ECONOMY_DATA, forces, Y, C, START, STD, MAP_DATA.control.claimShare);
  eco.setupStart();
  const fr = new Frontier(eco, forces, UNITS_DATA.ground, ASTROVALENT_DATA);
  fr.seed();
  const rs = new Research(eco, forces, fr, TECH_DATA);
  const mo = new Morale(eco, forces, fr, rs, M);
  return { map, forces, eco, fr, rs, mo };
}
type S = ReturnType<typeof setup>;
const idx = (s: S, id: string) => s.forces.types.idx(id);
const home = (s: S, side: FactionId = 'rajian'): Settlement => s.eco.of(side).find((x) => x.prime)!;
function fleetAt(s: S, side: FactionId, place: { node: string; sys: number }, units: Record<string, number>, name = 'Test'): Fleet {
  const f = s.forces.createFleet(side, name, place);
  for (const [id, n] of Object.entries(units)) s.forces.addUnits(f, idx(s, id), n);
  return f;
}
let battleId = 9000;
/** Settle a battle: `lose` ships die from each fleet, then it ends with `winner`. */
function fight(s: S, fleets: { f: Fleet; lose: number }[], winner: FactionId | null) {
  const id = battleId++;
  for (const { f, lose } of fleets) {
    f.battle = id;
    const st = s.forces.stores[f.side];
    for (const i of st.unitsOf(f.id).slice(0, lose)) s.forces.kill(f.side, f.id, i);
  }
  const battle = { id, node: fleets[0].f.at.node, sys: fleets[0].f.at.sys, outcome: { winner, reason: winner ? 'destroyed' : 'stalemate' }, losses: { rajian: 0, helian: 0 }, fleets: new Map(fleets.map(({ f }) => [f.id, { id: f.id, side: f.side, left: false }])) };
  for (const { f } of fleets) f.battle = null;
  s.forces.finished.push({ battle: battle as never, endedAt: s.forces.now });
  s.mo.advance(s.mo.now + 1);
}
function step(s: S, hours: number) {
  s.mo.advance(s.mo.now + hours);
}

describe('empire morale (spec: Morale)', () => {
  it('starts at 65%, between the usual 60% and 70%', () => {
    const s = setup();
    expect(s.mo.empire.rajian).toBe(0.65);
  });

  it('is built 55% from worlds by population, 25% from fleets by size, 20% from the last 20 battles', () => {
    const s = setup();
    for (const x of s.eco.of('rajian')) x.morale = 0.5;
    for (const f of s.forces.fleets) if (f.side === 'rajian') s.mo.state(f).morale = 1;
    s.mo.record.rajian.push(true, true, false, false);
    const b = s.mo.breakdown('rajian');
    expect(b.worlds).toBeCloseTo(0.5);
    expect(b.fleets).toBeCloseTo(1);
    expect(b.battles).toBeCloseTo(0.5);
    expect(b.target).toBeCloseTo(0.55 * 0.5 + 0.25 * 1 + 0.2 * 0.5);
    for (let i = 0; i < 30; i++) s.mo.record.rajian.push(true);
    s.mo.record.rajian.splice(0, s.mo.record.rajian.length - 20);
    expect(s.mo.breakdown('rajian').battles).toBe(1);
  });

  it('winning most battles raises it, losing most lowers it', () => {
    const s = setup();
    const h = home(s);
    for (let i = 0; i < 6; i++) fight(s, [{ f: fleetAt(s, 'rajian', h, { fighter: 4 }), lose: 0 }, { f: fleetAt(s, 'helian', h, { fighter: 4 }), lose: 4 }], 'rajian');
    expect(s.mo.breakdown('rajian').battles).toBe(1);
    expect(s.mo.breakdown('helian').battles).toBe(0);
    expect(s.mo.breakdown('rajian').target).toBeGreaterThan(s.mo.breakdown('helian').target);
  });

  it('moves gradually: a quarter of the gap a year', () => {
    const s = setup();
    const t = s.mo.breakdown('rajian').target;
    const e0 = s.mo.empire.rajian;
    // A tenth of a year: about 2.5% of the gap.
    s.mo.advance(s.mo.now + Y / 10);
    const t2 = s.mo.breakdown('rajian').target;
    expect(s.mo.empire.rajian).toBeCloseTo(e0 + (t2 - e0) * 0.025, 2);
    expect(Math.abs(s.mo.empire.rajian - e0)).toBeLessThan(Math.abs(t - e0));
  });

  it('losing a lane key or fortress is a large sudden drop; taking one a sudden rise', () => {
    const s = setup();
    const key = s.map.fronts.find((f) => f.key && f.owner === 'helian')!;
    const r0 = s.mo.empire.rajian, h0 = s.mo.empire.helian;
    key.owner = 'rajian';
    step(s, 1);
    expect(s.mo.empire.helian).toBeCloseTo(h0 - 0.08, 2);
    expect(s.mo.empire.rajian).toBeCloseTo(r0 + 0.06, 2);
    expect(-M.shocks.strongholdLost).toBeGreaterThan(-M.shocks.majorLost);
  });

  it('losing a major world is a sudden drop; a successful expansion a small rise', () => {
    const s = setup();
    const big = s.eco.of('helian').find((x) => !x.prime && x.kind === 'world')!;
    big.level = s.eco.data.worldClasses.list.findIndex((c) => c.id === 'C-1');
    step(s, 1);
    const r0 = s.mo.empire.rajian, h0 = s.mo.empire.helian;
    s.eco.transfer(big, 'rajian');
    step(s, 1);
    expect(s.mo.empire.helian).toBeCloseTo(h0 - 0.04, 2);
    expect(s.mo.empire.rajian).toBeGreaterThanOrEqual(r0 + 0.03 - 0.005);
  });

  it('above 85% it lifts everything to at least 60%; below, it pulls them gradually', () => {
    const s = setup();
    expect(s.mo.link(0.3, 0.9, 0.001)).toBe(0.6);
    expect(s.mo.link(0.8, 0.9, 0.001)).toBe(0.8);
    expect(s.mo.link(0.3, 0.6, 1)).toBeCloseTo(0.3 + 0.3 * 0.15);
  });

  it('decays a point a year with capital at zero, and the war is lost at zero', () => {
    const s = setup();
    s.eco.stocks.rajian.capital = 0;
    const tgt = s.mo.breakdown('rajian').target;
    const e0 = s.mo.empire.rajian;
    s.mo.advance(s.mo.now + Y / 100);
    expect(s.mo.empire.rajian).toBeCloseTo(e0 + (tgt - e0) * 0.0025 - 0.0001, 3);
    s.mo.empire.rajian = 0.0001;
    s.eco.stocks.rajian.capital = 0;
    for (const x of s.eco.of('rajian')) x.morale = 0;
    for (const f of s.forces.fleets) if (f.side === 'rajian') s.mo.state(f).morale = 0;
    s.mo.record.rajian.push(...Array(20).fill(false));
    s.mo.advance(s.mo.now + Y / 20);
    expect(s.mo.collapsed.rajian).toBe(true);
  });
});

describe('world morale (spec: Morale → World morale)', () => {
  it('rises toward what the world contributes, at most 70%', () => {
    const s = setup();
    const c = s.eco.of('rajian').find((x) => !x.prime)!;
    const t = s.mo.worldTarget(c);
    expect(t).toBeLessThanOrEqual(0.7 + 1e-9);
    expect(t).toBeGreaterThanOrEqual(0.4);
    c.morale = 0.2;
    s.mo.empire.rajian = 0.2;
    const before = c.morale;
    s.mo.advance(s.mo.now + Y);
    expect(c.morale).toBeGreaterThan(before);
  });

  it('falls with fighting in its system, faster the more there is', () => {
    const s = setup();
    const c = s.eco.of('rajian').find((x) => !x.prime)!;
    c.morale = 0.6;
    (s.forces.battles as unknown[]).push({ outcome: null, node: c.node, sys: c.sys }, { outcome: null, node: c.node, sys: c.sys });
    s.mo.empire.rajian = 0.6;
    const m0 = c.morale;
    s.mo.advance(s.mo.now + SOL * 10);
    const t = s.mo.worldTarget(c);
    const rise = Math.min(t - m0, (t - m0) * M.world.risePerYear * (10 * SOL / Y));
    expect(c.morale).toBeCloseTo(m0 + Math.max(0, rise) - 2 * 10 * M.world.battleInSystemPerSol, 2);
  });
});

describe('fleet morale (spec: Morale → Fleet morale)', () => {
  it('a fleet’s base is the nearest held world or station with a shipyard or depot', () => {
    const s = setup();
    const h = home(s);
    const f = fleetAt(s, 'rajian', h, { fighter: 1 });
    const b = s.mo.baseOf(f)!;
    expect(M.fleet.baseBuildings.some((x) => b.s.buildings.includes(x))).toBe(true);
  });

  it('falls away from base, faster the farther and the longer away', () => {
    const s = setup();
    const far = s.map.fronts.find((f) => f.owner === 'helian')!;
    const f = fleetAt(s, 'rajian', { node: far.id, sys: 0 }, { fighter: 1 });
    const r1 = s.mo.fleetDrift(f);
    expect(r1).toBeLessThan(-M.fleet.awayPerYear);
    s.mo.state(f).away = 2 * Y;
    const cut = s.eco.supplied('rajian').has(far.id) ? 0 : M.fleet.cutOffPerYear;
    expect(s.mo.fleetDrift(f)).toBeCloseTo((r1 + cut) * (1 + M.fleet.awayYearsFactor * 2) - cut, 5);
  });

  it('recovers at base up to 80%; the time away resets', () => {
    const s = setup();
    const f = s.forces.fleets.find((x) => x.side === 'rajian')!;
    const b = s.mo.baseOf(f)!;
    f.at = { node: b.s.node, sys: b.s.sys };
    const st = s.mo.state(f);
    st.morale = 0.5;
    st.away = 5000;
    s.mo.empire.rajian = 0.65;
    s.mo.advance(s.mo.now + Y / 2);
    expect(st.away).toBe(0);
    expect(st.morale).toBeGreaterThan(0.6);
    s.mo.advance(s.mo.now + 3 * Y);
    expect(st.morale).toBeLessThanOrEqual(M.fleet.restCap + 1e-9);
  });

  it('losses take their share; a victory lifts it', () => {
    const s = setup();
    const h = home(s);
    const a = fleetAt(s, 'rajian', h, { fighter: 10 });
    const b = fleetAt(s, 'helian', h, { fighter: 10 });
    s.mo.state(a).morale = 0.7;
    s.mo.state(b).morale = 0.7;
    fight(s, [{ f: a, lose: 2 }, { f: b, lose: 5 }], 'rajian');
    expect(s.mo.state(a).morale).toBeCloseTo(0.7 - 0.6 * 0.2 + 0.08, 2);
    expect(s.mo.state(b).morale).toBeCloseTo(0.7 - 0.6 * 0.5 - 0.05, 2);
  });

  it('fights at 0.6 + 0.6 × morale: two-thirds morale at par', () => {
    const s = setup();
    expect(s.mo.moraleFactor(2 / 3)).toBeCloseTo(1);
    expect(s.mo.moraleFactor(0)).toBeCloseTo(0.6);
    expect(s.mo.moraleFactor(1)).toBeCloseTo(1.2);
  });
});

describe('crews (spec: Military → Training)', () => {
  it('four grades; the opening fleets are trained; new crews green, trained with a fleet academy', () => {
    const s = setup();
    expect(M.crews.grades).toEqual(['Green', 'Trained', 'Veteran', 'Elite']);
    const open = s.forces.fleets.find((f) => f.side === 'rajian')!;
    expect(s.mo.gradeName(s.mo.state(open).grade)).toBe('Trained');
    const h = home(s);
    const f = fleetAt(s, 'rajian', h, { fighter: 4 });
    expect(s.mo.state(f).grade).toBe(h.buildings.includes('fleet_academy') ? 1 : 0);
    h.buildings.push('fleet_academy');
    const g = fleetAt(s, 'rajian', h, { fighter: 4 });
    expect(s.mo.state(g).grade).toBe(1);
  });

  it('battles raise grades; replacing losses lowers them', () => {
    const s = setup();
    const h = home(s);
    h.buildings = h.buildings.filter((b) => b !== 'fleet_academy');
    const f = fleetAt(s, 'rajian', h, { fighter: 10 });
    s.mo.state(f).grade = 2;
    s.forces.addUnits(f, idx(s, 'fighter'), 10);
    expect(s.mo.state(f).grade).toBeCloseTo(1);
    fight(s, [{ f, lose: 0 }, { f: fleetAt(s, 'helian', h, { fighter: 2 }), lose: 2 }], 'rajian');
    expect(s.mo.state(f).grade).toBeCloseTo(1 + 2 * M.crews.gradePerBattle);
  });

  it('each grade adds 5% to attack and defense', () => {
    const s = setup();
    const h = home(s);
    const f = fleetAt(s, 'rajian', h, { fighter: 1 });
    const st = s.mo.state(f);
    st.morale = 2 / 3;
    st.grade = 0;
    const e0 = s.mo.edge(f.id, idx(s, 'fighter'));
    st.grade = 3;
    const e3 = s.mo.edge(f.id, idx(s, 'fighter'));
    expect(e3.attack / e0.attack).toBeCloseTo(1.15);
    expect(e3.defense / e0.defense).toBeCloseTo(1.15);
  });
});

describe('commanders (spec: Fleet commanders)', () => {
  it('every fleet has a named commander from nine ranks, starting as Lieutenant Commander', () => {
    const s = setup();
    expect(M.commanders.ranks[0]).toBe('Lieutenant Commander');
    expect(M.commanders.ranks[8]).toBe('Void Marshal');
    const f = fleetAt(s, 'rajian', home(s), { fighter: 1 });
    const c = s.mo.state(f).commander!;
    expect(c.name).toMatch(/^\S+ \S+$/);
    expect(s.mo.rankName(c)).toBe('Lieutenant Commander');
  });

  it('3 wins in a row promote, 2 losses in a row demote', () => {
    const s = setup();
    const h = home(s);
    const f = fleetAt(s, 'rajian', h, { fighter: 30 });
    const win = () => fight(s, [{ f, lose: 0 }, { f: fleetAt(s, 'helian', h, { fighter: 1 }), lose: 1 }], 'rajian');
    const lose = () => fight(s, [{ f, lose: 0 }, { f: fleetAt(s, 'helian', h, { fighter: 1 }), lose: 0 }], 'helian');
    win();
    win();
    expect(s.mo.state(f).commander!.rank).toBe(0);
    win();
    expect(s.mo.state(f).commander!.rank).toBe(1);
    lose();
    expect(s.mo.state(f).commander!.rank).toBe(1);
    lose();
    expect(s.mo.state(f).commander!.rank).toBe(0);
    win();
    lose();
    win();
    expect(s.mo.state(f).commander!.rank).toBe(0);
  });

  it('losing more than 60% of the fleet in one battle kills the commander', () => {
    const s = setup();
    const h = home(s);
    const f = fleetAt(s, 'rajian', h, { fighter: 10 });
    fight(s, [{ f, lose: 6 }, { f: fleetAt(s, 'helian', h, { fighter: 1 }), lose: 0 }], 'helian');
    expect(s.mo.state(f).commander).not.toBeNull();
    fight(s, [{ f, lose: 3 }, { f: fleetAt(s, 'helian', h, { fighter: 1 }), lose: 0 }], 'helian');
    expect(s.mo.state(f).commander).toBeNull();
    expect(s.mo.edge(f.id, idx(s, 'fighter')).attack / s.mo.moraleFactor(s.mo.state(f).morale)).toBeCloseTo(M.commanders.leaderlessEdge * (1 + M.crews.gradeEdge * s.mo.state(f).grade), 5);
  });

  it('a new commander costs capital and influence, halved by a fleet academy', () => {
    const s = setup();
    const h = home(s);
    h.buildings = h.buildings.filter((b) => b !== 'fleet_academy');
    for (const x of s.eco.of('rajian')) x.buildings = x.buildings.filter((b) => b !== 'fleet_academy');
    const f = fleetAt(s, 'rajian', h, { fighter: 1 });
    s.mo.state(f).commander = null;
    expect(s.mo.replaceCost('rajian')).toEqual({ capital: 5e9 * STD.costMultiplier, influence: 3 });
    h.buildings.push('fleet_academy');
    expect(s.mo.replaceCost('rajian')).toEqual({ capital: 2.5e9 * STD.costMultiplier, influence: 1.5 });
    s.rs.sides.rajian.influence = 10;
    const cap = s.eco.stocks.rajian.capital;
    expect(s.mo.replaceCommander(f).ok).toBe(true);
    expect(s.eco.stocks.rajian.capital).toBeCloseTo(cap - 2.5e9 * STD.costMultiplier);
    expect(s.rs.sides.rajian.influence).toBeCloseTo(8.5);
    expect(s.mo.state(f).commander!.rank).toBe(0);
  });

  it('each rank adds 3% to attack and defense and slows morale loss by 5%', () => {
    const s = setup();
    const far = s.map.fronts.find((x) => x.owner === 'helian')!;
    const f = fleetAt(s, 'rajian', { node: far.id, sys: 0 }, { fighter: 1 });
    const st = s.mo.state(f);
    const e0 = s.mo.edge(f.id, idx(s, 'fighter'));
    const d0 = s.mo.fleetDrift(f);
    st.commander!.rank = 4;
    const e4 = s.mo.edge(f.id, idx(s, 'fighter'));
    expect(e4.attack / e0.attack).toBeCloseTo(1.12);
    expect(s.mo.fleetDrift(f) / d0).toBeCloseTo(0.8);
  });
});

describe('signature rules (spec: Factions)', () => {
  it('Rajian fleets out of command range fight at 80% attack and 90% defense', () => {
    const s = setup();
    const far = s.map.fronts.slice().sort((a, b) => b.pos[0] - a.pos[0]).find((f) => f.owner === 'helian')!;
    const f = fleetAt(s, 'rajian', { node: far.id, sys: 0 }, { fighter: 1 });
    for (const o of s.forces.fleets) if (o.side === 'rajian' && o !== f) o.counts[idx(s, 'recon')] = 0;
    expect(s.mo.inComms(f)).toBe(false);
    const out = s.mo.edge(f.id, idx(s, 'fighter'));
    const st = s.mo.state(f);
    const base = s.mo.moraleFactor(st.morale) * (1 + M.crews.gradeEdge * st.grade);
    expect(out.attack / base).toBeCloseTo(0.8);
    expect(out.defense / base).toBeCloseTo(0.9);
  });

  it('a communication line is a relay; quantum-locked communication removes the limit', () => {
    const s = setup();
    const far = s.map.fronts.slice().sort((a, b) => b.pos[0] - a.pos[0]).find((f) => f.owner === 'helian')!;
    const f = fleetAt(s, 'rajian', { node: far.id, sys: 0 }, { fighter: 1 });
    for (const o of s.forces.fleets) if (o.side === 'rajian' && o !== f) o.counts[idx(s, 'recon')] = 0;
    expect(s.forces.comms(f).linked).toBe(false);
    s.rs.sides.rajian.done.add('r_quantum_locked_comms');
    expect(s.forces.comms(f).linked).toBe(true);
    s.rs.sides.rajian.done.delete('r_quantum_locked_comms');
    const relay = s.eco.of('rajian')[0];
    relay.buildings.push('communication_line');
    const near = fleetAt(s, 'rajian', { node: relay.node, sys: relay.sys }, { fighter: 1 });
    expect(s.forces.comms(near).linked).toBe(true);
  });

  it('Helian strike craft near a command ship gain 15% attack and speed, and lose both without one', () => {
    const s = setup();
    const h = home(s, 'helian');
    const f = fleetAt(s, 'helian', h, { swarm_drone: 10 });
    const without = s.mo.edge(f.id, idx(s, 'swarm_drone'));
    s.forces.addUnits(f, idx(s, 'corvette'), 1);
    s.mo.state(f).grade = 0;
    const g0 = s.mo.edge(f.id, idx(s, 'swarm_drone'));
    s.mo.state(f).grade = 0;
    expect(g0.speed).toBeCloseTo(1.15);
    expect(without.speed).toBe(1);
    const st = s.mo.state(f);
    const base = s.mo.moraleFactor(st.morale) * (1 + M.crews.gradeEdge * st.grade);
    expect(g0.attack / base).toBeCloseTo(1.15);
    expect(s.mo.edge(f.id, idx(s, 'corvette')).speed).toBe(1);
  });
});
