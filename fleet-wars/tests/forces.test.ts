import { describe, expect, it } from 'vitest';
import { BALANCE_DATA, CALENDAR_DATA, COMBAT_DATA, MAP_DATA, UNITS_DATA } from '../src/data/load';
import { Calendar } from '../src/sim/calendar';
import { initialFog, updateFog } from '../src/sim/fog';
import { Forces, type Fleet } from '../src/sim/forces';
import { generateMap } from '../src/sim/mapgen';
import type { FactionId } from '../src/data/types';
import { dist } from '../src/sim/vec';
import { nearestSystem } from '../src/sim/clusters';
import { nearestOnPath } from '../src/sim/lanePaths';
import type { Vec3 } from '../src/sim/vec';

const CAL = new Calendar(CALENDAR_DATA);
const Y = CAL.hoursPerYear;
const C = CAL.solsPerCycle * CAL.hoursPerSol;
const mv = BALANCE_DATA.movement;

function setup(seed = 'forces-a', startYear = 2210) {
  const map = generateMap(seed, MAP_DATA);
  const fog = initialFog(map, MAP_DATA);
  const forces = new Forces(map, MAP_DATA, UNITS_DATA, BALANCE_DATA, Y, fog, startYear, C, COMBAT_DATA);
  forces.spawnStartForces();
  const refog = () => {
    for (const side of ['rajian', 'helian'] as FactionId[]) updateFog(fog, map, MAP_DATA, side, forces.sensorSources(side));
  };
  refog();
  const fleet = (side: FactionId, name: string) => forces.fleets.find((f) => f.side === side && f.name === name)!;
  const nodePos = (id: string) => map.fronts.find((f) => f.id === id)?.pos ?? map.homeworlds.find((h) => h.id === id)!.pos;
  const revealAll = (side: FactionId) => {
    for (const f of map.fronts) fog[side].set(f.id, 'visible');
  };
  return { map, fog, forces, fleet, nodePos, refog, revealAll };
}

const recon = 'Recon 1', first = '1st Fleet';

describe('opening forces', () => {
  it('each side starts with a recon ship and a first fleet of 6 fighters', () => {
    const { forces, fleet } = setup();
    for (const side of ['rajian', 'helian'] as FactionId[]) {
      const r = fleet(side, recon), f = fleet(side, first);
      expect(forces.size(r)).toBe(1);
      expect(r.counts[forces.types.idx('recon')]).toBe(1);
      expect(f.counts[forces.types.idx('fighter')]).toBe(6);
      expect(forces.stores[side].alive).toBe(7);
    }
  });
  it('placed at the held gate nearest the enemy, in its system facing the enemy', () => {
    const { map, fleet, nodePos } = setup();
    for (const [side, enemyHome] of [['rajian', 'helio'], ['helian', 'rajia']] as const) {
      const at = fleet(side, recon).at;
      const gates = map.fronts.filter((f) => f.owner === side && f.key && f.lane);
      const best = gates.reduce((a, b) => (dist(a.pos, nodePos(enemyHome)) <= dist(b.pos, nodePos(enemyHome)) ? a : b));
      expect(at.node).toBe(best.id);
      expect(at.sys).toBe(nearestSystem(best.systems, nodePos(enemyHome)));
      expect(fleet(side, first).at).toEqual(at);
    }
  });
});

describe('Rajian fold', () => {
  const neighbour = (s: ReturnType<typeof setup>, f: Fleet) =>
    s.map.fronts.find((x) => x.id !== f.at.node && dist(x.pos, s.nodePos(f.at.node)) <= mv.rajian.spacecraftJumpLy && s.forces.isFoldTarget('rajian', x.id) && s.fog.rajian.get(x.id) !== 'unknown')!;

  it('is instant, costs 500 energy, and spacecraft then recalibrate for 6 cycles', () => {
    const s = setup();
    const r = s.fleet('rajian', recon);
    const target = neighbour(s, r);
    const d = dist(s.nodePos(r.at.node), target.pos);
    expect(target).toBeTruthy();
    expect(s.forces.issue(r, { kind: 'move', target: { node: target.id, sys: 0 } })).toEqual({ ok: true });
    s.forces.advance(s.forces.now);
    expect(r.at).toEqual({ node: target.id, sys: 0 });
    expect(r.transit).toBeNull();
    expect(s.forces.energySpent.rajian).toBe(mv.rajian.foldEnergy);
    expect(d).toBeLessThan(0.75 * 2200); // even with range to spare, a spacecraft fold forces the recalibration
    expect(r.driveReadyAt).toBe(6 * C);
    expect(s.forces.recalibrating(r)).toBe(true);
    s.forces.advance(6 * C);
    expect(s.forces.jumpLeft(r)).toBe(2200);
  });

  it('spacecraft jump 2,200 ly; they recalibrate 6 cycles after a fold between fronts and 1 cycle inside a front', () => {
    const s = setup();
    const f = s.fleet('rajian', first);
    expect(s.forces.driveClass(f)).toBe('spacecraft');
    expect(s.forces.jumpRange(f)).toBe(2200);
    expect(s.forces.recalibrationHours(f, 'fold')).toBe(6 * C);
    expect(s.forces.recalibrationHours(f)).toBe(C);
  });

  it('recalibrates once 25% or less of the range is left, then the full range returns', () => {
    const s = setup();
    const f = s.fleet('rajian', first);
    const sys = s.forces.systemsOf(f.at.node);
    const j = sys.findIndex((x, i) => i !== f.at.sys && dist(x.pos, sys[f.at.sys].pos) > 20);
    const d = dist(sys[j].pos, sys[f.at.sys].pos);
    f.jumpUsed = 0.75 * 2200 - d + 1; // this jump leaves just under 25%
    s.forces.issue(f, { kind: 'move', target: { node: f.at.node, sys: j } });
    s.forces.advance(0);
    expect(f.at.sys).toBe(j);
    expect(f.driveReadyAt).toBe(C);
    expect(f.jumpUsed).toBe(0);
    expect(s.forces.recalibrating(f)).toBe(true);
    s.forces.advance(C);
    expect(s.forces.recalibrating(f)).toBe(false);
    expect(s.forces.jumpLeft(f)).toBe(2200);
  });

  it('jumps inside a cluster count toward the range, cost 20 energy, and need no recalibration while range remains', () => {
    const s = setup();
    const f = s.fleet('rajian', first);
    const sys = (f.at.sys + 3) % s.forces.systemsOf(f.at.node).length;
    const d = dist(s.forces.placePos(f.at), s.forces.placePos({ node: f.at.node, sys }));
    s.forces.issue(f, { kind: 'move', target: { node: f.at.node, sys } });
    s.forces.advance(0);
    expect(f.at.sys).toBe(sys);
    expect(f.jumpUsed).toBeCloseTo(d, 6);
    expect(f.driveReadyAt).toBe(0);
    expect(s.forces.energySpent.rajian).toBe(mv.rajian.clusterJumpEnergy);
  });

  it('a jump longer than what is left recalibrates first', () => {
    const s = setup();
    const r = s.fleet('rajian', recon);
    const target = neighbour(s, r);
    const d = dist(s.nodePos(r.at.node), target.pos);
    // More than 25% is left, but not enough for this fold.
    r.jumpUsed = Math.min(0.74 * 2200, 2200 - d + 1);
    expect(2200 - r.jumpUsed).toBeLessThan(d);
    s.forces.issue(r, { kind: 'move', target: { node: target.id, sys: 0 } });
    s.forces.advance(C - 1);
    expect(r.at.node).not.toBe(target.id);
    s.forces.advance(C);
    expect(r.at.node).toBe(target.id);
    expect(r.driveReadyAt).toBe(C + 6 * C);
  });

  it('cannot jump while recalibrating', () => {
    const s = setup();
    const r = s.fleet('rajian', recon);
    const home = { ...r.at };
    const target = neighbour(s, r);
    r.jumpUsed = 2200; // spent: the fold waits for a recalibration
    s.forces.issue(r, { kind: 'move', target: { node: target.id, sys: 0 } });
    s.forces.advance(C - 1);
    expect(r.at).toEqual(home);
    s.forces.advance(C);
    expect(r.at.node).toBe(target.id);
  });

  it('warships jump farther and recalibrate 6 cycles at V1, falling evenly to 1 cycle at V5', () => {
    const s = setup();
    const at = s.fleet('rajian', first).at;
    const t = s.forces.types.idx('corvette');
    const mk = (v: number) => {
      const f = s.forces.createFleet('rajian', `V${v}`, at);
      s.forces.addUnits(f, t, 2, v);
      return f;
    };
    const v1 = mk(1), v3 = mk(3), v5 = mk(5);
    expect(s.forces.recalibrationHours(v1)).toBeCloseTo(6 * C, 6);
    expect(s.forces.recalibrationHours(v3)).toBeCloseTo(3.5 * C, 6);
    expect(s.forces.recalibrationHours(v5)).toBeCloseTo(1 * C, 6);
    const base = UNITS_DATA.units.find((u) => u.id === 'corvette')!.jumpLy!;
    expect(s.forces.jumpRange(v1)).toBe(base);
    expect(base).toBeGreaterThan(2200);
    expect(s.forces.jumpRange(v5)).toBeCloseTo(base * mv.rajian.warshipJumpV5Multiplier, 6);
    expect(s.forces.jumpRange(v3)).toBeGreaterThan(s.forces.jumpRange(v1));
    // The oldest ship sets the drive.
    s.forces.addUnits(v5, t, 1, 1);
    expect(s.forces.recalibrationHours(v5)).toBeCloseTo(6 * C, 6);
  });

  it('larger hulls carry longer-ranged cores', () => {
    const r = (id: string) => UNITS_DATA.units.find((u) => u.id === id)!.jumpLy!;
    expect(r('frigate')).toBeGreaterThan(r('corvette'));
    expect(r('dreadnought')).toBeGreaterThan(r('cruiser'));
  });

  it('warships also recalibrate after every fold between fronts, for their version-based time', () => {
    const s = setup();
    const r = s.fleet('rajian', recon);
    const target = neighbour(s, r);
    const f = s.forces.createFleet('rajian', 'Escort', r.at);
    s.forces.addUnits(f, s.forces.types.idx('corvette'), 1, 5);
    s.forces.issue(f, { kind: 'move', target: { node: target.id, sys: 0 } });
    s.forces.advance(0);
    expect(f.at.node).toBe(target.id);
    expect(f.driveReadyAt).toBeCloseTo(C, 6);
    expect(f.jumpUsed).toBe(0);
  });

  it('with warships aboard, spacecraft ride along on the warship drive', () => {
    const s = setup();
    const f = s.fleet('rajian', first);
    s.forces.addUnits(f, s.forces.types.idx('corvette'), 1);
    expect(s.forces.driveClass(f)).toBe('warship');
    expect(s.forces.recalibrationHours(f)).toBeCloseTo(6 * C, 6);
  });

  it('needs a warp designation point: a front surveyed by a recon ship, held, or the homeworld', () => {
    const s = setup();
    const r = s.fleet('rajian', recon);
    const target = neighbour(s, r);
    s.forces.surveyed.rajian.delete(target.id);
    if (target.owner === 'rajian') return; // held fronts are always valid
    const res = s.forces.issue(r, { kind: 'move', target: { node: target.id, sys: 0 } });
    expect(res.ok).toBe(false);
    s.forces.surveyed.rajian.add(target.id);
    expect(s.forces.issue(r, { kind: 'move', target: { node: target.id, sys: 0 } }).ok).toBe(true);
    expect(s.forces.isFoldTarget('rajian', 'rajia')).toBe(true);
  });

  it("a recon ship's view surveys every front within 2,500 ly", () => {
    const s = setup();
    const p = s.forces.positionOf(s.fleet('rajian', recon));
    for (const f of s.map.fronts) if (dist(f.pos, p) <= 2500) expect(s.forces.surveyed.rajian.has(f.id)).toBe(true);
  });

  it('never surveys or folds to the hidden enemy homeworld', () => {
    const s = setup();
    for (let i = 0; i < 3; i++) s.forces.advance(s.forces.now + Y);
    expect(s.forces.surveyed.rajian.has('helio')).toBe(false);
    expect(s.forces.issue(s.fleet('rajian', recon), { kind: 'move', target: { node: 'helio', sys: 0 } }).ok).toBe(false);
  });

  it('cannot target unknown space', () => {
    const s = setup();
    const unknown = s.map.fronts.find((f) => s.fog.rajian.get(f.id) === 'unknown')!;
    s.forces.surveyed.rajian.add(unknown.id);
    const res = s.forces.issue(s.fleet('rajian', recon), { kind: 'move', target: { node: unknown.id, sys: 0 } });
    expect(res).toEqual({ ok: false, reason: 'Unknown space cannot be targeted.' });
  });

  it('reaches no farther than 2,200 ly per fold', () => {
    const s = setup();
    s.revealAll('rajian');
    for (const f of s.map.fronts) s.forces.surveyed.rajian.add(f.id);
    const r = s.fleet('rajian', recon);
    const far = s.map.fronts.reduce((a, b) => (dist(a.pos, s.nodePos(r.at.node)) > dist(b.pos, s.nodePos(r.at.node)) ? a : b));
    const res = s.forces.plan(r, r.at, { node: far.id, sys: 0 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    let from = s.nodePos(r.at.node);
    for (const leg of res.legs) {
      expect(leg.kind).toBe('fold');
      expect(dist(from, s.nodePos(leg.to.node))).toBeLessThanOrEqual(mv.rajian.spacecraftJumpLy);
      from = s.nodePos(leg.to.node);
    }
    expect(res.legs.length).toBeGreaterThan(1);
  });

  it('before warships exist, spacecraft jump and fly as they need', () => {
    const s = setup();
    s.revealAll('rajian');
    for (const f of s.map.fronts) s.forces.surveyed.rajian.add(f.id);
    const f = s.fleet('rajian', first);
    expect(s.forces.year()).toBeLessThan(s.forces.warshipYear);
    expect(s.forces.carrierRuleActive('rajian')).toBe(false);
    expect(s.forces.isUncarried(f)).toBe(false);
    const far = s.map.fronts.find((x) => dist(x.pos, s.nodePos(f.at.node)) > 2 * mv.rajian.spacecraftJumpLy)!;
    expect(s.forces.issue(f, { kind: 'move', target: { node: far.id, sys: 0 } }).ok).toBe(true);
  });

  it('the first warship year is the corvette year, 2303', () => {
    expect(setup().forces.warshipYear).toBe(2303);
  });

  it('once warships exist, strike craft without a carrier hop one front per order; the recon ship travels freely', () => {
    const s = setup('forces-a', 2303);
    s.revealAll('rajian');
    for (const f of s.map.fronts) s.forces.surveyed.rajian.add(f.id);
    const r = s.fleet('rajian', recon), f = s.fleet('rajian', first);
    expect(s.forces.isUncarried(f)).toBe(true);
    expect(s.forces.isUncarried(r)).toBe(false);
    const far = s.map.fronts.find((x) => dist(x.pos, s.nodePos(f.at.node)) > 2 * mv.rajian.spacecraftJumpLy)!;
    expect(s.forces.issue(f, { kind: 'move', target: { node: far.id, sys: 0 } }).ok).toBe(false);
    expect(s.forces.issue(r, { kind: 'move', target: { node: far.id, sys: 0 } }).ok).toBe(true);
    const near = neighbour(s, f);
    expect(s.forces.issue(f, { kind: 'move', target: { node: near.id, sys: 0 } }).ok).toBe(true);
  });

  it('a side that fields a warship early starts the carrier rule for itself only', () => {
    const s = setup();
    const f = s.fleet('rajian', first);
    s.forces.addUnits(s.forces.createFleet('rajian', 'Escort', f.at), s.forces.types.idx('corvette'), 1);
    expect(s.forces.carrierRuleActive('rajian')).toBe(true);
    expect(s.forces.carrierRuleActive('helian')).toBe(false);
    expect(s.forces.isUncarried(f)).toBe(true);
  });

  it('the rule starts when the calendar reaches the warship year', () => {
    const s = setup('forces-a', 2302);
    expect(s.forces.carrierRuleActive('helian')).toBe(false);
    s.forces.advance(Y);
    expect(s.forces.year()).toBe(2303);
    expect(s.forces.carrierRuleActive('helian')).toBe(true);
  });
});

describe('Helian hyperlanes', () => {
  /** A main-lane link leaving the fleet's front, with the fleet moved to one of its entry systems. */
  function onEntry(s: ReturnType<typeof setup>, f: Fleet) {
    const i = s.map.links.findIndex((l) => l.kind === 'lane' && (l.a === f.at.node || l.b === f.at.node));
    const l = s.map.links[i];
    const far = l.a === f.at.node ? l.b : l.a;
    const here = s.forces.entriesOf(f.at.node)[0];
    s.forces.issue(f, { kind: 'move', target: { node: f.at.node, sys: here } });
    s.forces.advance(s.forces.now + 30 * Y);
    expect(f.at.sys).toBe(here);
    s.fog.helian.set(far, 'visible');
    return { link: l, i, far, here };
  }
  const offPath = (path: Vec3[], p: Vec3) => nearestOnPath(path, p).off;

  it('hyperlanes cut distance 100x: a hop takes its flown length / 100 at the drive speed, and costs 25 energy', () => {
    const s = setup();
    const r = s.fleet('helian', recon);
    const { link, i, far, here } = onEntry(s, r);
    const target = { node: far, sys: s.forces.entriesOf(far)[0] };
    const from = r.at.node;
    const spent = s.forces.energySpent.helian;
    s.forces.issue(r, { kind: 'move', target });
    s.forces.advance(s.forces.now);
    expect(r.transit?.kind).toBe('lane');
    const route = s.forces.laneRoute(i, from, here, target.sys);
    const route2 = s.forces.laneRoute(i, from, here, r.transit!.to.sys);
    expect(route2.length).toBeGreaterThan(0);
    expect(r.transit!.arrive - r.transit!.depart).toBe(Math.round((route2.length / 100 / mv.helian.driveLyPerYear.spacecraft) * Y));
    expect(route.length).toBeGreaterThan(0);
    expect(s.forces.energySpent.helian - spent).toBe(mv.helian.laneHopEnergy * link.travelFactor);
    s.forces.advance(r.transit!.arrive + 30 * Y);
    expect(r.at).toEqual(target);
  });

  it('spacecraft fly 3 times light and warships 30 (the drive table): a 1,300 ly hop is about 4.3 years or 5 months', () => {
    const s = setup();
    const f = s.fleet('helian', first);
    expect(s.forces.driveSpeed(f)).toBe(3);
    expect(1300 / 100 / s.forces.driveSpeed(f)).toBeCloseTo(4.33, 2);
    s.forces.addUnits(f, s.forces.types.idx('corvette'), 1);
    expect(s.forces.driveSpeed(f)).toBe(30);
    expect((1300 / 100 / s.forces.driveSpeed(f)) * 12).toBeCloseTo(5.2, 1);
  });

  it('fleets fly on the drawn lane: the hop between the entry connections lies on the lane', () => {
    const s = setup();
    const r = s.fleet('helian', recon);
    const { link, far } = onEntry(s, r);
    s.forces.issue(r, { kind: 'move', target: { node: far, sys: s.forces.entriesOf(far)[0] } });
    s.forces.advance(s.forces.now);
    const t = r.transit!;
    for (const p of t.path.slice(1, -1)) expect(offPath(link.path, p)).toBeLessThan(1e-6);
    for (let k = 1; k < 10; k++) {
      const pos = s.forces.positionOf(r, t.depart + ((t.arrive - t.depart) * k) / 10);
      expect(offPath(t.path, pos)).toBeLessThan(1e-6);
    }
  });

  it('lane hops leave and arrive only at entry systems', () => {
    const s = setup();
    const r = s.fleet('helian', recon);
    s.revealAll('helian');
    const lane = s.map.lanes.find((l) => l.order.includes(r.at.node))!;
    const i = lane.order.indexOf(r.at.node);
    const far = lane.order[i + 3 * (i >= 5 ? -1 : 1)];
    const res = s.forces.plan(r, r.at, { node: far, sys: 0 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    let at = r.at;
    for (const leg of res.legs) {
      if (leg.kind === 'lane') {
        expect(s.forces.entriesOf(at.node)).toContain(at.sys);
        expect(s.forces.entriesOf(leg.to.node)).toContain(leg.to.sys);
      }
      at = leg.to;
    }
    expect(res.legs.filter((l) => l.kind === 'lane')).toHaveLength(3);
  });

  it('spurs to deep space are weaker lanes: a 50x cut, so twice as long', () => {
    const s = setup();
    const f = s.fleet('helian', first);
    const i = s.map.links.findIndex((l) => l.kind === 'spur');
    const spur = s.map.links[i];
    const ea = s.forces.entriesOf(spur.a)[0], eb = s.forces.entriesOf(spur.b)[0];
    const len = s.forces.laneRoute(i, spur.a, ea, eb).length;
    expect(s.forces.laneHours(f, i, spur.a, ea, eb)).toBeCloseTo(((2 * len) / 100 / 3) * Y, 6);
  });

  it('an enemy-held front blocks everything behind it, but can itself be entered', () => {
    const s = setup();
    const r = s.fleet('helian', recon);
    const lane = s.map.lanes.find((l) => l.order.includes(r.at.node))!;
    const i = lane.order.indexOf(r.at.node);
    const step = i === 8 ? -1 : 1;
    const n1 = lane.order[i + step], n2 = lane.order[i + 2 * step];
    for (const f of s.map.fronts) s.fog.helian.set(f.id, f.id === n1 || f.id === n2 || f.id === r.at.node ? 'visible' : 'unknown');
    const front1 = s.map.fronts.find((f) => f.id === n1)!;
    front1.owner = 'rajian';
    expect(s.forces.plan(r, r.at, { node: n2, sys: 0 }).ok).toBe(false);
    expect(s.forces.plan(r, r.at, { node: n1, sys: 0 }).ok).toBe(true);
    front1.owner = 'none';
    expect(s.forces.plan(r, r.at, { node: n2, sys: 0 }).ok).toBe(true);
  });

  it('cannot route through unknown space', () => {
    const s = setup();
    const r = s.fleet('helian', recon);
    const lane = s.map.lanes.find((l) => l.order.includes(r.at.node))!;
    const i = lane.order.indexOf(r.at.node);
    const step = i === 8 ? -1 : 1;
    const n1 = lane.order[i + step], n2 = lane.order[i + 2 * step];
    for (const f of s.map.fronts) s.fog.helian.set(f.id, f.id === n2 || f.id === r.at.node ? 'visible' : 'unknown');
    expect(s.forces.plan(r, r.at, { node: n2, sys: 0 }).ok).toBe(false);
    s.fog.helian.set(n1, 'surveyed');
    expect(s.forces.plan(r, r.at, { node: n2, sys: 0 }).ok).toBe(true);
  });

  it('once warships exist, strike craft without a carrier hop one front per order', () => {
    const early = setup();
    const g = early.fleet('helian', first);
    const gl = early.map.lanes.find((l) => l.order.includes(g.at.node))!;
    const gi = gl.order.indexOf(g.at.node);
    early.revealAll('helian');
    expect(early.forces.plan(g, g.at, { node: gl.order[gi + 2 * (gi === 8 ? -1 : 1)], sys: 0 }).ok).toBe(true);

    const s = setup('forces-a', 2303);
    const f = s.fleet('helian', first);
    const lane = s.map.lanes.find((l) => l.order.includes(f.at.node))!;
    const i = lane.order.indexOf(f.at.node);
    const step = i === 8 ? -1 : 1;
    s.revealAll('helian');
    expect(s.forces.plan(f, f.at, { node: lane.order[i + 2 * step], sys: 0 }).ok).toBe(false);
    expect(s.forces.plan(f, f.at, { node: lane.order[i + step], sys: 0 }).ok).toBe(true);
  });

  it('inside a cluster Helians follow local hyperlanes (also a 100x cut) and never recalibrate', () => {
    const s = setup();
    const f = s.fleet('helian', first);
    const n = s.forces.systemsOf(f.at.node).length;
    const b = { node: f.at.node, sys: (f.at.sys + Math.floor(n / 2)) % n };
    const res = s.forces.plan(f, f.at, b);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const front = s.map.fronts.find((x) => x.id === f.at.node)!;
    const lanes = new Set(front.localLanes.map(([x, y]) => `${Math.min(x, y)},${Math.max(x, y)}`));
    let at = f.at.sys;
    for (const leg of res.legs) {
      expect(leg.kind).toBe('cruise');
      expect(lanes.has(`${Math.min(at, leg.to.sys)},${Math.max(at, leg.to.sys)}`)).toBe(true);
      at = leg.to.sys;
    }
    const total = s.forces.clusterHours(f, f.at.node, f.at.sys, b.sys);
    expect(total).toBeCloseTo((s.forces.localDistance(f.at.node, f.at.sys, b.sys) / 100 / 3) * Y, 6);
    s.forces.issue(f, { kind: 'move', target: b });
    s.forces.advance(total + res.legs.length + 1);
    expect(f.at).toEqual(b);
    expect(f.driveReadyAt).toBe(0);
  });

  it('speeds rise and recalibrations shorten with the phase', () => {
    const s = setup();
    const f = s.fleet('helian', first);
    const i = s.map.links.findIndex((x) => x.kind === 'lane');
    const l = s.map.links[i];
    const ea = s.forces.entriesOf(l.a)[0], eb = s.forces.entriesOf(l.b)[0];
    const p1 = s.forces.laneHours(f, i, l.a, ea, eb);
    const r = s.fleet('rajian', first);
    const c1 = s.forces.recalibrationHours(r);
    s.forces.phase = 4;
    expect(s.forces.laneHours(f, i, l.a, ea, eb)).toBeCloseTo(p1 / mv.phaseSpeedFactor[3], 6);
    expect(s.forces.recalibrationHours(r)).toBeCloseTo(c1 / mv.phaseSpeedFactor[3], 6);
  });
});

describe('standard orders', () => {
  it('stop drops the queue; a fleet in hyperspace finishes its hop', () => {
    const s = setup();
    const r = s.fleet('helian', recon);
    s.revealAll('helian');
    const l = s.map.links.find((x) => x.kind === 'lane' && (x.a === r.at.node || x.b === r.at.node))!;
    const far = l.a === r.at.node ? l.b : l.a;
    const next = { node: far, sys: s.forces.entriesOf(far)[0] };
    s.forces.issue(r, { kind: 'move', target: next });
    s.forces.issue(r, { kind: 'move', target: { node: next.node, sys: (next.sys + 1) % 20 } }, true);
    let guard = 0;
    while (r.transit?.kind !== 'lane' && guard++ < 100) s.forces.advance(s.forces.now + 50);
    const landing = r.transit!.to;
    s.forces.stop(r);
    s.forces.advance(r.transit!.arrive + 10 * Y);
    expect(r.at).toEqual(landing);
    expect(landing.node).toBe(next.node);
    expect(r.orders).toHaveLength(0);
  });
  it('hold stops the fleet and marks it holding', () => {
    const s = setup();
    const f = s.fleet('helian', first);
    s.forces.issue(f, { kind: 'move', target: { node: f.at.node, sys: (f.at.sys + 1) % 20 } });
    s.forces.hold(f);
    expect(f.holding).toBe(true);
    expect(f.orders).toHaveLength(0);
  });
  it('patrol runs back and forth between two places', () => {
    const s = setup();
    const f = s.fleet('helian', first);
    const a = { ...f.at }, b = { node: f.at.node, sys: (f.at.sys + 5) % 20 };
    s.forces.issue(f, { kind: 'patrol', target: b });
    const stops: number[] = [];
    for (let i = 0; i < 800; i++) {
      s.forces.advance(s.forces.now + 100);
      const here = f.at.sys; // the last system reached (a patrol turns straight around)
      if ((here === a.sys || here === b.sys) && stops[stops.length - 1] !== here) stops.push(here);
    }
    // Stops alternate between the two ends (consecutive repeats are folded), several times over.
    expect(stops.length).toBeGreaterThanOrEqual(4);
    expect(new Set(stops)).toEqual(new Set([a.sys, b.sys]));
    expect(f.orders[0].kind).toBe('patrol');
  });
  it('queued orders run in order', () => {
    const s = setup();
    const f = s.fleet('rajian', first);
    const n = s.forces.systemsOf(f.at.node).length;
    const order = [3, 7, 1].map((k) => (f.at.sys + k) % n);
    for (const sys of order) s.forces.issue(f, { kind: 'move', target: { node: f.at.node, sys } }, true);
    s.forces.advance(Y);
    const arrivals = s.forces.events.filter((e) => e.fleet === f.id && e.text.includes('arrived')).map((e) => e.text);
    expect(arrivals).toEqual(order.map((sys) => `${f.name} arrived at ${s.forces.placeName({ node: f.at.node, sys })}.`));
  });
});

describe('recon view, communications and exploration', () => {
  it('fleet sensors reveal fog: every front within the recon ship\'s 2,500 ly view is visible', () => {
    const s = setup();
    for (const side of ['rajian', 'helian'] as FactionId[]) {
      const p = s.forces.positionOf(s.fleet(side, recon));
      for (const f of s.map.fronts) if (dist(f.pos, p) <= 2500) expect(s.fog[side].get(f.id)).toBe('visible');
    }
  });
  it('a recon ship surveys its whole front on arrival; other ships explore the system they reach', () => {
    const s = setup();
    const f = s.fleet('rajian', first);
    const node = f.at.node;
    expect(s.forces.systemsOf(node).every((x) => s.forces.explored.rajian.has(x.id))).toBe(true);
    const other = s.map.fronts.find((x) => x.id !== node && dist(x.pos, s.nodePos(node)) < 2200 && s.forces.isFoldTarget('rajian', x.id))!;
    s.forces.issue(f, { kind: 'move', target: { node: other.id, sys: 2 } });
    s.forces.advance(0);
    const explored = other.systems.filter((x) => s.forces.explored.rajian.has(x.id));
    expect(explored.map((x) => x.id)).toEqual([`${other.id}.2`]);
  });
  it('a fleet is in communications within 2,200 ly of its homeworld or a recon ship', () => {
    const s = setup();
    for (const side of ['rajian', 'helian'] as FactionId[]) expect(s.forces.comms(s.fleet(side, first)).linked).toBe(true);
    // Strand a fleet far from every source.
    const r = s.fleet('rajian', recon);
    const home = s.nodePos('rajia');
    const far = s.map.fronts.find((f) => dist(f.pos, home) > 2200 && dist(f.pos, s.forces.positionOf(r)) > 2200)!;
    const lost = s.forces.createFleet('rajian', 'Lost', { node: far.id, sys: 0 });
    s.forces.addUnits(lost, s.forces.types.idx('fighter'), 2);
    expect(s.forces.comms(lost)).toEqual({ linked: false, via: null });
  });
  it('fleets inside a nebula front cannot be seen from outside it', () => {
    const s = setup();
    const neb = s.map.fronts.find((f) => f.type === 'nebula' || f.type === 'nebula_debris')!;
    const h = s.forces.createFleet('helian', 'Hidden', { node: neb.id, sys: 0 });
    s.forces.addUnits(h, s.forces.types.idx('fighter'), 3);
    const everywhere = [{ pos: neb.pos, radius: 1e6 }];
    expect(s.forces.canSee('rajian', h, everywhere)).toBe(false);
    const r = s.forces.createFleet('rajian', 'Inside', { node: neb.id, sys: 1 });
    s.forces.addUnits(r, s.forces.types.idx('fighter'), 1);
    expect(s.forces.canSee('rajian', h, everywhere)).toBe(true);
  });
  it('enemy fleets outside every sensor are unseen', () => {
    const s = setup();
    expect(s.forces.canSee('rajian', s.fleet('helian', first), [])).toBe(false);
  });
});
