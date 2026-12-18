import { describe, expect, it } from 'vitest';
import { createRng } from '../src/sim/rng';

describe('seeded random generator', () => {
  it('gives the same stream for the same seed', () => {
    const a = createRng('VALOR-2248'), b = createRng('VALOR-2248');
    for (let i = 0; i < 1000; i++) expect(a.next()).toBe(b.next());
  });
  it('gives different streams for different seeds', () => {
    const a = createRng('seed-1'), b = createRng('seed-2');
    const same = Array.from({ length: 50 }, () => a.next() === b.next()).filter(Boolean).length;
    expect(same).toBeLessThan(2);
  });
  it('stays in range', () => {
    const r = createRng('range');
    for (let i = 0; i < 10000; i++) {
      const x = r.next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      const n = r.int(2, 5);
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThanOrEqual(5);
      const [bx, by, bz] = r.inBall(400);
      expect(Math.hypot(bx, by, bz)).toBeLessThanOrEqual(400 + 1e-9);
    }
  });
  it('never picks a zero-weight key', () => {
    const r = createRng('weights');
    for (let i = 0; i < 2000; i++) expect(r.weighted({ a: 1, b: 0, c: 3 })).not.toBe('b');
  });
  it('forks are deterministic and independent of later parent draws', () => {
    const a = createRng('fork'), b = createRng('fork');
    const fa = a.fork('x');
    b.next();
    const fb = createRng('fork').fork('x');
    expect(fa.next()).toBe(fb.next());
  });
});
