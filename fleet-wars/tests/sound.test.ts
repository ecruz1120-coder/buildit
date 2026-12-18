import { describe, expect, it } from 'vitest';
import { GAME_DATA, SOUND_CUES } from '../src/data/load';
import { cueLength, voicePlan } from '../src/ui/sound';

const S = GAME_DATA.sound;

describe('sound (milestone 11)', () => {
  it('has every cue the game plays', () => {
    for (const c of SOUND_CUES) expect(S.cues[c].length).toBeGreaterThan(0);
  });

  it('master volume scales each voice: level = gain × volume', () => {
    const v = S.cues.battle[0];
    expect(voicePlan(v, S, 10).level).toBeCloseTo(v.gain * S.volume);
    expect(S.volume).toBe(0.6);
  });

  it('a voice starts after its delay, peaks one attack later and ends after its length', () => {
    const v = S.cues.order[1];
    const p = voicePlan(v, S, 5);
    expect(p.start).toBeCloseTo(5 + (v.delay ?? 0));
    expect(p.peak).toBeCloseTo(p.start + S.attack);
    expect(p.end).toBeCloseTo(p.start + v.dur);
    expect(p.peak).toBeLessThan(p.end);
  });

  it('cues are short: a UI click under a tenth of a second, the battle alarm under a second and a half', () => {
    expect(cueLength(S.cues.click)).toBeLessThan(0.1);
    expect(cueLength(S.cues.battle)).toBeLessThan(1.5);
    for (const c of SOUND_CUES) expect(cueLength(S.cues[c])).toBeLessThanOrEqual(2);
  });

  it('the ambient bed is quiet: under a tenth of full level, and sweeps over tens of seconds', () => {
    expect(S.ambient.gain).toBeLessThan(0.1);
    expect(S.ambient.sweepSeconds).toBeGreaterThanOrEqual(10);
  });
});
