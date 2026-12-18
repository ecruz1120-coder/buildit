/**
 * Independent check of a generated map against the spec's generator rules and anchors.
 * Returns a list of human-readable violations; an empty list means the map passes.
 * It re-derives everything from the finished map and never trusts the generator's bookkeeping.
 */
import type { MapData, Yields } from '../data/types';
import { analyseTriangle, applyMatrixInverse, insideVolume, riftPlacementProblem } from './geometry';
import type { GameMap } from './mapTypes';
import { add, dist, polylineLength, sub, type Vec3 } from './vec';

const total = (y: Yields) => y.materials + y.energy + y.capital + y.research;

export function toLocal(map: GameMap, p: Vec3): Vec3 {
  return add(map.rift.pos, applyMatrixInverse(map.layout.matrix, sub(p, map.rift.pos)));
}

export function validateMap(map: GameMap, data: MapData): string[] {
  const g = data.generation;
  const r = g.rules;
  const out: string[] = [];
  const front = new Map(map.fronts.map((f) => [f.id, f]));
  const home = new Map(map.homeworlds.map((h) => [h.id, h]));
  const posOf = (id: string): Vec3 => front.get(id)?.pos ?? home.get(id as 'rajia')!.pos;
  const rajia = home.get('rajia')!.pos, helio = home.get('helio')!.pos, kundal = home.get('kundal')!.pos;

  // Fixed structure: same 35 names, 27 on three lanes of 9, 8 deep.
  if (map.fronts.length !== 35) out.push(`expected 35 fronts, got ${map.fronts.length}`);
  for (const sf of data.fronts) {
    const f = front.get(sf.id);
    if (!f) {
      out.push(`missing front ${sf.id}`);
      continue;
    }
    if (f.name !== sf.name) out.push(`${sf.id} renamed`);
    if (f.lane !== sf.lane) out.push(`${sf.id} changed lane`);
    if (f.key !== sf.key) out.push(`${sf.id} changed key flag`);
    if (sf.named && f.type !== sf.type) out.push(`named front ${sf.id} changed type`);
  }

  // Orthonormal layout transform (rotation, tilt up to the limit, optional mirror).
  const m = map.layout.matrix;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      const d = m[i] * m[j] + m[3 + i] * m[3 + j] + m[6 + i] * m[6 + j];
      if (Math.abs(d - (i === j ? 1 : 0)) > 1e-9) out.push('layout matrix not orthonormal');
    }
  if (map.layout.tiltDeg > g.layout.maxTiltDeg + 1e-9) out.push('layout tilted too far');

  // Everything inside the play volume.
  const everything: [string, Vec3][] = [
    ...map.fronts.map((f) => [f.id, f.pos] as [string, Vec3]),
    ...map.homeworlds.map((h) => [h.id, h.pos] as [string, Vec3]),
  ];
  for (const [id, p] of everything) {
    if (!insideVolume(toLocal(map, p), map.volume.center, map.volume.size)) out.push(`${id} outside play volume`);
  }

  // Spacing: fronts (and the three homeworlds) at least the minimum apart.
  for (let i = 0; i < everything.length; i++)
    for (let j = i + 1; j < everything.length; j++) {
      const d = dist(everything[i][1], everything[j][1]);
      if (d < r.minFrontSpacing) out.push(`${everything[i][0]}–${everything[j][0]} only ${d.toFixed(0)} ly apart`);
    }

  // Homeworld anchors.
  const hw: [string, Vec3][] = [['rajia', rajia], ['helio', helio], ['kundal', kundal]];
  for (let i = 0; i < 3; i++)
    for (let j = i + 1; j < 3; j++)
      if (dist(hw[i][1], hw[j][1]) < r.minHomeworldSeparation) out.push(`homeworlds ${hw[i][0]} and ${hw[j][0]} within ${r.minHomeworldSeparation} ly`);
  for (const sh of data.homeworlds) {
    const shift = dist(toLocal(map, home.get(sh.id)!.pos), sh.pos);
    if (shift > g.homeworldShiftMax + 1) out.push(`${sh.id} shifted ${shift.toFixed(0)} ly`);
  }
  const tri = analyseTriangle(rajia, helio, kundal, g.triangleRightAngleToleranceDeg, g.triangleIsoscelesTolerance);
  if (tri.flatness < 0.05) out.push('homeworlds do not form a triangle');
  const riftProblem = riftPlacementProblem(map.rift.pos, rajia, helio, kundal, g);
  if (riftProblem) out.push(riftProblem);

  // Lanes: order, spacing, length, midpoint fairness.
  for (const sl of data.lanes) {
    const lane = map.lanes.find((l) => l.id === sl.id);
    if (!lane) {
      out.push(`missing lane ${sl.id}`);
      continue;
    }
    if ([...lane.order].sort().join() !== [...sl.fronts].sort().join()) out.push(`lane ${sl.id} has the wrong fronts`);
    if (lane.order[0] !== sl.gateA || lane.order[8] !== sl.gateB) out.push(`lane ${sl.id} gates moved`);
    const k = lane.order.indexOf(sl.midKey) + 1;
    if (k < 4 || k > 6) out.push(`lane ${sl.id} midpoint key at slot ${k}, outside the middle third`);
    lane.order.forEach((id, i) => {
      if (front.get(id)?.laneSlot !== i + 1) out.push(`${id} slot mismatch`);
    });
    const chain = [sl.homeA, ...lane.order, sl.homeB].map(posOf);
    for (let i = 1; i < chain.length; i++) {
      const d = dist(chain[i - 1], chain[i]);
      if (d > r.maxLaneNeighbourSpacing) out.push(`lane ${sl.id} gap ${i} is ${d.toFixed(0)} ly`);
    }
    const L = polylineLength(chain);
    if (L < r.laneLengthMin || L > r.laneLengthMax) out.push(`lane ${sl.id} length ${L.toFixed(0)} ly out of range`);
    const a = polylineLength(chain.slice(0, k + 1));
    const b = polylineLength(chain.slice(k));
    if (Math.max(a, b) / Math.min(a, b) > 1 + r.midpointTravelTolerance + 1e-9)
      out.push(`lane ${sl.id} midpoint travel ${a.toFixed(0)} vs ${b.toFixed(0)} ly`);
    // Gates sit in their home territory.
    if (dist(posOf(sl.gateA), rajia) > map.homeRadius) out.push(`${sl.gateA} outside Rajian territory`);
    if (dist(posOf(sl.gateB), helio) > map.homeRadius) out.push(`${sl.gateB} outside Helian territory`);
  }

  // Character anchors.
  const core = map.fronts.find((f) => f.type === 'nebula_debris' && f.key && f.lane === 'rift');
  if (!core || dist(core.pos, map.rift.pos) > map.rift.radius) out.push('Void Rift Core is not inside the Rift');

  // Deep-space fronts: outside home territory, with a spur to their nearest lane front.
  for (const f of map.fronts.filter((x) => x.lane === null)) {
    if (dist(f.pos, rajia) <= map.homeRadius || dist(f.pos, helio) <= map.homeRadius) out.push(`${f.id} inside home territory`);
    if (!f.spurFrom) out.push(`${f.id} has no spur`);
    const spur = map.links.find((l) => l.kind === 'spur' && l.b === f.id);
    if (!spur || spur.travelFactor !== g.deep.spurTravelFactor) out.push(`${f.id} spur missing or wrong speed`);
    let best = Infinity, bestId = '';
    for (const lf of map.fronts) {
      if (lf.lane === null) continue;
      const d = dist(lf.pos, f.pos);
      if (d < best) {
        best = d;
        bestId = lf.id;
      }
    }
    if (f.spurFrom !== bestId) out.push(`${f.id} spur is not from its nearest lane front`);
  }

  // Home territory radius and start state.
  if (map.homeRadius < g.homeRadiusMin || map.homeRadius > g.homeRadiusMax) out.push('home radius out of range');
  const gates = new Set(data.lanes.flatMap((l) => [l.gateA, l.gateB]));
  for (const f of map.fronts) {
    if (gates.has(f.id) !== (f.owner === 'rajian' || f.owner === 'helian')) out.push(`${f.id} has the wrong starting owner`);
    if (f.worlds < g.worldsPerFront[0] || f.worlds > g.worldsPerFront[1]) out.push(`${f.id} world count out of range`);
  }

  // Rajian reach (designer decision): every front and both homeworlds linked by folds no longer
  // than the starting jump range.
  const foldNodes: [string, Vec3][] = everything.filter(([id]) => id !== 'kundal');
  const reached = new Set<string>(['rajia']);
  const queue: Vec3[] = [rajia];
  while (queue.length) {
    const here = queue.pop()!;
    for (const [id, p] of foldNodes)
      if (!reached.has(id) && dist(here, p) <= r.foldConnectedRange) {
        reached.add(id);
        queue.push(p);
      }
  }
  if (reached.size < foldNodes.length) {
    const missing = foldNodes.filter(([id]) => !reached.has(id)).map(([id]) => id);
    out.push(`out of fold reach at ${r.foldConnectedRange} ly: ${missing.join(', ')}`);
  }

  // Yield fairness within the radius of each homeworld.
  let ry = 0, hy = 0;
  for (const f of map.fronts) {
    if (dist(f.pos, rajia) <= r.homeYieldRadius) ry += total(f.yields);
    if (dist(f.pos, helio) <= r.homeYieldRadius) hy += total(f.yields);
  }
  if (Math.min(ry, hy) <= 0 || Math.max(ry, hy) / Math.min(ry, hy) > 1 + r.homeYieldTolerance + 1e-9)
    out.push(`home yields unbalanced: ${ry} vs ${hy}`);

  return out;
}
