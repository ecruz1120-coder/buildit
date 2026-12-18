/**
 * Space combat (spec: Military, Ship details, Time and clocks; milestone 3).
 *
 * A battle is fought in battle space around one star system, in battle units (BU). Every unit is
 * still an individual record: squads are only the markers the player sees (up to 50 per fleet),
 * and every hit lands on one ship inside a squad. Manual battles and simulated ones run this same
 * code; a manual battle is simply stepped on the battle clock while it is drawn.
 *
 * Fixed rules: the damage rule (attack minus resistance, never under 10% of attack), the 25% version
 * step, the drone split into five, the stealth fighter seen at half distance, the bomber's kill
 * boost and the hidden bonuses between 5% and 25%. The rest comes from data/combat.json.
 */
import type { CombatData, DoctrineData, FactionId, Stance, StandingOrder, StatKey, UnitDef } from '../data/types';
import { add, dist, norm, scale, sub, type Vec3 } from './vec';
import { playPoints, toBattle, type PlayLeg } from './formations';

/** What the battle needs from the forces it is fought with. */
export interface BattleHost {
  readonly combat: CombatData;
  def(type: number): UnitDef;
  stat(type: number, version: number, stat: StatKey, split?: boolean): number;
  /** Unit records of a side. */
  record(side: FactionId, i: number): { type: number; version: number; health: number; split: boolean; alive: boolean };
  setHealth(side: FactionId, i: number, h: number): void;
  /** A unit dies: remove it from its fleet. */
  kill(side: FactionId, fleet: number, i: number): void;
  /** A swarm drone splits: returns the new records (the original keeps its slot). */
  splitDrone(side: FactionId, fleet: number, i: number, parts: number): number[];
  /** Share of resistance a side's shields give now (below 1 when its energy runs out). */
  shieldFactor?(side: FactionId): number;
  /** Share of resistance one fleet's shields give (a Lepidex swarm can strip them; milestone 5). */
  fleetShield?(fleet: number): number;
  /** Share of attack one fleet's weapons give (a Lepidex swarm can knock them out). */
  fleetWeapons?(fleet: number): number;
  /** Morale, crew grade, commander rank, command range and swarm link for a squad (milestone 7). */
  squadEdge?(fleet: number, type: number): { attack: number; defense: number; speed: number };
  /** Is everything in this system seen at full distance (Sirensight Wrems; milestone 5)? */
  revealAll?(node: string, sys: number): boolean;
  /** Doctrine target weights: how much a fleet prefers to shoot this type (milestone 8). */
  targetWeight?(fleet: number, type: number): number;
  /** A fleet's fit for this hull stretches or shortens its reach (milestone 8). */
  squadRange?(fleet: number, type: number): number;
  /** Standing-order distances (milestone 8); without them squads ignore standing orders. */
  readonly standingCfg?: DoctrineData['standing'] | null;
  /** Weight on targets friendly squads already fire at: focus fire (enemy AI, milestone 9). */
  focusFire?(fleet: number): number;
  /** Called after every battle step: auto fleets retreat and plays move on (milestone 8). */
  afterStep?(b: Battle): void;
}

export interface SquadOrder {
  kind: 'move' | 'attack';
  point?: Vec3;
  target?: number;
}

export interface Squad {
  id: number;
  side: FactionId;
  fleet: number;
  type: number;
  /** Hand-made group id, or 0. */
  group: number;
  units: number[];
  /** Units alive at the start: the formation size the hidden bonus counts. */
  start: number;
  pos: Vec3;
  anchor: Vec3;
  target: number | null;
  lockUntil: number;
  fireAcc: number;
  boostUntil: number;
  /** Docked craft launch at this hour; -1 once launched (or never carried). */
  launchAt: number;
  carrierFleet: number | null;
  stance: Stance;
  order: SquadOrder | null;
  kills: number;
  /** Hidden bonus bookkeeping. */
  heldHours: number;
  bonus: number;
  bonusKind: 'damage' | 'range' | 'defense' | 'craft' | 'damageDefense' | null;
  moving: Vec3;
  left: boolean;
  /** Battle hour this squad last fired: defensive enemies answer it wherever it fires from. */
  firedAt: number;
  /** The group's standing order (milestone 8), or null to follow the stance. */
  standing: StandingOrder | null;
  /** Waypoints of a play still to fly. */
  path: Vec3[];
  /** Back to its slot when the play ends. */
  regroupAfter: boolean;
  /** Flank: has it swung out yet, and to which side (+1 right, -1 left)? */
  flanked: boolean;
  flankSign: number;
  /** Came out of cloak (milestone 9): seen at the stealth distance until it first fires. */
  cloaked: boolean;
}

export interface BattleFleet {
  id: number;
  side: FactionId;
  stance: Stance;
  joined: number;
  left: boolean;
  /** Arrived to fight: with no target in sight its squads close on the enemy. */
  attacking: boolean;
  /** The way its formation faces: toward the enemy as it deployed. */
  facing: Vec3;
  /** The play it is running, if any (milestone 8). */
  play: string | null;
}

export type BattleOutcome = { winner: FactionId | null; reason: 'destroyed' | 'withdrew' | 'stalemate' };

const STEALTH = 'stealth_fighter';
const DRONE = 'swarm_drone';
const BOMBER = 'bomber';

export class Battle {
  readonly squads: Squad[] = [];
  readonly fleets = new Map<number, BattleFleet>();
  /** Hours since the battle began. */
  time = 0;
  lastDamageAt = 0;
  outcome: BattleOutcome | null = null;
  manual = false;
  /** The side the commander fights by hand, when manual. */
  manualSide: FactionId | null = null;
  /** Damage dealt per side, for reports. */
  readonly damageDealt: Record<string, number> = { rajian: 0, helian: 0 };
  readonly losses: Record<string, number> = { rajian: 0, helian: 0 };
  private nextSquad = 1;
  /** Recent volleys, for the battle view: which squad fired on which, and when. */
  readonly shots: { from: number; to: number; at: number }[] = [];

  constructor(
    readonly id: number,
    readonly host: BattleHost,
    /** Where it is fought: front or homeworld id and system index. */
    readonly node: string,
    readonly sys: number,
    /** World hour the battle began. */
    readonly startedAt: number,
  ) {}

  get c(): CombatData {
    return this.host.combat;
  }

  // ───────────────────────────── joining ─────────────────────────────

  /**
   * A fleet enters the battle. `squads` are its markers with the unit records inside them.
   * `from` is the direction it arrives from (unit vector); the first fleet of each side holds the
   * centre, later ones deploy along their approach.
   */
  join(
    fleet: { id: number; side: FactionId; stance: Stance; attacking?: boolean; cloaked?: boolean },
    squads: { type: number; group: number; units: number[] }[],
    from: Vec3 | null,
    carried: boolean,
    /** Formation slots (x toward the enemy, y right) and standing orders per squad (milestone 8). */
    plan: { slots: Vec3[]; standing: (StandingOrder | null)[] } | null = null,
    /** Which way a fleet already here faces: toward where the newcomer comes from. */
    face: Vec3 | null = null,
  ): void {
    const sideHere = [...this.fleets.values()].some((f) => f.side === fleet.side && !f.left);
    const enemyHere = [...this.fleets.values()].some((f) => f.side !== fleet.side && !f.left);
    const s = this.c.space;
    let anchor: Vec3;
    if (!enemyHere && !sideHere) anchor = [0, 0, 0];
    else if (from) anchor = scale(norm(from), s.deployBU);
    else {
      // No approach direction: face the enemy across the battle space.
      const enemy = this.centroid(this.otherSide(fleet.side));
      anchor = enemy ? sub([0, 0, 0], scale(norm(enemy[0] === 0 && enemy[1] === 0 ? [1, 0, 0] : enemy), s.deployBU / 2)) : [0, 0, 0];
    }
    const enemyC = this.centroid(this.otherSide(fleet.side));
    let facing: Vec3 = face ? norm(face) : from ? scale(norm(from), -1) : enemyC ? norm(sub(enemyC, anchor)) : [1, 0, 0];
    if (!Number.isFinite(facing[0]) || Math.hypot(facing[0], facing[1]) < 1e-9) facing = [1, 0, 0];
    this.fleets.set(fleet.id, { id: fleet.id, side: fleet.side, stance: fleet.stance, joined: this.time, left: false, attacking: !!fleet.attacking, facing, play: null });
    const carriers = squads.filter((q) => this.host.def(q.type).carries.length > 0);
    let wave = 0;
    squads.forEach((q, k) => {
      const ring = Math.ceil(Math.sqrt(squads.length));
      const off: Vec3 = [((k % ring) - ring / 2) * s.spreadBU, (Math.floor(k / ring) - ring / 2) * s.spreadBU, ((k * 7) % 3) - 1];
      const d = this.host.def(q.type);
      const docked = carried && d.carriable && carriers.length > 0;
      const slot = plan?.slots[k];
      const pos = slot ? toBattle(anchor, facing, slot) : add(anchor, off);
      this.squads.push({
        id: this.nextSquad++,
        side: fleet.side,
        fleet: fleet.id,
        type: q.type,
        group: q.group,
        units: q.units.slice(),
        start: q.units.length,
        pos,
        anchor: pos,
        target: null,
        lockUntil: 0,
        fireAcc: 0,
        boostUntil: -1,
        launchAt: docked ? this.time + wave++ * this.c.carriers.launchHours : -1,
        carrierFleet: docked ? fleet.id : null,
        stance: d.id === 'recon' ? this.c.stances.reconDefault : fleet.stance,
        order: null,
        kills: 0,
        heldHours: 0,
        bonus: 0,
        bonusKind: null,
        moving: [0, 0, 0],
        left: false,
        firedAt: -Infinity,
        standing: d.id === 'recon' ? null : plan?.standing[k] ?? null,
        path: [],
        regroupAfter: false,
        flanked: false,
        flankSign: slot && slot[1] < 0 ? -1 : 1,
        cloaked: !!fleet.cloaked,
      });
    });
  }

  /** A fleet withdraws: its squads leave battle space. */
  withdraw(fleetId: number): void {
    const f = this.fleets.get(fleetId);
    if (!f) return;
    f.left = true;
    for (const q of this.squads) if (q.fleet === fleetId) q.left = true;
  }

  /**
   * Direct orders from the commander in the battle view: move squads to a point or set them on a
   * target. A null order hands the squads back to their stance.
   */
  command(squadIds: number[], order: SquadOrder | null): void {
    for (const id of squadIds) {
      const q = this.squad(id);
      if (!q || !this.alive(q)) continue;
      q.order = order ? { ...order, point: order.point ? (order.point.slice() as Vec3) : undefined } : null;
      q.path = [];
      if (order?.kind === 'attack' && order.target !== undefined) this.retarget(q, order.target);
    }
  }

  /** Set the stance of chosen squads only (battle view). */
  setSquadStance(squadIds: number[], stance: Stance): void {
    for (const id of squadIds) {
      const q = this.squad(id);
      if (q && this.host.def(q.type).id !== 'recon') q.stance = stance;
    }
  }

  setStance(fleetId: number, stance: Stance): void {
    const f = this.fleets.get(fleetId);
    if (f) f.stance = stance;
    for (const q of this.squads) if (q.fleet === fleetId && this.host.def(q.type).id !== 'recon') q.stance = stance;
  }

  // ───────────────────────────── queries ─────────────────────────────

  alive(q: Squad): boolean {
    return !q.left && q.units.length > 0;
  }

  docked(q: Squad): boolean {
    return q.launchAt >= 0 && this.time < q.launchAt;
  }

  /** Squads that can be shot at. */
  present(q: Squad): boolean {
    return this.alive(q) && !this.docked(q);
  }

  armed(q: Squad): boolean {
    return (this.host.def(q.type).stats.attack ?? 0) > 0;
  }

  sides(): FactionId[] {
    return [...new Set([...this.fleets.values()].filter((f) => !f.left).map((f) => f.side))];
  }

  otherSide(side: FactionId): FactionId {
    return side === 'rajian' ? 'helian' : 'rajian';
  }

  centroid(side: FactionId): Vec3 | null {
    const qs = this.squads.filter((q) => q.side === side && this.present(q));
    if (!qs.length) return null;
    const s = qs.reduce((a, q) => add(a, q.pos), [0, 0, 0] as Vec3);
    return scale(s, 1 / qs.length);
  }

  squad(id: number): Squad | undefined {
    return this.squads.find((q) => q.id === id);
  }

  /** A version's stat for one unit, before battle bonuses. */
  private unitStat(side: FactionId, i: number, stat: StatKey): number {
    const r = this.host.record(side, i);
    return this.host.stat(r.type, r.version, stat, r.split);
  }

  /** A squad's stat, from its first live unit (squads hold one type; the lowest version sets speed and range). */
  squadStat(q: Squad, stat: StatKey): number {
    let v = Infinity;
    for (const i of q.units) v = Math.min(v, this.host.record(q.side, i).version);
    const base = this.host.stat(q.type, Number.isFinite(v) ? v : 1, stat) * (stat === 'range' ? this.host.squadRange?.(q.fleet, q.type) ?? 1 : 1);
    if (stat === 'range' && (q.bonusKind === 'range')) return base * (1 + q.bonus);
    return base;
  }

  rangeBU(q: Squad): number {
    return this.squadStat(q, 'range') * this.c.space.rangeBU;
  }

  speedBU(q: Squad): number {
    const boost = this.host.def(q.type).id === BOMBER && this.time < q.boostUntil ? 1 + this.c.craft.bomberBoost : 1;
    return this.squadStat(q, 'speed') * this.c.space.speedBUPerHour * boost * (this.host.squadEdge?.(q.fleet, q.type).speed ?? 1);
  }

  /** How far away `side` notices this squad: stealth fighters at half the usual distance. */
  detectBU(q: Squad): number {
    const hidden = this.host.def(q.type).id === STEALTH || (q.cloaked && q.firedAt === -Infinity);
    return this.c.space.detectBU * (hidden ? this.c.craft.stealthDetectShare : 1);
  }

  /** Does any squad of `side` see q? */
  detected(side: FactionId, q: Squad): boolean {
    const r = this.detectBU(q);
    const full = this.c.space.detectBU;
    const them = this.host.def(q.type);
    const all = r < full && !!this.host.revealAll?.(this.node, this.sys);
    return this.squads.some((o) => o.side === side && this.present(o) && dist(o.pos, q.pos) <= (r < full && (all || this.reveals(this.host.def(o.type), them)) ? full : r));
  }

  private reveals(seer: UnitDef, target: UnitDef): boolean {
    return this.c.counters.list.some((c) => c.reveals && c.attacker === seer.id && c.target.includes(target.id));
  }

  /** Battle damage multiplier from the counter list. */
  counterMult(attacker: UnitDef, target: UnitDef): number {
    return this.counter(attacker, target).mult;
  }

  /** How a hull's hits land on another: damage multiplier, resistance ignored, and blast-through. */
  counter(attacker: UnitDef, target: UnitDef): { mult: number; pierce: number; blast: boolean } {
    let mult = 1, pierce = 0, blast = false;
    for (const c of this.c.counters.list) {
      if (c.attacker !== attacker.id) continue;
      const hit = c.target.some((t) => t === target.id || (t === '@warship' && target.category === 'warship') || (t === '@station' && (target.category as string) === 'station'));
      if (!hit) continue;
      mult *= c.mult;
      pierce = Math.max(pierce, c.pierce ?? 0);
      blast = blast || !!c.blast;
    }
    return { mult, pierce, blast };
  }

  /** The damage rule: attack minus resistance, never less than 10% of attack. */
  static hit(attack: number, resistance: number, minShare: number): number {
    return Math.max(attack - resistance, attack * minShare);
  }

  // ───────────────────────────── stepping ─────────────────────────────

  /** Run the battle forward by `hours` (in steps). Returns true when it is over. */
  advance(hours: number): boolean {
    const dt = this.c.cadence.stepHours;
    let left = hours;
    while (left > 1e-9 && !this.outcome) {
      const h = Math.min(dt, left);
      this.step(h);
      left -= h;
    }
    return !!this.outcome;
  }

  step(dt: number): void {
    if (this.outcome) return;
    this.launch();
    for (const q of this.squads) if (this.present(q)) this.think(q);
    for (const q of this.squads) if (this.present(q)) this.move(q, dt);
    for (const q of this.squads) if (this.present(q)) this.fire(q, dt);
    this.lostCarriers();
    this.updateBonuses(dt);
    this.time += dt;
    this.evaders();
    this.checkEnd();
    this.host.afterStep?.(this);
  }

  private launch(): void {
    for (const q of this.squads) {
      if (q.launchAt < 0 || !this.alive(q)) continue;
      if (this.time >= q.launchAt) {
        q.launchAt = -1;
        continue;
      }
      // Docked craft ride with their carriers.
      const carrier = this.squads.find((c) => c.fleet === q.carrierFleet && this.present(c) && this.host.def(c.type).carries.includes(this.host.def(q.type).id));
      if (carrier) q.pos = carrier.pos.slice() as Vec3;
    }
  }

  /** Docked craft whose carriers are all gone are lost with them. */
  private lostCarriers(): void {
    for (const q of this.squads) {
      if (q.launchAt < 0 || !this.alive(q) || !this.docked(q)) continue;
      const id = this.host.def(q.type).id;
      const any = this.squads.some((c) => c.fleet === q.carrierFleet && this.present(c) && this.host.def(c.type).carries.includes(id));
      if (!any) {
        for (const i of q.units.splice(0)) {
          this.host.kill(q.side, q.fleet, i);
          this.losses[q.side]++;
        }
      }
    }
  }

  /** Choose a target: an ordered one, else the best detected enemy (counters first, then nearest). */
  private think(q: Squad): void {
    if (q.stance === 'holdFire' || !this.armed(q)) {
      q.target = null;
      return;
    }
    const enemy = this.otherSide(q.side);
    const ordered = q.order?.kind === 'attack' ? this.squad(q.order.target!) : undefined;
    if (ordered && this.present(ordered)) {
      this.retarget(q, ordered.id);
      return;
    }
    if (ordered) q.order = null;
    const cur = q.target !== null ? this.squad(q.target) : undefined;
    if (cur && this.present(cur) && this.detected(q.side, cur)) return;
    const me = this.host.def(q.type);
    const leashed = this.leashed(q);
    const cfg = this.host.standingCfg;
    const ord = cfg ? q.standing : null;
    const ward = ord === 'escort' ? this.ward(q) : null;
    let strongest = 0;
    if (ord === 'suppress') for (const o of this.squads) if (o.side === enemy && this.present(o)) strongest = Math.max(strongest, this.punch(o));
    const focus = this.host.focusFire?.(q.fleet) ?? 1;
    let best: Squad | null = null, bestScore = Infinity;
    for (const o of this.squads) {
      if (o.side !== enemy || !this.present(o) || !this.detected(q.side, o)) continue;
      // An escort watches its ward: distance is measured from the ship it guards.
      const d = dist(ward ? ward.pos : q.pos, o.pos);
      if (leashed && !this.firing(o) && dist(o.pos, q.anchor) > this.c.stances.defensiveLeashBU + this.rangeBU(q)) continue;
      if (ord === 'hold' && dist(q.pos, o.pos) > this.rangeBU(q)) continue;
      if (ward && d > cfg!.escortBU + this.rangeBU(q) * 2) continue;
      const them = this.host.def(o.type);
      // Prefer what this hull counters; then what is in reach; then the nearest. Doctrine and
      // standing orders weigh in on top.
      let w = this.counterMult(me, them) * (this.armed(o) ? 1 : 0.5) * (this.host.targetWeight?.(q.fleet, o.type) ?? 1);
      if (ord === 'screen' && them.category === 'spacecraft') w *= cfg!.screenCraftWeight;
      if (ord === 'suppress' && strongest > 0) w *= 1 + (cfg!.suppressWeight * this.punch(o)) / strongest;
      if (focus > 1 && this.squads.some((f) => f.side === q.side && f !== q && f.target === o.id && this.present(f))) w *= focus;
      const score = d / w;
      if (score < bestScore) (bestScore = score), (best = o);
    }
    this.retarget(q, best ? best.id : null);
  }

  /** Has this squad fired lately? Defensive squads answer such fire wherever it comes from. */
  private firing(q: Squad): boolean {
    return this.time - q.firedAt <= this.c.cadence.volleyHours * 2;
  }

  /** Defensive squads keep near their anchor, unless their fleet came here to attack. Defend and jam orders always do. */
  private leashed(q: Squad): boolean {
    const ord = this.host.standingCfg ? q.standing : null;
    if (ord === 'defend' || ord === 'jam') return true;
    if (ord === 'advance' || ord === 'flank' || ord === 'suppress') return false;
    return q.stance === 'defensive' && !this.fleets.get(q.fleet)?.attacking;
  }

  /** Total attack of a squad's ships: what a suppressing group goes for first. */
  punch(q: Squad): number {
    let a = 0;
    for (const i of q.units) a += this.unitStat(q.side, i, 'attack');
    return a;
  }

  /** The ship an escort guards: its fleet's largest warship squad that is not itself escorting. */
  ward(q: Squad): Squad | null {
    let best: Squad | null = null;
    for (const o of this.squads)
      if (o.fleet === q.fleet && o !== q && this.present(o) && o.standing !== 'escort' && this.host.def(o.type).category === 'warship' && (!best || o.units.length * this.host.def(o.type).costUC[0] > best.units.length * this.host.def(best.type).costUC[0])) best = o;
    return best;
  }

  /** Is an enemy jamming squad close enough to slow this squad's lock? */
  jammed(q: Squad): boolean {
    const cfg = this.host.standingCfg;
    if (!cfg) return false;
    return this.squads.some((o) => o.side !== q.side && o.standing === 'jam' && this.present(o) && dist(o.pos, q.pos) <= cfg.jamBU);
  }

  private retarget(q: Squad, id: number | null): void {
    if (q.target === id) return;
    q.target = id;
    if (id !== null) q.lockUntil = this.time + (this.host.def(q.type).id === STEALTH ? this.c.craft.stealthLockHours : this.c.cadence.lockHours) * (this.jammed(q) ? this.host.standingCfg!.jamLockMult : 1);
  }

  /** Where a squad's standing order wants it when nothing else does, or undefined to follow its stance. */
  private standingGoal(q: Squad): Vec3 | null | undefined {
    const cfg = this.host.standingCfg;
    const ord = cfg ? q.standing : null;
    if (!ord) return undefined;
    const enemy = this.centroid(this.otherSide(q.side));
    const home = (): Vec3 | null => (dist(q.pos, q.anchor) > 0.5 ? q.anchor : null);
    switch (ord) {
      case 'hold':
      case 'regroup':
        return home();
      case 'screen': {
        if (!enemy) return home();
        const body = this.squads.filter((o) => o.fleet === q.fleet && o.standing !== 'screen' && this.present(o));
        const c = body.length ? scale(body.reduce((a, o) => add(a, o.pos), [0, 0, 0] as Vec3), 1 / body.length) : q.anchor;
        const t = q.target !== null ? this.squad(q.target) : undefined;
        const spot = add(c, scale(norm(sub(enemy, c)), cfg!.screenBU));
        // Intercept what comes at the screen; otherwise keep station ahead of the fleet.
        if (t && dist(t.pos, spot) <= cfg!.screenBU) return undefined;
        return dist(q.pos, spot) > 0.5 ? spot : null;
      }
      case 'escort': {
        const w = this.ward(q);
        if (!w) return undefined;
        const t = q.target !== null ? this.squad(q.target) : undefined;
        if (t && dist(t.pos, w.pos) <= cfg!.escortBU + this.rangeBU(q)) return undefined;
        return dist(q.pos, w.pos) > cfg!.escortBU ? w.pos : null;
      }
      case 'flank': {
        if (q.flanked || !enemy) return undefined;
        const mine = this.centroid(q.side) ?? q.pos;
        const ax = norm(sub(enemy, mine));
        const right: Vec3 = [ax[1], -ax[0], 0];
        const spot = add(enemy, scale(right, q.flankSign * cfg!.flankBU));
        if (dist(q.pos, spot) < 2) {
          q.flanked = true;
          return undefined;
        }
        return spot;
      }
      default:
        return undefined;
    }
  }

  /**
   * Run a drawn play for some of a fleet's squads (milestone 8): each flies its legs in order from
   * where it is, turned to the fleet's facing, then regroups at its slot if the play says so.
   */
  runPlay(fleetId: number, name: string, routes: { squads: number[]; legs: PlayLeg[]; regroup: boolean }[], kmPerBU: number): number {
    const f = this.fleets.get(fleetId);
    if (!f || f.left) return 0;
    let n = 0;
    const enemy = this.centroid(this.otherSide(f.side));
    for (const r of routes) {
      for (const id of r.squads) {
        const q = this.squad(id);
        if (!q || q.fleet !== fleetId || !this.alive(q) || !r.legs.length) continue;
        // Face the enemy as it stands now, or the way the fleet deployed.
        const facing = enemy ? norm(sub(enemy, this.centroid(f.side) ?? q.pos)) : f.facing;
        q.path = playPoints(q.pos, Number.isFinite(facing[0]) ? facing : f.facing, r.legs, kmPerBU);
        q.order = null;
        q.regroupAfter = r.regroup;
        n++;
      }
    }
    if (n) f.play = name;
    return n;
  }

  /** Attack × health of everything a side (or one fleet) has present: the odds auto fleets weigh. */
  strength(side: FactionId, fleetId?: number): number {
    let s = 0;
    for (const q of this.squads) {
      if (q.side !== side || !this.alive(q) || (fleetId !== undefined && q.fleet !== fleetId)) continue;
      for (const i of q.units) s += this.unitStat(q.side, i, 'attack') * this.host.record(q.side, i).health;
    }
    return s;
  }

  private move(q: Squad, dt: number): void {
    const speed = this.speedBU(q) * dt;
    let goal: Vec3 | null = null;
    const enemyNear = () => {
      let best: Squad | null = null, bd = Infinity;
      for (const o of this.squads) if (o.side !== q.side && this.present(o) && this.detected(q.side, o)) {
        const d = dist(o.pos, q.pos);
        if (d < bd) (bd = d), (best = o);
      }
      return best;
    };
    if (!q.order && q.path.length) q.order = { kind: 'move', point: q.path.shift()! };
    else if (!q.order && q.regroupAfter) {
      q.regroupAfter = false;
      q.order = { kind: 'move', point: q.anchor.slice() as Vec3 };
    }
    const stand = q.order ? undefined : q.stance === 'holdFire' ? undefined : this.standingGoal(q);
    const ord = this.host.standingCfg ? q.standing : null;
    const charging = ord === 'advance' || ord === 'suppress' || (ord === 'flank' && q.flanked);
    const stays = ord === 'defend' || ord === 'jam';
    if (q.order?.kind === 'move' && q.order.point) {
      goal = q.order.point;
      if (dist(q.pos, goal) < 0.5) q.order = null;
    } else if (stand !== undefined) {
      goal = stand;
    } else if (q.stance === 'holdFire') {
      goal = null;
    } else if (q.stance === 'evade' || !this.armed(q)) {
      const e = enemyNear();
      if (e) goal = add(q.pos, scale(norm(sub(q.pos, e.pos)), speed * 2 + 1));
    } else if (q.target !== null) {
      const t = this.squad(q.target)!;
      const d = dist(q.pos, t.pos);
      const range = this.rangeBU(q);
      const theirs = this.rangeBU(t);
      if (d > range * 0.9) goal = t.pos;
      else if (this.host.def(q.type).category !== 'warship' && range > theirs * 1.05 && d < range * 0.85) goal = add(q.pos, scale(norm(sub(q.pos, t.pos)), speed + 1)); // strike craft keep them at arm's length; warships hold their line
      if (goal && this.leashed(q) && !this.firing(this.squad(q.target)!) && dist(goal, q.anchor) > this.c.stances.defensiveLeashBU) {
        goal = add(q.anchor, scale(norm(sub(goal, q.anchor)), this.c.stances.defensiveLeashBU));
      }
    } else if (charging || (!stays && (q.stance === 'aggressive' || this.fleets.get(q.fleet)?.attacking))) {
      // Attackers know the enemy is in the system: close on its main body until something is in sight.
      const c = this.centroid(this.otherSide(q.side));
      if (c && dist(c, q.pos) > 1) goal = c;
    } else if ((q.stance === 'defensive' || stays) && dist(q.pos, q.anchor) > 0.5) goal = q.anchor;
    if (!goal) {
      q.moving = [0, 0, 0];
      return;
    }
    const d = dist(q.pos, goal);
    const step = Math.min(d, speed);
    const dir = d > 0 ? norm(sub(goal, q.pos)) : [0, 0, 0] as Vec3;
    q.moving = scale(dir, step / dt);
    q.pos = add(q.pos, scale(dir, step));
  }

  private fire(q: Squad, dt: number): void {
    if (q.target === null || this.time < q.lockUntil) {
      q.fireAcc = Math.min(q.fireAcc + dt, this.c.cadence.volleyHours);
      return;
    }
    q.fireAcc += dt;
    const t = this.squad(q.target)!;
    while (q.fireAcc >= this.c.cadence.volleyHours - 1e-9) {
      q.fireAcc -= this.c.cadence.volleyHours;
      if (!this.present(t) || dist(q.pos, t.pos) > this.rangeBU(q) + 1e-6) return;
      this.volley(q, t);
    }
  }

  /** Every live unit of q fires; each hit lands on one ship of t. */
  private volley(q: Squad, t: Squad): void {
    const me = this.host.def(q.type);
    const them = this.host.def(t.type);
    const minShare = this.c.damage.minShare;
    const k = this.counter(me, them);
    const mult = k.mult * (q.bonusKind === 'damage' || q.bonusKind === 'damageDefense' ? 1 + q.bonus : 1) * this.craftBonus(q);
    const pd = them.category === 'spacecraft' ? this.c.pointDefense.shots[me.id] ?? 0 : 0;
    const edge = this.host.squadEdge?.(q.fleet, q.type).attack ?? 1;
    const defense = (t.bonusKind === 'defense' || t.bonusKind === 'damageDefense' ? 1 + t.bonus : 1) * (this.host.squadEdge?.(t.fleet, t.type).defense ?? 1);
    this.shots.push({ from: q.id, to: t.id, at: this.time });
    if (this.shots.length > 600) this.shots.splice(0, this.shots.length - 600);
    for (const i of q.units.slice()) {
      if (!t.units.length) break;
      const attack = this.unitStat(q.side, i, 'attack') * (this.host.fleetWeapons?.(q.fleet) ?? 1) * edge;
      this.shoot(q, t, attack, mult, defense, minShare, k.pierce, k.blast);
      for (let s = 0; s < pd && t.units.length; s++) this.shoot(q, t, attack * this.c.pointDefense.attackShare, 1, defense, minShare);
    }
  }

  private shoot(q: Squad, t: Squad, attack: number, mult: number, defense: number, minShare: number, pierce = 0, blast = false): void {
    let dmg = -1;
    while (t.units.length) {
      const target = t.units[0];
      const rec = this.host.record(t.side, target);
      const resistance = this.host.stat(rec.type, rec.version, 'resistance', rec.split) * defense * (1 - pierce) * (this.host.shieldFactor?.(t.side) ?? 1) * (this.host.fleetShield?.(t.fleet) ?? 1);
      if (dmg < 0) dmg = Battle.hit(attack, resistance, minShare) * mult;
      this.damageDealt[q.side] += Math.min(dmg, rec.health);
      this.lastDamageAt = this.time;
      q.firedAt = this.time;
      const h = rec.health - dmg;
      if (h <= 0) {
        t.units.shift();
        this.host.kill(t.side, t.fleet, target);
        this.losses[t.side]++;
        q.kills++;
        if (this.host.def(q.type).id === BOMBER) q.boostUntil = this.time + this.bomberBoostHours(); // does not stack
        t.heldHours *= 0.5; // a loss sets the formation back
        if (!blast) return;
        dmg = -h; // the blast carries on into the next ship of the squad
        if (dmg <= 0) return;
        continue;
      }
      this.host.setHealth(t.side, target, h);
      // A swarm drone that survives a hit splits into five that share its health and attack.
      if (this.host.def(rec.type).id === DRONE && !rec.split) {
        const extra = this.host.splitDrone(t.side, t.fleet, target, this.c.craft.droneSplit);
        t.units.push(...extra);
      }
      return;
    }
  }


  /** The bomber's boost lasts 2.5 s of battle at Standard: one sol per minute, so 2.5 s is 1.25 in-world hours. */
  bomberBoostHours(): number {
    return (this.c.craft.bomberBoostSeconds / 60) * 30;
  }

  /** Carrier bonus reaches the craft it launched. */
  private craftBonus(q: Squad): number {
    if (this.host.def(q.type).category !== 'spacecraft') return 1;
    let b = 0;
    for (const c of this.squads) if (c.fleet === q.fleet && c.bonusKind === 'craft' && this.present(c)) b = Math.max(b, c.bonus);
    return 1 + b;
  }

  // ───────────────────────────── hidden bonuses ─────────────────────────────

  /** Never shown to the player. Spec: Hidden group bonuses. */
  private updateBonuses(dt: number): void {
    const hb = this.c.hiddenBonus;
    for (const q of this.squads) {
      if (!this.present(q) || this.host.def(q.type).category !== 'warship') continue;
      const kind = this.bonusCondition(q);
      if (!kind) {
        q.bonusKind = null;
        q.bonus = 0;
        q.heldHours = 0;
        continue;
      }
      q.heldHours += dt;
      q.bonusKind = kind;
      const alive = q.units.length / Math.max(1, q.start);
      const held = Math.min(1, q.heldHours / Math.max(hb.minHoldHours, this.time + dt));
      const kills = Math.min(1, q.kills / hb.fullKills);
      q.bonus = hb.start + (hb.max - hb.start) * ((alive + held + kills) / 3);
    }
  }

  /** Which hidden bonus (if any) a warship squad is earning right now. */
  bonusCondition(q: Squad): Squad['bonusKind'] {
    const id = this.host.def(q.type).id;
    const n = q.start;
    const hb = this.c.hiddenBonus;
    const friends = this.squads.filter((o) => o.side === q.side && o !== q && this.present(o));
    const near = (type: string) => friends.some((o) => this.host.def(o.type).id === type && dist(o.pos, q.pos) <= hb.escortBU);
    const enemy = this.centroid(this.otherSide(q.side));
    const closing = enemy ? q.moving[0] * (enemy[0] - q.pos[0]) + q.moving[1] * (enemy[1] - q.pos[1]) + q.moving[2] * (enemy[2] - q.pos[2]) > 0 : false;
    const still = Math.hypot(...q.moving) < 1e-6;
    switch (id) {
      case 'corvette':
        return [4, 8, 12].includes(n) ? 'damage' : null;
      case 'frigate':
        return n === 2 || near('cruiser') ? 'range' : null;
      case 'destroyer':
        return n === 6 || n === 8 || near('battleship') ? 'damage' : null;
      case 'cruiser':
        if ((n === 3 || n === 6) && closing) return 'damage';
        if ((n === 5 || n === 10) && still && q.target !== null) return 'range';
        return null;
      case 'battleship': {
        if (!enemy) return null;
        const mine = dist(q.pos, enemy);
        const spearhead = n === 1 && friends.every((o) => dist(o.pos, enemy) > mine);
        const foes = this.squads.filter((o) => o.side !== q.side && this.present(o));
        const spread = foes.reduce((m, o) => Math.max(m, dist(o.pos, enemy)), 0);
        const inside = still && mine <= spread;
        return spearhead || inside ? 'defense' : null;
      }
      case 'carrier': {
        const craft = this.squads.filter((o) => o.fleet === q.fleet && this.host.def(o.type).carriable);
        const launched = craft.length ? craft.filter((o) => this.present(o)).length / craft.length : 0;
        const line = enemy ? dist(q.pos, enemy) <= this.rangeBU(q) * hb.carrierLineShare : false;
        return launched > 0 && line ? 'craft' : null;
      }
      case 'dreadnought': {
        if (!enemy) return null;
        const allies = this.centroid(q.side)!;
        return dist(q.pos, enemy) < dist(allies, enemy) && dist(q.pos, allies) > hb.escortBU ? 'damageDefense' : null;
      }
      default:
        return null;
    }
  }

  // ───────────────────────────── ending ─────────────────────────────

  /** Evading fleets leave once they have kept away long enough (the host decides whether they can). */
  evadeReady(fleetId: number): boolean {
    const f = this.fleets.get(fleetId);
    if (!f || f.left) return false;
    const qs = this.squads.filter((q) => q.fleet === fleetId && this.alive(q));
    return qs.length > 0 && qs.every((q) => q.stance === 'evade' || !this.armed(q)) && this.time - f.joined >= this.c.stances.evadeLeaveHours;
  }

  private evaders(): void {
    /* The host polls evadeReady and calls withdraw; nothing to do here. */
  }

  private checkEnd(): void {
    const sidesArmed = (side: FactionId) => this.squads.some((q) => q.side === side && this.alive(q) && this.armed(q));
    const sidesAny = (side: FactionId) => this.squads.some((q) => q.side === side && this.alive(q));
    const present = this.sides();
    if (present.length < 2) {
      const winner = present[0] ?? null;
      const gone = (['rajian', 'helian'] as FactionId[]).find((s) => s !== winner && [...this.fleets.values()].some((f) => f.side === s));
      const destroyed = gone ? !this.squads.some((q) => q.side === gone && q.units.length > 0) : false;
      this.outcome = { winner, reason: destroyed ? 'destroyed' : 'withdrew' };
      return;
    }
    for (const s of present) {
      if (!sidesAny(s)) {
        this.outcome = { winner: this.otherSide(s), reason: 'destroyed' };
        return;
      }
    }
    const armed = present.filter(sidesArmed);
    if (armed.length === 1) {
      // The unarmed side (a lone recon ship) is hunted down, but cannot be caught forever.
      if (this.time - this.lastDamageAt >= this.c.cadence.idleEndHours) this.outcome = { winner: armed[0], reason: 'withdrew' };
      return;
    }
    if (this.time - this.lastDamageAt >= this.c.cadence.idleEndHours || this.time >= this.c.cadence.maxHours) this.outcome = { winner: null, reason: 'stalemate' };
  }
}
