/**
 * Hyperlane geometry, shared by the simulation and the renderer so that Helian fleets fly on the
 * very line that is drawn. A lane is a centripetal Catmull-Rom curve through its chain of fronts
 * (homeworld, nine fronts, homeworld); spurs to deep space are straight. Each cluster joins the
 * main lane at its entry systems, by a short connection onto the nearest point of the lane.
 */
import { add, dist, lerp, scale, sub, type Vec3 } from './vec';

/** Points per chain segment when a lane curve is sampled. */
export const LANE_SAMPLES = 28;
export const SPUR_SAMPLES = 12;

/** Centripetal Catmull-Rom (alpha 0.5) through `pts`, sampled `samples` times per segment. Ends are extrapolated. */
export function catmullRom(pts: Vec3[], samples: number): Vec3[][] {
  const n = pts.length;
  const out: Vec3[][] = [];
  for (let i = 0; i < n - 1; i++) {
    const p1 = pts[i], p2 = pts[i + 1];
    const p0 = i > 0 ? pts[i - 1] : sub(scale(p1, 2), p2);
    const p3 = i + 2 < n ? pts[i + 2] : sub(scale(p2, 2), p1);
    let dt0 = Math.pow(dist(p0, p1), 0.5), dt1 = Math.pow(dist(p1, p2), 0.5), dt2 = Math.pow(dist(p2, p3), 0.5);
    if (dt1 < 1e-4) dt1 = 1;
    if (dt0 < 1e-4) dt0 = dt1;
    if (dt2 < 1e-4) dt2 = dt1;
    // Non-uniform tangents, scaled to the unit parameter of the middle segment.
    const t1 = scale(add(sub(scale(sub(p1, p0), 1 / dt0), scale(sub(p2, p0), 1 / (dt0 + dt1))), scale(sub(p2, p1), 1 / dt1)), dt1);
    const t2 = scale(add(sub(scale(sub(p2, p1), 1 / dt1), scale(sub(p3, p1), 1 / (dt1 + dt2))), scale(sub(p3, p2), 1 / dt2)), dt1);
    const seg: Vec3[] = [];
    for (let s = 0; s <= samples; s++) {
      const t = s / samples, t2_ = t * t, t3 = t2_ * t;
      const h00 = 2 * t3 - 3 * t2_ + 1, h10 = t3 - 2 * t2_ + t, h01 = -2 * t3 + 3 * t2_, h11 = t3 - t2_;
      seg.push(add(add(scale(p1, h00), scale(t1, h10)), add(scale(p2, h01), scale(t2, h11))));
    }
    out.push(seg);
  }
  return out;
}

export function straight(a: Vec3, b: Vec3, samples: number): Vec3[] {
  return Array.from({ length: samples + 1 }, (_, s) => lerp(a, b, s / samples));
}

/** A point on a polyline: its segment, the fraction along it and the distance from the start. */
export interface PathPoint {
  seg: number;
  t: number;
  along: number;
  point: Vec3;
  /** Distance from the query point. */
  off: number;
}

/** Nearest point of a polyline to `p`. */
export function nearestOnPath(path: Vec3[], p: Vec3): PathPoint {
  let best: PathPoint = { seg: 0, t: 0, along: 0, point: path[0], off: dist(path[0], p) };
  let along = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const ab = sub(b, a);
    const l2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
    const l = Math.sqrt(l2);
    let t = l2 > 0 ? ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const q = lerp(a, b, t);
    const d = dist(q, p);
    if (d < best.off) best = { seg: i, t, along: along + t * l, point: q, off: d };
    along += l;
  }
  return best;
}

/** The stretch of a polyline between two of its points, in travel order. */
export function subPath(path: Vec3[], from: PathPoint, to: PathPoint): Vec3[] {
  if (from.along <= to.along) {
    const pts: Vec3[] = [from.point];
    for (let i = from.seg + 1; i <= to.seg; i++) pts.push(path[i]);
    pts.push(to.point);
    return pts;
  }
  const pts: Vec3[] = [from.point];
  for (let i = from.seg; i > to.seg; i--) pts.push(path[i]);
  pts.push(to.point);
  return pts;
}

/** Cumulative lengths of a polyline, starting at 0. */
export function cumulative(path: Vec3[]): number[] {
  const c = [0];
  for (let i = 1; i < path.length; i++) c.push(c[i - 1] + dist(path[i - 1], path[i]));
  return c;
}

/** The point a fraction `u` of the way along a polyline (by length). */
export function pointAlong(path: Vec3[], cum: number[], u: number): Vec3 {
  const total = cum[cum.length - 1];
  if (total <= 0) return path[0];
  const d = Math.max(0, Math.min(1, u)) * total;
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const span = cum[i] - cum[i - 1];
  return lerp(path[i - 1], path[i], span > 0 ? (d - cum[i - 1]) / span : 0);
}
