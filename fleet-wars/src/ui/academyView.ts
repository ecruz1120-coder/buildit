/**
 * The Fleet Academy (milestone 11): eight lessons, each a small scenario with two plans. "Run it"
 * plays a plan out in an instant and shows what happens; "Play it" opens the scenario in the
 * theater with that plan in place, to watch and to take command. The lessons and their texts are
 * in data/game.json; the scenarios are src/sim/academy.ts.
 */
import { playLesson, type Approach, type Lesson, type LessonRun, type Scenario } from '../sim/academy';
import { el, escapeHtml } from './dom';

/** The plans are shown in an order that does not give the answer away: by lesson, A is sometimes the right one. */
const RIGHT_FIRST = [false, true, true, false, true, false, false, true];
export function planOrder(index: number): Approach[] {
  return RIGHT_FIRST[index % RIGHT_FIRST.length] ? ['right', 'wrong'] : ['wrong', 'right'];
}

export class AcademyView {
  readonly root: HTMLElement;
  private pick = 0;
  private results = new Map<string, LessonRun>();
  onPlay: (lesson: Lesson, a: Approach) => void = () => {};
  onClose: () => void = () => {};

  constructor(
    private lessons: Lesson[],
    private seed: string,
  ) {
    this.root = el(`<div class="academy panel"></div>`);
    this.root.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
      if (!b) return;
      const a = b.dataset.a;
      if (a === 'close') return this.onClose();
      if (a === 'lesson') {
        this.pick = Number(b.dataset.i);
        return this.render();
      }
      const plan = b.dataset.p as Approach;
      const l = this.lessons[this.pick];
      if (a === 'run') return this.run(l, plan, b);
      if (a === 'play') return this.onPlay(l, plan);
    });
    this.render();
  }

  select(i: number): void {
    this.pick = Math.max(0, Math.min(this.lessons.length - 1, i));
    this.render();
  }

  private key(l: Lesson, a: Approach): string {
    return `${l.def.id}:${a}`;
  }

  private run(l: Lesson, a: Approach, button: HTMLElement): void {
    button.textContent = 'Running…';
    button.setAttribute('disabled', '');
    // Let the label paint before the scenario runs (the longest takes a second or two).
    window.setTimeout(() => {
      this.results.set(this.key(l, a), playLesson(l, a, this.seed));
      this.render();
    }, 30);
  }

  render(): void {
    const l = this.lessons[this.pick];
    const list = this.lessons
      .map((x, i) => {
        const tried = (['wrong', 'right'] as Approach[]).some((a) => this.results.has(this.key(x, a)));
        return `<button class="ac-item${i === this.pick ? ' on' : ''}" data-a="lesson" data-i="${i}"><span class="mono">${i + 1}</span>${escapeHtml(x.def.title)}${tried ? ' <em>✓</em>' : ''}</button>`;
      })
      .join('');
    const plans = planOrder(this.pick)
      .map((a, i) => {
        const r = this.results.get(this.key(l, a));
        const text = a === 'right' ? l.def.right : l.def.wrong;
        const result = r
          ? `<div class="ac-result ${r.success ? 'good' : 'bad'}"><b>${r.success ? 'It works.' : 'It fails.'}</b>${r.lines.map((x) => `<p>${escapeHtml(x)}</p>`).join('')}</div>`
          : '';
        return `<div class="ac-plan" data-plan="${a}"><div class="ac-pk">Plan ${'AB'[i]}</div><p>${escapeHtml(text)}</p><div class="ac-b"><button class="btn sm" data-a="run" data-p="${a}">Run it</button><button class="btn sm primary" data-a="play" data-p="${a}">Play it</button></div>${result}</div>`;
      })
      .join('');
    this.root.innerHTML = `
      <div class="ac-head"><div><div class="tu-k">Fleet Academy</div><h3>Strategy and tactics, one lesson at a time</h3></div><button class="btn sm" data-a="close">Close</button></div>
      <div class="ac-body">
        <div class="ac-list">${list}</div>
        <div class="ac-lesson">
          <div class="tu-k">Lesson ${this.pick + 1} of ${this.lessons.length}</div>
          <h4>${escapeHtml(l.def.title)}</h4>
          <p class="ac-brief">${escapeHtml(l.def.brief)}</p>
          <div class="ac-plans">${plans}</div>
          <p class="ac-note">Every lesson plays by the game's own rules: what you see here is what the campaign does.</p>
        </div>
      </div>`;
  }
}

/** The card shown while a lesson plays in the theater: the goal, the plan, and the verdict at the end. */
export class LessonCard {
  readonly root: HTMLElement;
  verdict: LessonRun | null = null;
  onBack: () => void = () => {};
  onReplay: () => void = () => {};

  constructor(
    readonly lesson: Lesson,
    readonly plan: Approach,
    readonly sc: Scenario,
  ) {
    this.root = el(`<div class="tutorial lesson-card panel"></div>`);
    this.root.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
      if (a === 'back') this.onBack();
      else if (a === 'replay') this.onReplay();
    });
    this.render();
  }

  /** Check the scenario; true the first time it is over. */
  check(): boolean {
    if (this.verdict) return false;
    const l = this.lesson;
    if (!l.over(this.sc) && this.sc.world.forces.now < this.sc.startHours + l.maxHours) return false;
    this.verdict = l.judge(this.sc);
    this.render();
    return true;
  }

  private render(): void {
    const d = this.lesson.def;
    const v = this.verdict;
    this.root.innerHTML = `
      <div class="tu-k">Fleet Academy · ${escapeHtml(d.title)}</div>
      <h4>${escapeHtml(d.tryText)}</h4>
      <p>${escapeHtml(this.plan === 'right' ? d.right : d.wrong)}</p>
      ${v ? `<div class="ac-result ${v.success ? 'good' : 'bad'}"><b>${v.success ? 'It works.' : 'It fails.'}</b>${v.lines.map((x) => `<p>${escapeHtml(x)}</p>`).join('')}</div>` : '<p class="ac-note">The plan is in place. Tab runs the clock; raise the speed with +. Academy games are not saved.</p>'}
      <div class="tu-b"><button class="btn sm" data-a="replay">Replay</button><button class="btn sm primary" data-a="back">Back to the Academy</button></div>`;
  }
}
