/**
 * The opening tutorial's card (milestone 11): the step, its text, what is left to do, Next and
 * Skip. The steps and what finishes them are in data/game.json; the engine is src/sim/tutorial.ts.
 */
import type { Tutorial } from '../sim/tutorial';
import { el, escapeHtml } from './dom';

export class TutorialView {
  readonly root: HTMLElement;
  private last = '';
  private doneShown = false;

  constructor(private tut: Tutorial) {
    this.root = el(`<div class="tutorial panel"></div>`);
    this.root.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
      if (a === 'next') this.tut.next();
      else if (a === 'skip') this.tut.skip();
      else if (a === 'close') this.root.remove();
      else return;
      this.last = '';
      this.update();
    });
  }

  update(): void {
    const t = this.tut;
    if (t.finished) {
      if (t.skipped) return void this.root.remove();
      if (this.doneShown) return;
      this.doneShown = true;
      this.root.innerHTML = `<div class="tu-k">Tutorial complete</div><h4>The pre-war is yours</h4><p>Chart the theater, settle and build before first contact. The Fleet Academy on the start screen teaches strategy and tactics.</p><div class="tu-b"><button class="btn sm primary" data-a="close">Close</button></div>`;
      return;
    }
    const p = t.progress();
    if (!p) return;
    const parts = Math.max(...t.data.steps.map((s) => s.part));
    const key = JSON.stringify([t.index, p.conditions.map((c) => [c.have, c.met])]);
    if (key === this.last) return;
    this.last = key;
    const rows = p.conditions
      .map((c, i) => `<li class="${c.met ? 'met' : ''}"><span>${c.met ? '✓' : '○'}</span>${escapeHtml(p.def.labels?.[i] ?? c.metric)}${c.need > 1 ? ` <b class="mono">${Math.min(c.have, c.need)}/${c.need}</b>` : ''}</li>`)
      .join('');
    this.root.innerHTML = `
      <div class="tu-k">Tutorial · part ${p.def.part} of ${parts} · step ${t.index + 1} of ${t.data.steps.length}</div>
      <h4>${escapeHtml(p.def.title)}</h4>
      <p>${escapeHtml(p.def.text)}</p>
      <ul>${rows}</ul>
      <div class="tu-b"><button class="btn sm" data-a="skip">Skip tutorial</button><button class="btn sm" data-a="next">Next</button></div>`;
  }
}
