import mapJson from '../../data/map.json';
import calendarJson from '../../data/calendar.json';
import type { CalendarData, MapData } from './types';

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

export const MAP_DATA: MapData = checkMapData(mapJson as unknown as MapData);
export const CALENDAR_DATA: CalendarData = checkCalendarData(calendarJson as unknown as CalendarData);
