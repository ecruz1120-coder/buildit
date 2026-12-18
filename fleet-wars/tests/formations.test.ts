import { describe, expect, it } from 'vitest';
import { BALANCE_DATA, CALENDAR_DATA, COMBAT_DATA, DOCTRINE_DATA, MAP_DATA, UNITS_DATA } from '../src/data/load';
import { Calendar } from '../src/sim/calendar';
import { initialFog } from '../src/sim/fog';
import { Forces, type Fleet } from '../src/sim/forces';
import { generateMap } from '../src/sim/mapgen';
import { Battle, type Squad } from '../src/sim/battle';
import { formationPoints, legsFromPoints, playPoints, presetSlots, squadSlots, toBattle, type SlotSquad } from '../src/sim/formations';
import type { FactionId, Stance, StandingOrder } from '../src/data/types';
import { dist, type Vec3 } from '../src/sim/vec';

const D = DOCTRINE_DATA;
const F = D.formations;
const CAL = new Calendar(CALENDAR_DATA);
const map = generateMap('combat-a', MAP_DATA);
const arena = map.fronts.find((f) => f.systems.length >= 30)!;
const near = (a: Vec3, b: Vec3, eps = 1e-6) => expect(dist(a, b)).toBeLessThan(eps);

const sq = (key: string, category: 'warship' | 'spacecraft', weight: number): SlotSquad => ({ key, category, weight });

describe('formations (spec: Formations: line, wedge, screen, sphere)', () => {
  const fleet = [sq('t1', 'warship', 800), sq('t2', 'warship', 15), sq('t3', 'warship', 40), sq('t4', 'spacecraft', 0.3), sq('t5', 'spacecraft', 0.5)];

  it('has exactly the four formations of the controls table', () => {
    expect(F.list).toEqual(['line', 'wedge', 'screen', 'sphere']);
  });

  it('a line is one rank of warships across the front, strike craft one rank behind', () => {
    const s = presetSlots('line', fleet, F);
    for (const k of ['t1', 't2', 't3']) expect(s.get(k)![0]).toBe(0);
    for (const k of ['t4', 't5']) expect(s.get(k)![0]).toBe(-F.rankGapBU);
    const ys = ['t1', 't2', 't3'].map((k) => s.get(k)![1]).sort((a, b) => a - b);
    expect(ys[1] - ys[0]).toBeCloseTo(F.spacingBU);
    expect(ys[0] + ys[2]).toBeCloseTo(0); // centred
  });

  it('a wedge puts the heaviest hull at the point, the rest falling back in pairs left and right', () => {
    const s = presetSlots('wedge', fleet, F);
    near(s.get('t1')!, [0, 0, 0]);
    for (const [k, v] of s) if (k !== 't1') expect(v[0]).toBeLessThan(0);
    const second = [...s.entries()].filter(([k]) => k !== 't1').sort((a, b) => b[1][0] - a[1][0]).slice(0, 2);
    expect(Math.sign(second[0][1][1])).toBe(-Math.sign(second[1][1][1]));
  });

  it('a screen puts strike craft and the light escorts ahead of the heavy hulls', () => {
    const s = presetSlots('screen', fleet, F);
    expect(s.get('t1')![0]).toBe(0);
    for (const k of ['t2', 't4', 't5']) expect(s.get(k)![0]).toBe(F.screenAheadBU);
  });

  it('a sphere rings the heavy hulls with everything else on a shell', () => {
    const s = presetSlots('sphere', fleet, F);
    near(s.get('t1')!, [0, 0, 0]);
    for (const k of ['t2', 't3', 't4', 't5']) expect(Math.hypot(...s.get(k)!)).toBeCloseTo(F.sphereRadiusBU, 6);
  });

  it('the commander’s own position wins over the preset; squads of one key spread beside it', () => {
    const custom = new Map<string, Vec3>([['t2', [4, -3, 0]]]);
    const slots = squadSlots('line', [sq('t2', 'warship', 15), sq('t2', 'warship', 15), sq('t1', 'warship', 800)], custom, F);
    near(slots[0], [4, -3, 0]);
    expect(slots[1][1]).not.toBe(-3);
    expect(Math.abs(slots[1][1] + 3)).toBeCloseTo(F.spacingBU * 0.5);
  });

  it('formation space turns to face the enemy: x toward it, y to its right', () => {
    near(toBattle([0, 0, 0], [1, 0, 0], [2, 3, 0]), [2, -3, 0]);
    near(toBattle([10, 0, 0], [-1, 0, 0], [2, 3, 1]), [8, 3, 1]);
    near(toBattle([0, 0, 0], [0, 1, 0], [2, 0, 0]), [0, 2, 0]);
  });
});

describe('drawn plays (spec: each leg has a distance in kilometres)', () => {
  it('a battle unit is 10,000 km', () => {
    expect(D.space.kmPerBU).toBe(10000);
  });

  it('push forward, turn left, push forward again, turn around', () => {
    const pts = playPoints([0, 0, 0], [1, 0, 0], [{ turn: 0, km: 100000 }, { turn: -90, km: 50000 }, { turn: 90, km: 30000 }, { turn: 180, km: 40000 }], D.space.kmPerBU);
    near(pts[0], [10, 0, 0]);
    near(pts[1], [10, 5, 0]); // left of +x is +y in battle space
    near(pts[2], [13, 5, 0]);
    near(pts[3], [9, 5, 0]);
  });

  it('legs drawn in the designer replay to the same points', () => {
    const drawn: Vec3[] = [[10, 0, 0], [10, 5, 0], [14, 8, 0]];
    const legs = legsFromPoints([0, 0, 0], drawn, D.space.kmPerBU);
    expect(legs[0]).toEqual({ turn: 0, km: 100000 });
    expect(legs[1]).toEqual({ turn: 90, km: 50000 }); // +y is right in formation space
    const back = formationPoints([0, 0, 0], legs, D.space.kmPerBU);
    for (let i = 0; i < drawn.length; i++) near(back[i], drawn[i], 0.2);
  });
});

// ───────────────────────────── standing orders in battle ─────────────────────────────

function world() {
  const fog = initialFog(map, MAP_DATA);
  const forces = new Forces(map, MAP_DATA, UNITS_DATA, BALANCE_DATA, CAL.hoursPerYear, fog, 2210, CAL.solsPerCycle * CAL.hoursPerSol, COMBAT_DATA);
  forces.standingCfg = D.standing;
  const b = new Battle(1, forces, arena.id, arena.localLanes[0][0], 0);
  return { forces, b };
}

type Unit = { id: string; n: number; group?: StandingOrder; slot?: Vec3 };
function join(w: ReturnType<typeof world>, side: FactionId, units: Unit[], opts: { stance?: Stance; from?: Vec3 } = {}): Fleet {
  const f = w.forces.createFleet(side, side, { node: arena.id, sys: arena.localLanes[0][0] });
  const orders = new Map<number, StandingOrder>();
  for (const u of units) {
    const t = w.forces.types.idx(u.id);
    w.forces.addUnits(f, t, u.n);
    if (u.group) orders.set(w.forces.formGroup(f, t, u.n), u.group);
  }
  const squads = w.forces.squadsFor(f);
  const slots = squads.map((q) => units.find((u) => w.forces.types.idx(u.id) === q.type)?.slot ?? [0, 0, 0]);
  w.b.join({ id: f.id, side, stance: opts.stance ?? 'defensive', attacking: !!opts.from }, squads, opts.from ?? null, false, { slots: slots as Vec3[], standing: squads.map((q) => orders.get(q.group) ?? null) });
  return f;
}
const squadOf = (w: ReturnType<typeof world>, f: Fleet, id: string): Squad => w.b.squads.find((q) => q.fleet === f.id && w.forces.types.def(q.type).id === id)!;

describe('standing orders in battle (spec: screen, advance, defend, suppress, jam, flank, escort, hold, regroup)', () => {
  it('has exactly the nine standing orders and four roles', () => {
    expect(D.standing.list).toEqual(['screen', 'advance', 'defend', 'suppress', 'jam', 'flank', 'escort', 'hold', 'regroup']);
    expect(D.roles.list).toEqual(['advance', 'defend', 'flank', 'hold']);
  });

  it('squads deploy at their slots, turned to face the enemy', () => {
    const w = world();
    const a = join(w, 'rajian', [{ id: 'cruiser', n: 2, group: 'hold', slot: [3, 2, 0] }]);
    const q = squadOf(w, a, 'cruiser');
    near(q.pos, [3, -2, 0]); // first fleet faces +x
    const h = join(w, 'helian', [{ id: 'corvette', n: 2, group: 'hold', slot: [3, 2, 0] }], { from: [1, 0, 0] });
    // The newcomer arrives at +x and faces back toward -x: its right is +y.
    near(squadOf(w, h, 'corvette').pos, [D.formations.spacingBU * 0 + COMBAT_DATA.space.deployBU - 3, 2, 0]);
  });

  it('hold keeps its slot while an aggressive squad closes on the enemy', () => {
    const w = world();
    const a = join(w, 'rajian', [{ id: 'corvette', n: 3, group: 'hold' }, { id: 'frigate', n: 2, slot: [0, 5, 0] }], { stance: 'aggressive' });
    join(w, 'helian', [{ id: 'fighter', n: 4 }], { stance: 'holdFire', from: [1, 0, 0] });
    w.b.advance(2);
    near(squadOf(w, a, 'corvette').pos, [0, 0, 0]);
    expect(squadOf(w, a, 'frigate').pos[0]).toBeGreaterThan(3);
  });

  it('jamming squads make enemies within 10 BU take twice as long to lock on', () => {
    expect(D.standing.jamBU).toBe(10);
    expect(D.standing.jamLockMult).toBe(2);
    const lock = (jam: boolean) => {
      const w = world();
      const a = join(w, 'rajian', [{ id: 'corvette', n: 2, group: 'defend' }]);
      const h = join(w, 'helian', [{ id: 'corvette', n: 2, group: jam ? 'jam' : 'defend' }], { from: [1, 0, 0] });
      squadOf(w, h, 'corvette').pos = [2, 0, 0];
      w.b.step(COMBAT_DATA.cadence.stepHours);
      return squadOf(w, a, 'corvette').lockUntil;
    };
    expect(lock(false)).toBeCloseTo(COMBAT_DATA.cadence.lockHours);
    expect(lock(true)).toBeCloseTo(COMBAT_DATA.cadence.lockHours * 2);
  });

  it('a screen keeps 8 BU ahead of the fleet’s main body, toward the enemy', () => {
    const w = world();
    const a = join(w, 'rajian', [{ id: 'battleship', n: 1 }, { id: 'fighter', n: 6, group: 'screen' }]);
    join(w, 'helian', [{ id: 'corvette', n: 1 }], { stance: 'holdFire', from: [1, 0, 0] });
    w.b.advance(6);
    const s = squadOf(w, a, 'fighter'), body = squadOf(w, a, 'battleship');
    expect(dist(s.pos, body.pos)).toBeCloseTo(D.standing.screenBU, 0);
    expect(s.pos[0]).toBeGreaterThan(body.pos[0] + 7);
  });

  it('a flank swings 14 BU out to the side of the enemy before closing', () => {
    const w = world();
    const a = join(w, 'rajian', [{ id: 'corvette', n: 3, group: 'flank', slot: [0, -3, 0] }, { id: 'cruiser', n: 1 }]);
    join(w, 'helian', [{ id: 'fighter', n: 2 }], { stance: 'holdFire', from: [1, 0, 0] });
    w.b.advance(4);
    const q = squadOf(w, a, 'corvette');
    // Its slot is on the left (y right is negative), which faces +y in battle space; the flank goes that way.
    expect(q.pos[1]).toBeGreaterThan(5);
  });

  it('suppress fires at the enemy’s strongest armed squad first', () => {
    const pick = (order: StandingOrder) => {
      const w = world();
      const a = join(w, 'rajian', [{ id: 'cruiser', n: 2, group: order }]);
      const h = join(w, 'helian', [{ id: 'fighter', n: 1, slot: [0, 0, 0] }, { id: 'destroyer', n: 1, slot: [0, 0, 0] }], { from: [1, 0, 0] });
      squadOf(w, h, 'fighter').pos = [3, 0, 0];
      squadOf(w, h, 'destroyer').pos = [5, 0, 0];
      w.b.step(COMBAT_DATA.cadence.stepHours);
      return w.forces.types.def(w.b.squad(squadOf(w, a, 'cruiser').target!)!.type).id;
    };
    expect(pick('defend')).toBe('fighter');
    expect(pick('suppress')).toBe('destroyer');
  });

  it('an escort stays within 3 BU of the fleet’s largest warship squad as it moves', () => {
    const w = world();
    const a = join(w, 'rajian', [{ id: 'battleship', n: 1 }, { id: 'corvette', n: 2, group: 'escort', slot: [-4, 0, 0] }], { stance: 'holdFire' });
    join(w, 'helian', [{ id: 'fighter', n: 1 }], { stance: 'holdFire', from: [1, 0, 0] });
    const bs = squadOf(w, a, 'battleship');
    w.b.command([bs.id], { kind: 'move', point: [0, 12, 0] });
    w.b.squad(squadOf(w, a, 'corvette').id)!.stance = 'defensive';
    w.b.advance(10);
    expect(dist(squadOf(w, a, 'corvette').pos, bs.pos)).toBeLessThanOrEqual(D.standing.escortBU + 0.5);
  });

  it('a play flies its legs, then regroups at the slot when told to', () => {
    const w = world();
    const a = join(w, 'rajian', [{ id: 'corvette', n: 4, group: 'hold', slot: [0, 0, 0] }], { stance: 'holdFire' });
    join(w, 'helian', [{ id: 'fighter', n: 1 }], { stance: 'holdFire', from: [1, 0, 0] });
    const q = squadOf(w, a, 'corvette');
    const n = w.b.runPlay(a.id, 'Hook', [{ squads: [q.id], legs: [{ turn: 0, km: 100000 }, { turn: -90, km: 50000 }], regroup: false }], D.space.kmPerBU);
    expect(n).toBe(1);
    expect(w.b.fleets.get(a.id)!.play).toBe('Hook');
    w.b.advance(8);
    near(q.pos, [10, 5, 0], 0.6);
    w.b.runPlay(a.id, 'Back', [{ squads: [q.id], legs: [{ turn: 180, km: 20000 }], regroup: true }], D.space.kmPerBU);
    w.b.advance(10);
    near(q.pos, q.anchor, 0.6);
  });
});
