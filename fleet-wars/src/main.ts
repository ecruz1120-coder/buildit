import './fonts';
import './style.css';
import { CALENDAR_DATA, MAP_DATA } from './data/load';
import type { CampaignLength, FactionId } from './data/types';
import { GameClock } from './sim/clock';
import { initialFog, type FogOfWar } from './sim/fog';
import { generateMap, GenerationError } from './sim/mapgen';
import type { GameMap } from './sim/mapTypes';
import { randomSeedString } from './sim/rng';
import { Theater } from './render/theater';
import { StartScreen } from './ui/start';
import { DebugPanel, helpOverlay, legend, SelectionPanel, TopBar } from './ui/hud';

const theaterHost = document.getElementById('theater')!;
const ui = document.getElementById('ui')!;
const theater = new Theater(theaterHost);

interface Session {
  map: GameMap;
  fog: FogOfWar;
  clock: GameClock;
  faction: FactionId;
  topbar: TopBar;
  selection: SelectionPanel;
  debug: DebugPanel;
  help: HTMLElement;
}

let session: Session | null = null;
let preview: { map: GameMap; fog: FogOfWar } | null = null;
const mapCache = new Map<string, GameMap>();

function mapFor(seed: string): GameMap {
  if (!mapCache.has(seed)) mapCache.set(seed, generateMap(seed, MAP_DATA));
  return mapCache.get(seed)!;
}

function showStart(seed = randomSeedString()): void {
  session = null;
  ui.innerHTML = '';
  theater.rig.enabled = false;
  const start = new StartScreen(
    CALENDAR_DATA,
    seed,
    (s, faction) => {
      try {
        const map = mapFor(s);
        const fog = initialFog(map, MAP_DATA);
        preview = { map, fog };
        theater.load(map, fog, MAP_DATA, faction);
        theater.rig.autoOrbit = 0.03;
        theater.rig.set(theater.rig.target.clone(), 12500, theater.rig.yaw, 0.5);
        return map;
      } catch (e) {
        return e instanceof GenerationError ? e.message : String(e);
      }
    },
    (choice) => launch(choice.seed, choice.length, choice.faction),
  );
  ui.appendChild(start.root);
}

function launch(seed: string, length: CampaignLength, faction: FactionId): void {
  const map = mapFor(seed);
  const fog = preview?.map === map ? preview.fog : initialFog(map, MAP_DATA);
  ui.innerHTML = '';
  document.body.classList.toggle('helian', faction === 'helian');
  theater.load(map, fog, MAP_DATA, faction);
  theater.rig.autoOrbit = 0;
  theater.rig.enabled = true;

  const clock = new GameClock(CALENDAR_DATA, length);
  const help = helpOverlay(() => help.classList.add('hidden'));
  const selection = new SelectionPanel(theater, MAP_DATA);
  const debug = new DebugPanel(theater, clock, map, (side) => {
    theater.setViewSide(side);
    selection.show(theater.selected, map, fog, side);
  });
  const topbar = new TopBar(clock, CALENDAR_DATA, faction, seed, {
    help: () => help.classList.toggle('hidden'),
    debug: () => debug.toggle(),
    menu: () => showStart(seed),
  });
  ui.append(topbar.root, legend(), selection.root, debug.root, help);
  theater.onSelect = (p) => selection.show(p, map, fog, theater.viewSide);
  session = { map, fog, clock, faction, topbar, selection, debug, help };
}

window.addEventListener('keydown', (e) => {
  if (!session) return;
  if ((e.target as HTMLElement)?.closest?.('input,select,textarea')) return;
  const c = session.clock;
  switch (e.code) {
    case 'Tab':
    case 'Pause':
      // Tab pauses (designer's decision); the Pause key the spec names works too.
      if (!e.repeat) c.togglePause();
      break;
    case 'Equal':
    case 'NumpadAdd':
      c.faster();
      break;
    case 'Minus':
    case 'NumpadSubtract':
      c.slower();
      break;
    case 'Escape':
      if (!session.help.classList.contains('hidden')) session.help.classList.add('hidden');
      else theater.select(null);
      break;
    case 'F9':
      session.debug.toggle();
      break;
    case 'F1':
      session.help.classList.toggle('hidden');
      break;
    default:
      return;
  }
  e.preventDefault();
});

let last = performance.now();
function loop(now: number): void {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (session) {
    session.clock.advance(dt);
    session.topbar.update();
    session.debug.tick();
  }
  theater.frame(dt);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// Test and console hook.
(window as unknown as { fleetWars: unknown }).fleetWars = {
  theater,
  get session() {
    return session;
  },
  launch: (seed: string, faction: FactionId = 'rajian', lengthId = 'standard') =>
    launch(seed, CALENDAR_DATA.lengths.find((l) => l.id === lengthId)!, faction),
};

// Keep the running campaign across a page reload when the host supports it (claude.ai artifacts).
interface Saved {
  seed?: string;
  faction?: FactionId;
  length?: string;
  hours?: number;
}
const hot = (window as unknown as { claude?: { hot?: { snapshot(f: () => Saved): void; ready(f: (d: Saved) => void): void; data?: Saved } } }).claude?.hot;
hot?.snapshot(() => (session ? { seed: session.map.seed, faction: session.faction, length: session.clock.length.id, hours: session.clock.hours } : {}));

function boot(saved: Saved = {}): void {
  const length = CALENDAR_DATA.lengths.find((l) => l.id === saved.length);
  if (saved.seed && saved.faction && length) {
    launch(saved.seed, length, saved.faction);
    if (session && typeof saved.hours === 'number') session.clock.hours = saved.hours;
    return;
  }
  const urlSeed = new URLSearchParams(location.search).get('seed');
  showStart(urlSeed ?? randomSeedString());
}
if (hot?.ready) hot.ready(boot);
else boot(hot?.data ?? {});
