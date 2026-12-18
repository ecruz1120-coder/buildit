/**
 * Fog of war (spec: Fog of war). Every front and homeworld is unknown, surveyed or visible,
 * separately for each side. Milestone 1 sources are homeworlds and held fronts; ships add their
 * own sources from milestone 2.
 */
import type { FactionId, MapData } from '../data/types';
import type { GameMap } from './mapTypes';
import { dist, type Vec3 } from './vec';

export type FogState = 'unknown' | 'surveyed' | 'visible';
export type SideFog = Map<string, FogState>;
export type FogOfWar = Record<FactionId, SideFog> & {
  /** Homeworlds a side has located by intel (milestone 10): sensors may then see them. */
  intel?: Record<FactionId, Set<string>>;
};

export interface SensorSource {
  pos: Vec3;
  radius: number;
}

export const HOME_OF: Record<FactionId, 'rajia' | 'helio'> = { rajian: 'rajia', helian: 'helio' };

export function sensorSources(map: GameMap, data: MapData, side: FactionId): SensorSource[] {
  const out: SensorSource[] = [];
  const home = map.homeworlds.find((h) => h.id === HOME_OF[side])!;
  out.push({ pos: home.pos, radius: data.fog.homeworldSensor });
  for (const f of map.fronts) {
    if (f.owner !== side) continue;
    out.push({ pos: f.pos, radius: f.type === 'listening_post' ? data.fog.listeningPostSensor : data.fog.heldFrontSensor });
  }
  return out;
}

/**
 * Things a side can never see by sensors alone: the enemy homeworld (until intel reveals it, a
 * later milestone) and Kundal (hidden until the final phase).
 */
function sensorBlind(id: string, side: FactionId, map: GameMap): boolean {
  const h = map.homeworlds.find((x) => x.id === id);
  if (!h) return false;
  if (h.id === 'kundal') return true;
  return h.id !== HOME_OF[side];
}

export function createFog(map: GameMap): FogOfWar {
  const blank = (): SideFog => {
    const m: SideFog = new Map();
    for (const f of map.fronts) m.set(f.id, 'unknown');
    for (const h of map.homeworlds) m.set(h.id, 'unknown');
    return m;
  };
  return { rajian: blank(), helian: blank() };
}

/** Recompute one side's fog from its current sensor sources. Visible → surveyed when out of range. */
export function updateFog(fog: FogOfWar, map: GameMap, data: MapData, side: FactionId, extra: SensorSource[] = []): void {
  const sources = [...sensorSources(map, data, side), ...extra];
  const seen = (p: Vec3) => sources.some((s) => dist(s.pos, p) <= s.radius);
  const sideFog = fog[side];
  const visit = (id: string, p: Vec3) => {
    if (sensorBlind(id, side, map) && !fog.intel?.[side].has(id)) return;
    const prev = sideFog.get(id)!;
    if (seen(p)) sideFog.set(id, 'visible');
    else if (prev === 'visible') sideFog.set(id, 'surveyed');
  };
  for (const f of map.fronts) visit(f.id, f.pos);
  for (const h of map.homeworlds) visit(h.id, h.pos);
}

export function initialFog(map: GameMap, data: MapData): FogOfWar {
  const fog = createFog(map);
  updateFog(fog, map, data, 'rajian');
  updateFog(fog, map, data, 'helian');
  return fog;
}

/** Unknown fronts cannot be targeted, selected or folded to. */
export const isTargetable = (state: FogState): boolean => state !== 'unknown';
