import './fonts';
import './style.css';
import { BALANCE_DATA, CALENDAR_DATA, COMBAT_DATA, MAP_DATA, UNITS_DATA } from './data/load';
import type { CampaignLength, FactionId } from './data/types';
import { GameClock } from './sim/clock';
import { initialFog, updateFog, type FogOfWar } from './sim/fog';
import { Forces } from './sim/forces';
import { BattleView } from './ui/battleView';
import { CommandCard, CommandController, EventLog, FleetList, FleetPanel, visibleFleets } from './ui/command';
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
  forces: Forces;
  cmd: CommandController;
  fleetPanel: FleetPanel;
  fleetList: FleetList;
  card: CommandCard;
  log: EventLog;
  battleView: BattleView;
  fogKey: string;
  uiTimer: number;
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
  const forces = new Forces(map, MAP_DATA, UNITS_DATA, BALANCE_DATA, clock.calendar.hoursPerYear, fog, CALENDAR_DATA.campaignStartYear, clock.calendar.solsPerCycle * clock.calendar.hoursPerSol, COMBAT_DATA);
  forces.spawnStartForces();
  theater.forces = forces;
  refog(forces, fog);
  theater.refreshFog();
  session?.cmd.dispose();

  const help = helpOverlay(() => help.classList.add('hidden'));
  const selection = new SelectionPanel(theater, MAP_DATA);
  selection.forces = forces;
  const debug = new DebugPanel(theater, clock, map, (side) => {
    theater.setViewSide(side);
    selection.show(theater.selected, map, fog, side);
  });
  debug.forces = forces;
  const cmd = new CommandController(theater, forces, clock, faction, ui);
  const fleetPanel = new FleetPanel(forces, cmd);
  const fleetList = new FleetList(forces, faction, cmd, theater);
  const card = new CommandCard(cmd, faction);
  const log = new EventLog(forces, faction, cmd);
  session?.battleView.dispose();
  const battleView = new BattleView(forces, clock, faction);
  cmd.onBattle = (id) => {
    if (!battleView.show(id)) cmd.toast('That battle is over.');
  };
  const topbar = new TopBar(clock, CALENDAR_DATA, faction, seed, {
    help: () => help.classList.toggle('hidden'),
    debug: () => debug.toggle(),
    menu: () => showStart(seed),
  });
  ui.append(topbar.root, legend(), fleetList.root, selection.root, fleetPanel.root, card.root, log.root, battleView.root, debug.root, help);
  theater.onSelect = (p) => {
    selection.show(p, map, fog, theater.viewSide);
    refreshPanels();
  };
  theater.onRegion = () => selection.show(theater.selected, map, fog, theater.viewSide);
  cmd.onChange = () => refreshPanels();
  session = { map, fog, clock, faction, topbar, selection, debug, help, forces, cmd, fleetPanel, fleetList, card, log, battleView, fogKey: '', uiTimer: 0 };
  refreshPanels();
  // Open on the first fleet, so the player starts with something in hand.
  const first = forces.fleets.find((f) => f.side === faction);
  if (first) cmd.centerOn([first.id]);
}

/** Fleet sensors join homeworlds and held fronts as fog sources, for both sides. */
function refog(forces: Forces, fog: FogOfWar): void {
  updateFog(fog, forces.map, MAP_DATA, 'rajian', forces.sensorSources('rajian'));
  updateFog(fog, forces.map, MAP_DATA, 'helian', forces.sensorSources('helian'));
}

function refreshPanels(): void {
  if (!session) return;
  const { cmd, forces, faction } = session;
  const fleets = cmd.selection.filter((f) => f.side === faction);
  const sel = theater.selected;
  const enemy = sel?.kind === 'fleet' ? forces.fleet(sel.fleet) ?? null : null;
  session.fleetPanel.update(fleets, enemy && theater.visibleFleets.has(enemy.id) ? enemy : null);
  if (fleets.length) session.selection.root.classList.add('hidden');
  else if (sel && sel.kind !== 'fleet') session.selection.root.classList.remove('hidden');
  session.fleetList.update();
  session.card.update(fleets.length > 0);
  session.log.update();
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
      else if (session.battleView.key(e)) break;
      else if (!session.cmd.key(e)) theater.select(null);
      break;
    case 'F9':
      session.debug.toggle();
      break;
    case 'F1':
      session.help.classList.toggle('hidden');
      break;
    default:
      if (session.battleView.open) {
        if (e.altKey || e.repeat || !session.battleView.key(e)) return;
        break;
      }
      if (e.altKey || e.repeat || !session.cmd.key(e)) return;
  }
  e.preventDefault();
});

/**
 * Advance the world to the clock in short slices. When a battle involving the player's forces
 * begins, the world stops at that hour and the clock pauses, so the player can take command
 * before the automatic commander settles it (designer's choice, proposed).
 */
const SLICE_HOURS = 2;
function stepWorld(s: Session): void {
  const target = s.clock.hours;
  const f = s.forces;
  const alerts = () => f.events.reduce((n, e) => n + (e.side === s.faction && e.alert ? 1 : 0), 0);
  const before = alerts();
  let t = f.now;
  while (t < target) {
    t = Math.min(target, t + SLICE_HOURS);
    f.advance(t);
    if (!s.battleView.open && alerts() > before) {
      s.clock.hours = t;
      if (!s.clock.paused) s.clock.togglePause();
      const ev = [...f.events].reverse().find((e) => e.side === s.faction && e.alert);
      s.cmd.toast(`${ev?.text ?? 'Battle!'} Paused · Take command from Reports, or Tab to let it run.`);
      return;
    }
  }
}

let last = performance.now();
function loop(now: number): void {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (session) {
    const s = session;
    s.clock.advance(dt);
    stepWorld(s);
    refog(s.forces, s.fog);
    // Re-dress the map only when what the viewing side sees has changed.
    const side = theater.viewSide;
    let key = '';
    for (const v of s.fog[side].values()) key += v[0];
    key += s.forces.explored[side].size;
    if (key !== s.fogKey) {
      s.fogKey = key;
      theater.refreshFog();
    }
    theater.visibleFleets = visibleFleets(s.forces, theater, side, theater.reveal);
    s.topbar.update();
    s.debug.tick();
    s.uiTimer -= dt;
    if (s.uiTimer <= 0) {
      s.uiTimer = 0.2;
      refreshPanels();
    }
  }
  if (session?.battleView.open) session.battleView.frame();
  else theater.frame(dt);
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
