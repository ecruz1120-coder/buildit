import type { CalendarData, FactionId, MapData } from '../data/types';
import type { GameClock } from '../sim/clock';
import type { GameMap } from '../sim/mapTypes';
import type { FogOfWar, FogState } from '../sim/fog';
import { HOME_OF } from '../sim/fog';
import { dist } from '../sim/vec';
import type { Pickable, Theater } from '../render/theater';
import { el, escapeHtml, fmt } from './dom';

const FACTION_NAME: Record<FactionId, string> = { rajian: 'Rajian Star Command', helian: 'Helian Fleet Command' };
const FACTION_SUB: Record<FactionId, string> = { rajian: 'Warp fold · Rajia Prime', helian: 'Hyperlane · Helio Prime' };

/** Top bar: empire, the date on the active clock, speed controls, seed. */
export class TopBar {
  readonly root: HTMLElement;
  private date: HTMLElement;
  private meta: HTMLElement;
  private speedButtons: HTMLButtonElement[] = [];
  private lastText = '';

  constructor(private clock: GameClock, calendar: CalendarData, faction: FactionId, seed: string, handlers: { help: () => void; debug: () => void; menu: () => void }) {
    this.root = el(`
      <div class="topbar">
        <div class="side">
          <div class="emblem"></div>
          <div><div class="faction-name">${FACTION_NAME[faction]}</div><div class="faction-sub">${FACTION_SUB[faction]}</div></div>
        </div>
        <div class="center-cluster">
          <div class="clock"><div class="date mono"></div><div class="meta"></div></div>
          <div class="speeds"></div>
        </div>
        <div class="side right">
          <span class="seed-chip">SEED <b>${escapeHtml(seed)}</b></span>
          <button class="btn icon" data-a="debug" title="Debug (F9)">DBG</button>
          <button class="btn icon" data-a="help" title="Controls (F1)">?</button>
          <button class="btn icon" data-a="menu" title="Back to the start screen">⏏</button>
        </div>
      </div>`);
    this.date = this.root.querySelector('.date')!;
    this.meta = this.root.querySelector('.meta')!;
    const speeds = this.root.querySelector('.speeds')!;
    calendar.speeds.forEach((s, i) => {
      const b = el<HTMLButtonElement>(`<button class="btn" title="${s.id === 'pause' ? 'Pause (Tab)' : `${s.label} speed (+/−)`}">${s.label}</button>`);
      b.addEventListener('click', () => this.clock.setSpeed(i));
      speeds.appendChild(b);
      this.speedButtons.push(b);
    });
    this.root.querySelector('[data-a=help]')!.addEventListener('click', handlers.help);
    this.root.querySelector('[data-a=debug]')!.addEventListener('click', handlers.debug);
    this.root.querySelector('[data-a=menu]')!.addEventListener('click', handlers.menu);
  }

  update(): void {
    const c = this.clock;
    const text = c.calendar.format(c.date());
    if (text !== this.lastText) {
      this.date.textContent = text;
      this.lastText = text;
    }
    const mode = c.mode === 'world' ? 'World clock' : '<span class="battle">Battle clock</span>';
    const rate = c.mode === 'world' ? `1 yr / ${fmt(c.length.secondsPerYear / (c.speed.factor || 1))} s` : `${fmt(c.length.battleSolsPerMinute * c.speed.factor, 2)} sol/min`;
    const meta = `${mode} · <b>${c.length.label}</b> · ${c.paused ? '<b>Paused</b>' : rate} · Pre-war`;
    if (this.meta.innerHTML !== meta) this.meta.innerHTML = meta;
    this.speedButtons.forEach((b, i) => b.classList.toggle('active', i === c.speedIndex));
  }
}

const OWNER_LABEL: Record<string, string> = { rajian: 'Rajian', helian: 'Helian', astrovalent: 'Astrovalent', none: 'Unclaimed' };

/** Bottom-centre selection panel: everything a front stores, as far as the viewing side can see. */
export class SelectionPanel {
  readonly root: HTMLElement;
  constructor(private theater: Theater, private data: MapData) {
    this.root = el(`<div class="selection panel hidden"></div>`);
  }

  show(p: Pickable | null, map: GameMap, fog: FogOfWar, side: FactionId): void {
    if (!p) {
      this.root.classList.add('hidden');
      return;
    }
    this.root.classList.remove('hidden');
    this.root.innerHTML = p.kind === 'front' ? this.frontHtml(p.id, map, fog, side) : this.homeHtml(p.id, map, side);
    this.root.querySelector('[data-a=center]')?.addEventListener('click', () => this.theater.focusOn(p.id));
    this.root.querySelector('[data-a=close]')?.addEventListener('click', () => this.theater.select(null));
  }

  private fogPill(s: FogState): string {
    return `<span class="fog-pill ${s}">${s}</span>`;
  }

  private frontHtml(id: string, map: GameMap, fog: FogOfWar, side: FactionId): string {
    const f = map.fronts.find((x) => x.id === id)!;
    const t = this.data.frontTypes[f.type];
    const lane = f.lane ? map.lanes.find((l) => l.id === f.lane)! : null;
    const own = map.homeworlds.find((h) => h.id === HOME_OF[side])!;
    const height = f.pos[2] - map.rift.pos[2];
    const total = f.yields.materials + f.yields.energy + f.yields.capital + f.yields.research;
    const maxY = Math.max(f.yields.materials, f.yields.energy, f.yields.capital, f.yields.research, 1);
    const yieldStat = (k: keyof typeof f.yields, label: string) =>
      `<div class="stat"><div class="k">${label}</div><div class="v">${fmt(f.yields[k])}</div><div class="bar"><i style="width:${(f.yields[k] / maxY) * 100}%"></i></div></div>`;
    const where = lane
      ? `${escapeHtml(lane.name)} · slot ${f.laneSlot} of 9${f.laneSlot === lane.midKeySlot ? ' · midpoint' : f.laneSlot === 1 || f.laneSlot === 9 ? ' · gate' : ''}`
      : `Deep space · Helian spur from ${escapeHtml(map.fronts.find((x) => x.id === f.spurFrom)!.name)} at half speed`;
    const seenAs = fog[side].get(id) ?? 'unknown';
    return `
      <div class="head">
        <div class="title">${escapeHtml(f.name)}<span class="id">${f.id}</span></div>
        <div class="tags">
          ${f.key ? '<span class="tag key">Key front</span>' : ''}
          <span class="tag">${t.label}</span>
          <span class="tag ${f.owner}">${OWNER_LABEL[f.owner]}</span>
          <button class="btn icon" data-a="close" title="Deselect (Esc)">✕</button>
        </div>
      </div>
      <div class="grid">
        <div class="stat" style="grid-column: span 2"><div class="k">Position</div><div class="v">${where}</div></div>
        <div class="stat"><div class="k">Control</div><div class="v">${f.control}%</div></div>
        <div class="stat"><div class="k">Height vs. Rift plane</div><div class="v">${height >= 0 ? '+' : '−'}${fmt(Math.abs(height))} <small>ly</small></div></div>
        <div class="stat"><div class="k">Worlds</div><div class="v">${f.worlds}</div></div>
        <div class="stat"><div class="k">Station slots</div><div class="v">${f.stationSlots}</div></div>
        <div class="stat"><div class="k">From ${escapeHtml(own.name)}</div><div class="v">${fmt(dist(f.pos, own.pos))} <small>ly</small></div></div>
        <div class="stat"><div class="k">Sighting</div><div class="v">R ${this.fogPill(fog.rajian.get(id)!)} · H ${this.fogPill(fog.helian.get(id)!)}</div></div>
        ${yieldStat('materials', 'Materials')}
        ${yieldStat('energy', 'Energy')}
        ${yieldStat('capital', 'Capital')}
        ${yieldStat('research', 'Research')}
      </div>
      <div class="effect"><b>${t.label}.</b> ${t.effect}. Projected yield ${fmt(total)} per year at Standard${seenAs === 'surveyed' ? ' · shown as last seen' : ''}.</div>
      <div class="actions"><button class="btn" data-a="center">Center view</button></div>`;
  }

  private homeHtml(id: string, map: GameMap, side: FactionId): string {
    const h = map.homeworlds.find((x) => x.id === id)!;
    const ownHome = h.id === HOME_OF[side];
    const tag = h.faction === 'kundalian' ? '<span class="tag">Kundalian</span>' : `<span class="tag ${h.faction}">${h.faction === 'rajian' ? 'Rajian' : 'Helian'}</span>`;
    return `
      <div class="head">
        <div class="title">${escapeHtml(h.name)}<span class="id">${escapeHtml(h.system)} system</span></div>
        <div class="tags"><span class="tag key">Homeworld · Prime</span>${tag}<button class="btn icon" data-a="close">✕</button></div>
      </div>
      <div class="grid">
        <div class="stat"><div class="k">Home territory</div><div class="v">${h.id === 'kundal' ? '—' : `${fmt(map.homeRadius)} <small>ly radius</small>`}</div></div>
        <div class="stat"><div class="k">Settled colonies</div><div class="v">${h.id === 'kundal' ? '—' : h.colonies}</div></div>
        <div class="stat"><div class="k">Height vs. Rift plane</div><div class="v">${h.pos[2] >= 0 ? '+' : '−'}${fmt(Math.abs(h.pos[2]))} <small>ly</small></div></div>
        <div class="stat"><div class="k">To the Void Rift</div><div class="v">${fmt(dist(h.pos, map.rift.pos))} <small>ly</small></div></div>
      </div>
      <div class="effect">${
        h.id === 'kundal'
          ? 'Hidden above the Vetra Run. The Kundalians stay unseen until the final phase.'
          : ownHome
            ? 'Your capital. Home territory holds the homeworld, its settled colonies and the gate front of each lane.'
            : 'The enemy capital. Its position should be unknown to you; it shows here only through the debug reveal.'
      }</div>
      <div class="actions"><button class="btn" data-a="center">Center view</button></div>`;
  }
}

/** Debug switches: reveal fog, view as either side, flip clocks, and the map's generation report. */
export class DebugPanel {
  readonly root: HTMLElement;
  constructor(private theater: Theater, private clock: GameClock, private map: GameMap, private onSide: (s: FactionId) => void) {
    this.root = el(`<div class="debug panel hidden"></div>`);
    this.render();
  }
  toggle(): void {
    this.root.classList.toggle('hidden');
    this.render();
  }
  render(): void {
    const m = this.map;
    const lanes = [...m.lanes]
      .map((l) => `<tr><td>${escapeHtml(l.name)}</td><td>${fmt(l.length)} ly · key@${l.midKeySlot} · ${fmt(l.toMidpoint.rajia)}/${fmt(l.toMidpoint.helio)}</td></tr>`)
      .join('');
    const side = this.theater.viewSide;
    this.root.innerHTML = `
      <h3><span>Debug</span><span class="mono">F9</span></h3>
      <div class="row"><span>Reveal everything (fog off)</span><input type="checkbox" class="switch" data-a="reveal" ${this.theater.reveal ? 'checked' : ''}/></div>
      <div class="row"><span>Fog seen as</span><span class="seg">
        <button class="btn ${side === 'rajian' ? 'active' : ''}" data-side="rajian">Rajian</button>
        <button class="btn ${side === 'helian' ? 'active' : ''}" data-side="helian">Helian</button></span></div>
      <div class="row"><span>Clock</span><span class="seg">
        <button class="btn ${this.clock.mode === 'world' ? 'active' : ''}" data-mode="world">World</button>
        <button class="btn ${this.clock.mode === 'battle' ? 'active' : ''}" data-mode="battle">Battle</button></span></div>
      <table>
        <tr><td>Seed · attempt</td><td>${escapeHtml(m.seed)} · ${m.attempt}</td></tr>
        <tr><td>Home territory radius</td><td>${fmt(m.homeRadius)} ly</td></tr>
        <tr><td>Homeworld triangle</td><td>${m.triangle.shape}${m.triangle.isosceles ? ' isosceles' : ''} · ${m.triangle.anglesDeg.map((a) => fmt(a, 0)).join('/')}°</td></tr>
        <tr><td>Layout</td><td>heading ${fmt(m.layout.headingDeg, 0)}° · tilt ${fmt(m.layout.tiltDeg, 1)}°${m.layout.mirrored ? ' · mirrored' : ''}</td></tr>
        <tr><td>Yield ≤4,000 ly R/H</td><td>${fmt(m.homeYield.rajia)} / ${fmt(m.homeYield.helio)}</td></tr>
        ${lanes}
        <tr><td>Sim ticks</td><td data-ticks>${fmt(this.clock.ticks)}</td></tr>
      </table>`;
    this.root.querySelector<HTMLInputElement>('[data-a=reveal]')!.addEventListener('change', (e) => {
      this.theater.setReveal((e.target as HTMLInputElement).checked);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-side]').forEach((b) =>
      b.addEventListener('click', () => {
        this.onSide(b.dataset.side as FactionId);
        this.render();
      }),
    );
    this.root.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) =>
      b.addEventListener('click', () => {
        this.clock.setMode(b.dataset.mode as 'world' | 'battle');
        this.render();
      }),
    );
  }
  tick(): void {
    if (this.root.classList.contains('hidden')) return;
    const t = this.root.querySelector('[data-ticks]');
    if (t) t.textContent = fmt(this.clock.ticks);
  }
}

export function legend(): HTMLElement {
  return el(`
    <div class="legend panel">
      <h3>Theater</h3>
      <div class="item"><span class="sw" style="background:#b08cff"></span>Vetra Run</div>
      <div class="item"><span class="sw" style="background:#ff6fae"></span>Rift Corridor</div>
      <div class="item"><span class="sw" style="background:#6fe3cf"></span>Hollow Reach Passage</div>
      <div class="item"><span class="sw" style="background:repeating-linear-gradient(90deg,#93a3c4 0 4px,transparent 4px 8px)"></span>Deep-space spur</div>
      <div class="item"><span class="dot" style="background:var(--rajian)"></span>Rajian held</div>
      <div class="item"><span class="dot" style="background:var(--helian)"></span>Helian held</div>
      <div class="item"><span class="dot" style="background:var(--astro)"></span>Astrovalent held</div>
      <div class="item"><span class="dot" style="background:#c9d3e6"></span>Unclaimed</div>
    </div>`);
}

export function helpOverlay(onClose: () => void): HTMLElement {
  const root = el(`
    <div class="help hidden">
      <div class="panel">
        <h3>Controls</h3>
        <table>
          <tr><td>Select a front or homeworld</td><td><kbd>Left click</kbd></td></tr>
          <tr><td>Pan</td><td><kbd>Right drag</kbd>, <kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd> or screen edge</td></tr>
          <tr><td>Zoom</td><td><kbd>Mouse wheel</kbd></td></tr>
          <tr><td>Orbit and tilt</td><td><kbd>Middle drag</kbd> or <kbd>Alt</kbd>+<kbd>Left drag</kbd>, <kbd>Q</kbd><kbd>E</kbd> to turn</td></tr>
          <tr><td>Pause</td><td><kbd>Tab</kbd> or the <kbd>II</kbd> button</td></tr>
          <tr><td>Faster / slower</td><td><kbd>+</kbd> <kbd>−</kbd></td></tr>
          <tr><td>Deselect</td><td><kbd>Esc</kbd></td></tr>
          <tr><td>Debug panel · this help</td><td><kbd>F9</kbd> · <kbd>F1</kbd></td></tr>
        </table>
        <div class="note">Fronts in dark fog are unexplored and cannot be selected. Dimmed fronts are shown as last surveyed. Each front's drop line meets the reference plane at the Void Rift's height; a dashed line hangs below it.</div>
        <div class="launch" style="margin-top:14px"><button class="btn primary" data-a="close">Close</button></div>
      </div>
    </div>`);
  root.querySelector('[data-a=close]')!.addEventListener('click', onClose);
  root.addEventListener('click', (e) => {
    if (e.target === root) onClose();
  });
  return root;
}
