/**
 * The opening tutorial (spec: Tutorial and Fleet Academy → opening tutorial; milestone 11): a
 * guided first session in the pre-war years, which can be skipped.
 *
 * The steps are data (data/game.json). Each finishes when the game's own measures move: a measure
 * is a count (orders given, systems explored, nests cleared, buildings of a path…), and a step's
 * conditions say how far each must rise from where it stood when the step began. Measures from the
 * simulation are here; the interface adds its own (the camera, views opened). A step may set the
 * scene when it begins (a dropship for the landing, an exercise flight for the first skirmish).
 */
import type { BuildingPath, FactionId, TutorialData, TutorialStepDef } from '../data/types';
import { HOME_OF } from './fog';
import { ENEMY } from './forces';
import type { World } from './world';

export type Metrics = Record<string, () => number>;

export interface StepProgress {
  def: TutorialStepDef;
  conditions: { metric: string; have: number; need: number; met: boolean }[];
}

export class Tutorial {
  index = 0;
  /** Each measure's value when the current step began. */
  baseline: Record<string, number> = {};
  finished = false;
  skipped = false;
  /** Steps finished by doing them (not by Next). */
  readonly done = new Set<string>();
  /** A step has begun: the interface sets the scene. */
  onStep: (step: TutorialStepDef, index: number) => void = () => {};

  constructor(
    readonly data: TutorialData,
    readonly metrics: Metrics,
  ) {}

  get step(): TutorialStepDef | null {
    return this.finished ? null : (this.data.steps[this.index] ?? null);
  }

  start(): void {
    this.begin();
  }

  private value(m: string): number {
    const f = this.metrics[m];
    if (!f) throw new Error(`tutorial measure ${m} is not wired`);
    return f();
  }

  private begin(): void {
    const s = this.step;
    if (!s) return;
    this.baseline = {};
    for (const c of s.done) this.baseline[c.metric] = this.value(c.metric);
    this.onStep(s, this.index);
  }

  progress(): StepProgress | null {
    const s = this.step;
    if (!s) return null;
    return {
      def: s,
      conditions: s.done.map((c) => {
        const now = this.value(c.metric);
        const have = c.atLeast !== undefined ? now : now - (this.baseline[c.metric] ?? now);
        const need = c.atLeast ?? c.gain ?? 1;
        return { metric: c.metric, have, need, met: have >= need };
      }),
    };
  }

  /** Move on when every condition of the step is met. Returns true when it moved. */
  check(): boolean {
    const p = this.progress();
    if (!p || !p.conditions.every((c) => c.met)) return false;
    this.done.add(p.def.id);
    this.next();
    return true;
  }

  /** On to the next step, done or not. */
  next(): void {
    if (this.finished) return;
    this.index++;
    if (this.index >= this.data.steps.length) {
      this.finished = true;
      return;
    }
    this.begin();
  }

  skip(): void {
    this.skipped = true;
    this.finished = true;
  }
}

/** The simulation's measures, for the player's side. */
export function simMetrics(w: World, side: FactionId): Metrics {
  const f = w.forces;
  const pathCount = (path: BuildingPath) => () => {
    const defs = w.economy.data.buildings;
    const isPath = (id: string) => defs.find((b) => b.id === id)?.path === path;
    let n = 0;
    for (const s of w.economy.of(side)) n += s.buildings.filter(isPath).length + s.construction.filter((q) => isPath(q.id)).length;
    return n;
  };
  const counters = tutorialCounters(w, side);
  return {
    orders: () => counters.orders,
    explored: () => f.explored[side].size,
    nestsCleared: () => w.frontier.finished.filter((b) => b.target.kind === 'nest' && b.attacker.side === side && b.outcome?.winner === 'attacker').length,
    landings: () => w.frontier.finished.filter((b) => b.attacker.side === side).length + w.frontier.battles.filter((b) => b.attacker.side === side).length,
    settlements: () => w.economy.of(side).length,
    buildDevelopment: pathCount('development'),
    buildMilitary: pathCount('military'),
    buildExpansion: pathCount('expansion'),
    researched: () => w.research.sides[side].done.size,
    fleetsFormed: () => counters.formed,
    doctrine: () => counters.doctrine,
    autoToggles: () => counters.auto,
    skirmishes: () => {
      for (const { battle: b } of f.finished) if ([...b.fleets.values()].some((x) => x.side === side)) counters.battles.add(b.id);
      return counters.battles.size;
    },
    repairs: () => counters.repairs,
  };
}

/**
 * Counts that the simulation does not keep: orders, fleets formed, doctrine and auto changes,
 * repairs. Kept on the world's own objects through their hooks, for the player's side only.
 */
function tutorialCounters(w: World, side: FactionId): { orders: number; formed: number; doctrine: number; auto: number; repairs: number; battles: Set<number> } {
  const c = { orders: 0, formed: 0, doctrine: 0, auto: 0, repairs: 0, battles: new Set<number>() };
  const f = w.forces;
  const issue = f.issue.bind(f);
  f.issue = (fleet, order, queue) => {
    const r = issue(fleet, order, queue);
    if (r.ok && fleet.side === side) c.orders++;
    return r;
  };
  const onMerge = f.onMerge;
  f.onMerge = (into, from) => {
    onMerge(into, from);
    if (into.side === side) c.formed++;
  };
  const onDetach = f.onDetach;
  f.onDetach = (from, made) => {
    onDetach(from, made);
    if (made.side === side) c.formed++;
  };
  const a = w.autonomy;
  const setDoctrine = a.setDoctrine.bind(a);
  a.setDoctrine = (fleet, d) => {
    setDoctrine(fleet, d);
    if (fleet.side === side) c.doctrine++;
  };
  const takeOver = a.takeOver.bind(a);
  a.takeOver = (fleet) => {
    const was = a.plan(fleet).auto;
    const r = takeOver(fleet);
    if (fleet.side === side && was && !a.plan(fleet).auto) c.auto++;
    return r;
  };
  const handBack = a.handBack.bind(a);
  a.handBack = (fleet) => {
    const was = a.plan(fleet).auto;
    handBack(fleet);
    if (fleet.side === side && !was && a.plan(fleet).auto) c.auto++;
  };
  const repair = w.research.repair.bind(w.research);
  w.research.repair = (fleet) => {
    const r = repair(fleet);
    if (r.ok && fleet.side === side) c.repairs++;
    return r;
  };
  return c;
}

/** Scene-setting for the tutorial's steps. */
export function tutorialSetup(w: World, side: FactionId, action: string, data: TutorialData): string | null {
  const home = { node: HOME_OF[side], sys: 0 };
  if (action === 'dropship') {
    const det = w.forces.createFleet(side, data.setup.dropshipFleet, home);
    for (const [id, n] of Object.entries(data.setup.dropshipUnits)) w.forces.addUnits(det, w.forces.types.idx(id), n);
    return `${det.name} is at ${w.forces.nodeName(home.node)}: embark scouts and infiltrators from the world panel.`;
  }
  if (action === 'exercise') {
    // A held front near home, away from the player's fleets.
    const held = w.map.fronts.filter((x) => x.owner === side);
    const hpos = w.forces.placePos(home);
    const front = held.sort((a, b) => Math.hypot(a.pos[0] - hpos[0], a.pos[1] - hpos[1], a.pos[2] - hpos[2]) - Math.hypot(b.pos[0] - hpos[0], b.pos[1] - hpos[1], b.pos[2] - hpos[2]))[0];
    const at = front ? { node: front.id, sys: Math.max(0, front.systems.findIndex((s) => s.primary)) } : home;
    const ex = w.forces.createFleet(ENEMY[side], data.setup.exerciseFleet, at);
    ex.exercise = true;
    w.forces.exercises.add(ex.id);
    for (const [id, n] of Object.entries(data.setup.exerciseUnits)) w.forces.addUnits(ex, w.forces.types.idx(id), n);
    w.forces.setStance(ex, 'defensive');
    w.forces.surveyed[side].add(at.node);
    return `${ex.name} wait at ${w.forces.placeName(at)}. Attack them.`;
  }
  return null;
}
