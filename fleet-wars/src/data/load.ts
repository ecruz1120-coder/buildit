import mapJson from '../../data/map.json';
import calendarJson from '../../data/calendar.json';
import unitsJson from '../../data/units.json';
import balanceJson from '../../data/balance.json';
import combatJson from '../../data/combat.json';
import type { BalanceData, CalendarData, CombatData, MapData, UnitsData } from './types';

function fail(file: string, msg: string): never {
  throw new Error(`Data error in ${file}: ${msg}`);
}

/** Validate the shape of map.json so a typo in data fails loudly at startup, not mid-game. */
export function checkMapData(d: MapData): MapData {
  const f = 'map.json';
  if (d.fronts.length !== 35) fail(f, `expected 35 fronts, found ${d.fronts.length}`);
  const ids = new Set(d.fronts.map((x) => x.id));
  if (ids.size !== d.fronts.length) fail(f, 'duplicate front ids');
  for (const fr of d.fronts) {
    if (!d.frontTypes[fr.type]) fail(f, `front ${fr.id} has unknown type ${fr.type}`);
    if (fr.pos.length !== 3) fail(f, `front ${fr.id} needs 3 coordinates`);
  }
  if (d.lanes.length !== 3) fail(f, 'expected 3 lanes');
  for (const lane of d.lanes) {
    if (lane.fronts.length !== 9) fail(f, `lane ${lane.id} needs 9 fronts`);
    for (const id of lane.fronts) if (!ids.has(id)) fail(f, `lane ${lane.id} references unknown front ${id}`);
    for (const id of [lane.gateA, lane.midKey, lane.gateB]) {
      const fr = d.fronts.find((x) => x.id === id);
      if (!fr?.key) fail(f, `${id} on lane ${lane.id} must be a key front`);
    }
  }
  const deep = d.fronts.filter((x) => x.lane === null);
  if (deep.length !== 8) fail(f, `expected 8 deep-space fronts, found ${deep.length}`);
  for (const id of ['rajia', 'helio', 'kundal']) {
    if (!d.homeworlds.find((h) => h.id === id)) fail(f, `missing homeworld ${id}`);
  }
  for (const id of d.anchorFronts) if (!ids.has(id)) fail(f, `anchor front ${id} unknown`);
  if (!d.control || !(d.control.claimShare > 0.5 && d.control.claimShare <= 1)) fail(f, 'control.claimShare must be above 0.5 and at most 1');
  const c = d.clusters;
  if (!c.roles || c.roles.listeningSites < 0) fail(f, 'clusters.roles is missing');
  if (!c || c.systemsPerFront[0] < 2 || c.systemsPerFront[0] > c.systemsPerFront[1]) fail(f, 'clusters.systemsPerFront must be [min, max]');
  if (c.diameterLy[0] <= 0 || c.diameterLy[0] > c.diameterLy[1]) fail(f, 'clusters.diameterLy must be [min, max]');
  return d;
}

export function checkCalendarData(d: CalendarData): CalendarData {
  const f = 'calendar.json';
  if (d.lengths.length !== 5) fail(f, 'expected 5 campaign lengths');
  if (!d.lengths.find((l) => l.id === d.defaultLength)) fail(f, 'defaultLength not in lengths');
  if (d.speeds[0]?.factor !== 0) fail(f, 'first speed step must be pause');
  if (d.tickHours <= 0 || d.hoursPerSol % d.tickHours !== 0) fail(f, 'tickHours must divide hoursPerSol');
  return d;
}

export function checkUnitsData(d: UnitsData): UnitsData {
  const f = 'units.json';
  const ids = new Set<string>();
  for (const u of d.units) {
    if (ids.has(u.id)) fail(f, `duplicate unit ${u.id}`);
    ids.add(u.id);
    if (u.category !== 'spacecraft' && u.category !== 'warship') fail(f, `${u.id} has unknown category`);
    if (!(u.stats.health! > 0)) fail(f, `${u.id} needs health`);
    if (!(u.sensorLy > 0)) fail(f, `${u.id} needs a sensor radius`);
    if (u.category === 'warship' && !(u.jumpLy! > 0)) fail(f, `${u.id} needs a Rajian jump range (jumpLy)`);
  }
  for (const u of d.units) for (const c of u.carries) if (!ids.has(c)) fail(f, `${u.id} carries unknown ${c}`);
  if (d.units.length > 255) fail(f, 'unit types must fit a byte');
  return d;
}

export function checkBalanceData(d: BalanceData, units: UnitsData, map: MapData): BalanceData {
  const f = 'balance.json';
  for (const fl of d.startForces.fleets)
    for (const id of Object.keys(fl.units)) if (!units.units.find((u) => u.id === id)) fail(f, `start fleet ${fl.name} has unknown unit ${id}`);
  const m = d.markers;
  if (m.warshipMarkers + m.spacecraftMarkers > m.maxPerFleet) fail(f, 'marker budgets exceed the per-fleet maximum');
  if (d.movement.rajian.spacecraftJumpLy !== map.generation.rules.foldConnectedRange)
    fail(f, 'movement.rajian.spacecraftJumpLy must equal map.json generation.rules.foldConnectedRange');
  const r = d.movement.rajian, h = d.movement.helian;
  if (!(r.rechargeAtShare >= 0 && r.rechargeAtShare < 1)) fail(f, 'movement.rajian.rechargeAtShare must be in [0, 1)');
  if (r.recalibrationCycles.warshipV5 > r.recalibrationCycles.warshipV1) fail(f, 'warship recalibration must not grow with version');
  if (!(h.laneDistanceCut > 1 && h.clusterLaneDistanceCut > 1)) fail(f, 'hyperlane distance cuts must be above 1');
  if (!(h.driveLyPerYear.spacecraft > 0 && h.driveLyPerYear.warship > 0)) fail(f, 'Helian drive speeds must be positive');
  return d;
}

export const MAP_DATA: MapData = checkMapData(mapJson as unknown as MapData);
export const CALENDAR_DATA: CalendarData = checkCalendarData(calendarJson as unknown as CalendarData);
export const UNITS_DATA: UnitsData = checkUnitsData(unitsJson as unknown as UnitsData);
export const BALANCE_DATA: BalanceData = checkBalanceData(balanceJson as unknown as BalanceData, UNITS_DATA, MAP_DATA);

export function checkCombatData(d: CombatData, units: UnitsData): CombatData {
  const f = 'combat.json';
  const ids = new Set(units.units.map((u) => u.id));
  if (!(d.damage.minShare > 0 && d.damage.minShare < 1)) fail(f, 'damage.minShare must be in (0, 1)');
  if (!(d.cadence.stepHours > 0 && d.cadence.volleyHours >= d.cadence.stepHours)) fail(f, 'cadence must step no slower than it fires');
  for (const c of d.counters.list) {
    if (!ids.has(c.attacker)) fail(f, `counter attacker ${c.attacker} is not a unit`);
    for (const t of c.target) if (!t.startsWith('@') && !ids.has(t)) fail(f, `counter target ${t} is not a unit`);
  }
  for (const id of Object.keys(d.pointDefense.shots)) if (!ids.has(id)) fail(f, `point defense on unknown unit ${id}`);
  if (!(d.hiddenBonus.start < d.hiddenBonus.max)) fail(f, 'hidden bonus must grow');
  return d;
}

export const COMBAT_DATA: CombatData = checkCombatData(combatJson as unknown as CombatData, UNITS_DATA);
