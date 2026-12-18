import { describe, expect, it } from 'vitest';
import { ACTS_DATA, ASTROVALENT_DATA, BALANCE_DATA, CALENDAR_DATA, COMBAT_DATA, ECONOMY_DATA, MAP_DATA, MORALE_DATA, TECH_DATA, UNITS_DATA } from '../src/data/load';
import { Calendar } from '../src/sim/calendar';
import { initialFog } from '../src/sim/fog';
import { Forces } from '../src/sim/forces';
import { generateMap } from '../src/sim/mapgen';
import { Economy } from '../src/sim/economy';
import { Frontier } from '../src/sim/frontier';
import { Research } from '../src/sim/research';
import { Morale } from '../src/sim/morale';
import { Campaign } from '../src/sim/campaign';
import { dist } from '../src/sim/vec';
import type { FactionId } from '../src/data/types';

const CAL = new Calendar(CALENDAR_DATA);
const Y = CAL.hoursPerYear;
const C = CAL.solsPerCycle * CAL.hoursPerSol;
const SOL = CAL.hoursPerSol;
const STD = CALENDAR_DATA.lengths.find((l) => l.id === 'standard')!;
const D = ACTS_DATA;
const START = CALENDAR_DATA.campaignStartYear;

function setup(player: FactionId = 'rajian', seed = 'front-a') {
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
  const camp = new Campaign(eco, forces, rs, mo, fr, D, player);
  return { map, forces, eco, fr, rs, mo, camp, player };
}
type S = ReturnType<typeof setup>;
const hoursOf = (year: number) => (year - START) * Y;
/** Move the clock (no fleets or economy are stepped) and let the campaign look. */
function at(s: S, year: number, extraHours = 0) {
  const h = hoursOf(year) + extraHours;
  s.forces.now = h;
  s.eco.now = h;
  s.camp.advance(h);
}
/** Clear the anchors so a jump in time does not spawn their fleets. */
const quiet = (s: S) => s.camp.anchors.forEach((a) => ((a.fired = true), (a.winner = null)));
const fakeBattle = (s: S, id: number, winner: FactionId | null, losses: Partial<Record<FactionId, number>>) => {
  const fleets = new Map([
    [1, { side: 'rajian' }],
    [2, { side: 'helian' }],
  ]);
  s.forces.finished.push({ battle: { id, outcome: { winner }, fleets, losses } as never, endedAt: s.forces.now });
};

describe('acts (spec: Campaign)', () => {
  it('the acts run in order with 3 to 5 objectives each, the pre-war first', () => {
    expect(D.acts[0].untilContact).toBe(true);
    for (const a of D.acts) {
      expect(a.objectives.length).toBeGreaterThanOrEqual(3);
      expect(a.objectives.length).toBeLessThanOrEqual(5);
    }
    for (let i = 1; i < D.acts.length; i++) expect(D.acts[i].start).toBe(D.acts[i - 1].end);
    const firstOf = (p: number) => D.acts.find((a) => a.phase === p)!.start;
    expect([firstOf(2), firstOf(3), firstOf(4), firstOf(5)]).toEqual([2303, 2453, 2650, 2920]);
    expect(D.acts.at(-1)!.end).toBe(D.ending.year);
  });

  it('the act sets the tech phase and the story year', () => {
    const s = setup();
    expect(s.eco.phase()).toBe(0);
    s.camp.goTo('P2A2');
    expect(s.eco.phase()).toBe(2);
    expect(s.eco.storyYear()).toBe(2383);
    expect(s.eco.year()).toBe(START);
  });

  it('an act ends at its last year', () => {
    const s = setup();
    quiet(s);
    s.camp.goTo('P1A1');
    at(s, 2261);
    expect(s.camp.act.id).toBe('P1A1');
    at(s, 2262);
    expect(s.camp.act.id).toBe('P1A2');
  });

  it('advancing early needs every objective done, and never leaves the pre-war', () => {
    const s = setup();
    expect(s.camp.advanceBlock()).toMatch(/first contact/);
    s.camp.goTo('P1A2');
    expect(s.camp.advanceBlock()).toMatch(/3 objectives still to do/);
    for (let i = 0; i < 3; i++) s.camp.done.set(`P1A2:${i}`, new Set(['rajian']));
    expect(s.camp.advanceBlock()).toBeNull();
    expect(s.camp.advanceAct()).toBe(true);
    expect(s.camp.act.id).toBe('P1A3');
    expect(s.eco.storyYear()).toBe(2276);
  });

  it('the story gates open with their acts (gravitic break in P2A3, first cloak in P2A4)', () => {
    const s = setup();
    s.camp.goTo('P2A2');
    expect(s.rs.gateOpen('gravitic_break')).toBe(false);
    s.camp.goTo('P2A3');
    expect(s.rs.gateOpen('gravitic_break')).toBe(true);
    expect(s.rs.gateOpen('first_cloak')).toBe(false);
    s.camp.goTo('P2A4');
    expect(s.rs.gateOpen('first_cloak')).toBe(true);
  });

  it(`each objective pays ${D.objectiveReward.experience} experience and ${D.objectiveReward.reputation} reputation, to either side, once`, () => {
    const s = setup();
    const ships = D.acts[0].objectives.findIndex((o) => o.kind === 'ships');
    const n = D.acts[0].objectives[ships].n!;
    const f = s.forces.fleets.find((x) => x.side === 'helian')!;
    s.forces.addUnits(f, s.forces.types.idx('fighter'), n);
    const xp = s.rs.sides.helian.xp, rep = s.rs.sides.helian.reputation;
    const before = [...s.camp.done.values()].filter((x) => x.has('helian')).length;
    at(s, START);
    const got = [...s.camp.done.values()].filter((x) => x.has('helian')).length - before;
    expect(s.camp.done.get(`prewar:${ships}`)!.has('helian')).toBe(true);
    expect(s.rs.sides.helian.xp - xp).toBe(got * D.objectiveReward.experience);
    expect(s.rs.sides.helian.reputation - rep).toBe(got * D.objectiveReward.reputation);
    at(s, START, SOL * 2);
    expect(s.rs.sides.helian.xp - xp).toBe(got * D.objectiveReward.experience);
  });
});

describe('first contact (spec: Campaign → pre-war)', () => {
  it(`comes when forces meet, but not before ${D.firstContact.earliestYearsIn} years in`, () => {
    const s = setup();
    s.camp.met = true;
    at(s, START + D.firstContact.earliestYearsIn - 1);
    expect(s.camp.contactAt).toBeNull();
    expect(s.camp.act.id).toBe('prewar');
    at(s, START + D.firstContact.earliestYearsIn);
    expect(s.camp.contactAt).not.toBeNull();
    expect(s.camp.act.id).toBe('P1A1');
  });

  it(`is forced by the loss of the Valor in ${D.firstContact.forcedYear}, fought at the Hollow Reach midpoint key`, () => {
    const s = setup();
    at(s, D.firstContact.forcedYear - 1);
    expect(s.camp.contactAt).toBeNull();
    at(s, D.firstContact.forcedYear);
    expect(s.camp.contactAt).not.toBeNull();
    const v = s.camp.anchors.get('valor')!;
    expect(v.fired).toBe(true);
    const lane = s.map.lanes.find((l) => l.id === 'hollow')!;
    expect(v.place!.node).toBe(lane.order[lane.midKeySlot - 1]);
    expect(s.forces.fleets.some((f) => f.name === 'RSS Valor')).toBe(true);
    expect(v.battle).not.toBeNull();
    expect(s.forces.battle(v.battle)!.node).toBe(v.place!.node);
  });

  it('the Valor is lost where the sides first met, when that was a front', () => {
    const s = setup();
    s.camp.met = true;
    s.camp.contactPlace = { node: 'H3', sys: 0 };
    at(s, START + D.firstContact.earliestYearsIn);
    expect(s.camp.anchors.get('valor')!.place).toEqual({ node: 'H3', sys: 0 });
  });
});

describe('anchor battles', () => {
  it('fire at their story year at their front, with forces of their own', () => {
    const s = setup();
    s.camp.goTo('P1A3');
    at(s, 2284);
    expect(s.camp.anchors.get('mothership')!.fired).toBe(false);
    at(s, 2285);
    const a = s.camp.anchors.get('mothership')!;
    expect(a.fired).toBe(true);
    expect(a.place!.node).toBe('H5');
    const names = s.forces.fleets.filter((f) => f.at.node === 'H5').map((f) => f.name);
    expect(names).toEqual(expect.arrayContaining(['Fleet C', 'Fleet D', 'Fleet B', 'Helian Mothership Group']));
    expect(a.battle).not.toBeNull();
  });

  it('an act advanced early brings its anchors sooner (they go by the story year)', () => {
    const s = setup();
    s.camp.goTo('P2A1');
    at(s, 2250);
    expect(s.camp.anchors.get('mothership')!.fired).toBe(true);
    expect(s.camp.anchors.get('nareth')!.fired).toBe(false);
  });

  it('the Battle of the Void Rift is fought at the front nearest the rift', () => {
    const s = setup();
    const p = s.camp.anchorPlace(D.anchors.list.find((a) => a.id === 'rift')!);
    const r = s.map.rift.pos;
    const near = s.map.fronts.reduce((b, f) => (dist(f.pos, r) < dist(b.pos, r) ? f : b));
    expect(p.node).toBe(near.id);
  });

  it('the Final Armada reveals the Kundalians to both sides', () => {
    const s = setup();
    s.camp.fire(s.camp.anchors.get('armada')!);
    expect(s.forces.fog.intel!.rajian.has('kundal')).toBe(true);
    expect(s.forces.fog.intel!.helian.has('kundal')).toBe(true);
  });

  it(`the winner gains ${D.anchors.reward.winner.experience} xp, ${D.anchors.reward.winner.reputation} reputation, ${D.anchors.reward.winner.intel} intel; the loser loses ${-D.anchors.reward.loser.reputation} reputation`, () => {
    const s = setup();
    s.camp.goTo('P3A1');
    const a = s.camp.anchors.get('veil')!;
    a.fired = true;
    a.battle = 900;
    const xp = s.rs.sides.rajian.xp, rep = { r: s.rs.sides.rajian.reputation, h: s.rs.sides.helian.reputation };
    const mo = { r: s.mo.empire.rajian, h: s.mo.empire.helian };
    fakeBattle(s, 900, 'rajian', { helian: 0 });
    at(s, 2460);
    expect(a.winner).toBe('rajian');
    expect(s.rs.sides.rajian.xp - xp).toBe(D.anchors.reward.winner.experience);
    expect(s.rs.sides.rajian.reputation - rep.r).toBe(D.anchors.reward.winner.reputation);
    expect(s.rs.sides.helian.reputation - rep.h).toBe(D.anchors.reward.loser.reputation);
    // intel: the anchor's own plus the victory's
    expect(s.camp.intel.rajian).toBe(D.anchors.reward.winner.intel + D.intel.perVictory);
    expect(s.mo.empire.rajian - mo.r).toBeCloseTo(D.anchors.reward.winner.morale, 6);
    expect(s.mo.empire.helian - mo.h).toBeCloseTo(D.anchors.reward.loser.morale, 6);
  });
});

describe('homeworld intel (spec: Fog of war → the enemy homeworld)', () => {
  it(`a won battle gives ${D.intel.perVictory} plus ${D.intel.perEnemyShip} an enemy ship destroyed, at most ${D.intel.perBattleMax}`, () => {
    const s = setup();
    fakeBattle(s, 501, 'rajian', { helian: 40 });
    fakeBattle(s, 502, 'helian', { rajian: 10_000 });
    at(s, START);
    expect(s.camp.intel.rajian).toBeCloseTo(D.intel.perVictory + 40 * D.intel.perEnemyShip, 6);
    expect(s.camp.intel.helian).toBe(D.intel.perBattleMax);
    expect(s.camp.victories).toEqual({ rajian: 1, helian: 1 });
  });

  it(`stops at ${D.intel.full}`, () => {
    const s = setup();
    s.camp.addIntel('rajian', 250);
    expect(s.camp.intel.rajian).toBe(D.intel.full);
  });

  it('a full meter locates the enemy homeworld only once Phase 3 has begun', () => {
    const s = setup();
    quiet(s);
    s.camp.goTo('P2A4');
    s.camp.addIntel('rajian', D.intel.full);
    at(s, START);
    expect(s.camp.located.rajian).toBe(false);
    expect(s.forces.homeKnown('rajian')).toBe(false);
    s.camp.goTo('P3A1');
    at(s, START, SOL);
    expect(s.camp.located.rajian).toBe(true);
    expect(s.forces.fog.intel!.rajian.has('helio')).toBe(true);
    expect(s.camp.located.helian).toBe(false);
  });
});

describe('no early knockout (spec: Phases 1 and 2)', () => {
  it(`no homeworld can be entered before Phase ${D.noKnockout.untilPhase}`, () => {
    const s = setup();
    s.camp.goTo('P2A4');
    expect(s.forces.mayEnter('rajian', 'helio')).toMatch(/Phase 3/);
    expect(s.forces.mayEnter('rajian', 'H5')).toBeNull();
    s.camp.goTo('P3A1');
    expect(s.forces.mayEnter('rajian', 'helio')).toBeNull();
  });

  it(`empire morale stays at ${D.noKnockout.moraleFloor * 100}% or more until Phase ${D.noKnockout.untilPhase}`, () => {
    const s = setup();
    s.camp.goTo('P2A1');
    s.mo.shock('helian', -1, 'Test.');
    expect(s.mo.empire.helian).toBe(D.noKnockout.moraleFloor);
    s.camp.goTo('P3A1');
    s.mo.shock('helian', -1, 'Test.');
    expect(s.mo.empire.helian).toBe(0);
  });
});

describe('fleet ceiling (spec: Progression → fleet caps)', () => {
  it('ships ordered are limited to fleets × ships per fleet at the rank and phase', () => {
    const s = setup();
    const c = s.rs.ceiling('rajian');
    const have = s.forces.fleets.filter((f) => f.side === 'rajian').reduce((a, f) => a + s.forces.size(f), 0);
    expect(s.camp.room('rajian', 'spacecraft')).toBe(Math.max(0, c.fleets * c.spacecraft - have));
    const home = s.eco.of('rajian').find((x) => x.prime)!;
    const r = s.eco.queueShips(home, 'fighter', s.camp.room('rajian', 'spacecraft') + 1);
    expect(r.ok).toBe(false);
  });

  it('two fleets may join only within the ships a fleet may hold', () => {
    const s = setup();
    const c = s.rs.ceiling('rajian');
    const p = { node: 'rajia', sys: 0 };
    const a = s.forces.createFleet('rajian', 'A', p), b = s.forces.createFleet('rajian', 'B', p);
    s.forces.addUnits(a, s.forces.types.idx('fighter'), c.spacecraft - 1);
    s.forces.addUnits(b, s.forces.types.idx('fighter'), 2);
    expect(s.forces.mergeBlock(a, b)).toMatch(/Fleet ceiling/);
    expect(s.camp.mergeCap(a, s.forces.createFleet('rajian', 'C', p))).toBeNull();
  });

  it('Phases 0 and 1 allow 5 fleets of 30 ships of any kind at every rank; the rank gates only the rise above them', () => {
    const s = setup();
    s.camp.goTo('P1A2');
    const c = s.rs.ceiling('rajian');
    expect(TECH_DATA.progression.rankCeiling[0]).toBeLessThan(1);
    expect(c).toMatchObject({ anyKind: true, warships: 30, spacecraft: 30, fleets: 5 });
    const p = { node: 'rajia', sys: 0 };
    const a = s.forces.createFleet('rajian', 'A', p), b = s.forces.createFleet('rajian', 'B', p);
    s.forces.addUnits(a, s.forces.types.idx('fighter'), 20);
    s.forces.addUnits(b, s.forces.types.idx('corvette'), 11);
    expect(s.camp.mergeCap(a, b)).toMatch(/30 ships/);
    const r = s.rs.room('rajian');
    expect(r.warship).toBe(r.spacecraft);
  });

  it('within a phase the cap rises act by act, from the last phase\'s figures to its own', () => {
    const s = setup();
    s.rs.addXp('rajian', 1e6);
    const L = TECH_DATA.progression.fleetCeiling;
    const n = D.acts.filter((a) => a.phase === 2).length;
    s.camp.goTo('P2A1');
    const k = 1 / n;
    expect(s.rs.ceiling('rajian')).toMatchObject({
      anyKind: false,
      fleets: Math.round(L[1].fleets + (L[2].fleets - L[1].fleets) * k),
      warships: Math.floor(L[1].warships + (L[2].warships - L[1].warships) * k),
      spacecraft: Math.floor(L[1].spacecraft + (L[2].spacecraft - L[1].spacecraft) * k),
    });
    s.camp.goTo('P2A4');
    expect(s.rs.ceiling('rajian')).toMatchObject({ fleets: L[2].fleets, warships: L[2].warships, spacecraft: L[2].spacecraft });
  });

  it('no fleet may be split off once a side has its ceiling of fleets', () => {
    const s = setup();
    const c = s.rs.ceiling('rajian');
    const p = { node: 'rajia', sys: 0 };
    while (s.forces.fleets.filter((f) => f.side === 'rajian').length < c.fleets) s.forces.createFleet('rajian', 'X', p);
    const f = s.forces.fleets.find((x) => x.side === 'rajian' && x.name === '1st Fleet')!;
    const g = s.forces.formGroup(f, s.forces.types.idx('fighter'), 2);
    expect(s.forces.detach(f, g, 'Split')).toBeNull();
  });
});

describe('victory and defeat (spec, from Phase 3)', () => {
  function takeHome(s: S, side: FactionId) {
    const prime = s.eco.settlements.find((x) => x.node === (side === 'rajian' ? 'helio' : 'rajia') && x.prime)!;
    prime.side = side;
    return prime;
  }

  it(`holding the enemy homeworld ${D.victory.holdHomeYears} years with no battle there wins; a battle restarts the count`, () => {
    const s = setup();
    quiet(s);
    s.camp.goTo('P3A1');
    takeHome(s, 'rajian');
    at(s, 2500);
    at(s, 2503);
    expect(s.camp.homeYears('rajian')).toBeCloseTo(3, 6);
    const real = s.forces.battleAt.bind(s.forces);
    s.forces.battleAt = (n, sys) => (n === 'helio' ? ({} as never) : real(n, sys));
    at(s, 2504);
    expect(s.camp.homeHold('rajian')).toBe('contested');
    s.forces.battleAt = real;
    at(s, 2508);
    expect(s.camp.outcome).toBeNull();
    at(s, 2509);
    expect(s.camp.outcome?.winner).toBe('rajian');
    expect(s.camp.outcome?.kind).toBe('homeworld');
  });

  it('the hold does not win before Phase 3', () => {
    const s = setup();
    quiet(s);
    s.camp.goTo('P2A1');
    takeHome(s, 'rajian');
    at(s, 2304);
    at(s, 2320);
    expect(s.camp.outcome).toBeNull();
  });

  it('enemy empire morale at zero wins', () => {
    const s = setup();
    quiet(s);
    s.camp.goTo('P3A1');
    s.mo.empire.helian = 0;
    at(s, 2460);
    expect(s.camp.outcome).toMatchObject({ winner: 'rajian', kind: 'morale' });
  });

  it(`all ${D.victory.keyFronts} lane keys and ${D.victory.frontsHeld} fronts win the theater`, () => {
    const s = setup();
    quiet(s);
    s.camp.goTo('P3A1');
    const keys = s.map.fronts.filter((f) => f.key && f.lane);
    expect(keys.length).toBe(D.victory.keyFronts);
    for (const f of keys) f.owner = 'helian';
    const rest = s.map.fronts.filter((f) => !(f.key && f.lane));
    rest.slice(0, D.victory.frontsHeld - keys.length - 1).forEach((f) => (f.owner = 'helian'));
    at(s, 2460);
    expect(s.camp.outcome).toBeNull();
    rest[D.victory.frontsHeld - keys.length - 1].owner = 'helian';
    at(s, 2460, SOL);
    expect(s.camp.outcome).toMatchObject({ winner: 'helian', kind: 'theater' });
  });

  it(`with no winner by ${D.ending.year} the Kundalians impose the treaty, graded by fronts, lanes and morale`, () => {
    const s = setup();
    quiet(s);
    s.camp.goTo('P5A1');
    for (const f of s.map.fronts) f.owner = 'none';
    s.mo.empire.rajian = 0.5;
    s.mo.empire.helian = 0.5;
    // Rajian: 8 more fronts and one lane secured.
    const lane = s.map.lanes[0];
    for (const f of s.map.fronts.filter((x) => x.lane === lane.id && x.key)) f.owner = 'rajian';
    s.map.fronts.filter((x) => !x.key).slice(0, 5).forEach((f) => (f.owner = 'rajian'));
    const n = s.map.fronts.length;
    const want = D.ending.frontsWeight * (8 / n) + D.ending.lanesWeight * (1 / s.map.lanes.length);
    expect(s.camp.treatyScore('rajian')).toBeCloseTo(want, 6);
    expect(s.camp.treatyScore('helian')).toBeCloseTo(-want, 6);
    at(s, D.ending.year - 1);
    expect(s.camp.outcome).toBeNull();
    at(s, D.ending.year);
    expect(s.camp.outcome).toMatchObject({ kind: 'treaty', winner: 'rajian', grade: { rajian: 'terms', helian: 'forced' } });
  });

  it(`a score between ${D.ending.forcedAt} and ${D.ending.termsAt} is an equal peace`, () => {
    const s = setup();
    for (const f of s.map.fronts) f.owner = 'none';
    s.mo.empire.rajian = 0.5;
    s.mo.empire.helian = 0.5;
    expect(s.camp.grade('rajian')).toBe('equal');
    s.mo.empire.rajian = 0.5 + D.ending.termsAt / D.ending.moraleWeight + 0.01;
    expect(s.camp.grade('rajian')).toBe('terms');
    expect(s.camp.grade('helian')).toBe('forced');
  });

  it('the war ends once, and onOutcome is told', () => {
    const s = setup();
    quiet(s);
    s.camp.goTo('P3A1');
    let n = 0;
    s.camp.onOutcome = () => void n++;
    s.mo.empire.helian = 0;
    at(s, 2460);
    at(s, 2460, SOL);
    expect(n).toBe(1);
  });
});
