/**
 * Research and upgrades (spec: Progression; Ship details → The recon line, Upgrade versions,
 * Fleet-wide retrofit; Repair and replacement). Milestone 6.
 *
 * Five gates: the story sets the ceiling (phases and story gates), reputation and influence open the
 * paths, research unlocks the item and capital pays for it. Each side keeps its own tree, standing,
 * rank, version rollouts, studies, repairs and replacements. Everything here is deterministic and
 * advances with the world clock.
 */
import type { Cost, FactionId, ReconStage, StoryGateId, TechData, TechEffects, TechNode, TechRow } from '../data/types';
import type { Economy, ResearchHooks, Settlement } from './economy';
import { SIDES } from './economy';
import { HOME_OF } from './fog';
import type { Fleet, Forces, OrderResult, Place } from './forces';
import { ENEMY } from './forces';
import type { Frontier } from './frontier';
import { scaleCost, scaleOutput } from './scaling';
import type { Vec3 } from './vec';
import { dist } from './vec';

export const ROWS: TechRow[] = ['development', 'military', 'expansion'];
const EFFECT_KEYS: (keyof TechEffects)[] = ['repairRate', 'sensorShare', 'energyShare', 'supplyLinkLy', 'groundLevel', 'commsLy'];

export interface Rollout {
  type: number;
  version: number;
  origin: Vec3;
  originName: string;
  start: number;
  /** Hours for the sphere to reach `reach`. */
  hours: number;
  /** Light-years the sphere must cover (the farthest holding or fleet at the start). */
  reach: number;
}

export interface Study {
  fleet: number;
  node: string;
  sys: number;
  body: number;
  name: string;
  start: number;
  arrive: number;
  done: number;
}

export interface RepairJob {
  fleet: number;
  settlement: number;
  paid: Cost;
  /** Health still to restore when the job began, and restored since. */
  total: number;
  healed: number;
}

export interface Delivery {
  side: FactionId;
  /** The fleet to join if it is still at the yard; otherwise a new fleet is formed. */
  fleet: number | null;
  name: string;
  node: string;
  sys: number;
  /** [type, version, count] */
  items: [number, number, number][];
  due: number;
}

export interface LostFleet {
  id: number;
  side: FactionId;
  name: string;
  /** `type:version` → ships. */
  ships: Map<string, number>;
  lostAt: number;
}

export interface SideProgress {
  done: Set<string>;
  /** Research ship progress toward technologies the enemy has. */
  progress: Map<string, number>;
  /** Opened paths: `phase:row`. */
  paths: Set<string>;
  reputation: number;
  influence: number;
  xp: number;
  /** Empire-wide version each hull is being raised to (the newest project). */
  target: Map<number, number>;
  /** Version in service everywhere (the last finished rollout). */
  fielded: Map<number, number>;
  rollouts: Rollout[];
  studies: Study[];
  studied: Set<string>;
  repairs: RepairJob[];
  /** Ships lost per fleet and not yet replaced: fleet id → `type:version` → count. */
  lost: Map<number, Map<string, number>>;
  lostFleets: LostFleet[];
  deliveries: Delivery[];
}

export interface ResearchEvent {
  hours: number;
  side: FactionId;
  text: string;
  place?: Place;
}

interface BattleTally {
  cost: Record<FactionId, number>;
  spacecraft: Record<FactionId, number>;
  warship: Record<FactionId, number>;
}

const key = (type: number, version: number) => `${type}:${version}`;
const unkey = (k: string): [number, number] => k.split(':').map(Number) as [number, number];

export class Research implements ResearchHooks {
  readonly sides: Record<FactionId, SideProgress>;
  readonly events: ResearchEvent[] = [];
  now = 0;
  private byId: Record<FactionId, Map<string, TechNode>> = { rajian: new Map(), helian: new Map() };
  private costIndex = new Map<string, number>();
  private unlockOf: Record<FactionId, { building: Map<string, string>; unit: Map<string, string> }> = {
    rajian: { building: new Map(), unit: new Map() },
    helian: { building: new Map(), unit: new Map() },
  };
  private seenBattles = new Set<number>();
  private tallies = new Map<number, BattleTally>();
  private owners = new Map<string, string>();
  private lastSol = 0;
  private reconType: number;

  constructor(
    readonly economy: Economy,
    readonly forces: Forces,
    readonly frontier: Frontier | null,
    readonly data: TechData,
  ) {
    this.now = economy.now;
    this.lastSol = this.now;
    this.reconType = forces.types.idx('recon');
    const fresh = (side: FactionId): SideProgress => ({
      done: new Set(data[side].filter((n) => n.start).map((n) => n.id)),
      progress: new Map(),
      paths: new Set(ROWS.map((r) => `0:${r}`)),
      reputation: data.progression.startReputation,
      influence: data.progression.startInfluence,
      xp: 0,
      target: new Map(),
      fielded: new Map(),
      rollouts: [],
      studies: [],
      studied: new Set(),
      repairs: [],
      lost: new Map(),
      lostFleets: [],
      deliveries: [],
    });
    this.sides = { rajian: fresh('rajian'), helian: fresh('helian') };
    for (const side of SIDES) {
      const counts = new Map<number, number>();
      for (const n of data[side]) {
        this.byId[side].set(n.id, n);
        if (!n.start) {
          const k = counts.get(n.phase) ?? 0;
          this.costIndex.set(n.id, k);
          counts.set(n.phase, k + 1);
        }
        for (const b of n.unlocks?.buildings ?? []) this.unlockOf[side].building.set(b, n.id);
        for (const u of n.unlocks?.units ?? []) this.unlockOf[side].unit.set(u, n.id);
      }
    }
    for (const f of economy.map.fronts) this.owners.set(f.id, f.owner);
    economy.research = this;
    forces.sensorBoost = (fleet) => this.sensorBoost(fleet);
    forces.onLoss = (side, fleetId, type, version) => this.recordLoss(side, fleetId, type, version);
    if (frontier) frontier.onReward = (side, kind, threat) => this.reward(side, kind, threat);
  }

  // ───────────────────────────── the tree ─────────────────────────────

  tree(side: FactionId): TechNode[] {
    return this.data[side];
  }

  node(side: FactionId, id: string): TechNode {
    const n = this.byId[side].get(id);
    if (!n) throw new Error(`unknown technology ${id}`);
    return n;
  }

  has(side: FactionId, id: string): boolean {
    return this.sides[side].done.has(id);
  }

  year(): number {
    return this.economy.year();
  }

  phase(): number {
    return this.economy.phase();
  }

  /** Spec: costs triple in Phase 4 from the stagnation year until either side completes its breakthrough. */
  stagnant(): boolean {
    const st = this.data.stagnation;
    if (this.year() < st.fromYear || this.year() >= st.fromYear + st.years) return false;
    return !SIDES.some((s) => st.breakthrough.some((id) => this.sides[s].done.has(id)));
  }

  /** Research points: the phase's first cost, +15% for each technology before it in the phase. */
  cost(side: FactionId, id: string): number {
    const n = this.node(side, id);
    if (n.start) return 0;
    const base = this.data.firstCost[n.phase] * Math.pow(1 + this.data.stepShare, this.costIndex.get(id) ?? 0);
    return scaleCost(base * (this.stagnant() ? this.data.stagnation.multiplier : 1), this.economy.length);
  }

  /** Story gates the campaign's acts have opened (milestone 10). */
  gateOpened: (gate: StoryGateId) => boolean = () => false;

  gateOpen(gate: StoryGateId): boolean {
    return this.gateOpened(gate) || this.economy.storyYear() >= this.data.storyGates[gate].year;
  }

  /** The first hull date among what a node unlocks, if it is still in the future. */
  private hullDate(n: TechNode): number | null {
    let y: number | null = null;
    for (const u of n.unlocks?.units ?? []) {
      const d = this.forces.types.def(this.forces.types.idx(u));
      if (d.firstYear !== null && this.economy.storyYear() < d.firstYear) y = Math.max(y ?? 0, d.firstYear);
    }
    return y;
  }

  pathKey(phase: number, row: TechRow): string {
    return `${phase}:${row}`;
  }

  pathOpen(side: FactionId, phase: number, row: TechRow): boolean {
    return this.sides[side].paths.has(this.pathKey(phase, row));
  }

  /** Why research cannot start on this node now (null if it can), money aside when `ignorePoints`. */
  researchBlock(side: FactionId, id: string, ignorePoints = false): string | null {
    const n = this.node(side, id);
    const sp = this.sides[side];
    if (sp.done.has(id)) return 'Researched.';
    if (n.phase > this.phase()) return `Needs ${this.economy.data.phases.list.find((p) => p.phase === n.phase)?.label ?? `phase ${n.phase}`}.`;
    if (n.gate && !this.gateOpen(n.gate)) return `Story gate: ${this.data.storyGates[n.gate].name} (${this.data.storyGates[n.gate].year}).`;
    const date = this.hullDate(n);
    if (date !== null) return `Nothing can be researched before its date: ${date}.`;
    const missing = n.prereqs.filter((p) => !sp.done.has(p));
    if (missing.length) return `Needs ${missing.map((p) => this.node(side, p).name).join(', ')}.`;
    if (!this.pathOpen(side, n.phase, n.row)) return `Open the ${this.pathName(n.phase, n.row)} path first.`;
    if (!ignorePoints) {
      const need = this.cost(side, id) - (sp.progress.get(id) ?? 0);
      if (this.economy.stocks[side].research < need - 1e-6) return `Needs ${Math.ceil(need).toLocaleString('en-US')} research points.`;
    }
    return null;
  }

  research(side: FactionId, id: string): OrderResult {
    const block = this.researchBlock(side, id);
    if (block) return { ok: false, reason: block };
    const sp = this.sides[side];
    const need = Math.max(0, this.cost(side, id) - (sp.progress.get(id) ?? 0));
    this.economy.stocks[side].research -= need;
    this.complete(side, id);
    return { ok: true };
  }

  private complete(side: FactionId, id: string, how = 'Researched'): void {
    const sp = this.sides[side];
    sp.done.add(id);
    sp.progress.delete(id);
    const n = this.node(side, id);
    this.log(side, `${how}: ${n.name}.${n.does ? ` ${n.does}.` : ''}`);
  }

  pathName(phase: number, row: TechRow): string {
    const label = this.economy.data.phases.list.find((p) => p.phase === phase)?.label ?? `Phase ${phase}`;
    return `${label} ${row[0].toUpperCase()}${row.slice(1)}`;
  }

  pathBlock(side: FactionId, phase: number, row: TechRow): string | null {
    const sp = this.sides[side];
    const p = this.data.progression;
    if (sp.paths.has(this.pathKey(phase, row))) return 'Open.';
    if (phase > this.phase()) return 'The story has not reached this phase.';
    if (sp.reputation < p.pathReputation[phase]) return `Needs reputation ${p.pathReputation[phase]} (now ${Math.floor(sp.reputation)}).`;
    if (sp.influence < p.pathInfluence[phase] - 1e-6) return `Needs ${p.pathInfluence[phase]} influence (now ${Math.floor(sp.influence)}).`;
    return null;
  }

  openPath(side: FactionId, phase: number, row: TechRow): OrderResult {
    const block = this.pathBlock(side, phase, row);
    if (block) return { ok: false, reason: block };
    const sp = this.sides[side];
    sp.influence -= this.data.progression.pathInfluence[phase];
    sp.paths.add(this.pathKey(phase, row));
    this.log(side, `Path opened: ${this.pathName(phase, row)}.`);
    return { ok: true };
  }

  // ───────────────────────────── standing and rank ─────────────────────────────

  rank(side: FactionId): number {
    const xp = this.sides[side].xp;
    let r = 0;
    this.data.progression.rankXp.forEach((t, i) => {
      if (xp >= t) r = i;
    });
    return r;
  }

  rankName(side: FactionId): string {
    return this.data.progression.ranks[this.rank(side)];
  }

  /**
   * How far the campaign is through the phase, 0 to 1 (milestone 10: the k-th of n acts gives k/n).
   * The ceiling stands that far from the previous phase's figures to this phase's.
   */
  ceilingStep: () => number = () => 1;

  /**
   * The share of the phase's fleet ceiling the rank opens, and the numbers it gives: fleets, and
   * ships per fleet of each kind. anyKind: one figure for both kinds together (Phase 1's "30 ships
   * of any kind").
   */
  ceiling(side: FactionId): { fleets: number; warships: number; spacecraft: number; share: number; anyKind: boolean } {
    const p = this.data.progression;
    const list = p.fleetCeiling;
    const ph = Math.min(this.phase(), list.length - 1);
    const cur = list[ph];
    const prev = list[Math.max(0, ph - 1)];
    const k = Math.max(0, Math.min(1, this.ceilingStep()));
    const at = (key: 'fleets' | 'warships' | 'spacecraft') => prev[key] + (cur[key] - prev[key]) * k;
    const share = p.rankCeiling[this.rank(side)];
    const base = list[0];
    return {
      fleets: Math.max(base.fleets, Math.round(at('fleets') * share)),
      warships: Math.max(base.warships, Math.floor(at('warships') * share)),
      spacecraft: Math.max(base.spacecraft, Math.floor(at('spacecraft') * share)),
      share,
      anyKind: !!cur.anyKind,
    };
  }

  /**
   * Ships of each kind a side may still order under its ceiling: fleets × ships per fleet, less the
   * ships it has and has on order (with anyKind, both kinds draw on the one figure). May be negative.
   */
  room(side: FactionId): Record<'warship' | 'spacecraft', number> {
    const c = this.ceiling(side);
    const used = { warship: 0, spacecraft: 0 };
    const types = this.forces.types;
    for (const f of this.forces.fleets) if (f.side === side) f.counts.forEach((n, t) => n && (used[types.def(t).category] += n));
    for (const s of this.economy.of(side)) for (const q of s.production) if (q.kind === 'ship') used[types.def(types.idx(q.id)).category] += q.count - q.built;
    if (c.anyKind) {
      const left = c.fleets * c.warships - used.warship - used.spacecraft;
      return { warship: left, spacecraft: left };
    }
    return { warship: c.fleets * c.warships - used.warship, spacecraft: c.fleets * c.spacecraft - used.spacecraft };
  }

  /** Experience never drops below the floor of the current rank. */
  addXp(side: FactionId, amount: number): void {
    const sp = this.sides[side];
    const before = this.rank(side);
    const floor = this.data.progression.rankXp[before];
    sp.xp = Math.max(floor, sp.xp + amount);
    const after = this.rank(side);
    if (after > before) this.log(side, `Promoted to ${this.data.progression.ranks[after]}. Your rank opens ${Math.round(this.data.progression.rankCeiling[after] * 100)}% of the phase's fleet ceiling.`);
  }

  addReputation(side: FactionId, amount: number): void {
    const r = this.data.progression.reputation;
    const sp = this.sides[side];
    sp.reputation = Math.max(r.min, Math.min(r.max, sp.reputation + amount));
  }

  laneKeys(side: FactionId): number {
    return this.economy.map.fronts.filter((f) => f.key && f.owner === side).length;
  }

  influenceRate(side: FactionId): number {
    const i = this.data.progression.influencePerYear;
    return i.base + i.perReputation * this.sides[side].reputation + i.perLaneKey * this.laneKeys(side);
  }

  private reward(side: FactionId, kind: 'nest' | 'guardian' | 'roamer', threat: number): void {
    const p = this.data.progression;
    if (kind === 'nest') {
      this.addXp(side, p.experience.nestPerThreat * threat);
      this.addReputation(side, p.reputation.nestPerThreat * threat);
    } else {
      this.addXp(side, p.experience[kind]);
      this.addReputation(side, p.reputation[kind]);
    }
  }

  // ───────────────────────────── influence ─────────────────────────────

  emergencyFunds(side: FactionId): OrderResult {
    const e = this.data.progression.emergencyFunds;
    const sp = this.sides[side];
    if (sp.influence < e.influence) return { ok: false, reason: `Needs ${e.influence} influence.` };
    const income = Math.max(0, this.economy.rates(side).income.capital);
    if (income <= 0) return { ok: false, reason: 'No capital income to draw against.' };
    sp.influence -= e.influence;
    this.economy.credit(side, { capital: income * e.capitalPerYearOfIncome });
    this.log(side, `Emergency funds drawn: half a year of capital income.`);
    return { ok: true };
  }

  /** A captured map: the nearest front this side has never seen is surveyed. */
  mapTarget(side: FactionId): string | null {
    const home = this.economy.map.homeworlds.find((h) => h.id === HOME_OF[side])!.pos;
    let best: string | null = null, bd = Infinity;
    for (const f of this.economy.map.fronts) {
      if (this.forces.fog[side].get(f.id) !== 'unknown') continue;
      const d = dist(home, f.pos);
      if (d < bd) [best, bd] = [f.id, d];
    }
    return best;
  }

  buyMap(side: FactionId): OrderResult {
    const c = this.data.progression.capturedMap;
    const sp = this.sides[side];
    if (sp.influence < c.influence) return { ok: false, reason: `Needs ${c.influence} influence.` };
    const id = this.mapTarget(side);
    if (!id) return { ok: false, reason: 'Every front is already charted.' };
    sp.influence -= c.influence;
    this.forces.fog[side].set(id, 'surveyed');
    this.forces.surveyed[side].add(id);
    for (const s of this.forces.systemsOf(id)) this.forces.explored[side].add(s.id);
    this.log(side, `Captured charts reveal ${this.forces.nodeName(id)}.`, { node: id, sys: 0 });
    return { ok: true };
  }

  /** The best strike craft this side may build: in service, researched and its own. */
  reinforcementType(side: FactionId): number | null {
    let best: number | null = null;
    this.forces.types.defs.forEach((d, i) => {
      if (d.category !== 'spacecraft' || d.id === 'recon' || d.id === 'dropship' || !(d.stats.attack ?? 0)) return;
      if (d.faction && d.faction !== side) return;
      if (d.firstYear !== null && this.economy.storyYear() < d.firstYear) return;
      if (this.unitBlock(side, d.id)) return;
      if (best === null || d.costUC[0] > this.forces.types.def(best).costUC[0]) best = i;
    });
    return best;
  }

  requestReinforcements(side: FactionId): OrderResult {
    const r = this.data.progression.reinforcements;
    const sp = this.sides[side];
    if (sp.influence < r.influence) return { ok: false, reason: `Needs ${r.influence} influence.` };
    const t = this.reinforcementType(side);
    if (t === null) return { ok: false, reason: 'No strike craft in service.' };
    sp.influence -= r.influence;
    const home = HOME_OF[side];
    const fleet = this.forces.createFleet(side, `${this.side(side)} Reinforcements`, { node: home, sys: 0 });
    this.forces.addUnits(fleet, t, 12, this.deliverVersion(side, t, { node: home, sys: 0 }));
    this.log(side, `Command sends 12 ${this.forces.types.def(t).name.toLowerCase()}s to the homeworld.`, { node: home, sys: 0 });
    return { ok: true };
  }

  private side(side: FactionId): string {
    return side === 'rajian' ? 'Rajian' : 'Helian';
  }

  // ───────────────────────────── economy hooks ─────────────────────────────

  buildingBlock(side: FactionId, id: string): string | null {
    const t = this.unlockOf[side].building.get(id);
    if (!t || this.has(side, t)) return null;
    return `Research ${this.node(side, t).name}.`;
  }

  unitBlock(side: FactionId, unit: string): string | null {
    const t = this.unlockOf[side].unit.get(unit);
    if (!t || this.has(side, t)) return null;
    return `Research ${this.node(side, t).name}.`;
  }

  effect(side: FactionId, k: keyof TechEffects): number {
    let v = 0;
    for (const id of this.sides[side].done) v += this.node(side, id).unlocks?.effects?.[k] ?? 0;
    return v;
  }

  effects(side: FactionId): Partial<TechEffects> {
    const out: Partial<TechEffects> = {};
    for (const k of EFFECT_KEYS) {
      const v = this.effect(side, k);
      if (v) out[k] = v;
    }
    return out;
  }

  /** New ships leave a yard at the newest version whose rollout has reached it. */
  deliverVersion(side: FactionId, type: number, place: Place): number {
    const pos = this.forces.placePos(place);
    return this.versionAt(side, type, pos);
  }

  private versionAt(side: FactionId, type: number, pos: Vec3): number {
    const sp = this.sides[side];
    let v = sp.fielded.get(type) ?? 1;
    for (const r of sp.rollouts) if (r.type === type && r.version > v && dist(pos, r.origin) <= this.radius(r)) v = r.version;
    return v;
  }

  // ───────────────────────────── versions and the retrofit ─────────────────────────────

  /** Highest version research allows for a hull. The recon line: 1 recon, 2 science, 3 research. */
  versionCap(side: FactionId, type: number): number {
    if (type === this.reconType) {
      let v = 1;
      for (const id of this.sides[side].done) {
        const r = this.node(side, id).unlocks?.reconLine;
        if (r === 'science_ship') v = Math.max(v, 2);
        if (r === 'research_ship') v = Math.max(v, 3);
      }
      return v;
    }
    const d = this.forces.types.def(type);
    const cat = d.category === 'warship' ? 'warship' : 'spacecraft';
    let v = 1;
    for (const id of this.sides[side].done) v = Math.max(v, this.node(side, id).unlocks?.versionCap?.[cat] ?? 1);
    return Math.min(v, this.forces.units.versions);
  }

  /** The technology that grants a hull's next version (for the unlock rule's tier, path and threshold). */
  private versionTech(side: FactionId, type: number, v: number): TechNode | null {
    for (const n of this.tree(side)) {
      if (type === this.reconType) {
        if ((v === 2 && n.unlocks?.reconLine === 'science_ship') || (v === 3 && n.unlocks?.reconLine === 'research_ship')) return n;
        continue;
      }
      const cat = this.forces.types.def(type).category === 'warship' ? 'warship' : 'spacecraft';
      if ((n.unlocks?.versionCap?.[cat] ?? 0) === v) return n;
    }
    return null;
  }

  currentVersion(side: FactionId, type: number): number {
    return this.sides[side].target.get(type) ?? 1;
  }

  reconStage(version: number): ReconStage | null {
    return version >= 3 ? 'research_ship' : version === 2 ? 'science_ship' : null;
  }

  reconName(version: number): string {
    const s = this.reconStage(version);
    return s ? this.data.versions.reconLine[s].name : 'Recon ship';
  }

  /** What the next version of a hull costs: research, then materials, capital and energy. */
  upgradeCost(side: FactionId, type: number): { research: number; cost: Cost } {
    const v = this.currentVersion(side, type) + 1;
    const vd = this.data.versions;
    if (type === this.reconType) {
      const st = this.data.versions.reconLine[v >= 3 ? 'research_ship' : 'science_ship'];
      return { research: scaleCost(st.researchCost, this.economy.length), cost: this.ucCost(st.capitalUC) };
    }
    const d = this.forces.types.def(type);
    const research = scaleCost(vd.researchBase * Math.pow(4, v - 2), this.economy.length);
    return { research, cost: this.ucCost(d.costUC[0] * vd.hullCostMultiple * (v - 1)) };
  }

  /** A UC figure turned into materials, capital and energy the way ship prices are. */
  ucCost(uc: number): Cost {
    const sc = this.economy.data.shipCosts;
    return this.economy.cost({ materials: uc * sc.materialsPerUC, capital: uc, energy: uc * sc.energyPerUC });
  }

  /** Spec: the unlock rule. Tier, reputation threshold, opened path, prerequisite research, and the money on hand. */
  upgradeBlock(side: FactionId, type: number): string | null {
    const d = this.forces.types.def(type);
    if (d.faction && d.faction !== side) return 'The other empire flies this.';
    if (type !== this.reconType && d.upgradable.length === 0) return 'This hull does not take upgrades.';
    const hull = this.unitBlock(side, d.id);
    if (hull) return hull;
    const sp = this.sides[side];
    const v = this.currentVersion(side, type) + 1;
    const top = type === this.reconType ? 3 : this.forces.units.versions;
    if (v > top) return type === this.reconType ? 'Already a research ship.' : `Already V${top}.`;
    if (sp.rollouts.some((r) => r.type === type)) return 'The last retrofit is still spreading.';
    const tech = this.versionTech(side, type, v);
    if (!tech) return 'No technology grants this version.';
    // 1. The act's tech tier.
    if (tech.phase > this.phase()) return `Tier: ${this.economy.data.phases.list.find((p) => p.phase === tech.phase)?.label}.`;
    // 2. The reputation threshold.
    const rep = this.data.progression.pathReputation[tech.phase];
    if (sp.reputation < rep) return `Needs reputation ${rep}.`;
    // 3. Its path opened with influence.
    if (!this.pathOpen(side, tech.phase, tech.row)) return `Open the ${this.pathName(tech.phase, tech.row)} path.`;
    // 4. The prerequisite research.
    if (!sp.done.has(tech.id)) return `Research ${tech.name}.`;
    // 5. The capital (and the rest) on hand.
    const c = this.upgradeCost(side, type);
    if (this.economy.stocks[side].research < c.research - 1e-6) return `Needs ${Math.ceil(c.research).toLocaleString('en-US')} research points.`;
    if (!this.economy.canAfford(side, c.cost)) return this.economy.shortfall(side, c.cost);
    return null;
  }

  /** The settlement credited with a project: the supplied one with the most yards, the homeworld on a tie. */
  creditedSettlement(side: FactionId): Settlement | null {
    const yards = Object.keys(this.data.repair.yards).concat('overhaul_dock');
    let best: Settlement | null = null, bn = -1;
    for (const s of this.economy.of(side)) {
      if (!this.economy.isSupplied(s)) continue;
      const n = s.buildings.filter((b) => yards.includes(b)).length + (s.prime ? 0.5 : 0);
      if (n > bn) [best, bn] = [s, n];
    }
    return best;
  }

  /** Years for the sphere: 5 + 5 × reach ÷ reference, less a quarter year per yard, kept to 5 to 10. */
  rolloutYears(side: FactionId, reach: number): number {
    const vd = this.data.versions;
    const yards = Object.keys(this.data.repair.yards).concat('overhaul_dock');
    const n = this.economy.of(side).reduce((k, s) => k + s.buildings.filter((b) => yards.includes(b)).length, 0);
    return Math.max(vd.minYears, Math.min(vd.maxYears, vd.minYears + ((vd.maxYears - vd.minYears) * reach) / vd.spreadRefLy - vd.yardYears * n));
  }

  startUpgrade(side: FactionId, type: number): OrderResult {
    const block = this.upgradeBlock(side, type);
    if (block) return { ok: false, reason: block };
    const origin = this.creditedSettlement(side);
    if (!origin) return { ok: false, reason: 'No supplied settlement to run the project.' };
    const c = this.upgradeCost(side, type);
    this.economy.stocks[side].research -= c.research;
    this.economy.draw(side, c.cost);
    const sp = this.sides[side];
    const v = this.currentVersion(side, type) + 1;
    sp.target.set(type, v);
    const o = this.forces.placePos({ node: origin.node, sys: origin.sys });
    let reach = 1;
    for (const s of this.economy.of(side)) reach = Math.max(reach, dist(o, this.forces.placePos({ node: s.node, sys: s.sys })));
    for (const f of this.forces.fleets) if (f.side === side) reach = Math.max(reach, dist(o, this.forces.positionOf(f)));
    const years = this.rolloutYears(side, reach);
    sp.rollouts.push({ type, version: v, origin: o, originName: origin.name, start: this.now, hours: years * this.economy.hoursPerYear, reach });
    const name = type === this.reconType ? `${this.reconName(v)}` : `${this.forces.types.def(type).name} V${v}`;
    this.log(side, `${name} approved at ${origin.name}. The retrofit spreads over ${years.toFixed(1)} years.`, { node: origin.node, sys: origin.sys });
    this.applyRollouts(side);
    return { ok: true };
  }

  radius(r: Rollout): number {
    return r.reach * Math.min(1, Math.max(0, (this.now - r.start) / r.hours));
  }

  /** Ships inside a sphere take the new version, keeping their share of health. */
  private applyRollouts(side: FactionId): void {
    const sp = this.sides[side];
    if (!sp.rollouts.length) return;
    const st = this.forces.stores[side];
    for (const f of this.forces.fleets) {
      if (f.side !== side) continue;
      const pos = this.forces.positionOf(f);
      for (const r of sp.rollouts) {
        if (!f.counts[r.type] || dist(pos, r.origin) > this.radius(r)) continue;
        for (const i of st.unitsOf(f.id)) {
          if (st.type[i] !== r.type || st.version[i] >= r.version) continue;
          const share = st.health[i] / this.forces.stat(r.type, st.version[i], 'health');
          st.version[i] = r.version;
          st.health[i] = share * this.forces.stat(r.type, r.version, 'health');
        }
      }
    }
    for (const r of sp.rollouts.slice()) {
      if (this.now - r.start < r.hours) continue;
      sp.rollouts.splice(sp.rollouts.indexOf(r), 1);
      sp.fielded.set(r.type, Math.max(sp.fielded.get(r.type) ?? 1, r.version));
      const name = r.type === this.reconType ? `${this.reconName(r.version)}s` : `${this.forces.types.def(r.type).name} V${r.version}`;
      this.log(side, `Retrofit complete: ${name} across the empire.`);
    }
  }

  /** Highest recon-line version in a fleet (0 if it carries no recon ship). */
  reconVersion(fleet: Fleet): number {
    if (!fleet.counts[this.reconType]) return 0;
    const st = this.forces.stores[fleet.side];
    let v = 0;
    for (const i of st.unitsOf(fleet.id)) if (st.type[i] === this.reconType) v = Math.max(v, st.version[i]);
    return v;
  }

  sensorBoost(fleet: Fleet): number {
    let k = 1 + this.effect(fleet.side, 'sensorShare');
    const rv = this.reconVersion(fleet);
    const stage = this.reconStage(rv);
    if (stage) k *= this.data.versions.reconLine[stage].sensorShare;
    return k;
  }

  // ───────────────────────────── science and research ships ─────────────────────────────

  /** Spec: contested territory is a front the enemy holds or has a fleet in. */
  contested(side: FactionId, node: string): boolean {
    const f = this.economy.map.fronts.find((x) => x.id === node);
    if (f?.owner === ENEMY[side]) return true;
    if (node === HOME_OF[ENEMY[side]]) return true;
    return this.forces.fleets.some((o) => o.side === ENEMY[side] && !o.transit && o.at.node === node && this.forces.size(o) > 0);
  }

  /** Does any enemy holding or enemy-owned front lie inside this fleet's view? */
  enemyInView(fleet: Fleet): boolean {
    const p = this.forces.positionOf(fleet);
    const r = this.forces.sensorOf(fleet);
    const enemy = ENEMY[fleet.side];
    for (const f of this.economy.map.fronts) if (f.owner === enemy && dist(p, f.pos) <= r) return true;
    for (const s of this.economy.of(enemy)) if (dist(p, this.forces.placePos({ node: s.node, sys: s.sys })) <= r) return true;
    return false;
  }

  /** What one side's finished research unlocks, in terms both trees share. */
  private holdings(side: FactionId): Set<string> {
    const out = new Set<string>();
    for (const id of this.sides[side].done) {
      const n = this.node(side, id);
      for (const b of n.unlocks?.buildings ?? []) out.add(`b:${b}`);
      for (const u of n.unlocks?.units ?? []) out.add(`u:${u}`);
      for (const [c, v] of Object.entries(n.unlocks?.versionCap ?? {})) for (let k = 2; k <= (v ?? 1); k++) out.add(`v:${c}:${k}`);
      if (n.unlocks?.reconLine) out.add(`r:${n.unlocks.reconLine}`);
      if (n.shields) out.add(`shields:${n.phase}`);
    }
    return out;
  }

  /** Technologies the enemy has and this side lacks, shields first, then the cheapest. */
  enemyLead(side: FactionId): TechNode[] {
    const theirs = this.holdings(ENEMY[side]);
    const sp = this.sides[side];
    const out: TechNode[] = [];
    for (const n of this.tree(side)) {
      if (sp.done.has(n.id) || n.phase > this.phase()) continue;
      if (n.gate && !this.gateOpen(n.gate)) continue;
      if (this.hullDate(n) !== null) continue;
      if (n.prereqs.some((p) => !sp.done.has(p))) continue;
      const u = n.unlocks;
      const keys = [
        ...(u?.buildings ?? []).map((b) => `b:${b}`),
        ...(u?.units ?? []).map((x) => `u:${x}`),
        ...Object.entries(u?.versionCap ?? {}).map(([c, v]) => `v:${c}:${v}`),
        ...(u?.reconLine ? [`r:${u.reconLine}`] : []),
        ...(n.shields ? [`shields:${n.phase}`] : []),
      ];
      if (keys.some((k) => theirs.has(k))) out.push(n);
    }
    return out.sort((a, b) => Number(!!b.shields) - Number(!!a.shields) || this.cost(side, a.id) - this.cost(side, b.id));
  }

  /** Science and research ship output per year at this moment (for the panel and the sol step). */
  shipOutput(side: FactionId): { research: number; energy: number; lead: number; leadTarget: string | null } {
    const r = this.data.research;
    let research = 0, energy = 0, lead = 0;
    for (const f of this.forces.fleets) {
      if (f.side !== side || f.transit || !f.counts[this.reconType]) continue;
      const v = this.reconVersion(f);
      if (v < 2) continue;
      if (this.contested(side, f.at.node)) energy += r.scienceShipEnergyPerYear;
      else research += r.scienceShipPerYear;
      if (v >= 3 && this.enemyInView(f)) lead += r.researchShipPerYear;
    }
    const target = lead > 0 ? (this.enemyLead(side)[0]?.id ?? null) : null;
    const k = (x: number) => scaleOutput(x, this.economy.length);
    return { research: k(research), energy: k(energy), lead: target ? k(lead) : 0, leadTarget: target };
  }

  // ───────────────────────────── studies ─────────────────────────────

  studyBlock(side: FactionId, fleet: Fleet, body: number): string | null {
    if (fleet.side !== side) return 'Not your fleet.';
    if (fleet.transit) return 'In transit.';
    if (this.reconVersion(fleet) < 2) return 'Needs a science ship.';
    const sp = this.sides[side];
    if (sp.studies.some((s) => s.fleet === fleet.id)) return 'Already studying.';
    const sb = this.economy.bodies(fleet.at.node, fleet.at.sys);
    const b = sb.bodies[body];
    if (!b) return 'No such body.';
    if (b.kind === 'site') return 'Nothing to study.';
    if (sp.studied.has(`${fleet.at.node}:${fleet.at.sys}:${body}`)) return 'Already studied.';
    return null;
  }

  studyValue(node: string, sys: number, body: number): number {
    const b = this.economy.bodies(node, sys).bodies[body];
    const r = this.data.research;
    return scaleOutput(r.studyByPhase[this.phase()] * (r.studyTypes[b.type] ?? 1), this.economy.length);
  }

  /** The science ship flies to the body (in-system flight time), then studies it for a cycle. */
  study(side: FactionId, fleet: Fleet, body: number): OrderResult {
    const block = this.studyBlock(side, fleet, body);
    if (block) return { ok: false, reason: block };
    const fly = this.economy.flightHours(fleet.at.node, fleet.at.sys, body);
    const name = this.economy.bodies(fleet.at.node, fleet.at.sys).bodies[body].name;
    const arrive = this.now + fly;
    this.sides[side].studies.push({ fleet: fleet.id, node: fleet.at.node, sys: fleet.at.sys, body, name, start: this.now, arrive, done: arrive + this.data.research.studyCycles * this.economy.hoursPerCycle });
    this.log(side, `${fleet.name} sets out to study ${name}: ${fly} h out, then a cycle of study.`, { node: fleet.at.node, sys: fleet.at.sys });
    return { ok: true };
  }

  studyOf(fleet: Fleet): Study | undefined {
    return this.sides[fleet.side].studies.find((s) => s.fleet === fleet.id);
  }

  private stepStudies(side: FactionId): void {
    const sp = this.sides[side];
    for (const s of sp.studies.slice()) {
      const f = this.forces.fleet(s.fleet);
      if (!f || f.transit || f.at.node !== s.node || f.at.sys !== s.sys) {
        sp.studies.splice(sp.studies.indexOf(s), 1);
        if (f) this.log(side, `${f.name} left ${s.name}; the study is abandoned.`);
        continue;
      }
      if (this.now < s.done) continue;
      sp.studies.splice(sp.studies.indexOf(s), 1);
      sp.studied.add(`${s.node}:${s.sys}:${s.body}`);
      const rp = this.studyValue(s.node, s.sys, s.body);
      this.economy.credit(side, { research: rp });
      this.log(side, `${f.name} finishes studying ${s.name}: +${Math.round(rp)} research points.`, { node: s.node, sys: s.sys });
    }
  }

  // ───────────────────────────── AV cores ─────────────────────────────

  coreValue(): number {
    return scaleCost(this.data.firstCost[this.phase()] * this.data.research.avCoreShareOfPhaseCost, this.economy.length);
  }

  spendCore(side: FactionId): OrderResult {
    if (!this.frontier || this.frontier.avCores[side] <= 0) return { ok: false, reason: 'No AV cores.' };
    this.frontier.avCores[side]--;
    const v = this.coreValue();
    this.economy.credit(side, { research: v });
    this.log(side, `An AV core is broken down for study: +${Math.round(v)} research points.`);
    return { ok: true };
  }

  // ───────────────────────────── repair and replacement ─────────────────────────────

  /** UC value of one ship at a version: V1 to V5 cost, in between by step. */
  shipUC(type: number, version: number): number {
    const d = this.forces.types.def(type);
    const n = this.forces.units.versions;
    const t = n > 1 ? (Math.min(version, n) - 1) / (n - 1) : 0;
    return d.costUC[0] + (d.costUC[1] - d.costUC[0]) * t;
  }

  /** Does a settlement's yards handle this hull? Light shipyards spacecraft, shipyards corvettes to cruisers, capital yards the rest. */
  yardHandles(s: Settlement, type: number): boolean {
    const d = this.forces.types.def(type);
    for (const b of s.buildings) {
      const list = this.data.repair.yards[b];
      if (list && (list.includes(d.id) || list.includes(d.category))) return true;
    }
    return false;
  }

  /** The friendly settlement in the fleet's system, if any. */
  yardFor(fleet: Fleet): Settlement | null {
    if (fleet.transit) return null;
    const s = this.economy.settlementAt(fleet.at.node, fleet.at.sys);
    return s && s.side === fleet.side ? s : null;
  }

  /** Damaged ships the yard here can mend: their records and the health they lack. */
  private damaged(fleet: Fleet, s: Settlement): { i: number; missing: number; max: number }[] {
    const st = this.forces.stores[fleet.side];
    const out: { i: number; missing: number; max: number }[] = [];
    for (const i of st.unitsOf(fleet.id)) {
      if (!this.yardHandles(s, st.type[i])) continue;
      const max = this.forces.stat(st.type[i], st.version[i], 'health') / (st.split[i] ? 5 : 1);
      const missing = max - st.health[i];
      if (missing > max * 1e-4) out.push({ i, missing, max });
    }
    return out;
  }

  repairQuote(fleet: Fleet): { cost: Cost; ships: number; missing: number } | null {
    const s = this.yardFor(fleet);
    if (!s) return null;
    const st = this.forces.stores[fleet.side];
    let uc = 0, missing = 0;
    const list = this.damaged(fleet, s);
    for (const d of list) {
      uc += this.shipUC(st.type[d.i], st.version[d.i]) * this.data.repair.repairShare * (d.missing / d.max);
      missing += d.missing;
    }
    return { cost: this.ucCost(uc), ships: list.length, missing };
  }

  repairBlock(fleet: Fleet): string | null {
    if (fleet.transit) return 'In transit.';
    if (fleet.battle !== null) return 'In battle.';
    const s = this.yardFor(fleet);
    if (!s) return 'Repairs only at your own world or station.';
    if (!Object.keys(this.data.repair.yards).some((b) => s.buildings.includes(b))) return 'No shipyard here.';
    if (this.sides[fleet.side].repairs.some((r) => r.fleet === fleet.id)) return 'Repairs under way.';
    const q = this.repairQuote(fleet)!;
    if (!q.ships) return 'Nothing the yard here can mend.';
    if (!this.economy.canAfford(fleet.side, q.cost)) return this.economy.shortfall(fleet.side, q.cost);
    return null;
  }

  repair(fleet: Fleet): OrderResult {
    const block = this.repairBlock(fleet);
    if (block) return { ok: false, reason: block };
    const q = this.repairQuote(fleet)!;
    this.economy.draw(fleet.side, q.cost);
    const s = this.yardFor(fleet)!;
    this.sides[fleet.side].repairs.push({ fleet: fleet.id, settlement: s.id, paid: q.cost, total: q.missing, healed: 0 });
    this.log(fleet.side, `${fleet.name} docks for repairs at ${s.name}: ${q.ships} ship${q.ships === 1 ? '' : 's'}.`, { node: s.node, sys: s.sys });
    return { ok: true };
  }

  repairJob(fleet: Fleet): RepairJob | undefined {
    return this.sides[fleet.side].repairs.find((r) => r.fleet === fleet.id);
  }

  /** Share of a ship's full health restored per hour at this yard. */
  healRate(side: FactionId, s: Settlement): number {
    const r = this.data.repair;
    const dock = s.buildings.includes('overhaul_dock') ? r.overhaulMultiplier : 1;
    return (r.healPerCycle * dock * (1 + this.effect(side, 'repairRate'))) / this.economy.hoursPerCycle;
  }

  private stepRepairs(side: FactionId, dtH: number): void {
    const sp = this.sides[side];
    for (const job of sp.repairs.slice()) {
      const f = this.forces.fleet(job.fleet);
      const s = this.economy.settlements.find((x) => x.id === job.settlement);
      const here = f && s && s.side === side && !f.transit && f.battle === null && f.at.node === s.node && f.at.sys === s.sys;
      if (!here) {
        // Leaving the yard ends the job; what was not restored comes back.
        sp.repairs.splice(sp.repairs.indexOf(job), 1);
        const back = job.total > 0 ? 1 - job.healed / job.total : 0;
        if (back > 0) this.economy.credit(side, { materials: job.paid.materials * back, capital: job.paid.capital * back, energy: job.paid.energy * back });
        if (f) this.log(side, `${f.name} leaves the yard with repairs unfinished.`);
        continue;
      }
      const st = this.forces.stores[side];
      const rate = this.healRate(side, s);
      let left = 0;
      for (const d of this.damaged(f, s)) {
        const add = Math.min(d.missing, d.max * rate * dtH);
        st.health[d.i] += add;
        job.healed += add;
        left += d.missing - add;
      }
      if (left <= 1e-6) {
        sp.repairs.splice(sp.repairs.indexOf(job), 1);
        this.log(side, `${f.name} is fully repaired at ${s.name}.`, { node: s.node, sys: s.sys });
      }
    }
  }

  private recordLoss(side: FactionId, fleetId: number, type: number, version: number): void {
    const sp = this.sides[side];
    let m = sp.lost.get(fleetId);
    if (!m) sp.lost.set(fleetId, (m = new Map()));
    const k = key(type, version);
    m.set(k, (m.get(k) ?? 0) + 1);
    const fleet = this.forces.fleet(fleetId);
    if (fleet) this.fleetNames.set(fleetId, fleet.name);
    if (fleet && fleet.battle !== null) {
      let t = this.tallies.get(fleet.battle);
      if (!t) this.tallies.set(fleet.battle, (t = { cost: { rajian: 0, helian: 0 }, spacecraft: { rajian: 0, helian: 0 }, warship: { rajian: 0, helian: 0 } }));
      t.cost[side] += this.shipUC(type, version);
      if (this.forces.types.def(type).category === 'warship') t.warship[side]++;
      else t.spacecraft[side]++;
    }
  }

  lostShips(fleet: Fleet): { type: number; version: number; count: number }[] {
    const m = this.sides[fleet.side].lost.get(fleet.id);
    if (!m) return [];
    return [...m].map(([k, n]) => {
      const [type, version] = unkey(k);
      return { type, version, count: n };
    });
  }

  /** Lost ships the yard here can build again, at half their cost. */
  replaceQuote(fleet: Fleet): { cost: Cost; ships: number; hours: number } | null {
    const s = this.yardFor(fleet);
    if (!s) return null;
    let uc = 0, ships = 0, hours = 0;
    for (const l of this.lostShips(fleet)) {
      if (!this.yardHandles(s, l.type)) continue;
      uc += this.shipUC(l.type, l.version) * this.data.repair.replaceShare * l.count;
      ships += l.count;
      hours = Math.max(hours, this.economy.data.buildHours[this.forces.types.def(l.type).id] * this.data.repair.replaceTimeShare);
    }
    return { cost: this.ucCost(uc), ships, hours };
  }

  replaceBlock(fleet: Fleet): string | null {
    if (fleet.transit) return 'In transit.';
    const s = this.yardFor(fleet);
    if (!s) return 'Replacements only at your own world or station.';
    if (!this.lostShips(fleet).length) return 'No losses to replace.';
    const q = this.replaceQuote(fleet)!;
    if (!q.ships) return 'No yard here builds the lost hulls.';
    if (!this.economy.canAfford(fleet.side, q.cost)) return this.economy.shortfall(fleet.side, q.cost);
    return null;
  }

  replace(fleet: Fleet): OrderResult {
    const block = this.replaceBlock(fleet);
    if (block) return { ok: false, reason: block };
    const s = this.yardFor(fleet)!;
    const q = this.replaceQuote(fleet)!;
    this.economy.draw(fleet.side, q.cost);
    const m = this.sides[fleet.side].lost.get(fleet.id)!;
    const items: [number, number, number][] = [];
    for (const l of this.lostShips(fleet)) {
      if (!this.yardHandles(s, l.type)) continue;
      items.push([l.type, l.version, l.count]);
      m.delete(key(l.type, l.version));
    }
    if (!m.size) this.sides[fleet.side].lost.delete(fleet.id);
    this.sides[fleet.side].deliveries.push({ side: fleet.side, fleet: fleet.id, name: fleet.name, node: s.node, sys: s.sys, items, due: this.now + q.hours });
    this.log(fleet.side, `${q.ships} replacement${q.ships === 1 ? '' : 's'} for ${fleet.name} ordered at ${s.name}: ready in ${Math.ceil(q.hours)} h.`, { node: s.node, sys: s.sys });
    return { ok: true };
  }

  rebuildQuote(side: FactionId, lostId: number, s: Settlement): { cost: Cost; hours: number; missing: string[] } {
    const lf = this.sides[side].lostFleets.find((x) => x.id === lostId);
    let uc = 0, hours = 0;
    const missing = new Set<string>();
    for (const [k, n] of lf?.ships ?? []) {
      const [type, version] = unkey(k);
      if (!this.yardHandles(s, type)) missing.add(this.forces.types.def(type).name);
      uc += this.shipUC(type, version) * this.data.repair.rebuildShare * n;
      hours = Math.max(hours, this.economy.data.buildHours[this.forces.types.def(type).id] * this.data.repair.replaceTimeShare);
    }
    return { cost: this.ucCost(uc), hours, missing: [...missing] };
  }

  rebuildBlock(side: FactionId, lostId: number, s: Settlement): string | null {
    if (s.side !== side) return 'Not your settlement.';
    if (!this.sides[side].lostFleets.some((x) => x.id === lostId)) return 'No such fleet.';
    const q = this.rebuildQuote(side, lostId, s);
    if (q.missing.length) return `No yard here for ${q.missing.join(', ').toLowerCase()}.`;
    if (!this.economy.canAfford(side, q.cost)) return this.economy.shortfall(side, q.cost);
    return null;
  }

  rebuild(side: FactionId, lostId: number, s: Settlement): OrderResult {
    const block = this.rebuildBlock(side, lostId, s);
    if (block) return { ok: false, reason: block };
    const sp = this.sides[side];
    const lf = sp.lostFleets.find((x) => x.id === lostId)!;
    const q = this.rebuildQuote(side, lostId, s);
    this.economy.draw(side, q.cost);
    sp.lostFleets.splice(sp.lostFleets.indexOf(lf), 1);
    sp.deliveries.push({ side, fleet: null, name: lf.name, node: s.node, sys: s.sys, items: [...lf.ships].map(([k, n]) => [...unkey(k), n] as [number, number, number]), due: this.now + q.hours });
    this.log(side, `${lf.name} is being rebuilt at ${s.name}: ready in ${Math.ceil(q.hours)} h.`, { node: s.node, sys: s.sys });
    return { ok: true };
  }

  private stepDeliveries(side: FactionId): void {
    const sp = this.sides[side];
    for (const d of sp.deliveries.slice()) {
      if (this.now < d.due) continue;
      sp.deliveries.splice(sp.deliveries.indexOf(d), 1);
      let f = d.fleet !== null ? this.forces.fleet(d.fleet) : undefined;
      if (!f || f.transit || f.at.node !== d.node || f.at.sys !== d.sys) f = this.forces.createFleet(side, d.fleet !== null ? `${d.name} Replacements` : d.name, { node: d.node, sys: d.sys });
      // Ships are built to the version in service at the yard now, never below what was lost.
      for (const [type, version, n] of d.items) this.forces.addUnits(f, type, n, Math.max(version, this.deliverVersion(side, type, { node: d.node, sys: d.sys })));
      this.log(side, `${d.fleet !== null ? 'Replacements join' : 'Rebuilt:'} ${f.name}.`, { node: d.node, sys: d.sys });
    }
  }

  /** Fleets that lost every ship are remembered so they can be rebuilt. */
  private sweepLostFleets(side: FactionId): void {
    const sp = this.sides[side];
    for (const [id, ships] of sp.lost) {
      if (this.forces.fleet(id)) continue;
      sp.lost.delete(id);
      const name = this.fleetNames.get(id) ?? `Fleet ${id}`;
      sp.lostFleets.push({ id, side, name, ships, lostAt: this.now });
      if (sp.lostFleets.length > this.data.repair.lostFleetMemory) sp.lostFleets.shift();
      this.log(side, `${name} is lost. It can be rebuilt at a shipyard for 90% of its cost.`);
    }
  }

  private fleetNames = new Map<number, string>();

  // ───────────────────────────── battles and fronts ─────────────────────────────

  private settleBattles(): void {
    const p = this.data.progression;
    for (const { battle: b } of this.forces.finished) {
      if (this.seenBattles.has(b.id)) continue;
      this.seenBattles.add(b.id);
      const o = b.outcome;
      const t = this.tallies.get(b.id);
      this.tallies.delete(b.id);
      if (!o || o.winner === null) continue;
      const sides = new Set([...b.fleets.values()].map((f) => f.side));
      const win = o.winner, lose = ENEMY[win];
      const enemyLosses = b.losses[lose] ?? 0;
      if (sides.has(win)) {
        this.addXp(win, Math.min(p.experience.victoryMax, p.experience.victory + p.experience.victoryPerEnemyLoss * enemyLosses));
        this.addReputation(win, Math.min(p.reputation.victoryMax, p.reputation.victory + p.reputation.victoryPerEnemyLoss * enemyLosses));
        if (t) {
          const capital = scaleOutput(t.cost[lose] * p.victoryCapitalShare, this.economy.length);
          const materials = scaleOutput(t.cost[lose] * p.salvage.materialsShare * this.economy.data.shipCosts.materialsPerUC, this.economy.length);
          const research = scaleOutput(t.spacecraft[lose] * p.salvage.researchSpacecraft + t.warship[lose] * p.salvage.researchWarship, this.economy.length);
          this.economy.credit(win, { capital, materials, research });
          this.log(win, `Victory payout: +${fmt(capital)} UC, salvage ${fmt(materials)} kt and ${research.toFixed(1)} research points. Experience and reputation rise.`, { node: b.node, sys: b.sys });
        }
      }
      if (sides.has(lose)) {
        this.addXp(lose, p.experience.defeat);
        this.addReputation(lose, p.reputation.defeat);
        if (t) {
          const capital = Math.min(this.economy.stocks[lose].capital, scaleCost(t.cost[lose] * p.defeatCapitalShare, this.economy.length));
          if (capital > 0) this.economy.stocks[lose].capital -= capital;
        }
        this.log(lose, `Defeat at ${this.forces.placeName({ node: b.node, sys: b.sys })} costs reputation${t ? ' and capital' : ''}.`, { node: b.node, sys: b.sys });
      }
    }
    if (this.seenBattles.size > 400) this.seenBattles = new Set([...this.seenBattles].slice(-200));
  }

  private watchFronts(): void {
    const p = this.data.progression;
    for (const f of this.economy.map.fronts) {
      const before = this.owners.get(f.id);
      if (before === f.owner) continue;
      this.owners.set(f.id, f.owner);
      if (f.owner === 'rajian' || f.owner === 'helian') {
        this.addReputation(f.owner, p.reputation.frontClaimed);
        this.addXp(f.owner, p.experience.frontClaimed);
      }
      if (before === 'rajian' || before === 'helian') this.addReputation(before, p.reputation.frontLost);
    }
  }

  // ───────────────────────────── time ─────────────────────────────

  advance(hours: number): void {
    const to = hours;
    if (to <= this.now) return;
    const dtH = to - this.now;
    this.now = to;
    const years = dtH / this.economy.hoursPerYear;
    for (const f of this.forces.fleets) this.fleetNames.set(f.id, f.name);
    this.settleBattles();
    this.watchFronts();
    for (const side of SIDES) {
      const sp = this.sides[side];
      const pr = this.data.progression;
      sp.influence += this.influenceRate(side) * years;
      this.addReputation(side, pr.reputation.laneKeyPerYear * this.laneKeys(side) * years);
      this.economy.credit(side, { research: scaleOutput(this.data.research.homeworldPerYear, this.economy.length) * years });
      const out = this.shipOutput(side);
      this.economy.credit(side, { research: out.research * years, energy: out.energy * years });
      if (out.leadTarget) {
        const v = (sp.progress.get(out.leadTarget) ?? 0) + out.lead * years;
        sp.progress.set(out.leadTarget, v);
        if (v >= this.cost(side, out.leadTarget)) this.complete(side, out.leadTarget, 'Research ships reverse-engineer');
      }
      this.stepStudies(side);
      this.stepRepairs(side, dtH);
      this.stepDeliveries(side);
      this.sweepLostFleets(side);
    }
    // The retrofit sphere is checked once a sol: it moves light-years per day, not per hour.
    const sol = this.economy.hoursPerCycle / 30;
    if (this.now - this.lastSol >= sol || dtH >= sol) {
      this.lastSol = this.now;
      for (const side of SIDES) this.applyRollouts(side);
    }
  }

  private log(side: FactionId, text: string, place?: Place): void {
    this.events.push({ hours: this.now, side, text, place });
    if (this.events.length > 200) this.events.splice(0, this.events.length - 200);
  }
}

function fmt(n: number): string {
  if (n >= 1e12) return `${(n / 1e12).toFixed(1)}T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return Math.round(n).toString();
}
