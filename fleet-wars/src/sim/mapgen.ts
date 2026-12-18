/**
 * Procedural theater generator (spec: Home territory and procedural generation).
 *
 * Works in the skeleton's local frame (Void Rift at the origin, z up), then rotates, tilts and
 * sometimes mirrors the whole layout about the Rift. Every attempt draws from its own seeded
 * stream, so a seed always lands on the same attempt and the same map.
 */
import { buildClusters } from './clusters';
import type { FrontTypeId, LaneId, MapData, SkeletonLane, Yields } from '../data/types';
import { createRng, type Rng } from './rng';
import {
  analyseTriangle,
  applyMatrix,
  axisAngleMatrix,
  cubicWithLength,
  insideVolume,
  multiply,
  riftPlacementProblem,
  type ArcCurve,
} from './geometry';
import type { GameMap, HomeworldId, MapFront, MapHomeworld, MapLane, MapLink } from './mapTypes';
import { add, dist, lerp, norm, polylineLength, round, scale, sub, type Vec3 } from './vec';
import { validateMap } from './mapValidate';

export class GenerationError extends Error {}

interface Draft {
  homeRadius: number;
  homes: Record<HomeworldId, Vec3>;
  colonies: Record<'rajia' | 'helio', number>;
  /** Local positions of every front. */
  pos: Map<string, Vec3>;
  laneOrder: Map<LaneId, string[]>;
  midSlot: Map<LaneId, number>;
  types: Map<string, FrontTypeId>;
  worlds: Map<string, number>;
  stationSlots: Map<string, number>;
  spurFrom: Map<string, string>;
  yields: Map<string, Yields>;
}

/** Thrown inside an attempt when a rule cannot be met; the attempt is discarded. */
class Reroll extends Error {}

const reroll = (why: string): never => {
  throw new Reroll(why);
};

export interface GenerateOptions {
  /** Collect reasons for discarded attempts (debug and tests). */
  onReroll?: (attempt: number, reason: string) => void;
}

export function generateMap(seed: string, data: MapData, opts: GenerateOptions = {}): GameMap {
  const g = data.generation;
  for (let attempt = 0; attempt < g.maxAttempts; attempt++) {
    const rng = createRng(`${seed}#${attempt}`);
    try {
      const draft = draftAttempt(rng, data);
      const map = finalise(seed, attempt, draft, rng, data);
      const problems = validateMap(map, data);
      if (problems.length === 0) {
        // Star clusters come from their own stream, so they never change the theater layout.
        buildClusters(map, data);
        return map;
      }
      opts.onReroll?.(attempt, `validation: ${problems[0]}`);
    } catch (e) {
      if (e instanceof Reroll) opts.onReroll?.(attempt, e.message);
      else throw e;
    }
  }
  throw new GenerationError(`No valid map for seed "${seed}" in ${g.maxAttempts} attempts`);
}

function draftAttempt(rng: Rng, data: MapData): Draft {
  const g = data.generation;
  const rift = data.voidRift.pos;
  const sk = (id: string) => data.homeworlds.find((h) => h.id === id)!.pos;

  // Homeworlds: each shifted up to the limit from its skeleton position.
  const homes = {
    rajia: add(sk('rajia'), rng.inBall(g.homeworldShiftMax)),
    helio: add(sk('helio'), rng.inBall(g.homeworldShiftMax)),
    kundal: add(sk('kundal'), rng.inBall(g.homeworldShiftMax)),
  } as Record<HomeworldId, Vec3>;
  const homeList = [homes.rajia, homes.helio, homes.kundal];
  for (const h of homeList) {
    if (!insideVolume(h, g.playVolume.center, g.playVolume.size)) reroll('homeworld outside volume');
  }
  for (let i = 0; i < 3; i++)
    for (let j = i + 1; j < 3; j++)
      if (dist(homeList[i], homeList[j]) < g.rules.minHomeworldSeparation) reroll('homeworlds too close');
  if (riftPlacementProblem(rift, homes.rajia, homes.helio, homes.kundal, g)) reroll('Rift not between the homeworlds');

  const homeRadius = Math.round(rng.range(g.homeRadiusMin, g.homeRadiusMax));
  const colonies = {
    rajia: rng.int(g.homeColoniesMin, g.homeColoniesMax),
    helio: rng.int(g.homeColoniesMin, g.homeColoniesMax),
  };

  const draft: Draft = {
    homeRadius,
    homes,
    colonies,
    pos: new Map(),
    laneOrder: new Map(),
    midSlot: new Map(),
    types: new Map(),
    worlds: new Map(),
    stationSlots: new Map(),
    spurFrom: new Map(),
    yields: new Map(),
  };

  // "Lane lengths vary so the shortest lane differs from game to game": pick this playthrough's
  // shortest lane, draw it toward the low end of what its geometry allows, then draw the others longer.
  const shortest = rng.pick(data.lanes);
  const shortLength = drawLane(rng.fork(`lane:${shortest.id}`), shortest, draft, data, { low: true, minLength: 0 });
  for (const lane of data.lanes) {
    if (lane !== shortest) drawLane(rng.fork(`lane:${lane.id}`), lane, draft, data, { low: false, minLength: shortLength + g.shortestLaneMargin });
  }
  placeDeepFronts(rng.fork('deep'), draft, data);
  rollContents(rng.fork('contents'), draft, data);
  return draft;
}

/** Choose where a lane's midpoint key front sits, honouring the lane's character. */
function drawApex(rng: Rng, lane: SkeletonLane, draft: Draft, data: MapData): Vec3 {
  const g = data.generation;
  const skeleton = data.fronts.find((f) => f.id === lane.midKey)!.pos;
  const rift = data.voidRift;
  const A = draft.homes[lane.homeA], B = draft.homes[lane.homeB];
  const r = g.rules;
  for (let i = 0; i < 400; i++) {
    let apex: Vec3;
    if (lane.apexConstraint === 'insideRift') {
      apex = add(rift.pos, rng.inBall(g.riftApexShiftMax));
    } else {
      apex = add(skeleton, rng.inBall(lane.apexShiftMax));
    }
    if (lane.apexConstraint === 'aboveRiftBelowKundal') {
      if (apex[2] < rift.pos[2] + g.apexMinAboveRift) continue;
      if (apex[2] > draft.homes.kundal[2] - g.apexMinBelowKundal) continue;
    }
    if (!insideVolume(apex, g.playVolume.center, g.playVolume.size, g.frontShiftMax)) continue;
    // Cheap feasibility: both halves must fit in half the longest allowed lane, and the
    // straight-line approach to the key front can't be so lopsided that no fair curve exists.
    const ca = dist(A, apex), cb = dist(apex, B);
    if (2 * Math.max(ca, cb) * 1.03 > r.laneLengthMax * 0.97) continue;
    if (Math.max(ca, cb) / Math.min(ca, cb) > 1 + 3 * r.midpointTravelTolerance) continue;
    return apex;
  }
  return reroll(`no apex for ${lane.id}`);
}

function jitterDir(rng: Rng, dir: Vec3, amount: number): Vec3 {
  return norm(add(norm(dir), scale(rng.unitVector(), amount)));
}

interface LaneLengthGoal {
  /** Draw toward the short end of the lane's feasible range. */
  low: boolean;
  /** The lane must come out longer than this (ly). */
  minLength: number;
}

/** Draw one lane into the draft and return its homeworld-to-homeworld length. */
function drawLane(rng: Rng, lane: SkeletonLane, draft: Draft, data: MapData, goal: LaneLengthGoal): number {
  const g = data.generation;
  const r = g.rules;
  const A = draft.homes[lane.homeA];
  const B = draft.homes[lane.homeB];
  const R = draft.homeRadius;

  for (let tries = 0; tries < 30; tries++) {
    const apex = drawApex(rng, lane, draft, data);
    const [gMin, gMax] = g.gateDistanceOfHomeRadius;
    const dGateA = R * rng.range(gMin, gMax);
    const dGateB = R * rng.range(gMin, gMax);
    const chordA = dist(A, apex), chordB = dist(apex, B);
    const spacingSafe = r.maxLaneNeighbourSpacing * 0.9;
    const minSafe = r.minFrontSpacing * 1.35;
    // Half A holds the gate plus (k-1) gaps up to the key; half B holds (9-k) gaps after it.
    // Try the middle-third slots in random order and keep the first that can meet the length goal.
    let k = 0, lMin = 0, lMax = -1;
    for (const slot of rng.shuffle([...g.midKeySlots])) {
      const maxHalfA = dGateA + (slot - 1) * spacingSafe;
      const maxHalfB = dGateB + (9 - slot) * spacingSafe;
      const minHalfA = Math.max(chordA * 1.02, dGateA + (slot - 1) * minSafe);
      const minHalfB = Math.max(chordB * 1.02, dGateB + (9 - slot) * minSafe);
      lMin = Math.max(r.laneLengthMin * 1.04, 2 * Math.max(minHalfA, minHalfB), goal.minLength * 1.04);
      lMax = Math.min(r.laneLengthMax * 0.97, 2 * Math.min(maxHalfA, maxHalfB));
      if (lMin <= lMax) {
        k = slot;
        break;
      }
    }
    if (!k) continue;
    const L = goal.low ? rng.range(lMin, lMin + g.shortestLaneLowShare * (lMax - lMin)) : rng.range(lMin, lMax);
    const skew = rng.range(-g.midKeyArcTolerance, g.midKeyArcTolerance);
    const halfA = (L / 2) * (1 + skew);
    const halfB = L - halfA;

    // One shared tangent through the key front keeps the lane a smooth curve.
    const T = jitterDir(rng, sub(B, A), g.laneTangentJitter);
    // Leave each homeworld in a direction that keeps this lane's gate clear of the other lanes'.
    const departA = clearDeparture(rng, A, sub(apex, A), dGateA, draft, g.laneTangentJitter, r.minFrontSpacing);
    const arriveB = scale(clearDeparture(rng, B, sub(apex, B), dGateB, draft, g.laneTangentJitter, r.minFrontSpacing), -1);
    const curveA = cubicWithLength(A, apex, departA, T, halfA);
    const curveB = cubicWithLength(apex, B, T, arriveB, halfB);
    if (!curveA || !curveB) continue;

    const slots = placeSlots(rng, curveA, curveB, k, dGateA, dGateB, g.laneSlotJitter);
    // Order: gates fixed at the ends, the midpoint key at slot k, the rest shuffled.
    const middle = lane.fronts.filter((id) => id !== lane.gateA && id !== lane.gateB && id !== lane.midKey);
    rng.shuffle(middle);
    const order: string[] = [];
    let m = 0;
    for (let s = 1; s <= 9; s++) {
      if (s === 1) order.push(lane.gateA);
      else if (s === 9) order.push(lane.gateB);
      else if (s === k) order.push(lane.midKey);
      else order.push(middle[m++]);
    }

    const placed = new Map<string, Vec3>();
    let prev = A;
    order.forEach((id, i) => {
      // Each front is shifted up to the limit; a shift that breaks spacing is drawn again.
      let p = slots[i];
      for (let t = 0; t < 10; t++) {
        let q = add(slots[i], rng.inBall(g.frontShiftMax));
        if (i === 0 || i === 8) {
          // A gate stays inside its home territory.
          const home = i === 0 ? A : B;
          const off = sub(q, home);
          const d = Math.hypot(...off);
          const cap = R * g.gateMaxOfHomeRadius;
          if (d > cap) q = add(home, scale(off, cap / d));
        }
        const gap = dist(prev, q);
        const next = i === 8 ? B : slots[i + 1];
        const ahead = dist(q, next);
        if (gap <= r.maxLaneNeighbourSpacing && gap >= r.minFrontSpacing && ahead <= r.maxLaneNeighbourSpacing - g.frontShiftMax && clearOf(q, draft, r.minFrontSpacing)) {
          p = q;
          break;
        }
      }
      p = round(p);
      placed.set(id, p);
      prev = p;
    });

    // Quick local checks so one bad lane retries here instead of discarding the whole map.
    const poly = [A, ...order.map((id) => placed.get(id)!), B];
    let ok = true;
    for (let i = 1; i < poly.length && ok; i++) {
      const d = dist(poly[i - 1], poly[i]);
      if (d > r.maxLaneNeighbourSpacing || d < r.minFrontSpacing) ok = false;
    }
    const length = polylineLength(poly);
    if (length < r.laneLengthMin || length > r.laneLengthMax || length <= goal.minLength) ok = false;
    const toMidA = polylineLength(poly.slice(0, k + 1));
    const toMidB = polylineLength(poly.slice(k));
    if (Math.max(toMidA, toMidB) / Math.min(toMidA, toMidB) > 1 + r.midpointTravelTolerance) ok = false;
    for (const p of placed.values()) {
      if (!insideVolume(p, g.playVolume.center, g.playVolume.size)) ok = false;
      for (const [, q] of draft.pos) if (dist(p, q) < r.minFrontSpacing) ok = false;
      for (const h of Object.values(draft.homes)) if (dist(p, h) < r.minFrontSpacing) ok = false;
    }
    if (!ok) continue;

    for (const [id, p] of placed) draft.pos.set(id, p);
    draft.laneOrder.set(lane.id, order);
    draft.midSlot.set(lane.id, k);
    return length;
  }
  return reroll(`lane ${lane.id} could not be drawn`);
}

function clearOf(p: Vec3, draft: Draft, spacing: number): boolean {
  for (const q of draft.pos.values()) if (dist(p, q) < spacing) return false;
  for (const h of Object.values(draft.homes)) if (dist(p, h) < spacing) return false;
  return true;
}

/** A departure direction from a homeworld whose gate point lands clear of fronts already placed. */
function clearDeparture(rng: Rng, home: Vec3, toward: Vec3, dGate: number, draft: Draft, jitter: number, spacing: number): Vec3 {
  let dir = jitterDir(rng, toward, jitter);
  for (let t = 0; t < 24; t++) {
    const gate = add(home, scale(dir, dGate));
    let ok = true;
    for (const q of draft.pos.values()) if (dist(gate, q) < spacing * 1.6) ok = false;
    if (ok) return dir;
    dir = jitterDir(rng, toward, jitter * (1 + t / 8));
  }
  return dir;
}

/** Arc-length positions of the nine lane slots along the two half-curves. */
function placeSlots(rng: Rng, curveA: ArcCurve, curveB: ArcCurve, k: number, dGateA: number, dGateB: number, jitter: number): Vec3[] {
  const out: Vec3[] = [];
  // Half A: slot 1 (gate) .. slot k (key, at the end of curve A).
  const spanA = curveA.length - dGateA;
  const gapsA = k - 1;
  for (let s = 1; s < k; s++) {
    const base = dGateA + (spanA * (s - 1)) / gapsA;
    const j = s === 1 ? 0 : rng.range(-jitter, jitter) * (spanA / gapsA);
    out.push(curveA.at(base + j));
  }
  out.push(curveA.at(curveA.length));
  // Half B: slot k+1 .. slot 9 (gate, dGateB before the far homeworld).
  const spanB = curveB.length - dGateB;
  const gapsB = 9 - k;
  for (let s = k + 1; s <= 9; s++) {
    const i = s - k;
    const base = (spanB * i) / gapsB;
    const j = s === 9 ? 0 : rng.range(-jitter, jitter) * (spanB / gapsB);
    out.push(curveB.at(base + j));
  }
  return out;
}

function placeDeepFronts(rng: Rng, draft: Draft, data: MapData): void {
  const g = data.generation;
  const r = g.rules;
  const deep = data.fronts.filter((f) => f.lane === null);
  const laneIds = data.lanes.map((l) => l.id);
  const lanePoint = (lane: LaneId, u: number): Vec3 => {
    const order = draft.laneOrder.get(lane)!;
    const poly = order.map((id) => draft.pos.get(id)!);
    const f = u * (poly.length - 1);
    const i = Math.min(poly.length - 2, Math.floor(f));
    return lerp(poly[i], poly[i + 1], f - i);
  };
  const laneFrontIds = [...draft.laneOrder.values()].flat();

  for (const front of deep) {
    let placed: Vec3 | null = null;
    for (let t = 0; t < g.deep.candidateTries && !placed; t++) {
      const la = rng.pick(laneIds);
      let lb = rng.pick(laneIds);
      if (lb === la) lb = laneIds[(laneIds.indexOf(la) + 1) % laneIds.length];
      const p = add(
        lerp(lanePoint(la, rng.range(0.12, 0.88)), lanePoint(lb, rng.range(0.12, 0.88)), rng.range(0.25, 0.75)),
        rng.inBall(900),
      );
      if (!insideVolume(p, g.playVolume.center, g.playVolume.size, 150)) continue;
      const outside = g.deep.minDistanceFromHomeTerritory + draft.homeRadius;
      if (dist(p, draft.homes.rajia) < outside || dist(p, draft.homes.helio) < outside) continue;
      if (dist(p, draft.homes.kundal) < r.minFrontSpacing) continue;
      let tooClose = false;
      for (const q of draft.pos.values()) if (dist(p, q) < r.minFrontSpacing) tooClose = true;
      if (tooClose) continue;
      let nearest = '';
      let best = Infinity;
      for (const id of laneFrontIds) {
        const d = dist(p, draft.pos.get(id)!);
        if (d < best) {
          best = d;
          nearest = id;
        }
      }
      if (best > g.deep.maxSpurLength) continue;
      placed = round(p);
      draft.spurFrom.set(front.id, nearest);
    }
    if (!placed) reroll(`no room for ${front.id}`);
    draft.pos.set(front.id, placed!);
  }
}

const YIELD_KEYS: (keyof Yields)[] = ['materials', 'energy', 'capital', 'research'];
export const totalYield = (y: Yields): number => YIELD_KEYS.reduce((s, k) => s + y[k], 0);

function rollContents(rng: Rng, draft: Draft, data: MapData): void {
  const g = data.generation;
  for (const f of data.fronts) {
    const type = f.named ? f.type : rng.weighted(g.unnamedTypeWeights as Record<FrontTypeId, number>);
    draft.types.set(f.id, type);
    draft.worlds.set(f.id, rng.int(g.worldsPerFront[0], g.worldsPerFront[1]));
    const slots = rng.int(g.stationSlotsBase[0], g.stationSlotsBase[1]) + (type === 'shipyard_site' ? g.stationSlotsShipyardBonus : 0);
    draft.stationSlots.set(f.id, slots);
  }

  const y = g.yields;
  const anchors = data.anchorFronts.map((id) => draft.pos.get(id)!);
  const near = (p: Vec3) => anchors.some((a) => dist(a, p) <= y.anchorRadius);
  const homeR = g.rules.homeYieldRadius;
  const yieldRng = rng.fork('yields');

  for (let i = 0; i < y.rerollsBeforeFail; i++) {
    let rajia = 0, helio = 0;
    for (const f of data.fronts) {
      const p = draft.pos.get(f.id)!;
      const type = draft.types.get(f.id)!;
      const mult = y.typeMultipliers[type] ?? {};
      const roll = yieldRng.range(y.rollRange[0], y.rollRange[1]);
      const extra = (f.lane === null ? y.deepMultiplier : 1) * (near(p) ? y.anchorMultiplier : 1);
      const worlds = draft.worlds.get(f.id)!;
      const out = {} as Yields;
      for (const k of YIELD_KEYS) out[k] = Math.round(y.perWorld[k] * worlds * (mult[k] ?? 1) * roll * extra);
      draft.yields.set(f.id, out);
      const t = totalYield(out);
      if (dist(p, draft.homes.rajia) <= homeR) rajia += t;
      if (dist(p, draft.homes.helio) <= homeR) helio += t;
    }
    if (Math.min(rajia, helio) > 0 && Math.max(rajia, helio) / Math.min(rajia, helio) <= 1 + g.rules.homeYieldTolerance) return;
  }
  reroll('home yields unbalanced');
}

function finalise(seed: string, attempt: number, d: Draft, rng: Rng, data: MapData): GameMap {
  const g = data.generation;
  const lrng = rng.fork('layout');
  const heading = lrng.range(0, 2 * Math.PI);
  const tilt = (lrng.range(0, g.layout.maxTiltDeg) * Math.PI) / 180;
  const tiltAngle = lrng.range(0, 2 * Math.PI);
  const tiltAxis: Vec3 = [Math.cos(tiltAngle), Math.sin(tiltAngle), 0];
  const mirrored = lrng.chance(g.layout.mirrorChance);
  const mirror = mirrored ? [-1, 0, 0, 0, 1, 0, 0, 0, 1] : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const matrix = multiply(axisAngleMatrix(tiltAxis, tilt), multiply(axisAngleMatrix([0, 0, 1], heading), mirror));
  const rift = data.voidRift.pos;
  const toWorld = (p: Vec3): Vec3 => add(rift, applyMatrix(matrix, sub(p, rift)));

  const homeworlds: MapHomeworld[] = data.homeworlds.map((h) => ({
    id: h.id,
    name: h.name,
    system: h.system,
    faction: h.faction,
    pos: toWorld(round(d.homes[h.id])),
    colonies: h.id === 'kundal' ? 0 : d.colonies[h.id],
    hiddenUntilPhase: h.hiddenUntilPhase ?? null,
    systems: [], // filled by buildClusters once the map passes
  }));

  const slotOf = new Map<string, { lane: LaneId; slot: number }>();
  for (const [lane, order] of d.laneOrder) order.forEach((id, i) => slotOf.set(id, { lane, slot: i + 1 }));
  const gateOwner = new Map<string, 'rajian' | 'helian'>();
  for (const lane of data.lanes) {
    gateOwner.set(lane.gateA, 'rajian');
    gateOwner.set(lane.gateB, 'helian');
  }
  const orng = rng.fork('owners');
  const fronts: MapFront[] = data.fronts.map((f) => {
    const owner = gateOwner.get(f.id) ?? (orng.chance(g.astrovalentHeldShare) ? 'astrovalent' : 'none');
    return {
      id: f.id,
      name: f.name,
      type: d.types.get(f.id)!,
      lane: f.lane,
      laneSlot: slotOf.get(f.id)?.slot ?? null,
      key: f.key,
      named: f.named,
      pos: toWorld(d.pos.get(f.id)!),
      owner,
      control: gateOwner.has(f.id) ? 100 : 0,
      worlds: d.worlds.get(f.id)!,
      stationSlots: d.stationSlots.get(f.id)!,
      yields: d.yields.get(f.id)!,
      spurFrom: d.spurFrom.get(f.id) ?? null,
      systems: [], // filled by buildClusters once the map passes
      clusterRadius: 0,
      localLanes: [],
      entries: [],
    };
  });
  const posOf = (id: string): Vec3 =>
    fronts.find((f) => f.id === id)?.pos ?? homeworlds.find((h) => h.id === id)!.pos;

  const links: MapLink[] = [];
  const lanes: MapLane[] = data.lanes.map((lane) => {
    const order = d.laneOrder.get(lane.id)!;
    const chain = [lane.homeA, ...order, lane.homeB];
    for (let i = 1; i < chain.length; i++) {
      const home = i === 1 || i === chain.length - 1;
      links.push({
        a: chain[i - 1],
        b: chain[i],
        kind: home ? 'home' : 'lane',
        lane: lane.id,
        travelFactor: 1,
        length: dist(posOf(chain[i - 1]), posOf(chain[i])),
        path: [],
      });
    }
    const poly = chain.map(posOf);
    const k = d.midSlot.get(lane.id)!;
    return {
      id: lane.id,
      name: lane.name,
      character: lane.character,
      order,
      midKeySlot: k,
      length: polylineLength(poly),
      toMidpoint: { rajia: polylineLength(poly.slice(0, k + 1)), helio: polylineLength(poly.slice(k)) },
    };
  });
  for (const [id, from] of d.spurFrom) {
    links.push({ a: from, b: id, kind: 'spur', lane: null, travelFactor: g.deep.spurTravelFactor, length: dist(posOf(from), posOf(id)), path: [] });
  }

  const hp = (id: HomeworldId) => homeworlds.find((h) => h.id === id)!.pos;
  const tri = analyseTriangle(hp('rajia'), hp('helio'), hp('kundal'), g.triangleRightAngleToleranceDeg, g.triangleIsoscelesTolerance);
  const homeYield = { rajia: 0, helio: 0 };
  for (const f of fronts) {
    const t = totalYield(f.yields);
    if (dist(f.pos, hp('rajia')) <= g.rules.homeYieldRadius) homeYield.rajia += t;
    if (dist(f.pos, hp('helio')) <= g.rules.homeYieldRadius) homeYield.helio += t;
  }

  return {
    seed,
    attempt,
    homeRadius: d.homeRadius,
    rift: { pos: rift, radius: data.voidRift.radius },
    homeworlds,
    fronts,
    lanes,
    links,
    layout: {
      headingDeg: (heading * 180) / Math.PI,
      tiltDeg: (tilt * 180) / Math.PI,
      tiltAxis,
      mirrored,
      matrix,
    },
    volume: { center: g.playVolume.center, size: g.playVolume.size },
    triangle: { shape: tri.shape, isosceles: tri.isosceles, anglesDeg: tri.anglesDeg, sides: tri.sides },
    homeYield,
  };
}
