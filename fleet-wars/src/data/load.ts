import mapJson from '../../data/map.json';
import calendarJson from '../../data/calendar.json';
import unitsJson from '../../data/units.json';
import balanceJson from '../../data/balance.json';
import combatJson from '../../data/combat.json';
import economyJson from '../../data/economy.json';
import astrovalentsJson from '../../data/astrovalents.json';
import techJson from '../../data/tech.json';
import moraleJson from '../../data/morale.json';
import doctrineJson from '../../data/doctrine.json';
import aiJson from '../../data/ai.json';
import actsJson from '../../data/acts.json';
import gameJson from '../../data/game.json';
import type {
  GameData, ActsData, AiData, AstrovalentData, BalanceData, CalendarData, CombatData, DoctrineData, EconomyData, MapData, MoraleData, TechData, UnitsData } from './types';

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
  const g = d.ground;
  if (!g) fail(f, 'missing ground forces');
  for (const id of ['scout', 'infiltrator', 'defender']) if (!g.units.find((u) => u.id === id)) fail(f, `ground unit ${id} is missing`);
  for (const u of g.units) if (!(u.stats.health > 0 && u.buildHours > 0)) fail(f, `ground unit ${u.id} needs health and a build time`);
  if (!(g.round.minShare > 0 && g.round.minShare < 1)) fail(f, 'ground.round.minShare must be in (0, 1)');
  if (!(g.morale.breakAt >= 0 && g.morale.breakAt < 1)) fail(f, 'ground.morale.breakAt must be in [0, 1)');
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

export function checkEconomyData(d: EconomyData, units: UnitsData): EconomyData {
  const f = 'economy.json';
  const classes = d.worldClasses.list.map((c) => c.id);
  const ids = new Set(units.units.map((u) => u.id));
  for (let i = 1; i < d.worldClasses.list.length - 1; i++)
    if (d.worldClasses.list[i].population < d.worldClasses.list[i - 1].population) fail(f, `world class ${classes[i]} needs less population than the one before`);
  for (const h of d.habitability.list) if (h.maxClass !== null && !classes.includes(h.maxClass)) fail(f, `habitability ${h.id} tops out at unknown class ${h.maxClass}`);
  const b = new Set<string>();
  for (const x of d.buildings) {
    if (b.has(x.id)) fail(f, `duplicate building ${x.id}`);
    b.add(x.id);
    if (x.minClass !== 'station' && !classes.includes(x.minClass)) fail(f, `building ${x.id} needs unknown class ${x.minClass}`);
    for (const u of x.builds ?? []) if (!ids.has(u)) fail(f, `building ${x.id} builds unknown unit ${u}`);
  }
  const ground = new Set(units.ground.units.map((u) => u.id));
  for (const id of [units.ground.branch.building, units.ground.garrisonBuilding.id, units.ground.builtBy]) if (!b.has(id)) fail(f, `ground forces refer to unknown building ${id}`);
  for (const x of d.buildings) for (const u of x.buildsGround ?? []) if (!ground.has(u)) fail(f, `building ${x.id} trains unknown ground unit ${u}`);
  for (const id of Object.keys(d.buildHours)) if (!id.startsWith('_') && !ids.has(id)) fail(f, `build time for unknown unit ${id}`);
  for (const u of units.units) if (!(d.buildHours[u.id] > 0)) fail(f, `no build time for ${u.id}`);
  for (const k of ['homeworld', 'colony'] as const) for (const id of Object.keys(d.starts[k])) if (!id.startsWith('_') && !b.has(id)) fail(f, `start building ${id} is unknown`);
  for (const c of d.worldClasses.list) for (const n of c.needs ?? []) if (!b.has(n)) fail(f, `class ${c.id} needs unknown building ${n}`);
  if (d.stations.levels.length !== 5) fail(f, 'stations need five levels, S-1 to S-5');
  return d;
}

export const ECONOMY_DATA: EconomyData = checkEconomyData(economyJson as unknown as EconomyData, UNITS_DATA);

export function checkAstrovalentData(d: AstrovalentData): AstrovalentData {
  const f = 'astrovalents.json';
  if (d.species.length !== 10) fail(f, `expected the spec's ten species, found ${d.species.length}`);
  for (const s of d.species) {
    if (!(s.threat >= 1 && s.threat <= 5)) fail(f, `${s.id} threat must be 1 to 5`);
    if (s.weight > 0 && !(s.creature && s.nestSize)) fail(f, `${s.id} nests need creature stats and a nest size`);
    if (s.roamer && !d.roamers[s.roamer]) fail(f, `${s.id} roams as unknown ${s.roamer}`);
  }
  if (d.phaseThreat.length < 6) fail(f, 'phaseThreat needs a value for Pre-war and each of the five phases');
  if (!(d.nests.worldChance >= 0 && d.nests.worldChance <= 1)) fail(f, 'nests.worldChance must be a share');
  return d;
}

export const ASTROVALENT_DATA: AstrovalentData = checkAstrovalentData(astrovalentsJson as unknown as AstrovalentData);

/** Both research trees: ids, prerequisites, phases and every unlock must point at something real. */
export function checkTechData(d: TechData, units: UnitsData, economy: EconomyData): TechData {
  const f = 'tech.json';
  if (d.firstCost.length !== 6) fail(f, 'firstCost needs Pre-war and five phases');
  for (let i = 1; i < 6; i++) if (d.firstCost[i] !== d.firstCost[i - 1] * 4) fail(f, 'each phase starts at four times the phase before');
  const unitIds = new Set(units.units.map((u) => u.id));
  const bIds = new Set(economy.buildings.map((b) => b.id));
  for (const side of ['rajian', 'helian'] as const) {
    const nodes = d[side];
    const ids = new Map(nodes.map((n) => [n.id, n]));
    if (ids.size !== nodes.length) fail(f, `${side}: duplicate tech ids`);
    const built = new Set<string>(), hulls = new Set<string>();
    for (const n of nodes) {
      if (n.faction !== side) fail(f, `${n.id} is filed under ${side} but belongs to ${n.faction}`);
      if (!(n.phase >= 0 && n.phase <= 5)) fail(f, `${n.id}: phase must be 0 to 5`);
      if (!['development', 'military', 'expansion'].includes(n.row)) fail(f, `${n.id}: unknown row ${n.row}`);
      if (n.start && (n.phase !== 0 || n.prereqs.length)) fail(f, `${n.id}: starting nodes are pre-war with no prerequisites`);
      if (n.gate && !d.storyGates[n.gate]) fail(f, `${n.id}: unknown story gate ${n.gate}`);
      for (const p of n.prereqs) {
        const q = ids.get(p);
        if (!q) fail(f, `${n.id} needs unknown ${p}`);
        if (q.phase > n.phase) fail(f, `${n.id} needs ${p} from a later phase`);
      }
      for (const b of n.unlocks?.buildings ?? []) {
        if (!bIds.has(b)) fail(f, `${n.id} unlocks unknown building ${b}`);
        if (built.has(b)) fail(f, `${side}: building ${b} is unlocked twice`);
        built.add(b);
      }
      for (const u of n.unlocks?.units ?? []) {
        if (!unitIds.has(u)) fail(f, `${n.id} unlocks unknown unit ${u}`);
        const def = units.units.find((x) => x.id === u)!;
        if (def.faction && def.faction !== side) fail(f, `${n.id} unlocks the other empire's ${u}`);
        hulls.add(u);
      }
      for (const v of Object.values(n.unlocks?.versionCap ?? {})) if (!(v >= 2 && v <= units.versions)) fail(f, `${n.id}: version cap ${v} out of range`);
    }
    for (const b of bIds) if (!built.has(b)) fail(f, `${side}: no technology unlocks building ${b}`);
    for (const u of units.units) if ((!u.faction || u.faction === side) && !hulls.has(u.id)) fail(f, `${side}: no technology unlocks ${u.id}`);
    for (const g of Object.keys(d.storyGates)) if (!g.startsWith('_') && side === 'rajian' && !nodes.some((n) => n.gate === g) && !d.helian.some((n) => n.gate === g)) fail(f, `story gate ${g} gates nothing`);
  }
  const p = d.progression;
  if (p.ranks.length !== 7 || p.rankXp.length !== 7 || p.rankCeiling.length !== 7) fail(f, 'seven player ranks, each with XP and a ceiling share');
  for (let i = 1; i < 7; i++) if (!(p.rankXp[i] > p.rankXp[i - 1])) fail(f, 'rank XP must rise');
  if (p.pathReputation.length !== 6 || p.pathInfluence.length !== 6) fail(f, 'path thresholds need Pre-war and five phases');
  if (d.research.studyByPhase.length !== 6) fail(f, 'study research needs Pre-war and five phases');
  for (const y of Object.keys(d.repair.yards)) if (!bIds.has(y)) fail(f, `repair yard ${y} is not a building`);
  return d;
}

export const TECH_DATA: TechData = checkTechData(techJson as unknown as TechData, UNITS_DATA, ECONOMY_DATA);

export function checkMoraleData(d: MoraleData, economy: EconomyData): MoraleData {
  const f = 'morale.json';
  const e = d.empire;
  if (Math.abs(e.worldsWeight + e.fleetsWeight + e.battlesWeight - 1) > 1e-9) fail(f, 'empire morale weights must add up to 1');
  for (const [k, v] of Object.entries({ start: e.start, liftAbove: e.liftAbove, liftTo: e.liftTo, fleetStart: d.fleet.start })) if (!(v >= 0 && v <= 1)) fail(f, `${k} must be a share`);
  if (d.commanders.ranks.length !== 9) fail(f, 'nine commander ranks, Lieutenant Commander to Void Marshal');
  if (d.crews.grades.length !== 4) fail(f, 'four crew grades');
  const b = new Set(economy.buildings.map((x) => x.id));
  for (const id of [...d.fleet.baseBuildings, d.signature.relayBuilding, d.signature.quantumNode]) if (!b.has(id)) fail(f, `unknown building ${id}`);
  if (!economy.worldClasses.list.some((c) => c.id === d.shocks.majorMinClass)) fail(f, `unknown class ${d.shocks.majorMinClass}`);
  return d;
}

export const MORALE_DATA: MoraleData = checkMoraleData(moraleJson as unknown as MoraleData, ECONOMY_DATA);

export function checkDoctrineData(d: DoctrineData, units: UnitsData): DoctrineData {
  const f = 'doctrine.json';
  const same = (a: string[], b: string[], what: string) => {
    if (a.length !== b.length || a.some((x) => !b.includes(x))) fail(f, `${what} must be ${b.join(', ')}`);
  };
  same(d.formations.list, ['line', 'wedge', 'screen', 'sphere'], 'formations');
  same(d.doctrines.list, ['aggressive', 'defensive', 'raiding', 'siege', 'screening'], 'doctrines');
  same(d.roles.list, ['advance', 'defend', 'flank', 'hold'], 'roles');
  same(d.standing.list, ['screen', 'advance', 'defend', 'suppress', 'jam', 'flank', 'escort', 'hold', 'regroup'], 'standing orders');
  if (!d.formations.list.includes(d.formations.default)) fail(f, 'unknown default formation');
  if (!d.doctrines.list.includes(d.doctrines.default)) fail(f, 'unknown default doctrine');
  const ids = new Set(units.units.map((u) => u.id));
  for (const id of d.doctrines.list) {
    const doc = d.doctrines[id];
    if (!doc) fail(f, `doctrine ${id} missing`);
    if (!(doc.retreatLoss > 0 && doc.retreatLoss <= 1)) fail(f, `${id}: retreatLoss must be a share`);
    for (const t of Object.keys(doc.targets)) if (!t.startsWith('@') && !ids.has(t)) fail(f, `${id}: unknown target ${t}`);
  }
  if (!d.fits.list.some((x) => x.id === d.fits.default)) fail(f, 'unknown default fit');
  if (!(d.space.kmPerBU > 0)) fail(f, 'kmPerBU must be positive');
  return d;
}

export const DOCTRINE_DATA: DoctrineData = checkDoctrineData(doctrineJson as unknown as DoctrineData, UNITS_DATA);

export function checkAiData(d: AiData, units: UnitsData, economy: EconomyData, tech: TechData, doctrine: DoctrineData): AiData {
  const f = 'ai.json';
  const ids = new Set(units.units.map((u) => u.id));
  const bIds = new Set(economy.buildings.map((b) => b.id));
  if (d.difficulty.list.join() !== 'easy,medium,hard') fail(f, 'three difficulties: easy, medium, hard');
  for (const k of d.difficulty.list) {
    const x = d.difficulty[k];
    if (!doctrine.doctrines.list.includes(x.attackDoctrine) || !doctrine.doctrines.list.includes(x.defendDoctrine)) fail(f, `${k}: unknown doctrine`);
    if (!(x.homeGuard >= 0 && x.homeGuard <= 1)) fail(f, `${k}: homeGuard must be a share`);
  }
  for (const side of ['rajian', 'helian'] as const)
    for (const [ph, mix] of Object.entries(d.personalities[side].mix)) for (const u of Object.keys(mix)) if (!ids.has(u)) fail(f, `${side} mix phase ${ph}: unknown unit ${u}`);
  for (const [ph, list] of Object.entries(d.economy.buildOrder)) for (const b of list) if (!bIds.has(b)) fail(f, `build order phase ${ph}: unknown building ${b}`);
  for (const u of [...d.tactics.escortHulls, ...d.tactics.screenCraft, ...d.tactics.suppressHulls, ...Object.keys(d.profile.counters), ...Object.values(d.profile.counters)]) if (!ids.has(u)) fail(f, `unknown unit ${u}`);
  if (!tech.rajian.some((n) => n.id === d.covert.cloakTech)) fail(f, `unknown technology ${d.covert.cloakTech}`);
  if (!tech.helian.some((n) => n.id === d.covert.interdictionTech)) fail(f, `unknown technology ${d.covert.interdictionTech}`);
  return d;
}

export const AI_DATA: AiData = checkAiData(aiJson as unknown as AiData, UNITS_DATA, ECONOMY_DATA, TECH_DATA, DOCTRINE_DATA);

export function checkActsData(d: ActsData, units: UnitsData, map: MapData, tech: TechData): ActsData {
  const f = 'acts.json';
  const ids = new Set(units.units.map((u) => u.id));
  const fronts = new Set(map.fronts.map((x) => x.id));
  const anchors = new Set(d.anchors.list.map((a) => a.id));
  let prev = -Infinity;
  for (const a of d.acts) {
    if (a.start < prev) fail(f, `act ${a.id} starts before the one before it`);
    if (a.end <= a.start) fail(f, `act ${a.id} ends before it starts`);
    prev = a.start;
    if (a.objectives.length < 3 || a.objectives.length > 5) fail(f, `act ${a.id}: 3 to 5 objectives (spec)`);
    for (const o of a.objectives) if (o.kind === 'anchor' && !anchors.has(o.anchor ?? '')) fail(f, `act ${a.id}: unknown anchor ${o.anchor}`);
    for (const g of a.opens ?? []) if (!(g in tech.storyGates)) fail(f, `act ${a.id}: unknown story gate ${g}`);
  }
  if (d.acts[0].phase !== 0 || !d.acts[0].untilContact) fail(f, 'the first act is the pre-war, ending at first contact');
  for (const a of d.anchors.list) {
    if (!['rajia', 'helio', 'contact', 'rift'].includes(a.front) && !fronts.has(a.front)) fail(f, `anchor ${a.id}: unknown front ${a.front}`);
    for (const side of ['rajian', 'helian'] as const) for (const fl of a.forces[side]) for (const u of Object.keys(fl.units)) if (!ids.has(u)) fail(f, `anchor ${a.id}: unknown unit ${u}`);
  }
  return d;
}

export const ACTS_DATA: ActsData = checkActsData(actsJson as unknown as ActsData, UNITS_DATA, MAP_DATA, TECH_DATA);

/** Every measure a tutorial step may name: the simulation's (src/sim/tutorial.ts) and the interface's. */
export const TUTORIAL_METRICS = ['orders', 'explored', 'nestsCleared', 'landings', 'settlements', 'buildDevelopment', 'buildMilitary', 'buildExpansion', 'researched', 'fleetsFormed', 'doctrine', 'autoToggles', 'skirmishes', 'repairs', 'camera', 'selectFleet', 'speedChanges', 'systemViews', 'researchViews'];

/** The eight subjects the spec gives the Fleet Academy. */
export const ACADEMY_KINDS = ['counters', 'choke', 'skip', 'backing', 'distance', 'lepidex', 'auto', 'retreat'] as const;

/** Every cue the game plays. */
export const SOUND_CUES = ['click', 'select', 'order', 'battle', 'ground', 'success', 'fail', 'save'] as const;

function checkGameData(d: GameData, units: UnitsData): GameData {
  const fail = (m: string) => {
    throw new Error(`data/game.json: ${m}`);
  };
  if (!(d.saves.autosaveYears > 0)) fail('saves.autosaveYears must be positive');
  if (!(d.saves.maxManual >= 1)) fail('saves.maxManual must be at least 1');
  const t = d.tutorial;
  const ids = new Set<string>();
  const parts = new Set<number>();
  for (const s of t.steps) {
    if (ids.has(s.id)) fail(`tutorial step ${s.id} twice`);
    ids.add(s.id);
    parts.add(s.part);
    for (const c of s.done) if (!TUTORIAL_METRICS.includes(c.metric)) fail(`tutorial step ${s.id}: unknown measure ${c.metric}`);
    for (const a of s.setup ?? []) if (!['dropship', 'exercise'].includes(a)) fail(`tutorial step ${s.id}: unknown setup ${a}`);
    if (s.labels && s.labels.length !== s.done.length) fail(`tutorial step ${s.id}: one label per condition`);
  }
  for (let p = 1; p <= 8; p++) if (!parts.has(p)) fail(`the tutorial lacks part ${p} of the spec's eight`);
  for (const u of [...Object.keys(t.setup.dropshipUnits), ...Object.keys(t.setup.exerciseUnits)]) if (!units.units.some((x) => x.id === u)) fail(`unknown ship ${u}`);
  // The Fleet Academy: one lesson for each of the spec's eight subjects, every ship it names known.
  const kinds = new Set<string>();
  for (const l of d.academy.lessons) {
    if (kinds.has(l.kind)) fail(`academy lesson ${l.kind} twice`);
    kinds.add(l.kind);
    for (const k of ['title', 'brief', 'wrong', 'right', 'tryText'] as const) if (!l[k]) fail(`academy lesson ${l.kind}: no ${k}`);
    const walk = (v: unknown, path: string): void => {
      if (!v || typeof v !== 'object') return;
      for (const [k, x] of Object.entries(v)) {
        if (/units$|^(enemy|raiders|picket|escort|fleet|cadet|detachment)$/.test(k) && x && typeof x === 'object')
          for (const u of Object.keys(x)) if (!units.units.some((y) => y.id === u)) fail(`academy lesson ${path}: unknown ship ${u}`);
        else walk(x, path);
      }
    };
    walk(l.params, l.kind);
  }
  for (const k of ACADEMY_KINDS) if (!kinds.has(k)) fail(`the Fleet Academy lacks the ${k} lesson`);
  // Sound: every cue the game plays, each voice audible and short, the master level in 0..1.
  const snd = d.sound;
  if (!(snd.volume >= 0 && snd.volume <= 1)) fail('sound.volume must be between 0 and 1');
  if (!(snd.attack > 0 && snd.attack < 0.1)) fail('sound.attack must be a few milliseconds');
  for (const c of SOUND_CUES) {
    const voices = snd.cues[c];
    if (!voices?.length) fail(`sound cue ${c} is missing`);
    for (const v of voices) {
      if (!['sine', 'square', 'sawtooth', 'triangle'].includes(v.wave)) fail(`sound cue ${c}: unknown wave ${v.wave}`);
      if (!(v.from >= 20 && v.from <= 20000 && v.to >= 20 && v.to <= 20000)) fail(`sound cue ${c}: pitch out of hearing`);
      if (!(v.dur > snd.attack && v.dur <= 2)) fail(`sound cue ${c}: length out of range`);
      if (!(v.gain > 0 && v.gain <= 0.25)) fail(`sound cue ${c}: gain out of range`);
    }
  }
  if (!snd.ambient.freqs.length || !(snd.ambient.gain >= 0 && snd.ambient.gain <= 0.1)) fail('sound.ambient is out of range');
  return d;
}

export const GAME_DATA: GameData = checkGameData(gameJson as unknown as GameData, UNITS_DATA);
