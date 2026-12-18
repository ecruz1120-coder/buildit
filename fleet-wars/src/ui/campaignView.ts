/**
 * The war room (spec: Campaign; milestone 10). One overlay, hotkey C:
 *  - the act and phase, with the act timeline;
 *  - the act's objectives and their progress, and the command to advance early;
 *  - the anchor battles, upcoming and fought;
 *  - the homeworld-intel meter, the fleet ceiling and the three victory conditions.
 * Also the end-of-war screen.
 */
import type { FactionId } from '../data/types';
import type { Campaign, Outcome } from '../sim/campaign';
import { HOME_OF } from '../sim/fog';
import { ENEMY } from '../sim/forces';
import { el, escapeHtml, fmt } from './dom';

const pct = (v: number) => `${Math.round(v * 100)}%`;

export class CampaignView {
  readonly root: HTMLElement;
  private body: HTMLElement;
  private toastEl: HTMLElement;
  private last = '';
  private toastTimer = 0;
  open = false;
  onClose: () => void = () => {};
  /** Open a battle from the anchor list. */
  onBattle: (id: number) => void = () => {};

  constructor(private camp: Campaign, private side: FactionId) {
    this.root = el(`
      <div class="campaign-view hidden">
        <div class="cv-frame panel">
          <div class="rv-tabs"><b class="cv-title">War room</b><span class="grow"></span>
            <button class="btn" data-a="close" title="Close (C or Esc)">Close <kbd>C</kbd></button></div>
          <div class="cv-body"></div>
          <div class="rv-toast" style="opacity:0"></div>
        </div>
      </div>`);
    this.body = this.root.querySelector('.cv-body')!;
    this.toastEl = this.root.querySelector('.rv-toast')!;
    this.root.addEventListener('click', (e) => this.onClick(e));
  }

  toggle(): void {
    if (this.open) this.close();
    else this.show();
  }
  show(): void {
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
    if (e.code === 'Escape' || e.code === 'KeyC') {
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
    const b = t.closest<HTMLElement>('[data-a]');
    if (!b) return;
    switch (b.dataset.a) {
      case 'close':
        return this.close();
      case 'advance': {
        const why = this.camp.advanceBlock();
        if (why) return this.toast(why);
        this.camp.advanceAct();
        this.toast(`${this.camp.act.tag}: ${this.camp.act.name} begins.`);
        this.last = '';
        return this.update();
      }
      case 'battle':
        this.close();
        return this.onBattle(Number(b.dataset.id));
    }
  }

  /** The act in a word, for the top bar. */
  tag(): string {
    const a = this.camp.act;
    return `${a.tag} · ${a.name}`;
  }

  update(): void {
    if (!this.open) return;
    const c = this.camp;
    const sd = this.side;
    const en = ENEMY[sd];
    const act = c.act;
    const objectives = c.objectives(sd);
    const ceil = c.research.ceiling(sd);
    const v = c.data.victory;
    const sy = Math.floor(c.storyYear());
    const anchors = [...c.anchors.values()];
    const key = JSON.stringify([c.actIndex, sy, objectives.map((o) => [o.have, o.done]), anchors.map((a) => [a.fired, a.winner]), c.intel[sd], c.located[sd], c.homeYears(sd).toFixed(1), c.keysHeld(sd), c.frontsHeld(sd), ceil, c.room(sd, 'warship'), c.room(sd, 'spacecraft'), c.morale?.empire[en].toFixed(2), c.outcome?.text]);
    if (key === this.last) return;
    this.last = key;

    const timeline = c.data.acts
      .map((a, i) => `<div class="cv-act ${i < c.actIndex ? 'past' : i === c.actIndex ? 'now' : ''}" title="${escapeHtml(a.name)} · ${a.untilContact ? 'until first contact' : `${a.start}–${a.end}`}"><span class="mono">${escapeHtml(a.tag)}</span></div>`)
      .join('');
    const block = c.advanceBlock();
    const objRows = objectives
      .map((o) => {
        const isFrac = o.def.kind === 'morale';
        const have = isFrac ? pct(o.have) : fmt(Math.min(o.have, o.need));
        const need = isFrac ? pct(o.need) : fmt(o.need);
        const w = Math.max(0, Math.min(1, o.need ? o.have / o.need : 0));
        return `<div class="cv-obj ${o.done ? 'done' : ''}"><span class="tick">${o.done ? '✓' : '○'}</span><span class="t">${escapeHtml(o.def.text)}</span><span class="mono p">${o.def.kind === 'anchor' ? (o.done ? 'fought' : 'pending') : `${have} / ${need}`}</span><div class="bar"><i style="width:${w * 100}%"></i></div></div>`;
      })
      .join('');
    const anchorRows = anchors
      .map((a) => {
        const when = a.def.year === 'contact' ? 'at first contact' : String(a.def.year);
        const where = a.place ? c.forces.placeName(a.place) : a.def.front === 'contact' ? 'where the sides meet' : a.def.front === 'rift' ? 'the Void Rift' : c.forces.nodeName(a.def.front);
        let state = '<span class="dim">upcoming</span>';
        if (a.fired && a.winner === undefined) state = a.battle !== null ? `<button class="btn sm" data-a="battle" data-id="${a.battle}">Fighting · watch</button>` : 'fighting';
        else if (a.fired) state = a.winner === null ? 'stalemate' : a.winner === sd ? '<span class="good">won</span>' : '<span class="warn">lost</span>';
        return `<div class="cv-anchor ${a.fired ? 'fired' : ''}"><span class="mono y">${when}</span><span class="t">${escapeHtml(a.def.name)}${a.place && a.def.name.includes(c.forces.nodeName(a.place.node)) ? '' : a.def.name.includes(where) ? '' : `<span class="dim"> · ${escapeHtml(where)}</span>`}</span><span class="s">${state}</span></div>`;
      })
      .join('');
    const intel = c.intel[sd];
    const homeName = c.forces.nodeName(HOME_OF[en]);
    const knock = c.phase < c.data.noKnockout.untilPhase;
    const vc = (ok: boolean, label: string, val: string) => `<div class="cv-vc ${ok ? 'ok' : ''}"><span class="k">${label}</span><b class="mono">${val}</b></div>`;
    const outcome = c.outcome ? `<div class="cv-outcome">${escapeHtml(c.outcome.text)}</div>` : '';

    this.body.innerHTML = `
      ${outcome}
      <div class="cv-head">
        <div><div class="k">Act</div><b>${escapeHtml(act.tag)} · ${escapeHtml(act.name)}</b><div class="dim">${act.untilContact ? 'Until first contact' : `${act.start}–${act.end}`} · Phase ${act.phase} · story year ${sy}</div></div>
        <div class="cv-actions">${act.untilContact ? '' : `<button class="btn" data-a="advance" ${block ? `title="${escapeHtml(block)}"` : ''}>Advance to the next act</button>`}<div class="dim">${escapeHtml(block ?? 'Every objective done: you may advance now.')}</div></div>
      </div>
      <div class="cv-timeline">${timeline}</div>
      <div class="cv-cols">
        <section><h4>Objectives</h4>${objRows}<div class="dim small">Each pays ${c.data.objectiveReward.experience} experience and ${c.data.objectiveReward.reputation} reputation.</div></section>
        <section><h4>Anchor battles</h4>${anchorRows}</section>
        <section>
          <h4>Homeworld intel</h4>
          <div class="cv-intel"><div class="bar"><i style="width:${intel}%"></i></div><b class="mono">${fmt(intel)}%</b></div>
          <div class="dim small">${c.located[sd] ? `${escapeHtml(homeName)} is located.` : `Won battles fill it. Full and from Phase 3, ${escapeHtml(homeName)} appears.`}</div>
          <h4>Fleet ceiling</h4>
          <div class="cv-vcs">${vc(true, 'Fleets', fmt(ceil.fleets))}${ceil.anyKind ? vc(true, 'Ships a fleet', fmt(ceil.warships)) : `${vc(true, 'Warships a fleet', fmt(ceil.warships))}${vc(true, 'Spacecraft a fleet', fmt(ceil.spacecraft))}`}${vc(true, 'Rank share', pct(ceil.share))}</div>
          <div class="dim small">Room to order: ${ceil.anyKind ? `${fmt(c.room(sd, 'warship'))} ships of any kind` : `${fmt(c.room(sd, 'warship'))} warships, ${fmt(c.room(sd, 'spacecraft'))} spacecraft`}.</div>
          <h4>Victory${c.phase < v.fromPhase ? ' <span class="dim">(from Phase 3)</span>' : ''}</h4>
          <div class="cv-vcs">
            ${vc(c.homeYears(sd) >= v.holdHomeYears, `Hold ${escapeHtml(homeName)}`, `${fmt(c.homeYears(sd), 1)} / ${v.holdHomeYears} yr`)}
            ${vc((c.morale?.empire[en] ?? 1) <= 0, 'Enemy morale', c.morale ? pct(c.morale.empire[en]) : '—')}
            ${vc(c.keysHeld(sd) >= v.keyFronts, 'Lane keys', `${c.keysHeld(sd)} / ${v.keyFronts}`)}
            ${vc(c.frontsHeld(sd) >= v.frontsHeld, 'Fronts', `${c.frontsHeld(sd)} / ${v.frontsHeld}`)}
          </div>
          <div class="dim small">${knock ? `Until Phase ${c.data.noKnockout.untilPhase} no homeworld can be attacked and empire morale holds at ${pct(c.data.noKnockout.moraleFloor)}.` : `With no winner by ${c.data.ending.year}, the Kundalians impose the treaty.`}</div>
        </section>
      </div>`;
  }
}

/** The end-of-war screen. */
export function outcomeOverlay(o: Outcome, side: FactionId, onMenu: () => void, onStay: () => void): HTMLElement {
  const win = o.winner === side;
  const head = o.kind === 'treaty' ? (o.grade?.[side] === 'terms' ? 'Peace on our terms' : o.grade?.[side] === 'forced' ? 'A peace forced upon us' : 'An equal peace') : win ? 'Victory' : 'Defeat';
  const how = { homeworld: 'The enemy homeworld held', morale: 'The will to fight broken', theater: 'The theater taken', treaty: 'The Treaty of Dalit' }[o.kind];
  const node = el(`
    <div class="outcome-overlay ${win ? 'win' : o.winner ? 'loss' : 'peace'}">
      <div class="panel oo-frame">
        <div class="k">${escapeHtml(how)} · ${Math.floor(o.year)}</div>
        <h2>${escapeHtml(head)}</h2>
        <p>${escapeHtml(o.text)}</p>
        <div class="oo-actions"><button class="btn" data-a="stay">Look at the map</button><button class="btn primary" data-a="menu">Return to menu</button></div>
      </div>
    </div>`);
  node.querySelector('[data-a=menu]')!.addEventListener('click', onMenu);
  node.querySelector('[data-a=stay]')!.addEventListener('click', () => {
    node.remove();
    onStay();
  });
  return node;
}
