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
import type { BalanceData, CombatData, DoctrineData, FactionId, MapData, Stance, StandingOrder, StatKey, UnitDef, UnitsData } from '../data/types';
import { Battle, type BattleHost } from './battle';
import type { GameMap, StarSystem } from './mapTypes';
import type { FogOfWar, SensorSource } from './fog';
import { HOME_OF } from './fog';
import { nearestSystem } from './clusters';
import { fleetMarkers, type Marker } from './markers';
import { UnitStore, UnitTypes } from './units';
import { dist, norm, scale, sub, type Vec3 } from './vec';
import { cumulative, nearestOnPath, pointAlong, subPath } from './lanePaths';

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
  /** The course flown: a local hyperlane, or entry system → main lane → entry system. */
  path: Vec3[];
  cum: number[];
}

export interface Fleet {
  id: number;
  side: FactionId;
  name: string;
  /** A tutorial or Academy exercise flight: no side's AI commands it and the campaign does not count it (milestone 11). */
  exercise?: boolean;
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
  /** Rajian drive: light-years of the jump budget used since the last recalibration. */
  jumpUsed: number;
  /** Hours up to which this fleet has been stepped. */
  time: number;
  stance: Stance;
  /** The battle this fleet is fighting, if any. */
  battle: number | null;
  /** The place it last left: where an evading fleet falls back to. */
  cameFrom: Place | null;
  heading: Vec3;
  /** Holding still under cloak (Rajian, milestone 9): hidden beyond a short detection radius; ambushes what arrives. */
  cloaked: boolean;
}

export interface ForcesEvent {
  hours: number;
  side: FactionId;
  fleet: number;
  text: string;
  /** The battle this report is about, if any. */
  battle?: number;
  /** An alert: a battle has begun involving this side. */
  alert?: boolean;
}

export type OrderResult = { ok: true } | { ok: false; reason: string };

const NO_EDGE = { attack: 1, defense: 1, speed: 1 };
const NEBULA_TYPES = new Set(['nebula', 'nebula_debris']);
export const ENEMY: Record<FactionId, FactionId> = { rajian: 'helian', helian: 'rajian' };

export class Forces implements BattleHost {
  readonly types: UnitTypes;
  readonly stores: Record<FactionId, UnitStore> = { rajian: new UnitStore(), helian: new UnitStore() };
  readonly fleets: Fleet[] = [];
  /** Whether a side has the energy for a jump or lane hop (the economy installs this; milestone 4). */
  energyGate: (side: FactionId, amount: number) => boolean = () => true;
  /** Share of resistance a side's shields give (the economy drops it when energy runs out). */
  shieldFactor: (side: FactionId) => number = () => 1;
  /** Per-fleet shield and weapon shares, engine locks and order delays (Astrovalents install these; milestone 5). */
  fleetShield: (fleet: number) => number = () => 1;
  fleetWeapons: (fleet: number) => number = () => 1;
  engineLocked: (fleet: Fleet) => boolean = () => false;
  orderDelay: (fleet: Fleet) => number = () => 0;
  revealAll: (node: string, sys: number) => boolean = () => false;
  /** Called for every jump, fold or lane hop with where the energy was spent (energy surges). */
  onEnergyUse: (side: FactionId, at: Place, amount: number) => void = () => {};
  /** Research installs these (milestone 6): sensor reach per fleet, and a record of every ship lost. */
  sensorBoost: (fleet: Fleet) => number = () => 1;
  /** Morale installs these (milestone 7): a squad's combat edge, extra communications sources, new crews. */
  squadEdge: (fleet: number, type: number) => { attack: number; defense: number; speed: number } = () => NO_EDGE;
  commsSources: (side: FactionId) => { pos: Vec3; radius: number; name: string }[] = () => [];
  commsUnlimited: (side: FactionId) => boolean = () => false;
  onAddUnits: (fleet: Fleet, type: number, n: number) => void = () => {};
  onLoss: (side: FactionId, fleetId: number, type: number, version: number) => void = () => {};
  /** Doctrines install these (milestone 8): formation slots and standing orders as a fleet deploys, target weights, fit reach, plays and retreats. */
  formation: (fleet: Fleet, squads: { type: number; group: number; units: number[] }[]) => { slots: Vec3[]; standing: (StandingOrder | null)[] } | null = () => null;
  targetWeight: (fleet: number, type: number) => number = () => 1;
  squadRange: (fleet: number, type: number) => number = () => 1;
  standingCfg: DoctrineData['standing'] | null = null;
  afterStep: (b: Battle) => void = () => {};
  onBattleJoin: (b: Battle, fleet: Fleet, arriving: boolean) => void = () => {};
  /** Two fleets become one: `from`'s ships now sail with `into`. */
  onMerge: (into: Fleet, from: Fleet) => void = () => {};
  /** Exercise flights (tutorial and Academy) by fleet id, kept after they are destroyed. */
  readonly exercises = new Set<number>();
  /** A group has left `from` to form `to`. */
  onDetach: (from: Fleet, to: Fleet) => void = () => {};
  /** Cloaking and interdiction (milestone 9): who sees a cloaked fleet, and fronts no Rajian fold may land in. */
  cloakSeen: (side: FactionId, fleet: Fleet, sources: SensorSource[]) => boolean = () => true;
  interdicted: (side: FactionId, node: string) => boolean = () => false;
  /** The enemy AI's focus-fire weight for its fleets (milestone 9). */
  focusFire: (fleet: number) => number = () => 1;
  /** The campaign (milestone 10): places a side may not go yet, the fleet ceiling, and the homeworld intel. */
  mayEnter: (side: FactionId, node: string) => string | null = () => null;
  mergeCap: (into: Fleet, from: Fleet) => string | null = () => null;
  newFleetBlock: (side: FactionId) => string | null = () => null;
  homeKnown: (side: FactionId) => boolean = () => false;
  /** Energy spent on movement, per side; the economy draws it from the energy stock. */
  readonly energySpent: Record<FactionId, number> = { rajian: 0, helian: 0 };
  /** Systems each side has explored (visited, or surveyed by a recon ship's arrival). */
  readonly explored: Record<FactionId, Set<string>> = { rajian: new Set(), helian: new Set() };
  /** Fronts that have been inside a surveying ship's view, per side (Rajian warp designation points). */
  readonly surveyed: Record<FactionId, Set<string>> = { rajian: new Set(), helian: new Set() };
  readonly events: ForcesEvent[] = [];
  readonly battles: Battle[] = [];
  private nextBattle = 1;
  /** Battles that ended, newest last, for reports (the last 50). */
  readonly finished: { battle: Battle; endedAt: number }[] = [];
  now = 0;
  /** Campaign phase for travel rates. Phases arrive with the campaign (milestone 10); until then Phase 1. */
  phase = 1;
  /** The year the first warship hull (the corvette) enters service. */
  readonly warshipYear: number;
  private nextId = 1;
  private nodeSystems = new Map<string, StarSystem[]>();
  private nodeEntries = new Map<string, number[]>();
  private localPaths = new Map<string, { n: number; d: Float64Array; next: Int16Array }>();
  private laneRoutes = new Map<string, { path: Vec3[]; length: number }>();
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
    /** Hours in a calendar cycle (Rajian recalibrations are counted in cycles). */
    readonly hoursPerCycle: number,
    readonly combat: CombatData,
  ) {
    this.types = new UnitTypes(units);
    this.warshipYear = Math.min(...units.units.filter((u) => u.category === 'warship').map((u) => u.firstYear ?? Infinity));
    for (const f of map.fronts) {
      this.nodeSystems.set(f.id, f.systems);
      this.nodePos.set(f.id, f.pos);
      this.nodeEntries.set(f.id, f.entries);
    }
    for (const h of map.homeworlds) {
      if (h.id === 'kundal') continue; // hidden and inactive until the final phase
      this.nodeSystems.set(h.id, h.systems);
      this.nodePos.set(h.id, h.pos);
      this.nodeEntries.set(h.id, [0]);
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
      jumpUsed: 0,
      time: this.now,
      stance: this.combat.stances.default,
      battle: null,
      cameFrom: null,
      heading: [1, 0, 0],
      cloaked: false,
    };
    this.fleets.push(fleet);
    this.markExplored(fleet, at);
    return fleet;
  }

  addUnits(fleet: Fleet, type: number, n: number, version = 1, group = 0): void {
    const store = this.stores[fleet.side];
    const health = this.stat(type, version, 'health');
    for (let i = 0; i < n; i++) store.add(type, version, health, fleet.id, group);
    if (group) {
      const g = fleet.groups.get(group) ?? new Map<number, number>();
      g.set(type, (g.get(type) ?? 0) + n);
      fleet.groups.set(group, g);
    }
    fleet.counts[type] += n;
    if (this.types.def(type).surveys) this.markExplored(fleet, fleet.at);
    if (n > 0) this.onAddUnits(fleet, type, n);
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
    return pointAlong(t.path, t.cum, u);
  }

  /** The course still ahead: where the fleet is, the rest of its current hop, then every leg (lanes as flown). */
  routeAhead(fleet: Fleet): Vec3[] {
    const pts: Vec3[] = [this.positionOf(fleet)];
    let at = fleet.at;
    const t = fleet.transit;
    if (t) {
      const u = Math.min(1, Math.max(0, (this.now - t.depart) / Math.max(1e-9, t.arrive - t.depart)));
      const d = u * t.cum[t.cum.length - 1];
      for (let i = 0; i < t.path.length; i++) if (t.cum[i] > d) pts.push(t.path[i]);
      at = t.to;
    }
    for (const leg of fleet.legs) {
      if (leg.kind === 'lane') pts.push(...this.laneRoute(leg.link, at.node, at.sys, leg.to.sys).path.slice(1));
      else pts.push(this.placePos(leg.to));
      at = leg.to;
    }
    return pts;
  }

  /** Sensor radius of a fleet: its farthest-seeing ship. */
  sensorOf(fleet: Fleet): number {
    let r = 0;
    fleet.counts.forEach((n, t) => {
      if (n > 0) r = Math.max(r, this.types.def(t).sensorLy);
    });
    return r * this.sensorBoost(fleet);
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

  // ── drives ──

  /** Warships set a fleet's drive; spacecraft ride along with them. Without warships, the spacecraft drive. */
  driveClass(fleet: Fleet): 'warship' | 'spacecraft' {
    return this.has(fleet, (t) => this.types.def(t).category === 'warship') ? 'warship' : 'spacecraft';
  }

  /** The lowest version of a type in the fleet (its slowest ships set the drive). */
  private minVersion(fleet: Fleet, type: number): number {
    const store = this.stores[fleet.side];
    let v = Infinity;
    for (const u of store.unitsOf(fleet.id)) if (store.type[u] === type) v = Math.min(v, store.version[u]);
    return Number.isFinite(v) ? v : 1;
  }

  /** 0 at V1 … 1 at the top version. */
  private versionShare(v: number): number {
    return (Math.min(v, this.units.versions) - 1) / Math.max(1, this.units.versions - 1);
  }

  /** Rajian jump range: 2,200 ly for spacecraft; warships by hull, growing with version (the shortest-ranged hull sets it). */
  jumpRange(fleet: Fleet): number {
    const r = this.balance.movement.rajian;
    if (this.driveClass(fleet) === 'spacecraft') return r.spacecraftJumpLy;
    let range = Infinity;
    fleet.counts.forEach((n, t) => {
      const d = this.types.def(t);
      if (n <= 0 || d.category !== 'warship') return;
      const v = this.versionShare(this.minVersion(fleet, t));
      range = Math.min(range, d.jumpLy! * (1 + (r.warshipJumpV5Multiplier - 1) * v));
    });
    return range;
  }

  /**
   * Rajian recalibration in hours. Spacecraft: 6 cycles after a fold between fronts, 1 cycle inside a
   * front. Warships: 6 cycles at V1 down to 1 at V5 (the slowest hull sets it).
   */
  recalibrationHours(fleet: Fleet, after: 'fold' | 'jump' = 'jump'): number {
    const c = this.balance.movement.rajian.recalibrationCycles;
    let cycles = after === 'fold' ? c.spacecraftFold : c.spacecraftInFront;
    if (this.driveClass(fleet) === 'warship') {
      cycles = 0;
      fleet.counts.forEach((n, t) => {
        if (n <= 0 || this.types.def(t).category !== 'warship') return;
        const v = this.versionShare(this.minVersion(fleet, t));
        cycles = Math.max(cycles, c.warshipV1 + (c.warshipV5 - c.warshipV1) * v);
      });
    }
    return (cycles * this.hoursPerCycle) / this.phaseFactor;
  }

  /** Light-years of jump budget left before the core must recalibrate. */
  jumpLeft(fleet: Fleet): number {
    return Math.max(0, this.jumpRange(fleet) - fleet.jumpUsed);
  }

  /** Helian drive speed in ly per year (times light), before the hyperlane cut. */
  driveSpeed(fleet: Fleet): number {
    return this.balance.movement.helian.driveLyPerYear[this.driveClass(fleet)] * this.phaseFactor;
  }

  entriesOf(node: string): number[] {
    return this.nodeEntries.get(node) ?? [0];
  }

  /** Shortest routes over a cluster's local hyperlanes (Floyd-Warshall, cached). */
  private local(node: string) {
    let l = this.localPaths.get(node);
    if (l) return l;
    const sys = this.systemsOf(node);
    const n = sys.length;
    const d = new Float64Array(n * n).fill(Infinity);
    const next = new Int16Array(n * n).fill(-1);
    for (let i = 0; i < n; i++) (d[i * n + i] = 0), (next[i * n + i] = i);
    const lanes = this.map.fronts.find((f) => f.id === node)?.localLanes ?? [];
    for (const [a, b] of lanes) {
      const w = dist(sys[a].pos, sys[b].pos);
      d[a * n + b] = d[b * n + a] = w;
      next[a * n + b] = b;
      next[b * n + a] = a;
    }
    for (let k = 0; k < n; k++)
      for (let i = 0; i < n; i++) {
        const ik = d[i * n + k];
        if (ik === Infinity) continue;
        for (let j = 0; j < n; j++) {
          const v = ik + d[k * n + j];
          if (v < d[i * n + j]) (d[i * n + j] = v), (next[i * n + j] = next[i * n + k]);
        }
      }
    l = { n, d, next };
    this.localPaths.set(node, l);
    return l;
  }

  /** Light-years along local hyperlanes between two systems of a cluster. */
  localDistance(node: string, a: number, b: number): number {
    const l = this.local(node);
    return l.d[a * l.n + b];
  }

  /** The systems passed through on local hyperlanes from a to b (excluding a). */
  localRoute(node: string, a: number, b: number): number[] {
    const l = this.local(node);
    const out: number[] = [];
    for (let i = a; i !== b && out.length <= l.n; ) out.push((i = l.next[i * l.n + b]));
    return out;
  }

  /** The course from an entry system onto the main lane, along it, and off at an entry system of the far cluster. */
  laneRoute(linkIdx: number, fromNode: string, fromSys: number, toSys: number): { path: Vec3[]; length: number } {
    const k = `${linkIdx}:${fromNode}:${fromSys}:${toSys}`;
    let r = this.laneRoutes.get(k);
    if (r) return r;
    const l = this.map.links[linkIdx];
    const toNode = l.a === fromNode ? l.b : l.a;
    const a = this.systemsOf(fromNode)[fromSys].pos, b = this.systemsOf(toNode)[toSys].pos;
    const on = nearestOnPath(l.path, a), off = nearestOnPath(l.path, b);
    const path = [a, ...subPath(l.path, on, off), b];
    const cum = cumulative(path);
    r = { path, length: cum[cum.length - 1] };
    this.laneRoutes.set(k, r);
    return r;
  }

  /** Helian hours on a main-lane hop: hyperlanes cut distance 100x (spurs half as much). */
  laneHours(fleet: Fleet, linkIdx: number, fromNode: string, fromSys: number, toSys: number): number {
    const l = this.map.links[linkIdx];
    const h = this.balance.movement.helian;
    const eff = (this.laneRoute(linkIdx, fromNode, fromSys, toSys).length * l.travelFactor) / h.laneDistanceCut;
    return this.years(eff / this.driveSpeed(fleet));
  }

  /** Helian hours on local hyperlanes inside a cluster. */
  clusterHours(fleet: Fleet, node: string, a: number, b: number): number {
    const eff = this.localDistance(node, a, b) / this.balance.movement.helian.clusterLaneDistanceCut;
    return this.years(eff / this.driveSpeed(fleet));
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
    if (fleet.battle !== null && !queue) {
      const can = this.canRetreat(fleet);
      if (!can.ok) return can;
    }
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
    fleet.cloaked = false;
    // Psyonites scramble the orders of fleets near them: the order starts late.
    const delay = queue || fleet.transit ? 0 : this.orderDelay(fleet);
    if (delay > 0) fleet.time = Math.max(fleet.time, this.now + delay);
    if (fleet.battle !== null && !queue) this.leaveBattle(fleet, `${fleet.name} withdraws from battle.`);
    return { ok: true };
  }

  /** Stop: drop every order. A fleet in hyperspace or mid-cruise finishes its current hop. */
  stop(fleet: Fleet): void {
    fleet.orders = [];
    fleet.legs = [];
    fleet.holding = false;
    fleet.cloaked = false;
  }

  hold(fleet: Fleet): void {
    this.stop(fleet);
    fleet.holding = true;
  }

  plan(fleet: Fleet, from: Place, to: Place): { ok: true; legs: Leg[] } | { ok: false; reason: string } {
    const side = fleet.side;
    if (!this.nodeSystems.has(to.node) || !this.nodeSystems.get(to.node)![to.sys]) return { ok: false, reason: 'No such place.' };
    if (this.fogState(side, to.node) === 'unknown') return { ok: false, reason: 'Unknown space cannot be targeted.' };
    const barred = this.mayEnter(side, to.node);
    if (barred) return { ok: false, reason: barred };
    if (from.node === to.node && from.sys === to.sys) return { ok: true, legs: [] };
    return side === 'helian' ? this.planHelian(fleet, from, to) : this.planRajian(fleet, from, to);
  }

  private planRajian(fleet: Fleet, from: Place, to: Place): { ok: true; legs: Leg[] } | { ok: false; reason: string } {
    if (from.node === to.node) return { ok: true, legs: [{ kind: 'jump', to }] };
    const side = fleet.side;
    if (!this.isFoldTarget(side, to.node)) return { ok: false, reason: 'No warp designation point there: a recon ship must survey it first.' };
    if (this.interdicted(side, to.node)) return { ok: false, reason: `A gravitic interdiction field covers ${this.nodeName(to.node)}: no fold can land there.` };
    const range = this.jumpRange(fleet);
    // Fewest folds through designation points, each within jump range (front to front).
    const prev = new Map<string, string | null>([[from.node, null]]);
    const queue = [from.node];
    while (queue.length && !prev.has(to.node)) {
      const here = queue.shift()!;
      for (const [node, pos] of this.nodePos) {
        if (prev.has(node)) continue;
        if (dist(this.nodePos.get(here)!, pos) > range) continue;
        if (node !== to.node && (!this.isFoldTarget(side, node) || this.fogState(side, node) === 'unknown' || this.interdicted(side, node))) continue;
        prev.set(node, here);
        queue.push(node);
      }
    }
    if (!prev.has(to.node)) return { ok: false, reason: `Out of jump range (${Math.round(range).toLocaleString('en-US')} ly) along surveyed points.` };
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
    if (from.node === to.node) return { ok: true, legs: this.cruiseLegs(from.node, from.sys, to.sys) };
    const side = fleet.side;
    const passable = (node: string) =>
      this.nodeSystems.has(node) &&
      this.fogState(side, node) !== 'unknown' &&
      (node === from.node || node === to.node || this.ownerOf(node) !== ENEMY[side]);
    const uncarried = this.isUncarried(fleet);

    // Dijkstra over places: the start, the target and every entry system of a passable cluster.
    type V = { key: string; place: Place };
    const key = (p: Place) => `${p.node}.${p.sys}`;
    const verts = new Map<string, V>();
    const addV = (p: Place) => verts.set(key(p), { key: key(p), place: p });
    addV(from);
    addV(to);
    const links = this.map.links.map((l, i) => ({ l, i })).filter(({ l }) => passable(l.a) && passable(l.b));
    for (const { l } of links) for (const node of [l.a, l.b]) for (const e of this.entriesOf(node)) addV({ node, sys: e });
    const byNode = new Map<string, V[]>();
    for (const v of verts.values()) byNode.set(v.place.node, [...(byNode.get(v.place.node) ?? []), v]);

    type Step = { kind: 'cruise' } | { kind: 'lane'; link: number };
    const best = new Map<string, { cost: number; hops: number; prev: string | null; step: Step | null }>();
    best.set(key(from), { cost: 0, hops: 0, prev: null, step: null });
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
      const relax = (next: Place, cost: number, hops: number, step: Step) => {
        if (uncarried && hops > 1) return;
        const k = key(next);
        const old = best.get(k);
        if (!old || cost < old.cost) best.set(k, { cost, hops, prev: cur, step });
      };
      for (const v of byNode.get(cv.place.node) ?? []) {
        if (v.key === cur) continue;
        relax(v.place, cb.cost + this.clusterHours(fleet, cv.place.node, cv.place.sys, v.place.sys), cb.hops, { kind: 'cruise' });
      }
      if (stuck || !this.entriesOf(cv.place.node).includes(cv.place.sys)) continue;
      for (const { l, i } of links) {
        if (l.a !== cv.place.node && l.b !== cv.place.node) continue;
        const far = l.a === cv.place.node ? l.b : l.a;
        for (const e of this.entriesOf(far))
          relax({ node: far, sys: e }, cb.cost + this.laneHours(fleet, i, cv.place.node, cv.place.sys, e), cb.hops + 1, { kind: 'lane', link: i });
      }
    }
    if (!best.has(key(to))) {
      if (uncarried) return { ok: false, reason: 'Strike craft without a carrier can only hop to a neighbouring front.' };
      return { ok: false, reason: 'No open hyperlane route: the way is unknown or blocked by an enemy-held front.' };
    }
    const legs: Leg[] = [];
    for (let k: string = key(to); best.get(k)!.prev; k = best.get(k)!.prev!) {
      const here = verts.get(k)!.place, there = verts.get(best.get(k)!.prev!)!.place;
      const step = best.get(k)!.step!;
      legs.unshift(...(step.kind === 'lane' ? [{ kind: 'lane' as const, link: step.link, to: here }] : this.cruiseLegs(here.node, there.sys, here.sys)));
    }
    return { ok: true, legs };
  }

  /** One cruise leg per local hyperlane between two systems of a cluster. */
  private cruiseLegs(node: string, a: number, b: number): Leg[] {
    return this.localRoute(node, a, b).map((sys) => ({ kind: 'cruise' as const, to: { node, sys } }));
  }

  // ───────────────────────────── stepping ─────────────────────────────

  /** Advance every fleet to `hours`. */
  advance(hours: number): void {
    if (hours < this.now) return;
    for (const fleet of this.fleets.slice()) this.stepFleet(fleet, hours);
    this.stepBattles(hours);
    this.now = hours;
    this.refreshSurvey();
  }

  private stepFleet(fleet: Fleet, until: number): void {
    if (fleet.battle !== null) {
      fleet.time = Math.max(fleet.time, until);
      return;
    }
    for (let guard = 0; guard < 1000; guard++) {
      const t = fleet.transit;
      if (t) {
        if (t.arrive > until) break;
        fleet.transit = null;
        fleet.at = t.to;
        fleet.time = t.arrive;
        this.markExplored(fleet, t.to);
        if (this.contact(fleet)) break;
        continue;
      }
      if (fleet.legs.length === 0) {
        if (!this.nextOrder(fleet)) break;
        continue;
      }
      const leg = fleet.legs[0];
      if (this.engineLocked(fleet)) {
        // Engines out (a Lepidex swarm): the fleet waits where it is.
        fleet.time = until;
        break;
      }
      if (leg.kind === 'fold' || leg.kind === 'jump') {
        const start = Math.max(fleet.time, fleet.driveReadyAt);
        if (start > until) break;
        if (leg.kind === 'fold' && !this.isFoldTarget(fleet.side, leg.to.node)) {
          this.log(fleet, start, `Fold to ${this.nodeName(leg.to.node)} cancelled: no designation point.`);
          this.stop(fleet);
          continue;
        }
        const r = this.balance.movement.rajian;
        if (!this.energyGate(fleet.side, leg.kind === 'fold' ? r.foldEnergy : r.clusterJumpEnergy)) {
          this.noEnergy(fleet, start);
          fleet.time = until;
          break;
        }
        const range = this.jumpRange(fleet);
        // Folds are measured front to front; jumps inside a cluster system to system.
        const d = leg.kind === 'fold' ? dist(this.nodePos.get(fleet.at.node)!, this.nodePos.get(leg.to.node)!) : dist(this.placePos(fleet.at), this.placePos(leg.to));
        if (d > range + 1e-6) {
          this.log(fleet, start, `${fleet.name}: jump to ${this.placeName(leg.to)} is beyond its ${Math.round(range).toLocaleString('en-US')} ly range.`);
          this.stop(fleet);
          continue;
        }
        let at = start;
        if (fleet.jumpUsed + d > range + 1e-6) {
          // Not enough budget left for this jump: recalibrate first.
          const ready = start + this.recalibrationHours(fleet);
          fleet.jumpUsed = 0;
          fleet.driveReadyAt = ready;
          if (ready > until) {
            fleet.time = start;
            break;
          }
          at = ready;
        }
        fleet.legs.shift();
        fleet.heading = norm(sub(this.placePos(leg.to), this.placePos(fleet.at)));
        fleet.cameFrom = fleet.at;
        fleet.at = leg.to;
        fleet.time = at;
        fleet.jumpUsed += d;
        // Every fold between fronts is followed by a recalibration; otherwise once 25% or less is left.
        const forced = leg.kind === 'fold';
        if (forced || range - fleet.jumpUsed <= r.rechargeAtShare * range + 1e-6) {
          fleet.driveReadyAt = at + this.recalibrationHours(fleet, leg.kind);
          fleet.jumpUsed = 0;
        } else fleet.driveReadyAt = at;
        this.energySpent[fleet.side] += leg.kind === 'fold' ? r.foldEnergy : r.clusterJumpEnergy;
        this.onEnergyUse(fleet.side, leg.to, leg.kind === 'fold' ? r.foldEnergy : r.clusterJumpEnergy);
        this.markExplored(fleet, leg.to);
        if (this.contact(fleet)) break;
        continue;
      }
      // Lane or cruise: departs now, arrives later.
      const start = fleet.time;
      if (start > until) break;
      const h = this.balance.movement.helian;
      if (leg.kind === 'lane' && !this.energyGate(fleet.side, h.laneHopEnergy * this.map.links[leg.link].travelFactor)) {
        this.noEnergy(fleet, start);
        fleet.time = until;
        break;
      }
      fleet.legs.shift();
      let duration: number;
      let link: number | null = null;
      let path: Vec3[];
      if (leg.kind === 'lane') {
        const l = this.map.links[leg.link];
        duration = this.laneHours(fleet, leg.link, fleet.at.node, fleet.at.sys, leg.to.sys);
        path = this.laneRoute(leg.link, fleet.at.node, fleet.at.sys, leg.to.sys).path;
        this.energySpent[fleet.side] += h.laneHopEnergy * l.travelFactor;
        this.onEnergyUse(fleet.side, fleet.at, h.laneHopEnergy * l.travelFactor);
        link = leg.link;
      } else {
        duration = this.clusterHours(fleet, fleet.at.node, fleet.at.sys, leg.to.sys);
        path = [this.placePos(fleet.at), this.placePos(leg.to)];
        this.energySpent[fleet.side] += h.clusterMoveEnergy;
      }
      fleet.heading = norm(sub(path[Math.min(2, path.length - 1)], path[0]));
      fleet.cameFrom = fleet.at;
      fleet.transit = { kind: leg.kind, from: fleet.at, to: leg.to, depart: start, arrive: start + Math.max(1, Math.round(duration)), link, path, cum: cumulative(path) };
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

  /** Spec: at zero energy there is no FTL. Report it once per wait. */
  private noEnergy(fleet: Fleet, hours: number): void {
    const last = [...this.events].reverse().find((e) => e.fleet === fleet.id);
    if (last?.text.includes('no energy')) return;
    this.log(fleet, hours, `${fleet.name} holds: no energy for the drive.`);
  }

  private log(fleet: Fleet, hours: number, text: string, extra: { battle?: number; alert?: boolean } = {}): void {
    this.events.push({ hours, side: fleet.side, fleet: fleet.id, text, ...extra });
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
      r *= this.sensorBoost(fleet);
      const p = this.positionOf(fleet);
      for (const [node, pos] of this.nodePos) {
        // The enemy homeworld stays hidden until intel finds it (a later milestone).
        if (node === HOME_OF[ENEMY[fleet.side]] && !this.homeKnown(fleet.side)) continue;
        if (dist(p, pos) <= r) this.surveyed[fleet.side].add(node);
      }
    }
  }

  // ───────────────────────────── combat ─────────────────────────────

  def(type: number): UnitDef {
    return this.types.def(type);
  }

  /** A stat at a version: each step from V1 raises every stat the ship may upgrade by 25% (spec). */
  stat(type: number, version: number, stat: StatKey, split = false): number {
    const d = this.types.def(type);
    const base = d.stats[stat] ?? 0;
    const map = this.combat.versions.systemStat;
    const upgrades = d.upgradable.some((sys) => map[sys] === stat);
    const v = upgrades ? base * (1 + this.units.versionStep * (Math.max(1, Math.min(version, this.units.versions)) - 1)) : base;
    return split && stat === 'attack' ? v / this.combat.craft.droneSplit : v;
  }

  record(side: FactionId, i: number) {
    const st = this.stores[side];
    return { type: st.type[i], version: st.version[i], health: st.health[i], split: st.split[i] === 1, alive: st.isAlive(i) };
  }

  setHealth(side: FactionId, i: number, h: number): void {
    this.stores[side].health[i] = h;
  }

  kill(side: FactionId, fleetId: number, i: number): void {
    const st = this.stores[side];
    if (!st.isAlive(i)) return;
    const fleet = this.fleet(fleetId);
    const type = st.type[i], group = st.group[i];
    this.onLoss(side, fleetId, type, st.version[i]);
    st.remove(i);
    if (!fleet) return;
    fleet.counts[type]--;
    if (group) {
      const g = fleet.groups.get(group);
      if (g) {
        g.set(type, (g.get(type) ?? 1) - 1);
        if ((g.get(type) ?? 0) <= 0) g.delete(type);
        if (g.size === 0) fleet.groups.delete(group);
      }
    }
  }

  splitDrone(side: FactionId, fleetId: number, i: number, parts: number): number[] {
    const st = this.stores[side];
    const fleet = this.fleet(fleetId)!;
    const share = st.health[i] / parts;
    st.health[i] = share;
    st.split[i] = 1;
    const out: number[] = [];
    for (let k = 1; k < parts; k++) {
      const j = st.add(st.type[i], st.version[i], share, fleetId, st.group[i]);
      st.split[j] = 1;
      out.push(j);
    }
    fleet.counts[st.type[i]] += parts - 1;
    if (st.group[i]) {
      const g = fleet.groups.get(st.group[i])!;
      g.set(st.type[i], (g.get(st.type[i]) ?? 0) + parts - 1);
    }
    return out;
  }

  battle(id: number | null): Battle | undefined {
    return id === null ? undefined : this.battles.find((b) => b.id === id);
  }

  battleAt(node: string, sys: number): Battle | undefined {
    return this.battles.find((b) => !b.outcome && b.node === node && b.sys === sys);
  }

  /** Squads for a fleet: one per marker, each holding the unit records it stands for. */
  squadsFor(fleet: Fleet): { type: number; group: number; units: number[] }[] {
    const st = this.stores[fleet.side];
    const pool = new Map<number, number[]>();
    for (const i of st.unitsOf(fleet.id)) pool.set(st.type[i], [...(pool.get(st.type[i]) ?? []), i]);
    const out: { type: number; group: number; units: number[] }[] = [];
    const markers = this.markers(fleet);
    // Hand-made groups first, then the loose stacks from what is left of each type.
    // A hand-made group fights as one squad, however many markers draw it.
    for (const m of markers.filter((x) => x.group)) {
      const list = pool.get(m.type) ?? [];
      const mine = list.filter((i) => st.group[i] === m.group).slice(0, m.count);
      pool.set(m.type, list.filter((i) => !mine.includes(i)));
      const same = out.find((q) => q.group === m.group && q.type === m.type);
      if (same) same.units.push(...mine);
      else out.push({ type: m.type, group: m.group, units: mine });
    }
    for (const m of markers.filter((x) => !x.group)) {
      const list = pool.get(m.type) ?? [];
      out.push({ type: m.type, group: 0, units: list.splice(0, m.count) });
    }
    // Anything the markers did not cover (rounding) joins the last squad of its type.
    for (const [type, rest] of pool) if (rest.length) {
      const last = [...out].reverse().find((q) => q.type === type);
      if (last) last.units.push(...rest);
      else out.push({ type, group: 0, units: rest });
    }
    return out.filter((q) => q.units.length);
  }

  /** Does this fleet start fights where it meets the enemy? */
  private fights(fleet: Fleet, passing: boolean): boolean {
    if (fleet.orders[0]?.kind === 'attackMove') return true;
    if (fleet.stance === 'aggressive') return true;
    // A cloaked fleet lies in wait: it springs on whatever arrives.
    if (fleet.cloaked && fleet.stance !== 'holdFire' && fleet.stance !== 'evade') return true;
    return fleet.stance === 'defensive' && !passing && this.has(fleet, (t) => (this.types.def(t).stats.attack ?? 0) > 0);
  }

  /**
   * A fleet arrives somewhere: an existing battle there takes it in; otherwise a battle starts when
   * enemy fleets are present and either side is ready to fight (attack-move, aggressive, or
   * defensive while not merely passing through). Returns true if the fleet is now in battle.
   */
  private contact(fleet: Fleet): boolean {
    const here = fleet.at;
    const existing = this.battleAt(here.node, here.sys);
    if (existing) {
      this.joinBattle(existing, fleet, true);
      return true;
    }
    const enemies = this.fleets.filter(
      (o) => o.side !== fleet.side && !o.transit && o.battle === null && o.at.node === here.node && o.at.sys === here.sys && this.size(o) > 0,
    );
    if (!enemies.length || this.size(fleet) === 0) return false;
    const passing = fleet.legs.length > 0;
    if (!this.fights(fleet, passing) && !enemies.some((e) => this.fights(e, e.legs.length > 0))) return false;
    const b = new Battle(this.nextBattle++, this, here.node, here.sys, fleet.time);
    this.battles.push(b);
    // Those already here hold the centre; the newcomer deploys along its approach.
    // Those holding the system face the way the newcomer comes in.
    const face = scale(fleet.heading, -1);
    for (const e of enemies) this.joinBattle(b, e, false, face);
    for (const f of this.fleets)
      if (f !== fleet && f.side === fleet.side && !f.transit && f.battle === null && f.at.node === here.node && f.at.sys === here.sys && this.size(f) > 0) this.joinBattle(b, f, false);
    this.joinBattle(b, fleet, true);
    this.log(fleet, fleet.time, `Battle at ${this.placeName(here)}: ${fleet.name} meets ${enemies.length === 1 ? 'an enemy fleet' : `${enemies.length} enemy fleets`}.`, { battle: b.id, alert: true });
    this.log(enemies[0], fleet.time, `Battle at ${this.placeName(here)}: ${enemies.map((e) => e.name).join(', ')} under attack.`, { battle: b.id, alert: true });
    return true;
  }

  private joinBattle(b: Battle, fleet: Fleet, arriving: boolean, face: Vec3 | null = null): void {
    fleet.battle = b.id;
    const from = arriving ? scale(fleet.heading, -1) : null;
    const squads = this.squadsFor(fleet);
    b.join({ id: fleet.id, side: fleet.side, stance: fleet.stance, attacking: arriving, cloaked: fleet.cloaked }, squads, from, !this.isUncarried(fleet), this.formation(fleet, squads), face);
    fleet.cloaked = false;
    this.onBattleJoin(b, fleet, arriving);
  }

  /** Spec: Rajians cannot retreat while recalibrating. */
  canRetreat(fleet: Fleet): OrderResult {
    if (fleet.side === 'rajian' && this.recalibrating(fleet)) return { ok: false, reason: 'Cannot retreat while the warp core recalibrates.' };
    return { ok: true };
  }

  private leaveBattle(fleet: Fleet, text: string): void {
    const b = this.battle(fleet.battle);
    if (b) b.withdraw(fleet.id);
    fleet.battle = null;
    this.log(fleet, this.now, text);
  }

  // ───────────────────────────── groups and fleets (milestone 8) ─────────────────────────────

  /** Loose ships of a type not yet in a hand-made group. */
  looseOf(fleet: Fleet, type: number): number {
    let n = fleet.counts[type];
    for (const g of fleet.groups.values()) n -= g.get(type) ?? 0;
    return n;
  }

  /** Form a hand-made group from loose ships of one type, or add them to an existing group. Returns the group id. */
  formGroup(fleet: Fleet, type: number, n: number, into = 0): number {
    const take = Math.min(n, this.looseOf(fleet, type));
    if (take <= 0) return 0;
    const id = into || Math.max(0, ...fleet.groups.keys()) + 1;
    const st = this.stores[fleet.side];
    let left = take;
    for (const i of st.unitsOf(fleet.id)) {
      if (!left) break;
      if (st.type[i] !== type || st.group[i] !== 0) continue;
      st.group[i] = id;
      left--;
    }
    const g = fleet.groups.get(id) ?? new Map<number, number>();
    g.set(type, (g.get(type) ?? 0) + take);
    fleet.groups.set(id, g);
    return id;
  }

  /** A group's ships go back to the loose stacks. */
  disbandGroup(fleet: Fleet, id: number): void {
    const st = this.stores[fleet.side];
    for (const i of st.unitsOf(fleet.id)) if (st.group[i] === id) st.group[i] = 0;
    fleet.groups.delete(id);
  }

  /** Can these two fleets join? Same side and place, both idle. */
  mergeBlock(into: Fleet, from: Fleet): string | null {
    if (into === from) return 'The same fleet.';
    if (into.side !== from.side) return 'Not your fleet.';
    if (into.transit || from.transit || into.battle !== null || from.battle !== null) return 'Both fleets must be idle, out of battle.';
    if (into.at.node !== from.at.node || into.at.sys !== from.at.sys) return 'Both fleets must be in the same system.';
    return this.mergeCap(into, from);
  }

  /** A fleet arriving here now: fight whatever enemy is present (the campaign's anchor battles). */
  engage(fleet: Fleet): boolean {
    fleet.time = Math.max(fleet.time, this.now);
    return this.contact(fleet);
  }

  /** `from` joins `into`: its ships, groups (renumbered) and the later drive readiness of the two. */
  merge(into: Fleet, from: Fleet): OrderResult {
    const block = this.mergeBlock(into, from);
    if (block) return { ok: false, reason: block };
    const st = this.stores[from.side];
    const base = Math.max(0, ...into.groups.keys());
    const remap = new Map<number, number>();
    [...from.groups.keys()].sort((a, b) => a - b).forEach((g, k) => remap.set(g, base + k + 1));
    this.onMerge(into, from);
    for (const i of st.unitsOf(from.id)) {
      st.fleet[i] = into.id;
      if (st.group[i]) st.group[i] = remap.get(st.group[i]) ?? 0;
    }
    for (const [g, units] of from.groups) into.groups.set(remap.get(g)!, units);
    from.counts.forEach((n, t) => (into.counts[t] += n));
    into.driveReadyAt = Math.max(into.driveReadyAt, from.driveReadyAt);
    into.jumpUsed = Math.max(into.jumpUsed, from.jumpUsed);
    this.fleets.splice(this.fleets.indexOf(from), 1);
    return { ok: true };
  }

  /** A hand-made group leaves to form a fleet of its own at the same place. */
  detach(fleet: Fleet, group: number, name: string): Fleet | null {
    const g = fleet.groups.get(group);
    if (!g || fleet.transit || fleet.battle !== null || this.newFleetBlock(fleet.side)) return null;
    const st = this.stores[fleet.side];
    const nf = this.createFleet(fleet.side, name, fleet.at);
    nf.driveReadyAt = fleet.driveReadyAt;
    nf.jumpUsed = fleet.jumpUsed;
    nf.stance = fleet.stance;
    for (const i of st.unitsOf(fleet.id)) {
      if (st.group[i] !== group) continue;
      st.fleet[i] = nf.id;
      st.group[i] = 0;
    }
    for (const [t, n] of g) {
      fleet.counts[t] -= n;
      nf.counts[t] += n;
    }
    fleet.groups.delete(group);
    this.onDetach(fleet, nf);
    return nf;
  }

  setStance(fleet: Fleet, stance: Stance): void {
    fleet.stance = stance;
    this.battle(fleet.battle)?.setStance(fleet.id, stance);
  }

  /** Step every battle up to world hour `hours`, then settle withdrawals and endings. */
  private stepBattles(hours: number): void {
    for (const b of this.battles.slice()) {
      if (b.outcome) continue;
      const at = b.startedAt + b.time;
      if (hours > at) b.advance(hours - at);
      // Evading fleets slip away once they have kept clear long enough, if their drive allows.
      for (const bf of b.fleets.values()) {
        if (bf.left || !b.evadeReady(bf.id)) continue;
        const fleet = this.fleet(bf.id);
        if (!fleet || !this.canRetreat(fleet).ok) continue;
        const back = fleet.cameFrom && !(fleet.cameFrom.node === fleet.at.node && fleet.cameFrom.sys === fleet.at.sys) ? fleet.cameFrom : null;
        fleet.battle = null;
        b.withdraw(fleet.id);
        this.log(fleet, b.startedAt + b.time, `${fleet.name} evades the battle at ${this.placeName(fleet.at)}.`);
        if (back && fleet.orders.length === 0) this.issue(fleet, { kind: 'move', target: back });
      }
      if (b.outcome) this.endBattle(b);
    }
  }

  private endBattle(b: Battle): void {
    const end = b.startedAt + b.time;
    const o = b.outcome!;
    const names = (side: FactionId) => [...b.fleets.values()].filter((f) => f.side === side).map((f) => this.fleet(f.id)?.name ?? `fleet ${f.id}`);
    const text =
      o.reason === 'stalemate'
        ? `Battle at ${this.placeName({ node: b.node, sys: b.sys })} ends in a stalemate.`
        : `Battle at ${this.placeName({ node: b.node, sys: b.sys })}: ${o.winner === 'rajian' ? 'Rajian' : 'Helian'} victory. Losses: Rajian ${b.losses.rajian.toLocaleString('en-US')}, Helian ${b.losses.helian.toLocaleString('en-US')}.`;
    for (const bf of b.fleets.values()) {
      const fleet = this.fleet(bf.id);
      if (!fleet) continue;
      if (fleet.battle === b.id) fleet.battle = null;
      fleet.time = Math.max(fleet.time, end);
    }
    for (const side of ['rajian', 'helian'] as FactionId[]) if (names(side).length) this.events.push({ hours: end, side, fleet: [...b.fleets.values()].find((f) => f.side === side)!.id, text, battle: b.id });
    // Fleets that lost every ship are gone.
    for (let i = this.fleets.length - 1; i >= 0; i--) if (this.size(this.fleets[i]) === 0 && b.fleets.has(this.fleets[i].id)) this.fleets.splice(i, 1);
    this.battles.splice(this.battles.indexOf(b), 1);
    this.finished.push({ battle: b, endedAt: end });
    if (this.finished.length > 50) this.finished.shift();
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
    if (fleet.cloaked && !this.cloakSeen(side, fleet, baseSources)) return false;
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
    if (this.commsUnlimited(fleet.side)) return { linked: true, via: 'quantum-locked link' };
    if (c.homeworldIsSource && dist(p, this.nodePos.get(HOME_OF[fleet.side])!) <= c.rangeLy) return { linked: true, via: this.nodeName(HOME_OF[fleet.side]) };
    for (const s of this.commsSources(fleet.side)) if (dist(p, s.pos) <= s.radius) return { linked: true, via: s.name };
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
