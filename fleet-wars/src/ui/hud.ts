import { holdingsOf } from '../sim/control';
import type { CalendarData, FactionId, MapData } from '../data/types';
import type { GameClock } from '../sim/clock';
import type { GameMap } from '../sim/mapTypes';
import type { FogOfWar, FogState } from '../sim/fog';
import { HOME_OF } from '../sim/fog';
import { dist } from '../sim/vec';
import type { Pickable, Theater } from '../render/theater';
import { el, escapeHtml, fmt } from './dom';
import type { Forces } from '../sim/forces';
import type { Frontier } from '../sim/frontier';
import type { Economy } from '../sim/economy';
import { big } from './systemView';
import type { Morale } from '../sim/morale';

const FACTION_NAME: Record<FactionId, string> = { rajian: 'Rajian Star Command', helian: 'Helian Fleet Command' };
const FACTION_SUB: Record<FactionId, string> = { rajian: 'Warp fold · Rajia Prime', helian: 'Hyperlane · Helio Prime' };

/** Top bar: empire, the date on the active clock, speed controls, seed. */
export class TopBar {
  readonly root: HTMLElement;
  private date: HTMLElement;
  private meta: HTMLElement;
  private speedButtons: HTMLButtonElement[] = [];
  private lastText = '';

  private stocksEl: HTMLElement;
  private lastStocks = '';
  /** Empire morale (milestone 7). */
  morale: Morale | null = null;
  /** The current act (milestone 10). */
  act: (() => string) | null = null;
  /** Whether sound is muted (milestone 11). */
  muted: (() => boolean) | null = null;
  constructor(private clock: GameClock, calendar: CalendarData, private faction: FactionId, seed: string, private economy: Economy | null, private frontier: Frontier | null, handlers: { help: () => void; debug: () => void; menu: () => void; research?: () => void; campaign?: () => void; save?: () => void; sound?: () => void }) {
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
          <div class="stocks"></div>
          ${handlers.campaign ? '<button class="btn icon war" data-a="campaign" title="War room: acts, objectives, anchor battles and victory (C)">WAR</button>' : ''}
          ${handlers.research ? '<button class="btn icon rnd" data-a="research" title="Research, upgrades, standing and yards (R)">R&amp;D</button>' : ''}
          ${handlers.save ? '<button class="btn icon" data-a="save" title="Save the game (Ctrl+S)">SAVE</button>' : ''}
          ${handlers.sound ? '<button class="btn icon snd" data-a="sound" title="Sound on or off (M)">SND</button>' : ''}
          <span class="seed-chip">SEED <b>${escapeHtml(seed)}</b></span>
          <button class="btn icon" data-a="debug" title="Debug (F9)">DBG</button>
          <button class="btn icon" data-a="help" title="Controls (F1)">?</button>
          <button class="btn icon" data-a="menu" title="Back to the start screen">⏏</button>
        </div>
      </div>`);
    this.date = this.root.querySelector('.date')!;
    this.meta = this.root.querySelector('.meta')!;
    this.stocksEl = this.root.querySelector('.stocks')!;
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
    if (handlers.research) this.root.querySelector('[data-a=research]')!.addEventListener('click', handlers.research);
    if (handlers.save) this.root.querySelector('[data-a=save]')!.addEventListener('click', handlers.save);
    if (handlers.sound) this.root.querySelector('[data-a=sound]')!.addEventListener('click', handlers.sound);
    if (handlers.campaign) this.root.querySelector('[data-a=campaign]')!.addEventListener('click', handlers.campaign);
    this.stocksEl.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-a=sellcore]')) this.frontier?.sellCores(this.faction, 1);
    });
  }

  update(): void {
    if (this.muted) this.root.querySelector('[data-a=sound]')?.classList.toggle('off', this.muted());
    const c = this.clock;
    const text = c.calendar.format(c.date());
    if (text !== this.lastText) {
      this.date.textContent = text;
      this.lastText = text;
    }
    const mode = c.mode === 'world' ? 'World clock' : '<span class="battle">Battle clock</span>';
    const rate = c.mode === 'world' ? `1 yr / ${fmt(c.length.secondsPerYear / (c.speed.factor || 1))} s` : `${fmt(c.length.battleSolsPerMinute * c.speed.factor, 2)} sol/min`;
    const meta = `${mode} · <b>${c.length.label}</b> · ${c.paused ? '<b>Paused</b>' : rate} · ${this.economy?.phaseLabel() ?? 'Pre-war'}${this.act ? ` · <b>${escapeHtml(this.act())}</b>` : ''}`;
    if (this.economy) {
      const st = this.economy.stocks[this.faction];
      const r = this.economy.rates(this.faction);
      const item = (k: 'materials' | 'capital' | 'energy' | 'research', label: string, title: string) =>
        `<div class="stock ${st[k] <= 0 && k !== 'research' ? 'empty' : ''}" title="${title} · income ${big(r.income[k])}/yr · upkeep ${big(r.upkeep[k])}/yr"><span class="k">${label}</span><span class="v mono">${big(st[k])}</span><span class="d mono ${r.net[k] < 0 ? 'neg' : ''}">${r.net[k] >= 0 ? '+' : ''}${big(r.net[k])}/yr</span></div>`;
      const cores = this.frontier ? this.frontier.avCores[this.faction] : 0;
      const coreHtml = this.frontier
        ? `<div class="stock cores" data-a="sellcore" title="AV cores from cleared Astrovalents: break one down for research in the Research panel (R), or click to sell one for ${big(this.economy.cost({ materials: 0, capital: this.frontier.data.rewards.avCoreSellUC, energy: 0 }).capital)} UC."><span class="k">AV core</span><span class="v mono">${cores}</span><span class="d mono">${cores ? 'sell 1' : '&nbsp;'}</span></div>`
        : '';
      let moraleHtml = '';
      if (this.morale) {
        const m = this.morale.empire[this.faction];
        const b = this.morale.breakdown(this.faction);
        const pct = (x: number) => `${Math.round(x * 100)}%`;
        const trend = b.target - m;
        moraleHtml = `<div class="stock morale ${m < 0.4 ? 'empty' : ''}" title="Empire morale: the share of the empire behind the war. At 0% the war is lost.
Worlds and stations ${pct(b.worlds)} (55%) · fleets ${pct(b.fleets)} (25%) · battles won ${pct(b.battles)} (20%) → heading for ${pct(b.target)}"><span class="k">Morale</span><span class="v mono">${pct(m)}</span><span class="d mono ${trend < 0 ? 'neg' : ''}">${Math.abs(trend) < 0.005 ? 'steady' : trend > 0 ? '▲ rising' : '▼ falling'}</span></div>`;
      }
      const html = moraleHtml + item('materials', 'Materials', 'Materials (kt)') + item('capital', 'Capital', 'Capital (UC)') + item('energy', 'Energy', 'Energy (TJ)') + item('research', 'Research', 'Research points: spent in the Research panel (R)') + coreHtml;
      if (html !== this.lastStocks) {
        this.stocksEl.innerHTML = html;
        this.lastStocks = html;
      }
    }
    if (this.meta.innerHTML !== meta) {
      this.meta.innerHTML = meta;
      this.meta.title = this.meta.textContent ?? '';
    }
    this.speedButtons.forEach((b, i) => b.classList.toggle('active', i === c.speedIndex));
  }
}

const OWNER_LABEL: Record<string, string> = { rajian: 'Rajian', helian: 'Helian', astrovalent: 'Astrovalent', none: 'Unclaimed' };

/** Bottom-centre selection panel: everything a front stores, as far as the viewing side can see. */
export class SelectionPanel {
  readonly root: HTMLElement;
  forces: Forces | null = null;
  economy: Economy | null = null;
  onSystem: (node: string, sys: number) => void = () => {};
  constructor(private theater: Theater, private data: MapData) {
    this.root = el(`<div class="selection panel hidden"></div>`);
  }

  show(p: Pickable | null, map: GameMap, fog: FogOfWar, side: FactionId): void {
    if (!p || p.kind === 'fleet') {
      this.root.classList.add('hidden');
      return;
    }
    this.root.classList.remove('hidden');
    this.root.innerHTML =
      p.kind === 'front' ? this.frontHtml(p.id, map, fog, side) : p.kind === 'system' ? this.systemHtml(p.node, p.sys, map, side) : this.homeHtml(p.id, map, side);
    this.root.querySelector('[data-a=center]')?.addEventListener('click', () => this.theater.focusOn(p.id));
    this.root.querySelector('[data-a=close]')?.addEventListener('click', () => this.theater.select(null));
    this.root.querySelector('[data-a=region]')?.addEventListener('click', () => this.theater.enterRegion(p.kind === 'system' ? p.node : p.id));
    this.root.querySelector('[data-a=theater]')?.addEventListener('click', () => this.theater.exitRegion());
    this.root.querySelector('[data-a=system]')?.addEventListener('click', () => {
      if (p.kind === 'system') this.onSystem(p.node, p.sys);
      else if (p.kind === 'homeworld') this.onSystem(p.id, 0);
    });
  }

  /** Who holds what in a front, and whether it is supplied (milestone 4). */
  private holdingsHtml(node: string, side: FactionId): string {
    const e = this.economy;
    if (!e) return '';
    const h = e.holdings(node);
    const supplied = e.supplied(side).has(node);
    const control = e.controls(side, node);
    return `<div class="stat" style="grid-column: span 2"><div class="k">Worlds and stations held</div><div class="v">Rajian ${h.rajian} · Helian ${h.helian}</div></div>
      <div class="stat"><div class="k">Your control</div><div class="v ${control ? '' : 'muted'}">${control ? 'Controlled' : 'Not controlled'}</div></div>
      <div class="stat"><div class="k">Supply</div><div class="v ${supplied ? '' : 'muted'}">${supplied ? 'Connected' : 'Not connected'}</div></div>`;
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
    const explored = this.forces ? f.systems.filter((x) => this.forces!.explored[side].has(x.id)).length : 0;
    const foldable = side === 'rajian' && this.forces ? (this.forces.isFoldTarget('rajian', id) ? 'Warp designation point' : 'Not yet surveyed for folds') : null;
    const inRegion = this.theater.region === id;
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
        <div class="stat"><div class="k">Habitable worlds</div><div class="v">${f.worlds}</div></div>
        <div class="stat"><div class="k">Station sites</div><div class="v">${f.stationSlots}</div></div>
        <div class="stat"><div class="k">Listening post sites</div><div class="v">${f.systems.filter((x) => x.role === 'listening').length}</div></div>
        <div class="stat"><div class="k">Resource systems</div><div class="v">${f.systems.filter((x) => x.role === 'resource').length}</div></div>
        <div class="stat" style="grid-column: span 2"><div class="k">Claim</div><div class="v">Own ${Math.round(this.data.control.claimShare * 100)}% of its ${holdingsOf(f)} worlds and stations to claim it</div></div>
        <div class="stat"><div class="k">From ${escapeHtml(own.name)}</div><div class="v">${fmt(dist(f.pos, own.pos))} <small>ly</small></div></div>
        <div class="stat"><div class="k">Sighting</div><div class="v">R ${this.fogPill(fog.rajian.get(id)!)} · H ${this.fogPill(fog.helian.get(id)!)}</div></div>
        <div class="stat"><div class="k">Star systems</div><div class="v">${f.systems.length} <small>· ${fmt(f.clusterRadius * 2)} ly across</small></div></div>
        <div class="stat"><div class="k">Explored</div><div class="v">${explored} of ${f.systems.length}</div><div class="bar"><i style="width:${(explored / f.systems.length) * 100}%"></i></div></div>
        ${this.holdingsHtml(f.id, side)}
        ${foldable ? `<div class="stat" style="grid-column: span 2"><div class="k">Rajian fold</div><div class="v">${foldable}</div></div>` : ''}
        ${yieldStat('materials', 'Materials')}
        ${yieldStat('energy', 'Energy')}
        ${yieldStat('capital', 'Capital')}
        ${yieldStat('research', 'Research')}
      </div>
      <div class="effect"><b>${t.label}.</b> ${t.effect}. Projected yield ${fmt(total)} per year at Standard${seenAs === 'surveyed' ? ' · shown as last seen' : ''}.</div>
      <div class="actions"><button class="btn" data-a="center">Center view</button>${
        inRegion ? '<button class="btn" data-a="theater">Theater view <kbd>⌫</kbd></button>' : '<button class="btn primary" data-a="region">Region map <kbd>Enter</kbd></button>'
      }</div>`;
  }

  private systemHtml(node: string, sys: number, map: GameMap, side: FactionId): string {
    const f = map.fronts.find((x) => x.id === node)!;
    const s = f.systems[sys];
    const star = this.data.clusters.starClasses[s.star];
    const explored = this.forces?.explored[side].has(s.id) ?? false;
    const roles = this.data.clusters.roles;
    const here = this.forces
      ? this.forces.fleets.filter((x) => x.side === side && !x.transit && x.at.node === node && x.at.sys === sys).map((x) => escapeHtml(x.name))
      : [];
    const centre = Math.hypot(s.pos[0] - f.pos[0], s.pos[1] - f.pos[1], s.pos[2] - f.pos[2]);
    return `
      <div class="head">
        <div class="title">${escapeHtml(s.name)}<span class="id">${escapeHtml(f.name)} · ${s.id}</span></div>
        <div class="tags">${s.primary ? '<span class="tag key">Primary</span>' : ''}${explored ? `<span class="tag">${escapeHtml(roles.labels[s.role])}</span>` : ''}<span class="tag">${escapeHtml(star.label)}</span>
          <span class="tag ${explored ? '' : 'warn'}">${explored ? 'Explored' : 'Uncharted'}</span>
          <button class="btn icon" data-a="close" title="Deselect (Esc)">✕</button></div>
      </div>
      <div class="grid">
        <div class="stat"><div class="k">Star class</div><div class="v"><span class="dot" style="background:${star.color}"></span> ${s.star}</div></div>
        <div class="stat"><div class="k">From cluster centre</div><div class="v">${fmt(centre)} <small>ly</small></div></div>
        <div class="stat" style="grid-column: span 2"><div class="k">Your fleets here</div><div class="v">${here.length ? here.join(', ') : '—'}</div></div>
      </div>
      ${explored ? this.settlementHtml(node, sys, side) : ''}
      <div class="effect">${explored ? `<b>${escapeHtml(roles.labels[s.role])}.</b> ${escapeHtml(roles.effects[s.role])}` : 'Uncharted: send a ship here, or a recon ship into the front, to explore it.'}</div>
      <div class="actions">${explored ? '<button class="btn primary" data-a="system">Enter system <kbd>Enter</kbd></button>' : ''}<button class="btn" data-a="center">Center view</button><button class="btn" data-a="theater">Theater view <kbd>⌫</kbd></button></div>`;
  }

  /** The system's settlement, or its projected yield against upkeep once scouted (spec: Choosing what to take). */
  private settlementHtml(node: string, sys: number, side: FactionId): string {
    const e = this.economy;
    if (!e) return '';
    const s = e.settlementAt(node, sys);
    if (s) {
      const own = s.side === side;
      return `<div class="grid"><div class="stat" style="grid-column: span 2"><div class="k">${own ? 'Your' : 'Enemy'} ${s.kind}</div><div class="v">${escapeHtml(s.name)} · ${escapeHtml(e.classOf(s).name)}</div></div>
        <div class="stat"><div class="k">Population</div><div class="v">${big(s.population)}</div></div>
        <div class="stat"><div class="k">Buildings</div><div class="v">${s.buildings.length} of ${e.slots(s)}</div></div></div>`;
    }
    const p = e.projection(node, sys);
    if (!p.body) return '';
    const net = (k: 'materials' | 'capital' | 'energy') => p.yields[k] - p.upkeep[k];
    const hab = p.body.world ? `${p.body.habitability} · up to ${e.habitabilityDef(p.body.habitability).maxClass ?? 'never settled'}` : e.data.stations.siteKinds[p.body.site!].label;
    return `<div class="grid"><div class="stat" style="grid-column: span 2"><div class="k">${p.body.world ? 'Habitable world' : 'Orbital site'}</div><div class="v">${escapeHtml(p.body.name)} · ${escapeHtml(hab)}</div></div>
      <div class="stat" style="grid-column: span 2"><div class="k">Projected per year, developed</div><div class="v mono">M ${big(net('materials'))} · UC ${big(net('capital'))} · E ${big(net('energy'))}</div></div></div>`;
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
      ${ownHome && this.economy ? this.settlementHtml(h.id, 0, side) : ''}
      <div class="actions">${ownHome ? '<button class="btn primary" data-a="system">Enter system <kbd>Enter</kbd></button>' : ''}<button class="btn" data-a="center">Center view</button></div>`;
  }
}

/** Debug switches: reveal fog, view as either side, flip clocks, and the map's generation report. */
export class DebugPanel {
  readonly root: HTMLElement;
  forces: Forces | null = null;
  /** The enemy AI's state (milestone 9). */
  ai: { status(): string; events: { hours: number; text: string }[] } | null = null;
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
        <tr><td>Energy spent on travel R/H</td><td data-energy>${this.energyText()}</td></tr>
        <tr><td>Unit records R/H</td><td data-units>${this.unitsText()}</td></tr>
        <tr><td>Enemy AI</td><td data-ai>${escapeHtml(this.aiText())}</td></tr>
      </table>
      <div class="row"><span>Test armada at your homeworld<br><small class="muted">2,000 cruisers, 10,000 fighters and a hand-made pack of 4 corvettes, to see stacks</small></span>
        <button class="btn" data-a="armada">Add</button></div>`;
    this.root.querySelector('[data-a=armada]')!.addEventListener('click', () => this.addArmada());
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
    const e = this.root.querySelector('[data-energy]');
    if (e) e.textContent = this.energyText();
    const u = this.root.querySelector('[data-units]');
    if (u) u.textContent = this.unitsText();
    const a = this.root.querySelector('[data-ai]');
    if (a) a.textContent = this.aiText();
  }
  private aiText(): string {
    if (!this.ai) return '—';
    const last = this.ai.events[this.ai.events.length - 1];
    return `${this.ai.status()}${last ? ` · last: ${last.text}` : ''}`;
  }
  private energyText(): string {
    const f = this.forces;
    return f ? `${fmt(f.energySpent.rajian)} / ${fmt(f.energySpent.helian)}` : '—';
  }
  private unitsText(): string {
    const f = this.forces;
    return f ? `${fmt(f.stores.rajian.alive)} / ${fmt(f.stores.helian.alive)}` : '—';
  }
  /** Debug only: a full-size fleet to exercise the 50-marker display. */
  private addArmada(): void {
    const f = this.forces;
    if (!f) return;
    const side = this.theater.viewSide;
    const n = f.fleets.filter((x) => x.side === side && x.name.startsWith('Test Armada')).length;
    const fleet = f.createFleet(side, `Test Armada ${n + 1}`, { node: HOME_OF[side], sys: 0 });
    f.addUnits(fleet, f.types.idx('cruiser'), 2000);
    f.addUnits(fleet, f.types.idx('fighter'), 10000);
    f.addUnits(fleet, f.types.idx('corvette'), 4, 1, 1);
    this.render();
  }
}

const LEGEND_KEY = 'fleet-wars-legend';

/** The map legend; its heading folds it away (kept in the browser; folded by default on short screens). */
export function legend(): HTMLElement {
  const root = legendEl();
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(LEGEND_KEY);
  } catch {
    /* storage unavailable */
  }
  root.classList.toggle('collapsed', saved ? saved === 'collapsed' : window.innerHeight < 820);
  root.querySelector('h3')!.addEventListener('click', () => {
    root.classList.toggle('collapsed');
    try {
      localStorage.setItem(LEGEND_KEY, root.classList.contains('collapsed') ? 'collapsed' : 'open');
    } catch {
      /* storage unavailable */
    }
  });
  return root;
}

function legendEl(): HTMLElement {
  return el(`
    <div class="legend panel">
      <h3 title="Show or hide the legend">Theater</h3>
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
          <tr><td>Select a fleet, front, system or homeworld</td><td><kbd>Left click</kbd>, <kbd>Shift</kbd> adds</td></tr>
          <tr><td>Box-select fleets · all of a type on screen</td><td><kbd>Left drag</kbd> · <kbd>Double click</kbd> a fleet</td></tr>
          <tr><td>Move (fold or ride the lanes)</td><td><kbd>Right click</kbd> a front, system or homeworld, or <kbd>J</kbd></td></tr>
          <tr><td>Attack-move, stop, hold, patrol</td><td><kbd>A</kbd> <kbd>S</kbd> <kbd>H</kbd> <kbd>P</kbd></td></tr>
          <tr><td>Queue orders</td><td><kbd>Shift</kbd> + order</td></tr>
          <tr><td>Fleet designer</td><td><kbd>D</kbd> with one fleet selected: formation, groups, plays, doctrine, goals, composition</td></tr>
          <tr><td>Control groups</td><td><kbd>Ctrl</kbd>+<kbd>1</kbd>–<kbd>9</kbd> set, <kbd>1</kbd>–<kbd>9</kbd> recall, double tap to center</td></tr>
          <tr><td>Region map of a front</td><td>Zoom in, <kbd>Double click</kbd> or <kbd>Enter</kbd>; <kbd>Backspace</kbd> back out</td></tr>
          <tr><td>Jump to the last report</td><td><kbd>Space</kbd></td></tr>
          <tr><td>Research, upgrades, standing and yards</td><td><kbd>R</kbd> or the Research button</td></tr>
          <tr><td>War room: act, objectives, anchor battles, intel, victory</td><td><kbd>C</kbd> or the WAR button</td></tr>
          <tr><td>Save the game</td><td><kbd>Ctrl</kbd>+<kbd>S</kbd> or the SAVE button; load from the start screen</td></tr>
          <tr><td>Pan</td><td><kbd>Right drag</kbd>, <kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd> or screen edge</td></tr>
          <tr><td>Zoom</td><td><kbd>Mouse wheel</kbd></td></tr>
          <tr><td>Orbit and tilt</td><td><kbd>Middle drag</kbd> or <kbd>Alt</kbd>+<kbd>Left drag</kbd>, <kbd>Q</kbd><kbd>E</kbd> to turn</td></tr>
          <tr><td>Pause</td><td><kbd>Tab</kbd> or the <kbd>II</kbd> button</td></tr>
          <tr><td>Faster / slower</td><td><kbd>+</kbd> <kbd>−</kbd></td></tr>
          <tr><td>Deselect</td><td><kbd>Esc</kbd></td></tr>
          <tr><td>Sound on or off</td><td><kbd>M</kbd></td></tr>
          <tr><td>Debug panel · this help</td><td><kbd>F9</kbd> · <kbd>F1</kbd></td></tr>
        </table>
        <div class="note">Each front is a cluster of dozens of star systems. Helians ride hyperlanes, which cut distance 100×: the main lane between fronts, joined at each cluster's 2 to 6 entry systems (⇌), and local lanes inside a cluster. They never recalibrate. Rajians fold instantly to surveyed points; every jump spends range, and once a quarter or less is left the warp core recalibrates. Fronts in dark fog are unexplored and cannot be selected. Dimmed fronts are shown as last surveyed. Each front's drop line meets the reference plane at the Void Rift's height; a dashed line hangs below it.</div>
        <div class="launch" style="margin-top:14px"><button class="btn primary" data-a="close">Close</button></div>
      </div>
    </div>`);
  root.querySelector('[data-a=close]')!.addEventListener('click', onClose);
  root.addEventListener('click', (e) => {
    if (e.target === root) onClose();
  });
  return root;
}
