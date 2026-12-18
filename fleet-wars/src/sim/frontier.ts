/**
 * Ground war and Astrovalents (spec: Ground forces, Astrovalents, Worlds and colonization; milestone 5).
 *
 * Ground war: scouts, infiltrators and defenders are trained at barracks, carried by ships with
 * troop space (dropships and warships), and land on a world to clear Astrovalent nests or to beat
 * an enemy world's defenders. The fight resolves on the world panel in rounds of one sol: both
 * sides deal damage (the space damage rule, scaled by unit level, orbital backing and scouts),
 * losses lower morale, and both sides draw materials, energy and capital. A side loses when its
 * morale, its troops or its supplies run out. A beaten enemy world is held for 6 cycles, then
 * changes hands and keeps its class.
 *
 * Astrovalents: nests on most unowned worlds (hidden until the system is explored), creatures
 * guarding systems in open space, and roaming swarms. Control is the share of a world's nests
 * cleared. The Quicksilver Lepidex swarm forms near nebulae where energy surges, heads for the
 * surge, and strips fleets (shields, then weapons, then engines) and stations; tranquilizer beams
 * disperse it. The Celestial Acolyte cannot be beaten before Phase 3.
 *
 * Fixed rules are those the spec states; every number comes from data (units.json ground section,
 * astrovalents.json) and is proposed there.
 */
import type { AstrovalentData, Cost, FactionId, GroundData, GroundStats, GroundUnitId, SpeciesDef } from '../data/types';
import { addStack, type Economy, type FrontierHooks, type Settlement, type Stack } from './economy';
import { ENEMY, type Fleet, type Forces, type OrderResult, type Place } from './forces';
import { createRng, type Rng } from './rng';
import { dist, type Vec3 } from './vec';

const SIDES: FactionId[] = ['rajian', 'helian'];
const key = (node: string, sys: number) => `${node}:${sys}`;

// ───────────────────────────── records ─────────────────────────────

export interface Nest {
  id: number;
  /** Creatures now. */
  size: number;
  /** Creatures when first found (growth is capped against it). */
  start: number;
  hive: boolean;
  cleared: boolean;
}

export interface NestWorld {
  node: string;
  sys: number;
  body: number;
  species: string;
  nests: Nest[];
}

export interface Guardian {
  id: number;
  node: string;
  sys: number;
  species: string;
  health: number;
  max: number;
  /** Damage dealt to it by each side, for the reward. */
  dealt: Record<FactionId, number>;
}

export type RoamerKind = 'lepidex' | 'acolyte';
export interface Roamer {
  id: number;
  kind: RoamerKind;
  name: string;
  health: number;
  max: number;
  /** Where it is (or left from), and where it is going. */
  node: string;
  sys: number;
  pos: Vec3;
  travel: { to: Place; from: Vec3; toPos: Vec3; depart: number; arrive: number } | null;
  /** A lure or surge it answers before picking stations and fleets. */
  lure: Place | null;
  born: number;
  frenzy: number;
  strip: number;
  dealt: Record<FactionId, number>;
}

/** Lepidex damage to one fleet: 1 shields down, 2 weapons down, 3 engines down. */
export interface FleetStrike {
  progress: number;
  stage: number;
  /** When the swarm last touched it (the fleet recovers a while after). */
  touched: number;
}

export type GroundUnitKind = GroundUnitId | 'militia' | 'creature';
export interface GroundStack {
  unit: GroundUnitKind;
  count: number;
  level: number;
  /** Drawn from the population (militia and the defender branch): losses cost population. */
  levy: boolean;
}

export type GroundSideId = FactionId | 'astrovalent';
export interface GroundForce {
  side: GroundSideId;
  stacks: GroundStack[];
  morale: number;
  /** Troops at the start, for morale. */
  start: number;
  lost: number;
  /** The fleet that landed it (attackers), for backing and re-embarking. */
  fleet: number | null;
}

export type GroundTarget =
  | { kind: 'nest'; nest: number }
  | { kind: 'world'; settlement: number }
  | { kind: 'occupation'; settlement: number }
  | { kind: 'raid'; settlement: number; nest: number };

export interface GroundBattle {
  id: number;
  node: string;
  sys: number;
  body: number;
  name: string;
  target: GroundTarget;
  species: string | null;
  attacker: GroundForce;
  defender: GroundForce;
  startedAt: number;
  rounds: number;
  /** Local stores of a cut-off world. */
  stores: Cost | null;
  log: string[];
  outcome: { winner: 'attacker' | 'defender'; reason: string } | null;
}

export interface Occupation {
  settlement: number;
  side: FactionId;
  troops: Stack[];
  done: number;
}

export interface FrontierEvent {
  hours: number;
  side: FactionId;
  text: string;
  place?: Place;
  alert?: boolean;
  ground?: number;
}

/** What one round of ground combat decided (exported for tests). */
export interface RoundResult {
  attackerLosses: number;
  defenderLosses: number;
}

// ───────────────────────────── the frontier ─────────────────────────────

export class Frontier implements FrontierHooks {
  readonly worlds = new Map<string, NestWorld>();
  readonly guardians: Guardian[] = [];
  readonly roamers: Roamer[] = [];
  readonly battles: GroundBattle[] = [];
  readonly finished: GroundBattle[] = [];
  readonly occupations: Occupation[] = [];
  readonly cargo = new Map<number, Stack[]>();
  readonly strikes = new Map<number, FleetStrike>();
  readonly scouted: Record<FactionId, Set<string>> = { rajian: new Set(), helian: new Set() };
  readonly avCores: Record<FactionId, number> = { rajian: 0, helian: 0 };
  readonly events: FrontierEvent[] = [];
  /** Research installs this (milestone 6): experience and reputation for clearing Astrovalents. */
  onReward: (side: FactionId, kind: 'nest' | 'guardian' | 'roamer', threat: number) => void = () => {};
  /** Energy surge near each nebula front (TJ, decaying). */
  readonly surge = new Map<string, number>();
  /** Where surges came from in the last while: swarms head for the biggest. */
  private sources: { place: Place; amount: number; at: number }[] = [];
  now = 0;
  private nextId = 1;
  private solAt = 0;
  private rng: Rng;
  private nodePos = new Map<string, Vec3>();
  private speciesById = new Map<string, SpeciesDef>();

  constructor(
    readonly economy: Economy,
    readonly forces: Forces,
    readonly ground: GroundData,
    readonly data: AstrovalentData,
  ) {
    for (const s of data.species) this.speciesById.set(s.id, s);
    for (const f of economy.map.fronts) this.nodePos.set(f.id, f.pos);
    for (const h of economy.map.homeworlds) this.nodePos.set(h.id, h.pos);
    this.rng = createRng(`${economy.map.seed}:frontier`);
    this.now = economy.now;
    this.solAt = this.now;
    economy.frontier = this;
    economy.ground = ground;
    forces.fleetShield = (id) => ((this.strikes.get(id)?.stage ?? 0) >= 1 ? 0 : 1);
    forces.fleetWeapons = (id) => ((this.strikes.get(id)?.stage ?? 0) >= 2 ? 0 : 1);
    forces.engineLocked = (f) => (this.strikes.get(f.id)?.stage ?? 0) >= 3;
    forces.orderDelay = (f) => (f.transit ? 0 : this.liveEffect(f.at.node, f.at.sys, 'orderDelayHours'));
    forces.revealAll = (node, sys) => this.liveEffect(node, sys, 'revealsCloaked') > 0;
    forces.onEnergyUse = (_side, at, amount) => this.addSurge(at, amount);
  }

  species(id: string): SpeciesDef {
    const s = this.speciesById.get(id);
    if (!s) throw new Error(`unknown species ${id}`);
    return s;
  }
  phaseThreat(): number {
    const p = this.economy.phase();
    return this.data.phaseThreat[Math.min(p, this.data.phaseThreat.length - 1)];
  }
  private posOf(p: Place): Vec3 {
    return this.economy.systemsOf(p.node)[p.sys]?.pos ?? this.nodePos.get(p.node)!;
  }
  private log(side: FactionId, text: string, place?: Place, extra: { alert?: boolean; ground?: number } = {}): void {
    this.events.push({ hours: this.now, side, text, place, ...extra });
    if (this.events.length > 200) this.events.splice(0, this.events.length - 200);
  }

  // ───────────────────────────── setup ─────────────────────────────

  /** Roll nests on every unsettled world and guardians in debris and nebula fronts (call after setupStart). */
  seed(): void {
    const n = this.data.nests;
    const seed = this.economy.map.seed;
    for (const f of this.economy.map.fronts) {
      const held = f.owner === 'rajian' || f.owner === 'helian';
      f.systems.forEach((sys, i) => {
        const w = sys.role === 'world' ? this.economy.worldBody(f.id, i) : null;
        if (w && !this.economy.settlementAt(f.id, i)) {
          const rng = createRng(`${seed}:nest:${sys.id}`);
          if (rng.chance(n.worldChance)) {
            const volcanic = this.economy.bodies(f.id, i).bodies.some((b) => b.type === 'volcanic');
            const weights: Record<string, number> = {};
            for (const s of this.data.species) {
              if (s.weight <= 0 || !s.creature) continue;
              const fits = s.habitat.includes('planet') || (volcanic && s.habitat.includes('volcanic'));
              if (!fits) continue;
              if (held && s.threat > n.startFrontMaxThreat) continue;
              weights[s.id] = s.weight * (f.lane === null ? Math.pow(n.deepThreatBias, s.threat - 1) : 1);
            }
            const sp = this.species(rng.weighted(weights));
            const count = rng.int(n.perWorld[0], n.perWorld[1]);
            const nests: Nest[] = [];
            for (let k = 0; k < count; k++) {
              const hive = !!sp.hive && k === 0;
              const size = Math.round(rng.range(sp.nestSize![0], sp.nestSize![1]) * (hive ? sp.hive!.sizeMultiplier : 1));
              nests.push({ id: this.nextId++, size, start: size, hive, cleared: false });
            }
            this.worlds.set(key(f.id, i), { node: f.id, sys: i, body: w.index, species: sp.id, nests });
          }
        }
        // Guardians in open space: never in the fronts an empire starts holding.
        if (held) return;
        const nebula = this.data.space.nebulaTypes.includes(f.type);
        const debris = this.data.space.debrisTypes.includes(f.type);
        if (!nebula && !debris) return;
        const sp = this.data.species.find((s) => s.guardian && (nebula ? s.habitat.includes('nebula') : s.habitat.includes('debris')));
        if (!sp) return;
        const rng = createRng(`${seed}:guardian:${sys.id}`);
        if (!rng.chance(sp.guardian!.chance)) return;
        this.guardians.push({ id: this.nextId++, node: f.id, sys: i, species: sp.id, health: sp.guardian!.health, max: sp.guardian!.health, dealt: { rajian: 0, helian: 0 } });
      });
    }
  }

  // ───────────────────────────── queries ─────────────────────────────

  nestWorld(node: string, sys: number): NestWorld | undefined {
    return this.worlds.get(key(node, sys));
  }
  liveNests(node: string, sys: number): Nest[] {
    return this.nestWorld(node, sys)?.nests.filter((n) => !n.cleared) ?? [];
  }
  /** Spec: Astrovalent control is the share of a world's nests that have been cleared. */
  controlOf(node: string, sys: number): number {
    const w = this.nestWorld(node, sys);
    if (!w || !w.nests.length) return 1;
    return w.nests.filter((n) => n.cleared).length / w.nests.length;
  }
  /** Nests are hidden until the system is explored (spec: hidden until the front is scouted). */
  nestsVisible(side: FactionId, node: string, sys: number): boolean {
    const s = this.economy.systemsOf(node)[sys];
    return !!s && (this.forces.explored[side].has(s.id) || !!this.economy.settlements.find((x) => x.side === side && x.node === node && x.sys === sys));
  }
  /** Details (nest strength, defenders, stores) need scouts on the world, or a settlement of one's own there. */
  detailsVisible(side: FactionId, node: string, sys: number): boolean {
    return this.scouted[side].has(key(node, sys)) || !!this.economy.settlements.find((x) => x.side === side && x.node === node && x.sys === sys);
  }
  guardianAt(node: string, sys: number): Guardian | undefined {
    return this.guardians.find((g) => g.node === node && g.sys === sys && g.health > 0);
  }
  battleAt(node: string, sys: number): GroundBattle | undefined {
    return this.battles.find((b) => !b.outcome && b.node === node && b.sys === sys);
  }
  battle(id: number): GroundBattle | undefined {
    return this.battles.find((b) => b.id === id) ?? this.finished.find((b) => b.id === id);
  }
  occupationOf(s: Settlement): Occupation | undefined {
    return this.occupations.find((o) => o.settlement === s.id);
  }
  /** A species ability that is live in this system (its world still holds nests): the value, or 0. */
  liveEffect(node: string, sys: number, k: 'orderDelayHours' | 'moraleLossPerYear' | 'revealsCloaked'): number {
    const w = this.nestWorld(node, sys);
    if (!w || !w.nests.some((n) => !n.cleared)) return 0;
    const v = this.species(w.species)[k];
    return typeof v === 'boolean' ? (v ? 1 : 0) : (v ?? 0);
  }

  settleBlock(side: FactionId, node: string, sys: number): string | null {
    if (this.guardianAt(node, sys)) return `${this.species(this.guardianAt(node, sys)!.species).name} guard this system.`;
    if (this.economy.worldBody(node, sys)) {
      const need = this.economy.data.worldClasses.list[0].control;
      if (this.controlOf(node, sys) < need - 1e-9) return `Clear the nests first: an outpost needs ${Math.round(need * 100)}% Astrovalent control.`;
    }
    void side;
    return null;
  }

  yieldShare(s: Settlement): number {
    if (this.occupations.some((o) => o.settlement === s.id)) return 0;
    const c = this.ground.captured;
    if (s.capturedAt !== null && s.morale < c.recoverAt) return c.yieldShare;
    return 1;
  }

  // ───────────────────────────── troops and transport ─────────────────────────────

  /** Troop space of a fleet: each ship's V1 troop figure (spec: Cost, crew and troops). */
  capacity(f: Fleet): number {
    let n = 0;
    f.counts.forEach((c, t) => {
      const tr = this.forces.types.def(t).troops;
      if (c && tr) n += c * tr[0];
    });
    return n;
  }
  aboard(f: Fleet): Stack[] {
    let list = this.cargo.get(f.id);
    if (!list) {
      list = [];
      this.cargo.set(f.id, list);
    }
    return list;
  }
  carried(f: Fleet): number {
    return (this.cargo.get(f.id) ?? []).reduce((a, s) => a + s.count, 0);
  }

  private here(f: Fleet, s: Settlement): boolean {
    return !f.transit && f.at.node === s.node && f.at.sys === s.sys;
  }

  embark(f: Fleet, s: Settlement, unit: GroundUnitId, count: number): OrderResult {
    if (f.side !== s.side) return { ok: false, reason: 'Not your world.' };
    if (!this.here(f, s)) return { ok: false, reason: 'The fleet must be in the system.' };
    if (this.occupationOf(s)) return { ok: false, reason: 'The world is occupied.' };
    const st = s.troops.find((x) => x.unit === unit);
    const room = this.capacity(f) - this.carried(f);
    const n = Math.min(count, st?.count ?? 0, room);
    if (n <= 0) return { ok: false, reason: room <= 0 ? 'No troop space left: add dropships or warships.' : 'No such troops here.' };
    st!.count -= n;
    if (st!.count <= 0) s.troops.splice(s.troops.indexOf(st!), 1);
    addStack(this.aboard(f), unit, n, st!.level);
    return { ok: true };
  }

  disembark(f: Fleet, s: Settlement, unit: GroundUnitId, count: number): OrderResult {
    if (f.side !== s.side) return { ok: false, reason: 'Not your world.' };
    if (!this.here(f, s)) return { ok: false, reason: 'The fleet must be in the system.' };
    const list = this.aboard(f);
    const st = list.find((x) => x.unit === unit);
    const n = Math.min(count, st?.count ?? 0);
    if (n <= 0) return { ok: false, reason: 'No such troops aboard.' };
    st!.count -= n;
    if (st!.count <= 0) list.splice(list.indexOf(st!), 1);
    addStack(s.troops, unit, n, st!.level);
    return { ok: true };
  }

  /** Orbit is held by `side`: own ships present and no enemy fleet or guardian in the system. */
  private orbitBlock(side: FactionId, node: string, sys: number): string | null {
    if (this.forces.fleets.some((o) => o.side === ENEMY[side] && !o.transit && o.at.node === node && o.at.sys === sys && this.forces.size(o) > 0))
      return 'Win control of the system’s space first: an enemy fleet is here.';
    if (this.guardianAt(node, sys)) return `Win control of the system’s space first: ${this.species(this.guardianAt(node, sys)!.species).name} guard it.`;
    return null;
  }

  /** Scouts land quietly and reveal the world's nests, defenders, levels and stores. */
  scout(f: Fleet): OrderResult {
    if (f.transit) return { ok: false, reason: 'The fleet must be in a system.' };
    const sc = (this.cargo.get(f.id) ?? []).find((x) => x.unit === 'scout');
    if (!sc || sc.count <= 0) return { ok: false, reason: 'No scouts aboard.' };
    this.scouted[f.side].add(key(f.at.node, f.at.sys));
    this.economy.logEvent(f.side, `Scouts survey ${this.forces.placeName(f.at)}.`, f.at);
    return { ok: true };
  }

  landBlock(f: Fleet, target: GroundTarget): string | null {
    if (f.transit || f.battle !== null) return 'The fleet must be in orbit and out of battle.';
    const aboard = this.cargo.get(f.id) ?? [];
    if (!aboard.some((x) => x.unit === 'infiltrator' && x.count >= 1)) return 'No infiltrators aboard.';
    const block = this.orbitBlock(f.side, f.at.node, f.at.sys);
    if (block) return block;
    if (this.battleAt(f.at.node, f.at.sys)) return 'A ground battle is already under way here.';
    if (target.kind === 'nest') {
      const w = this.nestWorld(f.at.node, f.at.sys);
      const n = w?.nests.find((x) => x.id === target.nest);
      if (!w || !n || n.cleared) return 'No such nest.';
      if (!this.nestsVisible(f.side, f.at.node, f.at.sys)) return 'Explore the system first.';
    } else {
      const s = this.economy.settlements.find((x) => x.id === target.settlement);
      if (!s || s.node !== f.at.node || s.sys !== f.at.sys || s.kind !== 'world') return 'No such world here.';
      const occ = this.occupationOf(s);
      if (target.kind === 'world' && (s.side === f.side || occ)) return 'Not an enemy world.';
      if (target.kind === 'occupation' && (!occ || occ.side === f.side || s.side !== f.side)) return 'Not occupied by the enemy.';
    }
    return null;
  }

  /** Land every infiltrator and scout aboard on a target in the fleet's system. */
  land(f: Fleet, target: GroundTarget): OrderResult {
    const block = this.landBlock(f, target);
    if (block) return { ok: false, reason: block };
    const aboard = this.aboard(f);
    const stacks: GroundStack[] = aboard.filter((x) => x.unit !== 'defender' && x.count >= 1).map((x) => ({ unit: x.unit, count: x.count, level: x.level, levy: false }));
    for (const x of aboard.filter((y) => y.unit !== 'defender')) aboard.splice(aboard.indexOf(x), 1);
    const node = f.at.node, sys = f.at.sys;
    let defender: GroundForce;
    let species: string | null = null;
    let body = 0, name = this.forces.placeName(f.at);
    let stores: Cost | null = null;
    if (target.kind === 'nest') {
      const w = this.nestWorld(node, sys)!;
      const n = w.nests.find((x) => x.id === target.nest)!;
      species = w.species;
      body = w.body;
      name = this.economy.bodies(node, sys).bodies[w.body].name;
      defender = { side: 'astrovalent', stacks: [{ unit: 'creature', count: n.size, level: 1, levy: false }], morale: this.ground.morale.nestMorale, start: n.size, lost: 0, fleet: null };
      // Warbeast Drakari: heavy losses for landing forces.
      const loss = this.species(w.species).landingLoss ?? 0;
      if (loss > 0) for (const s of stacks) s.count *= 1 - loss;
    } else {
      const s = this.economy.settlements.find((x) => x.id === target.settlement)!;
      body = s.body;
      name = s.name;
      if (target.kind === 'world') {
        defender = this.garrison(s);
        if (!this.economy.isSupplied(s)) stores = this.localStores(s);
      } else {
        const occ = this.occupationOf(s)!;
        const st = occ.troops.map((x) => ({ unit: x.unit as GroundUnitKind, count: x.count, level: x.level, levy: false }));
        defender = { side: occ.side, stacks: st, morale: this.ground.morale.attackerMorale, start: st.reduce((a, x) => a + x.count, 0), lost: 0, fleet: null };
      }
    }
    const startA = stacks.reduce((a, x) => a + x.count, 0);
    const b: GroundBattle = {
      id: this.nextId++, node, sys, body, name, target, species,
      attacker: { side: f.side, stacks, morale: this.ground.morale.attackerMorale, start: startA, lost: 0, fleet: f.id },
      defender, startedAt: this.now, rounds: 0, stores, log: [], outcome: null,
    };
    this.battles.push(b);
    const what = target.kind === 'nest' ? `a ${this.species(species!).name} nest on ${name}` : name;
    b.log.push(`${Math.round(startA).toLocaleString('en-US')} troops land against ${what}.`);
    this.log(f.side, `Ground battle on ${name}: ${Math.round(startA).toLocaleString('en-US')} troops land against ${what}.`, { node, sys }, { alert: true, ground: b.id });
    if (target.kind !== 'nest') {
      const s = this.economy.settlements.find((x) => x.id === target.settlement)!;
      this.log(s.side === f.side ? ENEMY[f.side] : s.side, `Ground battle on ${name}: enemy infiltrators have landed.`, { node, sys }, { alert: true, ground: b.id });
    }
    return { ok: true };
  }

  /** A world's defence: militia (0.1%) or the defender branch (1%), plus every built unit based there. */
  garrison(s: Settlement): GroundForce {
    const g = this.ground;
    const branch = s.buildings.includes(g.branch.building);
    const levy = s.population * (branch ? g.branch.share : g.militia.share);
    const stacks: GroundStack[] = [{ unit: branch ? g.branch.unit : 'militia', count: levy, level: 1, levy: true }];
    for (const t of s.troops) stacks.push({ unit: t.unit, count: t.count, level: t.level, levy: false });
    const start = stacks.reduce((a, x) => a + x.count, 0);
    return { side: s.side, stacks, morale: s.morale, start, lost: 0, fleet: null };
  }

  /** Stores a cut-off world fights on, sized by its population (more with a rations store). */
  localStores(s: Settlement): Cost {
    const l = this.ground.supply.localStores;
    const k = (s.population / 1e6) * (s.buildings.includes('rations_store') ? l.rationsStoreMultiplier : 1);
    return { materials: l.perMillionPeople.materials * k, capital: l.perMillionPeople.capital * k, energy: l.perMillionPeople.energy * k };
  }

  // ───────────────────────────── the world panel simulation ─────────────────────────────

  private baseStats(u: GroundUnitKind, species: string | null): GroundStats {
    if (u === 'militia') return this.ground.militia.stats;
    if (u === 'creature') return this.species(species!).creature!;
    return this.ground.units.find((x) => x.id === u)!.stats;
  }

  /** Orbital backing for a side in this system (spec: friendly ships in orbit multiply attack, defense and health). */
  backing(side: GroundSideId, node: string, sys: number, troops: number, species: string | null): number {
    if (side === 'astrovalent') return 1;
    let power = 0;
    let contested = false;
    for (const f of this.forces.fleets) {
      if (f.transit || f.at.node !== node || f.at.sys !== sys || this.forces.size(f) === 0) continue;
      if (f.side !== side) {
        contested = true;
        continue;
      }
      const wpn = this.forces.fleetWeapons(f.id);
      f.counts.forEach((c, t) => {
        if (c) power += c * (this.forces.types.def(t).stats.attack ?? 0) * wpn;
      });
    }
    const o = this.ground.orbit;
    let bonus = power > 0 ? (o.maxBonus * power) / (power + o.refAttackPerTroop * Math.max(1, troops)) : 0;
    if (contested) bonus *= o.contestedShare;
    // Pyroclasmic Hounds resist the plasma and heat of orbital fire.
    if (species) bonus *= this.species(species).orbitalBonusShare ?? 1;
    return 1 + bonus;
  }

  /** Effective attack, resistance and health per trooper of each stack. */
  private effective(b: GroundBattle, force: GroundForce): { atk: number; res: number; hp: number }[] {
    const g = this.ground;
    const troops = force.stacks.reduce((a, x) => a + x.count, 0);
    const foe = force === b.attacker ? b.defender : b.attacker;
    const back = this.backing(force.side, b.node, b.sys, troops, force === b.attacker && foe.side === 'astrovalent' ? b.species : null);
    const settlement = force === b.defender && b.target.kind !== 'nest' && b.target.kind !== 'occupation' ? this.economy.settlements.find((x) => x.id === (b.target as { settlement: number }).settlement) : undefined;
    const raidHome = b.target.kind === 'raid' ? settlement : undefined;
    const world = b.target.kind === 'world' ? settlement : raidHome;
    const rating = world ? this.economy.ratingFactor(world.ratings.M) : 1;
    const garrisons = world ? Math.min(g.garrisonBuilding.max, world.buildings.filter((x) => x === g.garrisonBuilding.id).length) : 0;
    const scouts = force.stacks.filter((x) => x.unit === 'scout').reduce((a, x) => a + x.count, 0);
    const infil = force.stacks.filter((x) => x.unit === 'infiltrator').reduce((a, x) => a + x.count, 0);
    const scoutBonus = infil > 0 ? g.scouts.attackBonus * Math.min(1, scouts / (infil * g.scouts.fullAtRatio)) : 0;
    const threat = force.side === 'astrovalent' ? this.phaseThreat() : 1;
    return force.stacks.map((s) => {
      const base = this.baseStats(s.unit, b.species);
      const lv = 1 + g.levels.step * (Math.min(g.levels.max, s.level) - 1);
      const defending = !!world && force === b.defender && (s.unit === 'defender' || s.unit === 'militia');
      const m = lv * back * threat;
      return {
        atk: base.attack * m * (defending ? rating : 1) * (s.unit === 'infiltrator' ? 1 + scoutBonus : 1),
        res: base.resistance * m * (defending ? rating * (1 + g.garrisonBuilding.resistanceBoost * garrisons) : 1),
        hp: base.health * m,
      };
    });
  }

  /** One round: both sides fire at once; the damage rule per hit; damage spread by numbers. */
  round(b: GroundBattle): RoundResult {
    const r = this.ground.round;
    const ea = this.effective(b, b.attacker);
    const ed = this.effective(b, b.defender);
    const fire = (from: GroundForce, fe: { atk: number }[], to: GroundForce, te: { res: number; hp: number }[]): number[] => {
      const total = to.stacks.reduce((a, x) => a + x.count, 0);
      if (total <= 0) return to.stacks.map(() => 0);
      const avgRes = to.stacks.reduce((a, x, i) => a + x.count * te[i].res, 0) / total;
      let dmg = 0;
      from.stacks.forEach((s, i) => {
        const a = fe[i].atk;
        dmg += s.count * r.fireShare * Math.max(a - avgRes, a * r.minShare);
      });
      return to.stacks.map((s, j) => Math.min(s.count, (dmg * (s.count / total)) / te[j].hp));
    };
    const lossD = fire(b.attacker, ea, b.defender, ed);
    const lossA = fire(b.defender, ed, b.attacker, ea);
    const apply = (f: GroundForce, loss: number[]) => {
      let n = 0;
      f.stacks.forEach((s, i) => {
        s.count -= loss[i];
        n += loss[i];
      });
      f.lost += n;
      // Spec: losses lower morale.
      if (f.start > 0) f.morale -= this.ground.morale.lossPerShare * (n / f.start);
      return n;
    };
    const dl = apply(b.defender, lossD);
    const al = apply(b.attacker, lossA);
    b.rounds++;
    return { attackerLosses: al, defenderLosses: dl };
  }

  /** Spec: both sides draw materials, energy and capital each round. Returns false if a side cannot pay. */
  private supply(b: GroundBattle, force: GroundForce): boolean {
    if (force.side === 'astrovalent') return true;
    const per = this.ground.supply.per1000PerRound;
    const k = force.stacks.reduce((a, x) => a + x.count, 0) / 1000;
    const c = this.economy.cost({ materials: per.materials * k, capital: per.capital * k, energy: per.energy * k });
    if (force === b.defender && b.stores) {
      // A world cut off from the homeworld fights on its local stores only.
      const s = b.stores;
      if (s.materials < c.materials || s.capital < c.capital || s.energy < c.energy) return false;
      s.materials -= c.materials;
      s.capital -= c.capital;
      s.energy -= c.energy;
      return true;
    }
    return this.economy.draw(force.side, c);
  }

  private alive(f: GroundForce): number {
    return f.stacks.reduce((a, x) => a + Math.max(0, x.count), 0);
  }

  /** Who has lost, if anyone (spec: morale, the fighting force, or supplies run out). */
  private verdict(b: GroundBattle, paidA: boolean, paidD: boolean): GroundBattle['outcome'] {
    const br = this.ground.morale.breakAt;
    const aOut = this.alive(b.attacker) < 1, dOut = this.alive(b.defender) < 1;
    if (dOut && !aOut) return { winner: 'attacker', reason: 'defenders destroyed' };
    if (aOut) return { winner: 'defender', reason: 'landing force destroyed' };
    if (b.defender.morale <= br && b.attacker.morale > br) return { winner: 'attacker', reason: 'defenders broke' };
    if (b.attacker.morale <= br) return { winner: 'defender', reason: 'attackers broke' };
    if (!paidD && paidA) return { winner: 'attacker', reason: 'defence out of supplies' };
    if (!paidA) return { winner: 'defender', reason: 'attack out of supplies' };
    return null;
  }

  private stepBattle(b: GroundBattle, until: number): void {
    const h = this.ground.round.hours;
    while (!b.outcome && b.startedAt + (b.rounds + 1) * h <= until) {
      const paidA = this.supply(b, b.attacker);
      const paidD = this.supply(b, b.defender);
      const at = b.startedAt + (b.rounds + 1) * h;
      const r = this.round(b);
      if (b.rounds <= 3 || b.rounds % 5 === 0)
        b.log.push(`Sol ${b.rounds}: attackers lose ${Math.round(r.attackerLosses).toLocaleString('en-US')}, defenders ${Math.round(r.defenderLosses).toLocaleString('en-US')}.`);
      b.outcome = this.verdict(b, paidA, paidD);
      if (b.outcome) {
        const saved = this.now;
        this.now = at;
        this.settle(b);
        this.now = saved;
      }
    }
  }

  private gainXp(stacks: GroundStack[], xp: number): void {
    for (const s of stacks) if (s.unit !== 'militia' && s.unit !== 'creature') s.level = Math.min(this.ground.levels.max, s.level + xp);
  }

  /** Survivors of a landing force go back aboard their fleet, or another of their side in the system; the rest are lost. */
  private reembark(side: FactionId, fleetId: number | null, node: string, sys: number, stacks: GroundStack[]): number {
    const fleets = this.forces.fleets.filter((f) => f.side === side && !f.transit && f.at.node === node && f.at.sys === sys && this.forces.size(f) > 0);
    fleets.sort((a, b) => (a.id === fleetId ? -1 : b.id === fleetId ? 1 : 0));
    let lost = 0;
    for (const s of stacks) {
      let left = Math.floor(s.count);
      for (const f of fleets) {
        const room = this.capacity(f) - this.carried(f);
        const n = Math.min(room, left);
        if (n > 0) addStack(this.aboard(f), s.unit as GroundUnitId, n, s.level);
        left -= n;
      }
      lost += left;
    }
    return lost;
  }

  private settle(b: GroundBattle): void {
    const g = this.ground;
    const won = b.outcome!.winner === 'attacker';
    const winners = won ? b.attacker : b.defender;
    const losers = won ? b.defender : b.attacker;
    this.gainXp(winners.stacks, g.levels.winXp);
    this.gainXp(losers.stacks, g.levels.lossXp);
    const place = { node: b.node, sys: b.sys };
    const tell = (side: GroundSideId, text: string) => {
      if (side !== 'astrovalent') this.log(side, text, place, { ground: b.id });
      b.log.push(text);
    };
    const survivors = (f: GroundForce) => f.stacks.filter((s) => s.count >= 1);
    if (b.target.kind === 'nest') {
      const w = this.nestWorld(b.node, b.sys)!;
      const n = w.nests.find((x) => x.id === (b.target as { nest: number }).nest)!;
      const side = b.attacker.side as FactionId;
      if (won) {
        n.cleared = true;
        n.size = 0;
        const sp = this.species(w.species);
        const scattered: Nest[] = [];
        if (n.hive) for (const o of w.nests) if (!o.cleared) {
          // Echelonarians: destroy the Hive and the rest scatter.
          o.cleared = true;
          o.size = 0;
          scattered.push(o);
        }
        const rw = this.data.rewards;
        const cores = (1 + scattered.length * 0.5) * Math.max(0, sp.threat - 1) * rw.nestAvCoresPerThreatAbove1;
        const materials = rw.nestMaterialsPerThreat * sp.threat * (1 + scattered.length * 0.5);
        this.avCores[side] += Math.round(cores);
        this.economy.credit(side, { materials });
        this.onReward(side, 'nest', sp.threat * (1 + scattered.length * 0.5));
        const lost = this.reembark(side, b.attacker.fleet, b.node, b.sys, survivors(b.attacker));
        tell(side, `${sp.name} nest on ${b.name} cleared${scattered.length ? `; the Hive falls and ${scattered.length} more scatter` : ''}. Control ${Math.round(this.controlOf(b.node, b.sys) * 100)}%. +${Math.round(materials).toLocaleString('en-US')} kt${cores >= 1 ? `, +${Math.round(cores)} AV core${Math.round(cores) === 1 ? '' : 's'}` : ''}.${lost ? ` ${lost.toLocaleString('en-US')} troops stranded for want of troop space.` : ''}`);
      } else {
        n.size = Math.max(0, b.defender.stacks[0].count);
        this.reembark(side, b.attacker.fleet, b.node, b.sys, survivors(b.attacker));
        tell(side, `The landing on ${b.name} fails (${b.outcome!.reason}). The nest holds with ${Math.round(n.size).toLocaleString('en-US')} creatures.`);
      }
    } else if (b.target.kind === 'world') {
      const s = this.economy.settlements.find((x) => x.id === (b.target as { settlement: number }).settlement);
      if (!s) return;
      this.aftermath(s, b.defender);
      const att = b.attacker.side as FactionId;
      if (won) {
        const troops: Stack[] = [];
        for (const x of survivors(b.attacker)) addStack(troops, x.unit as GroundUnitId, Math.floor(x.count), x.level);
        s.troops = [];
        this.occupations.push({ settlement: s.id, side: att, troops, done: this.now + g.hold.cycles * this.economy.hoursPerCycle });
        tell(att, `${s.name} falls (${b.outcome!.reason}). Hold it ${g.hold.cycles} cycles to take it.`);
        tell(s.side, `${s.name} has fallen to enemy infiltrators. Retake it within ${g.hold.cycles} cycles.`);
      } else {
        this.reembark(att, b.attacker.fleet, b.node, b.sys, survivors(b.attacker));
        tell(att, `The assault on ${s.name} fails (${b.outcome!.reason}).`);
        tell(s.side, `${s.name} holds against the landing.`);
      }
    } else if (b.target.kind === 'occupation') {
      const s = this.economy.settlements.find((x) => x.id === (b.target as { settlement: number }).settlement);
      const occ = s && this.occupationOf(s);
      if (!s || !occ) return;
      const att = b.attacker.side as FactionId;
      if (won) {
        this.occupations.splice(this.occupations.indexOf(occ), 1);
        for (const x of survivors(b.attacker)) addStack(s.troops, x.unit as GroundUnitId, Math.floor(x.count), x.level);
        tell(att, `${s.name} is retaken.`);
        tell(occ.side, `The occupation of ${s.name} is broken.`);
      } else {
        occ.troops = [];
        for (const x of survivors(b.defender)) addStack(occ.troops, x.unit as GroundUnitId, Math.floor(x.count), x.level);
        this.reembark(att, b.attacker.fleet, b.node, b.sys, survivors(b.attacker));
        tell(att, `The counter-landing on ${s.name} fails.`);
        tell(occ.side, `${s.name}: the counter-landing is thrown back.`);
      }
    } else {
      // A Cybat raid.
      const t = b.target;
      const s = this.economy.settlements.find((x) => x.id === t.settlement);
      const w = [...this.worlds.values()].find((x) => x.nests.some((n) => n.id === t.nest));
      const n = w?.nests.find((x) => x.id === t.nest);
      if (n && !n.cleared) n.size = Math.max(0, n.size - b.attacker.lost);
      if (!s) return;
      this.aftermath(s, b.defender);
      const raid = this.species('cybats').raids!;
      if (won) {
        s.population *= 1 - raid.populationLoss;
        s.morale = Math.max(0, s.morale - raid.moraleLoss);
        tell(s.side, `Cybats raid ${s.name}: ${Math.round(raid.populationLoss * 100)}% of its people lost.`);
      } else tell(s.side, `${s.name} beats off a Cybat raid.`);
    }
  }

  /** After a world fights: levy losses come out of the population; built troops keep their survivors; morale falls. */
  private aftermath(s: Settlement, d: GroundForce): void {
    const troops: Stack[] = [];
    let levyLost = 0;
    const levyStart = this.garrison(s).stacks.find((x) => x.levy)!.count;
    for (const x of d.stacks) {
      if (x.levy) levyLost = Math.max(0, levyStart - Math.max(0, x.count));
      else if (x.count >= 1) addStack(troops, x.unit as GroundUnitId, Math.floor(x.count), x.level);
    }
    s.population = Math.max(0, s.population - levyLost);
    s.troops = troops;
    if (d.start > 0) s.morale = Math.max(0, s.morale - this.ground.aftermath.worldMoraleLossPerShare * (d.lost / d.start));
  }

  // ───────────────────────────── Astrovalents in space ─────────────────────────────

  private fleetsAt(node: string, sys: number): Fleet[] {
    return this.forces.fleets.filter((f) => !f.transit && f.battle === null && f.at.node === node && f.at.sys === sys && this.forces.size(f) > 0);
  }

  /** Each ship's shot at a creature: its attack minus the creature's resistance, never under 10%. */
  private fleetDamage(f: Fleet, resistance: number, share = 1): number {
    const minShare = this.forces.combat.damage.minShare;
    let d = 0;
    const wpn = this.forces.fleetWeapons(f.id);
    f.counts.forEach((c, t) => {
      if (!c) return;
      const a = this.forces.stat(t, 1, 'attack') * wpn;
      if (a > 0) d += c * Math.max(a - resistance, a * minShare) * share;
    });
    return d * this.data.space.shotsPerSol;
  }

  /** Hits on random ships of these fleets (the damage rule against each ship's resistance). */
  private hitShips(fleets: Fleet[], hits: number, hit: number): number {
    let kills = 0;
    const minShare = this.forces.combat.damage.minShare;
    for (let k = 0; k < hits; k++) {
      const live = fleets.filter((f) => this.forces.size(f) > 0);
      if (!live.length) break;
      const f = this.rng.pick(live);
      const units = this.forces.stores[f.side].unitsOf(f.id);
      if (!units.length) continue;
      const i = this.rng.pick(units);
      const r = this.forces.record(f.side, i);
      const res = this.forces.stat(r.type, r.version, 'resistance') * this.forces.fleetShield(f.id) * this.forces.shieldFactor(f.side);
      const dmg = Math.max(hit - res, hit * minShare);
      if (r.health - dmg <= 0) {
        this.forces.kill(f.side, f.id, i);
        kills++;
      } else this.forces.setHealth(f.side, i, r.health - dmg);
    }
    return kills;
  }

  private zoneHit(fleets: Fleet[], hit: number): void {
    const minShare = this.forces.combat.damage.minShare;
    for (const f of fleets) {
      for (const i of this.forces.stores[f.side].unitsOf(f.id).slice()) {
        const r = this.forces.record(f.side, i);
        const res = this.forces.stat(r.type, r.version, 'resistance') * this.forces.fleetShield(f.id) * this.forces.shieldFactor(f.side);
        const dmg = Math.max(hit - res, hit * minShare);
        if (r.health - dmg <= 0) this.forces.kill(f.side, f.id, i);
        else this.forces.setHealth(f.side, i, r.health - dmg);
      }
    }
  }

  private dropEmptyFleets(): void {
    for (let i = this.forces.fleets.length - 1; i >= 0; i--) {
      const f = this.forces.fleets[i];
      if (this.forces.size(f) === 0 && f.battle === null) {
        this.log(f.side, `${f.name} is lost with all hands.`, f.at);
        this.forces.fleets.splice(i, 1);
      }
    }
  }

  /** One sol of guardians fighting whatever fleets sit in their systems. */
  private guardianSol(): void {
    const threat = this.phaseThreat();
    for (const g of this.guardians) {
      if (g.health <= 0) continue;
      const fleets = this.fleetsAt(g.node, g.sys);
      if (!fleets.length) continue;
      const gd = this.species(g.species).guardian!;
      for (const f of fleets) {
        if (f.stance === 'holdFire' || f.stance === 'evade') continue;
        const d = this.fleetDamage(f, gd.resistance * threat);
        g.health -= d;
        g.dealt[f.side] += d;
      }
      if (gd.zoneHit) this.zoneHit(fleets, gd.zoneHit * threat);
      if (gd.hitsPerSol && gd.hit) this.hitShips(fleets, gd.hitsPerSol, gd.hit * threat);
      if (g.health <= 0) {
        const side: FactionId = g.dealt.rajian >= g.dealt.helian ? 'rajian' : 'helian';
        this.avCores[side] += this.data.rewards.guardianAvCores;
        this.onReward(side, 'guardian', this.species(g.species).threat);
        for (const s of SIDES) if (g.dealt[s] > 0) this.log(s, `The ${this.species(g.species).name} guarding ${this.forces.placeName(g)} are destroyed${s === side ? `. +${this.data.rewards.guardianAvCores} AV cores` : ''}.`, { node: g.node, sys: g.sys });
      }
    }
  }

  // ───────────────────────────── surges and roaming swarms ─────────────────────────────

  private nebulaFronts() {
    return this.economy.map.fronts.filter((f) => this.data.space.nebulaTypes.includes(f.type));
  }

  /** Energy used here raises the surge of every nebula front in range. */
  addSurge(at: Place, amount: number): void {
    const p = this.nodePos.get(at.node);
    if (!p) return;
    const lp = this.data.roamers.lepidex;
    let near = false;
    for (const f of this.nebulaFronts()) if (dist(p, f.pos) <= lp.formation.rangeLy) {
      this.surge.set(f.id, (this.surge.get(f.id) ?? 0) + amount);
      near = true;
    }
    if (near) {
      this.sources.push({ place: { ...at }, amount, at: this.now });
      if (this.sources.length > 200) this.sources.shift();
    }
  }

  /** Spec: either side can lure a swarm toward the enemy with a deliberate energy surge. */
  lure(f: Fleet): OrderResult {
    if (f.transit) return { ok: false, reason: 'The fleet must be in a system.' };
    const lp = this.data.roamers.lepidex;
    const c = { materials: 0, capital: 0, energy: lp.surge.lureEnergy };
    if (!this.economy.draw(f.side, c)) return { ok: false, reason: 'Not enough energy.' };
    this.addSurge(f.at, lp.surge.lureWeight);
    const p = this.posOf(f.at);
    let drawn = 0;
    for (const r of this.roamers) if (r.kind === 'lepidex' && dist(r.pos, p) <= lp.surge.luredRangeLy) {
      r.lure = { ...f.at };
      this.head(r, f.at);
      drawn++;
    }
    this.economy.logEvent(f.side, `${f.name} vents an energy surge at ${this.forces.placeName(f.at)}${drawn ? `: ${drawn} swarm${drawn === 1 ? '' : 's'} turn toward it` : ''}.`, f.at);
    return { ok: true };
  }

  private spawn(kind: RoamerKind, node: string, sys: number): Roamer {
    const d = this.data.roamers[kind];
    const r: Roamer = {
      id: this.nextId++, kind, name: d.name, health: d.health, max: d.health, node, sys, pos: this.posOf({ node, sys }),
      travel: null, lure: null, born: this.now, frenzy: 0, strip: 0, dealt: { rajian: 0, helian: 0 },
    };
    this.roamers.push(r);
    return r;
  }

  private head(r: Roamer, to: Place): void {
    const toPos = this.posOf(to);
    const speed = this.data.roamers[r.kind].speedLyPerHour;
    const hours = Math.max(1, dist(r.pos, toPos) / speed);
    r.travel = { to: { ...to }, from: [...r.pos] as Vec3, toPos, depart: this.now, arrive: this.now + hours };
  }

  /** Spec: roaming swarms pick the nearest station or fleet, whichever side owns it. */
  private pickTarget(r: Roamer): Place | null {
    let best: Place | null = null, bd = Infinity;
    for (const s of this.economy.settlements) {
      if (s.kind !== 'station') continue;
      const d = dist(r.pos, this.posOf(s));
      if (d < bd) {
        bd = d;
        best = { node: s.node, sys: s.sys };
      }
    }
    for (const f of this.forces.fleets) {
      if (f.transit || this.forces.size(f) === 0) continue;
      if ((this.strikes.get(f.id)?.stage ?? 0) >= 3 && f.at.node === r.node && f.at.sys === r.sys) continue;
      const d = dist(r.pos, this.posOf(f.at));
      if (d < bd) {
        bd = d;
        best = { ...f.at };
      }
    }
    return best;
  }

  private roamerYear(dtY: number): void {
    const lp = this.data.roamers.lepidex;
    // Surges decay; reactors near nebulae and battles keep feeding them.
    for (const [k, v] of this.surge) this.surge.set(k, v * Math.pow(lp.formation.decayPerYear, dtY));
    for (const s of this.economy.settlements) {
      let e = 0;
      for (const id of s.buildings) e += this.economy.building(id).output.energy ?? 0;
      if (e > 0) {
        const p = this.posOf(s);
        for (const f of this.nebulaFronts()) if (dist(p, f.pos) <= lp.formation.rangeLy) this.surge.set(f.id, (this.surge.get(f.id) ?? 0) + e * lp.surge.reactorShare * dtY);
      }
    }
    for (const b of this.forces.battles) if (!b.outcome) this.addSurge({ node: b.node, sys: b.sys }, lp.surge.battlePerHour * dtY * this.economy.hoursPerYear);
    this.sources = this.sources.filter((s) => this.now - s.at < this.economy.hoursPerYear);
    // Formation.
    const active = this.roamers.filter((r) => r.kind === 'lepidex').length;
    if (active < lp.maxActive) {
      for (const f of this.nebulaFronts()) {
        const p = Math.min(lp.formation.maxPerYear, lp.formation.basePerYear + lp.formation.perSurge * (this.surge.get(f.id) ?? 0));
        if (!this.rng.chance(1 - Math.pow(1 - p, dtY))) continue;
        const r = this.spawn('lepidex', f.id, this.rng.int(0, f.systems.length - 1));
        this.surge.set(f.id, 0);
        // It heads for the strongest recent surge near it.
        const src = this.sources.filter((s) => dist(this.posOf(s.place), f.pos) <= lp.formation.rangeLy).sort((a, b) => b.amount - a.amount)[0];
        if (src) r.lure = { ...src.place };
        for (const side of SIDES) if (this.forces.fleets.some((x) => x.side === side && dist(this.posOf(x.at), f.pos) <= lp.formation.rangeLy)) this.log(side, `A Quicksilver Lepidex swarm gathers in ${f.name}.`, { node: f.id, sys: r.sys }, { alert: true });
        break;
      }
    }
    const ac = this.data.roamers.acolyte;
    if (this.economy.phase() >= ac.fromPhase && this.roamers.filter((r) => r.kind === 'acolyte').length < ac.maxActive && this.rng.chance(1 - Math.pow(1 - ac.chancePerYear, dtY))) {
      const deep = this.economy.map.fronts.filter((f) => f.lane === null);
      const f = this.rng.pick(deep);
      this.spawn('acolyte', f.id, 0);
      for (const side of SIDES) this.log(side, `Something vast stirs in ${f.name}: a Celestial Acolyte.`, { node: f.id, sys: 0 }, { alert: true });
    }
  }

  /** Move and fight the roaming swarms for dtH hours. */
  private stepRoamers(dtH: number): void {
    for (const r of this.roamers.slice()) {
      const d = this.data.roamers[r.kind];
      if (this.now - r.born > d.lifeYears * this.economy.hoursPerYear) {
        this.roamers.splice(this.roamers.indexOf(r), 1);
        continue;
      }
      if (r.travel) {
        if (this.now < r.travel.arrive) {
          const t = (this.now - r.travel.depart) / (r.travel.arrive - r.travel.depart);
          r.pos = [0, 1, 2].map((k) => r.travel!.from[k] + (r.travel!.toPos[k] - r.travel!.from[k]) * t) as Vec3;
          continue;
        }
        r.pos = r.travel.toPos;
        r.node = r.travel.to.node;
        r.sys = r.travel.to.sys;
        r.travel = null;
        if (r.lure && r.lure.node === r.node && r.lure.sys === r.sys) r.lure = null;
        // Tranquilizer beams on a station in the front disperse a Lepidex swarm without a fight.
        if (r.kind === 'lepidex') {
          const beam = this.economy.settlements.find((s) => s.node === r.node && s.buildings.includes('tranquilizer_array') && this.economy.isSupplied(s));
          if (beam) {
            this.roamers.splice(this.roamers.indexOf(r), 1);
            this.log(beam.side, `Tranquilizer beams at ${beam.name} disperse a Quicksilver Lepidex swarm.`, { node: r.node, sys: r.sys });
            continue;
          }
        }
      }
      const fleets = this.fleetsAt(r.node, r.sys);
      const stations = this.economy.settlements.filter((s) => s.kind === 'station' && s.node === r.node && s.sys === r.sys);
      const targets = fleets.filter((f) => r.kind === 'acolyte' || (this.strikes.get(f.id)?.stage ?? 0) < 3);
      if (!targets.length && !stations.length) {
        const to = r.lure ?? this.pickTarget(r);
        if (to && !(to.node === r.node && to.sys === r.sys)) this.head(r, to);
        continue;
      }
      if (r.kind === 'lepidex') this.lepidexContact(r, fleets, stations, dtH);
      else this.acolyteContact(r, fleets, stations, dtH);
      if (r.health <= 0) {
        this.roamers.splice(this.roamers.indexOf(r), 1);
        const side: FactionId = r.dealt.rajian >= r.dealt.helian ? 'rajian' : 'helian';
        this.avCores[side] += d.avCores;
        this.onReward(side, 'roamer', 5);
        for (const s of SIDES) if (r.dealt[s] > 0) this.log(s, `The ${r.name} is destroyed${s === side ? `. +${d.avCores} AV cores` : ''}.`, { node: r.node, sys: r.sys });
      }
    }
    // Fleets the swarm has left recover.
    for (const [id, s] of this.strikes) {
      const lp = this.data.roamers.lepidex;
      if (this.now - s.touched >= lp.recoverHours) this.strikes.delete(id);
      else if (!this.forces.fleet(id)) this.strikes.delete(id);
    }
  }

  private lepidexContact(r: Roamer, fleets: Fleet[], stations: Settlement[], dtH: number): void {
    const lp = this.data.roamers.lepidex;
    const sols = dtH / 30;
    // Warning fire: energy weapons do little, and every volley frenzies the swarm.
    let firing = false;
    for (const f of fleets) {
      if (f.stance === 'holdFire' || f.stance === 'evade' || this.forces.fleetWeapons(f.id) === 0) continue;
      const d = this.fleetDamage(f, lp.resistance, lp.energyWeaponShare) * sols;
      if (d <= 0) continue;
      r.health -= d;
      r.dealt[f.side] += d;
      firing = true;
    }
    for (const s of stations) if (s.buildings.includes('defense_platform')) firing = true;
    if (firing) r.frenzy += lp.frenzyPerVolley * sols;
    const speed = 1 + r.frenzy;
    // Cascading failures: shields, then weapons, then engines.
    for (const f of fleets) {
      const st = this.strikes.get(f.id) ?? { progress: 0, stage: 0, touched: this.now };
      const before = st.stage;
      st.progress += dtH * speed;
      st.touched = this.now;
      st.stage = Math.min(3, Math.floor(st.progress / lp.stageHours));
      this.strikes.set(f.id, st);
      if (st.stage > before) this.log(f.side, `${f.name}: the swarm's discharges knock out its ${['', 'shields', 'weapons', 'engines'][st.stage]}.`, f.at, { alert: st.stage === 1 });
    }
    // Stations are stripped building by building, then lost.
    if (stations.length) {
      r.strip += dtH * speed;
      while (r.strip >= lp.stripHours && stations.length) {
        r.strip -= lp.stripHours;
        this.stripStation(stations, r.name);
      }
    }
  }

  private stripStation(stations: Settlement[], who: string): void {
    const s = stations[0];
    if (s.buildings.length) {
      const b = s.buildings.pop()!;
      this.log(s.side, `${who} strips ${s.name}: ${this.economy.building(b).name.toLowerCase()} lost.`, { node: s.node, sys: s.sys });
    } else {
      stations.shift();
      this.economy.removeSettlement(s);
      this.log(s.side, `${s.name} is lost to the ${who}.`, { node: s.node, sys: s.sys }, { alert: true });
    }
  }

  private acolyteContact(r: Roamer, fleets: Fleet[], stations: Settlement[], dtH: number): void {
    const ac = this.data.roamers.acolyte;
    const sols = dtH / 30;
    const threat = this.phaseThreat();
    if (this.economy.phase() >= ac.beatableFromPhase)
      for (const f of fleets) {
        if (f.stance === 'holdFire' || f.stance === 'evade') continue;
        const d = this.fleetDamage(f, ac.resistance) * sols;
        r.health -= d;
        r.dealt[f.side] += d;
      }
    this.hitShips(fleets, Math.round(ac.hitsPerSol * sols), ac.hit * threat);
    if (stations.length) {
      r.strip += dtH;
      while (r.strip >= ac.stripHours && stations.length) {
        r.strip -= ac.stripHours;
        this.stripStation(stations, r.name);
      }
    }
  }

  // ───────────────────────────── time ─────────────────────────────

  advance(hours: number): void {
    if (hours <= this.now) return;
    const dtH = hours - this.now;
    const dtY = dtH / this.economy.hoursPerYear;
    // Ground battles round by round, in time order with everything else.
    for (const b of this.battles) this.stepBattle(b, hours);
    for (const b of this.battles.filter((x) => x.outcome)) {
      this.battles.splice(this.battles.indexOf(b), 1);
      this.finished.push(b);
      if (this.finished.length > 30) this.finished.shift();
    }
    this.now = hours;
    // Guardians fight once a sol.
    while (this.solAt + 30 <= hours) {
      this.solAt += 30;
      this.guardianSol();
    }
    this.stepRoamers(dtH);
    this.dropEmptyFleets();
    this.nestsYear(dtY);
    this.roamerYear(dtY);
    this.stepOccupations(dtH);
    this.tidyCargo();
  }

  private nestsYear(dtY: number): void {
    const n = this.data.nests;
    for (const w of this.worlds.values())
      for (const x of w.nests) if (!x.cleared) x.size = Math.min(x.start * n.growthCap, x.size * Math.exp(n.growthPerYear * dtY));
    // Psyonites wear down the morale of settlements in their system.
    for (const s of this.economy.settlements) {
      const loss = this.liveEffect(s.node, s.sys, 'moraleLossPerYear');
      if (loss > 0) s.morale = Math.max(0.2, s.morale - loss * dtY);
    }
    // Captured worlds recover their morale.
    const c = this.ground.captured;
    for (const s of this.economy.settlements) if (s.capturedAt !== null && s.morale < this.economy.data.population.worldMoraleStart) s.morale = Math.min(this.economy.data.population.worldMoraleStart, s.morale + c.moraleRecoveryPerYear * dtY);
    // Cybat raids on outposts and small stations of their front.
    for (const w of this.worlds.values()) {
      const sp = this.species(w.species);
      if (!sp.raids) continue;
      const live = w.nests.filter((x) => !x.cleared && x.size >= 1);
      if (!live.length || !this.rng.chance(1 - Math.pow(1 - sp.raids.chancePerYear, dtY))) continue;
      const targets = this.economy.settlements.filter((s) => s.node === w.node && !s.prime && sp.raids!.targets.includes(this.economy.classOf(s).id) && !this.battleAt(s.node, s.sys) && !this.occupationOf(s));
      if (!targets.length) continue;
      const s = this.rng.pick(targets);
      const nest = live.sort((a, b) => b.size - a.size)[0];
      const party = nest.size * sp.raids.partyShare;
      const b: GroundBattle = {
        id: this.nextId++, node: s.node, sys: s.sys, body: s.body, name: s.name, target: { kind: 'raid', settlement: s.id, nest: nest.id }, species: w.species,
        attacker: { side: 'astrovalent', stacks: [{ unit: 'creature', count: party, level: 1, levy: false }], morale: this.ground.morale.nestMorale, start: party, lost: 0, fleet: null },
        defender: this.garrison(s), startedAt: this.now, rounds: 0, stores: this.economy.isSupplied(s) ? null : this.localStores(s), log: [], outcome: null,
      };
      b.log.push(`${Math.round(party).toLocaleString('en-US')} Cybats descend on ${s.name}.`);
      this.battles.push(b);
      this.log(s.side, `Cybats raid ${s.name}.`, { node: s.node, sys: s.sys }, { alert: true, ground: b.id });
    }
  }

  private stepOccupations(dtH: number): void {
    for (const o of this.occupations.slice()) {
      const s = this.economy.settlements.find((x) => x.id === o.settlement);
      if (!s) {
        this.occupations.splice(this.occupations.indexOf(o), 1);
        continue;
      }
      // The hold stops while an enemy fleet is in the system.
      if (this.forces.fleets.some((f) => f.side === s.side && !f.transit && f.at.node === s.node && f.at.sys === s.sys && this.forces.size(f) > 0)) {
        o.done += dtH;
        continue;
      }
      if (this.battleAt(s.node, s.sys)) {
        o.done += dtH;
        continue;
      }
      if (this.now < o.done) continue;
      this.occupations.splice(this.occupations.indexOf(o), 1);
      const was = s.side;
      this.economy.transfer(s, o.side);
      s.troops = o.troops;
      s.morale = this.ground.captured.startMorale;
      this.log(o.side, `${s.name} is ours: ${this.economy.classOf(s).name}, at half yield until its morale recovers.`, { node: s.node, sys: s.sys }, { alert: true });
      this.log(was, `${s.name} is lost to the enemy.`, { node: s.node, sys: s.sys }, { alert: true });
    }
  }

  /** Troops aboard fleets that are gone move to another fleet of theirs in the same place, or are lost; overflow is put ashore or lost. */
  private tidyCargo(): void {
    for (const [id, list] of [...this.cargo]) {
      const f = this.forces.fleet(id);
      if (!f) {
        this.cargo.delete(id);
        continue;
      }
      let over = this.carried(f) - this.capacity(f);
      if (over <= 0) continue;
      for (const s of list.slice().reverse()) {
        const n = Math.min(over, s.count);
        s.count -= n;
        over -= n;
        if (s.count <= 0) list.splice(list.indexOf(s), 1);
        if (over <= 0) break;
      }
    }
  }

  // ───────────────────────────── AV cores ─────────────────────────────

  sellCores(side: FactionId, n: number): OrderResult {
    const k = Math.min(n, this.avCores[side]);
    if (k <= 0) return { ok: false, reason: 'No AV cores to sell.' };
    this.avCores[side] -= k;
    this.economy.credit(side, { capital: k * this.economy.cost({ materials: 0, capital: this.data.rewards.avCoreSellUC, energy: 0 }).capital });
    return { ok: true };
  }
}
