import { describe, expect, it } from 'vitest';
import { ASTROVALENT_DATA, BALANCE_DATA, CALENDAR_DATA, COMBAT_DATA, DOCTRINE_DATA, ECONOMY_DATA, MAP_DATA, MORALE_DATA, TECH_DATA, UNITS_DATA } from '../src/data/load';
import { Calendar } from '../src/sim/calendar';
import { initialFog } from '../src/sim/fog';
import { Forces, type Fleet, type Place } from '../src/sim/forces';
import { generateMap } from '../src/sim/mapgen';
import { Economy } from '../src/sim/economy';
import { Frontier } from '../src/sim/frontier';
import { Research } from '../src/sim/research';
import { Morale } from '../src/sim/morale';
import { Autonomy } from '../src/sim/autonomy';
import { Battle } from '../src/sim/battle';
import type { FactionId } from '../src/data/types';

const CAL = new Calendar(CALENDAR_DATA);
const Y = CAL.hoursPerYear;
const C = CAL.solsPerCycle * CAL.hoursPerSol;
const SOL = CAL.hoursPerSol;
const STD = CALENDAR_DATA.lengths.find((l) => l.id === 'standard')!;
const D = DOCTRINE_DATA;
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
  const mo = new Morale(eco, forces, fr, rs, MORALE_DATA);
  const au = new Autonomy(forces, eco, rs, D);
  return { map, forces, eco, fr, rs, mo, au };
}
type S = ReturnType<typeof setup>;
const idx = (s: S, id: string) => s.forces.types.idx(id);
function fleetAt(s: S, side: FactionId, place: Place, units: Record<string, number>, name = 'Test'): Fleet {
  const f = s.forces.createFleet(side, name, place);
  for (const [id, n] of Object.entries(units)) s.forces.addUnits(f, idx(s, id), n);
  return f;
}
/** Everything a running game steps, in order. */
function run(s: S, hours: number, slice = 6) {
  const end = s.forces.now + hours;
  while (s.forces.now < end - 1e-9) {
    const t = Math.min(end, s.forces.now + slice);
    s.forces.advance(t);
    s.eco.advance(t);
    s.fr.advance(t);
    s.rs.advance(t);
    s.mo.advance(t);
    s.au.advance(t);
  }
}
/** A quiet front with systems to spare, away from both homeworlds' start fleets. */
const quiet = (s: S) => s.map.fronts.find((f) => f.owner === 'none' && f.systems.length >= 20)!;
let bid = 7000;
/** An unclaimed front this fleet can reach (every front surveyed, so Rajian folds may land there). */
function reachable(s: S, f: Fleet) {
  for (const x of s.map.fronts) s.forces.surveyed[f.side].add(x.id);
  return s.map.fronts.find((x) => x.owner !== f.side && s.forces.plan(f, f.at, { node: x.id, sys: 0 }).ok)!;
}
function battle(s: S, a: Fleet, h: Fleet, at: Place): Battle {
  const b = new Battle(bid++, s.forces, at.node, at.sys, s.forces.now);
  s.forces.battles.push(b);
  const join = (s.forces as unknown as { joinBattle(b: Battle, f: Fleet, arriving: boolean): void }).joinBattle.bind(s.forces);
  join(b, a, false);
  join(b, h, true);
  return b;
}

describe('fleet plans (spec: each fleet carries designs, composition, formation, doctrine, strategy)', () => {
  it('new fleets start on auto with the defensive doctrine, a line, and no goals', () => {
    const s = setup();
    const p = s.au.plan(s.forces.fleets[0]);
    expect(p.auto).toBe(true);
    expect(p.doctrine).toBe('defensive');
    expect(p.formation).toBe('line');
    expect(p.goals).toEqual([]);
  });

  it('has the five doctrines of the spec, each with its stance', () => {
    expect(D.doctrines.list).toEqual(['aggressive', 'defensive', 'raiding', 'siege', 'screening']);
    const s = setup();
    const f = s.forces.fleets[0];
    s.au.setDoctrine(f, 'aggressive');
    expect(f.stance).toBe('aggressive');
    s.au.setDoctrine(f, 'screening');
    expect(f.stance).toBe('defensive');
  });

  it('the commander can take over any fleet and hand it back', () => {
    const s = setup();
    const f = s.forces.fleets[0];
    expect(s.au.takeOver(f)).toBe(true);
    expect(s.au.plan(f).auto).toBe(false);
    expect(s.au.takeOver(f)).toBe(false);
    s.au.handBack(f);
    expect(s.au.plan(f).auto).toBe(true);
  });

  it('doctrines weigh targets: raiders go for unarmed ships and carriers, screens for strike craft', () => {
    const s = setup();
    const f = s.forces.fleets[0];
    s.au.setDoctrine(f, 'raiding');
    expect(s.au.targetWeight(f.id, idx(s, 'recon'))).toBe(9); // recon 3 × unarmed 3
    expect(s.au.targetWeight(f.id, idx(s, 'carrier'))).toBe(2);
    expect(s.au.targetWeight(f.id, idx(s, 'cruiser'))).toBe(1);
    s.au.setDoctrine(f, 'screening');
    expect(s.au.targetWeight(f.id, idx(s, 'bomber'))).toBe(6); // bomber 3 × spacecraft 2
    expect(s.au.targetWeight(f.id, idx(s, 'fighter'))).toBe(2);
  });

  it('a fit trades 10% of one battle stat for another; recon ships take none', () => {
    const s = setup();
    const f = s.forces.fleets.find((x) => x.side === 'rajian')!;
    const t = idx(s, 'fighter');
    const before = s.forces.squadEdge(f.id, t);
    s.au.setDesign(f, t, { fit: 'assault' });
    const after = s.forces.squadEdge(f.id, t);
    expect(after.attack / before.attack).toBeCloseTo(1.1);
    expect(s.forces.squadRange(f.id, t)).toBeCloseTo(0.9);
    s.au.setDesign(f, t, { fit: 'armored' });
    expect(s.forces.squadEdge(f.id, t).defense / before.defense).toBeCloseTo(1.1);
    expect(s.forces.squadEdge(f.id, t).speed / before.speed).toBeCloseTo(0.9);
    s.au.setDesign(f, idx(s, 'recon'), { fit: 'fast' });
    expect(s.au.plan(f).designs.get(idx(s, 'recon'))!.fit).toBe('standard');
    s.au.setDesign(f, t, { version: 9 });
    expect(s.au.plan(f).designs.get(t)!.version).toBe(UNITS_DATA.versions);
  });
});

describe('groups and fleets (spec: hand-made groups; roles)', () => {
  it('forming a group takes loose ships of a type; disbanding returns them', () => {
    const s = setup();
    const f = fleetAt(s, 'rajian', { node: quiet(s).id, sys: 0 }, { corvette: 10, fighter: 20 });
    const g = s.au.formGroup(f, idx(s, 'corvette'), 4);
    expect(g).toBeGreaterThan(0);
    expect(f.groups.get(g)!.get(idx(s, 'corvette'))).toBe(4);
    expect(s.forces.looseOf(f, idx(s, 'corvette'))).toBe(6);
    expect(s.au.groupPlan(f, g).role).toBe('advance');
    expect(s.au.standingOf(f, g)).toBe('advance');
    s.au.groupPlan(f, g).orders = 'escort';
    expect(s.au.standingOf(f, g)).toBe('escort');
    s.au.disband(f, g);
    expect(f.groups.size).toBe(0);
    expect(s.forces.looseOf(f, idx(s, 'corvette'))).toBe(10);
  });

  it('a group can leave as a fleet of its own, keeping its crews and morale, under a new commander', () => {
    const s = setup();
    const f = fleetAt(s, 'rajian', { node: quiet(s).id, sys: 0 }, { corvette: 10 });
    s.mo.state(f).morale = 0.9;
    s.mo.state(f).grade = 2;
    const g = s.au.formGroup(f, idx(s, 'corvette'), 4);
    const nf = s.forces.detach(f, g, 'Detached')!;
    expect(s.forces.size(nf)).toBe(4);
    expect(s.forces.size(f)).toBe(6);
    expect(s.mo.state(nf).morale).toBe(0.9);
    expect(s.mo.state(nf).grade).toBe(2);
    expect(s.mo.state(nf).commander!.rank).toBe(0);
  });

  it('two fleets in one system can join: crews and morale pool by size, groups are renumbered', () => {
    const s = setup();
    const place = { node: quiet(s).id, sys: 0 };
    const a = fleetAt(s, 'rajian', place, { corvette: 6 });
    const b = fleetAt(s, 'rajian', place, { corvette: 2 });
    s.mo.state(a).morale = 0.8;
    s.mo.state(b).morale = 0.4;
    s.au.formGroup(a, idx(s, 'corvette'), 2);
    const gb = s.au.formGroup(b, idx(s, 'corvette'), 2, 'Hunters');
    expect(gb).toBe(1);
    expect(s.forces.merge(a, b).ok).toBe(true);
    expect(s.forces.size(a)).toBe(8);
    expect(s.forces.fleet(b.id)).toBeUndefined();
    expect(s.mo.state(a).morale).toBeCloseTo(0.7);
    expect([...a.groups.keys()]).toEqual([1, 2]);
    expect(s.au.plan(a).groups.get(2)!.name).toBe('Hunters');
    const far = fleetAt(s, 'rajian', { node: quiet(s).id, sys: 1 }, { corvette: 1 });
    expect(s.forces.merge(a, far).ok).toBe(false);
  });
});

describe('plays and the playbook (spec: drawn plays; playbook)', () => {
  it('saves at most six plays; legs are kept between 10,000 and 500,000 km', () => {
    const s = setup();
    const f = fleetAt(s, 'rajian', { node: quiet(s).id, sys: 0 }, { corvette: 8 });
    const g = s.au.formGroup(f, idx(s, 'corvette'), 4);
    const r = s.au.addPlay(f, 'Long', [{ group: g, legs: [{ turn: 0, km: 9e6 }, { turn: -400, km: 10 }], regroup: true }]);
    expect(r.ok).toBe(true);
    const play = s.au.plan(f).plays[0];
    expect(play.routes[0].legs).toEqual([{ turn: 0, km: 500000 }, { turn: -180, km: 10000 }]);
    for (let i = 1; i < D.space.maxPlays; i++) expect(s.au.addPlay(f, `P${i}`, [{ group: g, legs: [{ turn: 0, km: 50000 }], regroup: false }]).ok).toBe(true);
    expect(s.au.addPlay(f, 'One too many', [{ group: g, legs: [{ turn: 0, km: 50000 }], regroup: false }]).ok).toBe(false);
  });

  it('an auto fleet runs the first play whose condition holds as it enters a battle', () => {
    const s = setup();
    const place = { node: quiet(s).id, sys: 0 };
    const a = fleetAt(s, 'rajian', place, { corvette: 4 });
    const g = s.au.formGroup(a, idx(s, 'corvette'), 4);
    const ok = s.au.addPlay(a, 'Fall back', [{ group: g, legs: [{ turn: 180, km: 60000 }], regroup: false }]);
    const push = s.au.addPlay(a, 'Push', [{ group: g, legs: [{ turn: 0, km: 60000 }], regroup: false }]);
    s.au.setPlaybook(a, [{ play: push.id!, when: 'outnumbering' }, { play: ok.id!, when: 'outnumbered' }]);
    const h = fleetAt(s, 'helian', place, { cruiser: 3 });
    const b = battle(s, a, h, place);
    b.advance(COMBAT_DATA.cadence.stepHours);
    expect(b.fleets.get(a.id)!.play).toBe('Fall back');
    expect(s.au.events.some((e) => e.text.includes('runs Fall back'))).toBe(true);
  });

  it('outnumbered means the enemy is at least 1.25 times as strong', () => {
    expect(D.playbook.outnumberedRatio).toBe(1.25);
    const s = setup();
    const place = { node: quiet(s).id, sys: 0 };
    const a = fleetAt(s, 'rajian', place, { corvette: 5 });
    const h = fleetAt(s, 'helian', place, { corvette: 4 });
    const b = battle(s, a, h, place);
    expect(s.au.holds(b, a, 'outnumbering', false)).toBe(true); // 5 against 4 is exactly 1.25
    expect(s.au.holds(b, a, 'outnumbered', false)).toBe(false);
    expect(s.au.holds(b, h, 'outnumbered', true)).toBe(true);
    expect(s.au.holds(b, h, 'attacking', true)).toBe(true);
    expect(s.au.holds(b, a, 'defending', false)).toBe(true);
  });

  it('a saved play can be called with one order in a battle the commander fights', () => {
    const s = setup();
    const place = { node: quiet(s).id, sys: 0 };
    const a = fleetAt(s, 'rajian', place, { frigate: 3 });
    const g = s.au.formGroup(a, idx(s, 'frigate'), 3);
    const p = s.au.addPlay(a, 'Hook left', [{ group: g, legs: [{ turn: -90, km: 40000 }], regroup: true }]);
    expect(s.au.runPlay(a, p.id!).ok).toBe(false); // not in battle
    const b = battle(s, a, fleetAt(s, 'helian', place, { fighter: 2 }), place);
    b.manual = true;
    b.manualSide = 'rajian';
    expect(s.au.runPlay(a, p.id!).ok).toBe(true);
    expect(b.squads.find((q) => q.fleet === a.id)!.path.length).toBe(1);
  });
});

describe('retreat (spec: strategy says when to retreat)', () => {
  it('an auto fleet breaks off when the doctrine’s odds are against it; one fought by hand does not', () => {
    const go = (manual: boolean) => {
      const s = setup();
      const place = { node: quiet(s).id, sys: 0 };
      const a = fleetAt(s, 'rajian', place, { corvette: 2 });
      const h = fleetAt(s, 'helian', place, { cruiser: 4 });
      const b = battle(s, a, h, place);
      if (manual) (b.manual = true), (b.manualSide = 'rajian');
      b.advance(COMBAT_DATA.cadence.stepHours);
      return { s, a };
    };
    const auto = go(false);
    expect(auto.a.stance).toBe('evade');
    expect(auto.s.au.events.some((e) => e.text.includes('breaks off'))).toBe(true);
    expect(go(true).a.stance).not.toBe('evade');
  });

  it('retreat thresholds by doctrine: raiders leave early, aggressive fleets fight on', () => {
    expect(D.doctrines.raiding.retreatLoss).toBeLessThan(D.doctrines.defensive.retreatLoss);
    expect(D.doctrines.aggressive.retreatLoss).toBe(0.75);
    expect(D.doctrines.defensive.retreatLoss).toBe(0.6);
    expect(D.doctrines.defensive.retreatOdds).toBe(3);
  });
});

describe('goals (spec: the fronts to take or hold)', () => {
  it('reviews once a sol', () => {
    expect(D.auto.reviewHours).toBe(SOL);
  });

  it('a take goal sends the fleet to the front by its doctrine, and moves on once the front is claimed', () => {
    const s = setup();
    const f = s.forces.fleets.find((x) => x.side === 'rajian' && x.name !== 'Recon')!;
    const target = reachable(s, f);
    s.au.setDoctrine(f, 'aggressive');
    s.au.addGoal(f, { kind: 'take', node: target.id });
    s.au.addGoal(f, { kind: 'hold', node: f.at.node });
    s.au.review(f);
    expect(f.orders[0]?.kind).toBe('attackMove');
    expect(f.orders[0]?.target.node).toBe(target.id);
    target.owner = 'rajian';
    s.au.review(f);
    expect(s.au.plan(f).goalIndex).toBe(1);
  });

  it('a defensive fleet moves to its goal without attack-moving; a hold goal keeps it there', () => {
    const s = setup();
    const f = s.forces.fleets.find((x) => x.side === 'rajian' && x.name !== 'Recon')!;
    const target = reachable(s, f);
    s.au.addGoal(f, { kind: 'hold', node: target.id });
    s.au.review(f);
    expect(f.orders[0]?.kind).toBe('move');
  });

  it('a patrol goal walks the beat between two fronts', () => {
    const s = setup();
    const f = s.forces.fleets.find((x) => x.side === 'rajian' && x.name !== 'Recon')!;
    const here = f.at.node;
    const other = s.map.fronts.find((x) => x.id !== here && x.owner === 'rajian' && s.forces.plan(f, f.at, { node: x.id, sys: 0 }).ok)!;
    expect(s.au.addGoal(f, { kind: 'patrol', node: here }).ok).toBe(false);
    s.au.addGoal(f, { kind: 'patrol', node: here, to: other.id });
    s.au.review(f);
    expect(f.orders[0]?.kind).toBe('patrol');
  });

  it('a raid goes to the front, stays 450 hours, then comes home', () => {
    expect(D.doctrines.raiding.raidReturnHours).toBe(450);
    const s = setup();
    const f = s.forces.fleets.find((x) => x.side === 'helian' && x.name !== 'Recon')!;
    s.au.setDoctrine(f, 'raiding');
    const node = f.at.node;
    s.au.addGoal(f, { kind: 'raid', node });
    s.au.review(f);
    expect(s.au.plan(f).raidArrived).toBe(s.forces.now);
    run(s, 300);
    expect(f.orders.length).toBe(0);
    run(s, 300);
    const base = s.au.baseFor(f);
    expect(f.orders[0]?.target).toEqual(base);
  });

  it('a direct order takes the fleet out of auto, so its goals stop', () => {
    const s = setup();
    const f = s.forces.fleets.find((x) => x.side === 'rajian' && x.name !== 'Recon')!;
    const target = reachable(s, f);
    s.au.addGoal(f, { kind: 'hold', node: target.id });
    s.au.takeOver(f);
    run(s, SOL * 2);
    expect(f.orders.length).toBe(0);
  });
});

describe('composition and reinforcement (spec: the fleet reinforces toward it at the nearest shipyard)', () => {
  it('below 75% of its composition an auto fleet orders the missing ships at the nearest yard, and they join it', () => {
    expect(D.auto.reinforceBelow).toBe(0.75);
    const s = setup();
    const homeS = s.eco.of('rajian').find((x) => x.prime)!;
    const place = { node: homeS.node, sys: homeS.sys };
    const f = fleetAt(s, 'rajian', place, { fighter: 2 }, 'Wing');
    s.au.setComposition(f, idx(s, 'fighter'), 6);
    expect(s.au.strengthShare(f)).toBeCloseTo(2 / 6);
    s.eco.stocks.rajian.materials = 1e15;
    s.eco.stocks.rajian.capital = 1e15;
    s.eco.stocks.rajian.energy = 1e15;
    s.au.review(f);
    expect(s.au.events.some((e) => e.text.includes('orders reinforcements'))).toBe(true);
    expect(homeS.production.some((q) => q.forFleet === f.id && q.count === 4)).toBe(true);
    expect(s.au.missing(f).size).toBe(0); // already on order: not ordered twice
    run(s, Y / 2, 30);
    expect(f.counts[idx(s, 'fighter')]).toBe(6);
    expect(s.au.events.some((e) => e.text.includes('reinforcements join Wing'))).toBe(true);
  });

  it('when no yard can build or pay for them, it posts a request, at most once in 4,500 hours', () => {
    const s = setup();
    const f = s.forces.fleets.find((x) => x.side === 'rajian' && x.name !== 'Recon')!;
    s.au.setComposition(f, idx(s, 'dreadnought'), 10);
    s.au.review(f);
    const n = () => s.au.events.filter((e) => e.text.includes('requests reinforcement')).length;
    expect(n()).toBe(1);
    s.au.plan(f).lastReinforce = -Infinity;
    s.au.review(f);
    expect(n()).toBe(1);
  });

  it('design versions above what the empire fields are posted as upgrade requests', () => {
    const s = setup();
    const f = s.forces.fleets.find((x) => x.side === 'rajian' && x.counts[idx(s, 'fighter')] > 0)!;
    s.au.setDesign(f, idx(s, 'fighter'), { version: 3 });
    s.au.review(f);
    expect(s.au.events.some((e) => e.text.includes('requests upgrades: Fighter V3'))).toBe(true);
  });
});

describe('reports (spec: automated fleets post wins, losses and requests for reinforcement)', () => {
  it('an auto fleet reports the battle’s result with its losses', () => {
    const s = setup();
    const place = { node: quiet(s).id, sys: 0 };
    const a = fleetAt(s, 'rajian', place, { cruiser: 3 }, 'Anvil');
    const h = fleetAt(s, 'helian', place, { fighter: 3 }, 'Gnats');
    s.au.setDoctrine(a, 'aggressive');
    s.au.setDoctrine(h, 'aggressive');
    s.au.plan(h).auto = false;
    const b = battle(s, a, h, place);
    let guard = 0;
    while (!b.outcome && guard++ < 2000) b.advance(1);
    expect(b.outcome!.winner).toBe('rajian');
    expect(s.au.events.some((e) => e.side === 'rajian' && e.text.startsWith('Anvil reports victory'))).toBe(true);
    // A fleet under manual command makes no report.
    expect(s.au.events.some((e) => e.side === 'helian' && e.text.includes('reports'))).toBe(false);
  });
});
