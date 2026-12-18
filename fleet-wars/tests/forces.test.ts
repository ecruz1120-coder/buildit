import { describe, expect, it } from 'vitest';
import { BALANCE_DATA, CALENDAR_DATA, MAP_DATA, UNITS_DATA } from '../src/data/load';
import { Calendar } from '../src/sim/calendar';
import { initialFog, updateFog } from '../src/sim/fog';
import { Forces, type Fleet } from '../src/sim/forces';
import { generateMap } from '../src/sim/mapgen';
import type { FactionId } from '../src/data/types';
import { dist } from '../src/sim/vec';
import { nearestSystem } from '../src/sim/clusters';

const Y = new Calendar(CALENDAR_DATA).hoursPerYear;
const mv = BALANCE_DATA.movement;

function setup(seed = 'forces-a', startYear = 2210) {
  const map = generateMap(seed, MAP_DATA);
  const fog = initialFog(map, MAP_DATA);
  const forces = new Forces(map, MAP_DATA, UNITS_DATA, BALANCE_DATA, Y, fog, startYear);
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
    s.map.fronts.find((x) => x.id !== f.at.node && dist(x.pos, s.nodePos(f.at.node)) <= mv.rajian.jumpRangeLy && s.forces.isFoldTarget('rajian', x.id) && s.fog.rajian.get(x.id) !== 'unknown')!;

  it('is instant, then recalibrates for 10 years and costs 500 energy', () => {
    const s = setup();
    const r = s.fleet('rajian', recon);
    const target = neighbour(s, r);
    expect(target).toBeTruthy();
    expect(s.forces.issue(r, { kind: 'move', target: { node: target.id, sys: 0 } })).toEqual({ ok: true });
    s.forces.advance(s.forces.now);
    expect(r.at).toEqual({ node: target.id, sys: 0 });
    expect(r.transit).toBeNull();
    expect(r.driveReadyAt).toBe(10 * Y);
    expect(s.forces.energySpent.rajian).toBe(mv.rajian.foldEnergy);
    expect(s.forces.recalibrating(r)).toBe(true);
  });

  it('cannot jump again while recalibrating', () => {
    const s = setup();
    const r = s.fleet('rajian', recon);
    const home = { ...r.at };
    const target = neighbour(s, r);
    s.forces.issue(r, { kind: 'move', target: { node: target.id, sys: 0 } });
    s.forces.issue(r, { kind: 'move', target: home }, true);
    s.forces.advance(10 * Y - 1);
    expect(r.at.node).toBe(target.id);
    s.forces.advance(10 * Y);
    expect(r.at).toEqual(home);
    expect(s.forces.energySpent.rajian).toBe(2 * mv.rajian.foldEnergy);
  });

  it('jumps between systems of a cluster instantly, with a half-year recalibration and 20 energy', () => {
    const s = setup();
    const f = s.fleet('rajian', first);
    const sys = (f.at.sys + 3) % s.forces.systemsOf(f.at.node).length;
    s.forces.issue(f, { kind: 'move', target: { node: f.at.node, sys } });
    s.forces.advance(0);
    expect(f.at.sys).toBe(sys);
    expect(f.driveReadyAt).toBe(0.5 * Y);
    expect(s.forces.energySpent.rajian).toBe(mv.rajian.clusterJumpEnergy);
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
      expect(dist(from, s.nodePos(leg.to.node))).toBeLessThanOrEqual(mv.rajian.jumpRangeLy);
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
    const far = s.map.fronts.find((x) => dist(x.pos, s.nodePos(f.at.node)) > 2 * mv.rajian.jumpRangeLy)!;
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
    const far = s.map.fronts.find((x) => dist(x.pos, s.nodePos(f.at.node)) > 2 * mv.rajian.jumpRangeLy)!;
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
  /** A lane link leaving the fleet's front, with the fleet moved onto that lane's terminus. */
  function onTerminus(s: ReturnType<typeof setup>, f: Fleet) {
    const i = s.map.links.findIndex((l) => l.kind === 'lane' && (l.a === f.at.node || l.b === f.at.node));
    const l = s.map.links[i];
    const here = l.a === f.at.node ? l.aSystem : l.bSystem;
    const next = l.a === f.at.node ? { node: l.b, sys: l.bSystem } : { node: l.a, sys: l.aSystem };
    s.forces.issue(f, { kind: 'move', target: { node: f.at.node, sys: here } });
    s.forces.advance(s.forces.now + Y);
    expect(f.at.sys).toBe(here);
    s.fog.helian.set(next.node, 'visible');
    return { link: l, next };
  }

  it('a lane hop takes its length at 260 ly a year (about 5 years for 1,300 ly) and costs 25 energy', () => {
    const s = setup();
    const r = s.fleet('helian', recon);
    const { link, next } = onTerminus(s, r);
    const spent = s.forces.energySpent.helian;
    const t0 = s.forces.now;
    s.forces.issue(r, { kind: 'move', target: next });
    s.forces.advance(t0);
    const d = dist(s.forces.placePos(r.at), s.forces.placePos(next));
    expect(r.transit?.kind).toBe('lane');
    expect(r.transit!.arrive - r.transit!.depart).toBe(Math.round((d / mv.helian.laneLyPerYear) * Y));
    expect(s.forces.energySpent.helian - spent).toBe(mv.helian.laneHopEnergy * link.travelFactor);
    s.forces.advance(r.transit!.arrive);
    expect(r.at).toEqual(next);
  });

  it('spurs to deep space take twice as long', () => {
    const s = setup();
    const spur = s.map.links.find((l) => l.kind === 'spur')!;
    const d = dist(s.forces.systemsOf(spur.a)[spur.aSystem].pos, s.forces.systemsOf(spur.b)[spur.bSystem].pos);
    expect(s.forces.laneHours(spur, spur.aSystem, spur.bSystem, spur.a, spur.b)).toBeCloseTo((2 * d * Y) / mv.helian.laneLyPerYear, 6);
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

  it('inside a cluster Helians cruise at 1,000 ly a year and never recalibrate', () => {
    const s = setup();
    const f = s.fleet('helian', first);
    const n = s.forces.systemsOf(f.at.node).length;
    const a = { node: f.at.node, sys: (f.at.sys + 1) % n }, b = { node: f.at.node, sys: (f.at.sys + 2) % n };
    const start = s.forces.placePos(f.at);
    s.forces.issue(f, { kind: 'move', target: a });
    s.forces.issue(f, { kind: 'move', target: b }, true);
    const t1 = Math.max(1, Math.round((dist(start, s.forces.placePos(a)) / mv.helian.clusterLyPerYear) * Y));
    const t2 = Math.max(1, Math.round((dist(s.forces.placePos(a), s.forces.placePos(b)) / mv.helian.clusterLyPerYear) * Y));
    s.forces.advance(t1 + t2 - 1);
    expect(f.at).not.toEqual(b);
    s.forces.advance(t1 + t2);
    expect(f.at).toEqual(b);
    expect(f.driveReadyAt).toBe(0);
  });
});

describe('Helians move faster (designer rule)', () => {
  it('inside a cluster: any Helian cruise is no longer than one Rajian jump recalibration', () => {
    const s = setup();
    let worst = 0;
    for (const f of s.map.fronts)
      for (const a of f.systems) for (const b of f.systems) worst = Math.max(worst, s.forces.cruiseHours(a.pos, b.pos));
    expect(worst).toBeLessThanOrEqual(s.forces.jumpCooldownHours());
  });
  it('between fronts: a typical lane hop is shorter than a fold recalibration', () => {
    const s = setup();
    const hops = s.map.links.filter((l) => l.kind === 'lane').map((l) => s.forces.laneHours(l, l.aSystem, l.bSystem, l.a, l.b)).sort((a, b) => a - b);
    expect(hops[Math.floor(hops.length / 2)]).toBeLessThan(s.forces.foldCooldownHours());
  });
  it('speeds rise and cooldowns fall with the phase', () => {
    const s = setup();
    const l = s.map.links.find((x) => x.kind === 'lane')!;
    const p1 = s.forces.laneHours(l, l.aSystem, l.bSystem, l.a, l.b);
    const c1 = s.forces.foldCooldownHours();
    s.forces.phase = 4;
    expect(s.forces.laneHours(l, l.aSystem, l.bSystem, l.a, l.b)).toBeCloseTo(p1 / mv.phaseSpeedFactor[3], 6);
    expect(s.forces.foldCooldownHours()).toBeCloseTo(c1 / mv.phaseSpeedFactor[3], 6);
    expect(s.forces.laneHours(l, l.aSystem, l.bSystem, l.a, l.b) / Y).toBeLessThan(1);
  });
});

describe('standard orders', () => {
  it('stop drops the queue; a fleet in hyperspace finishes its hop', () => {
    const s = setup();
    const r = s.fleet('helian', recon);
    s.revealAll('helian');
    const l = s.map.links.find((x) => x.kind === 'lane' && (x.a === r.at.node || x.b === r.at.node))!;
    const next = l.a === r.at.node ? { node: l.b, sys: l.bSystem } : { node: l.a, sys: l.aSystem };
    s.forces.issue(r, { kind: 'move', target: next });
    s.forces.issue(r, { kind: 'move', target: { node: next.node, sys: (next.sys + 1) % 20 } }, true);
    let guard = 0;
    while (r.transit?.kind !== 'lane' && guard++ < 100) s.forces.advance(s.forces.now + 50);
    s.forces.stop(r);
    s.forces.advance(r.transit!.arrive + 10 * Y);
    expect(r.at).toEqual(next);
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
    const seen = new Set<number>();
    for (let i = 0; i < 400; i++) {
      s.forces.advance(s.forces.now + 30);
      if (f.transit) seen.add(f.transit.to.sys);
    }
    expect(seen).toEqual(new Set([a.sys, b.sys]));
    expect(f.orders[0].kind).toBe('patrol');
  });
  it('queued orders run in order', () => {
    const s = setup();
    const f = s.fleet('rajian', first);
    const n = s.forces.systemsOf(f.at.node).length;
    const order = [3, 7, 1].map((k) => (f.at.sys + k) % n);
    for (const sys of order) s.forces.issue(f, { kind: 'move', target: { node: f.at.node, sys } }, true);
    const visits: number[] = [];
    for (let i = 0; i < 4; i++) {
      s.forces.advance(i * 0.5 * Y);
      if (visits[visits.length - 1] !== f.at.sys) visits.push(f.at.sys);
    }
    expect(visits).toEqual(order);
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
