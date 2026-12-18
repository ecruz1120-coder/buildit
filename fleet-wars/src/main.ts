import './fonts';
import './style.css';
import { AI_DATA, CALENDAR_DATA, DOCTRINE_DATA, GAME_DATA, MAP_DATA } from './data/load';
import type { Research } from './sim/research';
import type { Morale } from './sim/morale';
import type { Autonomy } from './sim/autonomy';
import type { Covert } from './sim/covert';
import type { EnemyAI } from './sim/enemyAI';
import type { Campaign } from './sim/campaign';
import { CampaignView, outcomeOverlay } from './ui/campaignView';
import { createWorld, loadWorld, saveWorld, stepSystems, type World } from './sim/world';
import { deleteSave, listSaves, readSave, writeSave } from './ui/saveStore';
import { simMetrics, Tutorial, tutorialSetup } from './sim/tutorial';
import { TutorialView } from './ui/tutorialView';
import { emptyProfile, type PlayerProfile } from './sim/profile';
import { currentProfile, loadProfile, saveProfile } from './ui/profileStore';
import { DesignerView } from './ui/designerView';
import { ResearchView } from './ui/researchView';
import type { Frontier } from './sim/frontier';
import type { Economy } from './sim/economy';
import { SystemView } from './ui/systemView';
import type { CampaignLength, DifficultyId, FactionId } from './data/types';
import type { GameClock } from './sim/clock';
import { initialFog, updateFog, type FogOfWar } from './sim/fog';
import type { Forces } from './sim/forces';
import { BattleView } from './ui/battleView';
import { CommandCard, CommandController, EventLog, FleetList, FleetPanel, visibleFleets } from './ui/command';
import { generateMap, GenerationError } from './sim/mapgen';
import type { GameMap } from './sim/mapTypes';
import { randomSeedString } from './sim/rng';
import { Theater } from './render/theater';
import { StartScreen } from './ui/start';
import { AcademyView, LessonCard } from './ui/academyView';
import { Sound } from './ui/sound';
import { lessons, type Approach, type Lesson } from './sim/academy';
import { DebugPanel, helpOverlay, legend, SelectionPanel, TopBar } from './ui/hud';

const theaterHost = document.getElementById('theater')!;
const ui = document.getElementById('ui')!;
const theater = new Theater(theaterHost);

interface Session {
  world: World;
  tutorial: Tutorial | null;
  tutorialView: TutorialView | null;
  ticks: { camera: number; cameraKey: string; select: number; selectKey: string; speed: number; speedIndex: number; systemViews: number; researchViews: number };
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
  economy: Economy;
  frontier: Frontier;
  research: Research;
  morale: Morale;
  autonomy: Autonomy;
  covert: Covert;
  profile: PlayerProfile;
  ai: EnemyAI;
  campaign: Campaign;
  campaignView: CampaignView;
  difficulty: DifficultyId;
  savedYear: number;
  /** A Fleet Academy lesson in play (milestone 11): not saved, no profile kept. */
  lesson: LessonCard | null;
  researchView: ResearchView;
  designerView: DesignerView;
  systemView: SystemView;
  fogKey: string;
  uiTimer: number;
}

let session: Session | null = null;

// Sound (milestone 11): synthesized cues, M or SND to mute.
const sound = new Sound(GAME_DATA.sound);
document.addEventListener('click', (e) => {
  if ((e.target as HTMLElement)?.closest?.('button')) sound.play('click');
});
let preview: { map: GameMap; fog: FogOfWar } | null = null;
const mapCache = new Map<string, GameMap>();

function mapFor(seed: string): GameMap {
  if (!mapCache.has(seed)) mapCache.set(seed, generateMap(seed, MAP_DATA));
  return mapCache.get(seed)!;
}

/** Close the game's profile record and keep it (spec: recorded across every playthrough). */
function keepProfile(final: boolean): void {
  if (!session || session.lesson) return;
  if (final) session.profile.finish(session.forces.now);
  void saveProfile(session.profile.record);
}

function showStart(seed = randomSeedString(), academy = false): void {
  keepProfile(true);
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
    (choice) => launch(choice.seed, choice.length, choice.faction, choice.difficulty, choice.tutorial),
    AI_DATA.difficulty,
    { list: listSaves, load: loadGame, remove: deleteSave },
    (currentProfile()?.games ?? 0) === 0,
  );
  start.onAcademy = () => openAcademy();
  ui.appendChild(start.root);
  if (academy) openAcademy();
}

/** The Fleet Academy over the start screen (milestone 11). */
let academyPick = 0;
function openAcademy(): void {
  ui.querySelector('.academy')?.remove();
  const lessons = lessonList();
  const view = new AcademyView(lessons, GAME_DATA.academy.seed);
  view.select(academyPick);
  view.onClose = () => view.root.remove();
  view.onPlay = (l, a) => {
    academyPick = lessons.indexOf(l);
    playAcademy(l, a);
  };
  ui.appendChild(view.root);
}

let lessonCache: Lesson[] | null = null;
const lessonList = () => (lessonCache ??= lessons(GAME_DATA.academy.lessons));

/** Open a lesson in the theater with the chosen plan in place. */
function playAcademy(l: Lesson, plan: Approach): void {
  keepProfile(true);
  const sc = l.setup(GAME_DATA.academy.seed);
  l.apply(sc, plan);
  const card = new LessonCard(l, plan, sc);
  card.onBack = () => showStart(undefined, true);
  card.onReplay = () => playAcademy(l, plan);
  if (!sc.world.clock.paused) sc.world.clock.togglePause();
  begin(sc.world, false, card);
  const mine = Object.values(sc.fleets).filter((f) => f.side === sc.side && sc.world.forces.fleet(f.id));
  if (mine.length) session?.cmd.centerOn(mine.map((f) => f.id));
}

function launch(seed: string, length: CampaignLength, faction: FactionId, difficulty: DifficultyId = AI_DATA.difficulty.default, tutorial = false): void {
  if (session) keepProfile(true);
  const map = mapFor(seed);
  const fog = preview?.map === map ? preview.fog : initialFog(map, MAP_DATA);
  begin(createWorld({ seed, faction, length, difficulty, profile: currentProfile() ?? emptyProfile(), map, fog }), tutorial);
}

/** Load a saved game: a fresh world from its seed, with the save laid over it. */
async function loadGame(id: string): Promise<string | null> {
  const save = await readSave(id);
  if (!save) return 'That save could not be read.';
  try {
    if (session) keepProfile(true);
    const w = loadWorld(save, currentProfile() ?? emptyProfile(), mapFor(save.seed));
    if (!w.clock.paused) w.clock.togglePause();
    begin(w);
    session?.cmd.toast(`Loaded: ${save.label}. Paused · Tab to resume.`);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** Save the running game: into the autosave slot, or a new slot of its own. */
async function saveGame(auto: boolean): Promise<boolean> {
  if (!session) return false;
  if (session.lesson) {
    if (!auto) session.cmd.toast('Academy games are not saved.');
    return false;
  }
  const s = session;
  const year = s.economy.year();
  const label = `${s.faction === 'rajian' ? 'Rajian' : 'Helian'} · ${s.campaign.act.tag} · ${s.clock.calendar.format(s.clock.date())}${auto ? ' · autosave' : ''}`;
  const save = saveWorld(s.world, label, Date.now());
  const ok = await writeSave(auto ? 'auto' : `save-${save.savedAt}`, save, year);
  if (ok && !auto) {
    const manual = (await listSaves()).filter((m) => m.id !== 'auto');
    for (const m of manual.slice(GAME_DATA.saves.maxManual)) await deleteSave(m.id);
  }
  if (!auto) s.cmd.toast(ok ? `Game saved: ${label}.` : 'The game could not be saved: browser storage is unavailable or full.');
  if (!auto && ok) sound.play('save');
  return ok;
}

/** Build the interface around a world and make it the running session. */
function begin(world: World, withTutorial = false, lesson: LessonCard | null = null): void {
  const { map, fog, clock, forces, economy, frontier, research, morale, autonomy, covert, profile, ai, campaign } = world;
  const { seed, faction, difficulty } = world.opts;
  ui.innerHTML = '';
  document.body.classList.toggle('helian', faction === 'helian');
  theater.load(map, fog, MAP_DATA, faction);
  theater.rig.autoOrbit = 0;
  theater.rig.enabled = true;

  theater.forces = forces;
  refog(forces, fog, economy);
  theater.refreshFog();
  session?.cmd.dispose();

  const help = helpOverlay(() => help.classList.add('hidden'));
  const selection = new SelectionPanel(theater, MAP_DATA);
  selection.forces = forces;
  selection.economy = economy;
  const debug = new DebugPanel(theater, clock, map, (side) => {
    theater.setViewSide(side);
    selection.show(theater.selected, map, fog, side);
  });
  debug.forces = forces;
  debug.ai = ai;
  const cmd = new CommandController(theater, forces, clock, faction, ui);
  const fleetPanel = new FleetPanel(forces, cmd);
  fleetPanel.research = research;
  fleetPanel.morale = morale;
  fleetPanel.autonomy = autonomy;
  fleetPanel.covert = covert;
  cmd.autonomy = autonomy;
  const orderAt = cmd.orderAt.bind(cmd);
  cmd.orderAt = (x, y, kind, queue) => {
    orderAt(x, y, kind, queue);
    sound.play('order');
  };
  const fleetList = new FleetList(forces, faction, cmd, theater);
  const card = new CommandCard(cmd, faction);
  const log = new EventLog(forces, faction, cmd, economy);
  log.frontier = frontier;
  log.research = research;
  log.morale = morale;
  log.autonomy = autonomy;
  log.covert = covert;
  log.campaign = campaign;
  session?.battleView.dispose();
  const battleView = new BattleView(forces, clock, faction);
  battleView.autonomy = autonomy;
  session?.systemView.dispose();
  const systemView = new SystemView(economy, forces, faction, MAP_DATA);
  systemView.frontier = frontier;
  systemView.research = research;
  const researchView = new ResearchView(research, economy, forces, frontier, faction);
  researchView.onClose = () => refreshPanels();
  const designerView = new DesignerView(autonomy, forces, research, faction, DOCTRINE_DATA);
  designerView.onClose = () => refreshPanels();
  cmd.onDesigner = (f) => {
    if (battleView.open || systemView.open) return;
    if (researchView.open) researchView.close();
    designerView.show(f);
  };
  const openSystem = (node: string, sys: number) => {
    if (battleView.open) return;
    const own = node === (faction === 'rajian' ? 'rajia' : 'helio');
    const isHome = map.homeworlds.some((h) => h.id === node);
    const s = economy.systemsOf(node)[sys];
    if ((isHome && !own) || (!isHome && !(s && forces.explored[faction].has(s.id)) && !economy.settlementAt(node, sys))) {
      cmd.toast(isHome ? 'The enemy capital cannot be entered.' : 'Uncharted: explore the system to enter it.');
      return;
    }
    systemView.show(node, sys);
  };
  selection.onSystem = openSystem;
  cmd.onSystem = openSystem;
  systemView.onClose = () => refreshPanels();
  cmd.onBattle = (id) => {
    if (systemView.open) systemView.close();
    if (!battleView.show(id)) cmd.toast('That battle is over.');
  };
  const campaignView = new CampaignView(campaign, faction);
  campaignView.onClose = () => refreshPanels();
  campaignView.onBattle = (id) => cmd.onBattle(id);
  const toggleCampaign = () => {
    if (systemView.open || battleView.open) return;
    if (designerView.open) designerView.close();
    if (researchView.open) researchView.close();
    campaignView.toggle();
  };
  campaign.onOutcome = (o) => {
    if (!clock.paused) clock.togglePause();
    keepProfile(true);
    ui.appendChild(outcomeOverlay(o, faction, () => showStart(seed), () => refreshPanels()));
  };
  const topbar = new TopBar(clock, CALENDAR_DATA, faction, seed, economy, frontier, {
    campaign: toggleCampaign,
    save: () => void saveGame(false),
    sound: () => sound.toggleMute(),
    help: () => help.classList.toggle('hidden'),
    debug: () => debug.toggle(),
    menu: () => (lesson ? showStart(undefined, true) : void saveGame(true).finally(() => showStart(seed))),
    research: () => {
      if (systemView.open || battleView.open) return;
      if (designerView.open) designerView.close();
      if (campaignView.open) campaignView.close();
      researchView.toggle();
    },
  });
  topbar.morale = morale;
  topbar.muted = () => sound.muted;
  sound.ambient(true);
  topbar.act = () => campaignView.tag();

  ui.append(topbar.root, legend(), fleetList.root, selection.root, fleetPanel.root, card.root, log.root, systemView.root, researchView.root, campaignView.root, designerView.root, battleView.root, debug.root, help);
  theater.onSelect = (p) => {
    if (p?.kind === 'fleet') sound.play('select');
    selection.show(p, map, fog, theater.viewSide);
    refreshPanels();
  };
  theater.onRegion = () => selection.show(theater.selected, map, fog, theater.viewSide);
  cmd.onChange = () => refreshPanels();
  // The opening tutorial (milestone 11): the simulation's measures and the interface's own.
  const ticks = { camera: 0, cameraKey: '', select: 0, selectKey: '', speed: 0, speedIndex: clock.speedIndex, systemViews: 0, researchViews: 0 };
  let tutorial: Tutorial | null = null;
  let tutorialView: TutorialView | null = null;
  if (withTutorial) {
    const showSystem = systemView.show.bind(systemView);
    systemView.show = (node, sys) => {
      ticks.systemViews++;
      showSystem(node, sys);
    };
    const showResearch = researchView.show.bind(researchView);
    researchView.show = (tab) => {
      ticks.researchViews++;
      showResearch(tab);
    };
    tutorial = new Tutorial(GAME_DATA.tutorial, {
      ...simMetrics(world, faction),
      camera: () => ticks.camera,
      selectFleet: () => ticks.select,
      speedChanges: () => ticks.speed,
      systemViews: () => ticks.systemViews,
      researchViews: () => ticks.researchViews,
    });
    tutorial.onStep = (step) => {
      for (const a of step.setup ?? []) {
        const msg = tutorialSetup(world, faction, a, GAME_DATA.tutorial);
        if (msg) cmd.toast(msg);
      }
    };
    tutorial.start();
    tutorialView = new TutorialView(tutorial);
    ui.appendChild(tutorialView.root);
  }
  session = { world, tutorial, tutorialView, ticks, map, fog, clock, faction, topbar, selection, debug, help, forces, cmd, fleetPanel, fleetList, card, log, battleView, economy, frontier, research, morale, autonomy, covert, profile, ai, campaign, campaignView, difficulty, savedYear: Math.floor(economy.year()), lesson, researchView, designerView, systemView, fogKey: '', uiTimer: 0 };
  if (lesson) ui.appendChild(lesson.root);
  refreshPanels();
  // Open on the first fleet, so the player starts with something in hand.
  const first = forces.fleets.find((f) => f.side === faction);
  if (first) cmd.centerOn([first.id]);
}

/** Fleet sensors join homeworlds and held fronts as fog sources, for both sides. */
function refog(forces: Forces, fog: FogOfWar, economy: Economy): void {
  updateFog(fog, forces.map, MAP_DATA, 'rajian', [...forces.sensorSources('rajian'), ...economy.sensorSources('rajian')]);
  updateFog(fog, forces.map, MAP_DATA, 'helian', [...forces.sensorSources('helian'), ...economy.sensorSources('helian')]);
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
  session.designerView.update();
}

window.addEventListener('keydown', (e) => {
  if (!session) return;
  if ((e.target as HTMLElement)?.closest?.('input,select,textarea')) return;
  const c = session.clock;
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') {
    e.preventDefault();
    if (!e.repeat) void saveGame(false);
    return;
  }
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
      else if (session.designerView.key(e)) break;
      else if (session.researchView.key(e)) break;
      else if (session.campaignView.key(e)) break;
      else if (session.systemView.key(e)) break;
      else if (!session.cmd.key(e)) theater.select(null);
      break;
    case 'KeyM':
      if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
      sound.toggleMute();
      session.cmd.toast(sound.muted ? 'Sound off (M).' : 'Sound on (M).');
      break;
    case 'F9':
      session.debug.toggle();
      break;
    case 'F1':
      session.help.classList.toggle('hidden');
      break;
    case 'KeyR':
      if (session.battleView.open || session.systemView.open || session.designerView.open || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
      if (session.campaignView.open) session.campaignView.close();
      session.researchView.toggle();
      break;
    case 'KeyC':
      if (session.battleView.open || session.systemView.open || session.designerView.open || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
      if (session.researchView.open) session.researchView.close();
      session.campaignView.toggle();
      break;
    case 'KeyD':
      if (session.battleView.open || session.systemView.open || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
      if (session.designerView.open) session.designerView.close();
      else if (!session.cmd.openDesigner()) return;
      break;
    default:
      if (session.researchView.open || session.designerView.open || session.campaignView.open) return;
      if (session.systemView.open && !session.battleView.open) {
        if (e.code === 'Backspace' && session.systemView.key(e)) break;
        return;
      }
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
  const count = (list: { side: string; alert?: boolean }[]) => list.reduce((n, e) => n + (e.side === s.faction && e.alert ? 1 : 0), 0);
  const alerts = () => count(f.events) + count(s.frontier.events) + count(s.campaign.events);
  const before = alerts();
  const ended = !!s.campaign.outcome;
  let t = f.now;
  while (t < target) {
    t = Math.min(target, t + SLICE_HOURS);
    stepSystems(s.world, t);
    if (!ended && s.campaign.outcome) {
      s.clock.hours = t;
      return;
    }
    if (!s.battleView.open && alerts() > before) {
      s.clock.hours = t;
      if (!s.clock.paused) s.clock.togglePause();
      const ev = [...f.events, ...s.frontier.events, ...s.campaign.events].filter((e) => e.side === s.faction && e.alert).sort((a, b) => a.hours - b.hours).pop();
      const ground = ev && 'ground' in ev;
      sound.play(ground ? 'ground' : 'battle');
      s.cmd.toast(`${ev?.text ?? 'Battle!'} Paused · ${ground ? 'Open the world panel from Reports' : 'Take command from Reports'}, or Tab to let it run.`);
      return;
    }
  }
}

/** The interface's own tutorial measures: camera moves, fleet selections, speed changes. */
function tutorialTicks(s: Session): void {
  const r = theater.rig;
  const t = s.ticks;
  const cam = `${Math.round(r.target.x / 50)},${Math.round(r.target.y / 50)},${Math.round(r.target.z / 50)},${r.yaw.toFixed(1)},${r.pitch.toFixed(1)},${Math.round(Math.log(r.distance) * 8)}`;
  if (t.cameraKey && cam !== t.cameraKey) t.camera++;
  t.cameraKey = cam;
  const sel = [...theater.selectedFleets].filter((id) => s.forces.fleet(id)?.side === s.faction).sort().join(',');
  if (sel && sel !== t.selectKey) t.select++;
  t.selectKey = sel;
  if (s.clock.speedIndex !== t.speedIndex) t.speed++;
  t.speedIndex = s.clock.speedIndex;
}

/** The profile is kept every in-game year; the game is autosaved every few years. */
function yearlySave(s: Session): void {
  if (s.lesson) return;
  const y = Math.floor(s.economy.year());
  if (y <= s.savedYear) return;
  s.savedYear = y;
  void saveProfile(s.profile.record);
  if ((y - CALENDAR_DATA.campaignStartYear) % GAME_DATA.saves.autosaveYears === 0) void saveGame(true);
}
window.addEventListener('pagehide', () => keepProfile(false));

let last = performance.now();
function loop(now: number): void {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (session) {
    const s = session;
    s.clock.advance(dt);
    stepWorld(s);
    yearlySave(s);
    refog(s.forces, s.fog, s.economy);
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
    // Roaming swarms in sight of the viewing side's sensors.
    const eyes = [...s.forces.sensorSources(side), ...s.economy.sensorSources(side)];
    theater.roamers = s.frontier.roamers
      .filter((r) => theater.reveal || eyes.some((e) => Math.hypot(e.pos[0] - r.pos[0], e.pos[1] - r.pos[1], e.pos[2] - r.pos[2]) <= e.radius))
      .map((r) => ({ id: r.id, name: r.name, pos: r.pos, moving: !!r.travel }));
    s.topbar.update();
    s.debug.tick();
    if (s.tutorial) tutorialTicks(s);
    s.uiTimer -= dt;
    if (s.uiTimer <= 0) {
      s.uiTimer = 0.2;
      refreshPanels();
      s.researchView.update();
      s.campaignView.update();
      if (s.tutorial && !s.tutorial.finished) s.tutorial.check();
      if (s.lesson?.check()) {
        if (!s.clock.paused) s.clock.togglePause();
        sound.play(s.lesson.verdict?.success ? 'success' : 'fail');
      }
      s.tutorialView?.update();
    }
  }
  const overlay = !!(session?.battleView.open || session?.systemView.open || session?.researchView.open || session?.campaignView.open || session?.designerView.open);
  // Full-screen views own the screen: the map HUD steps aside under them (style.css, body.view-open).
  if (document.body.classList.contains('view-open') !== overlay) document.body.classList.toggle('view-open', overlay);
  const mapLabels = document.querySelector<HTMLElement>('.theater-labels');
  if (mapLabels) mapLabels.style.visibility = overlay ? 'hidden' : '';
  if (session?.battleView.open) session.battleView.frame();
  else if (session?.systemView.open) session.systemView.frame();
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
  saveGame,
  loadGame,
  listSaves,
  launch: (seed: string, faction: FactionId = 'rajian', lengthId = 'standard', difficulty: DifficultyId = AI_DATA.difficulty.default, tutorial = false) =>
    launch(seed, CALENDAR_DATA.lengths.find((l) => l.id === lengthId)!, faction, difficulty, tutorial),
};

// Keep the running campaign across a page reload when the host supports it (claude.ai artifacts).
interface Saved {
  seed?: string;
  faction?: FactionId;
  length?: string;
  hours?: number;
  difficulty?: DifficultyId;
}
const hot = (window as unknown as { claude?: { hot?: { snapshot(f: () => Saved): void; ready(f: (d: Saved) => void): void; data?: Saved } } }).claude?.hot;
hot?.snapshot(() => (session ? { seed: session.map.seed, faction: session.faction, length: session.clock.length.id, hours: session.clock.hours, difficulty: session.difficulty } : {}));

function boot(saved: Saved = {}): void {
  const length = CALENDAR_DATA.lengths.find((l) => l.id === saved.length);
  if (saved.seed && saved.faction && length) {
    launch(saved.seed, length, saved.faction, saved.difficulty && AI_DATA.difficulty.list.includes(saved.difficulty) ? saved.difficulty : AI_DATA.difficulty.default);
    if (session && typeof saved.hours === 'number') session.clock.hours = saved.hours;
    return;
  }
  const urlSeed = new URLSearchParams(location.search).get('seed');
  showStart(urlSeed ?? randomSeedString());
}
// The stored profile is read before the first game starts.
const ready = (d: Saved) => void loadProfile().finally(() => boot(d));
if (hot?.ready) hot.ready(ready);
else ready(hot?.data ?? {});
