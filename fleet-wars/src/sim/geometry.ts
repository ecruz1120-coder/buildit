import type { TriangleShape } from './mapTypes';
import type { GenerationConfig } from '../data/types';
import { add, cross, dist, dot, len, norm, scale, sub, type Vec3 } from './vec';

export const applyMatrix = (m: number[], v: Vec3): Vec3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];

/** Inverse of an orthonormal matrix (rotation, optionally with a reflection) is its transpose. */
export const applyMatrixInverse = (m: number[], v: Vec3): Vec3 => [
  m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
  m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
  m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
];

export const multiply = (a: number[], b: number[]): number[] => {
  const r = new Array<number>(9).fill(0);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
};

export function axisAngleMatrix(axis: Vec3, angle: number): number[] {
  const [x, y, z] = norm(axis);
  const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  return [
    t * x * x + c, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c,
  ];
}

/** Is a world point inside the play volume (an axis-aligned box in the local frame)? */
export function insideVolume(local: Vec3, center: Vec3, size: Vec3, margin = 0): boolean {
  for (let i = 0; i < 3; i++) {
    if (Math.abs(local[i] - center[i]) > size[i] / 2 - margin) return false;
  }
  return true;
}

export interface TriangleInfo {
  sides: [number, number, number];
  anglesDeg: [number, number, number];
  shape: TriangleShape;
  isosceles: boolean;
  /** Smallest triangle height relative to its longest side: near 0 means degenerate (not a triangle). */
  flatness: number;
}

/** Classify a triangle by its corner angles (A, B, C are the corners; side i is opposite corner i). */
export function analyseTriangle(A: Vec3, B: Vec3, C: Vec3, rightTolDeg: number, isoTol: number): TriangleInfo {
  const a = dist(B, C), b = dist(A, C), c = dist(A, B);
  const angle = (opp: number, s1: number, s2: number) =>
    (Math.acos(Math.min(1, Math.max(-1, (s1 * s1 + s2 * s2 - opp * opp) / (2 * s1 * s2)))) * 180) / Math.PI;
  const angles: [number, number, number] = [angle(a, b, c), angle(b, a, c), angle(c, a, b)];
  const maxAngle = Math.max(...angles);
  const shape: TriangleShape =
    Math.abs(maxAngle - 90) <= rightTolDeg ? 'right' : maxAngle > 90 ? 'obtuse' : 'acute';
  const sides: [number, number, number] = [a, b, c];
  const sorted = [...sides].sort((x, y) => x - y);
  const isosceles = (sorted[1] - sorted[0]) / sorted[1] <= isoTol || (sorted[2] - sorted[1]) / sorted[2] <= isoTol;
  const area2 = len(cross(sub(B, A), sub(C, A)));
  const flatness = area2 / (sorted[2] * sorted[2]);
  return { sides, anglesDeg: angles, shape, isosceles, flatness };
}

export interface ContainmentInfo {
  /** Barycentric weights of P projected onto the triangle's plane. All > 0 means inside. */
  bary: [number, number, number];
  /** Distance from P to the triangle's plane. */
  offPlane: number;
}

export function pointInTriangle(P: Vec3, A: Vec3, B: Vec3, C: Vec3): ContainmentInfo {
  const n = norm(cross(sub(B, A), sub(C, A)));
  const offPlane = dot(sub(P, A), n);
  const Q = sub(P, scale(n, offPlane));
  const v0 = sub(B, A), v1 = sub(C, A), v2 = sub(Q, A);
  const d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1), d20 = dot(v2, v0), d21 = dot(v2, v1);
  const denom = d00 * d11 - d01 * d01;
  const v = (d11 * d20 - d01 * d21) / denom;
  const w = (d00 * d21 - d01 * d20) / denom;
  return { bary: [1 - v - w, v, w], offPlane: Math.abs(offPlane) };
}

export function centroid(points: Vec3[]): Vec3 {
  let c: Vec3 = [0, 0, 0];
  for (const p of points) c = add(c, p);
  return scale(c, 1 / points.length);
}

/** Cubic Bezier sampled into an arc-length table. */
export class ArcCurve {
  readonly points: Vec3[] = [];
  readonly cumulative: number[] = [];
  constructor(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, samples = 96) {
    let total = 0;
    for (let i = 0; i <= samples; i++) {
      const t = i / samples, u = 1 - t;
      const p: Vec3 = [0, 1, 2].map(
        (k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k],
      ) as Vec3;
      if (i > 0) total += dist(this.points[i - 1], p);
      this.points.push(p);
      this.cumulative.push(total);
    }
  }
  get length(): number {
    return this.cumulative[this.cumulative.length - 1];
  }
  /** Point at a given arc length from the start. */
  at(s: number): Vec3 {
    const c = this.cumulative;
    if (s <= 0) return this.points[0];
    if (s >= this.length) return this.points[this.points.length - 1];
    let lo = 0, hi = c.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (c[mid] < s) lo = mid;
      else hi = mid;
    }
    const t = (s - c[lo]) / (c[hi] - c[lo]);
    const a = this.points[lo], b = this.points[hi];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
}

/**
 * Build a cubic from `start` to `end` leaving along `startDir` and arriving along `endDir`,
 * with handle length scaled so the curve's arc length matches `target`. Returns null when the
 * target cannot be reached.
 */
export function cubicWithLength(start: Vec3, end: Vec3, startDir: Vec3, endDir: Vec3, target: number): ArcCurve | null {
  const chord = dist(start, end);
  const build = (s: number) =>
    new ArcCurve(start, add(start, scale(startDir, s * chord)), sub(end, scale(endDir, s * chord)), end);
  if (target < chord) return null;
  let lo = 0, hi = 2.6;
  let best = build(hi);
  if (best.length < target) return null;
  for (let i = 0; i < 22; i++) {
    const mid = (lo + hi) / 2;
    const c = build(mid);
    if (c.length < target) lo = mid;
    else {
      hi = mid;
      best = c;
    }
  }
  return best;
}

/** The spec's "Void Rift roughly in the middle of the three homeworlds". Returns a problem or null. */
export function riftPlacementProblem(
  rift: Vec3,
  A: Vec3,
  B: Vec3,
  C: Vec3,
  g: Pick<GenerationConfig, 'riftBarycentricMin' | 'riftMaxOffPlane' | 'riftCentroidRatioMax'>,
): string | null {
  const c = pointInTriangle(rift, A, B, C);
  if (c.bary.some((b) => b < g.riftBarycentricMin)) return 'Void Rift is not between the homeworlds';
  if (c.offPlane > g.riftMaxOffPlane) return 'Void Rift too far off the homeworld plane';
  const mid = centroid([A, B, C]);
  const nearestHome = Math.min(dist(A, mid), dist(B, mid), dist(C, mid));
  if (dist(rift, mid) > g.riftCentroidRatioMax * nearestHome) return 'Void Rift is not near the middle of the homeworlds';
  return null;
}
