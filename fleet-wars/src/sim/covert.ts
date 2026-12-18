/**
 * Cloaking and interdiction fields (spec: Enemy AI personalities; Fog of war → Hiding; milestone 9).
 *
 * The Rajian personality ambushes from cloak and the Helian one places interdiction fields on lane
 * keys. Neither had a rule of its own before; both are proposed here and open to the player too.
 *
 *  - Cloak (Rajian, after Early cloaking): a fleet holding still cloaks. It cannot be seen from
 *    outside a short detection radius of an enemy sensor source (nor where Sirensight Wrems watch),
 *    it springs on anything that arrives, and its squads are seen at the stealth distance until they
 *    first fire. Any order uncloaks it.
 *  - Interdiction (Helian, after Gravitic warp interdiction): a fleet raises a field over its front
 *    for energy; for some years no Rajian fold can land in or pass through that front.
 */
import type { AiData, FactionId } from '../data/types';
import type { Economy } from './economy';
import { ENEMY, type Fleet, type Forces, type OrderResult, type Place } from './forces';
import type { Frontier } from './frontier';
import type { Research } from './research';
import { dist } from './vec';

export interface Field {
  side: FactionId;
  node: string;
  until: number;
}

export interface CovertEvent {
  hours: number;
  side: FactionId;
  text: string;
  place?: Place;
}

export class Covert {
  readonly fields: Field[] = [];
  readonly events: CovertEvent[] = [];
  now = 0;

  constructor(
    readonly forces: Forces,
    readonly economy: Economy,
    readonly research: Research,
    readonly frontier: Frontier | null,
    readonly data: AiData['covert'],
  ) {
    this.now = forces.now;
    forces.cloakSeen = (side, fleet, sources) => {
      const p = forces.positionOf(fleet);
      if (this.frontier && !fleet.transit && this.frontier.liveEffect(fleet.at.node, fleet.at.sys, 'revealsCloaked') > 0) return true;
      return sources.some((s) => dist(s.pos, p) <= data.cloakDetectLy) || forces.fleets.some((o) => o.side === side && !o.transit && !fleet.transit && o.at.node === fleet.at.node && o.at.sys === fleet.at.sys);
    };
    forces.interdicted = (side, node) => this.fields.some((f) => f.node === node && f.side !== side && f.until > this.now);
  }

  // ── cloak ──

  cloakBlock(fleet: Fleet): string | null {
    if (fleet.side !== 'rajian') return 'Only Rajian ships cloak.';
    if (!this.research.has('rajian', this.data.cloakTech)) return `Needs ${this.research.node('rajian', this.data.cloakTech).name}.`;
    if (fleet.transit || fleet.legs.length) return 'A fleet cloaks only while holding still.';
    if (fleet.battle !== null) return 'Not in battle.';
    if (fleet.cloaked) return 'Already cloaked.';
    return null;
  }

  cloak(fleet: Fleet): OrderResult {
    const block = this.cloakBlock(fleet);
    if (block) return { ok: false, reason: block };
    this.forces.stop(fleet);
    fleet.cloaked = true;
    this.log(fleet.side, `${fleet.name} cloaks at ${this.forces.placeName(fleet.at)}.`, fleet.at);
    return { ok: true };
  }

  uncloak(fleet: Fleet): void {
    fleet.cloaked = false;
  }

  // ── interdiction ──

  fieldAt(node: string): Field | undefined {
    return this.fields.find((f) => f.node === node && f.until > this.now);
  }

  fieldBlock(fleet: Fleet): string | null {
    if (fleet.side !== 'helian') return 'Only Helian fleets raise interdiction fields.';
    if (!this.research.has('helian', this.data.interdictionTech)) return `Needs ${this.research.node('helian', this.data.interdictionTech).name}.`;
    if (fleet.transit) return 'The fleet must be in a front.';
    if (!this.forces.map.fronts.some((f) => f.id === fleet.at.node)) return 'Fields are raised over fronts.';
    if (this.fieldAt(fleet.at.node)) return 'A field already covers this front.';
    if (this.economy.stocks[fleet.side].energy < this.data.fieldEnergy) return `Needs ${this.data.fieldEnergy.toLocaleString('en-US')} energy.`;
    return null;
  }

  raiseField(fleet: Fleet): OrderResult {
    const block = this.fieldBlock(fleet);
    if (block) return { ok: false, reason: block };
    this.economy.draw(fleet.side, { materials: 0, capital: 0, energy: this.data.fieldEnergy });
    const until = this.now + this.data.fieldYears * this.economy.hoursPerYear;
    this.fields.push({ side: fleet.side, node: fleet.at.node, until });
    const name = this.forces.nodeName(fleet.at.node);
    this.log(fleet.side, `${fleet.name} raises a gravitic interdiction field over ${name} for ${this.data.fieldYears} years.`, fleet.at);
    this.log(ENEMY[fleet.side], `An interdiction field covers ${name}: no fold can land there.`, fleet.at);
    return { ok: true };
  }

  advance(hours: number): void {
    this.now = hours;
    for (let i = this.fields.length - 1; i >= 0; i--) {
      const f = this.fields[i];
      if (f.until > hours) continue;
      this.fields.splice(i, 1);
      this.log(f.side, `The interdiction field over ${this.forces.nodeName(f.node)} fades.`);
    }
  }

  private log(side: FactionId, text: string, place?: Place): void {
    this.events.push({ hours: this.now, side, text, place: place ? { ...place } : undefined });
    if (this.events.length > 200) this.events.shift();
  }
}
