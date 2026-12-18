import { describe, expect, it } from 'vitest';
import { AI_DATA, ASTROVALENT_DATA, BALANCE_DATA, CALENDAR_DATA, COMBAT_DATA, ECONOMY_DATA, MAP_DATA, TECH_DATA, UNITS_DATA } from '../src/data/load';
import { Calendar } from '../src/sim/calendar';
import { initialFog } from '../src/sim/fog';
import { Forces, type Fleet, type Place } from '../src/sim/forces';
import { generateMap } from '../src/sim/mapgen';
import { Economy } from '../src/sim/economy';
import { Frontier } from '../src/sim/frontier';
import { Research } from '../src/sim/research';
import { Covert } from '../src/sim/covert';
import { Battle } from '../src/sim/battle';
import type { FactionId } from '../src/data/types';

const CAL = new Calendar(CALENDAR_DATA);
const Y = CAL.hoursPerYear;
const C = CAL.solsPerCycle * CAL.hoursPerSol;
const STD = CALENDAR_DATA.lengths.find((l) => l.id === 'standard')!;
const K = AI_DATA.covert;

function setup(seed = 'front-a') {
  const map = generateMap(seed, MAP_DATA);
  const fog = initialFog(map, MAP_DATA);
  const forces = new Forces(map, MAP_DATA, UNITS_DATA, BALANCE_DATA, Y, fog, CALENDAR_DATA.campaignStartYear, C, COMBAT_DATA);
  forces.spawnStartForces();
  const eco = new Economy(map, ECONOMY_DATA, forces, Y, C, CALENDAR_DATA.campaignStartYear, STD, MAP_DATA.control.claimShare);
  eco.setupStart();
  const fr = new Frontier(eco, forces, UNITS_DATA.ground, ASTROVALENT_DATA);
  fr.seed();
  const rs = new Research(eco, forces, fr, TECH_DATA);
  const cv = new Covert(forces, eco, rs, fr, K);
  return { map, forces, eco, fr, rs, cv };
}
type S = ReturnType<typeof setup>;
function fleetAt(s: S, side: FactionId, place: Place, units: Record<string, number>, name = 'Test'): Fleet {
  const f = s.forces.createFleet(side, name, place);
  for (const [id, n] of Object.entries(units)) s.forces.addUnits(f, s.forces.types.idx(id), n);
  return f;
}
/** A quiet, clear (non-nebula) front with systems to spare. */
const quiet = (s: S) => s.map.fronts.find((f) => f.owner === 'none' && f.systems.length >= 20 && !f.type.startsWith('nebula'))!;
const learn = (s: S, side: FactionId, id: string) => s.rs.sides[side].done.add(id);
const offset = (p: number[], dx: number) => [p[0] + dx, p[1], p[2]] as [number, number, number];

describe('cloaking (spec: the Rajian personality ambushes from cloak)', () => {
  it('needs Early cloaking, a Rajian fleet, and a fleet holding still', () => {
    const s = setup();
    const q = quiet(s);
    const r = fleetAt(s, 'rajian', { node: q.id, sys: 1 }, { fighter: 4 });
    expect(s.cv.cloakBlock(r)).toMatch(/Needs/);
    learn(s, 'rajian', K.cloakTech);
    expect(s.cv.cloakBlock(r)).toBeNull();
    const h = fleetAt(s, 'helian', { node: q.id, sys: 2 }, { fighter: 4 });
    learn(s, 'helian', K.cloakTech);
    expect(s.cv.cloakBlock(h)).toMatch(/Only Rajian/);
    expect(s.cv.cloak(r).ok).toBe(true);
    expect(r.cloaked).toBe(true);
    expect(s.cv.cloakBlock(r)).toMatch(/Already/);
  });

  it(`is seen only within ${K.cloakDetectLy} ly of an enemy sensor`, () => {
    const s = setup();
    const q = quiet(s);
    const r = fleetAt(s, 'rajian', { node: q.id, sys: 3 }, { fighter: 4 });
    learn(s, 'rajian', K.cloakTech);
    s.cv.cloak(r);
    const p = s.forces.positionOf(r);
    expect(s.forces.canSee('helian', r, [{ pos: offset(p, K.cloakDetectLy - 1), radius: 5000 }])).toBe(true);
    expect(s.forces.canSee('helian', r, [{ pos: offset(p, K.cloakDetectLy + 1), radius: 5000 }])).toBe(false);
    // Uncloaked, the same far sensor sees it.
    r.cloaked = false;
    expect(s.forces.canSee('helian', r, [{ pos: offset(p, K.cloakDetectLy + 1), radius: 5000 }])).toBe(true);
  });

  it('an enemy fleet in the same system sees it', () => {
    const s = setup();
    const q = quiet(s);
    const r = fleetAt(s, 'rajian', { node: q.id, sys: 3 }, { fighter: 4 });
    learn(s, 'rajian', K.cloakTech);
    s.cv.cloak(r);
    const h = fleetAt(s, 'helian', { node: q.id, sys: 3 }, { fighter: 1 });
    expect(s.forces.canSee('helian', r, [{ pos: offset(s.forces.positionOf(h), 500), radius: 5000 }])).toBe(true);
  });

  it('any order uncloaks it', () => {
    const s = setup();
    const q = quiet(s);
    const r = fleetAt(s, 'rajian', { node: q.id, sys: 3 }, { fighter: 4 });
    learn(s, 'rajian', K.cloakTech);
    s.cv.cloak(r);
    s.forces.fog.rajian.set(q.id, 'visible');
    expect(s.forces.issue(r, { kind: 'move', target: { node: q.id, sys: 4 } }).ok).toBe(true);
    expect(r.cloaked).toBe(false);
    s.forces.stop(r);
    s.cv.cloak(r);
    s.forces.hold(r);
    expect(r.cloaked).toBe(false);
  });

  it('springs on what arrives, and its squads are hidden at the stealth distance until they fire', () => {
    const s = setup();
    const q = quiet(s);
    const r = fleetAt(s, 'rajian', { node: q.id, sys: 3 }, { fighter: 4 });
    s.forces.setStance(r, 'holdFire');
    learn(s, 'rajian', K.cloakTech);
    s.cv.cloak(r);
    const fights = (s.forces as unknown as { fights(f: Fleet): boolean }).fights.bind(s.forces);
    expect(fights(r)).toBe(false); // hold fire: it stays hidden
    s.forces.setStance(r, 'defensive');
    expect(fights(r)).toBe(true);
    const h = fleetAt(s, 'helian', { node: q.id, sys: 3 }, { fighter: 4 });
    const b = new Battle(9100, s.forces, q.id, 3, s.forces.now);
    s.forces.battles.push(b);
    const join = (s.forces as unknown as { joinBattle(b: Battle, f: Fleet, arriving: boolean): void }).joinBattle.bind(s.forces);
    join(b, r, false);
    join(b, h, true);
    expect(r.cloaked).toBe(false);
    const sq = b.squads.find((x) => x.fleet === r.id)!;
    const open = b.squads.find((x) => x.fleet === h.id)!;
    expect(sq.cloaked).toBe(true);
    expect(b.detectBU(sq)).toBeCloseTo(COMBAT_DATA.space.detectBU * COMBAT_DATA.craft.stealthDetectShare);
    expect(b.detectBU(open)).toBeCloseTo(COMBAT_DATA.space.detectBU);
    sq.firedAt = 1;
    expect(b.detectBU(sq)).toBeCloseTo(COMBAT_DATA.space.detectBU);
  });
});

describe('interdiction fields (spec: the Helian personality places interdiction fields on lane keys)', () => {
  function withField() {
    const s = setup();
    const r = s.forces.fleets.find((f) => f.side === 'rajian')!;
    for (const x of s.map.fronts) s.forces.surveyed.rajian.add(x.id);
    const target = s.map.fronts.find((x) => x.owner !== 'rajian' && s.forces.plan(r, r.at, { node: x.id, sys: 0 }).ok)!;
    const h = fleetAt(s, 'helian', { node: target.id, sys: 0 }, { fighter: 4 });
    return { s, r, h, target };
  }

  it(`needs Gravitic warp interdiction, a Helian fleet in a front, and ${K.fieldEnergy} energy`, () => {
    const { s, h, r } = withField();
    expect(s.cv.fieldBlock(h)).toMatch(/Needs/);
    learn(s, 'helian', K.interdictionTech);
    s.eco.stocks.helian.energy = K.fieldEnergy - 1;
    expect(s.cv.fieldBlock(h)).toMatch(/energy/);
    s.eco.stocks.helian.energy = K.fieldEnergy + 100;
    expect(s.cv.fieldBlock(h)).toBeNull();
    learn(s, 'rajian', K.interdictionTech);
    expect(s.cv.fieldBlock(r)).toMatch(/Only Helian/);
    expect(s.cv.raiseField(h).ok).toBe(true);
    expect(s.eco.stocks.helian.energy).toBeCloseTo(100);
    expect(s.cv.fieldBlock(h)).toMatch(/already/);
  });

  it(`no Rajian fold can land in the front for ${K.fieldYears} years, then it fades`, () => {
    const { s, r, h, target } = withField();
    learn(s, 'helian', K.interdictionTech);
    s.eco.stocks.helian.energy = K.fieldEnergy;
    s.cv.raiseField(h);
    const res = s.forces.plan(r, r.at, { node: target.id, sys: 0 });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toMatch(/interdiction/);
    // Helian travel is not affected.
    expect(s.forces.interdicted('helian', target.id)).toBe(false);
    s.cv.advance(s.forces.now + K.fieldYears * Y - 1);
    expect(s.forces.interdicted('rajian', target.id)).toBe(true);
    s.cv.advance(s.forces.now + K.fieldYears * Y + 1);
    expect(s.cv.fields.length).toBe(0);
    expect(s.forces.plan(r, r.at, { node: target.id, sys: 0 }).ok).toBe(true);
  });
});
