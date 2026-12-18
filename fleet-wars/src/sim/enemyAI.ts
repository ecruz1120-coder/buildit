/**
 * The enemy AI (spec: Enemy AI; milestone 9). It plays the other empire under the same rules,
 * economy and fog as the player: it sees only what its own sensors and charts show, pays for what it
 * builds, and moves its fleets with the same orders, through the same fleet automation (goals,
 * doctrines, groups and standing orders) the player's fleets use.
 *
 *  - Strategic layer: scores fronts by yield, lane-key status and threat, and assigns each combat
 *    fleet to defend, attack, raid or expand.
 *  - Economic layer: follows a build order, keeps upkeep under income, builds ships to its
 *    personality's mix, researches, upgrades, founds outposts, clears nests and uses influence.
 *  - Tactical layer: focuses fire, forms escorts, screens and suppression groups, retreats below
 *    its threshold (through the fleet's break-off rule), cloaks, raises interdiction fields and lures
 *    swarms.
 *
 * Three difficulties play three different games (easy: the safe game; medium: mirrors the player and
 * burns slowly; hard: eradication, choke points, a long plan and the player profile). Every number is
 * in data/ai.json and proposed.
 */
import type { AiData, DifficultyDef, DifficultyId, DoctrineId, FactionId, PersonalityDef } from '../data/types';
import type { Autonomy, Goal } from './autonomy';
import type { Covert } from './covert';
import type { Economy, Settlement } from './economy';
import { HOME_OF } from './fog';
import { ENEMY, type Fleet, type Forces } from './forces';
import type { Frontier } from './frontier';
import type { MapFront } from './mapTypes';
import type { Morale } from './morale';
import type { PlayerProfile } from './profile';
import type { Research } from './research';
import { scaleCost } from './scaling';
import { dist, type Vec3 } from './vec';

/** Fronts an expanding fleet may settle: unclaimed, or held only by Astrovalent nests. */
const OPEN: string[] = ['none', 'astrovalent'];

export type AiRole = 'defend' | 'attack' | 'raid' | 'expand';

export interface Assignment {
  role: AiRole;
  node: string;
  /** A hard-AI fleet sent to seize a choke point: it never breaks off. */
  choke: boolean;
}

export interface AiEvent {
  hours: number;
  text: string;
}

export interface AiSystems {
  forces: Forces;
  economy: Economy;
  research: Research;
  frontier: Frontier | null;
  morale: Morale | null;
  autonomy: Autonomy;
  covert: Covert | null;
}

/** A Helian swarm near a raid, for the lure. */
const LEPIDEX = 'lepidex';

export class EnemyAI {
  readonly player: FactionId;
  readonly diff: DifficultyDef;
  readonly persona: PersonalityDef;
  readonly roles = new Map<number, Assignment>();
  readonly events: AiEvent[] = [];
  /** The share of its combat fleets it sends to attack (medium follows the player's own). */
  aggression: number;
  /** Hard: the fronts it means to take, in order, choke points first. */
  plan: string[] = [];
  now: number;
  private nextStrategic: number;
  private nextEconomic: number;
  private nextTactical: number;
  private readonly forces: Forces;
  private readonly economy: Economy;
  private readonly research: Research;

  constructor(
    readonly side: FactionId,
    readonly difficulty: DifficultyId,
    readonly sys: AiSystems,
    readonly data: AiData,
    readonly profile: PlayerProfile | null = null,
  ) {
    this.forces = sys.forces;
    this.economy = sys.economy;
    this.research = sys.research;
    this.player = ENEMY[side];
    this.diff = data.difficulty[difficulty];
    this.persona = data.personalities[side];
    this.aggression = this.diff.aggression === 'mirror' ? ((this.diff.aggressionMin ?? 0) + (this.diff.aggressionMax ?? 1)) / 2 : this.diff.aggression;
    this.now = this.forces.now;
    this.nextStrategic = this.nextEconomic = this.nextTactical = this.now;
    const prevFocus = this.forces.focusFire;
    this.forces.focusFire = (fleet) => {
      const base = prevFocus(fleet);
      return this.forces.fleet(fleet)?.side === this.side ? base * this.data.tactics.focusFire : base;
    };
  }

  advance(hours: number): void {
    this.now = hours;
    if (hours >= this.nextEconomic) {
      this.nextEconomic = hours + this.data.cadence.economicHours;
      this.economic();
    }
    if (hours >= this.nextStrategic) {
      this.nextStrategic = hours + this.data.cadence.strategicHours;
      this.strategic();
    }
    if (hours >= this.nextTactical) {
      this.nextTactical = hours + this.data.cadence.tacticalHours;
      this.tactical();
    }
  }

  // ───────────────────────────── what it knows ─────────────────────────────

  /** Attack × health of a fleet's ships at V1: the AI's measure of force. */
  strengthOf(fleet: Fleet): number {
    let s = 0;
    fleet.counts.forEach((n, t) => {
      if (n) s += n * this.forces.stat(t, 1, 'attack') * this.forces.stat(t, 1, 'health');
    });
    return s;
  }

  private sources() {
    return [...this.forces.sensorSources(this.side), ...this.economy.sensorSources(this.side)];
  }

  /** Enemy fleets its own sensors see right now (the same fog the player plays under). */
  seenEnemies(): Fleet[] {
    const src = this.sources();
    return this.forces.fleets.filter((f) => f.side === this.player && this.forces.size(f) > 0 && this.forces.canSee(this.side, f, src));
  }

  /** Enemy strength it knows of at a front: seen there, or seen on the way there. */
  knownStrengthAt(node: string, seen = this.seenEnemies()): number {
    return seen.filter((f) => (f.transit ? f.transit.to.node === node : f.at.node === node)).reduce((a, f) => a + this.strengthOf(f), 0);
  }

  ownStrength(): number {
    return this.forces.fleets.filter((f) => f.side === this.side).reduce((a, f) => a + this.strengthOf(f), 0);
  }

  /** Seen enemy strength at or within range of a front, against its own total. */
  threat(front: MapFront, seen = this.seenEnemies(), own = this.ownStrength()): number {
    const r = this.data.scoring.threatRangeLy;
    const near = seen.filter((f) => dist(this.forces.positionOf(f), front.pos) <= r).reduce((a, f) => a + this.strengthOf(f), 0);
    return near / Math.max(1, own);
  }

  /** What a front is worth to it, before distance and threat. */
  value(front: MapFront): number {
    const w = this.data.scoring;
    let v = front.worlds * w.worldWeight + front.stationSlots * w.siteWeight;
    if (front.key) v += w.keyWeight;
    if (front.lane) v += w.laneWeight;
    if (front.owner === this.player) v += w.playerWeight;
    if (front.owner === 'astrovalent') v -= w.astrovalentPenalty;
    return v;
  }

  /** Places it holds: its homeworld and its settlements' fronts. */
  private heldPositions(): Vec3[] {
    const home = this.forces.map.homeworlds.find((h) => h.id === HOME_OF[this.side])!.pos;
    const out = [home];
    for (const f of this.forces.map.fronts) if (f.owner === this.side) out.push(f.pos);
    for (const s of this.economy.of(this.side)) out.push(this.forces.placePos({ node: s.node, sys: s.sys }));
    return out;
  }

  distanceCost(front: MapFront, held = this.heldPositions()): number {
    const d = Math.min(...held.map((p) => dist(p, front.pos)));
    return (d / 1000) * this.data.scoring.distancePerKly;
  }

  /** Appeal of an attack on a front: value less distance and threat; Rajians favour quiet deep space. */
  attackScore(front: MapFront, seen = this.seenEnemies(), own = this.ownStrength(), held = this.heldPositions()): number {
    const t = this.threat(front, seen, own);
    let s = this.value(front) - this.distanceCost(front, held) - this.data.scoring.riskWeight * this.diff.riskMult * t;
    if (!front.lane && t === 0) s += this.persona.deepSpaceBonus;
    return s;
  }

  /** Urgency of defending a front it holds: value, fortified keys, the player's favourite lane, and threat. */
  defendScore(front: MapFront, seen = this.seenEnemies(), own = this.ownStrength()): number {
    let v = this.value(front);
    if (front.key) v *= this.persona.fortifyWeight;
    if (this.usesProfile() && front.lane && front.lane === this.profile!.favouriteLane()) v *= this.data.profile.laneWeight;
    return v * (1 + this.threat(front, seen, own) * this.data.scoring.riskWeight);
  }

  usesProfile(): boolean {
    return this.diff.useProfile && !!this.profile;
  }

  // ───────────────────────────── strategic layer ─────────────────────────────

  /** Spec: it attacks only with the odds its difficulty demands against what it knows is there. */
  oddsOk(strength: number, known: number): boolean {
    return strength >= this.diff.attackOdds * known;
  }

  combatFleets(): Fleet[] {
    return this.forces.fleets.filter((f) => f.side === this.side && !f.exercise && this.forces.size(f) > 0 && this.strengthOf(f) > 0 && !this.sys.autonomy.bound.has(f.id) && !this.mustering(f));
  }

  /** A new fleet still gathering at a yard that is building for it: it takes no assignment yet. */
  mustering(f: Fleet): boolean {
    if (this.roles.has(f.id) || f.transit || this.forces.size(f) >= this.data.economy.musterShips) return false;
    return this.economy.of(this.side).some((s) => s.node === f.at.node && s.sys === f.at.sys && s.production.some((q) => q.forFleet === undefined));
  }

  /** Medium: moves part of the way toward the player's own aggression this game. */
  updateMirror(): void {
    if (this.diff.aggression !== 'mirror' || !this.profile) return;
    const m = this.data.mirror;
    const reading = Math.min(1, this.profile.aggressionRate(this.now, m.windowYears) / m.aggressiveAt);
    const next = this.aggression + m.follow * (reading - this.aggression);
    this.aggression = Math.min(this.diff.aggressionMax ?? 1, Math.max(this.diff.aggressionMin ?? 0, next));
  }

  /** The share of combat fleets kept home: hard adds a guard until a year past the player's usual first attack. */
  homeGuard(): number {
    let g = this.diff.homeGuard;
    if (this.usesProfile()) {
      const first = this.profile!.earliestAttack();
      const yearsIn = this.economy.year() - this.economy.startYear;
      if (first !== null && yearsIn < first + 1) g += this.data.profile.earlyGuard;
    }
    return Math.min(1, g);
  }

  /** Whether a front is one it may attack at this difficulty. */
  mayTarget(node: string): boolean {
    // The campaign's rules first: no homeworld before Phase 3 (milestone 10).
    if (this.forces.mayEnter(this.side, node)) return false;
    if (node === HOME_OF[this.player]) return this.diff.targetEnemyHome;
    if (node === HOME_OF[this.side]) return false;
    return true;
  }

  /** The hard plan: up to planDepth fronts it does not hold, choke points (lane keys) first, then by score. */
  buildPlan(): string[] {
    const seen = this.seenEnemies(), own = this.ownStrength(), held = this.heldPositions();
    const list = this.forces.map.fronts.filter((f) => f.owner !== this.side && this.mayTarget(f.id));
    list.sort((a, b) => Number(b.key) - Number(a.key) || this.attackScore(b, seen, own, held) - this.attackScore(a, seen, own, held));
    this.plan = list.slice(0, this.diff.planDepth).map((f) => f.id);
    // Eradication ends at the player's homeworld, once it knows where that is.
    const home = this.homeTarget();
    if (home) this.plan.push(home.id);
    return this.plan;
  }

  /** The player's homeworld as a target, if it may be attacked and its own charts show it. */
  homeTarget(): MapFront | null {
    const id = HOME_OF[this.player];
    if (!this.mayTarget(id) || this.forces.fogState(this.side, id) === 'unknown') return null;
    const h = this.forces.map.homeworlds.find((x) => x.id === id)!;
    return { id, name: h.name, type: 'fortress', lane: null, laneSlot: null, key: true, named: true, pos: h.pos, owner: this.player, control: 100, worlds: 1 + h.colonies, stationSlots: 0, yields: { materials: 0, capital: 0, energy: 0 }, spurFrom: null, systems: h.systems, clusterRadius: 0, localLanes: [], entries: [0] } as unknown as MapFront;
  }

  private frontById(id: string): MapFront | null {
    return this.forces.map.fronts.find((f) => f.id === id) ?? (id === HOME_OF[this.player] ? this.homeTarget() : null);
  }

  strategic(): void {
    this.updateMirror();
    this.consolidate();
    const all = this.combatFleets().sort((a, b) => this.strengthOf(b) - this.strengthOf(a));
    if (!all.length) return;
    const seen = this.seenEnemies(), own = this.ownStrength(), held = this.heldPositions();
    // Its weakest fleets expand while there is unclaimed ground (never its only fleet).
    const taken = new Set<string>();
    const expanders: Fleet[] = [];
    if (all.length > 1 && this.forces.map.fronts.some((f) => f.owner === 'none')) {
      const pool = all.slice(1).reverse();
      // Fleets already expanding keep at it, then the weakest others.
      pool.sort((a, b) => Number(this.roles.get(b.id)?.role === 'expand') - Number(this.roles.get(a.id)?.role === 'expand'));
      for (const f of pool) {
        if (expanders.length >= this.diff.expanders) break;
        const cur = this.roles.get(f.id);
        const t = cur?.role === 'expand' && OPEN.includes(this.forces.ownerOf(cur.node)) && !taken.has(cur.node) ? cur.node : this.expansionTarget(f, taken);
        if (!t) continue;
        taken.add(t);
        expanders.push(f);
        this.assign(f, { role: 'expand', node: t, choke: false });
      }
    }
    const fleets = all.filter((f) => !expanders.includes(f));
    const n = fleets.length;
    const guards = Math.min(n, Math.round(n * this.homeGuard()));
    const attackers = Math.min(n - guards, Math.round(n * this.aggression));
    // Hard sends its strongest to attack; the others keep their strongest home.
    const hard = this.diff.useProfile;
    const attackSet = hard ? fleets.slice(0, attackers) : fleets.slice(guards, guards + attackers);
    const guardSet = hard ? fleets.slice(attackers, attackers + guards) : fleets.slice(0, guards);
    const rest = fleets.filter((f) => !attackSet.includes(f) && !guardSet.includes(f));

    // Defence: fronts it holds, most urgent first, and its homeworld. A guard stays where it is
    // unless its front has more than its share; the rest go to the least-covered, most urgent front.
    const mine = this.forces.map.fronts.filter((f) => f.owner === this.side).sort((a, b) => this.defendScore(b, seen, own) - this.defendScore(a, seen, own));
    const defendNodes = [...mine.map((f) => f.id), HOME_OF[this.side]];
    const defend = (list: Fleet[]) => {
      const cover = new Map<string, number>(defendNodes.map((d) => [d, 0]));
      const per = Math.max(1, Math.ceil(list.length / defendNodes.length));
      const later: Fleet[] = [];
      for (const f of list) {
        const cur = this.roles.get(f.id);
        if (cur?.role === 'defend' && cover.has(cur.node) && cover.get(cur.node)! < per) {
          cover.set(cur.node, cover.get(cur.node)! + 1);
          this.assign(f, cur);
        } else later.push(f);
      }
      for (const f of later) {
        const node = defendNodes.reduce((best, d) => (cover.get(d)! < cover.get(best)! ? d : best), defendNodes[0]);
        cover.set(node, cover.get(node)! + 1);
        this.assign(f, { role: 'defend', node, choke: false });
      }
    };

    // Attack.
    if (hard) this.buildPlan();
    const raids = Math.round(attackSet.length * this.persona.raidShare);
    const raiders = attackSet.slice(attackSet.length - raids);
    const strikers = attackSet.slice(0, attackSet.length - raids);
    const candidates = (hard ? this.plan.map((id) => this.frontById(id)).filter((f): f is MapFront => !!f) : this.forces.map.fronts.filter((f) => f.owner !== this.side && this.mayTarget(f.id)))
      .map((f) => ({ f, score: this.attackScore(f, seen, own, held), known: this.knownStrengthAt(f.id, seen) }))
      .sort((a, b) => (hard ? 0 : b.score - a.score));
    const unplaced: Fleet[] = [];
    if (this.persona.massOnOne && strikers.length) {
      const total = strikers.reduce((a, f) => a + this.strengthOf(f), 0);
      const cur = strikers.map((f) => this.roles.get(f.id)).find((a) => a?.role === 'attack');
      const keep = cur ? candidates.find((c) => c.f.id === cur.node && this.oddsOk(total, c.known)) : undefined;
      const pick = keep ?? candidates.find((c) => this.oddsOk(total, c.known) && strikers.every((f) => this.canReach(f, c.f.id)));
      if (pick) for (const f of strikers) this.assign(f, { role: 'attack', node: pick.f.id, choke: hard && pick.f.key });
      else unplaced.push(...strikers);
    } else {
      for (const f of strikers) {
        const s = this.strengthOf(f);
        // A fleet already on its way keeps its target while the target is still worth it.
        const cur = this.roles.get(f.id);
        const keep = cur?.role === 'attack' ? candidates.find((c) => c.f.id === cur.node && this.oddsOk(s, c.known)) : undefined;
        const pick = keep ?? candidates.find((c) => this.oddsOk(s, c.known) && this.canReach(f, c.f.id));
        if (pick) this.assign(f, { role: 'attack', node: pick.f.id, choke: hard && pick.f.key });
        else unplaced.push(f);
      }
    }
    // Helian raids: the player's lane fronts, best first.
    const laneTargets = candidates.filter((c) => c.f.lane && c.f.owner === this.player).sort((a, b) => b.score - a.score);
    for (const f of raiders) {
      const pick = laneTargets.find((c) => this.canReach(f, c.f.id));
      if (pick) this.assign(f, { role: 'raid', node: pick.f.id, choke: false });
      else unplaced.push(f);
    }
    // Hard pursues a player that runs after a defeat: winners go after the nearest seen beaten fleet.
    if (hard && this.usesProfile() && this.profile!.usualReaction() === this.data.profile.pursueAfter) {
      for (const f of [...unplaced]) {
        const prey = seen.filter((e) => !e.transit && this.mayTarget(e.at.node) && this.oddsOk(this.strengthOf(f), this.strengthOf(e))).sort((a, b) => dist(this.forces.positionOf(f), this.forces.positionOf(a)) - dist(this.forces.positionOf(f), this.forces.positionOf(b)))[0];
        if (prey && this.canReach(f, prey.at.node)) {
          this.assign(f, { role: 'attack', node: prey.at.node, choke: false });
          unplaced.splice(unplaced.indexOf(f), 1);
        }
      }
    }
    // Guards, fleets with nothing to attack and any left over defend.
    defend([...guardSet, ...unplaced, ...rest]);
    for (const id of [...this.roles.keys()]) if (!this.forces.fleet(id)) this.roles.delete(id);
  }

  private canReach(f: Fleet, node: string): boolean {
    if (!f.transit && f.at.node === node) return true;
    return this.forces.plan(f, f.transit ? f.transit.to : f.at, { node, sys: 0 }).ok;
  }

  /** The nearest unclaimed front with worlds to settle, or the nearest uncharted one. */
  expansionTarget(f: Fleet, taken: Set<string> = new Set()): string | null {
    const pos = this.forces.positionOf(f);
    const options = this.forces.map.fronts
      .filter((x) => OPEN.includes(x.owner) && !taken.has(x.id))
      // Open ground first, then fronts the Astrovalents hold (their nests must be cleared to settle).
      .sort((a, b) => Number(a.owner === 'astrovalent') - Number(b.owner === 'astrovalent') || Number(b.worlds > 0) - Number(a.worlds > 0) || dist(pos, a.pos) - dist(pos, b.pos));
    for (const x of options.slice(0, 8)) if (this.canReach(f, x.id)) return x.id;
    return null;
  }

  /** Hand a fleet its goal, doctrine and break-off rule through the fleet automation. */
  assign(f: Fleet, a: Assignment): void {
    const au = this.sys.autonomy;
    const p = au.plan(f);
    p.auto = true;
    const prev = this.roles.get(f.id);
    const doctrine: DoctrineId = a.role === 'raid' ? 'raiding' : a.role === 'attack' ? this.diff.attackDoctrine : this.diff.defendDoctrine;
    if (p.doctrine !== doctrine) au.setDoctrine(f, doctrine);
    p.retreat = { loss: a.choke ? (this.diff.chokeRetreatLoss ?? 1) : this.diff.retreatLoss, odds: a.choke ? Infinity : this.diff.retreatOdds };
    if (prev && prev.role === a.role && prev.node === a.node && p.goals.length) return;
    const kind: Goal['kind'] = a.role === 'raid' ? 'raid' : a.role === 'defend' ? 'hold' : this.diff.aggression === 'mirror' && this.forces.ownerOf(a.node) === this.player ? 'raid' : 'take';
    p.goals = [{ kind, node: a.node }];
    p.goalIndex = 0;
    p.raidArrived = null;
    this.roles.set(f.id, a);
    this.log(`${f.name}: ${a.role} ${this.forces.nodeName(a.node)}${a.choke ? ' (choke point: no retreat)' : ''}.`);
  }

  /** Idle fleets in the same system join into one. */
  private consolidate(): void {
    const idle = this.forces.fleets.filter((f) => f.side === this.side && !f.exercise && !f.transit && f.battle === null && !f.orders.length && this.forces.size(f) > 0 && !this.sys.autonomy.bound.has(f.id));
    const byPlace = new Map<string, Fleet[]>();
    for (const f of idle) {
      const k = `${f.at.node}:${f.at.sys}`;
      byPlace.set(k, [...(byPlace.get(k) ?? []), f]);
    }
    for (const list of byPlace.values()) {
      if (list.length < 2) continue;
      list.sort((a, b) => this.strengthOf(b) - this.strengthOf(a));
      const into = list[0];
      for (const f of list.slice(1)) if (!this.forces.mergeBlock(into, f) && this.forces.merge(into, f).ok) this.roles.delete(f.id);
    }
  }

  // ───────────────────────────── economic layer ─────────────────────────────

  phaseKey(table: Record<string, unknown>): string {
    const keys = Object.keys(table).map(Number).filter((k) => k <= this.economy.phase());
    return String(keys.length ? Math.max(...keys) : 0);
  }

  /** What it holds back: reserveYears of upkeep in capital and materials. */
  reserve(): { capital: number; materials: number; energy: number } {
    const up = this.economy.rates(this.side).upkeep;
    const y = this.data.economy.reserveYears;
    return { capital: up.capital * y, materials: up.materials * y, energy: up.energy * y };
  }

  /** Whether an order that adds this much upkeep a year keeps net income above the margin of income. */
  upkeepOk(extra: { capital: number; energy: number }): boolean {
    const r = this.economy.rates(this.side);
    const m = this.data.economy.upkeepMargin;
    const ok = (k: 'capital' | 'energy') => r.income[k] <= 0 ? extra[k] <= 0 : r.net[k] - extra[k] >= m * r.income[k];
    return ok('capital') && ok('energy');
  }

  private spareOk(c: { capital: number; materials: number; energy: number }, budget = Infinity): boolean {
    const s = this.economy.stocks[this.side], r = this.reserve();
    return c.capital <= budget && s.capital - c.capital >= r.capital && s.materials - c.materials >= r.materials && s.energy - c.energy >= 0;
  }

  shipUpkeepOf(unit: string, n: number): { capital: number; energy: number } {
    const d = this.forces.types.def(this.forces.types.idx(unit));
    const u = this.economy.data.upkeep;
    return {
      capital: scaleCost(n * d.costUC[0] * u.shipCapitalShare, this.economy.length),
      energy: scaleCost(n * u.shipEnergy[d.category === 'warship' ? 'warship' : 'spacecraft'], this.economy.length),
    };
  }

  economic(): void {
    this.influence();
    this.researchStep();
    this.buildStep();
    this.shipStep();
    this.expeditionStep();
    this.troopStep();
    this.commanders();
  }

  private influence(): void {
    const r = this.economy.rates(this.side);
    if (this.economy.stocks[this.side].capital < this.data.economy.emergencyBelowYears * r.upkeep.capital) this.research.emergencyFunds(this.side);
    else if (this.economy.stocks[this.side].capital >= r.upkeep.capital && this.research.mapTarget(this.side)) this.research.buyMap(this.side);
  }

  /** Paths in row order, then the cheapest open technology in the first row that has one. */
  researchStep(): string[] {
    const order = this.data.economy.rowOrder[this.difficulty];
    const done: string[] = [];
    for (let ph = 0; ph <= this.economy.phase(); ph++)
      for (const row of order) if (!this.research.pathOpen(this.side, ph, row) && !this.research.pathBlock(this.side, ph, row)) this.research.openPath(this.side, ph, row);
    for (let k = 0; k < 3; k++) {
      const open = this.research.tree(this.side).filter((n) => !this.research.researchBlock(this.side, n.id));
      if (!open.length) break;
      open.sort((a, b) => order.indexOf(a.row) - order.indexOf(b.row) || a.phase - b.phase || this.research.cost(this.side, a.id) - this.research.cost(this.side, b.id));
      if (!this.research.research(this.side, open[0].id).ok) break;
      done.push(open[0].id);
    }
    // A version step when it costs no more than upgradeShare of its research points.
    const pts = this.economy.stocks[this.side].research;
    for (const t of this.fieldedTypes()) {
      if (this.research.upgradeBlock(this.side, t)) continue;
      if (this.research.upgradeCost(this.side, t).research > this.data.economy.upgradeShare * pts) continue;
      if (this.research.startUpgrade(this.side, t).ok) {
        done.push(`upgrade:${this.forces.types.def(t).id}`);
        break;
      }
    }
    return done;
  }

  private fieldedTypes(): number[] {
    const out = new Set<number>();
    for (const f of this.forces.fleets) if (f.side === this.side) f.counts.forEach((n, t) => n && out.add(t));
    return [...out];
  }

  /** Each settlement with a free builder takes the first thing on the build order it can. */
  buildStep(): string[] {
    const list = this.data.economy.buildOrder[this.phaseKey(this.data.economy.buildOrder)];
    const out: string[] = [];
    const settlements = this.economy.of(this.side).slice().sort((a, b) => Number(b.prime) - Number(a.prime) || b.level - a.level);
    for (const s of settlements) {
      if (s.construction.length) continue;
      for (const id of list) {
        if (s.buildings.includes(id) || this.economy.buildingBlock(s, id)) continue;
        const c = this.economy.buildingCost(s, id);
        if (!this.spareOk(c) || !this.upkeepOk(this.economy.building(id).upkeep)) continue;
        if (this.economy.queueBuilding(s, id).ok) out.push(`${s.name}:${id}`);
        break;
      }
    }
    return out;
  }

  /** Ship weights for the phase, with counters to the player's favourite ships at hard. */
  mix(): Record<string, number> {
    const m = { ...this.persona.mix[this.phaseKey(this.persona.mix)] };
    if (this.usesProfile())
      for (const fav of this.profile!.favouriteShips()) {
        const c = this.data.profile.counters[fav];
        if (c) m[c] = (m[c] ?? 0) + this.data.profile.counterWeight;
      }
    return m;
  }

  /** The hull furthest below its share of the mix that this yard can build. */
  pickShip(s: Settlement, mix = this.mix()): string | null {
    const have = new Map<string, number>();
    let total = 0;
    for (const f of this.forces.fleets)
      if (f.side === this.side)
        f.counts.forEach((n, t) => {
          if (!n) return;
          const id = this.forces.types.def(t).id;
          have.set(id, (have.get(id) ?? 0) + n);
          total += n;
        });
    const room = this.room();
    const options = Object.entries(mix).filter(([id, w]) => w > 0 && room[this.forces.types.def(this.forces.types.idx(id)).category] > 0 && !this.economy.shipBlock(s, id));
    if (!options.length) return null;
    const sum = options.reduce((a, [, w]) => a + w, 0);
    options.sort((a, b) => b[1] / sum - (have.get(b[0]) ?? 0) / Math.max(1, total) - (a[1] / sum - (have.get(a[0]) ?? 0) / Math.max(1, total)));
    return options[0][0];
  }

  /**
   * Ships it may still add under the fleet ceiling (its phase and rank: fleets × ships per fleet of
   * each kind), counting what is already in production. The AI keeps to the ceiling the player has.
   */
  room(): Record<'warship' | 'spacecraft', number> {
    return this.research.room(this.side);
  }

  /** Ships per fleet before new ships form a new fleet: fleetShips, or the ceiling's per-fleet size if smaller. */
  fullFleet(): number {
    const c = this.research.ceiling(this.side);
    return Math.min(this.data.economy.fleetShips, c.anyKind ? c.warships : c.warships + c.spacecraft);
  }

  /** Ships: shipShare of spare capital, in batches, at yards with a free line. */
  shipStep(): string[] {
    const st = this.economy.stocks[this.side];
    let budget = Math.max(0, (st.capital - this.reserve().capital) * this.diff.shipShare);
    const out: string[] = [];
    // Expanders facing nests get their dropships first, and room under the ceiling is kept for them.
    const wanted = this.dropshipsWanted();
    let reserve = wanted.reduce((a, w) => a + w.n, 0);
    const dropCat = this.forces.types.def(this.forces.types.idx('dropship')).category;
    for (const w of wanted) {
      for (const s of this.economy.of(this.side)) {
        if (s.production.length) continue;
        const n = Math.min(w.n, this.room()[dropCat]);
        if (n <= 0) break;
        const one = this.economy.shipCost(s, 'dropship');
        if (!this.spareOk({ materials: one.materials * n, capital: one.capital * n, energy: one.energy * n }, budget)) continue;
        if (this.economy.queueShips(s, 'dropship', n, w.fleet.id).ok) {
          budget -= one.capital * n;
          reserve -= n;
          out.push(`${s.name}:${n} dropship`);
          break;
        }
      }
    }
    const mix = this.mix();
    for (const s of this.economy.of(this.side)) {
      if (s.production.length) continue;
      const id = this.pickShip(s, mix);
      if (!id) continue;
      const cat = this.forces.types.def(this.forces.types.idx(id)).category;
      let n = Math.min(this.data.economy.batch, this.room()[cat] - (cat === dropCat || this.research.ceiling(this.side).anyKind ? Math.max(0, reserve) : 0));
      while (n > 0) {
        const one = this.economy.shipCost(s, id);
        const c = { materials: one.materials * n, capital: one.capital * n, energy: one.energy * n };
        if (this.spareOk(c, budget) && this.upkeepOk(this.shipUpkeepOf(id, n))) break;
        n--;
      }
      if (n <= 0) continue;
      const cost = this.economy.shipCost(s, id);
      const to = this.reinforceTarget(s);
      if (this.economy.queueShips(s, id, n, to?.id).ok) {
        budget -= cost.capital * n;
        out.push(`${s.name}:${n} ${id}`);
      }
    }
    return out;
  }

  /** Ships already ordered or on their way for a fleet. */
  inbound(f: Fleet): number {
    let n = 0;
    for (const s of this.economy.of(this.side)) for (const q of s.production) if (q.forFleet === f.id) n += q.count - q.built;
    for (const [id, to] of this.sys.autonomy.bound) {
      const g = to === f.id ? this.forces.fleet(id) : undefined;
      if (g) n += this.forces.size(g);
    }
    return n;
  }

  /** The nearest fleet within reinforceLy that defends or attacks and is under fleetShips: new ships go to it. */
  reinforceTarget(s: Settlement): Fleet | null {
    const pos = this.forces.placePos({ node: s.node, sys: s.sys });
    const d = (f: Fleet) => dist(pos, this.forces.positionOf(f));
    const list = this.forces.fleets.filter((f) => {
      const r = this.roles.get(f.id)?.role;
      return f.side === this.side && (r === 'defend' || r === 'attack') && this.forces.size(f) > 0 && this.forces.size(f) + this.inbound(f) < this.fullFleet() && d(f) <= this.data.economy.reinforceLy;
    });
    list.sort((a, b) => d(a) - d(b));
    return list[0] ?? null;
  }

  /** Fleets sent to expand found outposts (or stations) where they stand, up to outpostsPerDecision. */
  expeditionStep(): number {
    let left = this.data.economy.outpostsPerDecision;
    for (const f of this.forces.fleets) {
      if (left <= 0) break;
      if (f.side !== this.side || f.transit || f.battle !== null) continue;
      const a = this.roles.get(f.id);
      if (!a || a.role !== 'expand') continue;
      for (const kind of ['outpost', 'station'] as const) {
        if (this.economy.expeditionBlock(this.side, kind, f.at.node, f.at.sys)) continue;
        if (!this.spareOk(this.economy.expeditionCost(kind))) continue;
        if (this.economy.launchExpedition(this.side, kind, f.at.node, f.at.sys).ok) {
          left--;
          this.log(`${f.name} founds ${kind === 'outpost' ? 'an outpost' : 'a station'} at ${this.forces.placeName(f.at)}.`);
          break;
        }
      }
    }
    return this.data.economy.outpostsPerDecision - left;
  }

  /** Infiltrators for clearing nests: groundCompanies at a time, when none are trained or training. */
  troopStep(): boolean {
    const own = this.economy.of(this.side);
    const have = own.some((s) => s.troops.some((t) => t.unit === 'infiltrator' && t.count > 0) || s.training.some((q) => q.id === 'infiltrator'));
    // Train when an expander facing nests has troop space and nothing aboard, and none wait at a depot.
    const fr = this.sys.frontier;
    const wanting = !!fr && this.forces.fleets.some((f) => {
      const a = this.roles.get(f.id);
      return f.side === this.side && a?.role === 'expand' && fr.capacity(f) > 0 && fr.carried(f) === 0 && this.frontNeedsClearing(a.node);
    });
    if (have || !wanting) return false;
    const s = own.find((x) => !this.economy.groundBlock(x, 'infiltrator'));
    if (!s || !this.spareOk(this.economy.groundCost(s, 'infiltrator'))) return false;
    return this.economy.queueGround(s, 'infiltrator', this.data.economy.groundCompanies).ok;
  }

  /** Whether a front has a system that could be settled but for nests. */
  private frontNeedsClearing(node: string): boolean {
    const fr = this.sys.frontier;
    if (!fr) return false;
    const systems = this.forces.systemsOf(node);
    for (let i = 0; i < systems.length; i++) if (fr.liveNests(node, i).length && this.economy.worldBody(node, i)) return true;
    return false;
  }

  /** Dropships each expander facing nests still lacks (dropshipsPerExpander, less those it has or has on order). */
  dropshipsWanted(): { fleet: Fleet; n: number }[] {
    const ti = this.forces.types.idx('dropship');
    const out: { fleet: Fleet; n: number }[] = [];
    for (const f of this.forces.fleets) {
      if (f.side !== this.side) continue;
      const a = this.roles.get(f.id);
      if (a?.role !== 'expand' || !this.frontNeedsClearing(a.node)) continue;
      let have = f.counts[ti] ?? 0;
      for (const s of this.economy.of(this.side)) for (const q of s.production) if (q.forFleet === f.id && q.id === 'dropship') have += q.count - q.built;
      for (const [id, to] of this.sys.autonomy.bound) if (to === f.id) have += this.forces.fleet(id)?.counts[ti] ?? 0;
      const n = this.data.economy.dropshipsPerExpander - have;
      if (n > 0) out.push({ fleet: f, n });
    }
    return out;
  }

  private commanders(): void {
    const m = this.sys.morale;
    if (!m) return;
    for (const f of this.forces.fleets) if (f.side === this.side && !m.replaceBlock(f)) m.replaceCommander(f);
  }

  // ───────────────────────────── tactical layer ─────────────────────────────

  tactical(): void {
    for (const f of this.forces.fleets) {
      if (f.side !== this.side || this.forces.size(f) <= 0) continue;
      if (f.battle === null) this.groups(f);
      this.formation(f);
      this.settle(f);
      this.covert(f);
      this.lure(f);
    }
  }

  /** Escorts guard the heavy hulls, strike craft screen, and heavy hulls suppress. */
  groups(f: Fleet): number {
    const t = this.data.tactics;
    const au = this.sys.autonomy;
    const heavy = t.suppressHulls.some((id) => f.counts[this.forces.types.idx(id)] > 0);
    let made = 0;
    const form = (ids: string[], order: 'escort' | 'screen' | 'suppress') => {
      for (const id of ids) {
        const ti = this.forces.types.idx(id);
        const loose = this.forces.looseOf(f, ti);
        if (loose < 2) continue;
        const g = au.formGroup(f, ti, loose, `${this.forces.types.def(ti).name} ${order}`);
        if (!g) continue;
        au.groupPlan(f, g).orders = order;
        made++;
      }
    };
    if (heavy) {
      form(t.escortHulls, 'escort');
      form(t.suppressHulls, 'suppress');
    }
    form(t.screenCraft, 'screen');
    return made;
  }

  /** Hard: fight in the formation that counters the player's favourite. */
  private formation(f: Fleet): void {
    if (!this.usesProfile()) return;
    const fav = this.profile!.favouriteFormation();
    if (!fav) return;
    const want = this.data.profile.formationCounter[fav];
    if (want && this.sys.autonomy.plan(f).formation !== want) this.sys.autonomy.setFormation(f, want);
  }

  /**
   * An expanding fleet at its front heads for a settleable system; if nests stand in the way it
   * fetches infiltrators and lands them.
   */
  settle(f: Fleet): void {
    const a = this.roles.get(f.id);
    if (!a || a.role !== 'expand' || f.transit || f.battle !== null) return;
    const fr = this.sys.frontier;
    // At a depot with room aboard: embark the infiltrators (even with the goal's order already given).
    const here = this.economy.settlementAt(f.at.node, f.at.sys);
    if (fr && here?.side === this.side && fr.capacity(f) > fr.carried(f) && this.frontNeedsClearing(a.node) && here.troops.some((t) => t.unit === 'infiltrator' && t.count > 0)) {
      const st = here.troops.find((t) => t.unit === 'infiltrator')!;
      fr.embark(f, here, 'infiltrator', st.count);
    }
    // Troops aboard after a trip to the depot: back to the front.
    const p = this.sys.autonomy.plan(f);
    if (fr && p.goals[0]?.node !== a.node && fr.carried(f) > 0) {
      p.goals = [{ kind: 'take', node: a.node }];
      p.goalIndex = 0;
    }
    if (f.orders.length || f.at.node !== a.node) return;
    const systems = this.forces.systemsOf(a.node);
    const free = (i: number) => this.economy.worldBody(a.node, i) && !this.economy.settlementAt(a.node, i) && !this.economy.expeditions.some((e) => e.node === a.node && e.sys === i);
    // Explored systems first (an expedition needs one), nearest first.
    const order = systems.map((_, i) => i).filter(free).sort((x, y) => this.forces.localDistance(a.node, f.at.sys, x) - this.forces.localDistance(a.node, f.at.sys, y));
    const clear = order.find((i) => !fr || !fr.liveNests(a.node, i).length);
    if (clear !== undefined) {
      if (clear !== f.at.sys) this.forces.issue(f, { kind: 'move', target: { node: a.node, sys: clear } });
      return;
    }
    const nested = order[0];
    if (nested === undefined || !fr) return;
    if (f.at.sys !== nested) {
      this.forces.issue(f, { kind: 'move', target: { node: a.node, sys: nested } });
      return;
    }
    const nest = fr.liveNests(a.node, nested)[0];
    if (nest && !fr.landBlock(f, { kind: 'nest', nest: nest.id })) {
      fr.land(f, { kind: 'nest', nest: nest.id });
      this.log(`${f.name} lands troops against a nest at ${this.forces.placeName(f.at)}.`);
      return;
    }
    // No troops aboard: pick them up where they are trained.
    if (fr.capacity(f) > fr.carried(f)) {
      const depot = this.economy.of(this.side).find((s) => s.troops.some((t) => t.unit === 'infiltrator' && t.count > 0));
      if (depot) this.fetchTroops(f, depot);
    }
  }

  /** Send the fleet to the depot: its goal becomes the depot's system, so auto takes it there and keeps it there. */
  private fetchTroops(f: Fleet, s: Settlement): void {
    const p = this.sys.autonomy.plan(f);
    p.goals = [{ kind: 'hold', node: s.node, sys: s.sys }];
    p.goalIndex = 0;
  }

  /** Rajian defenders at key fronts cloak; Helian fleets raise interdiction fields over the lane keys they hold. */
  private covert(f: Fleet): void {
    const cv = this.sys.covert;
    if (!cv || f.battle !== null || f.transit) return;
    const a = this.roles.get(f.id);
    const front = this.forces.map.fronts.find((x) => x.id === f.at.node);
    if (this.side === 'rajian' && a?.role === 'defend' && a.node === f.at.node && front?.key && !f.orders.length && !f.cloaked && !cv.cloakBlock(f)) {
      cv.cloak(f);
      this.log(`${f.name} lies cloaked in ambush at ${this.forces.placeName(f.at)}.`);
    }
    if (this.side === 'helian' && this.persona.interdictKeys && front?.key && front.owner === this.side && !cv.fieldBlock(f)) {
      if (this.economy.stocks[this.side].energy - this.data.covert.fieldEnergy >= this.reserve().energy) cv.raiseField(f);
    }
  }

  /** A Helian raid on a player front vents a surge when a Lepidex swarm is near, then leaves. */
  lure(f: Fleet): boolean {
    const fr = this.sys.frontier;
    const a = this.roles.get(f.id);
    if (!fr || this.side !== 'helian' || a?.role !== 'raid' || f.transit || f.battle !== null || f.at.node !== a.node) return false;
    if (this.forces.ownerOf(f.at.node) !== this.player) return false;
    const p = this.forces.positionOf(f);
    const near = fr.roamers.some((r) => r.kind === LEPIDEX && !r.lure && dist(r.pos, p) <= this.data.tactics.lureRangeLy);
    if (!near || !fr.lure(f).ok) return false;
    // The raid is over: the fleet heads home before the swarm arrives.
    this.sys.autonomy.plan(f).raidArrived = -Infinity;
    this.log(`${f.name} vents a surge at ${this.forces.placeName(f.at)} to draw a swarm onto the enemy, and withdraws.`);
    return true;
  }

  // ───────────────────────────── record ─────────────────────────────

  /** One line for the debug panel. */
  status(): string {
    const count = (r: AiRole) => [...this.roles.values()].filter((a) => a.role === r).length;
    return `${this.diff.label} ${this.side} AI · aggression ${Math.round(this.aggression * 100)}% · defend ${count('defend')} · attack ${count('attack')} · raid ${count('raid')} · expand ${count('expand')}${this.plan.length ? ` · plan ${this.plan.length}` : ''}`;
  }

  private log(text: string): void {
    this.events.push({ hours: this.now, text });
    if (this.events.length > 200) this.events.shift();
  }
}

