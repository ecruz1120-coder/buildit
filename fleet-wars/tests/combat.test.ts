import { describe, expect, it } from 'vitest';
import { BALANCE_DATA, CALENDAR_DATA, COMBAT_DATA, MAP_DATA, UNITS_DATA } from '../src/data/load';
import { Calendar } from '../src/sim/calendar';
import { initialFog } from '../src/sim/fog';
import { Forces, type Fleet } from '../src/sim/forces';
import { generateMap } from '../src/sim/mapgen';
import { Battle } from '../src/sim/battle';
import type { FactionId, Stance } from '../src/data/types';

const CAL = new Calendar(CALENDAR_DATA);
const Y = CAL.hoursPerYear;
const C = CAL.solsPerCycle * CAL.hoursPerSol;
const map = generateMap('combat-a', MAP_DATA);
const cost = (id: string) => UNITS_DATA.units.find((u) => u.id === id)!.costUC[0];

function world() {
  const fog = initialFog(map, MAP_DATA);
  for (const f of map.fronts) {
    fog.rajian.set(f.id, 'visible');
    fog.helian.set(f.id, 'visible');
  }
  const forces = new Forces(map, MAP_DATA, UNITS_DATA, BALANCE_DATA, Y, fog, 2210, C, COMBAT_DATA);
  return forces;
}

/** A front with plenty of systems, and two of its systems joined by a local lane. */
const arena = map.fronts.find((f) => f.systems.length >= 30)!;
const [sysA, sysB] = arena.localLanes[0];

type Force = Record<string, number | [number, number]>;
function fleet(forces: Forces, side: FactionId, name: string, sys: number, units: Force, stance?: Stance): Fleet {
  const f = forces.createFleet(side, name, { node: arena.id, sys });
  for (const [id, n] of Object.entries(units)) {
    const [count, version] = Array.isArray(n) ? n : [n, 1];
    forces.addUnits(f, forces.types.idx(id), count, version);
  }
  if (stance) forces.setStance(f, stance);
  return f;
}

/** The defender waits at system A; the attacker cruises in from the neighbouring system B. */
function duel(defender: Force, attacker: Force, opts: { dStance?: Stance; aStance?: Stance } = {}) {
  const forces = world();
  const d = fleet(forces, 'rajian', 'Defenders', sysA, defender, opts.dStance);
  const a = fleet(forces, 'helian', 'Attackers', sysB, attacker, opts.aStance);
  expect(forces.issue(a, { kind: 'move', target: { node: arena.id, sys: sysA } }).ok).toBe(true);
  let guard = 0;
  while (!forces.finished.length && guard++ < 400) forces.advance(forces.now + 24);
  const done = forces.finished[0];
  return { forces, d, a, battle: done?.battle, winner: done?.battle.outcome?.winner ?? null };
}

describe('damage and versions', () => {
  it('a hit does attack minus resistance, never less than 10% of attack', () => {
    expect(Battle.hit(4000, 1500, 0.1)).toBe(2500);
    expect(Battle.hit(15000, 125000, 0.1)).toBe(1500);
    expect(Battle.hit(1000, 950, 0.1)).toBe(100);
  });
  it('each version step raises every stat the ship may upgrade by 25%', () => {
    const f = world();
    const fighter = f.types.idx('fighter');
    expect(f.stat(fighter, 1, 'attack')).toBe(4000);
    expect(f.stat(fighter, 3, 'attack')).toBe(6000);
    expect(f.stat(fighter, 5, 'health')).toBe(40000);
    expect(f.stat(fighter, 5, 'range')).toBe(2);
  });
  it('interceptors and swarm drones upgrade only weapons and engines', () => {
    const f = world();
    const i = f.types.idx('interceptor');
    expect(f.stat(i, 5, 'attack')).toBe(6000);
    expect(f.stat(i, 5, 'speed')).toBe(4);
    expect(f.stat(i, 5, 'health')).toBe(12000);
    expect(f.stat(i, 5, 'resistance')).toBe(800);
  });
  it('new units are built with their version health', () => {
    const forces = world();
    const f = fleet(forces, 'rajian', 'V3', sysA, { corvette: [1, 3] });
    const st = forces.stores.rajian;
    expect(st.health[st.unitsOf(f.id)[0]]).toBe(1.25e6 * 1.5);
  });
});

describe('battles start on contact', () => {
  it('an arriving fleet meets defenders at rest: a battle starts at that system', () => {
    const { battle } = duel({ fighter: 6 }, { fighter: 6 });
    expect(battle).toBeTruthy();
    expect(battle!.node).toBe(arena.id);
    expect(battle!.sys).toBe(sysA);
  });
  it('two recon ships (both evading, unarmed) pass without a battle', () => {
    const forces = world();
    fleet(forces, 'rajian', 'R', sysA, { recon: 1 });
    const h = fleet(forces, 'helian', 'H', sysB, { recon: 1 });
    forces.issue(h, { kind: 'move', target: { node: arena.id, sys: sysA } });
    forces.advance(Y);
    expect(forces.battles.length + forces.finished.length).toBe(0);
  });
  it('a hold-fire fleet passing a hold-fire fleet starts nothing; attack-move always fights', () => {
    const forces = world();
    fleet(forces, 'rajian', 'R', sysA, { fighter: 3 }, 'holdFire');
    const h = fleet(forces, 'helian', 'H', sysB, { fighter: 3 }, 'holdFire');
    forces.issue(h, { kind: 'move', target: { node: arena.id, sys: sysA } });
    forces.advance(Y);
    expect(forces.battles.length + forces.finished.length).toBe(0);
    const h2 = fleet(forces, 'helian', 'H2', sysB, { fighter: 3 }, 'holdFire');
    forces.issue(h2, { kind: 'attackMove', target: { node: arena.id, sys: sysA } });
    forces.advance(forces.now + Y);
    expect(forces.battles.length + forces.finished.length).toBe(1);
  });
  it('fleets in battle hold their orders until it ends; the winner carries on', () => {
    const { forces, a, winner } = duel({ fighter: 1 }, { fighter: 12 });
    expect(winner).toBe('helian');
    expect(a.battle).toBeNull();
    expect(forces.fleets.some((f) => f.name === 'Defenders')).toBe(false); // destroyed fleets are gone
  });
});

describe('losses land on individual ships', () => {
  it('fleet counts and unit records fall together; a fleet back under 50 returns to one marker per ship', () => {
    const { forces, a } = duel({ fighter: 30 }, { fighter: 70 });
    const st = forces.stores.helian;
    expect(st.unitsOf(a.id).length).toBe(forces.size(a));
    expect(forces.size(a)).toBeLessThan(70);
    if (forces.size(a) <= 50) expect(forces.markers(a).every((m) => m.count === 1)).toBe(true);
  });
  it('the same battle always ends the same way (simulated and manual battles share one sim)', () => {
    const r1 = duel({ fighter: 20, bomber: 3 }, { fighter: 18, interceptor: 10 });
    const r2 = duel({ fighter: 20, bomber: 3 }, { fighter: 18, interceptor: 10 });
    expect(r2.battle!.losses).toEqual(r1.battle!.losses);
    expect(r2.battle!.time).toBe(r1.battle!.time);
  });
});

describe('the counter circle, in equal-cost battles', () => {
  const n = (id: string, budget: number) => Math.round(budget / cost(id));
  const B = 6e9;
  it('bombers beat swarm drones (fixed): a bomber kills a drone before it can split', () => {
    expect(duel({ bomber: n('bomber', B) }, { swarm_drone: n('swarm_drone', B) }).winner).toBe('rajian');
    expect(duel({ swarm_drone: n('swarm_drone', B) }, { bomber: n('bomber', B) }).winner).toBe('helian');
  });
  it('interceptors beat stealth fighters (fixed)', () => {
    expect(duel({ interceptor: n('interceptor', B) }, { stealth_fighter: n('stealth_fighter', B) }).winner).toBe('rajian');
    expect(duel({ stealth_fighter: n('stealth_fighter', B) }, { interceptor: n('interceptor', B) }).winner).toBe('helian');
  });
  it('fighters beat interceptors', () => {
    expect(duel({ fighter: n('fighter', B) }, { interceptor: n('interceptor', B) }).winner).toBe('rajian');
    expect(duel({ interceptor: n('interceptor', B) }, { fighter: n('fighter', B) }).winner).toBe('helian');
  });
  it('stealth fighters beat fighters, striking from 30% farther out', () => {
    expect(duel({ stealth_fighter: n('stealth_fighter', B) }, { fighter: n('fighter', B) }).winner).toBe('rajian');
    expect(duel({ fighter: n('fighter', B) }, { stealth_fighter: n('stealth_fighter', B) }).winner).toBe('helian');
  });
  it('bombers beat warships', () => {
    const W = 3e10;
    expect(duel({ bomber: n('bomber', W) }, { corvette: n('corvette', W) }).winner).toBe('rajian');
    expect(duel({ corvette: n('corvette', W) }, { bomber: n('bomber', W) }).winner).toBe('helian');
  });
  it('corvettes and frigates beat massed strike craft with overlapping fire', () => {
    const W = 3e10;
    expect(duel({ corvette: n('corvette', W) }, { fighter: n('fighter', W) }).winner).toBe('rajian');
    expect(duel({ fighter: n('fighter', W) }, { corvette: n('corvette', W) }).winner).toBe('helian');
    const F = 8e10;
    expect(duel({ frigate: n('frigate', F) }, { interceptor: n('interceptor', F) }).winner).toBe('rajian');
  });
});

describe('strike craft behaviour', () => {
  it('a swarm drone that survives a hit splits into five that share its health and attack', () => {
    const forces = world();
    const h = fleet(forces, 'helian', 'Drones', sysA, { swarm_drone: 1 });
    const st = forces.stores.helian;
    const i = st.unitsOf(h.id)[0];
    st.health[i] = 5000 - 2500;
    const parts = forces.splitDrone('helian', h.id, i, 5);
    expect(parts).toHaveLength(4);
    expect(forces.size(h)).toBe(5);
    for (const j of [i, ...parts]) {
      expect(st.health[j]).toBe(500);
      expect(st.split[j]).toBe(1);
    }
    expect(forces.stat(forces.types.idx('swarm_drone'), 1, 'attack', true)).toBe(800);
  });
  it('fighters make drones split; bombers kill them outright', () => {
    const f = duel({ fighter: 1 }, { swarm_drone: 1 }, { dStance: 'aggressive', aStance: 'holdFire' });
    expect(f.battle!.losses.helian).toBeGreaterThan(1);
    const b = duel({ bomber: 1 }, { swarm_drone: 1 }, { dStance: 'aggressive', aStance: 'holdFire' });
    expect(b.battle!.losses.helian).toBe(1);
  });
  it('stealth fighters are seen at half the usual distance', () => {
    const forces = world();
    const battle = new Battle(1, forces, arena.id, sysA, 0);
    battle.join({ id: 1, side: 'rajian', stance: 'defensive' }, [{ type: forces.types.idx('stealth_fighter'), group: 0, units: [] }], null, false);
    battle.join({ id: 2, side: 'helian', stance: 'defensive' }, [{ type: forces.types.idx('fighter'), group: 0, units: [] }], null, false);
    expect(battle.detectBU(battle.squads[0])).toBe(COMBAT_DATA.space.detectBU / 2);
    expect(battle.detectBU(battle.squads[1])).toBe(COMBAT_DATA.space.detectBU);
  });
  it('interceptors fly twice as fast as fighters with half the range', () => {
    const forces = world();
    const i = forces.types.idx('interceptor'), f = forces.types.idx('fighter');
    expect(forces.stat(i, 1, 'speed')).toBe(2 * forces.stat(f, 1, 'speed'));
    expect(forces.stat(i, 1, 'range')).toBe(forces.stat(f, 1, 'range') / 2);
  });
  it("a bomber's kill gives 10% speed for 2.5 s of Standard battle time (1.25 in-world hours), not stacking", () => {
    const forces = world();
    const battle = new Battle(1, forces, arena.id, sysA, 0);
    expect(battle.bomberBoostHours()).toBeCloseTo(1.25, 9);
    const b = forces.createFleet('rajian', 'B', { node: arena.id, sys: sysA });
    forces.addUnits(b, forces.types.idx('bomber'), 1);
    battle.join({ id: b.id, side: 'rajian', stance: 'aggressive' }, forces.squadsFor(b), null, false);
    const q = battle.squads[0];
    const base = battle.speedBU(q);
    q.boostUntil = 1;
    expect(battle.speedBU(q)).toBeCloseTo(base * 1.1, 9);
  });
});

describe('how counters land (proposed rules)', () => {
  function pair(r: Force, h: Force, gap: number) {
    const forces = world();
    const rf = fleet(forces, 'rajian', 'R', sysA, r);
    const hf = fleet(forces, 'helian', 'H', sysA, h, 'holdFire');
    const battle = new Battle(1, forces, arena.id, sysA, 0);
    battle.join({ id: rf.id, side: 'rajian', stance: 'aggressive' }, forces.squadsFor(rf), null, false);
    battle.join({ id: hf.id, side: 'helian', stance: 'holdFire' }, forces.squadsFor(hf), [1, 0, 0], false);
    const mine = battle.squads.filter((q) => q.side === 'rajian');
    const theirs = battle.squads.filter((q) => q.side === 'helian');
    for (const q of mine) q.pos = [0, 0, 0];
    theirs.forEach((q, k) => (q.pos = [gap, k * 0.01, 0]));
    return { forces, battle, mine, theirs };
  }
  it("a bomber's payload ignores warship resistance", () => {
    const forces = world();
    const battle = new Battle(1, forces, arena.id, sysA, 0);
    const k = battle.counter(forces.def(forces.types.idx('bomber')), forces.def(forces.types.idx('corvette')));
    expect(k.pierce).toBe(1);
    expect(k.mult).toBeGreaterThan(1);
  });
  it('a bomber hit blasts on through a squad of drones', () => {
    const { battle } = pair({ bomber: 1 }, { swarm_drone: 120 }, 1);
    for (let i = 0; i < 6; i++) battle.step(0.25);
    expect(battle.losses.helian).toBeGreaterThan(1);
  });
  it('interceptors see stealth fighters at full detection range; other craft at half', () => {
    const gap = COMBAT_DATA.space.detectBU * 0.75;
    const a = pair({ interceptor: 1 }, { stealth_fighter: 1 }, gap);
    expect(a.battle.detected('rajian', a.theirs[0])).toBe(true);
    const b = pair({ fighter: 1 }, { stealth_fighter: 1 }, gap);
    expect(b.battle.detected('rajian', b.theirs[0])).toBe(false);
  });
  it('defensive squads answer fire from beyond their leash', () => {
    // Stealth fighters out-range interceptors; defending interceptors must still win (fixed counter).
    const n = (id: string) => Math.round(6e9 / cost(id));
    expect(duel({ interceptor: n('interceptor') }, { stealth_fighter: n('stealth_fighter') }).battle!.losses.helian).toBe(n('stealth_fighter'));
  });
});

describe('carried craft', () => {
  it('craft carried by warships launch in battle, one squad per launch step', () => {
    const forces = world();
    const r = fleet(forces, 'rajian', 'Carrier group', sysA, { destroyer: 2, fighter: 6, bomber: 4 });
    expect(forces.isUncarried(r)).toBe(false);
    const battle = new Battle(1, forces, arena.id, sysA, 0);
    battle.join({ id: r.id, side: 'rajian', stance: 'defensive' }, forces.squadsFor(r), null, true);
    const h = fleet(forces, 'helian', 'Watcher', sysA, { recon: 1 }, 'holdFire');
    battle.join({ id: h.id, side: 'helian', stance: 'holdFire' }, forces.squadsFor(h), [1, 0, 0], false);
    const craft = battle.squads.filter((q) => forces.def(q.type).carriable);
    expect(craft.every((q) => battle.docked(q) || q.launchAt === 0)).toBe(true);
    battle.advance(3);
    expect(craft.every((q) => !battle.docked(q))).toBe(true);
  });
  it('docked craft are lost with their carriers', () => {
    const forces = world();
    const r = fleet(forces, 'rajian', 'Carrier group', sysA, { corvette: 3, interceptor: 6 });
    const battle = new Battle(1, forces, arena.id, sysA, 0);
    battle.join({ id: r.id, side: 'rajian', stance: 'defensive' }, forces.squadsFor(r), null, true);
    for (const q of battle.squads.filter((q) => forces.def(q.type).id === 'corvette')) for (const i of q.units.splice(0)) forces.kill('rajian', r.id, i);
    const docked = battle.squads.filter((q) => battle.docked(q));
    expect(docked.length).toBeGreaterThan(0);
    battle.step(0.25);
    expect(docked.every((q) => q.units.length === 0)).toBe(true);
  });
});

describe('stances and retreat', () => {
  it('Rajians cannot retreat while recalibrating; Helians can always withdraw', () => {
    const forces = world();
    const r = fleet(forces, 'rajian', 'R', sysA, { fighter: 3 });
    r.driveReadyAt = forces.now + C;
    expect(forces.canRetreat(r).ok).toBe(false);
    r.driveReadyAt = 0;
    expect(forces.canRetreat(r).ok).toBe(true);
    const h = fleet(forces, 'helian', 'H', sysB, { fighter: 3 });
    expect(forces.canRetreat(h).ok).toBe(true);
  });
  it('a recon ship evades and slips away from a fight it cannot win', () => {
    const { forces, a } = duel({ fighter: 6 }, { recon: 1 });
    expect(forces.events.some((e) => e.text.includes('evades'))).toBe(true);
    expect(forces.size(a)).toBe(1);
  });
  it('hold fire never shoots', () => {
    const { battle } = duel({ fighter: 6 }, { fighter: 6 }, { dStance: 'holdFire' });
    expect(battle!.losses.helian).toBe(0);
  });
});

describe('hidden group bonuses (never shown)', () => {
  function corvettePack(count: number) {
    const forces = world();
    const r = forces.createFleet('rajian', 'Pack', { node: arena.id, sys: sysA });
    forces.addUnits(r, forces.types.idx('corvette'), count, 1, 7);
    const battle = new Battle(1, forces, arena.id, sysA, 0);
    battle.join({ id: r.id, side: 'rajian', stance: 'defensive' }, forces.squadsFor(r), null, false);
    const h = forces.createFleet('helian', 'Target', { node: arena.id, sys: sysA });
    forces.addUnits(h, forces.types.idx('fighter'), 1);
    battle.join({ id: h.id, side: 'helian', stance: 'holdFire' }, forces.squadsFor(h), [1, 0, 0], false);
    return { forces, battle, pack: battle.squads[0] };
  }
  it('corvettes grouped in 4, 8 or 12 earn a bonus; other sizes do not', () => {
    for (const n of [4, 8, 12]) expect(corvettePack(n).battle.bonusCondition(corvettePack(n).pack)).toBe('damage');
    for (const n of [3, 5, 9]) expect(corvettePack(n).battle.bonusCondition(corvettePack(n).pack)).toBeNull();
  });
  it('the bonus starts at 5% and four corvettes that hold all battle, kill 10 and all survive reach 25%', () => {
    const { battle, pack } = corvettePack(4);
    battle.step(0.25);
    expect(pack.bonus).toBeGreaterThanOrEqual(0.05);
    expect(pack.bonus).toBeLessThan(0.25);
    pack.kills = 10;
    for (let i = 0; i < 20; i++) battle.step(0.25);
    expect(pack.bonus).toBeCloseTo(0.25, 9);
  });
  it('losing a ship from the group sets it back', () => {
    const { forces, battle, pack } = corvettePack(4);
    pack.kills = 10;
    for (let i = 0; i < 20; i++) battle.step(0.25);
    const full = pack.bonus;
    forces.kill('rajian', pack.fleet, pack.units.shift()!);
    pack.heldHours *= 0.5;
    battle.step(0.25);
    expect(pack.bonus).toBeLessThan(full);
    expect(pack.bonus).toBeGreaterThanOrEqual(0.05);
  });
  it('the bonus is never above 25% and lasts one battle', () => {
    const { battle, pack } = corvettePack(12);
    pack.kills = 100;
    for (let i = 0; i < 40; i++) battle.step(0.25);
    expect(pack.bonus).toBeLessThanOrEqual(0.25);
    const fresh = corvettePack(12);
    expect(fresh.pack.bonus).toBe(0);
  });
});

describe('squad edge (milestone 7: morale, crews, commanders, signature rules)', () => {
  function run(edge: (fleet: number) => { attack: number; defense: number; speed: number }) {
    const forces = world();
    forces.squadEdge = (f) => edge(f);
    const d = fleet(forces, 'rajian', 'Defenders', sysA, { fighter: 40 });
    const a = fleet(forces, 'helian', 'Attackers', sysB, { fighter: 40 });
    forces.issue(a, { kind: 'move', target: { node: arena.id, sys: sysA } });
    let guard = 0;
    while (!forces.finished.length && guard++ < 400) forces.advance(forces.now + 24);
    return { battle: forces.finished[0].battle, d, a };
  }
  it('a better edge wins an even fight, and the edge scales the damage dealt', () => {
    const one = { attack: 1, defense: 1, speed: 1 };
    const base = run(() => one);
    const up = run((f) => (f === 1 || base.d.id === f ? { attack: 1.5, defense: 1.3, speed: 1 } : one));
    expect(up.battle.outcome?.winner).toBe('rajian');
    expect(up.battle.losses.rajian).toBeLessThan(base.battle.losses.rajian + 1);
  });
});
