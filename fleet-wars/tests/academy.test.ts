import { describe, expect, it } from 'vitest';
import { ACADEMY_KINDS, GAME_DATA } from '../src/data/load';
import { lessons, playLesson } from '../src/sim/academy';

const ALL = lessons(GAME_DATA.academy.lessons);
const SEED = GAME_DATA.academy.seed;

describe('Fleet Academy (milestone 11)', () => {
  it('has one lesson for each of the eight subjects the spec names', () => {
    expect(ACADEMY_KINDS.length).toBe(8);
    expect(ALL.map((l) => l.def.kind).sort()).toEqual([...ACADEMY_KINDS].sort());
  });

  it('teaches only what the game does: no lesson promises a hidden bonus', () => {
    for (const l of ALL) {
      const text = [l.def.title, l.def.brief, l.def.wrong, l.def.right, l.def.tryText].join(' ');
      expect(text).not.toMatch(/\b(bonus|secret|hidden|cheat|exploit)\b/i);
    }
  });

  for (const l of ALL) {
    it(`${l.def.kind}: the wrong plan fails and the right one works, by the game's own rules`, () => {
      const wrong = playLesson(l, 'wrong', SEED);
      const right = playLesson(l, 'right', SEED);
      expect(wrong.success, wrong.lines.join(' | ')).toBe(false);
      expect(right.success, right.lines.join(' | ')).toBe(true);
      expect(wrong.lines.length).toBeGreaterThan(0);
      expect(right.lines.length).toBeGreaterThan(0);
    }, 60000);
  }

  it('is deterministic: the same lesson and plan always end the same way', () => {
    const l = ALL.find((x) => x.def.kind === 'counters')!;
    expect(playLesson(l, 'right', SEED)).toEqual(playLesson(l, 'right', SEED));
  });

  it('counters: both plans spend the same budget', () => {
    const l = ALL.find((x) => x.def.kind === 'counters')!;
    const a = playLesson(l, 'wrong', SEED).lines[0];
    const b = playLesson(l, 'right', SEED).lines[0];
    expect(a).toMatch(/same budget/);
    expect(b).toMatch(/same budget/);
  });

  it('retreat: the commander dies above the 60% loss line and lives below it', () => {
    const l = ALL.find((x) => x.def.kind === 'retreat')!;
    expect(playLesson(l, 'wrong', SEED).lines.join(' ')).toMatch(/commander dies/i);
    expect(playLesson(l, 'right', SEED).lines.join(' ')).toMatch(/lives to command again/);
  });

  it('distance: three years on station, morale falls far from base and holds near it', () => {
    const l = ALL.find((x) => x.def.kind === 'distance')!;
    const morale = (lines: string[]) => lines.join(' ').match(/(\d+)% → (\d+)%/)!.slice(1).map(Number);
    const [w0, w1] = morale(playLesson(l, 'wrong', SEED).lines);
    const [r0, r1] = morale(playLesson(l, 'right', SEED).lines);
    expect(w1).toBeLessThan(w0);
    expect(r1).toBeGreaterThanOrEqual(r0);
    expect(GAME_DATA.academy.lessons.find((x) => x.kind === 'distance')!.params.years).toBe(3);
  });
});
