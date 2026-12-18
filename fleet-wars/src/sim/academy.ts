/**
 * The Fleet Academy (spec: Tutorial and Fleet Academy → Fleet Academy; milestone 11): a menu of
 * short scenario lessons. Each lesson sets up a situation, shows a wrong approach failing, shows
 * the right approach, then lets the player try it.
 *
 * Every lesson is a scenario in the real simulation, not a script: the wrong and the right
 * approaches are run here from the same start, and what the cadet is shown is what happened (who
 * won, what was lost, how far the morale fell). "Try it" sets up the same start as a game of its
 * own, with the lesson's goal checked as it is played. The forces and numbers are in
 * data/game.json. Hidden bonuses stay hidden: no lesson names them.
 */
import { CALENDAR_DATA } from '../data/load';
import type { AcademyLessonDef, FactionId } from '../data/types';
import type { Battle } from './battle';
import { HOME_OF } from './fog';
import { ENEMY, type Fleet, type Place } from './forces';
import type { NestWorld } from './frontier';
import { emptyProfile } from './profile';
import { Calendar } from './calendar';
import { dist } from './vec';
import { createWorld, stepSystems, type World } from './world';

export type Approach = 'wrong' | 'right';

export interface LessonRun {
  /** Did the approach do what the lesson wants? */
  success: boolean;
  /** What happened, line by line. */
  lines: string[];
}

/** A lesson's scenario: the same start for the wrong run, the right run and the cadet's try. */
export interface Scenario {
  world: World;
  side: FactionId;
  /** The cadet's fleets and the opposition, by role. */
  fleets: Record<string, Fleet>;
  places: Record<string, Place>;
  extra: Record<string, number>;
  notes: Record<string, string>;
  startHours: number;
}

export interface Lesson {
  def: AcademyLessonDef;
  /** Build the lesson's start. */
  setup(seed: string): Scenario;
  /** Play one approach out (headless). */
  apply(sc: Scenario, a: Approach): void;
  /** How long to run, at most, and when it is over. */
  maxHours: number;
  over(sc: Scenario): boolean;
  /** What happened, and whether it is what the lesson teaches. */
  judge(sc: Scenario): LessonRun;
}

// ───────────────────────────── scenario helpers ─────────────────────────────

/** A world for a lesson: no enemy AI, no campaign, the whole map charted for both sides. */
export function lessonWorld(seed: string, side: FactionId): World {
  const length = CALENDAR_DATA.lengths.find((l) => l.id === 'standard')!;
  const w = createWorld({ seed, faction: side, length, difficulty: 'easy', profile: emptyProfile() });
  w.ai.advance = () => {};
  w.campaign.advance = () => {};
  for (const f of w.map.fronts)
    for (const s of ['rajian', 'helian'] as const) {
      w.forces.surveyed[s].add(f.id);
      w.forces.fog[s].set(f.id, 'visible');
      for (const sys of w.forces.systemsOf(f.id)) w.forces.explored[s].add(sys.id);
    }
  // The opening fleets stay home, out of the lesson.
  for (const f of w.forces.fleets) w.forces.setStance(f, 'holdFire');
  return w;
}

function add(w: World, side: FactionId, name: string, at: Place, units: Record<string, number>, version = 1): Fleet {
  const f = w.forces.createFleet(side, name, at);
  for (const [id, n] of Object.entries(units)) if (n > 0) w.forces.addUnits(f, w.forces.types.idx(id), n, version);
  // Lesson fleets are under manual command (a lesson about auto hands its fleet back).
  w.autonomy.takeOver(f);
  return f;
}

const costOf = (w: World, units: Record<string, number>) => Object.entries(units).reduce((a, [id, n]) => a + w.forces.types.def(w.forces.types.idx(id)).costUC[0] * n, 0);

/** The battle a fleet fought last, finished or not. */
function battleOf(w: World, f: Fleet): Battle | undefined {
  const live = f.battle !== null ? w.forces.battle(f.battle) : undefined;
  if (live) return live;
  return [...w.forces.finished].reverse().find((x) => x.battle.fleets.has(f.id))?.battle;
}

const shipsOf = (w: World, f: Fleet) => (w.forces.fleet(f.id) ? w.forces.size(f) : 0);

/** The arena: the two closest systems of a front the cadet's side holds, so a fight starts soon. */
const sysName = (w: World, at: { node: string; sys: number }) => `${w.forces.systemsOf(at.node)[at.sys]?.name ?? 'a system'}, ${w.forces.nodeName(at.node)}`;

function arena(w: World, side: FactionId): { node: string; a: number; b: number } {
  let best = { node: '', a: 0, b: 1, d: Infinity };
  for (const f of w.map.fronts) {
    if (f.owner !== side) continue;
    const n = f.systems.length;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const d = w.forces.localDistance(f.id, i, j);
        if (d > 0 && d < best.d) best = { node: f.id, a: i, b: j, d };
      }
  }
  return best;
}

export function runScenario(l: Lesson, sc: Scenario, step = 6): void {
  let t = sc.world.forces.now;
  const end = sc.startHours + l.maxHours;
  while (t < end && !l.over(sc)) {
    t += step;
    stepSystems(sc.world, t);
  }
}

/** Set up, apply an approach, run it out, judge. */
export function playLesson(l: Lesson, a: Approach, seed: string): LessonRun {
  const sc = l.setup(seed);
  l.apply(sc, a);
  runScenario(l, sc);
  return l.judge(sc);
}

const CAL = new Calendar(CALENDAR_DATA);
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const pct = (n: number) => `${Math.round(n * 100)}%`;

// ───────────────────────────── the lessons ─────────────────────────────

type P = Record<string, unknown>;
const units = (p: P, k: string) => p[k] as Record<string, number>;

function battleLesson(def: AcademyLessonDef, opts: { setup: (w: World, sc: Scenario) => void; apply: (sc: Scenario, a: Approach) => void; judge: (sc: Scenario) => LessonRun; maxHours: number }): Lesson {
  return {
    def,
    maxHours: opts.maxHours,
    setup(seed) {
      const w = lessonWorld(seed, def.side);
      const sc: Scenario = { world: w, side: def.side, fleets: {}, places: {}, extra: {}, notes: {}, startHours: w.forces.now };
      opts.setup(w, sc);
      return sc;
    },
    apply: opts.apply,
    over(sc) {
      const f = sc.fleets.cadet;
      const b = f && battleOf(sc.world, f);
      return !!b && !!b.outcome;
    },
    judge: opts.judge,
  };
}

/** Which craft counters which: equal budgets, the wrong craft and the right one. */
function counters(def: AcademyLessonDef): Lesson {
  const p = def.params;
  return battleLesson(def, {
    maxHours: 900,
    setup(w, sc) {
      const ar = arena(w, def.side);
      const enemy = units(p, 'enemy');
      sc.places = { hold: { node: ar.node, sys: ar.a }, from: { node: ar.node, sys: ar.b } };
      sc.extra.budget = costOf(w, enemy) * (p.budgetShare as number);
      sc.fleets.enemy = add(w, ENEMY[def.side], 'Attackers', sc.places.from, enemy);
    },
    apply(sc, a) {
      const w = sc.world;
      const unit = (a === 'wrong' ? p.wrong : p.right) as string;
      const n = Math.floor(sc.extra.budget / w.forces.types.def(w.forces.types.idx(unit)).costUC[0]);
      sc.fleets.cadet = add(w, sc.side, 'Cadet Wing', sc.places.hold, { [unit]: n });
      w.forces.setStance(sc.fleets.cadet, 'defensive');
      sc.extra.start = n;
      sc.notes.unit = w.forces.types.def(w.forces.types.idx(unit)).name;
      w.forces.issue(sc.fleets.enemy, { kind: 'attackMove', target: sc.places.hold });
    },
    judge(sc) {
      const w = sc.world;
      const b = battleOf(w, sc.fleets.cadet);
      const won = b?.outcome?.winner === sc.side;
      return {
        success: won,
        lines: [
          `${fmt(sc.extra.start)} ${sc.notes.unit.toLowerCase()}s, the same budget as the attackers.`,
          won ? 'The attack is broken.' : 'The attackers win the field.',
          `Lost: ${fmt(b?.losses[sc.side] ?? 0)} of ours, ${fmt(b?.losses[ENEMY[sc.side]] ?? 0)} of theirs.`,
        ],
      };
    },
  });
}

/** Retreat before the commander is lost: the same losing fight, to the end or broken off. */
function retreat(def: AcademyLessonDef): Lesson {
  const p = def.params;
  return battleLesson(def, {
    maxHours: 900,
    setup(w, sc) {
      const ar = arena(w, def.side);
      sc.places = { hold: { node: ar.node, sys: ar.a }, from: { node: ar.node, sys: ar.b } };
      sc.fleets.enemy = add(w, ENEMY[def.side], 'Strike Group', sc.places.from, units(p, 'enemy'));
      sc.fleets.cadet = add(w, def.side, 'Cadet Squadron', sc.places.hold, units(p, 'cadet'));
      sc.extra.start = w.forces.size(sc.fleets.cadet);
    },
    apply(sc, a) {
      const w = sc.world;
      if (a === 'wrong') {
        w.autonomy.takeOver(sc.fleets.cadet);
        w.forces.setStance(sc.fleets.cadet, 'aggressive');
      } else {
        w.autonomy.handBack(sc.fleets.cadet);
        w.autonomy.setDoctrine(sc.fleets.cadet, p.doctrine as never);
      }
      w.forces.issue(sc.fleets.enemy, { kind: 'attackMove', target: sc.places.hold });
    },
    judge(sc) {
      const w = sc.world;
      const st = w.morale.state(sc.fleets.cadet);
      const left = shipsOf(w, sc.fleets.cadet);
      const alive = !!st.commander && left > 0;
      return {
        success: alive,
        lines: [
          `${fmt(left)} of ${fmt(sc.extra.start)} ships come home.`,
          alive ? `${w.morale.rankName(st.commander)} ${st.commander!.name} lives to command again.` : 'The commander dies with the squadron.',
        ],
      };
    },
  });
}

/** Holding a choke point: the same raid down the lane, met at the key or at the rich world beyond it. */
function choke(def: AcademyLessonDef): Lesson {
  const p = def.params;
  // The shortest lane route that runs through a lane key, in either direction.
  const findRoute = (w: World) => {
    const pos = (id: string) => w.map.fronts.find((f) => f.id === id)!.pos;
    let best: { from: Place; to: Place; key: Place; d: number } | null = null;
    for (const lane of w.map.lanes) {
      for (let k = 1; k < lane.order.length - 1; k++) {
        const key = w.map.fronts.find((f) => f.id === lane.order[k]);
        if (!key?.key) continue;
        for (const [fromId, toId] of [[lane.order[k + 1], lane.order[k - 1]], [lane.order[k - 1], lane.order[k + 1]]]) {
          const d = dist(pos(fromId), key.pos) + dist(key.pos, pos(toId));
          if (best && d >= best.d) continue;
          const from = { node: fromId, sys: w.forces.entriesOf(fromId)[0] ?? 0 };
          const to = { node: toId, sys: w.forces.entriesOf(toId)[0] ?? 0 };
          const probe = w.forces.createFleet(ENEMY[def.side], 'probe', from);
          w.forces.addUnits(probe, w.forces.types.idx('fighter'), 1);
          const plan = w.forces.plan(probe, probe.at, to);
          w.forces.fleets.splice(w.forces.fleets.indexOf(probe), 1);
          const pass = plan.ok ? plan.legs.find((l) => l.to.node === key.id) : undefined;
          if (pass) best = { from, to, key: { ...pass.to }, d };
        }
      }
    }
    return best;
  };
  return {
    def,
    maxHours: 250000,
    setup(seed) {
      const w = lessonWorld(seed, def.side);
      const r = findRoute(w)!;
      const sc: Scenario = { world: w, side: def.side, fleets: {}, places: { from: r.from, to: r.to, key: r.key }, extra: {}, notes: {}, startHours: w.forces.now };
      sc.fleets.enemy = add(w, ENEMY[def.side], 'Lane Raiders', r.from, units(p, 'raiders'));
      w.forces.setStance(sc.fleets.enemy, 'aggressive');
      return sc;
    },
    apply(sc, a) {
      const w = sc.world;
      const at = a === 'wrong' ? sc.places.to : sc.places.key;
      sc.fleets.cadet = add(w, sc.side, 'Picket', at, units(p, 'picket'));
      w.forces.setStance(sc.fleets.cadet, 'defensive');
      w.forces.issue(sc.fleets.enemy, { kind: 'move', target: sc.places.to });
      sc.extra.reached = -1;
    },
    over(sc) {
      const w = sc.world;
      const e = sc.fleets.enemy;
      if (sc.extra.reached < 0 && w.forces.fleet(e.id) && !e.transit && e.at.node === sc.places.to.node && w.forces.size(e) > 0) sc.extra.reached = w.forces.now;
      const b = battleOf(w, sc.fleets.cadet);
      return (!!b && !!b.outcome) || sc.extra.reached >= 0;
    },
    judge(sc) {
      const w = sc.world;
      const b = battleOf(w, sc.fleets.cadet);
      const where = b ? w.forces.nodeName(b.node) : 'nowhere';
      const reached = b ? b.node === sc.places.to.node : sc.extra.reached >= 0;
      return {
        success: !reached,
        lines: [
          `The raid is met at ${where}.`,
          reached ? `The raiders reach ${w.forces.nodeName(sc.places.to.node)} and its worlds come under fire.` : `${w.forces.nodeName(sc.places.to.node)} never sees them: the key holds the lane shut.`,
          `${w.forces.nodeName(sc.places.key.node)} is a poor front, but a lane key: it earns reputation every year it is held, and every raid down the lane must pass it.`,
        ],
      };
    },
  };
}

/** Ground lessons: a detachment lands on a nest world. */
function groundLesson(def: AcademyLessonDef, opts: { pick: (sc: Scenario, a: Approach) => { world: NestWorld; backing: boolean } }): Lesson {
  const p = def.params;
  return {
    def,
    maxHours: 3000,
    setup(seed) {
      const w = lessonWorld(seed, def.side);
      return { world: w, side: def.side, fleets: {}, places: {}, extra: {}, notes: {}, startHours: w.forces.now };
    },
    apply(sc, a) {
      const w = sc.world;
      const { world: nw, backing } = opts.pick(sc, a);
      const at = { node: nw.node, sys: nw.sys };
      sc.places.target = at;
      const det = add(w, sc.side, 'Landing Detachment', at, units(p, 'detachment'));
      w.frontier.cargo.set(det.id, Object.entries(units(p, 'troops')).map(([unit, count]) => ({ unit: unit as never, count, level: 0 })));
      if (backing) sc.fleets.escort = add(w, sc.side, 'Orbital Escort', at, units(p, 'escort'));
      sc.fleets.cadet = det;
      w.frontier.scout(det);
      const nest = nw.nests.find((n) => !n.cleared)!;
      sc.extra.troops = Object.values(units(p, 'troops')).reduce((x, y) => x + y, 0);
      sc.extra.nest = nest.size;
      const r = w.frontier.land(det, { kind: 'nest', nest: nest.id });
      sc.extra.landed = r.ok ? 1 : 0;
    },
    over(sc) {
      return !!sc.world.frontier.finished.find((b) => b.node === sc.places.target.node && b.sys === sc.places.target.sys);
    },
    judge(sc) {
      const w = sc.world;
      const b = w.frontier.finished.find((x) => x.node === sc.places.target.node && x.sys === sc.places.target.sys);
      const won = b?.outcome?.winner === 'attacker';
      const nw = w.frontier.nestWorld(sc.places.target.node, sc.places.target.sys)!;
      const sp = w.frontier.species(nw.species);
      return {
        success: won,
        lines: [
          `${fmt(sc.extra.troops)} troops land on a nest of ${fmt(sc.extra.nest)} ${sp.name} (threat ${sp.threat}) at ${w.forces.placeName(sc.places.target)}.`,
          won ? 'The nest is cleared.' : `The landing fails${b?.outcome?.reason ? `: ${b.outcome.reason}` : ''}.`,
          `Troops lost: ${fmt(b?.attacker.lost ?? 0)} (${pct((b?.attacker.lost ?? 0) / Math.max(1, sc.extra.troops))}).`,
        ],
      };
    },
  };
}

/** Nest worlds the lesson can use: no guardian, nests of the given threat. */
function nestWorlds(w: World, threat: (t: number) => boolean): NestWorld[] {
  return [...w.frontier.worlds.values()]
    .filter((nw) => nw.nests.some((n) => !n.cleared) && !w.frontier.guardianAt(nw.node, nw.sys) && threat(w.frontier.species(nw.species).threat) && !w.economy.settlementAt(nw.node, nw.sys))
    .sort((a, b) => a.nests.reduce((x, n) => x + n.size, 0) - b.nests.reduce((x, n) => x + n.size, 0));
}

/** Fleet morale, distance and supply: three years on station near the base or far beyond it. */
function distance(def: AcademyLessonDef): Lesson {
  const p = def.params;
  return {
    def,
    maxHours: (p.years as number) * CAL.hoursPerYear,
    setup(seed) {
      const w = lessonWorld(seed, def.side);
      return { world: w, side: def.side, fleets: {}, places: {}, extra: {}, notes: {}, startHours: w.forces.now };
    },
    apply(sc, a) {
      const w = sc.world;
      const home = w.forces.placePos({ node: HOME_OF[sc.side], sys: 0 });
      const fronts = w.map.fronts.slice().sort((x, y) => dist(x.pos, home) - dist(y.pos, home));
      const far = fronts.filter((x) => x.owner !== ENEMY[sc.side]);
      const f = a === 'wrong' ? far[far.length - 1] ?? fronts[fronts.length - 1] : fronts.find((x) => x.owner === sc.side) ?? fronts[0];
      const at = { node: f.id, sys: Math.max(0, f.systems.findIndex((s) => s.primary)) };
      sc.places.station = at;
      sc.fleets.cadet = add(w, sc.side, 'Station Fleet', at, units(p, 'fleet'));
      w.forces.setStance(sc.fleets.cadet, 'holdFire');
      w.autonomy.takeOver(sc.fleets.cadet);
      sc.extra.start = w.morale.state(sc.fleets.cadet).morale;
      sc.extra.ly = dist(f.pos, home);
    },
    over: () => false,
    judge(sc) {
      const w = sc.world;
      const m = w.morale.state(sc.fleets.cadet).morale;
      const ok = m >= (p.keepAbove as number);
      const base = w.morale.baseOf(sc.fleets.cadet);
      return {
        success: ok,
        lines: [
          `${p.years} years on station at ${w.forces.placeName(sc.places.station)}, ${fmt(base?.d ?? sc.extra.ly)} ly from the nearest base.`,
          `Fleet morale ${pct(sc.extra.start)} → ${pct(m)}.`,
          ok ? 'In reach of a base with a yard or depot, the crews hold steady.' : 'Far beyond its base the fleet frays a little more each year it stays away.',
        ],
      };
    },
  };
}

/** The Quicksilver Lepidex swarm: fire on it where it finds you, or lure it away and stay clear. */
function lepidex(def: AcademyLessonDef): Lesson {
  const p = def.params;
  return {
    def,
    maxHours: p.hours as number,
    setup(seed) {
      const w = lessonWorld(seed, def.side);
      const fr = w.frontier as unknown as { nebulaFronts(): { id: string; systems: { primary?: boolean }[]; pos: [number, number, number] }[]; spawn(k: string, node: string, sys: number): { id: number } };
      const neb = fr.nebulaFronts()[0];
      const sys = Math.max(0, neb.systems.findIndex((s) => s.primary));
      const at = { node: neb.id, sys };
      fr.spawn('lepidex', neb.id, sys);
      const sc: Scenario = { world: w, side: def.side, fleets: {}, places: { swarm: at }, extra: {}, notes: {}, startHours: w.forces.now };
      sc.fleets.cadet = add(w, def.side, 'Survey Fleet', at, units(p, 'fleet'));
      // A picket a long way off, to vent the surge from.
      const far = w.map.fronts.filter((f) => f.id !== neb.id).sort((a, b) => Math.abs(dist(a.pos, neb.pos) - (p.lureLy as number)) - Math.abs(dist(b.pos, neb.pos) - (p.lureLy as number)))[0];
      sc.places.lure = { node: far.id, sys: Math.max(0, far.systems.findIndex((s) => s.primary)) };
      sc.fleets.picket = add(w, def.side, 'Lure Picket', sc.places.lure, { recon: 1 });
      w.economy.stocks[def.side].energy += 1e6;
      return sc;
    },
    apply(sc, a) {
      const w = sc.world;
      if (a === 'wrong') {
        w.forces.setStance(sc.fleets.cadet, 'aggressive');
        w.autonomy.takeOver(sc.fleets.cadet);
      } else {
        w.frontier.lure(sc.fleets.picket);
        w.forces.setStance(sc.fleets.cadet, 'holdFire');
        const home = { node: HOME_OF[sc.side], sys: 0 };
        w.forces.issue(sc.fleets.cadet, { kind: 'move', target: home });
      }
    },
    over: () => false,
    judge(sc) {
      const w = sc.world;
      const s = w.frontier.strikes.get(sc.fleets.cadet.id);
      const stage = s?.stage ?? 0;
      const lost = ['', 'shields', 'shields and weapons', 'shields, weapons and engines'][Math.min(3, stage)];
      return {
        success: stage === 0,
        lines: [stage ? `The swarm settles on the fleet: ${lost} down.` : 'The swarm turns to the surge; the fleet is untouched.', stage ? 'Firing on it only drove it into a frenzy.' : `The lure cost ${fmt(w.frontier.data.roamers.lepidex.surge.lureEnergy)} TJ of energy.`],
      };
    },
  };
}

/** Running several fronts with auto fleets: a raid on the front you are not watching. */
function autoFronts(def: AcademyLessonDef): Lesson {
  const p = def.params;
  return {
    def,
    maxHours: p.hours as number,
    setup(seed) {
      const w = lessonWorld(seed, def.side);
      // A front of ours: the fleet at one system, the raiders slip into another.
      const ar = arena(w, def.side);
      const sc: Scenario = { world: w, side: def.side, fleets: {}, places: { a: { node: ar.node, sys: ar.a }, b: { node: ar.node, sys: ar.b } }, extra: { unopposed: 0 }, notes: {}, startHours: w.forces.now };
      sc.fleets.enemy = add(w, ENEMY[def.side], 'Raiders', sc.places.b, units(p, 'raiders'));
      w.forces.setStance(sc.fleets.enemy, 'holdFire');
      return sc;
    },
    apply(sc, a) {
      const w = sc.world;
      sc.fleets.cadet = add(w, sc.side, 'Front Fleet', sc.places.a, units(p, 'fleet'));
      if (a === 'wrong') w.autonomy.takeOver(sc.fleets.cadet);
      else {
        w.autonomy.handBack(sc.fleets.cadet);
        w.autonomy.setDoctrine(sc.fleets.cadet, 'aggressive');
        w.autonomy.addGoal(sc.fleets.cadet, { kind: 'hold', node: sc.places.a.node });
      }
    },
    over(sc) {
      const w = sc.world;
      const e = sc.fleets.enemy;
      if (w.forces.fleet(e.id) && w.forces.size(e) > 0 && e.battle === null) sc.extra.unopposed = w.forces.now - sc.startHours;
      const b = battleOf(w, sc.fleets.cadet);
      return !!b && !!b.outcome;
    },
    judge(sc) {
      const w = sc.world;
      const b = battleOf(w, sc.fleets.cadet);
      const met = !!b;
      const sols = sc.extra.unopposed / CAL.hoursPerSol;
      return {
        success: met && b!.outcome?.winner === sc.side,
        lines: [
          met ? `The raiders in ${sysName(w, sc.places.b)} are found and fought after ${fmt(sols)} sols.` : `The raiders sit in ${sysName(w, sc.places.b)} unopposed for ${fmt(sols)} sols while the fleet waits in ${sysName(w, sc.places.a)} for orders.`,
          met ? (b!.outcome?.winner === sc.side ? 'The raid is broken.' : 'The fight goes badly.') : 'A fleet on manual does nothing it is not told to.',
        ],
      };
    },
  };
}

export function lessons(defs: AcademyLessonDef[]): Lesson[] {
  return defs.map((d) => {
    switch (d.kind) {
      case 'counters':
        return counters(d);
      case 'choke':
        return choke(d);
      case 'skip':
        return groundLesson(d, {
          pick: (sc, a) => {
            const hi = nestWorlds(sc.world, (t) => t >= (d.params.hardThreat as number));
            const lo = nestWorlds(sc.world, (t) => t <= (d.params.easyThreat as number));
            return { world: a === 'wrong' ? hi[hi.length - 1] : lo[0], backing: true };
          },
        });
      case 'backing':
        return groundLesson(d, {
          pick: (sc, a) => {
            const list = nestWorlds(sc.world, (t) => t === (d.params.threat as number));
            return { world: list[Math.floor(list.length / 2)], backing: a === 'right' };
          },
        });
      case 'distance':
        return distance(d);
      case 'lepidex':
        return lepidex(d);
      case 'auto':
        return autoFronts(d);
      case 'retreat':
        return retreat(d);
    }
  });
}
