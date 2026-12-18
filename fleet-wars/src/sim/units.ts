/**
 * Per-unit records (spec: Handling scale; Military, What the player sees). Every unit is a small
 * record of type, version, health and group, held in typed arrays so a side can reach 100 fleets
 * of 12,000 units. Fleets keep running counts per type so idle and travelling fleets cost almost
 * nothing: nothing here walks the unit arrays except when units are added or removed.
 */
import type { UnitDef, UnitsData } from '../data/types';

/** Type table: unit ids ↔ the byte stored in each record. */
export class UnitTypes {
  readonly defs: UnitDef[];
  private index = new Map<string, number>();
  constructor(readonly data: UnitsData) {
    this.defs = data.units;
    this.defs.forEach((d, i) => this.index.set(d.id, i));
  }
  get count(): number {
    return this.defs.length;
  }
  idx(id: string): number {
    const i = this.index.get(id);
    if (i === undefined) throw new Error(`unknown unit type ${id}`);
    return i;
  }
  def(i: number): UnitDef {
    return this.defs[i];
  }
  /** Full health of a new V1 unit. How versions map onto stats arrives with upgrades (milestone 6). */
  baseHealth(i: number): number {
    return this.defs[i].stats.health!;
  }
}

const NO_FLEET = 0xffff;

export class UnitStore {
  type: Uint8Array;
  version: Uint8Array;
  health: Float32Array;
  /** Owning fleet's slot, or 0xffff when the record is free. */
  fleet: Uint16Array;
  /** Hand-made group inside the fleet; 0 = none. */
  group: Uint16Array;
  /** 1 for a swarm drone that has split (it carries a fifth of the attack). */
  split: Uint8Array;
  private free: number[] = [];
  private top = 0;
  alive = 0;

  constructor(capacity = 1024) {
    this.type = new Uint8Array(capacity);
    this.version = new Uint8Array(capacity);
    this.health = new Float32Array(capacity);
    this.fleet = new Uint16Array(capacity).fill(NO_FLEET);
    this.group = new Uint16Array(capacity);
    this.split = new Uint8Array(capacity);
  }

  get capacity(): number {
    return this.type.length;
  }

  private grow(): void {
    const n = this.capacity * 2;
    const t = new Uint8Array(n); t.set(this.type); this.type = t;
    const v = new Uint8Array(n); v.set(this.version); this.version = v;
    const h = new Float32Array(n); h.set(this.health); this.health = h;
    const f = new Uint16Array(n).fill(NO_FLEET); f.set(this.fleet); this.fleet = f;
    const g = new Uint16Array(n); g.set(this.group); this.group = g;
    const sp = new Uint8Array(n); sp.set(this.split); this.split = sp;
  }

  add(type: number, version: number, health: number, fleet: number, group = 0): number {
    let i = this.free.pop();
    if (i === undefined) {
      if (this.top >= this.capacity) this.grow();
      i = this.top++;
    }
    this.type[i] = type;
    this.version[i] = version;
    this.health[i] = health;
    this.fleet[i] = fleet;
    this.group[i] = group;
    this.split[i] = 0;
    this.alive++;
    return i;
  }

  remove(i: number): void {
    if (this.fleet[i] === NO_FLEET) return;
    this.fleet[i] = NO_FLEET;
    this.free.push(i);
    this.alive--;
  }

  isAlive(i: number): boolean {
    return i < this.top && this.fleet[i] !== NO_FLEET;
  }

  /** Indices of the live units of one fleet (walks the store: use for panels, not per frame). */
  unitsOf(fleet: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.top; i++) if (this.fleet[i] === fleet) out.push(i);
    return out;
  }
}
