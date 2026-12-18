/**
 * Selection and the standard orders (spec: Core loop and controls).
 *
 * Left click selects, a left drag boxes own fleets, a double click selects every own fleet on
 * screen of the same type. Right click orders a move (a right drag pans instead). A, P and J arm
 * attack-move, patrol and fold/lane for the next click; S stops, H holds. Shift queues.
 * Ctrl+1..9 sets a control group, 1..9 recalls it and a double tap centres on it.
 */
import { Vector3 } from 'three';
import type { FactionId, Stance } from '../data/types';
import type { GameClock } from '../sim/clock';
import { sensorSources } from '../sim/fog';
import type { Fleet, Forces, ForcesEvent, OrderKind, Place } from '../sim/forces';
import type { Economy } from '../sim/economy';
import { nearestSystem } from '../sim/clusters';
import type { Pickable, Theater } from '../render/theater';
import { toThree } from '../render/coords';
import { el, escapeHtml, fmt } from './dom';
import type { Research } from '../sim/research';
import type { Morale } from '../sim/morale';
import type { Autonomy } from '../sim/autonomy';
import type { Covert } from '../sim/covert';
import { big } from './systemView';

type Pending = 'attackMove' | 'patrol' | 'jump' | null;

const PENDING_LABEL: Record<Exclude<Pending, null>, string> = {
  attackMove: 'Attack-move: click a target',
  patrol: 'Patrol: click the far end of the beat',
  jump: 'Fold / lane: click a destination',
};

export class CommandController {
  pending: Pending = null;
  readonly groups = new Map<number, number[]>();
  private lastRecall = { digit: 0, at: 0 };
  private box: HTMLDivElement;
  private down: { x: number; y: number; shift: boolean } | null = null;
  private toastEl: HTMLDivElement;
  private toastTimer = 0;
  onChange: () => void = () => {};
  /** Take command of a battle (opens the battle view). */
  onBattle: (id: number) => void = () => {};
  /** Open a system's system view. */
  onSystem: (node: string, sys: number) => void = () => {};
  /** Open the fleet designer (milestone 8). */
  onDesigner: (fleet: Fleet) => void = () => {};
  /** Auto and manual command (milestone 8): a direct order takes a fleet off auto. */
  autonomy: Autonomy | null = null;

  constructor(
    private theater: Theater,
    private forces: Forces,
    private clock: GameClock,
    private side: FactionId,
    uiRoot: HTMLElement,
  ) {
    this.box = el<HTMLDivElement>(`<div class="select-box hidden"></div>`);
    this.toastEl = el<HTMLDivElement>(`<div class="toast order-toast panel" style="opacity:0"></div>`);
    uiRoot.append(this.box, this.toastEl);
    const c = theater.renderer.domElement;
    c.addEventListener('pointerdown', this.onDown);
    c.addEventListener('pointerup', this.onUp);
    c.addEventListener('dblclick', this.onDouble);
    window.addEventListener('pointermove', this.onMove);
    // A box released outside the map still finishes its selection.
    window.addEventListener('pointerup', this.onWindowUp);
  }

  dispose(): void {
    const c = this.theater.renderer.domElement;
    c.removeEventListener('pointerdown', this.onDown);
    c.removeEventListener('pointerup', this.onUp);
    c.removeEventListener('dblclick', this.onDouble);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onWindowUp);
    this.box.remove();
    this.toastEl.remove();
  }

  get selection(): Fleet[] {
    return [...this.theater.selectedFleets].map((id) => this.forces.fleet(id)!).filter(Boolean);
  }
  private get ownSelection(): Fleet[] {
    return this.selection.filter((f) => f.side === this.side);
  }

  selectFleets(ids: number[], add = false): void {
    if (!add) this.theater.selectedFleets.clear();
    for (const id of ids) this.theater.selectedFleets.add(id);
    if (this.theater.selectedFleets.size) this.theater.select(null);
    this.onChange();
  }

  private local(e: MouseEvent) {
    const r = this.theater.renderer.domElement.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0 || e.altKey) return;
    const p = this.local(e);
    this.down = { ...p, shift: e.shiftKey };
  };

  private onMove = (e: PointerEvent) => {
    if (!this.down) return;
    const p = this.local(e);
    const r = this.theater.renderer.domElement.getBoundingClientRect();
    if (Math.hypot(p.x - this.down.x, p.y - this.down.y) < 6) return;
    this.box.classList.remove('hidden');
    Object.assign(this.box.style, {
      left: `${r.left + Math.min(p.x, this.down.x)}px`,
      top: `${r.top + Math.min(p.y, this.down.y)}px`,
      width: `${Math.abs(p.x - this.down.x)}px`,
      height: `${Math.abs(p.y - this.down.y)}px`,
    });
  };

  private onUp = (e: PointerEvent) => {
    const p = this.local(e);
    if (e.button === 2) {
      // A right drag was a pan (camera rig); only a still right click gives an order.
      if (this.theater.rig.panning) return;
      this.orderAt(p.x, p.y, this.pending ?? 'move', e.shiftKey);
      return;
    }
    if (e.button !== 0 || !this.down) return;
    const d = this.down;
    this.down = null;
    if (!this.box.classList.contains('hidden')) {
      this.box.classList.add('hidden');
      this.selectFleets(this.theater.fleetsInRect(d.x, d.y, p.x, p.y), d.shift);
      return;
    }
    if (this.pending) {
      this.orderAt(p.x, p.y, this.pending, e.shiftKey);
      return;
    }
    this.clickAt(p.x, p.y, e.shiftKey);
  };

  private onWindowUp = (e: PointerEvent) => {
    if (e.button !== 0 || !this.down || e.target === this.theater.renderer.domElement) return;
    const p = this.local(e);
    const d = this.down;
    this.down = null;
    if (!this.box.classList.contains('hidden')) {
      this.box.classList.add('hidden');
      this.selectFleets(this.theater.fleetsInRect(d.x, d.y, p.x, p.y), d.shift);
    }
  };

  /** Left click: a fleet, else a front, homeworld or system. */
  clickAt(x: number, y: number, shift = false): void {
    const battle = this.theater.fleetView.pickBattle(x, y, (v) => this.theater.project(v));
    if (battle !== null && this.forces.battle(battle)?.fleets && [...this.forces.battle(battle)!.fleets.values()].some((f) => f.side === this.side && !f.left)) {
      this.onBattle(battle);
      return;
    }
    const fleet = this.theater.pickFleet(x, y);
    if (fleet !== null) {
      const f = this.forces.fleet(fleet)!;
      if (f.side !== this.side) {
        this.theater.selectedFleets.clear();
        this.theater.select({ kind: 'fleet', id: `fleet:${fleet}`, fleet });
        this.onChange();
        return;
      }
      if (shift && this.theater.selectedFleets.has(fleet)) {
        this.theater.selectedFleets.delete(fleet);
        this.onChange();
      } else this.selectFleets([fleet], shift);
      return;
    }
    const hit = this.theater.pickAt(x, y);
    if (!shift) this.theater.selectedFleets.clear();
    this.theater.select(hit);
    this.onChange();
  }

  /** Double click: a front opens its region map; an own fleet selects all of its type on screen. */
  private onDouble = (e: MouseEvent) => {
    const p = this.local(e);
    const fleet = this.theater.pickFleet(p.x, p.y);
    if (fleet !== null) {
      const f = this.forces.fleet(fleet)!;
      if (f.side !== this.side) return;
      const type = this.primaryType(f);
      const w = this.theater.renderer.domElement.clientWidth, h = this.theater.renderer.domElement.clientHeight;
      const same = this.theater.fleetsInRect(0, 0, w, h).filter((id) => this.primaryType(this.forces.fleet(id)!) === type);
      this.selectFleets(same, e.shiftKey);
      return;
    }
    const hit = this.theater.pickAt(p.x, p.y);
    if (hit?.kind === 'front') this.theater.enterRegion(hit.id);
    else if (hit?.kind === 'system') this.onSystem(hit.node, hit.sys);
    else if (hit?.kind === 'homeworld') this.onSystem(hit.id, 0);
  };

  primaryType(f: Fleet): number {
    let best = -1, n = 0;
    f.counts.forEach((c, t) => {
      if (c > n) {
        n = c;
        best = t;
      }
    });
    return best;
  }

  /** Turn a pick into a place: a system as is, a front at the system nearest the fleet. */
  private placeFor(p: Pickable, fleet: Fleet): Place | null {
    if (p.kind === 'system') return { node: p.node, sys: p.sys };
    if (p.kind === 'homeworld') return p.id === 'kundal' ? null : { node: p.id, sys: 0 };
    if (p.kind === 'front') {
      const systems = this.forces.systemsOf(p.id);
      return { node: p.id, sys: nearestSystem(systems, this.forces.positionOf(fleet)) };
    }
    return null;
  }

  orderAt(x: number, y: number, kind: OrderKind | 'move' | 'jump', queue: boolean): void {
    const fleets = this.ownSelection;
    this.pending = null;
    this.onChange();
    if (!fleets.length) return;
    const hit = this.theater.pickAt(x, y);
    if (!hit) {
      this.toast('No target there. Unknown space cannot be targeted.');
      return;
    }
    let ok = 0;
    let reason = '';
    for (const f of fleets) {
      const target = this.placeFor(hit, f);
      if (!target) continue;
      const k: OrderKind = kind === 'jump' ? 'move' : (kind as OrderKind);
      const res = this.forces.issue(f, { kind: k, target }, queue);
      if (res.ok) {
        ok++;
        this.manual(f);
      }
      else reason ||= `${f.name}: ${res.reason}`;
    }
    if (reason) this.toast(reason);
    else if (ok) this.toast(`${ok > 1 ? `${ok} fleets` : fleets[0].name} ${queue ? 'queued' : 'ordered'} to ${hit.kind === 'system' ? this.forces.placeName({ node: hit.node, sys: hit.sys }) : this.forces.nodeName(hit.kind === 'fleet' ? '' : hit.id)}`, true);
    this.onChange();
  }

  /** Set the stance of every own selected fleet (also inside battles). */
  stance(s: Stance): void {
    const own = this.ownSelection;
    if (!own.length) return;
    for (const f of own) this.forces.setStance(f, s);
    this.toast(`Stance: ${STANCE_LABEL[s]}`, true);
    this.onChange();
  }

  stop(): void {
    for (const f of this.ownSelection) {
      this.forces.stop(f);
      this.manual(f);
    }
    this.onChange();
  }
  hold(): void {
    for (const f of this.ownSelection) {
      this.forces.hold(f);
      this.manual(f);
    }
    this.onChange();
  }

  /** A direct order: the fleet leaves auto until handed back. */
  private manual(f: Fleet): void {
    if (this.autonomy?.takeOver(f)) this.toast(`${f.name} is under your command. Hand it back to auto from the fleet panel.`);
  }

  /** Open the designer for the one own fleet selected; returns false when there is none. */
  openDesigner(): boolean {
    const own = this.ownSelection;
    if (own.length !== 1) {
      this.toast(own.length ? 'Select one fleet to open the designer.' : 'Select a fleet to open the designer.');
      return own.length > 0;
    }
    this.onDesigner(own[0]);
    return true;
  }
  arm(p: Pending): void {
    if (!this.ownSelection.length) return;
    this.pending = this.pending === p ? null : p;
    this.onChange();
  }

  /** Keyboard; returns true when the key was used. */
  key(e: KeyboardEvent): boolean {
    const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
    if (digit) {
      const n = Number(digit);
      if (e.ctrlKey || e.metaKey) {
        this.groups.set(n, [...this.theater.selectedFleets].filter((id) => this.forces.fleet(id)?.side === this.side));
        this.toast(`Control group ${n} set`, true);
      } else {
        const ids = (this.groups.get(n) ?? []).filter((id) => this.forces.fleet(id));
        if (!ids.length) return true;
        const now = performance.now();
        if (this.lastRecall.digit === n && now - this.lastRecall.at < 400) this.centerOn(ids);
        this.lastRecall = { digit: n, at: now };
        this.selectFleets(ids);
      }
      return true;
    }
    switch (e.code) {
      case 'KeyA':
        this.arm('attackMove');
        return true;
      case 'KeyP':
        this.arm('patrol');
        return true;
      case 'KeyJ':
        this.arm('jump');
        return true;
      case 'KeyS':
        this.stop();
        return true;
      case 'KeyH':
        this.hold();
        return true;
      case 'Enter': {
        const s = this.theater.selected;
        if (s?.kind === 'front') this.theater.enterRegion(s.id);
        else if (s?.kind === 'system') this.onSystem(s.node, s.sys);
        else if (s?.kind === 'homeworld') this.onSystem(s.id, 0);
        return true;
      }
      case 'Backspace':
        this.theater.exitRegion();
        return true;
      case 'Space': {
        // Jump to the latest alert (a battle) if there is one, else the latest report.
        const mine = this.forces.events.filter((x) => x.side === this.side);
        const ev = [...mine].reverse().find((x) => x.alert && x.battle !== undefined && this.forces.battle(x.battle)) ?? mine[mine.length - 1];
        if (ev?.battle !== undefined && this.forces.battle(ev.battle)) {
          const b = this.forces.battle(ev.battle)!;
          this.theater.focusPoint(toThree(this.forces.placePos({ node: b.node, sys: b.sys })));
        } else if (ev) this.centerOn([ev.fleet]);
        return true;
      }
      case 'Escape':
        if (this.pending) {
          this.pending = null;
          this.onChange();
          return true;
        }
        if (this.theater.selectedFleets.size) {
          this.selectFleets([]);
          return true;
        }
        if (this.theater.region && !this.theater.selected) {
          this.theater.exitRegion();
          return true;
        }
        return false;
    }
    return false;
  }

  centerOn(ids: number[]): void {
    const pts = ids.map((id) => this.forces.fleet(id)).filter((f): f is Fleet => !!f).map((f) => toThree(this.forces.positionOf(f)));
    if (!pts.length) return;
    const c = pts.reduce((a, b) => a.add(b), new Vector3()).multiplyScalar(1 / pts.length);
    this.theater.focusPoint(c);
  }

  focusPlace(p: Place): void {
    this.theater.focusPoint(toThree(this.forces.placePos(p)));
  }

  toast(text: string, good = false): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.toggle('good', good);
    this.toastEl.style.opacity = '1';
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (this.toastEl.style.opacity = '0'), 3200);
  }

  pendingLabel(): string | null {
    return this.pending ? PENDING_LABEL[this.pending] : null;
  }

  dateOf(hours: number): string {
    return this.clock.calendar.format(this.clock.calendar.dateAt(hours));
  }
}

// ───────────────────────────── panels ─────────────────────────────

const STATUS = (forces: Forces, f: Fleet): string => {
  if (f.battle !== null) return 'In battle';
  if (f.transit) return f.transit.kind === 'lane' ? 'In hyperspace' : 'Cruising';
  if (forces.recalibrating(f)) return f.legs.length ? 'Recalibrating to jump' : 'Recalibrating';
  if (f.orders[0]?.kind === 'patrol') return 'Patrolling';
  if (f.legs.length) return 'Moving';
  if (f.holding) return 'Holding';
  return 'Idle';
};

const STANCE_LABEL: Record<Stance, string> = { aggressive: 'Aggressive', defensive: 'Defensive', holdFire: 'Hold fire', evade: 'Evade' };

/** Bottom-centre fleet panel: health, cooldowns, communications and orders of the selection. */
export class FleetPanel {
  readonly root: HTMLElement;
  private lastHtml = '';
  /** Repairs, replacements and the recon line (milestone 6). */
  research: Research | null = null;
  /** Fleet morale, crews and commanders (milestone 7). */
  morale: Morale | null = null;
  /** Doctrine, goals, auto and manual (milestone 8). */
  autonomy: Autonomy | null = null;
  /** Cloaking and interdiction fields (milestone 9). */
  covert: Covert | null = null;
  constructor(private forces: Forces, private cmd: CommandController) {
    this.root = el(`<div class="selection fleet-panel panel hidden"></div>`);
    this.root.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
      const id = Number((e.target as HTMLElement).closest<HTMLElement>('[data-fleet]')?.dataset.fleet);
      if (a === 'close') cmd.selectFleets([]);
      const one = cmd.selection.length === 1 ? cmd.selection[0] : null;
      if (a === 'appoint' && one && this.morale) {
        const r = this.morale.replaceCommander(one);
        cmd.toast(r.ok ? `${this.morale.state(one).commander!.name} takes command.` : r.reason, r.ok);
        this.lastHtml = '';
        cmd.onChange();
      }
      if ((a === 'repair' || a === 'replace') && one && this.research) {
        const r = a === 'repair' ? this.research.repair(one) : this.research.replace(one);
        cmd.toast(r.ok ? (a === 'repair' ? `${one.name} docks for repairs.` : `Replacements ordered for ${one.name}.`) : r.reason);
        this.lastHtml = '';
        cmd.onChange();
      }
      if (a === 'designer' && one) cmd.onDesigner(one);
      if ((a === 'cloak' || a === 'field') && one && this.covert) {
        const r = a === 'cloak' ? this.covert.cloak(one) : this.covert.raiseField(one);
        cmd.toast(r.ok ? (a === 'cloak' ? `${one.name} cloaks. Any order uncloaks it.` : `${one.name} raises an interdiction field.`) : r.reason, r.ok);
        this.lastHtml = '';
        cmd.onChange();
      }
      if ((a === 'toauto' || a === 'tomanual') && one && this.autonomy) {
        if (a === 'toauto') this.autonomy.handBack(one);
        else this.autonomy.takeOver(one);
        cmd.toast(a === 'toauto' ? `${one.name} is on auto.` : `${one.name} is under your command.`, true);
        this.lastHtml = '';
        cmd.onChange();
      }
      if (a === 'center') cmd.centerOn(cmd.selection.map((f) => f.id));
      if (a === 'only' && id) cmd.selectFleets([id]);
      const b = Number((e.target as HTMLElement).closest<HTMLElement>('[data-battle]')?.dataset.battle);
      if (a === 'command' && b) cmd.onBattle(b);
    });
  }

  update(fleets: Fleet[], enemy: Fleet | null): void {
    const show = fleets.length > 0 || !!enemy;
    this.root.classList.toggle('hidden', !show);
    if (!show) return;
    const html = enemy ? this.enemyHtml(enemy) : fleets.length === 1 ? this.oneHtml(fleets[0]) : this.manyHtml(fleets);
    if (html !== this.lastHtml) {
      this.root.innerHTML = html;
      this.lastHtml = html;
    }
  }

  private oneHtml(f: Fleet): string {
    const fo = this.forces;
    const comms = fo.comms(f);
    const where = f.transit
      ? `${escapeHtml(fo.placeName(f.transit.from))} → ${escapeHtml(fo.placeName(f.transit.to))}<div class="sub">arrives ${this.cmd.dateOf(f.transit.arrive)}</div>`
      : escapeHtml(fo.placeName(f.at));
    const recal = f.side === 'rajian'
      ? fo.recalibrating(f)
        ? `<div class="v warn">Until ${this.cmd.dateOf(f.driveReadyAt)}</div>`
        : '<div class="v">Ready</div>'
      : '<div class="v">Never needed</div>';
    const cyc = (h: number) => `${fmt(h / fo.hoursPerCycle)} cyc.`;
    const drive = f.side === 'rajian'
      ? `<div class="stat"><div class="k">Jump budget</div><div class="v">${fmt(fo.jumpLeft(f))} of ${fmt(fo.jumpRange(f))} <small>ly</small></div><div class="bar"><i style="width:${(fo.jumpLeft(f) / fo.jumpRange(f)) * 100}%"></i></div><div class="sub">recal. ${fo.driveClass(f) === 'spacecraft' ? `${cyc(fo.recalibrationHours(f, 'fold'))} per fold · ${cyc(fo.recalibrationHours(f))} in a front` : cyc(fo.recalibrationHours(f))}</div></div>`
      : `<div class="stat"><div class="k">Drive</div><div class="v">${fmt(fo.driveSpeed(f))}× light <small>· hyperlanes cut distance ${fmt(fo.balance.movement.helian.laneDistanceCut)}×</small></div></div>`;
    const rows: string[] = [];
    const store = fo.stores[f.side];
    f.counts.forEach((n, t) => {
      if (!n) return;
      const d = fo.types.def(t);
      // Health from the per-unit records.
      let hp = 0;
      let vSum = 0;
      for (const i of store.unitsOf(f.id)) if (store.type[i] === t) {
        hp += store.health[i];
        vSum += store.version[i];
      }
      let max = 0;
      for (const i of store.unitsOf(f.id)) if (store.type[i] === t) max += fo.stat(t, store.version[i], 'health') / (store.split[i] ? 5 : 1);
      const pct = (hp / Math.max(1, max)) * 100;
      const recon = d.id === 'recon' && this.research;
      const label = recon ? this.research!.reconName(Math.round(vSum / n)) : d.name;
      rows.push(`<tr><td>${escapeHtml(label)}${d.carriable ? ' <span class="muted">· strike craft</span>' : ''}</td><td class="mono">${fmt(n)}</td><td class="mono">${recon ? '—' : `V${fmt(vSum / n)}`}</td>
        <td><div class="bar hp"><i style="width:${pct}%"></i></div></td><td class="mono">${fmt(d.sensorLy * (d.sensorLy ? fo.sensorBoost(f) : 1))} ly</td></tr>`);
    });
    const orders = f.orders.length
      ? f.orders.map((o) => `<li>${o.kind === 'attackMove' ? 'Attack-move' : o.kind === 'patrol' ? 'Patrol' : 'Move'} to ${escapeHtml(fo.placeName(o.target))}</li>`).join('')
      : '<li class="muted">No orders</li>';
    const note = fo.isUncarried(f) ? '<div class="effect">Strike craft without a carrier: one front per order (warships are in service).</div>' : '';
    return `
      <div class="head">
        <div class="title">${escapeHtml(f.name)}<span class="id">${f.side === 'rajian' ? 'Warp fold' : 'Hyperlane'}</span></div>
        <div class="tags"><span class="tag ${f.side}">${STATUS(fo, f)}</span><span class="tag ${comms.linked ? '' : 'warn'}">${comms.linked ? 'Comms' : 'No comms'}</span>
        <button class="btn icon" data-a="close" title="Deselect (Esc)">✕</button></div>
      </div>
      <div class="grid">
        <div class="stat" style="grid-column: span 2"><div class="k">Location</div><div class="v">${where}</div></div>
        <div class="stat"><div class="k">Drive recalibration</div>${recal}</div>
        ${drive}
        <div class="stat"><div class="k">Communications</div><div class="v">${comms.linked ? `via ${escapeHtml(comms.via!)}` : 'Out of range'}</div></div>
      </div>
      ${this.commandHtml(f)}${this.autoHtml(f)}
      <table class="units"><tr><th>Ship</th><th>Count</th><th>Ver.</th><th>Health</th><th>Sensor</th></tr>${rows.join('')}</table>
      <ul class="orders">${orders}</ul>${note}${this.yardHtml(f)}
      <div class="actions">${f.battle !== null ? `<button class="btn primary" data-a="command" data-battle="${f.battle}">Take command</button>` : ''}<button class="btn" data-a="center">Center view</button>${this.covertHtml(f)}<span class="stance-now">Stance · ${STANCE_LABEL[f.stance]}${f.cloaked ? ' · <b class="cloaked">Cloaked</b>' : ''}</span></div>`;
  }

  /** Cloak (Rajian) and interdiction field (Helian), shown once researched (milestone 9). */
  private covertHtml(f: Fleet): string {
    const cv = this.covert;
    if (!cv) return '';
    if (f.side === 'rajian') {
      if (!cv.research.has('rajian', cv.data.cloakTech) || f.cloaked) return '';
      const block = cv.cloakBlock(f);
      return `<button class="btn" data-a="cloak" ${block ? `disabled title="${escapeHtml(block)}"` : 'title="Hold still, unseen beyond a short sensor radius, and spring on whatever arrives. Any order uncloaks."'}>Cloak</button>`;
    }
    if (!cv.research.has('helian', cv.data.interdictionTech)) return '';
    const field = f.transit ? undefined : cv.fieldAt(f.at.node);
    if (field) return `<span class="small muted">Interdiction field until ${this.cmd.dateOf(field.until)}</span>`;
    const block = cv.fieldBlock(f);
    return `<button class="btn" data-a="field" ${block ? `disabled title="${escapeHtml(block)}"` : `title="No Rajian fold can land in this front for ${cv.data.fieldYears} years. ${cv.data.fieldEnergy.toLocaleString('en-US')} energy."`}>Interdiction field</button>`;
  }

  /** Auto or manual, doctrine and the goal in hand (spec: Fleet doctrines and automation). */
  private autoHtml(f: Fleet): string {
    const au = this.autonomy;
    if (!au) return '';
    const p = au.plan(f);
    const doc = au.doctrineOf(f);
    const goal = p.goals.length ? p.goals[p.goalIndex % p.goals.length] : null;
    const verb: Record<string, string> = { take: 'Take', hold: 'Hold', patrol: 'Patrol', raid: 'Raid' };
    const plan = goal ? `${verb[goal.kind]} ${escapeHtml(this.forces.nodeName(goal.node))}${goal.to ? ` ↔ ${escapeHtml(this.forces.nodeName(goal.to))}` : ''}` : 'No goals';
    const comp = p.composition.size ? ` · ${Math.round(au.strengthShare(f) * 100)}% of composition` : '';
    return `<div class="auto-box">
      <span class="tag ${p.auto ? 'auto' : 'warn'}" title="${p.auto ? 'Pursues its goals and runs its plays by itself' : 'Waits for your orders'}">${p.auto ? 'Auto' : 'Manual'}</span>
      <span class="small"><b>${escapeHtml(doc.label)}</b> · ${plan}${comp}${p.plays.length ? ` · ${p.plays.length} play${p.plays.length === 1 ? '' : 's'}` : ''}</span>
      <span class="grow"></span>
      <button class="btn sm" data-a="${p.auto ? 'tomanual' : 'toauto'}">${p.auto ? 'Take over' : 'Hand back to auto'}</button>
      <button class="btn sm primary" data-a="designer" title="Formation, plays, doctrine, goals, composition (D)">Designer <kbd>D</kbd></button>
    </div>`;
  }

  /** Commander, crews and morale (spec: Fleet commanders; Morale; Training; signature rules). */
  private commandHtml(f: Fleet): string {
    const m = this.morale;
    if (!m) return '';
    const st = m.state(f);
    const c = st.commander;
    const edge = m.edge(f.id, f.counts.findIndex((n) => n > 0));
    const base = m.baseOf(f);
    const drift = m.fleetDrift(f);
    const streak = c && c.streak ? (c.streak > 0 ? `${c.streak} win${c.streak === 1 ? '' : 's'} in a row` : `${-c.streak} loss${c.streak === -1 ? '' : 'es'} in a row`) : '';
    const cost = m.replaceCost(f.side);
    const block = c ? null : m.replaceBlock(f);
    const sig =
      f.side === 'rajian'
        ? m.inComms(f) ? '' : '<span class="tag warn" title="Out of command range: 80% attack, 90% defense">Out of command range</span>'
        : m.linked(f) ? '<span class="tag" title="Strike craft near a command ship: +15% attack and speed">Swarm link</span>' : f.counts.some((n, t) => n > 0 && this.forces.types.def(t).carriable) ? '<span class="tag warn" title="No command ship: strike craft lose the swarm link">No swarm link</span>' : '';
    return `<div class="command-box">
      <div class="cmdr">${c ? `<b>${escapeHtml(m.rankName(c))} ${escapeHtml(c.name)}</b><span class="muted small">${c.wins}/${c.battles} won${streak ? ` · ${streak}` : ''}</span>` : `<b class="warn">No commander</b> <button class="btn mini-ok ${block ? '' : 'primary'}" data-a="appoint" ${block ? `disabled title="${escapeHtml(block)}"` : ''}>Appoint · ${big(cost.capital)} UC · ${fmt(cost.influence)} inf</button>`}</div>
      <div class="grid3">
        <div class="stat"><div class="k">Morale</div><div class="v">${fmt(st.morale * 100)}% <small class="${drift < 0 ? 'warn' : 'muted'}">${drift >= 0 ? '▲' : '▼'}</small></div><div class="bar morale"><i style="width:${st.morale * 100}%"></i></div></div>
        <div class="stat"><div class="k">Crew</div><div class="v">${m.gradeName(st.grade)} <small class="muted">${fmt(st.grade, 1)}</small></div></div>
        <div class="stat"><div class="k">Combat edge</div><div class="v mono">${fmt(edge.attack * 100)}%</div></div>
      </div>
      <div class="muted small">${base ? `Base: ${escapeHtml(base.s.name)} · ${fmt(base.d)} ly` : 'No base: no held yard or depot'}${base && base.d > m.data.fleet.homeRangeLy ? ` · beyond home range ${fmt(st.away / this.forces.hoursPerYear, 1)} yr` : ''} ${sig}</div>
    </div>`;
  }

  /** Repairs and replacements when the fleet sits at its own world or station (spec: Repair and replacement). */
  private yardHtml(f: Fleet): string {
    const r = this.research;
    if (!r) return '';
    const parts: string[] = [];
    const study = r.studyOf(f);
    if (study) parts.push(`<div class="effect">${r.now < study.arrive ? `Flying to ${escapeHtml(study.name)}` : `Studying ${escapeHtml(study.name)}`} · done ${this.cmd.dateOf(study.done)}</div>`);
    const job = r.repairJob(f);
    if (job) parts.push(`<div class="effect">Repairs ${fmt((job.healed / Math.max(1, job.total)) * 100)}% · leaving the yard ends them and refunds the rest.</div>`);
    const lost = r.lostShips(f).reduce((n, l) => n + l.count, 0);
    if (r.yardFor(f) && !f.transit) {
      const rq = r.repairQuote(f);
      const rb = r.repairBlock(f);
      const pq = r.replaceQuote(f);
      const pb = r.replaceBlock(f);
      const money = (c: { capital: number; materials: number }) => `${big(c.capital)} UC · ${big(c.materials)} kt`;
      if (!job && rq && rq.ships) parts.push(`<button class="btn ${rb ? '' : 'primary'}" data-a="repair" ${rb ? 'disabled' : ''} title="${escapeHtml(rb ?? '10% of the ship cost × damage')}">Repair ${rq.ships} · ${money(rq.cost)}</button>`);
      if (lost && pq) parts.push(`<button class="btn ${pb ? '' : 'primary'}" data-a="replace" ${pb ? 'disabled' : ''} title="${escapeHtml(pb ?? `50% of the lost ships' cost; ready in ${Math.ceil(pq.hours)} h`)}">Replace ${pq.ships} lost · ${money(pq.cost)}</button>`);
    } else if (lost) parts.push(`<div class="muted small">${lost} lost ship${lost === 1 ? '' : 's'}: replace at a shipyard.</div>`);
    return parts.length ? `<div class="yard">${parts.join('')}</div>` : '';
  }

  private manyHtml(fleets: Fleet[]): string {
    const total = fleets.reduce((s, f) => s + this.forces.size(f), 0);
    return `
      <div class="head"><div class="title">${fleets.length} fleets<span class="id">${fmt(total)} ships</span></div>
      <div class="tags"><button class="btn icon" data-a="close">✕</button></div></div>
      <table class="units">${fleets
        .map((f) => `<tr data-fleet="${f.id}" data-a="only" class="clickable"><td>${escapeHtml(f.name)}</td><td class="mono">${fmt(this.forces.size(f))}</td><td>${STATUS(this.forces, f)}</td><td>${escapeHtml(this.forces.placeName(f.transit?.to ?? f.at))}</td></tr>`)
        .join('')}</table>
      <div class="actions"><button class="btn" data-a="center">Center view</button></div>`;
  }

  private enemyHtml(f: Fleet): string {
    const n = this.forces.size(f);
    return `
      <div class="head"><div class="title">Contact<span class="id">${f.side === 'rajian' ? 'Rajian' : 'Helian'} ships</span></div>
      <div class="tags"><span class="tag ${f.side}">Enemy</span><button class="btn icon" data-a="close">✕</button></div></div>
      <div class="grid"><div class="stat"><div class="k">Ships sighted</div><div class="v">${fmt(n)}</div></div>
      <div class="stat" style="grid-column: span 3"><div class="k">Position</div><div class="v">${escapeHtml(f.transit ? `Underway toward ${this.forces.nodeName(f.transit.to.node)}` : this.forces.placeName(f.at))}</div></div></div>`;
  }
}

/** Left edge: every own fleet with its status and location. */
export class FleetList {
  readonly root: HTMLElement;
  private lastHtml = '';
  constructor(private forces: Forces, private side: FactionId, cmd: CommandController, private theater: Theater) {
    this.root = el(`<div class="fleet-list panel"><h3>Fleets</h3><div class="rows"></div></div>`);
    this.root.addEventListener('click', (e) => {
      const id = Number((e.target as HTMLElement).closest<HTMLElement>('[data-fleet]')?.dataset.fleet);
      if (id) cmd.selectFleets([id], (e as MouseEvent).shiftKey);
    });
    this.root.addEventListener('dblclick', (e) => {
      const id = Number((e.target as HTMLElement).closest<HTMLElement>('[data-fleet]')?.dataset.fleet);
      if (id) cmd.centerOn([id]);
    });
  }
  update(): void {
    const rows = this.forces.fleets
      .filter((f) => f.side === this.side && this.forces.size(f) > 0)
      .map((f) => {
        const sel = this.theater.selectedFleets.has(f.id);
        const comms = this.forces.comms(f).linked;
        const loc = f.transit ? `→ ${this.forces.nodeName(f.transit.to.node)}` : this.forces.nodeName(f.at.node);
        return `<div class="row ${sel ? 'sel' : ''}" data-fleet="${f.id}"><span class="n" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span><span class="c mono">${fmt(this.forces.size(f))}</span>
          <span class="s">${STATUS(this.forces, f)}${comms ? '' : ' · <b class="warn">no comms</b>'}</span><span class="l">${escapeHtml(loc)}</span></div>`;
      })
      .join('');
    if (rows !== this.lastHtml) {
      this.root.querySelector('.rows')!.innerHTML = rows;
      this.lastHtml = rows;
    }
  }
}

/** Bottom right: order buttons for the selection. */
export class CommandCard {
  readonly root: HTMLElement;
  constructor(private cmd: CommandController, private side: FactionId) {
    this.root = el(`
      <div class="command-card panel">
        <div class="pending mono"></div>
        <div class="buttons">
          <button class="btn" data-o="move" title="Right click a target">Move<kbd>RMB</kbd></button>
          <button class="btn" data-o="attackMove" title="Attack-move (A)">Attack<kbd>A</kbd></button>
          <button class="btn" data-o="stop" title="Stop (S)">Stop<kbd>S</kbd></button>
          <button class="btn" data-o="hold" title="Hold (H)">Hold<kbd>H</kbd></button>
          <button class="btn" data-o="patrol" title="Patrol (P)">Patrol<kbd>P</kbd></button>
          <button class="btn" data-o="jump" title="${side === 'rajian' ? 'Fold jump' : 'Enter lane'} (J)">${side === 'rajian' ? 'Fold' : 'Lane'}<kbd>J</kbd></button>
        </div>
        <div class="buttons stances">
          <button class="btn" data-st="aggressive" title="Aggressive: hunt anything in the system">Aggr.</button>
          <button class="btn" data-st="defensive" title="Defensive: hold the line, answer any fire">Def.</button>
          <button class="btn" data-st="holdFire" title="Hold fire: never shoot, start no battle">Hold fire</button>
          <button class="btn" data-st="evade" title="Evade: keep away and slip out of battles">Evade</button>
        </div>
      </div>`);
    this.root.addEventListener('click', (e) => {
      const o = (e.target as HTMLElement).closest<HTMLElement>('[data-o]')?.dataset.o;
      if (o === 'stop') cmd.stop();
      else if (o === 'hold') cmd.hold();
      else if (o === 'attackMove' || o === 'patrol' || o === 'jump') cmd.arm(o);
      else if (o === 'move') cmd.toast('Right click a front, system or homeworld');
      const st = (e.target as HTMLElement).closest<HTMLElement>('[data-st]')?.dataset.st as Stance | undefined;
      if (st) cmd.stance(st);
    });
  }
  update(hasOwn: boolean): void {
    this.root.classList.toggle('disabled', !hasOwn);
    const label = this.cmd.pendingLabel();
    const p = this.root.querySelector('.pending')!;
    p.textContent = label ?? (hasOwn ? 'Orders · Shift queues' : 'Select a fleet');
    p.classList.toggle('armed', !!label);
    this.root.querySelectorAll<HTMLButtonElement>('[data-o]').forEach((b) => b.classList.toggle('active', b.dataset.o === this.cmd.pending));
    const own = this.cmd.selection.filter((f) => f.side === this.side);
    const st = own.length && own.every((f) => f.stance === own[0].stance) ? own[0].stance : null;
    this.root.querySelectorAll<HTMLButtonElement>('[data-st]').forEach((b) => b.classList.toggle('active', b.dataset.st === st));
  }
}

/** Right edge: recent fleet reports. */
export class EventLog {
  readonly root: HTMLElement;
  private shown = '';
  /** Automated fleets' reports (milestone 8). */
  autonomy: { events: { hours: number; side: FactionId; fleet: number; text: string; place?: Place; battle?: number }[] } | null = null;
  /** Campaign reports: acts, objectives, anchor battles, contact and the war's end (milestone 10). */
  campaign: { events: { hours: number; side: FactionId; text: string; place?: Place; alert?: boolean; battle?: number }[] } | null = null;
  /** Cloak and interdiction reports (milestone 9). */
  covert: { events: { hours: number; side: FactionId; text: string; place?: Place }[] } | null = null;
  /** Morale and commander reports (milestone 7). */
  morale: { events: { hours: number; side: FactionId; text: string; place?: Place; alert?: boolean }[] } | null = null;
  /** Research, standing and yard reports (milestone 6). */
  research: { events: { hours: number; side: FactionId; text: string; place?: Place }[] } | null = null;
  /** Ground war and Astrovalent reports (milestone 5). */
  frontier: { events: { hours: number; side: FactionId; text: string; place?: Place; alert?: boolean; ground?: number }[] } | null = null;
  constructor(private forces: Forces, private side: FactionId, private cmd: CommandController, private economy?: Economy) {
    this.root = el(`<div class="event-log panel"><h3>Reports</h3><div class="items"></div></div>`);
    this.root.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const item = t.closest<HTMLElement>('.item');
      if (!item) return;
      const battle = item.dataset.battle !== undefined ? Number(item.dataset.battle) : null;
      if (t.closest('[data-a="command"]') && battle !== null) {
        cmd.onBattle(battle);
        return;
      }
      if (t.closest('[data-a="world"]') && item.dataset.node) {
        cmd.onSystem(item.dataset.node, Number(item.dataset.sys));
        return;
      }
      const b = battle !== null ? forces.battle(battle) : undefined;
      if (item.dataset.node) cmd.focusPlace({ node: item.dataset.node, sys: Number(item.dataset.sys) });
      else if (b) cmd.focusPlace({ node: b.node, sys: b.sys });
      else if (forces.fleet(Number(item.dataset.fleet))) cmd.centerOn([Number(item.dataset.fleet)]);
    });
  }
  update(): void {
    const eco = (this.economy?.events ?? []).filter((e) => e.side === this.side).map((e) => ({ hours: e.hours, side: e.side, fleet: -1, text: e.text, place: e.place }));
    const fr = (this.frontier?.events ?? []).filter((e) => e.side === this.side).map((e) => ({ hours: e.hours, side: e.side, fleet: -1, text: e.text, place: e.place, alert: e.alert, ground: e.ground }));
    const rs = (this.research?.events ?? []).filter((e) => e.side === this.side).map((e) => ({ hours: e.hours, side: e.side, fleet: -1, text: e.text, place: e.place }));
    const mo = (this.morale?.events ?? []).filter((e) => e.side === this.side).map((e) => ({ hours: e.hours, side: e.side, fleet: -1, text: e.text, place: e.place, alert: e.alert }));
    const au = (this.autonomy?.events ?? []).filter((e) => e.side === this.side).map((e) => ({ hours: e.hours, side: e.side, fleet: e.fleet, text: e.text, place: e.place, battle: e.battle }));
    const cv = (this.covert?.events ?? []).filter((e) => e.side === this.side).map((e) => ({ hours: e.hours, side: e.side, fleet: -1, text: e.text, place: e.place }));
    const cp = (this.campaign?.events ?? []).filter((e) => e.side === this.side).map((e) => ({ hours: e.hours, side: e.side, fleet: -1, text: e.text, place: e.place, alert: e.alert, battle: e.battle }));
    const mine = [...this.forces.events.filter((e) => e.side === this.side), ...eco, ...fr, ...rs, ...mo, ...au, ...cv, ...cp].sort((a, b) => a.hours - b.hours) as (ForcesEvent & { place?: Place; ground?: number })[];
    const tail = mine.slice(-6);
    const key = tail.map((e) => `${e.hours}|${e.text}|${e.battle !== undefined && !!this.forces.battle(e.battle)}`).join('#');
    if (key === this.shown) return;
    this.shown = key;
    this.root.classList.toggle('hidden', mine.length === 0);
    this.root.querySelector('.items')!.innerHTML = mine
      .slice(-6)
      .reverse()
      .map((e) => {
        const live = e.alert && e.battle !== undefined && !!this.forces.battle(e.battle);
        const place = e.place ? ` data-node="${e.place.node}" data-sys="${e.place.sys}"` : '';
        return `<div class="item${e.alert ? ' alert' : ''}"${place} data-fleet="${e.fleet}"${e.battle !== undefined ? ` data-battle="${e.battle}"` : ''}><span class="mono">${this.cmd.dateOf(e.hours)}</span>${escapeHtml(e.text)}${live ? ` <button class="btn mini" data-a="command">Take command</button>` : ''}${e.ground !== undefined && e.place ? ` <button class="btn mini" data-a="world">World panel</button>` : ''}</div>`;
      })
      .join('');
  }
}

/** Which fleets the viewing side can see right now. */
export function visibleFleets(forces: Forces, theater: Theater, side: FactionId, reveal: boolean): Set<number> {
  const out = new Set<number>();
  const sources = [...theaterSources(theater, side)];
  for (const f of forces.fleets) if (reveal || forces.canSee(side, f, sources)) out.add(f.id);
  return out;
}

function theaterSources(theater: Theater, side: FactionId) {
  return [...sensorSources(theater.map!, theater.data!, side), ...theater.extraSources(side)];
}
