/**
 * The battle view (spec: Battles). A commander can take any battle their forces are in and fight
 * it by hand: the world clock gives way to the battle clock, the battle space is drawn from above
 * in battle units, and squads take orders directly. The same sim runs whether or not anyone is
 * watching, so handing back to auto changes nothing but who gives the orders.
 *
 * Left click or drag selects own squads; right click an enemy squad to attack it, or empty space
 * to move there. The wheel zooms, a right drag pans. Stance buttons apply to the selection (or to
 * every own squad when nothing is selected).
 */
import type { FactionId, Stance } from '../data/types';
import type { Battle, Squad } from '../sim/battle';
import type { GameClock } from '../sim/clock';
import type { Forces } from '../sim/forces';
import type { Autonomy } from '../sim/autonomy';
import { el, escapeHtml, fmt } from './dom';

const STANCES: { id: Stance; label: string; key: string; tip: string }[] = [
  { id: 'aggressive', label: 'Aggressive', key: 'Q', tip: 'Hunt anything in the system' },
  { id: 'defensive', label: 'Defensive', key: 'W', tip: 'Hold near the line; answer any fire' },
  { id: 'holdFire', label: 'Hold fire', key: 'E', tip: 'Never shoot' },
  { id: 'evade', label: 'Evade', key: 'R', tip: 'Keep away; slip out once clear' },
];

const COLORS: Record<FactionId, string> = { rajian: '#ffb648', helian: '#46c8ff' };

export class BattleView {
  readonly root: HTMLElement;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private battle: Battle | null = null;
  private selected = new Set<number>();
  /** View: centre in BU and pixels per BU. */
  private cx = 0;
  private cy = 0;
  private zoom = 12;
  private drag: { x: number; y: number; button: number; moved: boolean; cx: number; cy: number } | null = null;
  private box: { x0: number; y0: number; x1: number; y1: number } | null = null;
  private lastHud = '';
  private moveMarks: { x: number; y: number; t: number }[] = [];
  onClose: () => void = () => {};
  /** Saved plays of the fleets in this battle (milestone 8). */
  autonomy: Autonomy | null = null;
  private lastPlays = '';

  constructor(
    private forces: Forces,
    private clock: GameClock,
    private side: FactionId,
  ) {
    this.root = el(`
      <div class="battle-view hidden">
        <canvas class="battle-canvas"></canvas>
        <div class="battle-top panel">
          <div class="where"></div>
          <div class="strength"></div>
          <button class="btn primary" data-a="auto" title="Hand the battle back to the automatic commander (Esc)">Hand back to auto</button>
        </div>
        <div class="battle-bottom panel">
          <div class="sel"></div>
          <div class="stances">${STANCES.map((s) => `<button class="btn" data-s="${s.id}" title="${s.tip} (${s.key})">${s.label}<kbd>${s.key}</kbd></button>`).join('')}</div>
          <div class="plays"></div>
          <div class="hint mono">LMB select · drag box · RMB enemy: attack · RMB space: move · wheel zoom · RMB drag pan</div>
        </div>
        <div class="battle-end panel hidden"></div>
      </div>`);
    this.canvas = this.root.querySelector('canvas')!;
    this.g = this.canvas.getContext('2d')!;
    this.root.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const a = t.closest<HTMLElement>('[data-a]')?.dataset.a;
      const s = t.closest<HTMLElement>('[data-s]')?.dataset.s as Stance | undefined;
      if (a === 'auto' || a === 'return') this.close();
      if (s) this.stance(s);
      const play = t.closest<HTMLElement>('[data-play]');
      if (play) this.callPlay(Number(play.dataset.fleet), Number(play.dataset.play));
    });
    this.canvas.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get open(): boolean {
    return this.battle !== null;
  }
  get battleId(): number | null {
    return this.battle?.id ?? null;
  }

  dispose(): void {
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    this.root.remove();
  }

  /** Take command of a battle the side has forces in. */
  show(id: number): boolean {
    const b = this.forces.battle(id);
    if (!b || b.outcome || ![...b.fleets.values()].some((f) => f.side === this.side && !f.left)) return false;
    this.battle = b;
    b.manual = true;
    b.manualSide = this.side;
    this.lastPlays = '';
    this.selected.clear();
    const c = b.centroid(this.side) ?? [0, 0, 0];
    const e = b.centroid(b.otherSide(this.side)) ?? c;
    this.cx = (c[0] + e[0]) / 2;
    this.cy = (c[1] + e[1]) / 2;
    this.zoom = 12;
    this.root.classList.remove('hidden');
    this.root.querySelector('.battle-end')!.classList.add('hidden');
    this.clock.setMode('battle');
    this.lastHud = '';
    return true;
  }

  close(): void {
    if (this.battle) {
      this.battle.manual = false;
      this.battle.manualSide = null;
    }
    this.battle = null;
    this.root.classList.add('hidden');
    this.clock.setMode('world');
    this.onClose();
  }

  /** Keyboard while the view is open; returns true when used. */
  key(e: KeyboardEvent): boolean {
    if (!this.battle) return false;
    if (e.code === 'Escape') {
      if (this.selected.size) this.selected.clear();
      else this.close();
      return true;
    }
    const st = STANCES.find((s) => `Key${s.key}` === e.code);
    if (st) {
      this.stance(st.id);
      return true;
    }
    if (e.code === 'KeyA' && (e.ctrlKey || e.metaKey)) {
      for (const q of this.own()) this.selected.add(q.id);
      return true;
    }
    return false;
  }

  private own(): Squad[] {
    const b = this.battle!;
    return b.squads.filter((q) => q.side === this.side && b.present(q));
  }

  private stance(s: Stance): void {
    const b = this.battle;
    if (!b) return;
    const ids = this.selected.size ? [...this.selected] : this.own().map((q) => q.id);
    b.setSquadStance(ids, s);
  }

  // ───────────────────────────── input ─────────────────────────────

  private toBU(px: number, py: number): [number, number] {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    return [this.cx + (px - w / 2) / this.zoom, this.cy - (py - h / 2) / this.zoom];
  }
  private toPx(x: number, y: number): [number, number] {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    return [w / 2 + (x - this.cx) * this.zoom, h / 2 - (y - this.cy) * this.zoom];
  }
  private local(e: MouseEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  /** The squad drawn under a screen point (own or detected enemy). */
  private squadAt(px: number, py: number): Squad | null {
    const b = this.battle!;
    let best: Squad | null = null, bd = 16;
    for (const q of b.squads) {
      if (!b.present(q) || (q.side !== this.side && !b.detected(this.side, q))) continue;
      const [x, y] = this.toPx(q.pos[0], q.pos[1]);
      const d = Math.hypot(x - px, y - py);
      if (d < bd) (bd = d), (best = q);
    }
    return best;
  }

  private onDown = (e: PointerEvent) => {
    if (!this.battle) return;
    const [x, y] = this.local(e);
    this.drag = { x, y, button: e.button, moved: false, cx: this.cx, cy: this.cy };
  };

  private onMove = (e: PointerEvent) => {
    if (!this.drag || !this.battle) return;
    const [x, y] = this.local(e);
    if (Math.hypot(x - this.drag.x, y - this.drag.y) > 5) this.drag.moved = true;
    if (!this.drag.moved) return;
    if (this.drag.button === 2) {
      this.cx = this.drag.cx - (x - this.drag.x) / this.zoom;
      this.cy = this.drag.cy + (y - this.drag.y) / this.zoom;
    } else if (this.drag.button === 0) this.box = { x0: this.drag.x, y0: this.drag.y, x1: x, y1: y };
  };

  private onUp = (e: PointerEvent) => {
    const d = this.drag;
    this.drag = null;
    if (!d || !this.battle) return;
    const b = this.battle;
    const [x, y] = this.local(e);
    if (d.button === 0) {
      if (this.box) {
        const [x0, x1] = [Math.min(this.box.x0, this.box.x1), Math.max(this.box.x0, this.box.x1)];
        const [y0, y1] = [Math.min(this.box.y0, this.box.y1), Math.max(this.box.y0, this.box.y1)];
        if (!e.shiftKey) this.selected.clear();
        for (const q of this.own()) {
          const [px, py] = this.toPx(q.pos[0], q.pos[1]);
          if (px >= x0 && px <= x1 && py >= y0 && py <= y1) this.selected.add(q.id);
        }
        this.box = null;
        return;
      }
      const q = this.squadAt(x, y);
      if (!e.shiftKey) this.selected.clear();
      if (q && q.side === this.side) {
        if (e.shiftKey && this.selected.has(q.id)) this.selected.delete(q.id);
        else this.selected.add(q.id);
      }
      return;
    }
    if (d.button === 2 && !d.moved && this.selected.size) {
      const q = this.squadAt(x, y);
      const ids = [...this.selected];
      if (q && q.side !== this.side) b.command(ids, { kind: 'attack', target: q.id });
      else {
        const [bx, by] = this.toBU(x, y);
        // Keep the selection's shape: each squad moves by the same offset.
        const sel = ids.map((id) => b.squad(id)!).filter(Boolean);
        const mx = sel.reduce((s, s2) => s + s2.pos[0], 0) / sel.length, my = sel.reduce((s, s2) => s + s2.pos[1], 0) / sel.length;
        for (const s of sel) b.command([s.id], { kind: 'move', point: [bx + (s.pos[0] - mx), by + (s.pos[1] - my), s.pos[2]] });
        this.moveMarks.push({ x: bx, y: by, t: performance.now() });
      }
    }
  };

  private onWheel = (e: WheelEvent) => {
    if (!this.battle) return;
    e.preventDefault();
    const [x, y] = this.local(e);
    const before = this.toBU(x, y);
    this.zoom = Math.max(2, Math.min(80, this.zoom * Math.exp(-e.deltaY * 0.0015)));
    const after = this.toBU(x, y);
    this.cx += before[0] - after[0];
    this.cy += before[1] - after[1];
  };

  // ───────────────────────────── drawing ─────────────────────────────

  frame(): void {
    const b = this.battle;
    if (!b) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    const g = this.g;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#03050c';
    g.fillRect(0, 0, w, h);
    this.grid(w, h);
    for (const id of [...this.selected]) {
      const q = b.squad(id);
      if (!q || !b.present(q)) this.selected.delete(id);
    }
    // Range rings for a small selection.
    for (const id of this.selected.size <= 6 ? this.selected : []) {
      const q = b.squad(id)!;
      const [x, y] = this.toPx(q.pos[0], q.pos[1]);
      g.strokeStyle = 'rgba(255,255,255,0.18)';
      g.setLineDash([4, 5]);
      g.beginPath();
      g.arc(x, y, b.rangeBU(q) * this.zoom, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    }
    // Volleys of the last half hour of battle time.
    for (const s of b.shots) {
      const age = b.time - s.at;
      if (age > 0.5) continue;
      const a = b.squad(s.from), t = b.squad(s.to);
      if (!a || !t) continue;
      if (a.side !== this.side && !b.detected(this.side, a) && t.side !== this.side) continue;
      const [x0, y0] = this.toPx(a.pos[0], a.pos[1]);
      const [x1, y1] = this.toPx(t.pos[0], t.pos[1]);
      g.strokeStyle = a.side === 'rajian' ? `rgba(255,190,90,${0.85 * (1 - age / 0.5)})` : `rgba(90,210,255,${0.85 * (1 - age / 0.5)})`;
      g.lineWidth = 1.4;
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
      g.fillStyle = `rgba(255,255,255,${0.9 * (1 - age / 0.5)})`;
      g.beginPath();
      g.arc(x1, y1, 3 + 6 * (age / 0.5), 0, Math.PI * 2);
      g.fill();
    }
    g.lineWidth = 1;
    // Orders of own selected squads.
    for (const id of this.selected) {
      const q = b.squad(id)!;
      const [x, y] = this.toPx(q.pos[0], q.pos[1]);
      const goal = q.order?.kind === 'move' ? q.order.point : q.target !== null ? b.squad(q.target)?.pos : undefined;
      if (!goal) continue;
      const [gx, gy] = this.toPx(goal[0], goal[1]);
      g.strokeStyle = q.order?.kind === 'move' ? 'rgba(140,255,170,0.6)' : 'rgba(255,110,90,0.7)';
      g.setLineDash([6, 4]);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(gx, gy);
      g.stroke();
      g.setLineDash([]);
    }
    const now = performance.now();
    this.moveMarks = this.moveMarks.filter((m) => now - m.t < 700);
    for (const m of this.moveMarks) {
      const [x, y] = this.toPx(m.x, m.y);
      const u = (now - m.t) / 700;
      g.strokeStyle = `rgba(140,255,170,${1 - u})`;
      g.beginPath();
      g.arc(x, y, 6 + u * 14, 0, Math.PI * 2);
      g.stroke();
    }
    for (const q of b.squads) this.squad(q);
    if (this.box) {
      g.strokeStyle = 'rgba(255,255,255,0.7)';
      g.fillStyle = 'rgba(255,255,255,0.06)';
      const { x0, y0, x1, y1 } = this.box;
      g.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      g.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    }
    this.hud();
  }

  private grid(w: number, h: number): void {
    const g = this.g;
    const step = this.zoom >= 20 ? 2 : this.zoom >= 8 ? 5 : 10;
    const [x0, y1] = this.toBU(0, 0);
    const [x1, y0] = this.toBU(w, h);
    g.strokeStyle = 'rgba(110,140,200,0.07)';
    g.beginPath();
    for (let x = Math.floor(x0 / step) * step; x <= x1; x += step) {
      const [px] = this.toPx(x, 0);
      g.moveTo(px, 0);
      g.lineTo(px, h);
    }
    for (let y = Math.floor(y0 / step) * step; y <= y1; y += step) {
      const [, py] = this.toPx(0, y);
      g.moveTo(0, py);
      g.lineTo(w, py);
    }
    g.stroke();
    // Scale bar.
    const len = step * this.zoom;
    g.strokeStyle = 'rgba(200,215,240,0.6)';
    g.beginPath();
    g.moveTo(20, h - 120);
    g.lineTo(20 + len, h - 120);
    g.stroke();
    g.fillStyle = 'rgba(200,215,240,0.75)';
    g.font = '11px JetBrains Mono, monospace';
    g.fillText(`${step} BU`, 20, h - 126);
  }

  private squad(q: Squad): void {
    const b = this.battle!;
    if (!b.alive(q)) return;
    const own = q.side === this.side;
    if (!own && !b.detected(this.side, q)) return;
    const g = this.g;
    const d = this.forces.def(q.type);
    const docked = b.docked(q);
    if (docked && !own) return;
    const [x, y] = this.toPx(q.pos[0], q.pos[1]);
    const size = d.category === 'warship' ? 9 : d.surveys ? 7 : 5;
    const r = size * (1 + Math.min(1.2, Math.log10(Math.max(1, q.units.length)) * 0.6));
    const color = COLORS[q.side];
    g.globalAlpha = docked ? 0.35 : 1;
    const heading = Math.hypot(q.moving[0], q.moving[1]) > 1e-6 ? Math.atan2(-q.moving[1], q.moving[0]) : q.side === 'rajian' ? 0 : Math.PI;
    g.save();
    g.translate(x, y);
    g.rotate(heading);
    g.fillStyle = color;
    g.strokeStyle = 'rgba(0,0,0,0.6)';
    g.beginPath();
    if (q.side === 'rajian') {
      // Angular wedge.
      g.moveTo(r, 0);
      g.lineTo(-r * 0.8, r * 0.7);
      g.lineTo(-r * 0.4, 0);
      g.lineTo(-r * 0.8, -r * 0.7);
    } else g.ellipse(0, 0, r, r * 0.6, 0, 0, Math.PI * 2);
    g.closePath();
    g.fill();
    g.stroke();
    if (q.side === 'helian') {
      g.strokeStyle = 'rgba(160,235,255,0.8)';
      g.beginPath();
      g.ellipse(0, 0, r * 1.35, r * 0.85, 0, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();
    if (this.selected.has(q.id)) {
      g.strokeStyle = '#ffffff';
      g.beginPath();
      g.arc(x, y, r + 5, 0, Math.PI * 2);
      g.stroke();
    }
    // Health bar and count.
    const st = this.forces.stores[q.side];
    let hp = 0;
    for (const i of q.units) hp += st.health[i];
    const full = Math.max(1, q.start) * this.forces.types.baseHealth(q.type);
    const share = Math.max(0, Math.min(1, hp / full));
    g.fillStyle = 'rgba(0,0,0,0.6)';
    g.fillRect(x - 12, y + r + 4, 24, 3);
    g.fillStyle = share > 0.5 ? '#7be38a' : share > 0.25 ? '#ffd15a' : '#ff6a5a';
    g.fillRect(x - 12, y + r + 4, 24 * share, 3);
    if (this.zoom >= 22 || (this.selected.has(q.id) && this.selected.size <= 6)) {
      g.fillStyle = 'rgba(225,232,245,0.85)';
      g.font = '10px JetBrains Mono, monospace';
      g.textAlign = 'center';
      g.fillText(`${q.units.length > 1 ? `${q.units.length}× ` : ''}${d.name}`, x, y - r - 5);
      g.textAlign = 'start';
    }
    g.globalAlpha = 1;
  }

  /** Call a saved play: one order for every group it routes. */
  private callPlay(fleetId: number, playId: number): void {
    const f = this.forces.fleet(fleetId);
    if (!f || !this.autonomy) return;
    const r = this.autonomy.runPlay(f, playId);
    const box = this.root.querySelector('.plays')!;
    box.setAttribute('data-msg', r.ok ? 'Play called' : r.reason);
    this.lastPlays = '';
  }

  private playsHtml(): string {
    const b = this.battle!;
    if (!this.autonomy) return '';
    const parts: string[] = [];
    for (const bf of b.fleets.values()) {
      if (bf.side !== this.side || bf.left) continue;
      const f = this.forces.fleet(bf.id);
      if (!f) continue;
      for (const p of this.autonomy.plan(f).plays)
        parts.push(`<button class="btn" data-play="${p.id}" data-fleet="${f.id}" title="${escapeHtml(f.name)}: ${p.routes.length} group${p.routes.length === 1 ? '' : 's'}">▶ ${escapeHtml(p.name)}${bf.play === p.name ? ' <span class="muted">· running</span>' : ''}</button>`);
    }
    return parts.length ? `<span class="k">Plays</span>${parts.join('')}` : '<span class="muted small">No saved plays · draw them in the fleet designer (D)</span>';
  }

  private hud(): void {
    const b = this.battle!;
    const fo = this.forces;
    const strength = (s: FactionId) => b.squads.filter((q) => q.side === s && b.alive(q)).reduce((n, q) => n + q.units.length, 0);
    const mine = strength(this.side), theirs = b.otherSide(this.side);
    const seen = b.squads.filter((q) => q.side === theirs && b.present(q) && b.detected(this.side, q)).reduce((n, q) => n + q.units.length, 0);
    const sel = [...this.selected].map((id) => b.squad(id)!).filter(Boolean);
    const selHtml = sel.length
      ? `${sel.length} squad${sel.length === 1 ? '' : 's'} · ${fmt(sel.reduce((n, q) => n + q.units.length, 0))} ships · ${[...new Set(sel.map((q) => fo.def(q.type).name))].slice(0, 3).map(escapeHtml).join(', ')}`
      : 'No squads selected · stance buttons apply to all your squads';
    const stanceNow = sel.length ? sel[0].stance : this.own()[0]?.stance;
    const html = `${escapeHtml(fo.placeName({ node: b.node, sys: b.sys }))}|${fmt(b.time, 1)}|${mine}|${seen}|${b.losses[this.side]}|${b.losses[theirs]}|${selHtml}|${stanceNow}`;
    if (html !== this.lastHud) {
      this.lastHud = html;
      this.root.querySelector('.where')!.innerHTML = `<div class="k">Battle at</div><div class="v">${escapeHtml(fo.placeName({ node: b.node, sys: b.sys }))}</div><div class="sub mono">${fmt(b.time, 1)} h · battle clock</div>`;
      this.root.querySelector('.strength')!.innerHTML = `
        <div class="side ${this.side}"><span class="k">Your ships</span><span class="v mono">${fmt(mine)}</span><span class="sub">lost ${fmt(b.losses[this.side])}</span></div>
        <div class="vs">vs</div>
        <div class="side ${theirs}"><span class="k">Sighted</span><span class="v mono">${fmt(seen)}</span><span class="sub">destroyed ${fmt(b.losses[theirs])}</span></div>`;
      this.root.querySelector('.sel')!.textContent = selHtml;
      this.root.querySelectorAll<HTMLButtonElement>('[data-s]').forEach((x) => x.classList.toggle('active', x.dataset.s === stanceNow));
    }
    const plays = this.playsHtml();
    if (plays !== this.lastPlays) {
      this.lastPlays = plays;
      this.root.querySelector('.plays')!.innerHTML = plays;
    }
    if (b.outcome) this.ended();
  }

  private ended(): void {
    const b = this.battle!;
    const box = this.root.querySelector('.battle-end')!;
    if (!box.classList.contains('hidden')) return;
    const o = b.outcome!;
    const won = o.winner === this.side;
    const title = o.reason === 'stalemate' ? 'Stalemate' : won ? 'Victory' : o.winner ? 'Defeat' : 'Disengaged';
    box.innerHTML = `<div class="title ${won ? 'good' : o.winner ? 'bad' : ''}">${title}</div>
      <div class="sub mono">Losses: yours ${fmt(b.losses[this.side])} · theirs ${fmt(b.losses[b.otherSide(this.side)])}</div>
      <button class="btn primary" data-a="return">Return to the map</button>`;
    box.classList.remove('hidden');
    this.clock.setMode('world');
  }
}
