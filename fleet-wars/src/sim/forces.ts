/**
 * Fleets and movement (spec: Factions, Military, Fog of war; designer decisions for milestone 2).
 *
 * Fleets sit at a star system inside a front's cluster (or at a homeworld) or travel between two.
 * Travel is event-driven: a leg stores its departure and arrival hours, so an idle or travelling
 * fleet costs nothing until something happens to it.
 *
 * Helians ride hyperlanes from front to front (spurs to deep space take the map's slower factor),
 * cannot pass an enemy-held front, and inside a cluster cruise between systems without ever
 * recalibrating. Rajians fold point to point: a fold is instant, must land on a warp designation
 * point within jump range, and the drive then recalibrates; inside a cluster they make short
 * jumps with a short recalibration. Strike craft without a carrier hop one front per order.
 */
import type { BalanceData, FactionId, MapData, UnitsData } from '../data/types';
import type { GameMap, MapLink, StarSystem } from './mapTypes';
import type { FogOfWar, SensorSource } from './fog';
import { HOME_OF } from './fog';
import { nearestSystem } from './clusters';
import { fleetMarkers, type Marker } from './markers';
import { UnitStore, UnitTypes } from './units';
import { dist, lerp, norm, sub, type Vec3 } from './vec';

export interface Place {
  node: string;
  sys: number;
}

export type Leg =
  | { kind: 'cruise'; to: Place }
  | { kind: 'lane'; link: number; to: Place }
  | { kind: 'fold'; to: Place }
  | { kind: 'jump'; to: Place };

export type OrderKind = 'move' | 'attackMove' | 'patrol';

export interface Order {
  kind: OrderKind;
  target: Place;
  /** Patrol: the other end of the beat. */
  origin?: Place;
}

export interface Transit {
  kind: 'cruise' | 'lane';
  from: Place;
  to: Place;
  depart: number;
  arrive: number;
  link: number | null;
}

export interface Fleet {
  id: number;
  side: FactionId;
  name: string;
  /** Units by type index. */
  counts: Int32Array;
  /** Hand-made groups: group id → units by type. */
  groups: Map<number, Map<number, number>>;
  /** Where the fleet is, or the place it left while in transit. */
  at: Place;
  transit: Transit | null;
  /** Remaining legs of the current order. */
  legs: Leg[];
  /** orders[0] is the one being carried out. */
  orders: Order[];
  holding: boolean;
  /** Rajian drive: no jump before this hour. */
  driveReadyAt: number;
  /** Hours up to which this fleet has been stepped. */
  time: number;
  heading: Vec3;
}

export interface ForcesEvent {
  hours: number;
  side: FactionId;
  fleet: number;
  text: string;
}

export type OrderResult = { ok: true } | { ok: false; reason: string };

const NEBULA_TYPES = new Set(['nebula', 'nebula_debris']);
export const ENEMY: Record<FactionId, FactionId> = { rajian: 'helian', helian: 'rajian' };

export class Forces {
  readonly types: UnitTypes;
  readonly stores: Record<FactionId, UnitStore> = { rajian: new UnitStore(), helian: new UnitStore() };
  readonly fleets: Fleet[] = [];
  /** Energy spent on movement, per side (a ledger until the energy stock arrives in milestone 4). */
  readonly energySpent: Record<FactionId, number> = { rajian: 0, helian: 0 };
  /** Systems each side has explored (visited, or surveyed by a recon ship's arrival). */
  readonly explored: Record<FactionId, Set<string>> = { rajian: new Set(), helian: new Set() };
  /** Fronts that have been inside a surveying ship's view, per side (Rajian warp designation points). */
  readonly surveyed: Record<FactionId, Set<string>> = { rajian: new Set(), helian: new Set() };
  readonly events: ForcesEvent[] = [];
  now = 0;
  /** Campaign phase for travel rates. Phases arrive with the campaign (milestone 10); until then Phase 1. */
  phase = 1;
  /** The year the first warship hull (the corvette) enters service. */
  readonly warshipYear: number;
  private nextId = 1;
  private nodeSystems = new Map<string, StarSystem[]>();
  private nodePos = new Map<string, Vec3>();

  constructor(
    readonly map: GameMap,
    readonly mapData: MapData,
    readonly units: UnitsData,
    readonly balance: BalanceData,
    readonly hoursPerYear: number,
    readonly fog: FogOfWar,
    /** Calendar year at hour 0 of the campaign. */
    readonly startYear: number,
  ) {
    this.types = new UnitTypes(units);
    this.warshipYear = Math.min(...units.units.filter((u) => u.category === 'warship').map((u) => u.firstYear ?? Infinity));
    for (const f of map.fronts) {
      this.nodeSystems.set(f.id, f.systems);
      this.nodePos.set(f.id, f.pos);
    }
    for (const h of map.homeworlds) {
      if (h.id === 'kundal') continue; // hidden and inactive until the final phase
      this.nodeSystems.set(h.id, h.systems);
      this.nodePos.set(h.id, h.pos);
    }
  }

  // ───────────────────────────── setup ─────────────────────────────

  /** Each side's recon ship and first fleet, on the side of its territory that faces the enemy. */
  spawnStartForces(): void {
    for (const side of ['rajian', 'helian'] as FactionId[]) {
      const enemyHome = this.nodePos.get(HOME_OF[ENEMY[side]])!;
      const gates = this.map.fronts.filter((f) => f.owner === side && f.key && f.lane !== null);
      gates.sort((a, b) => dist(a.pos, enemyHome) - dist(b.pos, enemyHome));
      const gate = gates[0];
      const place = { node: gate.id, sys: nearestSystem(gate.systems, enemyHome) };
      for (const spec of this.balance.startForces.fleets) {
        const fleet = this.createFleet(side, spec.name, place);
        for (const [id, n] of Object.entries(spec.units)) this.addUnits(fleet, this.types.idx(id), n);
      }
    }
    this.refreshSurvey();
  }

  createFleet(side: FactionId, name: string, at: Place): Fleet {
    const fleet: Fleet = {
      id: this.nextId++,
      side,
      name,
      counts: new Int32Array(this.types.count),
      groups: new Map(),
      at: { ...at },
      transit: null,
      legs: [],
      orders: [],
      holding: false,
      driveReadyAt: this.now,
      time: this.now,
      heading: [1, 0, 0],
    };
    this.fleets.push(fleet);
    this.markExplored(fleet, at);
    return fleet;
  }

  addUnits(fleet: Fleet, type: number, n: number, version = 1, group = 0): void {
    const store = this.stores[fleet.side];
    for (let i = 0; i < n; i++) store.add(type, version, this.types.baseHealth(type), fleet.id, group);
    if (group) {
      const g = fleet.groups.get(group) ?? new Map<number, number>();
      g.set(type, (g.get(type) ?? 0) + n);
      fleet.groups.set(group, g);
    }
    fleet.counts[type] += n;
    if (this.types.def(type).surveys) this.markExplored(fleet, fleet.at);
  }

  // ───────────────────────────── queries ─────────────────────────────

  fleet(id: number): Fleet | undefined {
    return this.fleets.find((f) => f.id === id);
  }

  size(fleet: Fleet): number {
    return fleet.counts.reduce((a, b) => a + b, 0);
  }

  systemsOf(node: string): StarSystem[] {
    return this.nodeSystems.get(node) ?? [];
  }

  placePos(p: Place): Vec3 {
    return this.nodeSystems.get(p.node)![p.sys].pos;
  }

  nodeName(node: string): string {
    return this.map.fronts.find((f) => f.id === node)?.name ?? this.map.homeworlds.find((h) => h.id === node)!.name;
  }

  placeName(p: Place): string {
    const s = this.nodeSystems.get(p.node)![p.sys];
    return s.primary ? this.nodeName(p.node) : `${s.name}, ${this.nodeName(p.node)}`;
  }

  positionOf(fleet: Fleet, hours = this.now): Vec3 {
    const t = fleet.transit;
    if (!t) return this.placePos(fleet.at);
    const u = Math.min(1, Math.max(0, (hours - t.depart) / Math.max(1e-9, t.arrive - t.depart)));
    return lerp(this.placePos(t.from), this.placePos(t.to), u);
  }

  /** Sensor radius of a fleet: its farthest-seeing ship. */
  sensorOf(fleet: Fleet): number {
    let r = 0;
    fleet.counts.forEach((n, t) => {
      if (n > 0) r = Math.max(r, this.types.def(t).sensorLy);
    });
    return r;
  }

  has(fleet: Fleet, pred: (t: number) => boolean): boolean {
    return fleet.counts.some((n, t) => n > 0 && pred(t));
  }

  /** Calendar year at the current sim hour. */
  year(): number {
    return this.startYear + Math.floor(this.now / this.hoursPerYear);
  }

  /**
   * Designer: until the empires have warships, spacecraft jump and fly as they need. The carrier rule
   * starts for a side once warships exist: the first warship year arrives, or it fields a warship.
   */
  carrierRuleActive(side: FactionId): boolean {
    if (this.year() >= this.warshipYear) return true;
    for (const f of this.fleets.values())
      if (f.side === side && this.has(f, (t) => this.types.def(t).category === 'warship')) return true;
    return false;
  }

  /** Strike craft without enough carrier space can only defend their front or hop to a neighbour (once warships exist). */
  isUncarried(fleet: Fleet): boolean {
    if (!this.carrierRuleActive(fleet.side)) return false;
    let craft = 0, space = 0;
    const byType = new Map<number, number>();
    fleet.counts.forEach((n, t) => {
      if (n <= 0) return;
      const d = this.types.def(t);
      if (d.carriable) {
        craft += n;
        byType.set(t, n);
      }
    });
    if (craft === 0) return false;
    for (const [t, n] of byType) {
      const id = this.types.def(t).id;
      let room = 0;
      fleet.counts.forEach((h, ht) => {
        if (h > 0 && this.types.def(ht).carries.includes(id)) room += h * this.types.def(ht).craftV1;
      });
      if (room < n) return true;
    }
    fleet.counts.forEach((h, ht) => {
      if (h > 0) space += h * this.types.def(ht).craftV1;
    });
    return space < craft;
  }

  markers(fleet: Fleet): Marker[] {
    const loose = new Map<number, number>();
    fleet.counts.forEach((n, t) => {
      if (n > 0) loose.set(t, n);
    });
    const groups = [...fleet.groups].map(([id, units]) => {
      for (const [t, n] of units) loose.set(t, (loose.get(t) ?? 0) - n);
      return { id, units };
    });
    for (const [t, n] of loose) if (n <= 0) loose.delete(t);
    return fleetMarkers({ loose, groups }, (t) => this.types.def(t).category, this.balance.markers);
  }

  /** Speeds rise and cooldowns shorten with the phase. */
  private get phaseFactor(): number {
    const f = this.balance.movement.phaseSpeedFactor;
    return f[Math.min(f.length - 1, Math.max(0, this.phase - 1))];
  }
  private years(y: number): number {
    return y * this.hoursPerYear;
  }

  laneHours(link: MapLink, fromSys: number, toSys: number, fromNode: string, toNode: string): number {
    const d = dist(this.systemsOf(fromNode)[fromSys].pos, this.systemsOf(toNode)[toSys].pos);
    return this.years((d * link.travelFactor) / (this.balance.movement.helian.laneLyPerYear * this.phaseFactor));
  }
  cruiseHours(a: Vec3, b: Vec3): number {
    return this.years(dist(a, b) / (this.balance.movement.helian.clusterLyPerYear * this.phaseFactor));
  }
  foldCooldownHours(): number {
    return this.years(this.balance.movement.rajian.foldCooldownYears / this.phaseFactor);
  }
  jumpCooldownHours(): number {
    return this.years(this.balance.movement.rajian.clusterJumpCooldownYears / this.phaseFactor);
  }

  /** Rajian warp designation points: surveyed by a recon ship's view, held, or the homeworld. */
  isFoldTarget(side: FactionId, node: string): boolean {
    if (node === HOME_OF[side]) return true;
    if (this.map.fronts.find((f) => f.id === node)?.owner === side) return true;
    return this.surveyed[side].has(node);
  }

  fogState(side: FactionId, node: string) {
    if (node === HOME_OF[side]) return 'visible';
    return this.fog[side].get(node) ?? 'unknown';
  }

  ownerOf(node: string): string {
    const f = this.map.fronts.find((x) => x.id === node);
    if (f) return f.owner;
    return node === 'rajia' ? 'rajian' : node === 'helio' ? 'helian' : 'none';
  }

  // ───────────────────────────── orders ─────────────────────────────

  /** Where the fleet will be when its queued orders are done (the start of a newly queued order). */
  private endOfQueue(fleet: Fleet): Place {
    const last = fleet.orders[fleet.orders.length - 1];
    return last ? last.target : this.planStart(fleet);
  }

  /** The place a replacing order is planned from: a fleet in hyperspace finishes its hop first. */
  private planStart(fleet: Fleet): Place {
    return fleet.transit ? fleet.transit.to : fleet.at;
  }

  issue(fleet: Fleet, order: Order, queue = false): OrderResult {
    if (fleet.orders.some((o) => o.kind === 'patrol') && queue) return { ok: false, reason: 'A patrol never ends; give a new order instead of queueing.' };
    const from = queue ? this.endOfQueue(fleet) : this.planStart(fleet);
    const full: Order = order.kind === 'patrol' ? { ...order, origin: order.origin ?? from } : order;
    const plan = this.plan(fleet, from, full.target);
    if (!plan.ok) return plan;
    if (full.kind === 'patrol') {
      const back = this.plan(fleet, full.target, full.origin!);
      if (!back.ok) return back;
    }
    if (!queue) {
      fleet.orders = [full];
      fleet.legs = plan.legs;
    } else {
      fleet.orders.push(full);
      if (fleet.orders.length === 1) fleet.legs = plan.legs;
    }
    fleet.holding = false;
    return { ok: true };
  }

  /** Stop: drop every order. A fleet in hyperspace or mid-cruise finishes its current hop. */
  stop(fleet: Fleet): void {
    fleet.orders = [];
    fleet.legs = [];
    fleet.holding = false;
  }

  hold(fleet: Fleet): void {
    this.stop(fleet);
    fleet.holding = true;
  }

  plan(fleet: Fleet, from: Place, to: Place): { ok: true; legs: Leg[] } | { ok: false; reason: string } {
    const side = fleet.side;
    if (!this.nodeSystems.has(to.node) || !this.nodeSystems.get(to.node)![to.sys]) return { ok: false, reason: 'No such place.' };
    if (this.fogState(side, to.node) === 'unknown') return { ok: false, reason: 'Unknown space cannot be targeted.' };
    if (from.node === to.node && from.sys === to.sys) return { ok: true, legs: [] };
    return side === 'helian' ? this.planHelian(fleet, from, to) : this.planRajian(fleet, from, to);
  }

  private planRajian(fleet: Fleet, from: Place, to: Place): { ok: true; legs: Leg[] } | { ok: false; reason: string } {
    if (from.node === to.node) return { ok: true, legs: [{ kind: 'jump', to }] };
    const side = fleet.side;
    if (!this.isFoldTarget(side, to.node)) return { ok: false, reason: 'No warp designation point there: a recon ship must survey it first.' };
    const range = this.balance.movement.rajian.jumpRangeLy;
    // Fewest folds through designation points, each within jump range (front to front).
    const prev = new Map<string, string | null>([[from.node, null]]);
    const queue = [from.node];
    while (queue.length && !prev.has(to.node)) {
      const here = queue.shift()!;
      for (const [node, pos] of this.nodePos) {
        if (prev.has(node)) continue;
        if (dist(this.nodePos.get(here)!, pos) > range) continue;
        if (node !== to.node && (!this.isFoldTarget(side, node) || this.fogState(side, node) === 'unknown')) continue;
        prev.set(node, here);
        queue.push(node);
      }
    }
    if (!prev.has(to.node)) return { ok: false, reason: `Out of jump range (${range.toLocaleString('en-US')} ly) along surveyed points.` };
    const path: string[] = [];
    for (let n: string | null = to.node; n; n = prev.get(n)!) path.unshift(n);
    if (path.length > 2 && this.isUncarried(fleet))
      return { ok: false, reason: 'Strike craft without a carrier can only hop to a neighbouring front.' };
    const legs: Leg[] = [];
    for (let i = 1; i < path.length; i++) {
      const node = path[i];
      const sys = i === path.length - 1 ? to.sys : nearestSystem(this.systemsOf(node), this.nodePos.get(path[i - 1])!);
      legs.push({ kind: 'fold', to: { node, sys } });
    }
    return { ok: true, legs };
  }

  private planHelian(fleet: Fleet, from: Place, to: Place): { ok: true; legs: Leg[] } | { ok: false; reason: string } {
    if (from.node === to.node) return { ok: true, legs: [{ kind: 'cruise', to }] };
    const side = fleet.side;
    const passable = (node: string) =>
      this.nodeSystems.has(node) &&
      this.fogState(side, node) !== 'unknown' &&
      (node === from.node || node === to.node || this.ownerOf(node) !== ENEMY[side]);
    const uncarried = this.isUncarried(fleet);

    // Dijkstra over places: the start, the target and every hyperlane terminus.
    type V = { key: string; place: Place };
    const key = (p: Place) => `${p.node}.${p.sys}`;
    const verts = new Map<string, V>();
    const addV = (p: Place) => verts.set(key(p), { key: key(p), place: p });
    addV(from);
    addV(to);
    const links = this.map.links.map((l, i) => ({ l, i })).filter(({ l }) => passable(l.a) && passable(l.b));
    for (const { l } of links) {
      addV({ node: l.a, sys: l.aSystem });
      addV({ node: l.b, sys: l.bSystem });
    }
    const byNode = new Map<string, V[]>();
    for (const v of verts.values()) byNode.set(v.place.node, [...(byNode.get(v.place.node) ?? []), v]);

    const best = new Map<string, { cost: number; hops: number; prev: string | null; leg: Leg | null }>();
    best.set(key(from), { cost: 0, hops: 0, prev: null, leg: null });
    const done = new Set<string>();
    for (;;) {
      let cur: string | null = null;
      for (const [k, b] of best) if (!done.has(k) && (cur === null || b.cost < best.get(cur)!.cost)) cur = k;
      if (cur === null || cur === key(to)) break;
      done.add(cur);
      const cb = best.get(cur)!;
      const cv = verts.get(cur)!;
      // Pass-through rule: an enemy-held front can be entered but not left (unless we started there).
      const stuck = cv.place.node !== from.node && this.ownerOf(cv.place.node) === ENEMY[side];
      const relax = (next: Place, cost: number, hops: number, leg: Leg) => {
        const k = key(next);
        if (uncarried && hops > 1) return;
        const old = best.get(k);
        if (!old || cost < old.cost) best.set(k, { cost, hops, prev: cur, leg });
      };
      for (const v of byNode.get(cv.place.node) ?? []) {
        if (v.key === cur) continue;
        relax(v.place, cb.cost + this.cruiseHours(this.placePos(cv.place), this.placePos(v.place)), cb.hops, { kind: 'cruise', to: v.place });
      }
      if (stuck) continue;
      for (const { l, i } of links) {
        if (l.a === cv.place.node && l.aSystem === cv.place.sys) {
          const to2 = { node: l.b, sys: l.bSystem };
          relax(to2, cb.cost + this.laneHours(l, l.aSystem, l.bSystem, l.a, l.b), cb.hops + 1, { kind: 'lane', link: i, to: to2 });
        }
        if (l.b === cv.place.node && l.bSystem === cv.place.sys) {
          const to2 = { node: l.a, sys: l.aSystem };
          relax(to2, cb.cost + this.laneHours(l, l.bSystem, l.aSystem, l.b, l.a), cb.hops + 1, { kind: 'lane', link: i, to: to2 });
        }
      }
    }
    if (!best.has(key(to))) {
      if (uncarried) return { ok: false, reason: 'Strike craft without a carrier can only hop to a neighbouring front.' };
      return { ok: false, reason: 'No open hyperlane route: the way is unknown or blocked by an enemy-held front.' };
    }
    const legs: Leg[] = [];
    for (let k: string | null = key(to); k && best.get(k)!.leg; k = best.get(k)!.prev) legs.unshift(best.get(k)!.leg!);
    return { ok: true, legs };
  }

  // ───────────────────────────── stepping ─────────────────────────────

  /** Advance every fleet to `hours`. */
  advance(hours: number): void {
    if (hours < this.now) return;
    for (const fleet of this.fleets) this.stepFleet(fleet, hours);
    this.now = hours;
    this.refreshSurvey();
  }

  private stepFleet(fleet: Fleet, until: number): void {
    for (let guard = 0; guard < 1000; guard++) {
      const t = fleet.transit;
      if (t) {
        if (t.arrive > until) break;
        fleet.transit = null;
        fleet.at = t.to;
        fleet.time = t.arrive;
        this.markExplored(fleet, t.to);
        continue;
      }
      if (fleet.legs.length === 0) {
        if (!this.nextOrder(fleet)) break;
        continue;
      }
      const leg = fleet.legs[0];
      if (leg.kind === 'fold' || leg.kind === 'jump') {
        const start = Math.max(fleet.time, fleet.driveReadyAt);
        if (start > until) break;
        if (leg.kind === 'fold' && !this.isFoldTarget(fleet.side, leg.to.node)) {
          this.log(fleet, start, `Fold to ${this.nodeName(leg.to.node)} cancelled: no designation point.`);
          this.stop(fleet);
          continue;
        }
        const r = this.balance.movement.rajian;
        fleet.legs.shift();
        fleet.heading = norm(sub(this.placePos(leg.to), this.placePos(fleet.at)));
        fleet.at = leg.to;
        fleet.time = start;
        fleet.driveReadyAt = start + (leg.kind === 'fold' ? this.foldCooldownHours() : this.jumpCooldownHours());
        this.energySpent[fleet.side] += leg.kind === 'fold' ? r.foldEnergy : r.clusterJumpEnergy;
        this.markExplored(fleet, leg.to);
        continue;
      }
      // Lane or cruise: departs now, arrives later.
      const start = fleet.time;
      if (start > until) break;
      fleet.legs.shift();
      const h = this.balance.movement.helian;
      let duration: number;
      let link: number | null = null;
      if (leg.kind === 'lane') {
        const l = this.map.links[leg.link];
        const fromSys = l.a === fleet.at.node ? l.aSystem : l.bSystem;
        duration = this.laneHours(l, fromSys, leg.to.sys, fleet.at.node, leg.to.node);
        this.energySpent[fleet.side] += h.laneHopEnergy * l.travelFactor;
        link = leg.link;
      } else {
        duration = this.cruiseHours(this.placePos(fleet.at), this.placePos(leg.to));
        this.energySpent[fleet.side] += h.clusterMoveEnergy;
      }
      fleet.heading = norm(sub(this.placePos(leg.to), this.placePos(fleet.at)));
      fleet.transit = { kind: leg.kind, from: fleet.at, to: leg.to, depart: start, arrive: start + Math.max(1, Math.round(duration)), link };
    }
    if (!fleet.transit && fleet.time < until) fleet.time = until;
  }

  /** Current order finished: patrols turn around, others give way to the next queued order. */
  private nextOrder(fleet: Fleet): boolean {
    const done = fleet.orders.shift();
    if (done?.kind === 'patrol') fleet.orders.unshift({ kind: 'patrol', target: done.origin!, origin: done.target });
    else if (done) this.log(fleet, fleet.time, `${fleet.name} arrived at ${this.placeName(fleet.at)}.`);
    const next = fleet.orders[0];
    if (!next) return false;
    const plan = this.plan(fleet, fleet.at, next.target);
    if (!plan.ok) {
      this.log(fleet, fleet.time, `${fleet.name}: order dropped. ${plan.reason}`);
      fleet.orders = [];
      return false;
    }
    fleet.legs = plan.legs;
    return true;
  }

  private log(fleet: Fleet, hours: number, text: string): void {
    this.events.push({ hours, side: fleet.side, fleet: fleet.id, text });
    if (this.events.length > 200) this.events.splice(0, this.events.length - 200);
  }

  private markExplored(fleet: Fleet, p: Place): void {
    const set = this.explored[fleet.side];
    // A recon ship surveys the whole front on arrival; any other ship explores its own system.
    if (this.has(fleet, (t) => !!this.types.def(t).surveys)) for (const s of this.systemsOf(p.node)) set.add(s.id);
    else set.add(this.systemsOf(p.node)[p.sys].id);
  }

  /** Fronts inside a surveying ship's view become Rajian warp designation points. */
  private refreshSurvey(): void {
    for (const fleet of this.fleets) {
      let r = 0;
      fleet.counts.forEach((n, t) => {
        if (n > 0 && this.types.def(t).surveys) r = Math.max(r, this.types.def(t).sensorLy);
      });
      if (!r) continue;
      const p = this.positionOf(fleet);
      for (const [node, pos] of this.nodePos) {
        // The enemy homeworld stays hidden until intel finds it (a later milestone).
        if (node === HOME_OF[ENEMY[fleet.side]]) continue;
        if (dist(p, pos) <= r) this.surveyed[fleet.side].add(node);
      }
    }
  }

  // ───────────────────────────── sensors and communications ─────────────────────────────

  sensorSources(side: FactionId): SensorSource[] {
    return this.fleets.filter((f) => f.side === side && this.size(f) > 0).map((f) => ({ pos: this.positionOf(f), radius: this.sensorOf(f) }));
  }

  /** Can `side` see this fleet? Sensors in range, and nebula fronts hide fleets from outside. */
  canSee(side: FactionId, fleet: Fleet, baseSources: SensorSource[]): boolean {
    if (fleet.side === side) return true;
    const p = this.positionOf(fleet);
    if (!baseSources.some((s) => dist(s.pos, p) <= s.radius)) return false;
    if (!fleet.transit) {
      const front = this.map.fronts.find((f) => f.id === fleet.at.node);
      if (front && NEBULA_TYPES.has(front.type)) {
        return this.fleets.some((o) => o.side === side && !o.transit && o.at.node === fleet.at.node && this.size(o) > 0);
      }
    }
    return true;
  }

  /** Communications: within range of the homeworld or a recon ship of the same side. */
  comms(fleet: Fleet): { linked: boolean; via: string | null } {
    const c = this.balance.comms;
    const p = this.positionOf(fleet);
    if (c.homeworldIsSource && dist(p, this.nodePos.get(HOME_OF[fleet.side])!) <= c.rangeLy) return { linked: true, via: this.nodeName(HOME_OF[fleet.side]) };
    for (const o of this.fleets) {
      if (o.side !== fleet.side || !this.has(o, (t) => !!this.types.def(t).givesComms)) continue;
      if (dist(p, this.positionOf(o)) <= c.rangeLy) return { linked: true, via: o.name };
    }
    return { linked: false, via: null };
  }

  recalibrating(fleet: Fleet): boolean {
    return fleet.side === 'rajian' && fleet.driveReadyAt > this.now;
  }
}
