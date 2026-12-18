import { describe, expect, it } from 'vitest';
import { AI_DATA, ASTROVALENT_DATA, BALANCE_DATA, CALENDAR_DATA, COMBAT_DATA, DOCTRINE_DATA, ECONOMY_DATA, MAP_DATA, MORALE_DATA, TECH_DATA, UNITS_DATA } from '../src/data/load';
import { Calendar } from '../src/sim/calendar';
import { initialFog } from '../src/sim/fog';
import { Forces, type Fleet, type Place } from '../src/sim/forces';
import { generateMap } from '../src/sim/mapgen';
import { Economy } from '../src/sim/economy';
import { Frontier } from '../src/sim/frontier';
import { Research } from '../src/sim/research';
import { Morale } from '../src/sim/morale';
import { Autonomy } from '../src/sim/autonomy';
import { Covert } from '../src/sim/covert';
import { EnemyAI } from '../src/sim/enemyAI';
import { emptyProfile, PlayerProfile, readProfile } from '../src/sim/profile';
import { Battle } from '../src/sim/battle';
import type { DifficultyId, FactionId } from '../src/data/types';

const CAL = new Calendar(CALENDAR_DATA);
const Y = CAL.hoursPerYear;
const C = CAL.solsPerCycle * CAL.hoursPerSol;
const SOL = CAL.hoursPerSol;
const STD = CALENDAR_DATA.lengths.find((l) => l.id === 'standard')!;
const A = AI_DATA;

function setup(aiSide: FactionId = 'helian', diff: DifficultyId = 'medium', seed = 'front-a') {
  const map = generateMap(seed, MAP_DATA);
  const fog = initialFog(map, MAP_DATA);
  const forces = new Forces(map, MAP_DATA, UNITS_DATA, BALANCE_DATA, Y, fog, CALENDAR_DATA.campaignStartYear, C, COMBAT_DATA);
  forces.spawnStartForces();
  const eco = new Economy(map, ECONOMY_DATA, forces, Y, C, CALENDAR_DATA.campaignStartYear, STD, MAP_DATA.control.claimShare);
  eco.setupStart();
  const fr = new Frontier(eco, forces, UNITS_DATA.ground, ASTROVALENT_DATA);
  fr.seed();
  const rs = new Research(eco, forces, fr, TECH_DATA);
  const mo = new Morale(eco, forces, fr, rs, MORALE_DATA);
  const au = new Autonomy(forces, eco, rs, DOCTRINE_DATA);
  const cv = new Covert(forces, eco, rs, fr, A.covert);
  const player: FactionId = aiSide === 'helian' ? 'rajian' : 'helian';
  const pr = new PlayerProfile(forces, player, A.profile, Y, SOL);
  pr.autonomy = au;
  const ai = new EnemyAI(aiSide, diff, { forces, economy: eco, research: rs, frontier: fr, morale: mo, autonomy: au, covert: cv }, A, pr);
  // The AI plays under the same fog; tests chart everything so its fleets can be sent anywhere.
  for (const f of map.fronts) {
    forces.surveyed[aiSide].add(f.id);
    forces.fog[aiSide].set(f.id, 'visible');
  }
  return { map, forces, eco, fr, rs, mo, au, cv, pr, ai, player };
}
type S = ReturnType<typeof setup>;
const idx = (s: S, id: string) => s.forces.types.idx(id);
function fleetAt(s: S, side: FactionId, place: Place, units: Record<string, number>, name = 'Test'): Fleet {
  const f = s.forces.createFleet(side, name, place);
  for (const [id, n] of Object.entries(units)) s.forces.addUnits(f, idx(s, id), n);
  return f;
}
const home = (side: FactionId): Place => ({ node: side === 'rajian' ? 'rajia' : 'helio', sys: 0 });
/** No unclaimed ground: the AI has nothing to expand into, so every fleet defends or attacks. */
function noExpansion(s: S) {
  for (const f of s.map.fronts) if (f.owner === 'none') f.owner = 'astrovalent';
}
/** Distinct systems of a front the side holds, so idle fleets are not merged into one. */
function spots(s: S, side: FactionId): Place[] {
  const f = s.map.fronts.filter((x) => x.owner === side).sort((a, b) => b.systems.length - a.systems.length)[0];
  return f.systems.map((_, i) => ({ node: f.id, sys: i }));
}
const roleCount = (s: S, role: string) => [...s.ai.roles.values()].filter((a) => a.role === role).length;

describe('cadence (spec: strategic, economic and tactical layers)', () => {
  it(`decides strategy every ${A.cadence.strategicHours} h, economy every ${A.cadence.economicHours} h and tactics every ${A.cadence.tacticalHours} h`, () => {
    const s = setup();
    const n = { st: 0, ec: 0, ta: 0 };
    s.ai.strategic = () => void n.st++;
    s.ai.economic = () => void n.ec++;
    s.ai.tactical = () => void n.ta++;
    for (let t = 0; t <= 900; t += 2) s.ai.advance(t);
    expect(n.st).toBe(900 / A.cadence.strategicHours + 1);
    expect(n.ec).toBe(900 / A.cadence.economicHours + 1);
    expect(n.ta).toBe(900 / A.cadence.tacticalHours + 1);
  });
});

describe('front scoring (spec: yield, lane-key status and threat)', () => {
  it('values worlds, station sites, lane keys, lanes and player-held fronts, and marks down Astrovalent ground', () => {
    const s = setup();
    const w = A.scoring;
    for (const f of s.map.fronts.slice(0, 12)) {
      let v = f.worlds * w.worldWeight + f.stationSlots * w.siteWeight + (f.key ? w.keyWeight : 0) + (f.lane ? w.laneWeight : 0);
      if (f.owner === 'rajian') v += w.playerWeight;
      if (f.owner === 'astrovalent') v -= w.astrovalentPenalty;
      expect(s.ai.value(f)).toBeCloseTo(v);
    }
  });

  it(`distance costs ${A.scoring.distancePerKly} per 1,000 ly from the nearest place it holds`, () => {
    const s = setup();
    const f = s.map.fronts[5];
    expect(s.ai.distanceCost(f, [[f.pos[0] + 2000, f.pos[1], f.pos[2]]])).toBeCloseTo(2 * A.scoring.distancePerKly);
  });

  it(`threat is the seen strength within ${A.scoring.threatRangeLy} ly against its own; easy weighs it ×${A.difficulty.easy.riskMult}, hard ×${A.difficulty.hard.riskMult}`, () => {
    const easy = setup('helian', 'easy');
    const hard = setup('helian', 'hard');
    for (const s of [easy, hard]) {
      const f = s.map.fronts.find((x) => x.owner === 'none')!;
      const e = fleetAt(s, 'rajian', { node: f.id, sys: 0 }, { fighter: 10 });
      const far = fleetAt(s, 'rajian', home('rajian'), { fighter: 10 });
      const own = 4 * s.ai.strengthOf(e);
      expect(s.ai.threat(f, [e, far], own)).toBeCloseTo(0.25);
    }
    const f = easy.map.fronts.find((x) => x.owner === 'none')!;
    const e1 = easy.forces.fleets[easy.forces.fleets.length - 2];
    const e2 = hard.forces.fleets[hard.forces.fleets.length - 2];
    const held = [[0, 0, 0] as [number, number, number]];
    const own = 4 * easy.ai.strengthOf(e1);
    const quietE = easy.ai.attackScore(f, [], own, held), quietH = hard.ai.attackScore(f, [], own, held);
    expect(quietE).toBeCloseTo(quietH);
    expect(quietE - easy.ai.attackScore(f, [e1], own, held)).toBeCloseTo(A.scoring.riskWeight * A.difficulty.easy.riskMult * 0.25);
    expect(quietH - hard.ai.attackScore(f, [e2], own, held)).toBeCloseTo(A.scoring.riskWeight * A.difficulty.hard.riskMult * 0.25);
  });

  it(`the Rajian AI adds ${A.personalities.rajian.deepSpaceBonus} to quiet deep-space fronts; the Helian AI does not`, () => {
    const r = setup('rajian');
    const h = setup('helian');
    const deep = r.map.fronts.find((x) => !x.lane)!;
    const held = [[0, 0, 0] as [number, number, number]];
    expect(r.ai.attackScore(deep, [], 1, held) - h.ai.attackScore(h.map.fronts.find((x) => x.id === deep.id)!, [], 1, held)).toBeCloseTo(A.personalities.rajian.deepSpaceBonus);
  });

  it(`the Rajian AI fortifies: a lane key it holds weighs ×${A.personalities.rajian.fortifyWeight} in defence`, () => {
    const r = setup('rajian');
    const key = r.map.fronts.find((x) => x.key)!;
    key.owner = 'rajian';
    expect(r.ai.defendScore(key, [], 1)).toBeCloseTo(r.ai.value(key) * A.personalities.rajian.fortifyWeight);
    const h = setup('helian');
    const k2 = h.map.fronts.find((x) => x.key)!;
    k2.owner = 'helian';
    expect(h.ai.defendScore(k2, [], 1)).toBeCloseTo(h.ai.value(k2) * A.personalities.helian.fortifyWeight);
  });
});

describe('fleet assignment (spec: expand, defend or attack; three difficulties)', () => {
  function tenFleets(diff: DifficultyId) {
    const s = setup('rajian', diff);
    noExpansion(s);
    for (const f of s.forces.fleets.filter((x) => x.side === 'rajian')) s.forces.fleets.splice(s.forces.fleets.indexOf(f), 1);
    const at = spots(s, 'rajian');
    for (let i = 0; i < 10; i++) fleetAt(s, 'rajian', at[i], { fighter: 10 + i }, `F${i}`);
    s.ai.strategic();
    return s;
  }

  it(`easy keeps ${A.difficulty.easy.homeGuard * 100}% home and sends ${Number(A.difficulty.easy.aggression) * 100}% to attack`, () => {
    const s = tenFleets('easy');
    expect(roleCount(s, 'attack')).toBe(Math.round(10 * Number(A.difficulty.easy.aggression)));
    expect(roleCount(s, 'defend')).toBe(10 - roleCount(s, 'attack'));
  });

  it(`hard keeps ${A.difficulty.hard.homeGuard * 100}% home and sends its strongest to attack`, () => {
    const s = tenFleets('hard');
    const guards = Math.round(10 * A.difficulty.hard.homeGuard);
    expect(roleCount(s, 'attack')).toBe(10 - guards);
    const attackers = s.forces.fleets.filter((f) => s.ai.roles.get(f.id)?.role === 'attack');
    const defenders = s.forces.fleets.filter((f) => s.ai.roles.get(f.id)?.role === 'defend');
    expect(Math.min(...attackers.map((f) => s.forces.size(f)))).toBeGreaterThan(Math.max(...defenders.map((f) => s.forces.size(f))));
  });

  it('fleets carry the difficulty’s doctrines and break-off rule', () => {
    const s = tenFleets('easy');
    for (const f of s.forces.fleets.filter((x) => s.ai.roles.has(x.id))) {
      const p = s.au.plan(f);
      const role = s.ai.roles.get(f.id)!.role;
      expect(p.doctrine).toBe(role === 'attack' ? A.difficulty.easy.attackDoctrine : A.difficulty.easy.defendDoctrine);
      expect(p.retreat).toEqual({ loss: A.difficulty.easy.retreatLoss, odds: A.difficulty.easy.retreatOdds });
      expect(p.goals[0].kind).toBe(role === 'attack' ? 'take' : 'hold');
    }
  });

  it('hard fleets sent to a choke point never break off', () => {
    const s = tenFleets('hard');
    const choke = [...s.ai.roles.entries()].find(([, a]) => a.choke);
    expect(choke).toBeTruthy();
    const p = s.au.plan(choke![0]);
    expect(p.retreat!.loss).toBe(A.difficulty.hard.chokeRetreatLoss);
    expect(p.retreat!.odds).toBe(Infinity);
  });

  it('roles hold from one decision to the next', () => {
    const s = tenFleets('easy');
    const before = new Map([...s.ai.roles].map(([k, v]) => [k, `${v.role}:${v.node}`]));
    s.ai.strategic();
    for (const [k, v] of s.ai.roles) expect(`${v.role}:${v.node}`).toBe(before.get(k));
  });

  it(`attacks only at ${A.difficulty.easy.attackOdds}:1 (easy), ${A.difficulty.medium.attackOdds}:1 (medium) and ${A.difficulty.hard.attackOdds}:1 (hard) against what it knows is there`, () => {
    for (const d of ['easy', 'medium', 'hard'] as const) {
      const s = setup('rajian', d);
      const k = A.difficulty[d].attackOdds;
      expect(s.ai.oddsOk(k * 100, 100)).toBe(true);
      expect(s.ai.oddsOk(k * 100 - 1, 100)).toBe(false);
    }
  });

  it('a fleet facing more than its odds at every target stays home', () => {
    const s = setup('rajian', 'easy');
    noExpansion(s);
    for (const f of s.forces.fleets.filter((x) => x.side === 'rajian')) s.forces.fleets.splice(s.forces.fleets.indexOf(f), 1);
    const at = spots(s, 'rajian');
    for (let i = 0; i < 10; i++) fleetAt(s, 'rajian', at[i], { fighter: 1 }, `F${i}`);
    // A big enemy fleet seen at every front.
    s.ai.knownStrengthAt = () => 1e12;
    s.ai.strategic();
    expect(roleCount(s, 'attack')).toBe(0);
    expect(roleCount(s, 'defend')).toBe(10);
  });

  it('the Helian AI masses every striker on one front and sends a share out raiding the player’s lane fronts', () => {
    const s = setup('helian', 'hard');
    noExpansion(s);
    for (const f of s.forces.fleets.filter((x) => x.side === 'helian')) s.forces.fleets.splice(s.forces.fleets.indexOf(f), 1);
    for (const f of s.map.fronts.filter((x) => x.lane).slice(0, 4)) f.owner = 'rajian';
    const at = spots(s, 'helian');
    for (let i = 0; i < 10; i++) fleetAt(s, 'helian', at[i], { fighter: 10 + i }, `F${i}`);
    s.ai.strategic();
    const attack = [...s.ai.roles.values()].filter((a) => a.role === 'attack');
    const raid = [...s.ai.roles.values()].filter((a) => a.role === 'raid');
    const attackers = 10 - Math.round(10 * A.difficulty.hard.homeGuard);
    expect(raid.length).toBe(Math.round(attackers * A.personalities.helian.raidShare));
    expect(new Set(attack.map((a) => a.node)).size).toBe(1);
    for (const r of raid) expect(s.map.fronts.find((f) => f.id === r.node)!.owner).toBe('rajian');
  });

  it('its weakest fleets expand toward unclaimed fronts, never its only fleet', () => {
    const s = setup('rajian', 'medium');
    for (const f of s.forces.fleets.filter((x) => x.side === 'rajian')) s.forces.fleets.splice(s.forces.fleets.indexOf(f), 1);
    const at = spots(s, 'rajian');
    const solo = fleetAt(s, 'rajian', at[0], { fighter: 5 });
    s.ai.strategic();
    expect(s.ai.roles.get(solo.id)?.role).not.toBe('expand');
    for (let i = 0; i < 4; i++) fleetAt(s, 'rajian', at[i + 1], { fighter: 1 + i }, `W${i}`);
    s.ai.strategic();
    expect(roleCount(s, 'expand')).toBe(A.difficulty.medium.expanders);
    for (const a of s.ai.roles.values()) if (a.role === 'expand') expect(s.map.fronts.find((f) => f.id === a.node)!.owner).toBe('none');
  });
});

describe('the three games (spec: easy is safe, medium mirrors and burns slowly, hard eradicates)', () => {
  it('easy and medium never go for the player’s homeworld; hard will', () => {
    expect(setup('helian', 'easy').ai.mayTarget('rajia')).toBe(false);
    expect(setup('helian', 'medium').ai.mayTarget('rajia')).toBe(false);
    expect(setup('helian', 'hard').ai.mayTarget('rajia')).toBe(true);
    expect(setup('helian', 'hard').ai.mayTarget('helio')).toBe(false);
  });

  it(`medium starts halfway between ${A.difficulty.medium.aggressionMin} and ${A.difficulty.medium.aggressionMax} and moves ${A.mirror.follow} of the way toward the player's own aggression`, () => {
    const s = setup('helian', 'medium');
    const mid = (A.difficulty.medium.aggressionMin! + A.difficulty.medium.aggressionMax!) / 2;
    expect(s.ai.aggression).toBeCloseTo(mid);
    s.ai.now = Y;
    s.ai.updateMirror();
    expect(s.ai.aggression).toBeCloseTo(mid + A.mirror.follow * (0 - mid));
    for (let i = 0; i < 20; i++) s.ai.updateMirror();
    expect(s.ai.aggression).toBeCloseTo(A.difficulty.medium.aggressionMin!);
    // A player attacking aggressiveAt times a year reads as fully aggressive.
    for (let i = 0; i < A.mirror.aggressiveAt * 2; i++) s.pr.attacks.push(Y * 0.5 + i);
    for (let i = 0; i < 30; i++) s.ai.updateMirror();
    expect(s.ai.aggression).toBeCloseTo(A.difficulty.medium.aggressionMax!);
  });

  it('medium raids the player’s fronts rather than taking them: a slow burn', () => {
    const s = setup('helian', 'medium');
    const f = s.forces.fleets.find((x) => x.side === 'helian')!;
    const target = s.map.fronts.find((x) => x.lane)!;
    target.owner = 'rajian';
    s.ai.assign(f, { role: 'attack', node: target.id, choke: false });
    expect(s.au.plan(f).goals[0].kind).toBe('raid');
    const h = setup('helian', 'hard');
    const g = h.forces.fleets.find((x) => x.side === 'helian')!;
    h.map.fronts.find((x) => x.id === target.id)!.owner = 'rajian';
    h.ai.assign(g, { role: 'attack', node: target.id, choke: false });
    expect(h.au.plan(g).goals[0].kind).toBe('take');
  });

  it(`hard plans up to ${A.difficulty.hard.planDepth} fronts ahead, choke points first`, () => {
    const s = setup('helian', 'hard');
    const plan = s.ai.buildPlan();
    expect(plan.length).toBe(Math.min(A.difficulty.hard.planDepth, s.map.fronts.filter((f) => f.owner !== 'helian').length));
    const keys = plan.map((id) => s.map.fronts.find((f) => f.id === id)!.key);
    const firstNonKey = keys.indexOf(false);
    if (firstNonKey >= 0) expect(keys.slice(firstNonKey).every((k) => !k)).toBe(true);
    expect(setup('helian', 'easy').ai.buildPlan().length).toBe(A.difficulty.easy.planDepth);
  });

  it('hard ends its plan at the player’s homeworld once its charts show it; the others never do', () => {
    const s = setup('helian', 'hard');
    expect(s.ai.buildPlan()).not.toContain('rajia');
    s.forces.fog.helian.set('rajia', 'visible');
    const plan = s.ai.buildPlan();
    expect(plan[plan.length - 1]).toBe('rajia');
    const m = setup('helian', 'medium');
    m.forces.fog.helian.set('rajia', 'visible');
    expect(m.ai.homeTarget()).toBeNull();
  });
});

describe('the economic layer (spec: a build order, upkeep under income)', () => {
  it('each settlement takes the first building on the phase’s build order it can', () => {
    const s = setup('helian', 'medium');
    s.eco.stocks.helian.capital = 1e15;
    s.eco.stocks.helian.materials = 1e15;
    s.eco.stocks.helian.energy = 1e9;
    const list = A.economy.buildOrder[s.ai.phaseKey(A.economy.buildOrder)];
    const settle = s.eco.of('helian').filter((x) => !x.construction.length);
    const expected = settle.map((x) => list.find((id) => !x.buildings.includes(id) && !s.eco.buildingBlock(x, id)));
    const done = s.ai.buildStep();
    for (let i = 0; i < settle.length; i++) if (expected[i]) expect(done).toContain(`${settle[i].name}:${expected[i]}`);
  });

  it(`keeps net income above ${A.economy.upkeepMargin * 100}% of income after an order's upkeep`, () => {
    const s = setup('helian', 'medium');
    const r = s.eco.rates('helian');
    const room = r.net.capital - A.economy.upkeepMargin * r.income.capital;
    expect(s.ai.upkeepOk({ capital: room - 1, energy: 0 })).toBe(true);
    expect(s.ai.upkeepOk({ capital: room + 1, energy: 0 })).toBe(false);
  });

  it(`holds back ${A.economy.reserveYears} years of upkeep`, () => {
    const s = setup('helian', 'medium');
    const up = s.eco.rates('helian').upkeep;
    expect(s.ai.reserve().capital).toBeCloseTo(up.capital * A.economy.reserveYears);
  });

  it(`orders ships ${A.economy.batch} at a time, to its mix, and only under the fleet ceiling`, () => {
    const s = setup('helian', 'medium');
    s.eco.stocks.helian.capital = 1e15;
    s.eco.stocks.helian.materials = 1e15;
    s.eco.stocks.helian.energy = 1e9;
    // Room for exactly 4 more spacecraft.
    const c = s.rs.ceiling('helian');
    const have = s.forces.fleets.filter((f) => f.side === 'helian').reduce((a, f) => a + s.forces.size(f), 0);
    const cap = c.fleets * c.spacecraft;
    expect(c.anyKind).toBe(true);
    if (have + 4 <= cap) fleetAt(s, 'helian', home('helian'), { fighter: cap - have - 4 }, 'Filler');
    else s.rs.ceiling = () => ({ fleets: 1, warships: 0, spacecraft: have + 4, share: 1, anyKind: false });
    expect(s.ai.room().spacecraft).toBe(4);
    const out = s.ai.shipStep();
    expect(out.length).toBe(1);
    expect(out[0]).toMatch(/:4 /);
    expect(s.ai.room().spacecraft).toBe(0);
    expect(s.ai.shipStep().length).toBe(0);
    s.rs.ceiling = () => ({ fleets: 100, warships: 100, spacecraft: 1000, share: 1, anyKind: false });
    for (const x of s.eco.of('helian')) x.production = [];
    const more = s.ai.shipStep();
    for (const o of more) expect(o).toMatch(new RegExp(`:${A.economy.batch} `));
  });

  it(`new ships go to the nearest fleet under ${A.economy.fleetShips} ships within ${A.economy.reinforceLy} ly of the yard`, () => {
    const s = setup('helian', 'medium');
    s.rs.ceiling = () => ({ fleets: 100, warships: 1000, spacecraft: 1000, share: 1, anyKind: false });
    const yard = s.eco.of('helian')[0];
    const near = fleetAt(s, 'helian', { node: yard.node, sys: yard.sys }, { fighter: 5 });
    const full = fleetAt(s, 'helian', { node: yard.node, sys: yard.sys }, { fighter: A.economy.fleetShips });
    s.ai.roles.set(near.id, { role: 'defend', node: yard.node, choke: false });
    s.ai.roles.set(full.id, { role: 'defend', node: yard.node, choke: false });
    expect(s.ai.reinforceTarget(yard)?.id).toBe(near.id);
    s.ai.roles.delete(near.id);
    expect(s.ai.reinforceTarget(yard)).toBeNull();
  });

  it(`hard adds ${A.profile.counterWeight} to the counter of each of the player's favourite ships`, () => {
    const s = setup('helian', 'hard');
    s.pr.record.ships = { fighter: 100, corvette: 50, frigate: 1 };
    const base = A.personalities.helian.mix[s.ai.phaseKey(A.personalities.helian.mix)];
    const m = s.ai.mix();
    const cf = A.profile.counters.fighter, cc = A.profile.counters.corvette;
    expect(m[cf]).toBeCloseTo((base[cf] ?? 0) + A.profile.counterWeight + (cf === cc ? A.profile.counterWeight : 0));
    const med = setup('helian', 'medium');
    med.pr.record.ships = { fighter: 100 };
    expect(med.ai.mix()).toEqual(A.personalities.helian.mix[med.ai.phaseKey(A.personalities.helian.mix)]);
  });

  it('researches in its difficulty’s row order', () => {
    const s = setup('helian', 'hard');
    s.eco.stocks.helian.research = 1e12;
    const done = s.ai.researchStep().filter((x) => !x.startsWith('upgrade:'));
    expect(done.length).toBeGreaterThan(0);
    const order = A.economy.rowOrder.hard;
    const rows = done.map((id) => s.rs.node('helian', id).row);
    for (let i = 1; i < rows.length; i++) expect(order.indexOf(rows[i])).toBeGreaterThanOrEqual(order.indexOf(rows[0]));
  });

  it(`founds at most ${A.economy.outpostsPerDecision} outpost a decision, with an expanding fleet where it stands`, () => {
    const s = setup('helian', 'medium');
    s.eco.stocks.helian.capital = 1e15;
    s.eco.stocks.helian.materials = 1e15;
    let made = 0;
    for (const f of s.map.fronts.filter((x) => x.owner === 'none')) {
      for (let i = 0; i < f.systems.length && made < 3; i++) {
        if (!s.eco.worldBody(f.id, i) || s.fr.liveNests(f.id, i).length || s.fr.settleBlock('helian', f.id, i)) continue;
        s.forces.explored.helian.add(f.systems[i].id);
        const fl = fleetAt(s, 'helian', { node: f.id, sys: i }, { fighter: 2 });
        s.ai.roles.set(fl.id, { role: 'expand', node: f.id, choke: false });
        made++;
      }
      if (made >= 3) break;
    }
    expect(made).toBe(3);
    expect(s.ai.expeditionStep()).toBe(A.economy.outpostsPerDecision);
    expect(s.eco.expeditions.length).toBe(A.economy.outpostsPerDecision);
  });

  it(`trains ${A.economy.groundCompanies} companies of infiltrators when nests stand in an expanding fleet's way`, () => {
    const s = setup('helian', 'medium');
    s.eco.stocks.helian.capital = 1e15;
    s.eco.stocks.helian.materials = 1e15;
    s.eco.stocks.helian.energy = 1e9;
    for (const x of s.eco.of('helian')) x.troops = x.troops.filter((t) => t.unit !== 'infiltrator');
    const nested = [...s.fr.worlds.values()].find((w) => s.fr.liveNests(w.node, w.sys).length > 0 && s.map.fronts.find((f) => f.id === w.node)?.owner === 'none' && s.eco.worldBody(w.node, w.sys));
    expect(nested).toBeTruthy();
    const fl = fleetAt(s, 'helian', home('helian'), { fighter: 2 });
    s.ai.roles.set(fl.id, { role: 'expand', node: nested!.node, choke: false });
    const can = s.eco.of('helian').find((x) => !s.eco.groundBlock(x, 'infiltrator'));
    if (!can) return;
    // No troop space in the expander: nothing to carry them, so none are trained.
    expect(s.ai.troopStep()).toBe(false);
    s.forces.addUnits(fl, s.forces.types.idx('dropship'), 2);
    expect(s.ai.troopStep()).toBe(true);
    const q = s.eco.of('helian').flatMap((x) => x.training).find((t) => t.id === 'infiltrator')!;
    expect(q.count).toBe(A.economy.groundCompanies);
    expect(s.ai.troopStep()).toBe(false);
  });
});

describe('the balance pass (milestone 11)', () => {
  it('expanders go for Astrovalent-held fronts once open ground is taken', () => {
    const s = setup('helian', 'medium');
    for (const f of s.map.fronts) if (f.owner === 'none') f.owner = 'astrovalent';
    const fl = fleetAt(s, 'helian', home('helian'), { fighter: 2 });
    const t = s.ai.expansionTarget(fl);
    expect(t).toBeTruthy();
    expect(s.forces.ownerOf(t!)).toBe('astrovalent');
  });

  it(`an expander facing nests wants ${A.economy.dropshipsPerExpander} dropships, less those it has or has on order`, () => {
    const s = setup('helian', 'medium');
    const nested = [...s.fr.worlds.values()].find((w) => s.fr.liveNests(w.node, w.sys).length > 0 && s.eco.worldBody(w.node, w.sys))!;
    const fl = fleetAt(s, 'helian', home('helian'), { fighter: 2 });
    s.ai.roles.set(fl.id, { role: 'expand', node: nested.node, choke: false });
    expect(s.ai.dropshipsWanted().find((w) => w.fleet === fl)?.n).toBe(A.economy.dropshipsPerExpander);
    s.forces.addUnits(fl, s.forces.types.idx('dropship'), 1);
    expect(s.ai.dropshipsWanted().find((w) => w.fleet === fl)?.n).toBe(A.economy.dropshipsPerExpander - 1);
    s.forces.addUnits(fl, s.forces.types.idx('dropship'), A.economy.dropshipsPerExpander);
    expect(s.ai.dropshipsWanted().find((w) => w.fleet === fl)).toBeUndefined();
  });

  it('dropships for expanders are ordered before other ships', () => {
    const s = setup('helian', 'medium');
    s.eco.stocks.helian.capital = 1e15;
    s.eco.stocks.helian.materials = 1e15;
    s.eco.stocks.helian.energy = 1e9;
    const nested = [...s.fr.worlds.values()].find((w) => s.fr.liveNests(w.node, w.sys).length > 0 && s.eco.worldBody(w.node, w.sys))!;
    const fl = fleetAt(s, 'helian', home('helian'), { fighter: 2 });
    s.ai.roles.set(fl.id, { role: 'expand', node: nested.node, choke: false });
    for (const x of s.eco.of('helian')) x.production = [];
    const out = s.ai.shipStep();
    if (!out.length) return;
    expect(out[0]).toMatch(/dropship/);
    const q = s.eco.of('helian').flatMap((x) => x.production).find((p) => p.id === 'dropship')!;
    expect(q.forFleet).toBe(fl.id);
  });
});

describe('the tactical layer (spec: focus fire, protect command ships, retreat below a threshold)', () => {
  it(`its fleets focus fire (×${A.tactics.focusFire}); the player's do not`, () => {
    const s = setup('helian', 'medium');
    const h = s.forces.fleets.find((f) => f.side === 'helian')!;
    const r = s.forces.fleets.find((f) => f.side === 'rajian')!;
    expect(s.forces.focusFire(h.id)).toBeCloseTo(A.tactics.focusFire);
    expect(s.forces.focusFire(r.id)).toBe(1);
  });

  it('heavy fleets form escort and suppression groups, and strike craft screen', () => {
    const s = setup('helian', 'medium');
    const f = fleetAt(s, 'helian', home('helian'), { cruiser: 4, frigate: 6, fighter: 20, recon: 1 });
    expect(s.ai.groups(f)).toBe(3);
    const orders = [...s.au.plan(f).groups.values()].map((g) => g.orders).sort();
    expect(orders).toEqual(['escort', 'screen', 'suppress']);
    // Light fleets keep their escorts loose: there is nothing heavy to guard.
    const light = fleetAt(s, 'helian', home('helian'), { frigate: 6, fighter: 20 });
    expect(s.ai.groups(light)).toBe(1);
  });

  it('a Rajian defender at a lane key cloaks once cloaking is researched', () => {
    const s = setup('rajian', 'medium');
    const key = s.map.fronts.find((x) => x.key)!;
    const f = fleetAt(s, 'rajian', { node: key.id, sys: 0 }, { fighter: 4 });
    s.ai.roles.set(f.id, { role: 'defend', node: key.id, choke: false });
    s.ai.tactical();
    expect(f.cloaked).toBe(false);
    s.rs.sides.rajian.done.add(A.covert.cloakTech);
    s.ai.tactical();
    expect(f.cloaked).toBe(true);
  });

  it('a Helian fleet raises an interdiction field over a lane key it holds', () => {
    const s = setup('helian', 'medium');
    const key = s.map.fronts.find((x) => x.key)!;
    key.owner = 'helian';
    fleetAt(s, 'helian', { node: key.id, sys: 0 }, { fighter: 4 });
    s.rs.sides.helian.done.add(A.covert.interdictionTech);
    s.eco.stocks.helian.energy = 1e9;
    s.ai.tactical();
    expect(s.cv.fieldAt(key.id)?.side).toBe('helian');
  });

  it(`a Helian raid vents a surge when a Lepidex swarm is within ${A.tactics.lureRangeLy} ly, then heads home`, () => {
    const s = setup('helian', 'medium');
    const target = s.map.fronts.find((x) => x.lane)!;
    target.owner = 'rajian';
    const f = fleetAt(s, 'helian', { node: target.id, sys: 0 }, { fighter: 4 });
    s.ai.roles.set(f.id, { role: 'raid', node: target.id, choke: false });
    s.eco.stocks.helian.energy = 1e9;
    s.fr.roamers.length = 0;
    expect(s.ai.lure(f)).toBe(false);
    const p = s.forces.positionOf(f);
    const swarm = { id: 1, kind: 'lepidex' as const, name: 'Swarm', health: 1, max: 1, node: target.id, sys: 0, pos: [p[0] + A.tactics.lureRangeLy - 1, p[1], p[2]] as [number, number, number], travel: null, lure: null, born: 0, frenzy: 0, strip: 0, dealt: { rajian: 0, helian: 0 } };
    s.fr.roamers.push(swarm as unknown as (typeof s.fr.roamers)[number]);
    expect(s.ai.lure(f)).toBe(true);
    expect(s.au.plan(f).raidArrived).toBe(-Infinity);
  });

  it(`hard fights in the formation that counters the player's favourite`, () => {
    const s = setup('helian', 'hard');
    s.pr.record.formations = { wedge: 5, line: 2 };
    const f = s.forces.fleets.find((x) => x.side === 'helian')!;
    s.ai.tactical();
    expect(s.au.plan(f).formation).toBe(A.profile.formationCounter.wedge);
  });
});

describe('the player profile (spec: recorded from the first launch; only the hard AI uses it)', () => {
  it('records the ships the player builds and the lanes it travels', () => {
    const s = setup('helian', 'medium');
    const r = s.forces.fleets.find((f) => f.side === 'rajian')!;
    s.forces.now = 10;
    s.forces.addUnits(r, idx(s, 'fighter'), 7);
    expect(s.pr.record.ships.fighter).toBe(7);
    for (const x of s.map.fronts) s.forces.surveyed.rajian.add(x.id);
    const t = s.map.fronts.find((x) => x.lane && s.forces.plan(r, r.at, { node: x.id, sys: 0 }).ok)!;
    s.forces.issue(r, { kind: 'move', target: { node: t.id, sys: 0 } });
    s.pr.observe(10);
    expect(s.pr.record.lanes[t.lane!]).toBe(1);
    expect(s.pr.favouriteLane()).toBe(t.lane);
  });

  it('records formations, doctrines and the year of the first attack', () => {
    const s = setup('helian', 'medium');
    const q = s.map.fronts.find((f) => f.owner === 'none')!;
    const r = fleetAt(s, 'rajian', { node: q.id, sys: 0 }, { fighter: 4 });
    const h = fleetAt(s, 'helian', { node: q.id, sys: 0 }, { fighter: 4 });
    s.au.setFormation(r, 'wedge');
    s.forces.now = 2.5 * Y;
    const b = new Battle(8800, s.forces, q.id, 0, s.forces.now);
    s.forces.battles.push(b);
    const join = (s.forces as unknown as { joinBattle(b: Battle, f: Fleet, arriving: boolean): void }).joinBattle.bind(s.forces);
    join(b, h, false);
    join(b, r, true);
    expect(s.pr.record.formations.wedge).toBe(1);
    expect(s.pr.record.firstAttack).toEqual([2]);
    expect(s.pr.attacks.length).toBe(1);
  });

  it(`reads what a beaten fleet does in the ${A.profile.reactionSols} sols after a defeat`, () => {
    const s = setup('helian', 'medium');
    const q = s.map.fronts.find((f) => f.owner === 'none')!;
    const r = fleetAt(s, 'rajian', { node: q.id, sys: 0 }, { fighter: 10 });
    const h = fleetAt(s, 'helian', { node: q.id, sys: 0 }, { fighter: 4 });
    const b = new Battle(8801, s.forces, q.id, 0, s.forces.now);
    s.forces.battles.push(b);
    const join = (s.forces as unknown as { joinBattle(b: Battle, f: Fleet, arriving: boolean): void }).joinBattle.bind(s.forces);
    join(b, h, false);
    join(b, r, true);
    // It comes out with 4 of 10 and sits where it is.
    r.counts[idx(s, 'fighter')] = 4;
    r.battle = null;
    s.pr.observe(100);
    s.pr.observe(100 + A.profile.reactionSols * SOL - 1);
    expect(s.pr.record.reactions.hold).toBe(0);
    s.pr.observe(100 + A.profile.reactionSols * SOL);
    expect(s.pr.record.reactions.hold).toBe(1);
    expect(s.pr.usualReaction()).toBe('hold');
  });

  it('a stored record is read back, and anything else starts afresh', () => {
    const rec = emptyProfile();
    rec.ships.fighter = 3;
    rec.firstAttack.push(4);
    expect(readProfile(JSON.parse(JSON.stringify(rec)))).toEqual(rec);
    expect(readProfile({ version: 9 })).toEqual(emptyProfile());
    expect(readProfile(null)).toEqual(emptyProfile());
  });

  it('each game adds to the count of games, and closes with its attacks per year', () => {
    const s = setup('helian', 'medium');
    expect(s.pr.record.games).toBe(1);
    s.pr.attacks.push(1, 2, 3, 4);
    s.pr.finish(2 * Y);
    expect(s.pr.record.aggression).toEqual([2]);
  });

  it(`hard keeps ${A.profile.earlyGuard * 100}% more home until a year past the player's earliest first attack`, () => {
    const s = setup('helian', 'hard');
    expect(s.ai.homeGuard()).toBeCloseTo(A.difficulty.hard.homeGuard);
    s.pr.record.firstAttack = [3, 5];
    expect(s.ai.homeGuard()).toBeCloseTo(A.difficulty.hard.homeGuard + A.profile.earlyGuard);
    s.eco.now = 4 * Y;
    expect(s.ai.homeGuard()).toBeCloseTo(A.difficulty.hard.homeGuard);
    const m = setup('helian', 'medium');
    m.pr.record.firstAttack = [3];
    expect(m.ai.homeGuard()).toBeCloseTo(A.difficulty.medium.homeGuard);
  });

  it(`hard weighs the defence of fronts on the player's favourite lane ×${A.profile.laneWeight}`, () => {
    const s = setup('helian', 'hard');
    const f = s.map.fronts.find((x) => x.lane && !x.key)!;
    f.owner = 'helian';
    const before = s.ai.defendScore(f, [], 1);
    s.pr.record.lanes = { [f.lane!]: 9 };
    expect(s.ai.defendScore(f, [], 1)).toBeCloseTo(before * A.profile.laneWeight);
  });
});
