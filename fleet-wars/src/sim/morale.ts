/**
 * Morale and fleet commanders (spec: Morale; Fleet commanders; Military → Training; Factions →
 * signature rules). Milestone 7.
 *
 * Three levels feed each other: every world and station has its own morale, every fleet has its
 * own, and the empire's is built from them plus the battle record. Shocks move the empire at once.
 * Fleets carry crews with a grade and a named commander who is promoted, demoted, killed and
 * replaced. In battle a squad's edge combines its fleet's morale, crew grade, commander rank, the
 * Rajian command range and the Helian swarm link.
 */
import type { FactionId, MoraleData } from '../data/types';
import type { Economy, Settlement } from './economy';
import { SIDES } from './economy';
import type { Fleet, Forces, OrderResult, Place } from './forces';
import { ENEMY } from './forces';
import type { Frontier } from './frontier';
import type { Research } from './research';
import { createRng, type Rng } from './rng';
import { scaleCost } from './scaling';
import { dist } from './vec';

export interface Commander {
  name: string;
  rank: number;
  /** Wins (positive) or losses (negative) in a row. */
  streak: number;
  battles: number;
  wins: number;
}

export interface FleetState {
  morale: number;
  /** Crew-weighted grade, 0 green to 3 elite. */
  grade: number;
  /** null: the commander died and has not been replaced. */
  commander: Commander | null;
  /** Hours since the fleet last stood at its base. */
  away: number;
}

export interface MoraleEvent {
  hours: number;
  side: FactionId;
  text: string;
  place?: Place;
  alert?: boolean;
}

export interface EmpireBreakdown {
  worlds: number;
  fleets: number;
  battles: number;
  target: number;
}

export class Morale {
  readonly empire: Record<FactionId, number>;
  readonly fleets = new Map<number, FleetState>();
  /** Last battles, newest last: true for a win. */
  readonly record: Record<FactionId, boolean[]> = { rajian: [], helian: [] };
  readonly events: MoraleEvent[] = [];
  /** Set when a side's empire morale reaches zero: the war is lost (the campaign ends it in milestone 10). */
  readonly collapsed: Record<FactionId, boolean> = { rajian: false, helian: false };
  now = 0;
  private rng: Rng;
  private seenBattles = new Set<number>();
  /** Ships lost per battle and fleet. */
  private battleLosses = new Map<number, Map<number, number>>();
  private holders = new Map<number, FactionId>();
  private settlementInfo = new Map<number, { name: string; major: boolean; place: Place }>();
  private owners = new Map<string, string>();
  private solAt = 0;

  constructor(
    readonly economy: Economy,
    readonly forces: Forces,
    readonly frontier: Frontier | null,
    readonly research: Research | null,
    readonly data: MoraleData,
  ) {
    this.now = economy.now;
    this.solAt = this.now;
    this.rng = createRng(`${economy.map.seed}:commanders`);
    this.empire = { rajian: data.empire.start, helian: data.empire.start };
    for (const f of forces.fleets) this.fleets.set(f.id, this.fresh(f.side, data.crews.startGrade));
    for (const s of economy.settlements) this.remember(s);
    for (const f of economy.map.fronts) this.owners.set(f.id, f.owner);
    const prevLoss = forces.onLoss;
    forces.onLoss = (side, fleetId, type, version) => {
      prevLoss(side, fleetId, type, version);
      const f = forces.fleet(fleetId);
      if (f && f.battle !== null) {
        let m = this.battleLosses.get(f.battle);
        if (!m) this.battleLosses.set(f.battle, (m = new Map()));
        m.set(fleetId, (m.get(fleetId) ?? 0) + 1);
      }
    };
    forces.onAddUnits = (fleet, _type, n) => this.crewJoin(fleet, n);
    // Fleets that join pool their crews and morale; the receiving fleet's commander keeps command (milestone 8).
    forces.onMerge = (into, from) => {
      const a = this.state(into), b = this.state(from);
      const na = forces.size(into), nb = forces.size(from);
      const w = na + nb || 1;
      a.morale = (a.morale * na + b.morale * nb) / w;
      a.grade = (a.grade * na + b.grade * nb) / w;
      a.away = Math.max(a.away, b.away);
      if (!a.commander) a.commander = b.commander;
      this.fleets.delete(from.id);
    };
    // A detached group keeps its crews and morale and gets a commander of its own.
    forces.onDetach = (from, to) => {
      const a = this.state(from);
      this.fleets.set(to.id, { morale: a.morale, grade: a.grade, commander: this.newCommander(to.side), away: a.away });
    };
    forces.squadEdge = (fleet, type) => this.edge(fleet, type);
    forces.commsSources = (side) => this.relays(side);
    forces.commsUnlimited = (side) => !!research && data.signature.unlimitedTech.some((id) => research.sides[side].done.has(id));
  }

  // ───────────────────────────── fleets ─────────────────────────────

  private fresh(side: FactionId, grade: number): FleetState {
    return { morale: this.data.fleet.start, grade, commander: this.newCommander(side), away: 0 };
  }

  newCommander(side: FactionId): Commander {
    const n = this.data.commanders.names[side];
    return { name: `${this.rng.pick(n.given)} ${this.rng.pick(n.family)}`, rank: 0, streak: 0, battles: 0, wins: 0 };
  }

  state(fleet: Fleet | number): FleetState {
    const id = typeof fleet === 'number' ? fleet : fleet.id;
    let st = this.fleets.get(id);
    if (!st) {
      const f = this.forces.fleet(id);
      st = this.fresh(f?.side ?? 'rajian', this.data.crews.newGrade);
      this.fleets.set(id, st);
    }
    return st;
  }

  /** New ships bring their crews: trained where the world has a fleet academy, green otherwise. */
  private crewJoin(fleet: Fleet, n: number): void {
    const known = this.fleets.has(fleet.id);
    const st = this.state(fleet);
    const s = fleet.transit ? undefined : this.economy.settlementAt(fleet.at.node, fleet.at.sys);
    const grade = s && s.side === fleet.side && s.buildings.includes('fleet_academy') ? this.data.crews.academyGrade : this.data.crews.newGrade;
    const before = Math.max(0, this.forces.size(fleet) - n);
    if (!known || before === 0) st.grade = grade;
    else st.grade = (st.grade * before + grade * n) / (before + n);
  }

  gradeName(grade: number): string {
    const g = this.data.crews.grades;
    return g[Math.max(0, Math.min(g.length - 1, Math.floor(grade + 1e-9)))];
  }

  rankName(c: Commander | null): string {
    return c ? this.data.commanders.ranks[c.rank] : 'No commander';
  }

  /** Combat multiplier from morale: 0.6 + 0.6 × morale, so two-thirds morale fights at par. */
  moraleFactor(morale: number): number {
    return this.data.fleet.combatBase + this.data.fleet.combatPerMorale * morale;
  }

  /** Is this fleet inside its command range (Rajian signature rule)? */
  inComms(fleet: Fleet): boolean {
    return this.forces.comms(fleet).linked;
  }

  /** Does a Helian fleet hold a command ship for its strike craft's swarm link? */
  linked(fleet: Fleet): boolean {
    return fleet.counts.some((n, t) => n > 0 && this.forces.types.def(t).category === 'warship');
  }

  edge(fleetId: number, type: number): { attack: number; defense: number; speed: number } {
    const f = this.forces.fleet(fleetId);
    if (!f) return { attack: 1, defense: 1, speed: 1 };
    const st = this.state(f);
    const d = this.data;
    const m = this.moraleFactor(st.morale);
    const grade = 1 + d.crews.gradeEdge * st.grade;
    const cmd = st.commander ? 1 + d.commanders.rankEdge * st.commander.rank : d.commanders.leaderlessEdge;
    let attack = m * grade * cmd, defense = m * grade * cmd, speed = 1;
    if (f.side === 'rajian' && !this.inComms(f)) {
      attack *= d.signature.outOfCommsAttack;
      defense *= d.signature.outOfCommsDefense;
    }
    if (f.side === 'helian' && this.forces.types.def(type).carriable && this.linked(f)) {
      attack *= d.signature.linkAttack;
      speed *= d.signature.linkSpeed;
    }
    return { attack, defense, speed };
  }

  /** Communication lines are relays; quantum-locked nodes reach farther. */
  private relays(side: FactionId): { pos: [number, number, number]; radius: number; name: string }[] {
    const out: { pos: [number, number, number]; radius: number; name: string }[] = [];
    const sig = this.data.signature;
    for (const s of this.economy.of(side)) {
      const pos = this.forces.placePos({ node: s.node, sys: s.sys }) as [number, number, number];
      if (s.buildings.includes(sig.relayBuilding)) out.push({ pos, radius: this.forces.balance.comms.rangeLy, name: `${s.name} relay` });
      if (s.buildings.includes(sig.quantumNode)) out.push({ pos, radius: sig.quantumNodeLy, name: `${s.name} quantum node` });
    }
    return out;
  }

  /** A fleet's base: the nearest held world or station with a shipyard, supply depot or forward depot. */
  baseOf(fleet: Fleet): { s: Settlement; d: number } | null {
    const p = this.forces.positionOf(fleet);
    let best: { s: Settlement; d: number } | null = null;
    for (const s of this.economy.of(fleet.side)) {
      if (!s.buildings.some((b) => this.data.fleet.baseBuildings.includes(b))) continue;
      const d = dist(p, this.forces.placePos({ node: s.node, sys: s.sys }));
      if (!best || d < best.d) best = { s, d };
    }
    return best;
  }

  /** Morale change per year for a fleet where it stands now (losses and victories come separately). */
  fleetDrift(fleet: Fleet): number {
    const st = this.state(fleet);
    const d = this.data.fleet;
    const base = this.baseOf(fleet);
    const atBase = !!base && !fleet.transit && fleet.at.node === base.s.node && fleet.at.sys === base.s.sys;
    let rate: number;
    if (atBase) rate = d.atBasePerYear;
    else if (base && base.d <= d.homeRangeLy) rate = d.recoverPerYear;
    else {
      const over = base ? base.d - d.homeRangeLy : 2 * d.homeRangeLy;
      const years = st.away / this.economy.hoursPerYear;
      rate = -(d.awayPerYear + (d.awayPerYearPer1000Ly * over) / 1000) * (1 + d.awayYearsFactor * years);
    }
    if (!fleet.transit && this.economy.map.fronts.some((f) => f.id === fleet.at.node) && !this.economy.supplied(fleet.side).has(fleet.at.node)) rate -= d.cutOffPerYear;
    if (!st.commander) rate -= d.leaderlessPerYear;
    return rate < 0 ? rate * this.lossSlow(st) : rate;
  }

  /** Each commander rank slows morale loss. */
  private lossSlow(st: FleetState): number {
    return Math.max(0.2, 1 - this.data.commanders.lossSlowPerRank * (st.commander?.rank ?? 0));
  }

  replaceCost(side: FactionId): { capital: number; influence: number } {
    const c = this.data.commanders;
    const academy = this.economy.of(side).some((s) => s.buildings.includes('fleet_academy'));
    const k = academy ? c.academyDiscount : 1;
    return { capital: scaleCost(c.replaceCapitalUC, this.economy.length) * k, influence: c.replaceInfluence * k };
  }

  replaceBlock(fleet: Fleet): string | null {
    const st = this.state(fleet);
    if (st.commander) return 'This fleet has a commander.';
    const c = this.replaceCost(fleet.side);
    if (this.economy.stocks[fleet.side].capital < c.capital) return `Needs ${Math.round(c.capital / 1e9)}B UC.`;
    if (this.research && this.research.sides[fleet.side].influence < c.influence) return `Needs ${c.influence} influence.`;
    return null;
  }

  replaceCommander(fleet: Fleet): OrderResult {
    const block = this.replaceBlock(fleet);
    if (block) return { ok: false, reason: block };
    const c = this.replaceCost(fleet.side);
    this.economy.stocks[fleet.side].capital -= c.capital;
    if (this.research) this.research.sides[fleet.side].influence -= c.influence;
    const st = this.state(fleet);
    st.commander = this.newCommander(fleet.side);
    this.log(fleet.side, `${st.commander.name} takes command of ${fleet.name} as ${this.rankName(st.commander)}.`);
    return { ok: true };
  }

  // ───────────────────────────── battles ─────────────────────────────

  private settleBattles(): void {
    const d = this.data;
    for (const { battle: b } of this.forces.finished) {
      if (this.seenBattles.has(b.id)) continue;
      this.seenBattles.add(b.id);
      const losses = this.battleLosses.get(b.id) ?? new Map<number, number>();
      this.battleLosses.delete(b.id);
      const o = b.outcome;
      const sides = new Set([...b.fleets.values()].map((f) => f.side));
      if (o && o.winner) {
        for (const s of sides) {
          this.record[s].push(s === o.winner);
          if (this.record[s].length > d.empire.battleMemory) this.record[s].shift();
        }
      }
      for (const bf of b.fleets.values()) {
        const st = this.state(bf.id);
        const fleet = this.forces.fleet(bf.id);
        const lost = losses.get(bf.id) ?? 0;
        const now = fleet ? this.forces.size(fleet) : 0;
        const start = lost + now;
        const share = start > 0 ? lost / start : 0;
        const won = !!o?.winner && o.winner === bf.side;
        const lostBattle = !!o?.winner && o.winner !== bf.side;
        st.morale -= d.fleet.lossShare * share * this.lossSlow(st);
        if (won) st.morale += d.fleet.victory;
        if (lostBattle) st.morale -= d.fleet.defeat * this.lossSlow(st);
        st.morale = clamp(st.morale);
        if (now > 0) st.grade = Math.min(d.crews.grades.length - 1, st.grade + d.crews.gradePerBattle * (won ? 2 : 1));
        const c = st.commander;
        if (!c) continue;
        const name = fleet?.name ?? 'the fleet';
        if (share > d.commanders.deathLossShare) {
          st.commander = null;
          this.log(bf.side, `${this.rankName(c)} ${c.name} dies with ${Math.round(share * 100)}% of ${name}. A new commander must be appointed.`, { node: b.node, sys: b.sys }, true);
          continue;
        }
        if (!o?.winner) continue;
        c.battles++;
        if (won) {
          c.wins++;
          c.streak = c.streak > 0 ? c.streak + 1 : 1;
          if (c.streak >= d.commanders.winsToPromote && c.rank < d.commanders.ranks.length - 1) {
            c.rank++;
            c.streak = 0;
            this.log(bf.side, `${c.name} of ${name} is promoted to ${this.rankName(c)}.`, { node: b.node, sys: b.sys });
          }
        } else if (lostBattle) {
          c.streak = c.streak < 0 ? c.streak - 1 : -1;
          if (c.streak <= -d.commanders.lossesToDemote && c.rank > 0) {
            c.rank--;
            c.streak = 0;
            this.log(bf.side, `${c.name} of ${name} is demoted to ${this.rankName(c)}.`, { node: b.node, sys: b.sys });
          }
        }
      }
    }
    if (this.seenBattles.size > 400) this.seenBattles = new Set([...this.seenBattles].slice(-200));
  }

  // ───────────────────────────── worlds ─────────────────────────────

  /** The morale a world drifts toward: what it contributes to the empire's growth and development. */
  worldTarget(s: Settlement): number {
    const w = this.data.world;
    const supplied = this.economy.isSupplied(s);
    const built = this.economy.slots(s) > 0 ? Math.min(1, s.buildings.length / this.economy.slots(s)) : 0;
    const growing = supplied && s.morale >= this.economy.data.population.moraleNeeded;
    return Math.min(1, w.base + w.builtShare * built + (supplied ? w.supplied : 0) + (growing ? w.growing : 0));
  }

  /** War in and around a world: sols of space battle in its system and front, ground battles on it. */
  private warToll(s: Settlement, sols: number): number {
    const w = this.data.world;
    let toll = 0;
    for (const b of this.forces.battles) {
      if (b.outcome || b.node !== s.node) continue;
      toll += (b.sys === s.sys ? w.battleInSystemPerSol : w.battleInFrontPerSol) * sols;
    }
    for (const g of this.frontier?.battles ?? []) if (!g.outcome && g.node === s.node && g.sys === s.sys && g.body === s.body) toll += w.groundOnWorldPerSol * sols;
    return toll;
  }

  // ───────────────────────────── the empire ─────────────────────────────

  /** Spec (proposed make-up): 55% worlds and stations by population, 25% fleets by size, 20% the last 20 battles. */
  breakdown(side: FactionId): EmpireBreakdown {
    const e = this.data.empire;
    let pw = 0, w = 0;
    for (const s of this.economy.of(side)) {
      pw += s.population;
      w += s.population * s.morale;
    }
    const worlds = pw > 0 ? w / pw : e.noBattles;
    let fs = 0, fm = 0;
    for (const f of this.forces.fleets) {
      if (f.side !== side) continue;
      const n = this.forces.size(f);
      fs += n;
      fm += n * this.state(f).morale;
    }
    const fleets = fs > 0 ? fm / fs : worlds;
    const rec = this.record[side];
    const battles = rec.length ? rec.filter(Boolean).length / rec.length : e.noBattles;
    return { worlds, fleets, battles, target: e.worldsWeight * worlds + e.fleetsWeight * fleets + e.battlesWeight * battles };
  }

  /** The lowest empire morale may fall (milestone 10: 20% before Phase 3, when neither side can reach the other's home). */
  floor: (side: FactionId) => number = () => 0;

  shock(side: FactionId, amount: number, text: string, place?: Place): void {
    this.empire[side] = Math.max(this.floor(side), clamp(this.empire[side] + amount));
    this.log(side, `${text} Empire morale ${amount >= 0 ? '+' : ''}${Math.round(amount * 100)} → ${Math.round(this.empire[side] * 100)}%.`, place, amount <= this.data.shocks.majorLost);
  }

  private isMajor(s: Settlement): boolean {
    const need = this.economy.data.worldClasses.list.findIndex((c) => c.id === this.data.shocks.majorMinClass);
    if (s.prime) return true;
    if (s.kind === 'world' && s.level >= need) return true;
    if (s.site === 'resource') return true;
    return s.buildings.includes('trade_line_port');
  }

  private remember(s: Settlement): void {
    this.holders.set(s.id, s.side);
    this.settlementInfo.set(s.id, { name: s.name, major: this.isMajor(s), place: { node: s.node, sys: s.sys } });
  }

  private watchHoldings(): void {
    const sh = this.data.shocks;
    const seen = new Set<number>();
    for (const s of this.economy.settlements) {
      seen.add(s.id);
      const before = this.holders.get(s.id);
      const major = this.isMajor(s);
      if (before === undefined) this.shock(s.side, sh.expansion, `${s.name} is a successful expansion.`, { node: s.node, sys: s.sys });
      else if (before !== s.side) {
        if (major || this.settlementInfo.get(s.id)?.major) {
          this.shock(s.side, sh.majorTaken, `${s.name} is taken.`, { node: s.node, sys: s.sys });
          this.shock(before, sh.majorLost, `${s.name} is lost to the enemy.`, { node: s.node, sys: s.sys });
        }
      }
      this.remember(s);
    }
    for (const [id, side] of this.holders) {
      if (seen.has(id)) continue;
      const info = this.settlementInfo.get(id);
      if (info?.major) this.shock(side, sh.majorLost, `${info.name} is lost.`, info.place);
      this.holders.delete(id);
      this.settlementInfo.delete(id);
    }
    for (const f of this.economy.map.fronts) {
      const before = this.owners.get(f.id);
      if (before === f.owner) continue;
      this.owners.set(f.id, f.owner);
      const stronghold = f.key || f.type === 'fortress';
      if (!stronghold) continue;
      const what = f.key ? 'lane key' : 'fortress';
      if (before === 'rajian' || before === 'helian') this.shock(before, sh.strongholdLost, `The ${what} ${f.name} is lost.`, { node: f.id, sys: 0 });
      if (f.owner === 'rajian' || f.owner === 'helian') this.shock(f.owner, sh.strongholdTaken, `The ${what} ${f.name} is taken.`, { node: f.id, sys: 0 });
    }
  }

  // ───────────────────────────── time ─────────────────────────────

  advance(hours: number): void {
    if (hours <= this.now) return;
    const dtH = hours - this.now;
    this.now = hours;
    const years = dtH / this.economy.hoursPerYear;
    const e = this.data.empire;
    this.settleBattles();
    this.watchHoldings();
    const sol = this.economy.hoursPerCycle / 30;
    const solsNow = Math.floor(this.now / sol) - Math.floor(this.solAt / sol);
    const sols = solsNow > 0 ? solsNow : 0;
    if (sols) this.solAt = this.now;
    for (const side of SIDES) {
      const emp = this.empire[side];
      // Worlds and stations.
      for (const s of this.economy.of(side)) {
        const t = this.worldTarget(s);
        if (s.morale < t) s.morale = Math.min(t, s.morale + (t - s.morale) * Math.min(1, this.data.world.risePerYear * years));
        if (sols) s.morale = Math.max(this.data.world.floor, s.morale - this.warToll(s, sols));
        s.morale = this.link(s.morale, emp, years);
      }
      // Fleets.
      for (const f of this.forces.fleets) {
        if (f.side !== side) continue;
        const st = this.state(f);
        const base = this.baseOf(f);
        const atBase = !!base && !f.transit && f.at.node === base.s.node && f.at.sys === base.s.sys;
        st.away = atBase ? 0 : st.away + dtH;
        const drift = this.fleetDrift(f) * years;
        // Rest and home range recover morale up to restCap; only victories lift it higher.
        st.morale = drift > 0 ? Math.max(st.morale, Math.min(this.data.fleet.restCap, st.morale + drift)) : clamp(st.morale + drift);
        st.morale = this.link(st.morale, emp, years);
      }
      // The empire drifts toward what its parts say.
      const b = this.breakdown(side);
      this.empire[side] = clamp(emp + (b.target - emp) * Math.min(1, e.driftPerYear * years));
      if (this.economy.stocks[side].capital <= 0) this.empire[side] = clamp(this.empire[side] - e.brokeCapitalPerYear * years);
      this.empire[side] = Math.max(this.floor(side), this.empire[side]);
      if (this.empire[side] <= 0 && !this.collapsed[side]) {
        this.collapsed[side] = true;
        this.log(side, `Empire morale has collapsed: no one supports the war. The war is lost.`, undefined, true);
      }
    }
    for (const id of [...this.fleets.keys()]) if (!this.forces.fleet(id)) this.fleets.delete(id);
  }

  /** Spec: above 85% the empire lifts everything to at least 60% at once; below it pulls them gradually. */
  link(m: number, empire: number, years: number): number {
    const e = this.data.empire;
    if (empire > e.liftAbove) return Math.max(m, e.liftTo);
    return clamp(m + (empire - m) * Math.min(1, e.pullPerYear * years));
  }

  private log(side: FactionId, text: string, place?: Place, alert = false): void {
    this.events.push({ hours: this.now, side, text, place, alert });
    if (this.events.length > 200) this.events.splice(0, this.events.length - 200);
  }

  /** Opposite side, for reports. */
  enemyOf(side: FactionId): FactionId {
    return ENEMY[side];
  }
}

function clamp(x: number): number {
  return Math.max(0, Math.min(1, x));
}
