/**
 * The research command (spec: Progression). One overlay, four tabs:
 *  - Tree: the side's research tree, five phase columns by three rows, with the paths, costs and
 *    what blocks each node.
 *  - Upgrades: ship versions and the recon line under the unlock rule, with the spreading retrofits.
 *  - Standing: rank, experience, reputation and influence, and what influence buys.
 *  - Yards: lost fleets that can be rebuilt, replacements and repairs under way.
 * Hotkey R opens and closes it; Esc closes it.
 */
import type { FactionId, TechNode, TechRow } from '../data/types';
import type { Economy } from '../sim/economy';
import type { Forces } from '../sim/forces';
import type { Frontier } from '../sim/frontier';
import { ROWS, type Research } from '../sim/research';
import { el, escapeHtml, fmt } from './dom';
import { big } from './systemView';

type Tab = 'tree' | 'upgrades' | 'standing' | 'yards';
const ROW_LABEL: Record<TechRow, string> = { development: 'Development', military: 'Military', expansion: 'Expansion' };

export class ResearchView {
  readonly root: HTMLElement;
  private body: HTMLElement;
  private head: HTMLElement;
  private toastEl: HTMLElement;
  private tab: Tab = 'tree';
  private last = '';
  private toastTimer = 0;
  private rebuildAt: number | null = null;
  open = false;
  onClose: () => void = () => {};

  constructor(
    private rs: Research,
    private eco: Economy,
    private forces: Forces,
    private frontier: Frontier | null,
    private side: FactionId,
  ) {
    this.root = el(`
      <div class="research-view hidden">
        <div class="rv-frame panel">
          <div class="rv-head"></div>
          <div class="rv-tabs">
            <button class="btn" data-tab="tree">Tree</button>
            <button class="btn" data-tab="upgrades">Upgrades</button>
            <button class="btn" data-tab="standing">Standing</button>
            <button class="btn" data-tab="yards">Yards</button>
            <span class="grow"></span>
            <button class="btn" data-a="close" title="Close (R or Esc)">Close <kbd>R</kbd></button>
          </div>
          <div class="rv-body"></div>
          <div class="rv-toast" style="opacity:0"></div>
        </div>
      </div>`);
    this.head = this.root.querySelector('.rv-head')!;
    this.body = this.root.querySelector('.rv-body')!;
    this.toastEl = this.root.querySelector('.rv-toast')!;
    this.root.addEventListener('click', (e) => this.onClick(e));
  }

  toggle(): void {
    if (this.open) this.close();
    else this.show();
  }

  show(tab?: Tab): void {
    if (tab) this.tab = tab;
    this.open = true;
    this.root.classList.remove('hidden');
    this.last = '';
    this.update();
  }

  close(): void {
    this.open = false;
    this.root.classList.add('hidden');
    this.onClose();
  }

  key(e: KeyboardEvent): boolean {
    if (!this.open) return false;
    if (e.code === 'Escape' || e.code === 'KeyR') {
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

  private onClick(e: MouseEvent): void {
    const t = e.target as HTMLElement;
    if (t === this.root) return this.close();
    const tab = t.closest<HTMLElement>('[data-tab]')?.dataset.tab as Tab | undefined;
    if (tab) {
      this.tab = tab;
      this.last = '';
      return this.update();
    }
    const b = t.closest<HTMLElement>('[data-a]');
    if (!b) return;
    const a = b.dataset.a!;
    const r = (res: { ok: boolean; reason?: string } | { ok: true }, ok: string) => {
      this.toast('reason' in res && res.reason ? res.reason : ok);
      this.last = '';
      this.update();
    };
    const sd = this.side;
    switch (a) {
      case 'close':
        return this.close();
      case 'research':
        return r(this.rs.research(sd, b.dataset.id!), `Researched: ${this.rs.node(sd, b.dataset.id!).name}.`);
      case 'path':
        return r(this.rs.openPath(sd, Number(b.dataset.phase), b.dataset.row as TechRow), 'Path opened.');
      case 'upgrade':
        return r(this.rs.startUpgrade(sd, Number(b.dataset.type)), 'Upgrade approved; the retrofit begins.');
      case 'core':
        return r(this.rs.spendCore(sd), 'AV core broken down for research.');
      case 'funds':
        return r(this.rs.emergencyFunds(sd), 'Emergency funds drawn.');
      case 'map':
        return r(this.rs.buyMap(sd), 'Captured charts bought.');
      case 'reinforce':
        return r(this.rs.requestReinforcements(sd), 'Reinforcements on their way to the homeworld.');
      case 'rebuild-pick':
        this.rebuildAt = Number(b.dataset.id);
        this.last = '';
        return this.update();
      case 'rebuild': {
        const s = this.eco.settlements.find((x) => x.id === Number(b.dataset.s));
        if (!s || this.rebuildAt === null) return;
        const id = this.rebuildAt;
        this.rebuildAt = null;
        return r(this.rs.rebuild(sd, id, s), 'Rebuild ordered.');
      }
    }
  }

  update(): void {
    if (!this.open) return;
    const sd = this.side;
    const sp = this.rs.sides[sd];
    const st = this.eco.stocks[sd];
    const out = this.rs.shipOutput(sd);
    const head = `<div class="rv-title"><h3>Research command</h3><div class="sub">${escapeHtml(this.rs.rankName(sd))} · ${this.eco.phaseLabel()} · ${Math.floor(this.eco.year())}${this.rs.stagnant() ? ' · <b class="warn">Stagnation: research costs ×3</b>' : ''}</div></div>
      <div class="rv-stats">
        <div><span class="k">Research</span><b class="mono">${big(st.research)}</b><span class="d mono">+${big(this.rateRP())}/yr</span></div>
        <div><span class="k">Reputation</span><b class="mono">${Math.floor(sp.reputation)}</b></div>
        <div><span class="k">Influence</span><b class="mono">${fmt(sp.influence, 1)}</b><span class="d mono">+${fmt(this.rs.influenceRate(sd), 1)}/yr</span></div>
        <div><span class="k">Experience</span><b class="mono">${Math.floor(sp.xp)}</b></div>
        ${out.leadTarget ? `<div title="Research ships watching enemy territory"><span class="k">Reverse-engineering</span><b>${escapeHtml(this.rs.node(sd, out.leadTarget).name)}</b><span class="d mono">${fmt(((sp.progress.get(out.leadTarget) ?? 0) / this.rs.cost(sd, out.leadTarget)) * 100, 0)}%</span></div>` : ''}
      </div>`;
    const body = this.tab === 'tree' ? this.treeHtml() : this.tab === 'upgrades' ? this.upgradesHtml() : this.tab === 'standing' ? this.standingHtml() : this.yardsHtml();
    const key = head + body + this.tab;
    if (key === this.last) return;
    this.last = key;
    this.head.innerHTML = head;
    const scroll = this.body.scrollTop;
    this.body.innerHTML = body;
    this.body.scrollTop = scroll;
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-tab]')) b.classList.toggle('active', b.dataset.tab === this.tab);
  }

  private rateRP(): number {
    const r = this.eco.rates(this.side).income.research;
    const k = this.eco.length.outputMultiplier;
    return r + this.rs.data.research.homeworldPerYear * k + this.rs.shipOutput(this.side).research;
  }

  // ── tree ──

  private treeHtml(): string {
    const sd = this.side;
    const phase = this.rs.phase();
    const labels = this.eco.data.phases.list;
    let html = `<div class="rv-tree" style="grid-template-columns: 110px repeat(6, minmax(150px, 1fr))"><div></div>`;
    for (let p = 0; p <= 5; p++) html += `<div class="rv-col ${p > phase ? 'future' : p === phase ? 'now' : ''}">${escapeHtml(labels.find((x) => x.phase === p)?.label ?? `Phase ${p}`)}<span class="mono">${fmt(this.rs.data.firstCost[p] * this.eco.length.costMultiplier, 0)} RP+</span></div>`;
    for (const row of ROWS) {
      html += `<div class="rv-row">${ROW_LABEL[row]}</div>`;
      for (let p = 0; p <= 5; p++) {
        const nodes = this.rs.tree(sd).filter((n) => n.phase === p && n.row === row);
        const open = this.rs.pathOpen(sd, p, row);
        const pb = this.rs.pathBlock(sd, p, row);
        const path = p === 0 ? '' : open ? `<div class="rv-path open">Path open</div>` : `<button class="btn rv-path ${pb ? '' : 'primary'}" data-a="path" data-phase="${p}" data-row="${row}" title="${escapeHtml(pb ?? 'Open this path')}">${pb ? '🔒 ' : ''}Open path · ${this.rs.data.progression.pathInfluence[p]} inf · rep ${this.rs.data.progression.pathReputation[p]}</button>`;
        html += `<div class="rv-cell ${p > phase ? 'future' : ''}">${path}${nodes.map((n) => this.nodeHtml(n)).join('')}</div>`;
      }
    }
    return html + '</div>';
  }

  private nodeHtml(n: TechNode): string {
    const sd = this.side;
    const done = this.rs.has(sd, n.id);
    const block = done ? null : this.rs.researchBlock(sd, n.id);
    const ready = !done && !block;
    const near = !done && block && !this.rs.researchBlock(sd, n.id, true);
    const cls = done ? 'done' : ready ? 'ready' : near ? 'near' : 'locked';
    const u = n.unlocks;
    const parts: string[] = [];
    if (u?.units?.length) parts.push(u.units.map((x) => this.forces.types.def(this.forces.types.idx(x)).name).join(', '));
    if (u?.buildings?.length) parts.push(u.buildings.map((x) => this.eco.building(x).name).join(', '));
    if (n.does) parts.push(n.does);
    const progress = this.rs.sides[sd].progress.get(n.id);
    const title = [n.name, parts.join(' · '), n.prereqs.length ? `Needs: ${n.prereqs.map((p) => this.rs.node(sd, p).name).join(', ')}` : '', block && !done ? block : '', n.source === 'new' ? 'Proposed node (tech tree document [New])' : ''].filter(Boolean).join('\n');
    return `<div class="rv-node ${cls}${n.gate ? ' gate' : ''}" title="${escapeHtml(title)}">
      <div class="n">${n.gate ? '◆ ' : ''}${escapeHtml(n.name)}</div>
      <div class="u">${escapeHtml(parts.join(' · ') || (n.start ? 'Starting technology' : ''))}</div>
      ${done ? '<div class="s">✓ Researched</div>' : ready ? `<button class="btn primary mini-r" data-a="research" data-id="${n.id}">Research · ${fmt(this.rs.cost(sd, n.id) - (progress ?? 0), 0)} RP</button>` : `<div class="s">${escapeHtml(block ?? '')}${progress ? ` · ${fmt((progress / this.rs.cost(sd, n.id)) * 100, 0)}% by research ships` : ''}</div>`}
    </div>`;
  }

  // ── upgrades ──

  private upgradesHtml(): string {
    const sd = this.side;
    const sp = this.rs.sides[sd];
    const recon = this.forces.types.idx('recon');
    const rows: string[] = [];
    const hulls = this.forces.types.defs
      .map((d, i) => ({ d, i }))
      .filter(({ d, i }) => (!d.faction || d.faction === sd) && (i === recon || d.upgradable.length > 0));
    for (const { d, i } of hulls) {
      const v = this.rs.currentVersion(sd, i);
      const cap = this.rs.versionCap(sd, i);
      const top = i === recon ? 3 : this.forces.units.versions;
      const block = v >= top ? null : this.rs.upgradeBlock(sd, i);
      const c = v >= top ? null : this.rs.upgradeCost(sd, i);
      const roll = sp.rollouts.find((r) => r.type === i);
      const name = i === recon ? this.rs.reconName(v) : d.name;
      const next = i === recon ? this.rs.reconName(v + 1) : `V${v + 1}`;
      const fielded = this.countFielded(i);
      rows.push(`<tr>
        <td><b>${escapeHtml(name)}</b>${i === recon ? '' : ` <span class="mono dim">V${v}</span>`}<div class="dim small">${escapeHtml(i === recon ? 'Recon line' : d.upgradable.join(', '))}</div></td>
        <td class="mono">${fielded.map(([ver, n]) => `${i === recon ? this.rs.reconName(ver) : `V${ver}`}×${n}`).join(' ') || '—'}</td>
        <td class="mono">${i === recon ? this.rs.reconName(cap) : `V${cap}`}</td>
        <td>${roll ? `<div class="roll"><div class="bar"><i style="width:${Math.min(100, ((this.rs.now - roll.start) / roll.hours) * 100)}%"></i></div><span class="small dim">from ${escapeHtml(roll.originName)} · ${fmt(this.rs.radius(roll), 0)} / ${fmt(roll.reach, 0)} ly</span></div>` : ''}</td>
        <td>${v >= top ? '<span class="dim">Top version</span>' : `<button class="btn ${block ? '' : 'primary'}" data-a="upgrade" data-type="${i}" ${block ? 'disabled' : ''} title="${escapeHtml(block ?? '')}">→ ${escapeHtml(next)}</button><div class="small ${block ? 'warn' : 'dim'}">${escapeHtml(block ?? `${fmt(c!.research, 0)} RP · ${big(c!.cost.materials)} kt · ${big(c!.cost.capital)} UC · ${big(c!.cost.energy)} TJ`)}</div>`}</td>
      </tr>`);
    }
    return `<p class="dim small">Spec: an upgrade is bought only when the act's tier allows it, reputation meets the threshold, its path is open, its research is done and the capital is on hand. It then spreads from the credited yard as a sphere over 5 to 10 years; fleets outside the sphere fight with the old version.</p>
      <table class="rv-table"><thead><tr><th>Hull</th><th>In service</th><th>Research allows</th><th>Retrofit</th><th>Next</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
  }

  private countFielded(type: number): [number, number][] {
    const st = this.forces.stores[this.side];
    const m = new Map<number, number>();
    for (const f of this.forces.fleets) {
      if (f.side !== this.side || !f.counts[type]) continue;
      for (const i of st.unitsOf(f.id)) if (st.type[i] === type) m.set(st.version[i], (m.get(st.version[i]) ?? 0) + 1);
    }
    return [...m].sort((a, b) => a[0] - b[0]);
  }

  // ── standing ──

  private standingHtml(): string {
    const sd = this.side;
    const sp = this.rs.sides[sd];
    const p = this.rs.data.progression;
    const rank = this.rs.rank(sd);
    const nextXp = p.rankXp[rank + 1];
    const ceil = this.rs.ceiling(sd);
    const cores = this.frontier?.avCores[sd] ?? 0;
    const pct = nextXp ? ((sp.xp - p.rankXp[rank]) / (nextXp - p.rankXp[rank])) * 100 : 100;
    const out = this.rs.shipOutput(sd);
    return `<div class="rv-standing">
      <section><h4>Rank</h4>
        <div class="big">${escapeHtml(p.ranks[rank])}</div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="small dim">${Math.floor(sp.xp)} XP${nextXp ? ` · ${p.ranks[rank + 1]} at ${nextXp}` : ' · highest rank'}. Experience never falls below the floor of your rank.</div>
        <div class="small">Fleet ceiling open: <b>${Math.round(ceil.share * 100)}%</b> — ${ceil.fleets} fleets, ${fmt(ceil.warships, 0)} warships and ${fmt(ceil.spacecraft, 0)} spacecraft per fleet <span class="dim">(limits ships ordered, fleets joined and fleets formed)</span>.</div>
      </section>
      <section><h4>Reputation and influence</h4>
        <div class="small">Reputation <b>${Math.floor(sp.reputation)}</b> with ${sd === 'rajian' ? 'the High Council' : 'Helian command'}. Lane keys held: <b>${this.rs.laneKeys(sd)}</b>.</div>
        <div class="small">Path thresholds by phase: ${p.pathReputation.map((r, i) => `${i === 0 ? 'Pre-war' : `P${i}`} ${r}`).join(' · ')}</div>
        <div class="small">Influence <b>${fmt(sp.influence, 1)}</b>, +${fmt(this.rs.influenceRate(sd), 1)} a year (${p.influencePerYear.base} + ${p.influencePerYear.perReputation} × reputation + ${p.influencePerYear.perLaneKey} per lane key).</div>
        <div class="rv-actions">
          <button class="btn" data-a="funds" title="Half a year of capital income at once">Emergency funds · ${p.emergencyFunds.influence} inf</button>
          <button class="btn" data-a="map" title="Reveal the nearest uncharted front">Captured charts · ${p.capturedMap.influence} inf</button>
          <button class="btn" data-a="reinforce" title="12 of the best strike craft in service, at the homeworld">Reinforcements · ${p.reinforcements.influence} inf</button>
        </div>
      </section>
      <section><h4>Research sources</h4>
        <div class="small">Homeworld: ${fmt(this.rs.data.research.homeworldPerYear * this.eco.length.outputMultiplier, 0)} RP a year. Institutes: ${big(this.eco.rates(sd).income.research)} a year.</div>
        <div class="small">Science ships: ${fmt(out.research, 1)} RP and ${fmt(out.energy, 0)} TJ a year. Research ships: ${out.leadTarget ? `${fmt(out.lead, 1)} a year toward ${escapeHtml(this.rs.node(sd, out.leadTarget).name)}` : 'nothing in view'}.</div>
        <div class="small">Bodies studied: ${this.rs.sides[sd].studied.size}. Studies under way: ${this.rs.sides[sd].studies.length}.</div>
        <div class="rv-actions"><button class="btn ${cores ? 'primary' : ''}" data-a="core" ${cores ? '' : 'disabled'}>Break down an AV core · +${fmt(this.rs.coreValue(), 0)} RP (${cores} held)</button></div>
      </section>
    </div>`;
  }

  // ── yards ──

  private yardsHtml(): string {
    const sd = this.side;
    const sp = this.rs.sides[sd];
    const name = (t: number, v: number) => (t === this.forces.types.idx('recon') ? this.rs.reconName(v) : `${this.forces.types.def(t).name} V${v}`);
    const lost = sp.lostFleets
      .slice()
      .reverse()
      .map((lf) => {
        const ships = [...lf.ships].map(([k, n]) => {
          const [t, v] = k.split(':').map(Number);
          return `${n} ${name(t, v)}`;
        });
        const picking = this.rebuildAt === lf.id;
        const yards = picking
          ? this.eco
              .of(sd)
              .map((s) => {
                const block = this.rs.rebuildBlock(sd, lf.id, s);
                const q = this.rs.rebuildQuote(sd, lf.id, s);
                return `<button class="btn ${block ? '' : 'primary'}" data-a="rebuild" data-s="${s.id}" ${block ? 'disabled' : ''} title="${escapeHtml(block ?? `${big(q.cost.capital)} UC · ready in ${Math.ceil(q.hours)} h`)}">${escapeHtml(s.name)}</button>`;
              })
              .join('')
          : '';
        return `<div class="rv-lost"><b>${escapeHtml(lf.name)}</b> <span class="dim small">lost ${Math.floor(this.eco.year(lf.lostAt))}</span><div class="small">${escapeHtml(ships.join(', '))}</div>
          ${picking ? `<div class="rv-actions">${yards}</div>` : `<button class="btn" data-a="rebuild-pick" data-id="${lf.id}">Rebuild at 90%…</button>`}</div>`;
      });
    const jobs = sp.repairs.map((j) => {
      const f = this.forces.fleet(j.fleet);
      return `<div class="small">${escapeHtml(f?.name ?? '—')}: repairs ${fmt((j.healed / Math.max(1, j.total)) * 100, 0)}%</div>`;
    });
    const due = sp.deliveries.map((d) => `<div class="small">${escapeHtml(d.name)}: ${d.items.reduce((n, x) => n + x[2], 0)} ships in ${Math.max(0, Math.ceil(d.due - this.rs.now))} h</div>`);
    return `<p class="dim small">Repairs cost 10% of a ship's cost times its damage; replacing a lost ship costs 50%, a lost fleet 90%. Light shipyards handle spacecraft, shipyards corvettes to cruisers, capital shipyards battleships and larger. Repair and replace a fleet from its fleet panel when it sits at your own world or station.</p>
      <div class="rv-yards"><section><h4>Lost fleets</h4>${lost.join('') || '<div class="dim small">None.</div>'}</section>
      <section><h4>Under way</h4>${[...jobs, ...due].join('') || '<div class="dim small">Nothing.</div>'}</section></div>`;
  }
}
