/**
 * Worlds and economy (spec: Empire management, Worlds and colonization, Infrastructure).
 *
 * Four stocks per side: materials, capital and energy, plus research points that milestone 6
 * spends. Settlements are worlds (O-1 outposts up to the Prime homeworld) and stations (S-1 to
 * S-5). Each holds buildings up to its slots; buildings yield, cost upkeep and build ships.
 * A front produces only while supplied: connected to the homeworld through held fronts.
 *
 * Every yield and cost passes through the campaign-length scaling; durations do not.
 */
import type { BuildingDef, CampaignLength, Cost, EconomyData, FactionId, GroundData, GroundUnitId, RatingKey, StockKey, Stocks, UnitDef } from '../data/types';
import { systemBodies, type Body, type SystemBodies } from './bodies';
import { claimant, holdingsOf, type Holder } from './control';
import { HOME_OF } from './fog';
import type { Fleet, Forces, OrderResult, Place } from './forces';
import type { GameMap, MapFront, StarSystem } from './mapTypes';
import { scaleCost, scaleOutput } from './scaling';
import { dist } from './vec';

export const SIDES: FactionId[] = ['rajian', 'helian'];
const ZERO = (): Stocks => ({ materials: 0, capital: 0, energy: 0, research: 0 });

export interface QueueItem {
  kind: 'building' | 'ship' | 'ground';
  id: string;
  count: number;
  built: number;
  /** Hours of work done on the current item. */
  progress: number;
  /** What was paid, for refunds. */
  paid: Cost;
  /** Ships ordered as reinforcements for this fleet (milestone 8). */
  forFleet?: number;
}

/** A body of ground troops of one kind (milestone 5). Levels average when stacks merge. */
export interface Stack {
  unit: GroundUnitId;
  count: number;
  level: number;
}

export function addStack(list: Stack[], unit: GroundUnitId, count: number, level = 1): void {
  if (count <= 0) return;
  const s = list.find((x) => x.unit === unit);
  if (!s) {
    list.push({ unit, count, level });
    return;
  }
  s.level = (s.level * s.count + level * count) / (s.count + count);
  s.count += count;
}

/** What the Astrovalents and the ground war tell the economy (milestone 5). */
export interface FrontierHooks {
  /** Share of a world's nests cleared (1 when it has none). */
  controlOf(node: string, sys: number): number;
  /** Why nobody can settle here now (a guardian in the system, nests not cleared enough), or null. */
  settleBlock(side: FactionId, node: string, sys: number): string | null;
  /** Share of its yield a settlement gives (captured worlds half until morale recovers; occupied ones none). */
  yieldShare(s: Settlement): number;
}

/** What research installs on the economy (milestone 6). */
export interface ResearchHooks {
  /** Why research blocks this building or hull for a side, or null. */
  buildingBlock(side: FactionId, id: string): string | null;
  unitBlock(side: FactionId, unit: string): string | null;
  /** The version new ships of a type leave this yard at (the retrofit sphere may not have reached it). */
  deliverVersion(side: FactionId, type: number, place: Place): number;
  /** A summed technology effect for a side. */
  effect(side: FactionId, key: 'energyShare' | 'supplyLinkLy' | 'groundLevel'): number;
}

export interface Settlement {
  id: number;
  side: FactionId;
  node: string;
  sys: number;
  body: number;
  kind: 'world' | 'station';
  name: string;
  /** World class index into worldClasses.list, or station level index (0 = S-1). */
  level: number;
  prime: boolean;
  population: number;
  morale: number;
  habitability: string;
  ratings: Record<RatingKey, number>;
  surface: Body['type'];
  /** For stations: the kind of site. */
  site: 'station' | 'listening' | 'resource' | null;
  buildings: string[];
  construction: QueueItem[];
  production: QueueItem[];
  /** Ground units in training at the barracks (milestone 5). */
  training: QueueItem[];
  /** Ground troops based here: built defenders hold the world; scouts and infiltrators wait to embark. */
  troops: Stack[];
  /** When it was captured from the other empire, or null. */
  capturedAt: number | null;
  founded: number;
}

export interface Expedition {
  id: number;
  side: FactionId;
  fleet: number;
  kind: 'outpost' | 'station';
  node: string;
  sys: number;
  body: number;
  depart: number;
  land: number;
  /** When the hold (outposts) or the build (stations) completes. */
  done: number;
  /** Hours the hold was stopped by an enemy fleet in the system. */
  paused: number;
  paid: Cost;
}

export interface EconomyEvent {
  hours: number;
  side: FactionId;
  text: string;
  place?: Place;
}

export interface Rates {
  income: Stocks;
  upkeep: Stocks;
  net: Stocks;
}

export class Economy {
  readonly stocks: Record<FactionId, Stocks> = { rajian: ZERO(), helian: ZERO() };
  readonly settlements: Settlement[] = [];
  readonly expeditions: Expedition[] = [];
  readonly events: EconomyEvent[] = [];
  now = 0;
  private nextId = 1;
  private bodyCache = new Map<string, SystemBodies>();
  private supplyCache: { at: number; key: string; sets: Record<FactionId, Set<string>> } | null = null;
  private energySeen: Record<FactionId, number> = { rajian: 0, helian: 0 };
  private nodePos = new Map<string, [number, number, number]>();
  private bdefs = new Map<string, BuildingDef>();
  /** Installed by the Astrovalents (milestone 5). */
  frontier: FrontierHooks | null = null;
  /** Ground forces data (units.json), set with the frontier. */
  ground: GroundData | null = null;
  /** Installed by research (milestone 6). */
  research: ResearchHooks | null = null;

  constructor(
    readonly map: GameMap,
    readonly data: EconomyData,
    readonly forces: Forces,
    readonly hoursPerYear: number,
    readonly hoursPerCycle: number,
    readonly startYear: number,
    readonly length: CampaignLength,
    readonly claimShare = 0.65,
  ) {
    for (const f of map.fronts) this.nodePos.set(f.id, f.pos);
    for (const h of map.homeworlds) this.nodePos.set(h.id, h.pos);
    for (const b of data.buildings) this.bdefs.set(b.id, b);
    for (const side of SIDES) this.stocks[side] = this.scaledStart();
    this.now = forces.now;
    // Movement energy is now spent from the stock; at zero there is no FTL and shields drop.
    forces.energyGate = (side, amount) => this.stocks[side].energy >= amount;
    forces.shieldFactor = (side) => (this.stocks[side].energy <= 0 ? data.shields.resistanceShare : 1);
  }

  private scaledStart(): Stocks {
    const s = this.data.start;
    return { materials: s.materials, capital: s.capital, energy: s.energy, research: s.research };
  }

  // ───────────────────────────── lookup ─────────────────────────────

  building(id: string): BuildingDef {
    const b = this.bdefs.get(id);
    if (!b) throw new Error(`unknown building ${id}`);
    return b;
  }

  systemsOf(node: string): StarSystem[] {
    return this.map.fronts.find((f) => f.id === node)?.systems ?? this.map.homeworlds.find((h) => h.id === node)?.systems ?? [];
  }
  front(node: string): MapFront | undefined {
    return this.map.fronts.find((f) => f.id === node);
  }
  isHome(node: string): boolean {
    return this.map.homeworlds.some((h) => h.id === node);
  }

  /** The rolled bodies of a system (cached; the same every time). */
  bodies(node: string, sys: number): SystemBodies {
    const s = this.systemsOf(node)[sys];
    let b = this.bodyCache.get(s.id);
    if (!b) {
      b = systemBodies(this.map.seed, s, this.data, this.isHome(node));
      this.bodyCache.set(s.id, b);
    }
    return b;
  }

  settlementAt(node: string, sys: number, body?: number): Settlement | undefined {
    return this.settlements.find((s) => s.node === node && s.sys === sys && (body === undefined || s.body === body));
  }
  of(side: FactionId): Settlement[] {
    return this.settlements.filter((s) => s.side === side);
  }
  year(hours = this.now): number {
    return this.startYear + hours / this.hoursPerYear;
  }
  /**
   * The story the campaign has reached (milestone 10): its phase, and the year its act stands for,
   * which can run ahead of the clock when an act is advanced early. Null: phase by year alone.
   */
  story: { phase: number; year: number } | null = null;
  /** The later of the clock's year and the act's: what tech tiers, story gates and hull dates go by. */
  storyYear(hours = this.now): number {
    return Math.max(this.year(hours), this.story?.year ?? -Infinity);
  }
  /** Ships of this kind a side may still order under its fleet ceiling (milestone 10). */
  shipRoom: (side: FactionId, unit: string) => number = () => Infinity;
  /** Campaign phase: the act's, or by year without a campaign. */
  phase(hours = this.now): number {
    if (this.story) return this.story.phase;
    const y = this.year(hours);
    let p = 0;
    for (const x of this.data.phases.list) if (y >= x.from) p = x.phase;
    return p;
  }
  phaseLabel(): string {
    return this.data.phases.list.find((x) => x.phase === this.phase())!.label;
  }

  classOf(s: Settlement): { id: string; name: string; slots: number; population: number } {
    if (s.kind === 'station') return this.data.stations.levels[s.level];
    return this.data.worldClasses.list[s.level];
  }
  slots(s: Settlement): number {
    return this.classOf(s).slots;
  }
  ratingFactor(r: number): number {
    return this.data.ratings.base + this.data.ratings.perPoint * r;
  }
  habitabilityDef(id: string) {
    return this.data.habitability.list.find((h) => h.id === id)!;
  }
  /** Highest world class index the habitability allows (-1: cannot be settled). */
  maxClass(habitability: string): number {
    const m = this.habitabilityDef(habitability).maxClass;
    return m === null ? -1 : this.data.worldClasses.list.findIndex((c) => c.id === m);
  }
  cost(c: Cost): Cost {
    return { materials: scaleCost(c.materials, this.length), capital: scaleCost(c.capital, this.length), energy: scaleCost(c.energy, this.length) };
  }

  // ───────────────────────────── start state ─────────────────────────────

  /** The homeworld as a Prime world, and the 4–6 settled colonies on the held gate fronts. */
  setupStart(): void {
    for (const side of SIDES) {
      const home = this.map.homeworlds.find((h) => h.id === HOME_OF[side])!;
      const prime = this.addSettlement(side, home.id, 0, this.worldBody(home.id, 0)!.index, 'world', this.data.worldClasses.list.length - 1, this.data.population.homeworld, true);
      prime.buildings = this.startBuildings(this.data.starts.homeworld);
      for (const [unit, n] of Object.entries(this.data.starts.homeworldTroops ?? {})) addStack(prime.troops, unit as GroundUnitId, n);
      // Opening colonies: on the habitable worlds of the side's held fronts, best first, spread across the fronts.
      const fronts = this.map.fronts.filter((f) => f.owner === side);
      const candidates = fronts.map((f) =>
        f.systems
          .map((s, i) => ({ f, i, body: s.role === 'world' ? this.worldBody(f.id, i) : null }))
          .filter((x) => x.body)
          .sort((a, b) => this.maxClass(b.body!.habitability) - this.maxClass(a.body!.habitability) || a.i - b.i),
      );
      const [lo, hi] = this.data.population.startColonyPopulation;
      let placed = 0, round = 0;
      while (placed < home.colonies && candidates.some((c) => c.length > round)) {
        for (const c of candidates) {
          if (placed >= home.colonies || c.length <= round) continue;
          const x = c[round];
          const max = this.maxClass(x.body!.habitability);
          if (max < 0) continue;
          // Population spread evenly through the range, clamped to what the world can hold.
          const pop = Math.min(lo + ((hi - lo) * placed) / Math.max(1, home.colonies - 1), this.habitabilityDef(x.body!.habitability).cap);
          const s = this.addSettlement(side, x.f.id, x.i, x.body!.index, 'world', Math.min(max, this.classForPopulation(pop)), pop, false);
          s.buildings = this.startBuildings(this.data.starts.colony).slice(0, this.slots(s));
          placed++;
        }
        round++;
      }
    }
    this.refreshOwners();
  }

  private startBuildings(spec: Record<string, number>): string[] {
    return Object.entries(spec).flatMap(([id, n]) => Array(n).fill(id) as string[]);
  }

  /** The highest class whose population threshold a population meets (homeworld excluded). */
  classForPopulation(pop: number): number {
    const list = this.data.worldClasses.list;
    let k = 0;
    for (let i = 0; i < list.length; i++) if (!list[i].homeworldOnly && pop >= list[i].population && !list[i].needs) k = i;
    return k;
  }

  worldBody(node: string, sys: number): Body | null {
    return this.bodies(node, sys).bodies.find((b) => b.world) ?? null;
  }
  siteBody(node: string, sys: number): Body | null {
    return this.bodies(node, sys).bodies.find((b) => b.site !== null) ?? null;
  }

  private addSettlement(side: FactionId, node: string, sys: number, body: number, kind: 'world' | 'station', level: number, population: number, prime: boolean): Settlement {
    const b = this.bodies(node, sys).bodies[body];
    const s: Settlement = {
      id: this.nextId++, side, node, sys, body, kind, name: b.name, level, prime, population, morale: this.data.population.worldMoraleStart,
      habitability: b.habitability, ratings: { ...b.ratings }, surface: b.type, site: b.site, buildings: [], construction: [], production: [], training: [], troops: [], capturedAt: null, founded: this.now,
    };
    this.settlements.push(s);
    this.supplyCache = null;
    return s;
  }

  // ───────────────────────────── control and supply ─────────────────────────────

  /** Worlds and stations each empire holds in a front. */
  holdings(node: string): Record<FactionId, number> {
    const out = { rajian: 0, helian: 0 };
    for (const s of this.settlements) if (s.node === node) out[s.side]++;
    return out;
  }

  /**
   * Spec: a side controls a front when it holds more of its worlds and stations than anyone else
   * and no enemy fleet contests it. Before anyone holds anything there, the start state's owner
   * controls it. Homeworlds are always their side's.
   */
  controls(side: FactionId, node: string): boolean {
    if (this.isHome(node)) return node === HOME_OF[side];
    const h = this.holdings(node);
    const other = side === 'rajian' ? 'helian' : 'rajian';
    const contested = this.forces.fleets.some((f) => f.side === other && !f.transit && f.at.node === node && this.forces.size(f) > 0);
    if (contested) return false;
    if (h[side] === 0 && h[other] === 0) return this.front(node)?.owner === side;
    return h[side] > h[other];
  }

  /** Fronts (and the homeworld) connected to the homeworld through held fronts. */
  supplied(side: FactionId): Set<string> {
    const key = `${this.research?.effect('rajian', 'supplyLinkLy') ?? 0}|${this.settlements.length}|${this.map.fronts.map((f) => f.owner[0]).join('')}|${Math.floor(this.now / 24)}`;
    if (this.supplyCache && this.supplyCache.key === key) return this.supplyCache.sets[side];
    const sets = { rajian: this.supplyNet('rajian'), helian: this.supplyNet('helian') };
    this.supplyCache = { at: this.now, key, sets };
    return sets[side];
  }

  private supplyNet(side: FactionId): Set<string> {
    const home = HOME_OF[side];
    const held = new Set<string>([home as string]);
    for (const f of this.map.fronts) if (this.controls(side, f.id)) held.add(f.id);
    const out = new Set<string>([home as string]);
    const queue: string[] = [home];
    while (queue.length) {
      const n = queue.shift()!;
      const next: string[] = [];
      if (side === 'helian') {
        // An unbroken chain of held lane fronts (spurs and home links count as lanes here).
        for (const l of this.map.links) {
          if (l.a === n) next.push(l.b);
          else if (l.b === n) next.push(l.a);
        }
      } else {
        // Held fronts each within fold range of the next.
        const p = this.nodePos.get(n)!;
        for (const m of held) if (dist(p, this.nodePos.get(m)!) <= this.data.supply.rajianLinkLy + (this.research?.effect(side, 'supplyLinkLy') ?? 0)) next.push(m);
      }
      for (const m of next) if (held.has(m) && !out.has(m)) {
        out.add(m);
        queue.push(m);
      }
    }
    return out;
  }

  isSupplied(s: Settlement): boolean {
    return this.supplied(s.side).has(s.node);
  }

  /** Claims: a side owning 65% or more of a front's worlds and stations takes it. */
  refreshOwners(): void {
    for (const f of this.map.fronts) {
      const h = this.holdings(f.id);
      const who = claimant(h as Partial<Record<Holder, number>>, holdingsOf(f), this.claimShare);
      if (who && who !== f.owner) {
        f.owner = who;
        this.supplyCache = null;
      }
    }
  }

  // ───────────────────────────── yields and upkeep ─────────────────────────────

  /** What one settlement yields per in-world year now (zero when cut off). */
  yieldOf(s: Settlement, ignoreSupply = false): Stocks {
    const out = ZERO();
    if (!ignoreSupply && !this.isSupplied(s)) return out;
    const site = s.site ? this.data.stations.siteKinds[s.site] : null;
    let boost = 1;
    for (const id of s.buildings) boost += this.building(id).yieldBoost ?? 0;
    for (const id of s.buildings) {
      const b = this.building(id);
      const o = b.output;
      const f = o.rating ? this.ratingFactor(s.ratings[o.rating]) : 1;
      if (o.energy) out.energy += o.energy * f * (b.volcanicMultiplier && s.surface === 'volcanic' ? b.volcanicMultiplier : 1);
      if (o.materials) out.materials += o.materials * f * (site?.materialsMultiplier ?? 1);
      if (o.research) out.research += o.research * f;
      if (o.capitalPerPerson) out.capital += o.capitalPerPerson * s.population * f;
      if (o.capitalPerWorld) out.capital += o.capitalPerWorld * f * this.of(s.side).filter((x) => x.kind === 'world').length;
    }
    // Taxes on the population.
    out.capital += this.data.taxes.perPerson * s.population * this.ratingFactor(s.ratings.E);
    out.energy *= 1 + (this.research?.effect(s.side, 'energyShare') ?? 0);
    const share = this.frontier?.yieldShare(s) ?? 1;
    for (const k of Object.keys(out) as StockKey[]) out[k] = scaleOutput(out[k] * boost * share, this.length);
    return out;
  }

  /** Upkeep of one settlement and its buildings per year. */
  upkeepOf(s: Settlement): Stocks {
    const out = ZERO();
    const base = this.data.settlementUpkeep[s.kind];
    const scale = s.prime ? 0 : s.level + 1;
    out.capital += base.capital * scale;
    out.energy += base.energy * scale;
    for (const id of s.buildings) {
      const b = this.building(id);
      out.capital += b.upkeep.capital;
      out.energy += b.upkeep.energy;
    }
    out.capital = scaleCost(out.capital, this.length);
    out.energy = scaleCost(out.energy, this.length);
    return out;
  }

  /** Ship upkeep per year for a side's whole military. */
  shipUpkeep(side: FactionId): Stocks {
    const out = ZERO();
    const u = this.data.upkeep;
    for (const f of this.forces.fleets) {
      if (f.side !== side) continue;
      f.counts.forEach((n, t) => {
        if (!n) return;
        const d = this.forces.types.def(t);
        out.capital += n * d.costUC[0] * u.shipCapitalShare;
        out.energy += n * u.shipEnergy[d.category === 'warship' ? 'warship' : 'spacecraft'];
      });
    }
    out.capital = scaleCost(out.capital, this.length);
    out.energy = scaleCost(out.energy, this.length);
    return out;
  }

  rates(side: FactionId): Rates {
    const income = ZERO(), upkeep = ZERO();
    for (const s of this.of(side)) {
      const y = this.yieldOf(s), c = this.upkeepOf(s);
      for (const k of Object.keys(income) as StockKey[]) {
        income[k] += y[k];
        upkeep[k] += c[k];
      }
    }
    const ships = this.shipUpkeep(side);
    for (const k of Object.keys(upkeep) as StockKey[]) upkeep[k] += ships[k];
    const net = ZERO();
    for (const k of Object.keys(net) as StockKey[]) net[k] = income[k] - upkeep[k];
    return { income, upkeep, net };
  }

  // ───────────────────────────── spending ─────────────────────────────

  canAfford(side: FactionId, c: Cost): boolean {
    const s = this.stocks[side];
    return s.materials >= c.materials - 1e-6 && s.capital >= c.capital - 1e-6 && s.energy >= c.energy - 1e-6;
  }
  private pay(side: FactionId, c: Cost): void {
    const s = this.stocks[side];
    s.materials -= c.materials;
    s.capital -= c.capital;
    s.energy -= c.energy;
  }
  private refund(side: FactionId, c: Cost): void {
    const s = this.stocks[side];
    s.materials += c.materials;
    s.capital += c.capital;
    s.energy += c.energy;
  }
  shortfall(side: FactionId, c: Cost): string {
    const s = this.stocks[side];
    const miss = (['materials', 'capital', 'energy'] as const).filter((k) => s[k] < c[k] - 1e-6);
    return miss.length ? `Not enough ${miss.join(' and ')}.` : '';
  }

  /** Build-cost cut from fabrication plants on this world. */
  private cut(s: Settlement, key: 'buildCostCut' | 'buildTimeCut'): number {
    return Math.min(0.6, s.buildings.reduce((n, id) => n + (this.building(id)[key] ?? 0), 0));
  }

  // ── buildings ──

  /** Why a building cannot go on this settlement now, or null if it can. */
  buildingBlock(s: Settlement, id: string): string | null {
    const b = this.building(id);
    const tech = this.research?.buildingBlock(s.side, id);
    if (tech) return tech;
    if (b.phase > this.phase()) return `Needs ${this.data.phases.list.find((p) => p.phase === b.phase)?.label ?? `phase ${b.phase}`}.`;
    if (b.helianPhase && s.side === 'helian' && this.phase() < b.helianPhase) return `Helians reach this in phase ${b.helianPhase}.`;
    if (s.kind === 'station') {
      if (!b.station) return 'Not on a station.';
      const allows = s.site ? this.data.stations.siteKinds[s.site].allows : 'any';
      if (allows !== 'any' && !allows.includes(id)) return `Not on a ${this.data.stations.siteKinds[s.site!].label.toLowerCase()}.`;
    } else {
      if (b.minClass === 'station') return 'Station only.';
      const need = this.data.worldClasses.list.findIndex((c) => c.id === b.minClass);
      if (s.level < need) return `Needs a ${b.minClass} world or larger.`;
    }
    const used = s.buildings.length + s.construction.length;
    if (used >= this.slots(s)) return 'No free building slot.';
    return null;
  }

  buildingCost(s: Settlement, id: string): Cost {
    const c = this.cost(this.building(id).cost);
    const k = 1 - this.cut(s, 'buildCostCut');
    return { materials: c.materials * k, capital: c.capital * k, energy: c.energy * k };
  }

  queueBuilding(s: Settlement, id: string): OrderResult {
    const block = this.buildingBlock(s, id);
    if (block) return { ok: false, reason: block };
    const c = this.buildingCost(s, id);
    if (!this.canAfford(s.side, c)) return { ok: false, reason: this.shortfall(s.side, c) };
    this.pay(s.side, c);
    s.construction.push({ kind: 'building', id, count: 1, built: 0, progress: 0, paid: c });
    return { ok: true };
  }

  demolish(s: Settlement, index: number): void {
    s.buildings.splice(index, 1);
  }

  // ── ships ──

  /** Production lines for a hull on this settlement: one per building that builds it. */
  lines(s: Settlement, unit: string): number {
    return s.buildings.filter((id) => this.building(id).builds?.includes(unit)).length;
  }

  shipBlock(s: Settlement, unit: string): string | null {
    const d = this.forces.types.def(this.forces.types.idx(unit));
    if (d.faction && d.faction !== s.side) return 'The other empire builds this.';
    if (d.firstYear !== null && this.storyYear() < d.firstYear) return `Not in service until ${d.firstYear}.`;
    const tech = this.research?.unitBlock(s.side, unit);
    if (tech) return tech;
    if (!this.lines(s, unit)) return 'No yard here builds it.';
    if (this.shipRoom(s.side, unit) <= 0) return 'Fleet ceiling reached: your rank and the phase allow no more of these.';
    for (const [b, hulls] of Object.entries(this.data.hullMaterials)) {
      if (b.startsWith('_') || !hulls.includes(unit)) continue;
      if (!this.of(s.side).some((x) => x.buildings.includes(b) && this.isSupplied(x))) return `Needs a supplied ${this.building(b).name.toLowerCase()}.`;
    }
    return null;
  }

  shipCost(s: Settlement, unit: string): Cost {
    const d: UnitDef = this.forces.types.def(this.forces.types.idx(unit));
    const uc = d.costUC[0];
    const c = this.cost({ materials: uc * this.data.shipCosts.materialsPerUC, capital: uc, energy: uc * this.data.shipCosts.energyPerUC });
    const k = 1 - this.cut(s, 'buildCostCut');
    return { materials: c.materials * k, capital: c.capital * k, energy: c.energy * k };
  }

  shipHours(s: Settlement, unit: string): number {
    return this.data.buildHours[unit] * (1 - this.cut(s, 'buildTimeCut'));
  }

  queueShips(s: Settlement, unit: string, count: number, forFleet?: number): OrderResult {
    const block = this.shipBlock(s, unit);
    if (block) return { ok: false, reason: block };
    const room = this.shipRoom(s.side, unit);
    if (count > room) return { ok: false, reason: `Fleet ceiling: room for ${room} more.` };
    const one = this.shipCost(s, unit);
    const c = { materials: one.materials * count, capital: one.capital * count, energy: one.energy * count };
    if (!this.canAfford(s.side, c)) return { ok: false, reason: this.shortfall(s.side, c) };
    this.pay(s.side, c);
    const last = s.production[s.production.length - 1];
    if (last && last.id === unit && last.forFleet === forFleet && last.built === 0 && last.progress === 0 && s.production.length > 1) {
      last.count += count;
      last.paid = { materials: last.paid.materials + c.materials, capital: last.paid.capital + c.capital, energy: last.paid.energy + c.energy };
    } else s.production.push({ kind: 'ship', id: unit, count, built: 0, progress: 0, paid: c, ...(forFleet !== undefined ? { forFleet } : {}) });
    return { ok: true };
  }

  /** Cancel a queue entry; what was paid for unbuilt ships or an unfinished building comes back. */
  cancel(s: Settlement, queue: 'construction' | 'production', index: number): void {
    const q = s[queue][index];
    if (!q) return;
    const share = (q.count - q.built) / q.count;
    this.refund(s.side, { materials: q.paid.materials * share, capital: q.paid.capital * share, energy: q.paid.energy * share });
    s[queue].splice(index, 1);
  }

  // ── expeditions: founding outposts and building stations ──

  /** Flight time from the system's arrival point to a body (AU at the in-system speed). */
  flightHours(node: string, sys: number, body: number): number {
    const sb = this.bodies(node, sys);
    const b = sb.bodies[body];
    const au = b.parent >= 0 ? sb.bodies[b.parent].orbitAU : b.orbitAU;
    return Math.max(1, Math.round(au / this.data.inSystem.auPerHour));
  }

  private ownFleetHere(side: FactionId, node: string, sys: number): Fleet | undefined {
    return this.forces.fleets.find((f) => f.side === side && !f.transit && f.battle === null && f.at.node === node && f.at.sys === sys && this.forces.size(f) > 0);
  }

  expeditionBlock(side: FactionId, kind: 'outpost' | 'station', node: string, sys: number): string | null {
    const s = this.systemsOf(node)[sys];
    if (!s) return 'No such system.';
    if (!this.forces.explored[side].has(s.id) && !this.isHome(node)) return 'Explore the system first.';
    if (this.settlementAt(node, sys)) return 'Already settled.';
    if (this.expeditions.some((e) => e.node === node && e.sys === sys)) return 'An expedition is already there.';
    if (!this.ownFleetHere(side, node, sys)) return 'Needs one of your fleets in the system.';
    if (kind === 'outpost') {
      const w = this.worldBody(node, sys);
      if (!w) return 'No habitable world here.';
      if (this.maxClass(w.habitability) < 0) return 'Unsafe for all life.';
    } else if (!this.siteBody(node, sys)) return 'No station site here.';
    return this.frontier?.settleBlock(side, node, sys) ?? null;
  }

  expeditionCost(kind: 'outpost' | 'station'): Cost {
    return this.cost(kind === 'outpost' ? this.data.colonize.cost : this.data.stations.cost);
  }

  launchExpedition(side: FactionId, kind: 'outpost' | 'station', node: string, sys: number): OrderResult {
    const block = this.expeditionBlock(side, kind, node, sys);
    if (block) return { ok: false, reason: block };
    const c = this.expeditionCost(kind);
    if (!this.canAfford(side, c)) return { ok: false, reason: this.shortfall(side, c) };
    const fleet = this.ownFleetHere(side, node, sys)!;
    const body = kind === 'outpost' ? this.worldBody(node, sys)! : this.siteBody(node, sys)!;
    this.pay(side, c);
    const land = this.now + this.flightHours(node, sys, body.index);
    const done = land + (kind === 'outpost' ? this.data.colonize.holdCycles : this.data.stations.buildCycles) * this.hoursPerCycle;
    this.expeditions.push({ id: this.nextId++, side, fleet: fleet.id, kind, node, sys, body: body.index, depart: this.now, land, done, paused: 0, paid: c });
    // A Rajian drive recalibrates after a flight inside a system (proposed: 1 cycle).
    if (side === 'rajian') fleet.driveReadyAt = Math.max(fleet.driveReadyAt, land + this.data.inSystem.rajianRecalibrationCycles * this.hoursPerCycle);
    this.log(side, `${kind === 'outpost' ? 'Colony expedition' : 'Station crew'} bound for ${body.name}.`, { node, sys });
    return { ok: true };
  }

  private log(side: FactionId, text: string, place?: Place): void {
    this.events.push({ hours: this.now, side, text, place });
    if (this.events.length > 200) this.events.splice(0, this.events.length - 200);
  }

  // ───────────────────────────── time ─────────────────────────────

  advance(hours: number): void {
    if (hours <= this.now) return;
    const dtH = hours - this.now;
    const dt = dtH / this.hoursPerYear;
    for (const side of SIDES) {
      // Movement energy spent by fleets since the last step.
      const spent = this.forces.energySpent[side] - this.energySeen[side];
      this.energySeen[side] = this.forces.energySpent[side];
      const st = this.stocks[side];
      st.energy -= spent;
      const r = this.rates(side);
      for (const k of Object.keys(st) as StockKey[]) st[k] += r.net[k] * dt;
      // Stocks never go below zero: shortfalls stop things instead (spec: At zero).
      for (const k of Object.keys(st) as StockKey[]) if (st[k] < 0) st[k] = 0;
    }
    this.now = hours;
    for (const s of this.settlements) this.grow(s, dt);
    for (const s of this.settlements) this.work(s, dtH);
    this.stepExpeditions(dtH);
  }

  /** Population growth and class climbing (spec: Population; World classes). */
  private grow(s: Settlement, dt: number): void {
    const p = this.data.population;
    const supplied = this.isSupplied(s);
    if (!supplied) {
      s.population *= Math.exp(-p.cutSupplyShrinkPerYear * dt);
      return;
    }
    if (s.morale < p.moraleNeeded) return;
    if (s.kind === 'station') {
      const top = this.data.stations.levels[this.data.stations.levels.length - 1].population;
      s.population += s.population * this.data.stations.growthPerYear * dt * Math.max(0, 1 - s.population / top);
      while (s.level < this.data.stations.levels.length - 1 && s.population > this.data.stations.levels[s.level].population) s.level++;
      return;
    }
    if (s.prime) {
      const cap = p.homeworld * p.primeCapShare;
      s.population += s.population * p.primeGrowthPerYear * dt * Math.max(0, 1 - s.population / cap);
      return;
    }
    const h = this.habitabilityDef(s.habitability);
    let g = h.growthPerYear;
    if (s.buildings.includes('rations_store')) g *= 1 + (this.building('rations_store').growthBoost ?? 0);
    if (this.settlements.some((o) => o.side === s.side && o.node === s.node && o.buildings.includes('colony_support_hub'))) g *= 1 + (this.building('colony_support_hub').frontGrowthBoost ?? 0);
    s.population += s.population * g * dt * Math.max(0, 1 - s.population / h.cap);
    // Climb while the next class's population is reached and the world can hold it.
    const list = this.data.worldClasses.list;
    const max = this.maxClass(s.habitability);
    const control = this.frontier?.controlOf(s.node, s.sys) ?? 1;
    while (s.level < max) {
      const next = list[s.level + 1];
      // Spec: a world climbs when it reaches the population and the Astrovalent control shown.
      if (control < next.control - 1e-9) {
        // Nests not under control: growth stops at the next class's population.
        if (s.population > next.population) s.population = next.population;
        break;
      }
      if (s.population < next.population || (next.needs && !next.needs.every((b) => s.buildings.includes(b)))) break;
      s.level++;
      this.log(s.side, `${s.name} grows to ${next.name}.`, { node: s.node, sys: s.sys });
    }
  }

  /** Construction and production queues (both need supply; production halts at zero materials). */
  private work(s: Settlement, dtH: number): void {
    if (!this.isSupplied(s)) return;
    const st = this.stocks[s.side];
    const c = s.construction[0];
    if (c) {
      c.progress += dtH;
      const total = this.building(c.id).buildCycles * this.hoursPerCycle * (1 - this.cut(s, 'buildTimeCut'));
      if (c.progress >= total) {
        s.construction.shift();
        s.buildings.push(c.id);
        this.log(s.side, `${this.building(c.id).name} completed on ${s.name}.`, { node: s.node, sys: s.sys });
      }
    }
    if (st.materials <= 0 && st.capital <= 0) return; // spec: production halts
    this.train(s, dtH);
    let left = dtH;
    while (left > 0 && s.production.length) {
      const q = s.production[0];
      const lines = this.lines(s, q.id);
      if (!lines) break;
      const each = this.shipHours(s, q.id);
      const need = each - q.progress;
      const use = Math.min(left, need / lines);
      q.progress += use * lines;
      left -= use;
      if (q.progress >= each - 1e-9) {
        // Several lines finish several ships at once.
        const batch = Math.min(q.count - q.built, Math.max(1, Math.floor(q.progress / each)));
        q.progress = 0;
        q.built += batch;
        this.deliver(s, q.id, batch, q.forFleet);
        if (q.built >= q.count) s.production.shift();
      }
    }
  }

  // ── ground units (milestone 5) ──

  groundDef(unit: GroundUnitId) {
    const d = this.ground?.units.find((u) => u.id === unit);
    if (!d) throw new Error(`unknown ground unit ${unit}`);
    return d;
  }

  /** Training lines for a ground unit here: one per building that trains it (the barracks). */
  groundLines(s: Settlement, unit: GroundUnitId): number {
    return s.buildings.filter((id) => this.building(id).buildsGround?.includes(unit)).length;
  }

  groundBlock(s: Settlement, unit: GroundUnitId): string | null {
    if (!this.ground) return 'No ground forces.';
    if (!this.groundLines(s, unit)) return 'Needs barracks.';
    return null;
  }

  groundCost(s: Settlement, unit: GroundUnitId): Cost {
    const c = this.cost(this.groundDef(unit).cost);
    const k = 1 - this.cut(s, 'buildCostCut');
    return { materials: c.materials * k, capital: c.capital * k, energy: c.energy * k };
  }

  groundHours(s: Settlement, unit: GroundUnitId): number {
    return this.groundDef(unit).buildHours * (1 - this.cut(s, 'buildTimeCut'));
  }

  /** Queue companies of a ground unit at the barracks. */
  queueGround(s: Settlement, unit: GroundUnitId, companies: number): OrderResult {
    const block = this.groundBlock(s, unit);
    if (block) return { ok: false, reason: block };
    const one = this.groundCost(s, unit);
    const c = { materials: one.materials * companies, capital: one.capital * companies, energy: one.energy * companies };
    if (!this.canAfford(s.side, c)) return { ok: false, reason: this.shortfall(s.side, c) };
    this.pay(s.side, c);
    s.training.push({ kind: 'ground', id: unit, count: companies, built: 0, progress: 0, paid: c });
    return { ok: true };
  }

  cancelTraining(s: Settlement, index: number): void {
    const q = s.training[index];
    if (!q) return;
    const share = (q.count - q.built) / q.count;
    this.refund(s.side, { materials: q.paid.materials * share, capital: q.paid.capital * share, energy: q.paid.energy * share });
    s.training.splice(index, 1);
  }

  private train(s: Settlement, dtH: number): void {
    let left = dtH;
    while (left > 0 && s.training.length) {
      const q = s.training[0];
      const unit = q.id as GroundUnitId;
      const lines = this.groundLines(s, unit);
      if (!lines) break;
      const each = this.groundHours(s, unit);
      const use = Math.min(left, (each - q.progress) / lines);
      q.progress += use * lines;
      left -= use;
      if (q.progress >= each - 1e-9) {
        const batch = Math.min(q.count - q.built, Math.max(1, Math.floor(q.progress / each)));
        q.progress = 0;
        q.built += batch;
        addStack(s.troops, unit, batch * this.ground!.companySize, 1 + (this.research?.effect(s.side, 'groundLevel') ?? 0));
        if (q.built >= q.count) {
          s.training.shift();
          this.log(s.side, `${q.count} ${q.count === 1 ? 'company' : 'companies'} of ${this.groundDef(unit).name.toLowerCase()}s trained on ${s.name}.`, { node: s.node, sys: s.sys });
        }
      }
    }
  }

  /** A settlement lost: it leaves the economy (and its front's holdings). */
  removeSettlement(s: Settlement): void {
    const i = this.settlements.indexOf(s);
    if (i < 0) return;
    this.settlements.splice(i, 1);
    this.supplyCache = null;
    this.refreshOwners();
  }

  /** A settlement changes hands: queues are lost, class and buildings kept (spec: a captured world keeps its class). */
  transfer(s: Settlement, side: FactionId): void {
    s.side = side;
    s.construction = [];
    s.production = [];
    s.training = [];
    s.capturedAt = this.now;
    this.supplyCache = null;
    this.refreshOwners();
  }

  /** Spend or receive stocks from outside the economy (ground battles, rewards). Returns false if it cannot pay. */
  draw(side: FactionId, c: Cost): boolean {
    if (!this.canAfford(side, c)) return false;
    this.pay(side, c);
    return true;
  }
  credit(side: FactionId, c: Partial<Stocks>): void {
    const st = this.stocks[side];
    for (const k of Object.keys(c) as StockKey[]) st[k] += c[k] ?? 0;
  }
  logEvent(side: FactionId, text: string, place?: Place): void {
    this.log(side, text, place);
  }

  /** Reinforcements are delivered: the doctrines send them on to their fleet (milestone 8). */
  onReinforce: (ships: Fleet, forFleet: number) => void = () => {};

  /** New ships join the yard's fleet at the settlement, or form one. Reinforcements gather apart, bound for their fleet. */
  private deliver(s: Settlement, unit: string, n: number, forFleet?: number): void {
    const place = { node: s.node, sys: s.sys };
    const target = forFleet !== undefined ? this.forces.fleet(forFleet) : undefined;
    const name = target ? `${target.name} Reinforcements` : `${s.name} Yard`;
    let fleet = this.forces.fleets.find((f) => f.side === s.side && f.name === name && !f.transit && f.battle === null && f.legs.length === 0 && f.at.node === s.node && f.at.sys === s.sys);
    if (!fleet) fleet = this.forces.createFleet(s.side, name, place);
    const t = this.forces.types.idx(unit);
    this.forces.addUnits(fleet, t, n, this.research?.deliverVersion(s.side, t, place) ?? 1);
    if (target) this.onReinforce(fleet, target.id);
  }

  private stepExpeditions(dtH: number): void {
    for (const e of this.expeditions.slice()) {
      if (this.now < e.land) continue;
      const other = e.side === 'rajian' ? 'helian' : 'rajian';
      const enemy = this.forces.fleets.some((f) => f.side === other && !f.transit && f.at.node === e.node && f.at.sys === e.sys && this.forces.size(f) > 0);
      if (enemy) {
        // The hold stops while an enemy fleet is in the system.
        e.done += dtH;
        e.paused += dtH;
        continue;
      }
      if (this.now < e.done) continue;
      this.expeditions.splice(this.expeditions.indexOf(e), 1);
      if (this.settlementAt(e.node, e.sys)) continue;
      if (e.kind === 'outpost') {
        const s = this.addSettlement(e.side, e.node, e.sys, e.body, 'world', 0, this.data.population.outpostStart, false);
        this.log(e.side, `${s.name} is settled: Outpost O-1.`, { node: e.node, sys: e.sys });
      } else {
        const s = this.addSettlement(e.side, e.node, e.sys, e.body, 'station', 0, this.data.stations.startPopulation, false);
        this.log(e.side, `${s.name} is online: ${this.data.stations.levels[0].name}.`, { node: e.node, sys: e.sys });
      }
      this.refreshOwners();
    }
  }

  /** Projected yield against upkeep for a system, before it is settled (spec: Choosing what to take). */
  projection(node: string, sys: number): { yields: Stocks; upkeep: Stocks; body: Body | null } {
    const sb = this.bodies(node, sys);
    const body = sb.bodies.find((b) => b.world) ?? sb.bodies.find((b) => b.site) ?? null;
    if (!body) return { yields: ZERO(), upkeep: ZERO(), body: null };
    const probe: Settlement = {
      id: 0, side: 'rajian', node, sys, body: body.index, kind: body.world ? 'world' : 'station', name: body.name, level: body.world ? Math.max(0, Math.min(3, this.maxClass(body.habitability))) : 2,
      prime: false, population: body.world ? Math.min(1e7, this.habitabilityDef(body.habitability).cap) : 1e6, morale: 0.65, habitability: body.habitability, ratings: body.ratings,
      surface: body.type, site: body.site, buildings: body.world ? ['fusion_reactor', 'extraction_works'] : body.site === 'listening' ? ['fusion_reactor'] : ['extraction_works'], construction: [], production: [], training: [], troops: [], capturedAt: null, founded: 0,
    };
    return { yields: this.yieldOf(probe, true), upkeep: this.upkeepOf(probe), body };
  }

  /** Settlement sensors for the fog: survey stations and listening posts see far. */
  sensorSources(side: FactionId): { pos: [number, number, number]; radius: number }[] {
    const out: { pos: [number, number, number]; radius: number }[] = [];
    for (const s of this.of(side)) {
      const pos = this.systemsOf(s.node)[s.sys].pos as [number, number, number];
      const survey = s.buildings.includes('survey_station') ? (this.building('survey_station').sensorLy ?? 0) : 0;
      const listening = s.site === 'listening' ? 2600 : 0;
      const r = Math.max(survey, listening, 600);
      out.push({ pos, radius: r });
    }
    return out;
  }
}

export function sumCost(c: Cost): number {
  return c.materials + c.capital + c.energy;
}
