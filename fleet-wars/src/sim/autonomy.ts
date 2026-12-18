/**
 * Fleet doctrines and automation (spec: Fleet doctrines and automation; milestone 8).
 *
 * Each fleet carries standing orders: ship designs (version and fit per hull), a composition it
 * reinforces toward, a formation, a doctrine, goals, hand-made groups with roles and standing
 * orders, drawn plays and a playbook. A fleet on auto pursues its goals and runs its plays by
 * itself; a direct order from the commander takes it into manual command until it is handed back.
 * Automated fleets post their wins, losses and requests for reinforcement.
 *
 * Every number is in data/doctrine.json and proposed.
 */
import type { DoctrineData, DoctrineDef, DoctrineId, FactionId, FitDef, FormationKind, GoalKind, PlayCondition, RoleId, StandingOrder } from '../data/types';
import type { Battle } from './battle';
import type { Economy, Settlement } from './economy';
import { HOME_OF } from './fog';
import { nearestSystem } from './clusters';
import { squadSlots, type PlayLeg, type SlotSquad } from './formations';
import type { Fleet, Forces, OrderResult, Place } from './forces';
import type { Research } from './research';
import { dist, type Vec3 } from './vec';

export interface GroupPlan {
  name: string;
  role: RoleId;
  /** A standing order that overrides the role; null to follow the role. */
  orders: StandingOrder | null;
}

export interface PlayRoute {
  group: number;
  legs: PlayLeg[];
  /** Turn around and regroup at the slot when the last leg is flown. */
  regroup: boolean;
}

export interface Play {
  id: number;
  name: string;
  routes: PlayRoute[];
}

export interface PlaybookEntry {
  play: number;
  when: PlayCondition;
}

export interface Goal {
  kind: GoalKind;
  node: string;
  /** Patrol: the other end of the beat. */
  to?: string;
  /** Take or hold: a particular system of the front (otherwise the nearest). */
  sys?: number;
}

export interface Design {
  version: number;
  fit: string;
}

export interface FleetPlan {
  auto: boolean;
  doctrine: DoctrineId;
  formation: FormationKind;
  /** Positions the commander dragged in the designer, by slot key (overrides the preset). */
  slots: Map<string, Vec3>;
  groups: Map<number, GroupPlan>;
  plays: Play[];
  playbook: PlaybookEntry[];
  goals: Goal[];
  goalIndex: number;
  /** Target ships by type index; the fleet reinforces toward it. */
  composition: Map<number, number>;
  designs: Map<number, Design>;
  lastReinforce: number;
  lastRequest: number;
  lastDesignRequest: number;
  /** Raid: when it reached its target. */
  raidArrived: number | null;
  /** Break-off rule set over the doctrine's (the enemy AI's difficulty sets it; milestone 9). */
  retreat: { loss: number; odds: number } | null;
}

export interface AutoEvent {
  hours: number;
  side: FactionId;
  fleet: number;
  text: string;
  place?: Place;
  battle?: number;
}

const key = (b: number, f: number) => `${b}:${f}`;

export class Autonomy {
  readonly plans = new Map<number, FleetPlan>();
  readonly events: AutoEvent[] = [];
  now = 0;
  private reviewAt = 0;
  /** Reinforcement fleets on their way: ships fleet → the fleet they join. */
  readonly bound = new Map<number, number>();
  /** Ships each fleet had as it entered a battle. */
  private startSize = new Map<string, number>();
  /** Fleets that still choose a play once the battle has formed. */
  private pending = new Map<string, boolean>();
  private broke = new Set<string>();
  private reported = new Set<number>();
  private nextPlay = 1;

  constructor(
    readonly forces: Forces,
    readonly economy: Economy,
    readonly research: Research | null,
    readonly data: DoctrineData,
  ) {
    this.now = forces.now;
    this.reviewAt = this.now;
    forces.standingCfg = data.standing;
    forces.formation = (fleet, squads) => this.formationFor(fleet, squads);
    forces.targetWeight = (fleet, type) => this.targetWeight(fleet, type);
    const prevEdge = forces.squadEdge;
    forces.squadEdge = (fleet, type) => {
      const e = prevEdge(fleet, type);
      const fit = this.fitOf(fleet, type);
      return { attack: e.attack * fit.attack, defense: e.defense * fit.defense, speed: e.speed * fit.speed };
    };
    forces.squadRange = (fleet, type) => this.fitOf(fleet, type).range;
    forces.onBattleJoin = (b, fleet, arriving) => this.joined(b, fleet, arriving);
    forces.afterStep = (b) => this.watch(b);
    const prevMerge = forces.onMerge;
    forces.onMerge = (into, from) => {
      prevMerge(into, from);
      this.mergePlans(into, from);
    };
    const prevDetach = forces.onDetach;
    forces.onDetach = (from, to) => {
      prevDetach(from, to);
      const p = this.plan(from);
      const q = this.plan(to);
      q.doctrine = p.doctrine;
      q.formation = p.formation;
      for (const [t, d] of p.designs) q.designs.set(t, { ...d });
    };
    economy.onReinforce = (ships, target) => this.bound.set(ships.id, target);
  }

  // ───────────────────────────── plans ─────────────────────────────

  plan(fleet: Fleet | number): FleetPlan {
    const id = typeof fleet === 'number' ? fleet : fleet.id;
    let p = this.plans.get(id);
    if (!p) {
      p = {
        auto: true,
        doctrine: this.data.doctrines.default,
        formation: this.data.formations.default,
        slots: new Map(),
        groups: new Map(),
        plays: [],
        playbook: [],
        goals: [],
        goalIndex: 0,
        composition: new Map(),
        designs: new Map(),
        lastReinforce: -Infinity,
        lastRequest: -Infinity,
        lastDesignRequest: -Infinity,
        raidArrived: null,
        retreat: null,
      };
      this.plans.set(id, p);
    }
    return p;
  }

  doctrineOf(fleet: Fleet | number): DoctrineDef {
    return this.data.doctrines[this.plan(fleet).doctrine];
  }

  fitOf(fleet: number, type: number): FitDef {
    const id = this.plans.get(fleet)?.designs.get(type)?.fit ?? this.data.fits.default;
    return this.data.fits.list.find((f) => f.id === id) ?? this.data.fits.list[0];
  }

  /** Doctrine target weights: by unit id, @warship, @spacecraft or @unarmed. */
  targetWeight(fleet: number, type: number): number {
    const p = this.plans.get(fleet);
    if (!p) return 1;
    const t = this.data.doctrines[p.doctrine].targets;
    const d = this.forces.types.def(type);
    let w = t[d.id] ?? 1;
    if (d.category === 'warship' && t['@warship']) w *= t['@warship'];
    if (d.category === 'spacecraft' && t['@spacecraft']) w *= t['@spacecraft'];
    if (!(d.stats.attack ?? 0) && t['@unarmed']) w *= t['@unarmed'];
    return w;
  }

  /** The commander gives a direct order: the fleet leaves its auto goals until handed back. */
  takeOver(fleet: Fleet): boolean {
    const p = this.plan(fleet);
    if (!p.auto) return false;
    p.auto = false;
    return true;
  }

  handBack(fleet: Fleet): void {
    const p = this.plan(fleet);
    p.auto = true;
    this.reviewAt = Math.min(this.reviewAt, this.now);
    this.review(fleet);
  }

  setDoctrine(fleet: Fleet, id: DoctrineId): void {
    this.plan(fleet).doctrine = id;
    this.forces.setStance(fleet, this.data.doctrines[id].stance);
  }

  setFormation(fleet: Fleet, kind: FormationKind): void {
    const p = this.plan(fleet);
    p.formation = kind;
    p.slots.clear();
  }

  setSlot(fleet: Fleet, slotKey: string, pos: Vec3): void {
    this.plan(fleet).slots.set(slotKey, pos);
  }

  // ── groups ──

  formGroup(fleet: Fleet, type: number, n: number, name?: string): number {
    const p = this.plan(fleet);
    if (fleet.groups.size >= this.data.space.maxGroups) return 0;
    const id = this.forces.formGroup(fleet, type, n);
    if (!id) return 0;
    const d = this.forces.types.def(type);
    p.groups.set(id, { name: name ?? `${d.name} group ${id}`, role: this.data.roles.default, orders: null });
    return id;
  }

  groupPlan(fleet: Fleet, id: number): GroupPlan {
    const p = this.plan(fleet);
    let g = p.groups.get(id);
    if (!g) p.groups.set(id, (g = { name: `Group ${id}`, role: this.data.roles.default, orders: null }));
    return g;
  }

  disband(fleet: Fleet, id: number): void {
    const p = this.plan(fleet);
    this.forces.disbandGroup(fleet, id);
    p.groups.delete(id);
    p.slots.delete(`g${id}`);
    for (const play of p.plays) play.routes = play.routes.filter((r) => r.group !== id);
  }

  /** A group's effective standing order: its own order, or its role. */
  standingOf(fleet: Fleet, group: number): StandingOrder | null {
    if (!group) return null;
    const g = this.plan(fleet).groups.get(group);
    if (!g) return null;
    return g.orders ?? g.role;
  }

  // ── plays ──

  addPlay(fleet: Fleet, name: string, routes: PlayRoute[]): OrderResult & { id?: number } {
    const p = this.plan(fleet);
    if (p.plays.length >= this.data.space.maxPlays) return { ok: false, reason: `A fleet saves at most ${this.data.space.maxPlays} plays.` };
    const sp = this.data.space;
    const clean = routes
      .filter((r) => fleet.groups.has(r.group) && r.legs.length)
      .map((r) => ({ group: r.group, regroup: r.regroup, legs: r.legs.slice(0, sp.maxLegs).map((l) => ({ turn: Math.max(-180, Math.min(180, l.turn)), km: Math.max(sp.legMinKm, Math.min(sp.legMaxKm, l.km)) })) }));
    if (!clean.length) return { ok: false, reason: 'Draw at least one leg for a group.' };
    const id = this.nextPlay++;
    p.plays.push({ id, name: name || `Play ${id}`, routes: clean });
    return { ok: true, id };
  }

  deletePlay(fleet: Fleet, id: number): void {
    const p = this.plan(fleet);
    p.plays = p.plays.filter((x) => x.id !== id);
    p.playbook = p.playbook.filter((e) => e.play !== id);
  }

  setPlaybook(fleet: Fleet, entries: PlaybookEntry[]): void {
    const p = this.plan(fleet);
    p.playbook = entries.filter((e) => p.plays.some((x) => x.id === e.play) && this.data.playbook.conditions.includes(e.when));
  }

  /** Call a saved play in the fleet's battle: one order for every group it routes. */
  runPlay(fleet: Fleet, playId: number): OrderResult {
    const b = this.forces.battle(fleet.battle);
    if (!b) return { ok: false, reason: 'Plays run in battle.' };
    const play = this.plan(fleet).plays.find((x) => x.id === playId);
    if (!play) return { ok: false, reason: 'No such play.' };
    const routes = play.routes.map((r) => ({
      squads: b.squads.filter((q) => q.fleet === fleet.id && q.group === r.group && b.alive(q)).map((q) => q.id),
      legs: r.legs,
      regroup: r.regroup,
    }));
    const n = b.runPlay(fleet.id, play.name, routes, this.data.space.kmPerBU);
    return n ? { ok: true } : { ok: false, reason: 'None of the play\u2019s groups are in the battle.' };
  }

  // ── goals, composition, designs ──

  addGoal(fleet: Fleet, goal: Goal): OrderResult {
    const p = this.plan(fleet);
    if (p.goals.length >= this.data.auto.maxGoals) return { ok: false, reason: `At most ${this.data.auto.maxGoals} goals.` };
    if (!this.data.auto.goalKinds.includes(goal.kind)) return { ok: false, reason: 'Unknown goal.' };
    if (goal.kind === 'patrol' && !goal.to) return { ok: false, reason: 'A patrol needs two fronts.' };
    p.goals.push({ ...goal });
    return { ok: true };
  }

  removeGoal(fleet: Fleet, i: number): void {
    const p = this.plan(fleet);
    p.goals.splice(i, 1);
    if (p.goalIndex >= p.goals.length) p.goalIndex = 0;
    p.raidArrived = null;
  }

  setComposition(fleet: Fleet, type: number, n: number): void {
    const p = this.plan(fleet);
    if (n > 0) p.composition.set(type, Math.floor(n));
    else p.composition.delete(type);
  }

  setDesign(fleet: Fleet, type: number, design: Partial<Design>): void {
    const p = this.plan(fleet);
    const cur = p.designs.get(type) ?? { version: 1, fit: this.data.fits.default };
    const next = { ...cur, ...design };
    next.version = Math.max(1, Math.min(this.forces.types.data.versions, Math.round(next.version)));
    if (!this.data.fits.list.some((f) => f.id === next.fit)) next.fit = this.data.fits.default;
    if (this.forces.types.def(type).id === 'recon') next.fit = this.data.fits.default;
    p.designs.set(type, next);
  }

  /** Share of the composition the fleet has now (1 when it has no composition). */
  strengthShare(fleet: Fleet): number {
    const p = this.plan(fleet);
    let want = 0, have = 0;
    for (const [t, n] of p.composition) {
      want += n;
      have += Math.min(n, fleet.counts[t]);
    }
    return want ? have / want : 1;
  }

  /** Ships still missing from the composition, after what is already ordered or on its way. */
  missing(fleet: Fleet): Map<number, number> {
    const p = this.plan(fleet);
    const coming = new Map<number, number>();
    for (const [shipId, target] of this.bound) {
      const f = this.forces.fleet(shipId);
      if (target !== fleet.id || !f) continue;
      f.counts.forEach((n, t) => n && coming.set(t, (coming.get(t) ?? 0) + n));
    }
    for (const s of this.economy.of(fleet.side))
      for (const q of s.production)
        if (q.forFleet === fleet.id) {
          const t = this.forces.types.idx(q.id);
          coming.set(t, (coming.get(t) ?? 0) + q.count - q.built);
        }
    const out = new Map<number, number>();
    for (const [t, n] of p.composition) {
      const m = n - fleet.counts[t] - (coming.get(t) ?? 0);
      if (m > 0) out.set(t, m);
    }
    return out;
  }

  // ───────────────────────────── formation ─────────────────────────────

  slotSquads(squads: { type: number; group: number }[]): SlotSquad[] {
    return squads.map((q) => {
      const d = this.forces.types.def(q.type);
      return { key: q.group ? `g${q.group}` : `t${q.type}`, category: d.category, weight: d.costUC[0] };
    });
  }

  formationFor(fleet: Fleet, squads: { type: number; group: number; units: number[] }[]): { slots: Vec3[]; standing: (StandingOrder | null)[] } {
    const p = this.plan(fleet);
    const slots = squadSlots(p.formation, this.slotSquads(squads), p.slots, this.data.formations);
    return { slots, standing: squads.map((q) => this.standingOf(fleet, q.group)) };
  }

  // ───────────────────────────── battle ─────────────────────────────

  private joined(b: Battle, fleet: Fleet, arriving: boolean): void {
    this.startSize.set(key(b.id, fleet.id), this.forces.size(fleet));
    this.pending.set(key(b.id, fleet.id), arriving);
  }

  private commanding(b: Battle, side: FactionId): boolean {
    return b.manual && b.manualSide === side;
  }

  /** Does a playbook condition hold for this fleet in this battle? */
  holds(b: Battle, fleet: Fleet, when: PlayCondition, arriving: boolean): boolean {
    const mine = b.strength(fleet.side);
    const theirs = b.strength(fleet.side === 'rajian' ? 'helian' : 'rajian');
    const r = this.data.playbook.outnumberedRatio;
    switch (when) {
      case 'outnumbered':
        return theirs >= mine * r && theirs > 0;
      case 'outnumbering':
        return mine >= theirs * r && mine > 0;
      case 'attacking':
        return arriving;
      case 'defending':
        return !arriving;
      case 'station': {
        const s = this.economy.settlementAt(b.node, b.sys);
        return !!s && s.side !== fleet.side;
      }
      case 'choke':
        return !!this.forces.map.fronts.find((f) => f.id === b.node)?.key;
      case 'always':
        return true;
    }
  }

  /** After each battle step: auto fleets pick their play, break off when the doctrine says, and report the result. */
  private watch(b: Battle): void {
    for (const [k, arriving] of this.pending) {
      const [bid, fid] = k.split(':').map(Number);
      if (bid !== b.id) continue;
      this.pending.delete(k);
      const fleet = this.forces.fleet(fid);
      if (!fleet || fleet.battle !== b.id) continue;
      const p = this.plan(fleet);
      if (!p.auto || this.commanding(b, fleet.side)) continue;
      const entry = p.playbook.find((e) => this.holds(b, fleet, e.when, arriving));
      if (entry && this.runPlay(fleet, entry.play).ok) {
        const play = p.plays.find((x) => x.id === entry.play)!;
        this.log(fleet, `${fleet.name} runs ${play.name} at ${this.forces.placeName(fleet.at)}.`, { battle: b.id });
      }
    }
    if (!b.outcome) {
      for (const bf of b.fleets.values()) {
        if (bf.left) continue;
        const fleet = this.forces.fleet(bf.id);
        const k = key(b.id, bf.id);
        if (!fleet || this.broke.has(k) || !this.plan(fleet).auto || this.commanding(b, fleet.side)) continue;
        const doc = this.doctrineOf(fleet);
        const rule = this.plan(fleet).retreat ?? { loss: doc.retreatLoss, odds: doc.retreatOdds };
        const start = this.startSize.get(k) ?? this.forces.size(fleet);
        const lost = start ? 1 - this.forces.size(fleet) / start : 0;
        const mine = b.strength(fleet.side);
        const theirs = b.strength(fleet.side === 'rajian' ? 'helian' : 'rajian');
        if ((rule.loss < 1 && lost >= rule.loss) || (mine > 0 && theirs >= mine * rule.odds)) {
          this.broke.add(k);
          this.forces.setStance(fleet, 'evade');
          this.log(fleet, `${fleet.name} breaks off at ${this.forces.placeName(fleet.at)}: ${lost >= rule.loss ? `${Math.round(lost * 100)}% of its ships lost` : 'the odds are against it'}.`, { battle: b.id });
        }
      }
      return;
    }
    if (this.reported.has(b.id)) return;
    this.reported.add(b.id);
    for (const bf of b.fleets.values()) {
      const k = key(b.id, bf.id);
      const fleet = this.forces.fleet(bf.id);
      const start = this.startSize.get(k) ?? 0;
      this.startSize.delete(k);
      const wasBroken = this.broke.delete(k);
      if (!this.plans.get(bf.id)?.auto) continue;
      const left = fleet ? this.forces.size(fleet) : 0;
      const where = this.forces.placeName({ node: b.node, sys: b.sys });
      const won = b.outcome.winner === bf.side;
      const lost = start - left;
      const side = bf.side;
      const text = !fleet
        ? `Lost with all hands at ${where}.`
        : won
          ? `${fleet.name} reports victory at ${where}: ${lost ? `${lost.toLocaleString('en-US')} of ${start.toLocaleString('en-US')} ships lost` : 'no losses'}.`
          : b.outcome.winner === null
            ? `${fleet.name} reports a stalemate at ${where}.`
            : `${fleet.name} reports defeat at ${where}: ${lost.toLocaleString('en-US')} of ${start.toLocaleString('en-US')} ships lost.`;
      this.events.push({ hours: b.startedAt + b.time, side, fleet: bf.id, text, place: { node: b.node, sys: b.sys }, battle: b.id });
      // A fleet that came out of battle broken goes back to the stance of its doctrine.
      if (fleet && wasBroken) fleet.stance = this.doctrineOf(fleet).stance;
    }
  }

  // ───────────────────────────── world ─────────────────────────────

  advance(hours: number): void {
    this.now = hours;
    this.bring();
    if (hours < this.reviewAt) return;
    this.reviewAt = hours + this.data.auto.reviewHours;
    for (const f of this.forces.fleets.slice()) {
      if (this.bound.has(f.id) || !this.forces.fleet(f.id)) continue;
      const p = this.plans.get(f.id);
      if (p?.auto) this.review(f);
    }
    for (const id of [...this.plans.keys()]) if (!this.forces.fleet(id)) this.plans.delete(id);
  }

  /** Reinforcements sail to their fleet and join it when they meet. */
  private bring(): void {
    for (const [shipId, targetId] of this.bound) {
      const ships = this.forces.fleet(shipId);
      const target = this.forces.fleet(targetId);
      if (!ships) {
        this.bound.delete(shipId);
        continue;
      }
      if (!target) {
        // Their fleet is gone: they stay a fleet of their own, under auto.
        this.bound.delete(shipId);
        continue;
      }
      if (ships.transit || ships.battle !== null) continue;
      // They gather at the yard until the order that made them is done, then sail as one.
      if (this.economy.of(ships.side).some((s) => s.node === ships.at.node && s.sys === ships.at.sys && s.production.some((q) => q.forFleet === targetId))) continue;
      // The fleet ceiling would not let them join (milestone 10): they stay a fleet of their own.
      const capped = this.forces.mergeCap(target, ships);
      if (capped) {
        this.bound.delete(shipId);
        this.log(ships, `${ships.name} cannot join ${target.name}: ${capped} They stay a fleet of their own.`);
        continue;
      }
      if (!this.forces.mergeBlock(target, ships)) {
        const n = this.forces.size(ships);
        this.forces.merge(target, ships);
        this.bound.delete(shipId);
        this.log(target, `${n.toLocaleString('en-US')} reinforcements join ${target.name}.`);
        continue;
      }
      const dest = target.transit ? target.transit.to : target.at;
      const goingThere = ships.orders.length && ships.orders[0].target.node === dest.node && ships.orders[0].target.sys === dest.sys;
      if (!goingThere && !(ships.at.node === dest.node && ships.at.sys === dest.sys)) this.forces.issue(ships, { kind: 'move', target: dest });
    }
  }

  /** Where a fleet should be sent inside a front: the system nearest to it. */
  private placeIn(fleet: Fleet, node: string): Place {
    const systems = this.forces.systemsOf(node);
    if (!systems.length) return { node, sys: 0 };
    return { node, sys: nearestSystem(systems, this.forces.positionOf(fleet)) };
  }

  /** The nearest held world or station with a yard, or the homeworld: where raids return to. */
  baseFor(fleet: Fleet): Place {
    const pos = this.forces.positionOf(fleet);
    let best: Place = { node: HOME_OF[fleet.side], sys: 0 };
    let bd = dist(pos, this.forces.placePos(best));
    for (const s of this.economy.of(fleet.side)) {
      if (!s.buildings.some((b) => b.includes('shipyard') || b.includes('depot'))) continue;
      const pl = { node: s.node, sys: s.sys };
      const d = dist(pos, this.forces.placePos(pl));
      if (d < bd) (bd = d), (best = pl);
    }
    return best;
  }

  private send(fleet: Fleet, target: Place, kind: 'move' | 'attackMove' | 'patrol', origin?: Place): void {
    const o = fleet.orders[0];
    if (o && o.kind === kind && o.target.node === target.node && (kind === 'patrol' || o.target.sys === target.sys)) return;
    const r = this.forces.issue(fleet, { kind, target, ...(origin ? { origin } : {}) });
    if (!r.ok && this.now - this.plan(fleet).lastRequest >= this.data.auto.requestEveryHours) {
      this.plan(fleet).lastRequest = this.now;
      this.log(fleet, `${fleet.name} cannot reach ${this.forces.nodeName(target.node)}: ${r.reason}`);
    }
  }

  /** One auto fleet's review: its goal, its strength and its designs. */
  review(fleet: Fleet): void {
    const p = this.plan(fleet);
    if (fleet.battle === null) this.pursue(fleet, p);
    this.reinforce(fleet, p);
    this.designRequests(fleet, p);
  }

  private pursue(fleet: Fleet, p: FleetPlan): void {
    if (!p.goals.length) return;
    const g = p.goals[p.goalIndex % p.goals.length];
    const doc = this.data.doctrines[p.doctrine];
    const here = !fleet.transit && fleet.at.node === g.node && (g.sys === undefined || fleet.at.sys === g.sys);
    const place = () => (g.sys !== undefined ? { node: g.node, sys: g.sys } : this.placeIn(fleet, g.node));
    const next = (text: string) => {
      this.log(fleet, text);
      p.raidArrived = null;
      if (p.goals.length > 1) p.goalIndex = (p.goalIndex + 1) % p.goals.length;
    };
    switch (g.kind) {
      case 'take': {
        if (this.forces.ownerOf(g.node) === fleet.side) {
          if (p.goals.length > 1) next(`${fleet.name}: ${this.forces.nodeName(g.node)} is ours. Moving to the next goal.`);
          return;
        }
        if (!here) return this.send(fleet, place(), doc.moveOrder);
        this.engage(fleet, g.node);
        return;
      }
      case 'hold':
        if (!here) return this.send(fleet, place(), doc.moveOrder);
        this.engage(fleet, g.node);
        return;
      case 'patrol': {
        const a = this.placeIn(fleet, g.node);
        const b = this.placeIn(fleet, g.to!);
        if (fleet.orders[0]?.kind !== 'patrol') {
          if (!here) return this.send(fleet, a, 'move');
          this.send(fleet, b, 'patrol', a);
        }
        return;
      }
      case 'raid': {
        if (p.raidArrived === null) {
          if (here) p.raidArrived = this.now;
          else return this.send(fleet, this.placeIn(fleet, g.node), 'attackMove');
        }
        if (here && this.now - p.raidArrived < (doc.raidReturnHours ?? this.data.doctrines.raiding.raidReturnHours ?? 450)) {
          this.engage(fleet, g.node);
          return;
        }
        const base = this.baseFor(fleet);
        if (!fleet.transit && fleet.at.node === base.node && fleet.at.sys === base.sys) {
          next(`${fleet.name} is back from its raid on ${this.forces.nodeName(g.node)}.`);
          return;
        }
        this.send(fleet, base, 'move');
        return;
      }
    }
  }

  /** At its goal: go after enemy fleets known to be in the same front. */
  private engage(fleet: Fleet, node: string): void {
    if (fleet.orders.length || fleet.transit) return;
    const enemy = this.forces.fleets.find((o) => o.side !== fleet.side && !o.transit && o.at.node === node && this.forces.size(o) > 0 && (this.forces.fogState(fleet.side, node) === 'visible' || this.forces.explored[fleet.side].has(this.forces.systemsOf(node)[o.at.sys]?.id)));
    if (enemy && enemy.at.sys !== fleet.at.sys) this.send(fleet, { ...enemy.at }, 'attackMove');
  }

  /** Below its composition the fleet orders the missing ships at the nearest yard that can build them, or asks for them. */
  private reinforce(fleet: Fleet, p: FleetPlan): void {
    if (!p.composition.size || this.strengthShare(fleet) >= this.data.auto.reinforceBelow) return;
    if (this.now - p.lastReinforce < this.data.auto.reinforceEveryHours) return;
    const missing = this.missing(fleet);
    if (!missing.size) return;
    const pos = this.forces.positionOf(fleet);
    const ordered: string[] = [];
    const short: string[] = [];
    for (const [t, n] of missing) {
      const id = this.forces.types.def(t).id;
      const yards = this.economy
        .of(fleet.side)
        .filter((s) => !this.economy.shipBlock(s, id))
        .sort((a, b) => dist(pos, this.posOf(a)) - dist(pos, this.posOf(b)));
      const s = yards[0];
      if (s && this.economy.queueShips(s, id, n, fleet.id).ok) ordered.push(`${n} ${this.forces.types.def(t).name.toLowerCase()}${n === 1 ? '' : 's'} at ${s.name}`);
      else short.push(`${n} ${this.forces.types.def(t).name.toLowerCase()}${n === 1 ? '' : 's'}`);
    }
    if (ordered.length) {
      p.lastReinforce = this.now;
      this.log(fleet, `${fleet.name} orders reinforcements: ${ordered.join(', ')}.`);
    }
    if (short.length && this.now - p.lastRequest >= this.data.auto.requestEveryHours) {
      p.lastRequest = this.now;
      this.log(fleet, `${fleet.name} requests reinforcement: ${short.join(', ')} (no yard can build or pay for them).`);
    }
  }

  private posOf(s: Settlement): Vec3 {
    return this.forces.placePos({ node: s.node, sys: s.sys });
  }

  /** Design versions above what the empire fields are posted as upgrade requests. */
  private designRequests(fleet: Fleet, p: FleetPlan): void {
    if (!this.research || this.now - p.lastDesignRequest < this.data.auto.requestEveryHours) return;
    const want: string[] = [];
    for (const [t, d] of p.designs) {
      if (!fleet.counts[t]) continue;
      const v = this.research.currentVersion(fleet.side, t);
      if (d.version > v) want.push(`${this.forces.types.def(t).name} V${d.version} (fielding V${v})`);
    }
    if (!want.length) return;
    p.lastDesignRequest = this.now;
    this.log(fleet, `${fleet.name} requests upgrades: ${want.join(', ')}.`);
  }

  private mergePlans(into: Fleet, from: Fleet): void {
    const a = this.plan(into);
    const b = this.plans.get(from.id);
    if (!b) return;
    // Group ids are renumbered past the receiver's; carry the group plans over in the same order.
    const base = Math.max(0, ...into.groups.keys());
    [...from.groups.keys()].sort((x, y) => x - y).forEach((g, k) => {
      const gp = b.groups.get(g);
      if (gp) a.groups.set(base + k + 1, { ...gp });
    });
    for (const [t, n] of b.composition) a.composition.set(t, (a.composition.get(t) ?? 0) + n);
    this.plans.delete(from.id);
  }

  private log(fleet: Fleet, text: string, extra: { battle?: number } = {}): void {
    this.events.push({ hours: this.now, side: fleet.side, fleet: fleet.id, text, place: fleet.transit ? undefined : { ...fleet.at }, ...extra });
    if (this.events.length > 400) this.events.splice(0, this.events.length - 400);
  }
}
