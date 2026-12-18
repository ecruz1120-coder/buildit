/**
 * Seeded, deterministic random number generator (sfc32 seeded by cyrb128).
 * Any string is a valid seed; the same string always gives the same stream.
 */
export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform float in [min, max). */
  range(min: number, max: number): number;
  /** Uniform integer in [min, max] inclusive. */
  int(min: number, max: number): number;
  /** True with probability p. */
  chance(p: number): boolean;
  pick<T>(items: readonly T[]): T;
  shuffle<T>(items: T[]): T[];
  /** Pick a key by weight. Keys with weight <= 0 are never picked. */
  weighted<K extends string>(weights: Record<K, number>): K;
  /** Uniform point inside a ball of the given radius. */
  inBall(radius: number): [number, number, number];
  /** Uniform unit vector. */
  unitVector(): [number, number, number];
  /** Derive an independent child stream. */
  fork(label: string): Rng;
  /** The generator's four words of state, for saves (milestone 11). */
  state(): [number, number, number, number];
  setState(s: readonly number[]): void;
}

function cyrb128(str: string): [number, number, number, number] {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4; h2 ^= h1; h3 ^= h1; h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

export function createRng(seed: string): Rng {
  let [a, b, c, d] = cyrb128(seed);
  const next = (): number => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  // Warm up so similar seeds diverge immediately.
  for (let i = 0; i < 15; i++) next();

  const rng: Rng = {
    next,
    state: () => [a >>> 0, b >>> 0, c >>> 0, d >>> 0],
    setState: (s) => {
      [a, b, c, d] = [s[0] >>> 0, s[1] >>> 0, s[2] >>> 0, s[3] >>> 0];
    },
    range: (min, max) => min + (max - min) * next(),
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    chance: (p) => next() < p,
    pick: (items) => items[Math.floor(next() * items.length)],
    shuffle: (items) => {
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
      }
      return items;
    },
    weighted: (weights) => {
      const keys = (Object.keys(weights) as (keyof typeof weights)[]).filter((k) => weights[k] > 0);
      const total = keys.reduce((s, k) => s + weights[k], 0);
      let r = next() * total;
      for (const k of keys) {
        r -= weights[k];
        if (r < 0) return k;
      }
      return keys[keys.length - 1];
    },
    unitVector: () => {
      const z = 2 * next() - 1;
      const t = 2 * Math.PI * next();
      const r = Math.sqrt(1 - z * z);
      return [r * Math.cos(t), r * Math.sin(t), z];
    },
    inBall: (radius) => {
      const [x, y, z] = rng.unitVector();
      const r = radius * Math.cbrt(next());
      return [x * r, y * r, z * r];
    },
    fork: (label) => createRng(`${a.toString(36)}.${b.toString(36)}.${c.toString(36)}.${d.toString(36)}|${label}`),
  };
  return rng;
}

/** A short human-friendly random seed, e.g. "KORVA-4821". */
export function randomSeedString(source: () => number = Math.random): string {
  const syll = ['KOR', 'VAL', 'NETH', 'RA', 'HEL', 'IO', 'VEX', 'DAL', 'SIR', 'TAN', 'MOR', 'ZEN', 'ARK', 'LUM', 'PHA', 'STEL'];
  const w = syll[Math.floor(source() * syll.length)] + syll[Math.floor(source() * syll.length)];
  return `${w}-${Math.floor(source() * 9000 + 1000)}`;
}
