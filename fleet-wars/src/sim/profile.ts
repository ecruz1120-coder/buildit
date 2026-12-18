/**
 * The player profile (spec: Enemy AI → recorded from the first launch, across every playthrough;
 * only the hard AI uses it). It watches the player's side and records the lanes its fleets travel,
 * the ships it builds, the formations and doctrines it fights in, the year it first attacks, and
 * what a beaten fleet does next. A game's own record (its attacks by hour) also drives the medium
 * AI's mirror, which does not use the stored profile.
 *
 * The record is plain data so the UI can keep it in IndexedDB between games.
 */
import type { AiData, FactionId, FormationKind } from '../data/types';
import type { Autonomy } from './autonomy';
import type { Battle } from './battle';
import type { Fleet, Forces } from './forces';

export type Reaction = 'retreat' | 'reinforce' | 'counterattack' | 'hold';

export interface ProfileRecord {
  version: 1;
  games: number;
  /** Fleet moves toward fronts on each lane ('deep' for deep space). */
  lanes: Record<string, number>;
  /** Ships the player has built, by unit id. */
  ships: Record<string, number>;
  /** Battles fought in each formation and doctrine. */
  formations: Record<string, number>;
  doctrines: Record<string, number>;
  /** Years (from the campaign start) of the player's first attack, one per game that had one. */
  firstAttack: number[];
  /** What beaten fleets did in the sols after a defeat. */
  reactions: Record<Reaction, number>;
  /** Attacks per in-world year, one per finished game (for the record; medium reads this game). */
  aggression: number[];
}

export function emptyProfile(): ProfileRecord {
  return { version: 1, games: 0, lanes: {}, ships: {}, formations: {}, doctrines: {}, firstAttack: [], reactions: { retreat: 0, reinforce: 0, counterattack: 0, hold: 0 }, aggression: [] };
}

/** Accept a stored record if it is one of ours; anything else starts afresh. */
export function readProfile(x: unknown): ProfileRecord {
  const p = emptyProfile();
  if (!x || typeof x !== 'object' || (x as ProfileRecord).version !== 1) return p;
  const r = x as ProfileRecord;
  const nums = (o: unknown): Record<string, number> => {
    const out: Record<string, number> = {};
    if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    return out;
  };
  p.games = typeof r.games === 'number' ? r.games : 0;
  p.lanes = nums(r.lanes);
  p.ships = nums(r.ships);
  p.formations = nums(r.formations);
  p.doctrines = nums(r.doctrines);
  p.firstAttack = Array.isArray(r.firstAttack) ? r.firstAttack.filter((v) => typeof v === 'number') : [];
  p.aggression = Array.isArray(r.aggression) ? r.aggression.filter((v) => typeof v === 'number') : [];
  const re = nums(r.reactions);
  for (const k of Object.keys(p.reactions) as Reaction[]) p.reactions[k] = re[k] ?? 0;
  return p;
}

const top = (o: Record<string, number>): string | null => {
  let best: string | null = null;
  let n = 0;
  for (const [k, v] of Object.entries(o)) if (v > n) (n = v), (best = k);
  return best;
};

interface Watch {
  fleet: number;
  size: number;
  until: number;
  node: string;
  battles: number;
}

export class PlayerProfile {
  readonly record: ProfileRecord;
  /** This game's attacks by the player, in world hours. */
  readonly attacks: number[] = [];
  firstAttackHours: number | null = null;
  autonomy: Autonomy | null = null;
  /** Called whenever the record changes enough to be worth saving. */
  onChange: () => void = () => {};
  private sizeAtJoin = new Map<string, number>();
  private inBattle = new Map<number, number>();
  private watching: Watch[] = [];
  private lastDest = new Map<number, string>();
  private battlesOf = new Map<number, number>();
  private startHours: number;

  constructor(
    readonly forces: Forces,
    readonly player: FactionId,
    readonly data: AiData['profile'],
    readonly hoursPerYear: number,
    readonly hoursPerSol: number,
    record: ProfileRecord = emptyProfile(),
  ) {
    this.record = record;
    this.record.games++;
    this.startHours = forces.now;
    const prevAdd = forces.onAddUnits;
    forces.onAddUnits = (fleet, type, n) => {
      prevAdd(fleet, type, n);
      if (fleet.side !== this.player || this.forces.now <= this.startHours) return;
      const id = this.forces.types.def(type).id;
      this.record.ships[id] = (this.record.ships[id] ?? 0) + n;
    };
    const prevJoin = forces.onBattleJoin;
    forces.onBattleJoin = (b, fleet, arriving) => {
      prevJoin(b, fleet, arriving);
      this.joined(b, fleet, arriving);
    };
  }

  // ── reading ──

  favouriteShips(n = 2): string[] {
    return Object.entries(this.record.ships)
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([k]) => k);
  }
  favouriteFormation(): FormationKind | null {
    return top(this.record.formations) as FormationKind | null;
  }
  favouriteLane(): string | null {
    return top(this.record.lanes);
  }
  usualReaction(): Reaction | null {
    return top(this.record.reactions) as Reaction | null;
  }
  /** The earliest year (from the campaign start) the player has attacked in past games, or null. */
  earliestAttack(): number | null {
    return this.record.firstAttack.length ? Math.min(...this.record.firstAttack) : null;
  }
  /** This game's attacks per in-world year over the last `years` (fewer early in the game). */
  aggressionRate(now: number, years: number): number {
    const span = Math.min(years * this.hoursPerYear, Math.max(now - this.startHours, this.hoursPerYear));
    const n = this.attacks.filter((h) => h > now - span).length;
    return n / (span / this.hoursPerYear);
  }

  // ── watching ──

  private joined(b: Battle, fleet: Fleet, arriving: boolean): void {
    if (fleet.side !== this.player) return;
    this.sizeAtJoin.set(`${b.id}:${fleet.id}`, this.forces.size(fleet));
    this.inBattle.set(fleet.id, b.id);
    this.battlesOf.set(fleet.id, (this.battlesOf.get(fleet.id) ?? 0) + 1);
    const plan = this.autonomy?.plan(fleet);
    if (plan) {
      this.record.formations[plan.formation] = (this.record.formations[plan.formation] ?? 0) + 1;
      this.record.doctrines[plan.doctrine] = (this.record.doctrines[plan.doctrine] ?? 0) + 1;
    }
    // The player attacks when its fleet arrives on a fight it chose: in a front it does not hold.
    if (arriving && this.forces.ownerOf(b.node) !== this.player) {
      this.attacks.push(this.forces.now);
      if (this.firstAttackHours === null) {
        this.firstAttackHours = this.forces.now;
        this.record.firstAttack.push(Math.floor((this.forces.now - this.startHours) / this.hoursPerYear));
      }
      this.onChange();
    }
  }

  /** Called each world step: lanes travelled, battles ended, and reactions to defeat. */
  observe(now: number): void {
    for (const f of this.forces.fleets) {
      if (f.side !== this.player) continue;
      const dest = f.orders[0]?.target.node;
      if (dest && this.lastDest.get(f.id) !== dest) {
        this.lastDest.set(f.id, dest);
        const front = this.forces.map.fronts.find((x) => x.id === dest);
        if (front) {
          const lane = front.lane ?? 'deep';
          this.record.lanes[lane] = (this.record.lanes[lane] ?? 0) + 1;
        }
      }
      const was = this.inBattle.get(f.id);
      if (was !== undefined && f.battle === null) {
        this.inBattle.delete(f.id);
        const start = this.sizeAtJoin.get(`${was}:${f.id}`) ?? 0;
        this.sizeAtJoin.delete(`${was}:${f.id}`);
        // A defeat: the fleet came out with less than half of what it took in.
        if (start > 0 && this.forces.size(f) < start / 2)
          this.watching.push({ fleet: f.id, size: this.forces.size(f), until: now + this.data.reactionSols * this.hoursPerSol, node: f.at.node, battles: this.battlesOf.get(f.id) ?? 0 });
      }
    }
    for (const id of [...this.inBattle.keys()]) if (!this.forces.fleet(id)) this.inBattle.delete(id);
    for (let i = this.watching.length - 1; i >= 0; i--) {
      const w = this.watching[i];
      const f = this.forces.fleet(w.fleet);
      let r: Reaction | null = null;
      if (!f) r = 'retreat';
      else if ((this.battlesOf.get(f.id) ?? 0) > w.battles) r = 'counterattack';
      else if (now >= w.until) {
        if (this.forces.size(f) > w.size) r = 'reinforce';
        else if (f.at.node !== w.node || f.transit) r = 'retreat';
        else r = 'hold';
      }
      if (!r) continue;
      this.record.reactions[r]++;
      this.watching.splice(i, 1);
      this.onChange();
    }
  }

  /** Close the game's record: its attacks per year go into the history. */
  finish(now: number): void {
    const years = Math.max(1, (now - this.startHours) / this.hoursPerYear);
    this.record.aggression.push(this.attacks.length / years);
    if (this.record.aggression.length > 50) this.record.aggression.shift();
  }
}
