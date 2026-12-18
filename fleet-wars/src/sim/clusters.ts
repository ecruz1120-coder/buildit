/**
 * Star clusters (designer: each front is a tight cluster of dozens of star systems, 100 to 500 ly
 * across, explored and conquered system by system).
 *
 * Built after the theater map passes validation, from a stream of its own, so clusters never
 * change where the fronts are. Each cluster grows outward from its primary system as connected
 * filaments inside a squashed, randomly oriented ellipsoid, is centred on the front's position
 * and scaled to the drawn diameter, then shrunk if needed so neighbouring clusters never touch.
 */
import type { MapData, StarClass } from '../data/types';
import type { GameMap, MapFront, StarSystem } from './mapTypes';
import { createRng, type Rng } from './rng';
import { add, cross, dist, dot, norm, scale, sub, type Vec3 } from './vec';

export function buildClusters(map: GameMap, data: MapData): void {
  const c = data.clusters;
  const root = createRng(`${map.seed}|clusters`);
  const used = new Set<string>(map.fronts.map((f) => f.name));
  const nodes: { id: string; pos: Vec3 }[] = [
    ...map.fronts.map((f) => ({ id: f.id, pos: f.pos })),
    ...map.homeworlds.map((h) => ({ id: h.id, pos: h.pos })),
  ];

  for (const h of map.homeworlds) {
    h.systems = [{ id: `${h.id}.0`, name: h.system, star: 'G', pos: h.pos, primary: true }];
  }

  for (const f of map.fronts) {
    const rng = root.fork(f.id);
    // Room this cluster may use: half the gap to each neighbouring front, all of the gap to a
    // homeworld (a single point), less the clearance.
    let room = Infinity;
    for (const n of nodes) {
      if (n.id === f.id) continue;
      const d = dist(n.pos, f.pos);
      const isFront = map.fronts.some((x) => x.id === n.id);
      room = Math.min(room, (isFront ? d / 2 : d) - c.clearanceLy / 2);
    }
    const diameter = rng.range(c.diameterLy[0], c.diameterLy[1]);
    const count = rng.int(c.systemsPerFront[0], c.systemsPerFront[1]);
    const offsets = growCluster(rng, diameter, count, data);

    // Centre on the front, scale to the drawn diameter, shrink to fit the room.
    const centre = scale(offsets.reduce((s, o) => add(s, o), [0, 0, 0] as Vec3), 1 / offsets.length);
    let pts = offsets.map((o) => sub(o, centre));
    const extent = maxPairDistance(pts);
    pts = pts.map((p) => scale(p, diameter / extent));
    const reach = Math.max(...pts.map((p) => Math.hypot(...p)));
    if (reach > room) pts = pts.map((p) => scale(p, room / reach));

    const classes = rng.fork('stars');
    const names = rng.fork('names');
    f.systems = pts.map((p, i) => ({
      id: `${f.id}.${i}`,
      name: i === 0 ? f.name : systemName(names, used, data),
      star: classes.weighted(Object.fromEntries(Object.entries(c.starClasses).map(([k, v]) => [k, v.weight])) as Record<StarClass, number>),
      pos: add(f.pos, roundTenth(p)),
      primary: i === 0,
    }));
    f.clusterRadius = Math.max(...f.systems.map((s) => dist(s.pos, f.pos)));
  }

  // Hyperlane termini: each link arrives at the system nearest the far end.
  const systemsOf = (id: string): StarSystem[] =>
    map.fronts.find((f) => f.id === id)?.systems ?? map.homeworlds.find((h) => h.id === id)!.systems;
  const posOf = (id: string): Vec3 => map.fronts.find((f) => f.id === id)?.pos ?? map.homeworlds.find((h) => h.id === id)!.pos;
  for (const link of map.links) {
    link.aSystem = nearestSystem(systemsOf(link.a), posOf(link.b));
    link.bSystem = nearestSystem(systemsOf(link.b), posOf(link.a));
  }
}

function growCluster(rng: Rng, diameter: number, count: number, data: MapData): Vec3[] {
  const c = data.clusters;
  // A random orientation and a squashed ellipsoid.
  const ax = norm(rng.unitVector() as Vec3);
  let ay = norm(cross(ax, Math.abs(ax[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  const turn = rng.range(0, Math.PI * 2);
  const az0 = cross(ax, ay);
  ay = add(scale(ay, Math.cos(turn)), scale(az0, Math.sin(turn)));
  const az = cross(ax, ay);
  const r = diameter / 2;
  const semi: Vec3 = [r, r * rng.range(c.flattening[0], c.flattening[1]), r * rng.range(c.flattening[0], c.flattening[1])];
  const inside = (p: Vec3) =>
    (dot(p, ax) / semi[0]) ** 2 + (dot(p, ay) / semi[1]) ** 2 + (dot(p, az) / semi[2]) ** 2 <= 1;

  // Spacing from the ellipsoid's own volume, so squashed clusters still fit their count.
  const volumeDiameter = 2 * Math.cbrt(semi[0] * semi[1] * semi[2]);
  let minSep = (c.minSpacingFactor * volumeDiameter) / Math.cbrt(count);
  const pts: Vec3[] = [[0, 0, 0]];
  let tries = 0;
  while (pts.length < count) {
    if (++tries > 300) {
      minSep *= 0.9; // crowded: relax spacing rather than fail
      tries = 0;
    }
    const core = rng.chance(c.coreBias);
    const parent = pts[rng.int(0, core ? Math.max(0, Math.floor((pts.length - 1) / 2)) : pts.length - 1)];
    const p = add(parent, scale(rng.unitVector() as Vec3, rng.range(minSep, minSep * c.linkFactor)));
    if (!inside(p)) continue;
    if (pts.some((q) => dist(p, q) < minSep)) continue;
    pts.push(p);
  }
  return pts;
}

function systemName(rng: Rng, used: Set<string>, data: MapData): string {
  const n = data.clusters.names;
  for (let i = 0; i < 40; i++) {
    const name = rng.pick(n.first) + rng.pick(n.middle) + rng.pick(n.last);
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
  // Every syllable pairing taken: fall back to a numbered name.
  for (let k = 2; ; k++) {
    const name = `${rng.pick(n.first)}${rng.pick(n.last)} ${toRoman(k)}`;
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
}

function toRoman(n: number): string {
  const table: [number, string][] = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let out = '';
  for (const [v, s] of table) while (n >= v) { out += s; n -= v; }
  return out;
}

function maxPairDistance(pts: Vec3[]): number {
  let m = 0;
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) m = Math.max(m, dist(pts[i], pts[j]));
  return m || 1;
}

const roundTenth = (p: Vec3): Vec3 => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10, Math.round(p[2] * 10) / 10];

export function nearestSystem(systems: StarSystem[], toward: Vec3): number {
  let best = 0, bestD = Infinity;
  systems.forEach((s, i) => {
    const d = dist(s.pos, toward);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** Cluster rules, for tests and debugging. Returns the problems found. */
export function validateClusters(map: GameMap, data: MapData): string[] {
  const c = data.clusters;
  const out: string[] = [];
  const tol = 1;
  for (const f of map.fronts) {
    const n = f.systems.length;
    if (n < c.systemsPerFront[0] || n > c.systemsPerFront[1]) out.push(`${f.id} has ${n} systems`);
    const across = maxPairDistance(f.systems.map((s) => s.pos));
    if (across < c.diameterLy[0] - tol || across > c.diameterLy[1] + tol) out.push(`${f.id} is ${across.toFixed(0)} ly across`);
    if (new Set(f.systems.map((s) => s.name)).size !== n) out.push(`${f.id} repeats a system name`);
    if (f.systems.filter((s) => s.primary).length !== 1 || f.systems[0].name !== f.name) out.push(`${f.id} primary system wrong`);
  }
  const all: (MapFront | { id: string; pos: Vec3; clusterRadius: number })[] = [
    ...map.fronts,
    ...map.homeworlds.map((h) => ({ id: h.id, pos: h.pos, clusterRadius: 0 })),
  ];
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      const gap = dist(all[i].pos, all[j].pos) - all[i].clusterRadius - all[j].clusterRadius;
      if (gap < c.clearanceLy - tol) out.push(`${all[i].id} and ${all[j].id} clusters only ${gap.toFixed(0)} ly apart`);
    }
  return out;
}
