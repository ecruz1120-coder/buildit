import { describe, expect, it } from 'vitest';
import { CALENDAR_DATA, GAME_DATA, TUTORIAL_METRICS } from '../src/data/load';
import type { TutorialData } from '../src/data/types';
import { emptyProfile } from '../src/sim/profile';
import { simMetrics, Tutorial, tutorialSetup } from '../src/sim/tutorial';
import { createWorld, stepSystems } from '../src/sim/world';

const T = GAME_DATA.tutorial;
const STD = CALENDAR_DATA.lengths.find((l) => l.id === 'standard')!;
const make = () => createWorld({ seed: 'front-a', faction: 'rajian', length: STD, difficulty: 'medium', profile: emptyProfile() });

describe('opening tutorial (spec: Tutorial and Fleet Academy)', () => {
  it('covers the spec\'s eight parts in order, with known measures', () => {
    const parts = T.steps.map((s) => s.part);
    expect([...new Set(parts)]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (let i = 1; i < parts.length; i++) expect(parts[i]).toBeGreaterThanOrEqual(parts[i - 1]);
    for (const s of T.steps) for (const c of s.done) expect(TUTORIAL_METRICS).toContain(c.metric);
    const sim = Object.keys(simMetrics(make(), 'rajian'));
    for (const m of sim) expect(TUTORIAL_METRICS).toContain(m);
  });

  it('a step finishes when its measures rise from where they stood, then the next begins', () => {
    let a = 5, b = 0;
    const data: TutorialData = { steps: [
      { id: 'one', part: 1, title: '', text: '', done: [{ metric: 'a', gain: 2 }] },
      { id: 'two', part: 2, title: '', text: '', done: [{ metric: 'a', gain: 1 }, { metric: 'b', atLeast: 3 }], setup: ['x'] },
    ], setup: T.setup };
    const t = new Tutorial(data, { a: () => a, b: () => b });
    const began: string[] = [];
    t.onStep = (s) => began.push(s.id);
    t.start();
    expect(began).toEqual(['one']);
    a = 6;
    expect(t.check()).toBe(false);
    a = 7;
    expect(t.check()).toBe(true);
    expect(t.step?.id).toBe('two');
    expect(began).toEqual(['one', 'two']);
    a = 8;
    expect(t.check()).toBe(false);
    expect(t.progress()!.conditions.map((c) => c.met)).toEqual([true, false]);
    b = 3;
    expect(t.check()).toBe(true);
    expect(t.finished).toBe(true);
    expect([...t.done]).toEqual(['one', 'two']);
  });

  it('Next passes a step and Skip ends the tutorial', () => {
    const t = new Tutorial(T, { ...simMetrics(make(), 'rajian'), camera: () => 0, selectFleet: () => 0, speedChanges: () => 0, systemViews: () => 0, researchViews: () => 0 });
    t.start();
    t.next();
    expect(t.index).toBe(1);
    expect(t.done.size).toBe(0);
    t.skip();
    expect(t.finished && t.skipped).toBe(true);
    expect(t.step).toBeNull();
  });

  it('measures the player\'s orders, fleets formed, doctrine, auto and repairs, not the enemy\'s', () => {
    const w = make();
    const m = simMetrics(w, 'rajian');
    const mine = w.forces.fleets.find((f) => f.side === 'rajian' && f.name === '1st Fleet')!;
    const theirs = w.forces.fleets.find((f) => f.side === 'helian')!;
    for (const f of w.map.fronts) w.forces.surveyed.rajian.add(f.id), w.forces.fog.rajian.set(f.id, 'visible');
    for (const f of w.map.fronts) w.forces.surveyed.helian.add(f.id), w.forces.fog.helian.set(f.id, 'visible');
    const to = w.map.fronts.find((f) => f.owner === 'rajian')!;
    w.forces.issue(mine, { kind: 'move', target: { node: to.id, sys: 0 } });
    const theirTo = w.map.fronts.find((f) => f.owner === 'helian')!;
    expect(w.forces.issue(theirs, { kind: 'move', target: { node: theirTo.id, sys: 0 } }).ok).toBe(true);
    expect(m.orders()).toBe(1);
    w.autonomy.setDoctrine(mine, 'aggressive');
    w.autonomy.setDoctrine(theirs, 'aggressive');
    expect(m.doctrine()).toBe(1);
    w.autonomy.takeOver(mine);
    w.autonomy.handBack(mine);
    w.autonomy.takeOver(theirs);
    expect(m.autoToggles()).toBe(2);
    const p = { node: 'rajia', sys: 0 };
    const a = w.forces.createFleet('rajian', 'A', p), b = w.forces.createFleet('rajian', 'B', p);
    w.forces.addUnits(a, w.forces.types.idx('fighter'), 2);
    w.forces.addUnits(b, w.forces.types.idx('fighter'), 2);
    w.forces.merge(a, b);
    expect(m.fleetsFormed()).toBe(1);
    expect(m.repairs()).toBe(0);
  });

  it('counts buildings of each path, queued or built', () => {
    const w = make();
    const m = simMetrics(w, 'rajian');
    const home = w.economy.of('rajian').find((s) => s.prime)!;
    const before = m.buildDevelopment();
    const dev = w.economy.data.buildings.find((b) => b.path === 'development')!;
    home.construction.push({ kind: 'building', id: dev.id, count: 1, built: 0, progress: 0, paid: { materials: 0, capital: 0, energy: 0 } } as never);
    expect(m.buildDevelopment()).toBe(before + 1);
  });

  it(`the landing step lends a dropship (${T.setup.dropshipFleet})`, () => {
    const w = make();
    tutorialSetup(w, 'rajian', 'dropship', T);
    const f = w.forces.fleets.find((x) => x.name === T.setup.dropshipFleet)!;
    expect(f.side).toBe('rajian');
    expect(f.counts[w.forces.types.idx('dropship')]).toBe(T.setup.dropshipUnits.dropship);
  });

  it('the exercise flight is the enemy\'s, but no AI commands it and it is not first contact', () => {
    const w = make();
    tutorialSetup(w, 'rajian', 'exercise', T);
    const ex = w.forces.fleets.find((x) => x.name === T.setup.exerciseFleet)!;
    expect(ex.side).toBe('helian');
    expect(ex.exercise).toBe(true);
    expect(w.ai.combatFleets().some((f) => f.id === ex.id)).toBe(false);
    for (let t = 2; t <= 200; t += 2) stepSystems(w, t);
    expect(w.campaign.met).toBe(false);
    expect(w.ai.roles.has(ex.id)).toBe(false);
  });
});
