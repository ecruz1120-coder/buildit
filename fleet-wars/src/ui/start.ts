import type { AiData, CalendarData, CampaignLength, DifficultyId, FactionId } from '../data/types';
import type { GameMap } from '../sim/mapTypes';
import { randomSeedString } from '../sim/rng';
import { el, escapeHtml, fmt } from './dom';

export interface StartChoice {
  seed: string;
  length: CampaignLength;
  faction: FactionId;
  difficulty: DifficultyId;
}

/**
 * Start screen (spec milestone 1: seed field, campaign-length picker, new-map button). The
 * generated map orbits behind it as a live preview.
 */
export class StartScreen {
  readonly root: HTMLElement;
  private seedInput: HTMLInputElement;
  private summary: HTMLElement;
  private faction: FactionId = 'rajian';
  private length: CampaignLength;
  private difficulty: DifficultyId;
  private debounce = 0;

  constructor(
    calendar: CalendarData,
    initialSeed: string,
    private onPreview: (seed: string, faction: FactionId) => GameMap | string,
    private onLaunch: (c: StartChoice) => void,
    ai: AiData['difficulty'],
  ) {
    this.length = calendar.lengths.find((l) => l.id === calendar.defaultLength)!;
    this.difficulty = ai.default;
    this.root = el(`
      <div class="start">
        <div class="col">
          <div class="brand">
            <div class="kicker">The Rajian–Helian War · 2210–2930 RSY</div>
            <h1>FLEET<br/>WARS</h1>
            <p>Supreme command of your empire's space force, from the first recon flights to armadas of thousands, across a theater of thirty-five fronts around the Void Rift.</p>
          </div>
          <div>
            <label class="section">Empire</label>
            <div class="factions">
              <button class="faction rajian on" data-f="rajian"><div class="fn">Rajians</div><div class="fd">Rajia Prime. Warp fold point to point. Firepower, shields, sensors, discipline.</div></button>
              <button class="faction helian" data-f="helian"><div class="fn">Helians</div><div class="fd">Helio Prime. Hyperlanes front to front. Speed, numbers, the swarm.</div></button>
            </div>
          </div>
          <div>
            <label class="section" for="seed">Map seed</label>
            <div class="seedrow">
              <input id="seed" spellcheck="false" autocomplete="off" maxlength="40" />
              <button class="btn" data-act="new">New map</button>
            </div>
          </div>
          <div>
            <label class="section">Campaign length</label>
            <div class="lengths"></div>
          </div>
          <div>
            <label class="section">Enemy</label>
            <div class="difficulties"></div>
          </div>
          <div class="mapsummary"></div>
          <div class="launch">
            <button class="btn primary" data-act="launch">Take command</button>
            <span class="footnote">Milestone 9 · enemy AI</span>
          </div>
        </div>
        <div></div>
      </div>`);
    this.seedInput = this.root.querySelector('#seed')!;
    this.summary = this.root.querySelector('.mapsummary')!;
    this.seedInput.value = initialSeed;

    const lengths = this.root.querySelector('.lengths')!;
    for (const l of calendar.lengths) {
      const b = el(`<button class="length${l.id === this.length.id ? ' on' : ''}" data-l="${l.id}">
        <div class="ln">${l.label}</div>
        <div class="ld">${l.fullCampaignHours} h<br/>${l.secondsPerYear} s/yr<br/>${l.battleSolsPerMinute} sol/min</div>
      </button>`);
      b.title = `Full campaign about ${l.fullCampaignHours} hours. One in-world year takes ${l.secondsPerYear} s. Battles run at ${l.battleSolsPerMinute} sol per minute. Costs ${Math.round(l.costMultiplier * 100)}%, output ${Math.round(l.outputMultiplier * 100)}%.`;
      b.addEventListener('click', () => {
        this.length = l;
        lengths.querySelectorAll('.length').forEach((x) => x.classList.toggle('on', x === b));
      });
      lengths.appendChild(b);
    }
    const diffs = this.root.querySelector('.difficulties')!;
    for (const id of ai.list) {
      const d = ai[id];
      const b = el(`<button class="length difficulty${id === this.difficulty ? ' on' : ''}" data-d="${id}" title="${escapeHtml(d.tip)}"><div class="ln">${escapeHtml(d.label)}</div><div class="ld">${escapeHtml(d.short)}</div></button>`);
      b.addEventListener('click', () => {
        this.difficulty = id;
        diffs.querySelectorAll('.difficulty').forEach((x) => x.classList.toggle('on', x === b));
      });
      diffs.appendChild(b);
    }
    this.root.querySelectorAll<HTMLButtonElement>('.faction').forEach((b) =>
      b.addEventListener('click', () => {
        this.faction = b.dataset.f as FactionId;
        this.root.querySelectorAll('.faction').forEach((x) => x.classList.toggle('on', x === b));
        document.body.classList.toggle('helian', this.faction === 'helian');
        this.preview();
      }),
    );
    this.root.querySelector('[data-act=new]')!.addEventListener('click', () => {
      this.seedInput.value = randomSeedString();
      this.preview();
    });
    this.seedInput.addEventListener('input', () => {
      clearTimeout(this.debounce);
      this.debounce = window.setTimeout(() => this.preview(), 350);
    });
    this.seedInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.launch();
    });
    this.root.querySelector('[data-act=launch]')!.addEventListener('click', () => this.launch());
    this.preview();
  }

  private seed(): string {
    return this.seedInput.value.trim() || 'VALOR';
  }

  private preview(): void {
    const result = this.onPreview(this.seed(), this.faction);
    if (typeof result === 'string') {
      this.summary.innerHTML = `<b>No map:</b> ${escapeHtml(result)}`;
      return;
    }
    const m = result;
    const home = m.homeworlds.find((h) => h.id === (this.faction === 'rajian' ? 'rajia' : 'helio'))!;
    this.summary.innerHTML = [
      `Seed <b>${escapeHtml(m.seed)}</b>`,
      `${escapeHtml(home.name)} · home territory <b>${fmt(m.homeRadius)} ly</b> · <b>${home.colonies}</b> settled colonies`,
      `Three lanes, 35 fronts. The enemy homeworld's position is unknown.`,
    ].join('<br/>');
  }

  private launch(): void {
    this.onLaunch({ seed: this.seed(), length: this.length, faction: this.faction, difficulty: this.difficulty });
  }
}
