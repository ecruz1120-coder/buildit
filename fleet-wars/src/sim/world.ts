/**
 * The simulation's systems, built in one fixed order (each installs its hooks on those before it).
 * The game, the tests and save loading all build a world here, so a load meets the same systems
 * the save was taken from.
 */
import { ACTS_DATA, AI_DATA, ASTROVALENT_DATA, BALANCE_DATA, CALENDAR_DATA, COMBAT_DATA, DOCTRINE_DATA, ECONOMY_DATA, MAP_DATA, MORALE_DATA, TECH_DATA, UNITS_DATA } from '../data/load';
import * as DATA from '../data/load';
import type { CampaignLength, DifficultyId, FactionId } from '../data/types';
import { Autonomy } from './autonomy';
import { Battle } from './battle';
import { Campaign } from './campaign';
import { GameClock } from './clock';
import { Covert } from './covert';
import { Economy } from './economy';
import { EnemyAI } from './enemyAI';
import { initialFog, type FogOfWar } from './fog';
import { ENEMY, Forces } from './forces';
import { Frontier } from './frontier';
import type { GameMap } from './mapTypes';
import { Morale } from './morale';
import { PlayerProfile, type ProfileRecord } from './profile';
import { Research } from './research';
import { restoreSnapshot, takeSnapshot, type ClassRegistry, type Snapshot } from './snapshot';
import { UnitStore, UnitTypes } from './units';
import { generateMap } from './mapgen';
import { Calendar } from './calendar';

export interface WorldOptions {
  seed: string;
  faction: FactionId;
  length: CampaignLength;
  difficulty: DifficultyId;
  profile: ProfileRecord;
  /** The map, if it is already generated (the start screen's preview). */
  map?: GameMap;
  fog?: FogOfWar;
}

export interface World {
  opts: WorldOptions;
  map: GameMap;
  fog: FogOfWar;
  clock: GameClock;
  forces: Forces;
  economy: Economy;
  frontier: Frontier;
  research: Research;
  morale: Morale;
  autonomy: Autonomy;
  covert: Covert;
  profile: PlayerProfile;
  ai: EnemyAI;
  campaign: Campaign;
}

export function createWorld(o: WorldOptions): World {
  const map = o.map ?? generateMap(o.seed, MAP_DATA);
  const fog = o.fog ?? initialFog(map, MAP_DATA);
  const clock = new GameClock(CALENDAR_DATA, o.length);
  const hy = clock.calendar.hoursPerYear;
  const hc = clock.calendar.solsPerCycle * clock.calendar.hoursPerSol;
  const forces = new Forces(map, MAP_DATA, UNITS_DATA, BALANCE_DATA, hy, fog, CALENDAR_DATA.campaignStartYear, hc, COMBAT_DATA);
  forces.spawnStartForces();
  const economy = new Economy(map, ECONOMY_DATA, forces, hy, hc, CALENDAR_DATA.campaignStartYear, o.length, MAP_DATA.control.claimShare);
  economy.setupStart();
  const frontier = new Frontier(economy, forces, UNITS_DATA.ground, ASTROVALENT_DATA);
  frontier.seed();
  const research = new Research(economy, forces, frontier, TECH_DATA);
  const morale = new Morale(economy, forces, frontier, research, MORALE_DATA);
  const autonomy = new Autonomy(forces, economy, research, DOCTRINE_DATA);
  const covert = new Covert(forces, economy, research, frontier, AI_DATA.covert);
  // The player profile is always recorded; only the hard AI reads it.
  const profile = new PlayerProfile(forces, o.faction, AI_DATA.profile, hy, clock.calendar.hoursPerSol, o.profile);
  profile.autonomy = autonomy;
  const ai = new EnemyAI(ENEMY[o.faction], o.difficulty, { forces, economy, research, frontier, morale, autonomy, covert }, AI_DATA, profile);
  const campaign = new Campaign(economy, forces, research, morale, frontier, ACTS_DATA, o.faction);
  return { opts: o, map, fog, clock, forces, economy, frontier, research, morale, autonomy, covert, profile, ai, campaign };
}

/** Advance every system to hour t, in order. */
export function stepSystems(w: World, t: number): void {
  w.forces.advance(t);
  w.economy.advance(t);
  w.frontier.advance(t);
  w.research.advance(t);
  w.morale.advance(t);
  w.autonomy.advance(t);
  w.covert.advance(t);
  w.ai.advance(t);
  w.campaign.advance(t);
  w.profile.observe(t);
}

// ───────────────────────────── saves ─────────────────────────────

const CLASSES: ClassRegistry = { Battle, UnitStore, UnitTypes, Calendar };

const roots = (w: World): Record<string, object> => ({
  fog: w.fog,
  clock: w.clock,
  forces: w.forces,
  economy: w.economy,
  frontier: w.frontier,
  research: w.research,
  morale: w.morale,
  autonomy: w.autonomy,
  covert: w.covert,
  profile: w.profile,
  ai: w.ai,
  campaign: w.campaign,
});

const externals = (w: World) => ({ ...DATA, map: w.map });

export interface SaveGame {
  /** What a fresh world is built from. */
  seed: string;
  faction: FactionId;
  lengthId: string;
  difficulty: DifficultyId;
  /** For the save list. */
  hours: number;
  label: string;
  savedAt: number;
  snapshot: Snapshot;
}

export function saveWorld(w: World, label: string, savedAt: number): SaveGame {
  const fresh = generateMap(w.opts.seed, MAP_DATA);
  return {
    seed: w.opts.seed,
    faction: w.opts.faction,
    lengthId: w.opts.length.id,
    difficulty: w.opts.difficulty,
    hours: w.forces.now,
    label,
    savedAt,
    snapshot: takeSnapshot(roots(w), externals(w), 'map', fresh, CLASSES),
  };
}

/** A fresh world from the save's seed and choices, with the save laid over it. */
export function loadWorld(save: SaveGame, profile: ProfileRecord, map?: GameMap): World {
  const length = CALENDAR_DATA.lengths.find((l) => l.id === save.lengthId);
  if (!length) throw new Error(`Unknown campaign length ${save.lengthId}.`);
  const w = createWorld({ seed: save.seed, faction: save.faction, length, difficulty: save.difficulty, profile, map });
  restoreSnapshot(save.snapshot, roots(w), externals(w), 'map', CLASSES);
  return w;
}
