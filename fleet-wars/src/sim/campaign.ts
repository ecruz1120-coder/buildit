/**
 * The campaign (spec: Campaign; Progression → story gates; Fog of war → the enemy homeworld;
 * Victory and defeat; milestone 10).
 *
 *  - Pre-war, then the phases and their acts. Phase 1 begins at first contact: when the two sides'
 *    forces meet, no sooner than 20 years in, or by the loss of the Valor in 2248. An act ends at its
 *    last year, or earlier when its objectives are done and the player advances. The act sets the
 *    tech tier for both sides and the story year hull dates and story gates go by.
 *  - Objectives (3 to 5 an act) pay experience and reputation, for either side.
 *  - Anchor battles fire at their year at their front, with forces of their own.
 *  - No early knockout: before Phase 3 no homeworld can be attacked and empire morale stays at 20%
 *    or more.
 *  - Fleet caps: the phase's fleet ceiling, opened by rank, limits ships ordered and fleets joined.
 *  - The homeworld-intel meter, filled by won battles; the enemy homeworld appears when it is full
 *    and Phase 3 has begun.
 *  - Victory from Phase 3 by the homeworld, by morale or by the theater; otherwise the Kundalian
 *    ending in 2930, graded.
 *
 * Every number is in data/acts.json.
 */
import type { ActDef, ActsData, AnchorDef, FactionId, ObjectiveDef } from '../data/types';
import type { Economy } from './economy';
import { SIDES } from './economy';
import { HOME_OF } from './fog';
import { ENEMY, type Fleet, type Forces, type Place } from './forces';
import type { Frontier } from './frontier';
import type { Morale } from './morale';
import type { Research } from './research';
import { dist } from './vec';

export interface AnchorState {
  def: AnchorDef;
  fired: boolean;
  firedAt: number | null;
  place: Place | null;
  battle: number | null;
  /** undefined while it is pending or being fought; null for a stalemate. */
  winner: FactionId | null | undefined;
}

export type OutcomeKind = 'homeworld' | 'morale' | 'theater' | 'treaty';
export type TreatyGrade = 'terms' | 'equal' | 'forced';

export interface Outcome {
  /** null: an equal peace. */
  winner: FactionId | null;
  kind: OutcomeKind;
  hours: number;
  year: number;
  /** The treaty's grade, from each side's point of view. */
  grade?: Record<FactionId, TreatyGrade>;
  text: string;
}

export interface CampaignEvent {
  hours: number;
  side: FactionId;
  text: string;
  place?: Place;
  alert?: boolean;
  battle?: number;
}

export class Campaign {
  actIndex = 0;
  now: number;
  /** The hour of first contact, once it has come. */
  contactAt: number | null = null;
  /** The two sides' forces have met (contact waits for the earliest year). */
  met = false;
  contactPlace: Place | null = null;
  readonly intel: Record<FactionId, number> = { rajian: 0, helian: 0 };
  readonly victories: Record<FactionId, number> = { rajian: 0, helian: 0 };
  readonly located: Record<FactionId, boolean> = { rajian: false, helian: false };
  /** Objectives done: `${act}:${index}` → the sides that have done it. */
  readonly done = new Map<string, Set<FactionId>>();
  readonly anchors = new Map<string, AnchorState>();
  /** Since when each side has held the enemy homeworld with no battle in its system. */
  readonly holdSince: Record<FactionId, number | null> = { rajian: null, helian: null };
  outcome: Outcome | null = null;
  readonly events: CampaignEvent[] = [];
  /** Called once when the war ends. */
  onOutcome: (o: Outcome) => void = () => {};
  private seen = new Set<number>();
  private lastCheck = -Infinity;
  private readonly startNodes: Record<FactionId, number>;
  private readonly keyFronts: string[];

  constructor(
    readonly economy: Economy,
    readonly forces: Forces,
    readonly research: Research,
    readonly morale: Morale | null,
    readonly frontier: Frontier | null,
    readonly data: ActsData,
    readonly player: FactionId,
  ) {
    this.now = forces.now;
    for (const a of data.anchors.list) this.anchors.set(a.id, { def: a, fired: false, firedAt: null, place: null, battle: null, winner: undefined });
    this.startNodes = { rajian: research.tree('rajian').filter((n) => n.start).length, helian: research.tree('helian').filter((n) => n.start).length };
    this.keyFronts = forces.map.fronts.filter((f) => f.key && f.lane).map((f) => f.id);
    for (const b of forces.finished) this.seen.add(b.battle.id);
    const fog = forces.fog;
    fog.intel = fog.intel ?? { rajian: new Set(), helian: new Set() };
    research.gateOpened = (gate) => this.data.acts.slice(0, this.actIndex + 1).some((a) => a.opens?.includes(gate));
    forces.mayEnter = (side, node) =>
      node === HOME_OF[ENEMY[side]] && this.phase < data.noKnockout.untilPhase ? 'No homeworld can be attacked before Phase 3: neither side can yet reach the other’s home.' : null;
    forces.homeKnown = (side) => this.located[side];
    if (morale) morale.floor = () => (this.phase < data.noKnockout.untilPhase ? data.noKnockout.moraleFloor : 0);
    economy.shipRoom = (side, unit) => this.room(side, this.forces.types.def(this.forces.types.idx(unit)).category);
    forces.mergeCap = (into, from) => this.mergeCap(into, from);
    forces.newFleetBlock = (side) => {
      const c = this.research.ceiling(side);
      return this.forces.fleets.filter((f) => f.side === side).length >= c.fleets ? `Fleet ceiling: at most ${c.fleets} fleets at your rank and phase.` : null;
    };
    research.ceilingStep = () => {
      const same = this.data.acts.filter((a) => a.phase === this.act.phase);
      return (same.indexOf(this.act) + 1) / same.length;
    };
    this.apply();
  }

  get act(): ActDef {
    return this.data.acts[this.actIndex];
  }
  get phase(): number {
    return this.act.phase;
  }
  year(): number {
    return this.economy.year();
  }
  storyYear(): number {
    return this.economy.storyYear();
  }

  /** Jump straight to an act, with no events (tests and the debug panel). */
  goTo(id: string): void {
    const i = this.data.acts.findIndex((a) => a.id === id);
    if (i < 0) return;
    this.actIndex = i;
    if (this.contactAt === null && !this.act.untilContact) this.contactAt = this.now;
    this.apply();
  }

  /** The act sets the tech tier and the story year for both sides. */
  private apply(): void {
    this.economy.story = { phase: this.act.phase, year: this.act.start };
    this.forces.phase = Math.max(1, this.act.phase);
  }

  // ───────────────────────────── fleet caps ─────────────────────────────

  /** Ships of a kind a side may still order: the ceiling (fleets × ships per fleet) less what it has and has ordered. */
  room(side: FactionId, cat: 'warship' | 'spacecraft'): number {
    return Math.max(0, this.research.room(side)[cat]);
  }

  private mix(f: Fleet): { warship: number; spacecraft: number } {
    const out = { warship: 0, spacecraft: 0 };
    f.counts.forEach((n, t) => n && (out[this.forces.types.def(t).category] += n));
    return out;
  }

  /** Two fleets may join only within the ceiling's ships per fleet. */
  mergeCap(into: Fleet, from: Fleet): string | null {
    const c = this.research.ceiling(into.side);
    const a = this.mix(into), b = this.mix(from);
    const over = c.anyKind ? a.warship + b.warship + a.spacecraft + b.spacecraft > c.warships : a.warship + b.warship > c.warships || a.spacecraft + b.spacecraft > c.spacecraft;
    if (!over) return null;
    return c.anyKind
      ? `Fleet ceiling: a fleet may hold ${c.warships} ships at your rank and phase.`
      : `Fleet ceiling: a fleet may hold ${c.warships.toLocaleString('en-US')} warships and ${c.spacecraft.toLocaleString('en-US')} spacecraft at your rank and phase.`;
  }

  // ───────────────────────────── acts ─────────────────────────────

  /** Objectives of the current act, with progress for a side. */
  objectives(side: FactionId = this.player): { def: ObjectiveDef; have: number; need: number; done: boolean }[] {
    return this.act.objectives.map((def, i) => {
      const p = this.progress(side, def);
      return { def, ...p, done: this.done.get(`${this.act.id}:${i}`)?.has(side) ?? false };
    });
  }

  progress(side: FactionId, o: ObjectiveDef): { have: number; need: number } {
    const n = o.n ?? 1;
    const fronts = this.forces.map.fronts;
    switch (o.kind) {
      case 'explore':
        return { have: fronts.filter((f) => this.forces.fogState(side, f.id) !== 'unknown').length, need: n };
      case 'settle':
        return { have: this.economy.of(side).length, need: n };
      case 'fronts':
        return { have: fronts.filter((f) => f.owner === side).length, need: n };
      case 'research':
        return { have: this.research.sides[side].done.size - this.startNodes[side], need: n };
      case 'ships':
        return { have: this.forces.fleets.filter((f) => f.side === side).reduce((a, f) => a + this.forces.size(f), 0), need: n };
      case 'victories':
        return { have: this.victories[side], need: n };
      case 'keys':
        return { have: fronts.filter((f) => f.key && f.owner === side).length, need: n };
      case 'anchor': {
        const a = this.anchors.get(o.anchor!);
        return { have: a && a.fired && a.winner !== undefined ? 1 : 0, need: 1 };
      }
      case 'intel':
        return { have: this.intel[side], need: n };
      case 'rank':
        return { have: this.research.rank(side), need: n };
      case 'morale':
        return { have: this.morale ? this.morale.empire[side] : 0, need: n };
    }
  }

  private checkObjectives(): void {
    const r = this.data.objectiveReward;
    this.act.objectives.forEach((o, i) => {
      const key = `${this.act.id}:${i}`;
      let set = this.done.get(key);
      if (!set) this.done.set(key, (set = new Set()));
      for (const side of SIDES) {
        if (set.has(side)) continue;
        const p = this.progress(side, o);
        if (p.have < p.need) continue;
        set.add(side);
        this.research.addXp(side, r.experience);
        this.research.addReputation(side, r.reputation);
        this.log(side, `Objective done: ${o.text}. Experience and reputation rise.`);
      }
    });
  }

  /** The player may advance once every objective of the act is done (not out of the pre-war: contact ends that). */
  advanceBlock(): string | null {
    if (this.outcome) return 'The war is over.';
    if (this.act.untilContact) return 'The pre-war ends at first contact.';
    if (this.actIndex >= this.data.acts.length - 1) return 'This is the last act.';
    const left = this.objectives(this.player).filter((o) => !o.done).length;
    if (left) return `${left} objective${left === 1 ? '' : 's'} still to do.`;
    return null;
  }

  advanceAct(): boolean {
    if (this.advanceBlock()) return false;
    this.nextAct('player');
    return true;
  }

  private nextAct(why: 'player' | 'time' | 'contact'): void {
    this.actIndex++;
    this.apply();
    const a = this.act;
    const text = `${a.tag}: ${a.name} begins${why === 'player' ? ' (advanced by command)' : ''}. ${this.phaseChange(a)}`;
    for (const side of SIDES) this.log(side, text.trim());
  }

  private phaseChange(a: ActDef): string {
    const prev = this.data.acts[this.actIndex - 1];
    if (!prev || prev.phase === a.phase) return '';
    return `Phase ${a.phase} opens: new technologies, hulls and a larger fleet ceiling.`;
  }

  // ───────────────────────────── first contact ─────────────────────────────

  /** Have the two sides' forces met: a battle between them, or one side's sensors on the other's fleets? */
  private meet(): Place | null {
    for (const b of this.forces.battles) {
      if ([...b.fleets.keys()].some((id) => this.forces.exercises.has(id))) continue;
      const sides = new Set([...b.fleets.values()].map((f) => f.side));
      if (sides.size === 2) return { node: b.node, sys: b.sys };
    }
    for (const side of SIDES) {
      const src = [...this.forces.sensorSources(side), ...this.economy.sensorSources(side)];
      const seen = this.forces.fleets.find((f) => f.side !== side && !f.exercise && this.forces.size(f) > 0 && !f.transit && this.forces.canSee(side, f, src));
      if (seen) return { ...seen.at };
    }
    return null;
  }

  private checkContact(): void {
    if (this.contactAt !== null) return;
    if (!this.met) {
      const p = this.meet();
      if (p) {
        this.met = true;
        this.contactPlace = this.forces.map.fronts.some((f) => f.id === p.node) ? p : null;
      }
    }
    const fc = this.data.firstContact;
    const y = this.year();
    const early = y < this.data.startYear + fc.earliestYearsIn;
    if (this.met && !early) this.firstContact(false);
    else if (y >= fc.forcedYear) this.firstContact(true);
  }

  firstContact(forced: boolean): void {
    if (this.contactAt !== null) return;
    this.contactAt = this.now;
    if (forced) this.contactPlace = null;
    for (const side of SIDES) this.log(side, forced ? 'First contact: the loss of the Valor forces the war.' : 'First contact: our forces have met the enemy.', undefined, true);
    while (this.act.untilContact) this.nextAct('contact');
    for (const a of this.anchors.values()) if (a.def.year === 'contact') this.fire(a);
  }

  // ───────────────────────────── anchor battles ─────────────────────────────

  /** Where an anchor battle is fought. */
  anchorPlace(def: AnchorDef): Place {
    const fronts = this.forces.map.fronts;
    const primary = (node: string): Place => {
      const f = fronts.find((x) => x.id === node);
      return { node, sys: f ? Math.max(0, f.systems.findIndex((s) => s.primary)) : 0 };
    };
    if (def.front === 'rajia' || def.front === 'helio') return { node: def.front, sys: 0 };
    if (def.front === 'rift') {
      const r = this.forces.map.rift.pos;
      const near = fronts.slice().sort((a, b) => dist(a.pos, r) - dist(b.pos, r))[0];
      return primary(near.id);
    }
    if (def.front === 'contact') {
      if (this.contactPlace) return { ...this.contactPlace };
      const lane = this.forces.map.lanes.find((l) => l.id === 'hollow') ?? this.forces.map.lanes[0];
      return primary(lane.order[lane.midKeySlot - 1]);
    }
    return primary(def.front);
  }

  private dueAnchors(): void {
    const y = this.storyYear();
    for (const a of this.anchors.values()) if (!a.fired && a.def.year !== 'contact' && y >= a.def.year) this.fire(a);
  }

  /** Both sides' forces appear at the anchor's front and the attacker falls on the defender. */
  fire(a: AnchorState): void {
    if (a.fired) return;
    a.fired = true;
    a.firedAt = this.now;
    const place = this.anchorPlace(a.def);
    a.place = place;
    const spawn = (side: FactionId) =>
      a.def.forces[side].map((spec) => {
        const f = this.forces.createFleet(side, spec.name, place);
        for (const [id, n] of Object.entries(spec.units)) {
          const t = this.forces.types.idx(id);
          this.forces.addUnits(f, t, n, Math.max(1, this.research.currentVersion(side, t)));
        }
        return f;
      });
    const def = ENEMY[a.def.attacker];
    const held = spawn(def);
    for (const f of held) this.forces.setStance(f, 'defensive');
    const att = spawn(a.def.attacker);
    for (const f of att) this.forces.setStance(f, 'aggressive');
    this.forces.engage(att[0]);
    a.battle = att[0].battle ?? held[0].battle ?? null;
    const where = this.forces.placeName(place);
    for (const side of SIDES) this.events.push({ hours: this.now, side, text: `Anchor battle: ${a.def.name}${a.def.name.includes(this.forces.nodeName(place.node)) ? '' : ` at ${where}`}.`, place: { ...place }, alert: true, ...(a.battle !== null ? { battle: a.battle } : {}) });
    if (a.def.kundal) {
      for (const side of SIDES) {
        this.forces.fog.intel![side].add('kundal');
        this.log(side, 'Mid-battle, the Kundalians reveal themselves.', undefined, true);
      }
    }
    // A battle that did not start (no one there to fight) counts as fought, a stalemate.
    if (a.battle === null) a.winner = null;
  }

  private anchorResult(a: AnchorState, winner: FactionId | null): void {
    a.winner = winner;
    if (!winner) {
      for (const side of SIDES) this.log(side, `${a.def.name} ends in a stalemate.`);
      return;
    }
    const r = this.data.anchors.reward;
    const pay = (side: FactionId, x: typeof r.winner, won: boolean) => {
      this.research.addXp(side, x.experience);
      this.research.addReputation(side, x.reputation);
      this.addIntel(side, x.intel);
      this.morale?.shock(side, x.morale, won ? `${a.def.name} is won.` : `${a.def.name} is lost.`, a.place ?? undefined);
      this.log(side, won ? `${a.def.name} is won: experience, reputation and intel.` : `${a.def.name} is lost.`, a.place ?? undefined);
    };
    pay(winner, r.winner, true);
    pay(ENEMY[winner], r.loser, false);
  }

  // ───────────────────────────── battles and intel ─────────────────────────────

  addIntel(side: FactionId, n: number): void {
    this.intel[side] = Math.min(this.data.intel.full, this.intel[side] + n);
  }

  private battles(): void {
    for (const { battle: b } of this.forces.finished) {
      if (this.seen.has(b.id)) continue;
      this.seen.add(b.id);
      const anchor = [...this.anchors.values()].find((a) => a.battle === b.id);
      const w = b.outcome?.winner ?? null;
      const sides = new Set([...b.fleets.values()].map((f) => f.side));
      const exercise = [...b.fleets.keys()].some((id) => this.forces.exercises.has(id));
      if (w && sides.size === 2 && !exercise) {
        this.victories[w]++;
        const i = this.data.intel;
        this.addIntel(w, Math.min(i.perBattleMax, i.perVictory + i.perEnemyShip * (b.losses[ENEMY[w]] ?? 0)));
      }
      if (anchor && anchor.winner === undefined) this.anchorResult(anchor, w);
    }
    if (this.seen.size > 2000) this.seen = new Set([...this.seen].slice(-500));
  }

  /** Spec: the enemy homeworld appears when the intel meter is full and Phase 3 has begun. */
  private locate(): void {
    for (const side of SIDES) {
      if (this.located[side] || this.intel[side] < this.data.intel.full || this.phase < 3) continue;
      this.located[side] = true;
      const home = HOME_OF[ENEMY[side]];
      this.forces.fog.intel![side].add(home);
      this.forces.surveyed[side].add(home);
      if (this.forces.fog[side].get(home) === 'unknown') this.forces.fog[side].set(home, 'surveyed');
      this.log(side, `Intel has located the enemy homeworld, ${this.forces.nodeName(home)}.`, { node: home, sys: 0 }, true);
    }
  }

  // ───────────────────────────── victory and defeat ─────────────────────────────

  keysHeld(side: FactionId): number {
    return this.keyFronts.filter((id) => this.forces.map.fronts.find((f) => f.id === id)!.owner === side).length;
  }
  frontsHeld(side: FactionId): number {
    return this.forces.map.fronts.filter((f) => f.owner === side).length;
  }
  lanesSecured(side: FactionId): number {
    return this.forces.map.lanes.filter((l) => {
      const keys = this.forces.map.fronts.filter((f) => f.lane === l.id && f.key);
      return keys.length > 0 && keys.every((f) => f.owner === side);
    }).length;
  }

  /** Is `side` holding the enemy homeworld in full control, and is its system free of battle? */
  homeHold(side: FactionId): 'held' | 'contested' | 'no' {
    const home = HOME_OF[ENEMY[side]];
    const prime = this.economy.settlements.find((s) => s.node === home && s.prime);
    if (!prime || prime.side !== side) return 'no';
    if (this.forces.battleAt(home, prime.sys) || this.frontier?.battleAt(home, prime.sys) || this.frontier?.occupationOf(prime)) return 'contested';
    return 'held';
  }

  /** Years `side` has held the enemy homeworld without a battle there. */
  homeYears(side: FactionId): number {
    const s = this.holdSince[side];
    return s === null ? 0 : (this.now - s) / this.economy.hoursPerYear;
  }

  private checkVictory(): void {
    const v = this.data.victory;
    for (const side of SIDES) {
      const h = this.homeHold(side);
      if (h === 'no') this.holdSince[side] = null;
      else if (h === 'contested' || this.holdSince[side] === null) this.holdSince[side] = this.now;
    }
    if (this.phase < v.fromPhase) return;
    for (const side of SIDES) {
      const enemy = ENEMY[side];
      if (this.homeYears(side) >= v.holdHomeYears)
        return this.end({ winner: side, kind: 'homeworld', text: `${name(side)} hold ${this.forces.nodeName(HOME_OF[enemy])} for ${v.holdHomeYears} years: the war is won.` });
      if (this.morale && this.morale.empire[enemy] <= 0) return this.end({ winner: side, kind: 'morale', text: `${name(enemy)}' will to fight is broken: their empire morale has fallen to zero.` });
      if (this.keysHeld(side) >= v.keyFronts && this.frontsHeld(side) >= v.frontsHeld)
        return this.end({ winner: side, kind: 'theater', text: `${name(side)} hold every lane key and ${this.frontsHeld(side)} of ${this.forces.map.fronts.length} fronts: the theater is theirs.` });
    }
  }

  /** The treaty's score for a side: fronts, lanes secured and morale against the enemy's. */
  treatyScore(side: FactionId): number {
    const e = this.data.ending;
    const enemy = ENEMY[side];
    const fronts = (this.frontsHeld(side) - this.frontsHeld(enemy)) / this.forces.map.fronts.length;
    const lanes = (this.lanesSecured(side) - this.lanesSecured(enemy)) / this.forces.map.lanes.length;
    const morale = this.morale ? this.morale.empire[side] - this.morale.empire[enemy] : 0;
    return e.frontsWeight * fronts + e.lanesWeight * lanes + e.moraleWeight * morale;
  }

  grade(side: FactionId): TreatyGrade {
    const s = this.treatyScore(side);
    if (s >= this.data.ending.termsAt) return 'terms';
    if (s <= this.data.ending.forcedAt) return 'forced';
    return 'equal';
  }

  private treaty(): void {
    const grade = { rajian: this.grade('rajian'), helian: this.grade('helian') };
    const winner = grade.rajian === 'terms' ? 'rajian' : grade.helian === 'terms' ? 'helian' : null;
    const words = { terms: 'a peace on its own terms', equal: 'an equal peace', forced: 'a peace forced upon it' } as const;
    this.end({ winner, kind: 'treaty', grade, text: `The Kundalians intervene and the war ends at the Treaty of Dalit: for ${this.player === 'rajian' ? 'Rajian' : 'Helian'} command, ${words[grade[this.player]]}.` });
  }

  private end(o: Omit<Outcome, 'hours' | 'year'>): void {
    if (this.outcome) return;
    this.outcome = { ...o, hours: this.now, year: this.year() };
    for (const side of SIDES) this.log(side, o.text, undefined, true);
    this.onOutcome(this.outcome);
  }

  // ───────────────────────────── time ─────────────────────────────

  advance(hours: number): void {
    this.now = hours;
    if (this.outcome) return;
    this.battles();
    // The slower checks once a sol.
    const sol = this.economy.hoursPerCycle / 30;
    if (hours - this.lastCheck >= sol) {
      this.lastCheck = hours;
      this.checkContact();
      while (!this.act.untilContact && this.actIndex < this.data.acts.length - 1 && this.year() >= this.act.end) this.nextAct('time');
      this.dueAnchors();
      this.checkObjectives();
      this.locate();
      this.checkVictory();
      if (!this.outcome && this.year() >= this.data.ending.year) this.treaty();
    }
  }

  private log(side: FactionId, text: string, place?: Place, alert = false): void {
    this.events.push({ hours: this.now, side, text, place: place ? { ...place } : undefined, ...(alert ? { alert } : {}) });
    if (this.events.length > 300) this.events.shift();
  }
}

const name = (side: FactionId) => (side === 'rajian' ? 'The Rajians' : 'The Helians');
