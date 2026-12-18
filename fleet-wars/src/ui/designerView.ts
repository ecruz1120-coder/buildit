/**
 * The fleet designer (spec: Fleet doctrines and automation → The fleet designer). A holographic
 * design screen, the one place where every ship of a fleet is drawn individually however large
 * the fleet. Three tabs:
 *  - Formation and plays: pick a formation, drag ships and groups into position, form groups and
 *    give them roles and standing orders, draw plays leg by leg (each leg in kilometres), and set
 *    the playbook that says when an auto fleet runs each play.
 *  - Doctrine and goals: doctrine, auto or manual, the fronts to take, hold, patrol or raid, and
 *    joining another fleet in the same system.
 *  - Composition and designs: the target mix the fleet reinforces toward, and the version and fit
 *    of each hull.
 * Hotkey D opens it for the selected fleet; D or Esc closes it.
 */
import type { DoctrineData, DoctrineId, FactionId, FormationKind, GoalKind, PlayCondition, RoleId, StandingOrder } from '../data/types';
import type { Autonomy, PlayRoute } from '../sim/autonomy';
import type { Fleet, Forces } from '../sim/forces';
import { formationPoints, legsFromPoints } from '../sim/formations';
import type { Research } from '../sim/research';
import type { Vec3 } from '../sim/vec';
import { el, escapeHtml, fmt } from './dom';

type Tab = 'formation' | 'doctrine' | 'composition';

const FORMATION_LABEL: Record<FormationKind, string> = { line: 'Line', wedge: 'Wedge', screen: 'Screen', sphere: 'Sphere' };
const ROLE_LABEL: Record<RoleId, string> = { advance: 'Advance', defend: 'Defend', flank: 'Flank', hold: 'Hold' };
const ORDER_LABEL: Record<StandingOrder, string> = { screen: 'Screen', advance: 'Advance', defend: 'Defend', suppress: 'Suppress', jam: 'Jam', flank: 'Flank', escort: 'Escort', hold: 'Hold', regroup: 'Regroup' };
const WHEN_LABEL: Record<PlayCondition, string> = { outnumbered: 'when outnumbered', outnumbering: 'when outnumbering', attacking: 'when attacking', defending: 'when defending', station: 'when attacking a station', choke: 'when holding a choke point', always: 'always' };
const GOAL_LABEL: Record<GoalKind, string> = { take: 'Take', hold: 'Hold', patrol: 'Patrol', raid: 'Raid' };
const GROUP_COLORS = ['#7ef0ff', '#ffd36e', '#b7ff8a', '#ff9be0', '#a6a8ff', '#ffb27a', '#8affd1', '#ff8a8a', '#e3ff7a', '#7ab8ff', '#ffc4f0', '#c9a6ff'];

interface SlotView {
  key: string;
  label: string;
  count: number;
  group: number;
  pos: Vec3;
  color: string;
  warship: boolean;
}

export class DesignerView {
  readonly root: HTMLElement;
  private body: HTMLElement;
  private head: HTMLElement;
  private toastEl: HTMLElement;
  private tab: Tab = 'formation';
  private fleetId: number | null = null;
  private lastSide = '';
  private lastHead = '';
  private toastTimer = 0;
  open = false;
  onClose: () => void = () => {};
  /** Holo canvas state, in formation space (x toward the enemy, drawn up the screen). */
  private canvas: HTMLCanvasElement | null = null;
  private zoom = 22;
  private slots: SlotView[] = [];
  private dragKey: string | null = null;
  private dragPos: Vec3 | null = null;
  private selGroup = 0;
  /** A play being drawn: the routes so far, and the group whose legs are being clicked in. */
  private draft: { routes: Map<number, Vec3[]>; regroup: boolean } | null = null;
  private showPlay: number | null = null;

  constructor(
    private au: Autonomy,
    private forces: Forces,
    private rs: Research | null,
    private side: FactionId,
    private data: DoctrineData,
  ) {
    this.root = el(`
      <div class="designer-view hidden">
        <div class="rv-frame dv-frame panel">
          <div class="rv-head dv-head"></div>
          <div class="rv-tabs">
            <button class="btn" data-tab="formation">Formation and plays</button>
            <button class="btn" data-tab="doctrine">Doctrine and goals</button>
            <button class="btn" data-tab="composition">Composition and designs</button>
            <span class="grow"></span>
            <button class="btn" data-a="close" title="Close (D or Esc)">Close <kbd>D</kbd></button>
          </div>
          <div class="rv-body dv-body"></div>
          <div class="rv-toast" style="opacity:0"></div>
        </div>
      </div>`);
    this.head = this.root.querySelector('.dv-head')!;
    this.body = this.root.querySelector('.dv-body')!;
    this.toastEl = this.root.querySelector('.rv-toast')!;
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.root.addEventListener('change', (e) => this.onChange(e));
  }

  get fleet(): Fleet | undefined {
    return this.fleetId === null ? undefined : this.forces.fleet(this.fleetId);
  }

  show(fleet: Fleet, tab?: Tab): void {
    if (tab) this.tab = tab;
    this.fleetId = fleet.id;
    this.open = true;
    this.draft = null;
    this.selGroup = 0;
    this.showPlay = null;
    this.root.classList.remove('hidden');
    this.rebuild();
  }

  close(): void {
    this.open = false;
    this.draft = null;
    this.root.classList.add('hidden');
    this.onClose();
  }

  key(e: KeyboardEvent): boolean {
    if (!this.open) return false;
    if (e.code === 'Escape') {
      if (this.draft) {
        this.draft = null;
        this.rebuild();
      } else this.close();
      return true;
    }
    if (e.code === 'KeyD') {
      this.close();
      return true;
    }
    return false;
  }

  toast(text: string): void {
    this.toastEl.textContent = text;
    this.toastEl.style.opacity = '1';
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (this.toastEl.style.opacity = '0'), 2600);
  }

  /** Called from the UI tick: keep the panel in step with the fleet (losses, reinforcements). */
  update(): void {
    if (!this.open) return;
    const f = this.fleet;
    if (!f) {
      this.close();
      return;
    }
    const head = this.headHtml(f);
    if (head !== this.lastHead) {
      this.lastHead = head;
      this.head.innerHTML = head;
    }
    const side = this.sideKey(f);
    const focused = this.root.contains(document.activeElement) && ['INPUT', 'SELECT'].includes(document.activeElement!.tagName);
    if (side !== this.lastSide && !focused && !this.dragKey) this.rebuild();
    else if (this.tab === 'formation') this.draw();
  }

  // ───────────────────────────── building ─────────────────────────────

  private sideKey(f: Fleet): string {
    const p = this.au.plan(f);
    return [this.tab, f.counts.join(','), [...f.groups.keys()].join(','), JSON.stringify([...p.groups]), p.formation, p.doctrine, p.auto, p.plays.length, JSON.stringify(p.playbook), JSON.stringify(p.goals), JSON.stringify([...p.composition]), JSON.stringify([...p.designs]), this.selGroup, !!this.draft, this.draft ? [...this.draft.routes.keys()].join(',') : '', this.showPlay, f.transit ? 1 : 0, f.battle, f.at.node, f.at.sys, this.forces.fleets.length].join('|');
  }

  private rebuild(): void {
    const f = this.fleet;
    if (!f) return;
    this.lastHead = this.headHtml(f);
    this.head.innerHTML = this.lastHead;
    this.lastSide = this.sideKey(f);
    this.root.querySelectorAll<HTMLElement>('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === this.tab));
    this.body.innerHTML = this.tab === 'formation' ? this.formationHtml(f) : this.tab === 'doctrine' ? this.doctrineHtml(f) : this.compositionHtml(f);
    if (this.tab === 'formation') this.mountCanvas();
  }

  private headHtml(f: Fleet): string {
    const p = this.au.plan(f);
    const doc = this.data.doctrines[p.doctrine];
    const goal = p.goals.length ? p.goals[p.goalIndex % p.goals.length] : null;
    return `<div class="rv-title"><div class="title">${escapeHtml(f.name)} <span class="tag ${f.side}">Fleet designer</span></div>
      <div class="sub">${fmt(this.forces.size(f))} ships · ${FORMATION_LABEL[p.formation]} · ${escapeHtml(doc.label)} doctrine · ${goal ? `${GOAL_LABEL[goal.kind]} ${escapeHtml(this.forces.nodeName(goal.node))}` : 'no goals'}</div></div>
      <div class="dv-mode">
        <button class="btn ${p.auto ? 'primary' : ''}" data-a="auto" title="On auto the fleet pursues its goals and runs its plays by itself">Auto</button>
        <button class="btn ${p.auto ? '' : 'primary'}" data-a="manual" title="Under manual command the fleet waits for your orders">Manual</button>
      </div>`;
  }

  // ── formation and plays ──

  private formationHtml(f: Fleet): string {
    const p = this.au.plan(f);
    const fo = this.forces;
    const types = Array.from(f.counts, (_n, t) => ({ n: fo.looseOf(f, t), t })).filter((x) => x.n > 0 && fo.types.def(x.t).id !== 'recon');
    const groups = [...f.groups.entries()].sort((a, b) => a[0] - b[0]);
    const groupRows = groups
      .map(([id, units], k) => {
        const g = this.au.groupPlan(f, id);
        const n = [...units.values()].reduce((a, b) => a + b, 0);
        const what = [...units.keys()].map((t) => fo.types.def(t).name).join(', ');
        const drawing = this.draft && this.selGroup === id;
        const drawn = this.draft?.routes.get(id)?.length ?? 0;
        return `<div class="dv-group ${this.selGroup === id ? 'sel' : ''}" data-group="${id}">
          <div class="row"><i class="dot" style="background:${GROUP_COLORS[k % GROUP_COLORS.length]}"></i><b class="clickable" data-a="pick" data-group="${id}">${escapeHtml(g.name)}</b><span class="muted small">${fmt(n)} · ${escapeHtml(what)}</span></div>
          <div class="row">
            <label>Role <select data-c="role" data-group="${id}">${this.data.roles.list.map((r) => `<option value="${r}" ${g.role === r ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('')}</select></label>
            <label>Orders <select data-c="orders" data-group="${id}"><option value="">By role</option>${this.data.standing.list.map((o) => `<option value="${o}" ${g.orders === o ? 'selected' : ''}>${ORDER_LABEL[o]}</option>`).join('')}</select></label>
          </div>
          <div class="row">
            ${this.draft ? `<button class="btn sm ${drawing ? 'primary' : ''}" data-a="route" data-group="${id}">${drawing ? `Drawing · ${drawn} leg${drawn === 1 ? '' : 's'}` : drawn ? `Redraw (${drawn})` : 'Draw route'}</button>` : ''}
            <button class="btn sm" data-a="detach" data-group="${id}" ${f.transit || f.battle !== null ? 'disabled title="Only an idle fleet can split"' : 'title="Form a new fleet from this group"'}>Detach</button>
            <button class="btn sm" data-a="disband" data-group="${id}">Disband</button>
          </div>
        </div>`;
      })
      .join('');
    const form = types.length
      ? `<div class="dv-form"><select data-c="ftype">${types.map((x) => `<option value="${x.t}">${escapeHtml(fo.types.def(x.t).name)} (${fmt(x.n)} loose)</option>`).join('')}</select>
         <input type="number" min="1" value="${Math.min(4, types[0].n)}" data-c="fcount" class="num"/>
         <button class="btn sm primary" data-a="form" ${f.groups.size >= this.data.space.maxGroups ? 'disabled' : ''}>Form group</button></div>`
      : '<div class="muted small">Every ship is in a group.</div>';
    const plays = p.plays
      .map(
        (pl) => `<div class="dv-play ${this.showPlay === pl.id ? 'sel' : ''}"><b class="clickable" data-a="showplay" data-play="${pl.id}">${escapeHtml(pl.name)}</b>
          <span class="muted small">${pl.routes.map((r) => `${escapeHtml(this.au.groupPlan(f, r.group).name)}: ${r.legs.map((l) => `${l.turn ? `${l.turn > 0 ? 'R' : 'L'}${Math.abs(l.turn)}° ` : ''}${fmt(l.km / 1000)}k km`).join(' → ')}${r.regroup ? ' → regroup' : ''}`).join(' · ')}</span>
          ${f.battle !== null ? `<button class="btn sm primary" data-a="runplay" data-play="${pl.id}">Run</button>` : ''}
          <button class="btn sm" data-a="delplay" data-play="${pl.id}">Delete</button></div>`,
      )
      .join('');
    const draft = this.draft
      ? `<div class="dv-draft"><div class="muted small">Pick a group, click the hologram to lay its legs (right click undoes one). Each leg shows its distance.</div>
          <div class="row"><input type="text" data-c="pname" placeholder="Play name" maxlength="28"/>
          <label class="small"><input type="checkbox" data-c="regroup" ${this.draft.regroup ? 'checked' : ''}/> Regroup at the end</label></div>
          <div class="row"><button class="btn sm primary" data-a="saveplay">Save play</button><button class="btn sm" data-a="cancelplay">Cancel</button></div></div>`
      : `<button class="btn sm" data-a="newplay" ${!f.groups.size ? 'disabled title="Form a group first: plays move groups"' : ''} ${p.plays.length >= this.data.space.maxPlays ? 'disabled' : ''}>Draw a new play</button>`;
    const book = p.playbook
      .map(
        (e, i) => `<div class="row"><select data-c="bookplay" data-i="${i}">${p.plays.map((pl) => `<option value="${pl.id}" ${pl.id === e.play ? 'selected' : ''}>${escapeHtml(pl.name)}</option>`).join('')}</select>
          <select data-c="bookwhen" data-i="${i}">${this.data.playbook.conditions.map((c) => `<option value="${c}" ${c === e.when ? 'selected' : ''}>${WHEN_LABEL[c]}</option>`).join('')}</select>
          <button class="btn sm" data-a="delbook" data-i="${i}">✕</button></div>`,
      )
      .join('');
    return `<div class="dv-split">
      <div class="dv-holo"><canvas class="dv-canvas"></canvas>
        <div class="dv-legend mono">▲ enemy · ${fmt(this.data.space.kmPerBU / 1000)}k km per grid step · drag a stack or group to place it · wheel zoom</div></div>
      <div class="dv-side">
        <h4>Formation</h4>
        <div class="row">${this.data.formations.list.map((k) => `<button class="btn ${p.formation === k ? 'primary' : ''}" data-a="formation" data-k="${k}">${FORMATION_LABEL[k]}</button>`).join('')}</div>
        ${p.slots.size ? `<div class="muted small">${p.slots.size} position${p.slots.size === 1 ? '' : 's'} set by hand · <span class="clickable" data-a="resetslots">reset</span></div>` : ''}
        <h4>Groups <span class="muted small">${f.groups.size} of ${this.data.space.maxGroups}</span></h4>
        ${groupRows || '<div class="muted small">No groups yet. A group keeps its own marker, role and orders.</div>'}
        ${form}
        <h4>Plays <span class="muted small">${p.plays.length} of ${this.data.space.maxPlays}</span></h4>
        ${plays}${draft}
        <h4>Playbook <span class="muted small">auto fleets run the first that applies</span></h4>
        ${book || '<div class="muted small">No entries.</div>'}
        ${p.plays.length ? '<button class="btn sm" data-a="addbook">Add entry</button>' : ''}
      </div></div>`;
  }

  // ── doctrine and goals ──

  private doctrineHtml(f: Fleet): string {
    const p = this.au.plan(f);
    const known = this.knownFronts();
    const goals = p.goals
      .map(
        (g, i) => `<tr class="${i === p.goalIndex % p.goals.length ? 'now' : ''}"><td>${i + 1}</td><td>${GOAL_LABEL[g.kind]}</td><td>${escapeHtml(this.forces.nodeName(g.node))}${g.to ? ` ↔ ${escapeHtml(this.forces.nodeName(g.to))}` : ''}</td>
          <td><span class="muted small">${this.goalStatus(f, g.kind, g.node)}</span></td><td><button class="btn sm" data-a="delgoal" data-i="${i}">✕</button></td></tr>`,
      )
      .join('');
    const opts = known.map((n) => `<option value="${n}">${escapeHtml(this.forces.nodeName(n))}</option>`).join('');
    const here = this.forces.fleets.filter((o) => o !== f && !this.forces.mergeBlock(f, o));
    return `<div class="dv-cols">
      <div><h4>Doctrine</h4><div class="dv-docs">${this.data.doctrines.list
        .map((id) => {
          const d = this.data.doctrines[id];
          return `<button class="dv-doc ${p.doctrine === id ? 'sel' : ''}" data-a="doctrine" data-k="${id}"><b>${escapeHtml(d.label)}</b><span>${escapeHtml(d.tip)}</span>
            <span class="mono small">${d.stance === 'aggressive' ? 'Aggressive' : 'Defensive'} stance · breaks off at ${Math.round(d.retreatLoss * 100)}% lost or ${fmt(d.retreatOdds)}:1 odds</span></button>`;
        })
        .join('')}</div></div>
      <div><h4>Strategy and goals <span class="muted small">reviewed once a sol on auto</span></h4>
        <table class="units"><tr><th>#</th><th>Goal</th><th>Front</th><th>Status</th><th></th></tr>${goals || '<tr><td colspan="5" class="muted">No goals: on auto the fleet holds where it is.</td></tr>'}</table>
        ${p.goals.length < this.data.auto.maxGoals ? `<div class="row dv-goal"><select data-c="gkind">${this.data.auto.goalKinds.map((k) => `<option value="${k}">${GOAL_LABEL[k]}</option>`).join('')}</select>
          <select data-c="gnode">${opts}</select><select data-c="gto"><option value="">(patrol to)</option>${opts}</select>
          <button class="btn sm primary" data-a="addgoal">Add goal</button></div>` : ''}
        <div class="muted small">Take: go and fight until the front is claimed. Hold: stay and meet what comes. Patrol: walk between two fronts. Raid: strike, stay ${fmt((this.data.doctrines.raiding.raidReturnHours ?? 450) / 30)} sols, come home.</div>
        <h4>Join fleets</h4>
        ${here.length ? here.map((o) => `<div class="row"><span>${escapeHtml(o.name)} <span class="muted small">${fmt(this.forces.size(o))} ships</span></span><button class="btn sm" data-a="merge" data-fleet="${o.id}">Join into ${escapeHtml(f.name)}</button></div>`).join('') : '<div class="muted small">No other idle fleet of yours in this system.</div>'}
      </div></div>`;
  }

  private goalStatus(f: Fleet, kind: GoalKind, node: string): string {
    if (kind === 'take' && this.forces.ownerOf(node) === f.side) return 'claimed';
    if (!f.transit && f.at.node === node) return 'there';
    if (f.orders[0]?.target.node === node) return 'on the way';
    return '';
  }

  /** Fronts the side can name in a goal: anything not unknown, and the homeworld. */
  private knownFronts(): string[] {
    const out = this.forces.map.fronts.filter((x) => this.forces.fogState(this.side, x.id) !== 'unknown').map((x) => x.id);
    // Fronts not yet ours first (the likely goals), then our own, then the homeworld.
    const mine = (id: string) => this.forces.ownerOf(id) === this.side;
    return [...out.filter((id) => !mine(id)), ...out.filter(mine), this.side === 'rajian' ? 'rajia' : 'helio'];
  }

  // ── composition and designs ──

  private compositionHtml(f: Fleet): string {
    const p = this.au.plan(f);
    const fo = this.forces;
    const rows = fo.types.defs
      .map((d, t) => ({ d, t }))
      .filter(({ d, t }) => (!d.faction || d.faction === f.side) && d.id !== 'dropship' && (f.counts[t] > 0 || p.composition.has(t) || !this.rs || !this.rs.unitBlock(f.side, d.id)))
      .map(({ d, t }) => {
        const want = p.composition.get(t) ?? 0;
        const design = p.designs.get(t) ?? { version: 1, fit: this.data.fits.default };
        const v = this.rs ? this.rs.currentVersion(f.side, t) : 1;
        const block = this.rs?.unitBlock(f.side, d.id);
        return `<tr><td>${escapeHtml(d.name)}${block ? ` <span class="muted small" title="${escapeHtml(block)}">· not yet</span>` : ''}</td><td class="mono">${fmt(f.counts[t])}</td>
          <td><input type="number" min="0" class="num" data-c="comp" data-t="${t}" value="${want}"/></td>
          <td><select data-c="ver" data-t="${t}">${Array.from({ length: fo.types.data.versions }, (_, i) => i + 1).map((n) => `<option value="${n}" ${design.version === n ? 'selected' : ''}>V${n}</option>`).join('')}</select> <span class="muted small">fielding V${v}</span></td>
          <td>${d.id === 'recon' ? '<span class="muted small">—</span>' : `<select data-c="fit" data-t="${t}">${this.data.fits.list.map((x) => `<option value="${x.id}" ${design.fit === x.id ? 'selected' : ''}>${escapeHtml(x.label)}</option>`).join('')}</select>`}</td></tr>`;
      })
      .join('');
    const share = this.au.strengthShare(f);
    const missing = this.au.missing(f);
    return `<div class="dv-cols"><div>
      <h4>Composition <span class="muted small">on auto, below ${Math.round(this.data.auto.reinforceBelow * 100)}% the fleet orders what is missing at the nearest yard</span></h4>
      <table class="units"><tr><th>Hull</th><th>Have</th><th>Target</th><th>Design version</th><th>Fit</th></tr>${rows}</table>
      <div class="muted small">${p.composition.size ? `At ${Math.round(share * 100)}% of its composition.${missing.size ? ` Still to come: ${[...missing].map(([t, n]) => `${fmt(n)} ${escapeHtml(fo.types.def(t).name.toLowerCase())}`).join(', ')}.` : ' Everything missing is ordered or on its way.'}` : 'No composition set.'}</div>
      </div><div>
      <h4>Fits</h4>
      <table class="units"><tr><th>Fit</th><th>Attack</th><th>Defense</th><th>Speed</th><th>Range</th></tr>${this.data.fits.list
        .map((x) => `<tr><td>${escapeHtml(x.label)}</td>${(['attack', 'defense', 'speed', 'range'] as const).map((k) => `<td class="mono ${x[k] > 1 ? 'good' : x[k] < 1 ? 'warn' : ''}">${x[k] === 1 ? '—' : `${x[k] > 1 ? '+' : '−'}${Math.round(Math.abs(x[k] - 1) * 100)}%`}</td>`).join('')}</tr>`)
        .join('')}</table>
      <div class="muted small">A design version above what the empire fields is posted as an upgrade request; the retrofit itself is run from R&amp;D.</div>
      </div></div>`;
  }

  // ───────────────────────────── the hologram ─────────────────────────────

  private mountCanvas(): void {
    this.canvas = this.body.querySelector('.dv-canvas');
    const c = this.canvas!;
    c.addEventListener('pointerdown', this.onDown);
    c.addEventListener('pointermove', this.onMove);
    c.addEventListener('pointerup', this.onUp);
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom = Math.max(6, Math.min(60, this.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
      this.draw();
    }, { passive: false });
    this.draw();
  }

  private computeSlots(f: Fleet): SlotView[] {
    const squads = this.forces.squadsFor(f);
    const plan = this.au.formationFor(f, squads);
    const order = [...f.groups.keys()].sort((a, b) => a - b);
    const out = new Map<string, SlotView>();
    squads.forEach((q, i) => {
      const key = q.group ? `g${q.group}` : `t${q.type}`;
      const d = this.forces.types.def(q.type);
      const v = out.get(key);
      if (v) {
        v.count += q.units.length;
        return;
      }
      const label = q.group ? this.au.groupPlan(f, q.group).name : d.name;
      const color = q.group ? GROUP_COLORS[order.indexOf(q.group) % GROUP_COLORS.length] : d.category === 'warship' ? (f.side === 'rajian' ? '#ffb648' : '#46c8ff') : '#c7d3e8';
      out.set(key, { key, label, count: q.units.length, group: q.group, pos: plan.slots[i], color, warship: d.category === 'warship' });
    });
    return [...out.values()];
  }

  /** Formation space → canvas pixels: x up the screen toward the enemy, y to the right. */
  private toPx(p: Vec3): [number, number] {
    const c = this.canvas!;
    return [c.width / 2 + p[1] * this.zoom, c.height * 0.58 - p[0] * this.zoom];
  }
  private fromPx(x: number, y: number): Vec3 {
    const c = this.canvas!;
    return [(c.height * 0.58 - y) / this.zoom, (x - c.width / 2) / this.zoom, 0];
  }

  draw(): void {
    const c = this.canvas;
    const f = this.fleet;
    if (!c || !f || !c.isConnected) return;
    const r = c.getBoundingClientRect();
    const w = Math.max(200, Math.round(r.width)), h = Math.max(200, Math.round(r.height));
    if (c.width !== w || c.height !== h) (c.width = w), (c.height = h);
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, w, h);
    // Holographic grid: one step per battle unit, a brighter line every five.
    const [ox, oy] = this.toPx([0, 0, 0]);
    g.lineWidth = 1;
    for (let k = -60; k <= 60; k++) {
      const a = k % 5 === 0 ? 0.13 : 0.05;
      g.strokeStyle = `rgba(110, 220, 255, ${a})`;
      const x = ox + k * this.zoom, y = oy - k * this.zoom;
      if (x >= 0 && x <= w) (g.beginPath(), g.moveTo(x, 0), g.lineTo(x, h), g.stroke());
      if (y >= 0 && y <= h) (g.beginPath(), g.moveTo(0, y), g.lineTo(w, y), g.stroke());
    }
    g.fillStyle = 'rgba(255, 120, 100, 0.7)';
    g.font = '11px ui-monospace, monospace';
    g.textAlign = 'center';
    g.fillText('▲ ENEMY', w / 2, 16);
    this.slots = this.computeSlots(f);
    // Every ship individually: a golden-angle disc of dots around its slot.
    for (const s of this.slots) {
      const pos = this.dragKey === s.key && this.dragPos ? this.dragPos : s.pos;
      const [cx, cy] = this.toPx(pos);
      const step = Math.max(2.4, Math.min(7, this.zoom * (s.warship ? 0.3 : 0.2)));
      const size = s.warship ? Math.max(2.4, step * 0.75) : Math.max(2, step * 0.6);
      g.fillStyle = s.color;
      g.globalAlpha = this.selGroup && s.group !== this.selGroup ? 0.35 : 0.95;
      for (let i = 0; i < s.count; i++) {
        const rr = Math.sqrt(i) * step;
        const a = i * 2.39996;
        g.fillRect(cx + Math.cos(a) * rr - size / 2, cy + Math.sin(a) * rr - size / 2, size, size);
      }
      g.globalAlpha = 1;
      const rad = Math.sqrt(s.count) * step + 6;
      g.strokeStyle = s.group === this.selGroup && s.group ? '#ffffff' : 'rgba(126, 240, 255, 0.35)';
      g.beginPath();
      g.arc(cx, cy, rad, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = 'rgba(220, 240, 255, 0.85)';
      g.textAlign = 'center';
      g.fillText(`${s.label} · ${s.count}`, cx, cy + rad + 12);
    }
    // Routes: the play shown, and the one being drawn.
    const routeOf = (group: number) => this.slots.find((s) => s.group === group);
    const drawRoute = (from: Vec3, pts: Vec3[], color: string, dashed: boolean, regroup: boolean) => {
      g.strokeStyle = color;
      g.fillStyle = color;
      g.lineWidth = 2;
      g.setLineDash(dashed ? [6, 5] : []);
      let prev = from;
      for (const p of pts) {
        const [x0, y0] = this.toPx(prev), [x1, y1] = this.toPx(p);
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        g.stroke();
        const ang = Math.atan2(y1 - y0, x1 - x0);
        g.beginPath();
        g.moveTo(x1, y1);
        g.lineTo(x1 - 9 * Math.cos(ang - 0.4), y1 - 9 * Math.sin(ang - 0.4));
        g.lineTo(x1 - 9 * Math.cos(ang + 0.4), y1 - 9 * Math.sin(ang + 0.4));
        g.fill();
        const km = Math.hypot(p[0] - prev[0], p[1] - prev[1]) * this.data.space.kmPerBU;
        g.fillText(`${fmt(Math.round(km / 1000))}k km`, (x0 + x1) / 2 + 8, (y0 + y1) / 2 - 6);
        prev = p;
      }
      if (regroup && pts.length) {
        const [x0, y0] = this.toPx(prev), [x1, y1] = this.toPx(from);
        g.setLineDash([2, 6]);
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        g.stroke();
      }
      g.setLineDash([]);
      g.lineWidth = 1;
    };
    const p = this.au.plan(f);
    if (this.showPlay !== null && !this.draft) {
      const play = p.plays.find((x) => x.id === this.showPlay);
      for (const r of play?.routes ?? []) {
        const s = routeOf(r.group);
        if (s) drawRoute(s.pos, formationPoints(s.pos, r.legs, this.data.space.kmPerBU), s.color, false, r.regroup);
      }
    }
    if (this.draft) for (const [group, pts] of this.draft.routes) {
      const s = routeOf(group);
      if (s) drawRoute(s.pos, pts, s.color, group !== this.selGroup, this.draft.regroup);
    }
  }

  private hit(x: number, y: number): SlotView | null {
    let best: SlotView | null = null, bd = Infinity;
    for (const s of this.slots) {
      const [cx, cy] = this.toPx(s.pos);
      const d = Math.hypot(cx - x, cy - y);
      const step = Math.max(2.4, Math.min(7, this.zoom * (s.warship ? 0.3 : 0.2)));
      if (d <= Math.sqrt(s.count) * step + 10 && d < bd) (bd = d), (best = s);
    }
    return best;
  }

  private local(e: PointerEvent): [number, number] {
    const r = this.canvas!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private onDown = (e: PointerEvent): void => {
    const f = this.fleet;
    if (!f || !this.canvas) return;
    const [x, y] = this.local(e);
    if (this.draft && this.selGroup) {
      const pts = this.draft.routes.get(this.selGroup) ?? [];
      if (e.button === 2) pts.pop();
      else if (pts.length < this.data.space.maxLegs) pts.push(this.fromPx(x, y));
      else this.toast(`At most ${this.data.space.maxLegs} legs per route.`);
      this.draft.routes.set(this.selGroup, pts);
      this.rebuild();
      return;
    }
    if (e.button !== 0) return;
    const s = this.hit(x, y);
    if (!s) return;
    if (s.group) this.selGroup = s.group;
    this.dragKey = s.key;
    this.dragPos = s.pos;
    this.canvas.setPointerCapture(e.pointerId);
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.dragKey) return;
    const [x, y] = this.local(e);
    const p = this.fromPx(x, y);
    // Snap to half a battle unit.
    this.dragPos = [Math.round(p[0] * 2) / 2, Math.round(p[1] * 2) / 2, 0];
    this.draw();
  };

  private onUp = (): void => {
    const f = this.fleet;
    if (this.dragKey && this.dragPos && f) {
      const s = this.slots.find((x) => x.key === this.dragKey);
      if (s && (s.pos[0] !== this.dragPos[0] || s.pos[1] !== this.dragPos[1])) this.au.setSlot(f, this.dragKey, this.dragPos);
    }
    this.dragKey = null;
    this.dragPos = null;
    this.rebuild();
  };

  // ───────────────────────────── input ─────────────────────────────

  private onClick(e: MouseEvent): void {
    const t = e.target as HTMLElement;
    if (t === this.root) return this.close();
    const tab = t.closest<HTMLElement>('[data-tab]')?.dataset.tab as Tab | undefined;
    if (tab) {
      this.tab = tab;
      return this.rebuild();
    }
    const b = t.closest<HTMLElement>('[data-a]');
    const f = this.fleet;
    if (!b || !f) return;
    const a = b.dataset.a!;
    const group = Number(b.dataset.group);
    const i = Number(b.dataset.i);
    const res = (r: { ok: boolean; reason?: string }, ok: string) => this.toast(r.ok ? ok : r.reason ?? 'Not possible.');
    const p = this.au.plan(f);
    const val = (sel: string) => (this.body.querySelector(sel) as HTMLInputElement | HTMLSelectElement | null)?.value ?? '';
    switch (a) {
      case 'close':
        return this.close();
      case 'auto':
        this.au.handBack(f);
        this.toast(`${f.name} is on auto.`);
        break;
      case 'manual':
        this.au.takeOver(f);
        this.toast(`${f.name} is under your command.`);
        break;
      case 'formation':
        this.au.setFormation(f, b.dataset.k as FormationKind);
        break;
      case 'resetslots':
        p.slots.clear();
        break;
      case 'pick':
        this.selGroup = this.selGroup === group ? 0 : group;
        break;
      case 'form': {
        const type = Number(val('[data-c="ftype"]'));
        const n = Math.max(1, Math.floor(Number(val('[data-c="fcount"]')) || 1));
        const id = this.au.formGroup(f, type, n);
        if (id) this.selGroup = id;
        this.toast(id ? `${this.au.groupPlan(f, id).name} formed.` : 'No group formed.');
        break;
      }
      case 'disband':
        this.au.disband(f, group);
        if (this.selGroup === group) this.selGroup = 0;
        this.draft?.routes.delete(group);
        break;
      case 'detach': {
        const name = `${this.au.groupPlan(f, group).name}`;
        const nf = this.forces.detach(f, group, name);
        this.toast(nf ? `${name} is now a fleet of its own.` : 'Only an idle fleet can split.');
        this.selGroup = 0;
        break;
      }
      case 'newplay':
        this.draft = { routes: new Map(), regroup: true };
        this.showPlay = null;
        if (!this.selGroup) this.selGroup = [...f.groups.keys()][0] ?? 0;
        break;
      case 'route':
        this.selGroup = group;
        this.draft?.routes.set(group, []);
        break;
      case 'cancelplay':
        this.draft = null;
        break;
      case 'saveplay': {
        if (!this.draft) break;
        const routes: PlayRoute[] = [];
        for (const [g, pts] of this.draft.routes) {
          const s = this.slots.find((x) => x.group === g);
          if (s && pts.length) routes.push({ group: g, legs: legsFromPoints(s.pos, pts, this.data.space.kmPerBU), regroup: this.draft.regroup });
        }
        const r = this.au.addPlay(f, val('[data-c="pname"]').trim(), routes);
        res(r, 'Play saved.');
        if (r.ok) {
          this.draft = null;
          this.showPlay = r.id ?? null;
        }
        break;
      }
      case 'showplay': {
        const id = Number(b.dataset.play);
        this.showPlay = this.showPlay === id ? null : id;
        break;
      }
      case 'runplay':
        res(this.au.runPlay(f, Number(b.dataset.play)), 'Play called.');
        break;
      case 'delplay':
        this.au.deletePlay(f, Number(b.dataset.play));
        break;
      case 'addbook':
        this.au.setPlaybook(f, [...p.playbook, { play: p.plays[0].id, when: 'always' }]);
        break;
      case 'delbook':
        this.au.setPlaybook(f, p.playbook.filter((_, k) => k !== i));
        break;
      case 'doctrine':
        this.au.setDoctrine(f, b.dataset.k as DoctrineId);
        this.toast(`${this.data.doctrines[b.dataset.k as DoctrineId].label} doctrine.`);
        break;
      case 'addgoal': {
        const kind = val('[data-c="gkind"]') as GoalKind;
        const to = val('[data-c="gto"]');
        res(this.au.addGoal(f, { kind, node: val('[data-c="gnode"]'), ...(kind === 'patrol' && to ? { to } : {}) }), 'Goal added.');
        break;
      }
      case 'delgoal':
        this.au.removeGoal(f, i);
        break;
      case 'merge': {
        const o = this.forces.fleet(Number(b.dataset.fleet));
        if (o) res(this.forces.merge(f, o), `${o.name} joins ${f.name}.`);
        break;
      }
    }
    this.rebuild();
  }

  private onChange(e: Event): void {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    const f = this.fleet;
    const c = t.dataset.c;
    if (!f || !c) return;
    const group = Number(t.dataset.group);
    const type = Number(t.dataset.t);
    const i = Number(t.dataset.i);
    const p = this.au.plan(f);
    switch (c) {
      case 'role':
        this.au.groupPlan(f, group).role = t.value as RoleId;
        break;
      case 'orders':
        this.au.groupPlan(f, group).orders = (t.value || null) as StandingOrder | null;
        break;
      case 'regroup':
        if (this.draft) this.draft.regroup = (t as HTMLInputElement).checked;
        this.draw();
        return;
      case 'bookplay':
        this.au.setPlaybook(f, p.playbook.map((x, k) => (k === i ? { ...x, play: Number(t.value) } : x)));
        break;
      case 'bookwhen':
        this.au.setPlaybook(f, p.playbook.map((x, k) => (k === i ? { ...x, when: t.value as PlayCondition } : x)));
        break;
      case 'comp':
        this.au.setComposition(f, type, Math.max(0, Number(t.value) || 0));
        break;
      case 'ver':
        this.au.setDesign(f, type, { version: Number(t.value) });
        break;
      case 'fit':
        this.au.setDesign(f, type, { fit: t.value });
        break;
      default:
        return;
    }
    this.rebuild();
  }
}
