/**
 * Formations and drawn plays (spec: Fleet doctrines and automation; milestone 8).
 *
 * Everything here is in formation space: x points at the enemy, y to the right, in battle units.
 * A formation gives each squad a slot; a drawn play is a list of legs, each a turn (degrees, right
 * positive) and a distance in kilometres, flown from the squad's position. The battle turns both
 * to face the enemy when the fleet deploys.
 */
import type { DoctrineData, FormationKind, UnitCategory } from '../data/types';
import { add, norm, scale, type Vec3 } from './vec';

export interface SlotSquad {
  /** Slot key: `g<id>` for a hand-made group, `t<type>` for a loose stack. */
  key: string;
  category: UnitCategory;
  /** Heavier hulls stand at the point of a wedge and the heart of a sphere. */
  weight: number;
}

export interface PlayLeg {
  /** Degrees to turn before the leg: 0 straight on, negative left, positive right. */
  turn: number;
  km: number;
}

type Cfg = DoctrineData['formations'];

/** One slot per distinct key, by preset shape. */
export function presetSlots(kind: FormationKind, squads: SlotSquad[], cfg: Cfg): Map<string, Vec3> {
  const keys = new Map<string, SlotSquad>();
  for (const q of squads) {
    const k = keys.get(q.key);
    if (!k || q.weight > k.weight) keys.set(q.key, q);
  }
  const all = [...keys.values()].sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key));
  const war = all.filter((q) => q.category === 'warship');
  const craft = all.filter((q) => q.category !== 'warship');
  const out = new Map<string, Vec3>();
  const s = cfg.spacingBU;
  /** A rank across the front at depth x, centred. */
  const rank = (list: SlotSquad[], x: number) => list.forEach((q, i) => out.set(q.key, [x, (i - (list.length - 1) / 2) * s, 0]));
  switch (kind) {
    case 'line':
      rank(war, 0);
      rank(craft, war.length ? -cfg.rankGapBU : 0);
      break;
    case 'wedge':
      // The heaviest hull is the point; the rest fall back in pairs, left and right.
      all.forEach((q, i) => {
        const row = Math.ceil(i / 2);
        const sideSign = i === 0 ? 0 : i % 2 ? -1 : 1;
        out.set(q.key, [-row * cfg.rankGapBU * 0.6, sideSign * row * s, 0]);
      });
      break;
    case 'screen': {
      // Strike craft and the light escorts ride ahead of the heavy hulls.
      const light = (q: SlotSquad) => q.category !== 'warship' || q.weight <= lightWeight(war);
      const front = all.filter(light);
      const back = all.filter((q) => !light(q));
      rank(front, back.length ? cfg.screenAheadBU : 0);
      rank(back, 0);
      break;
    }
    case 'sphere': {
      // The heaviest hulls at the heart, everything else on a shell around them.
      const core = war.length ? war.slice(0, Math.max(1, Math.ceil(war.length / 3))) : all.slice(0, 1);
      const shell = all.filter((q) => !core.includes(q));
      core.forEach((q, i) => out.set(q.key, [0, (i - (core.length - 1) / 2) * s * 0.6, 0]));
      shell.forEach((q, i) => {
        // A Fibonacci shell: even spacing on the sphere's surface.
        const n = shell.length;
        const zz = n === 1 ? 0 : 1 - (2 * (i + 0.5)) / n;
        const r = Math.sqrt(1 - zz * zz);
        const a = i * Math.PI * (3 - Math.sqrt(5));
        out.set(q.key, [Math.cos(a) * r * cfg.sphereRadiusBU, Math.sin(a) * r * cfg.sphereRadiusBU, zz * cfg.sphereRadiusBU]);
      });
      break;
    }
  }
  return out;
}

/** Corvettes and frigates count as light escorts in a screen: the lighter half of the warships present. */
function lightWeight(war: SlotSquad[]): number {
  if (war.length < 2) return -Infinity;
  const w = war.map((q) => q.weight).sort((a, b) => a - b);
  return w[Math.floor((w.length - 1) / 2)];
}

/**
 * A slot for every squad: the preset (or the player's own position for that key), with squads that
 * share a key (one type split over several markers) spread across the front beside it.
 */
export function squadSlots(kind: FormationKind, squads: SlotSquad[], custom: Map<string, Vec3>, cfg: Cfg): Vec3[] {
  const preset = presetSlots(kind, squads, cfg);
  const seen = new Map<string, number>();
  return squads.map((q) => {
    const base = custom.get(q.key) ?? preset.get(q.key) ?? [0, 0, 0];
    const k = seen.get(q.key) ?? 0;
    seen.set(q.key, k + 1);
    if (k === 0) return base.slice() as Vec3;
    const step = Math.ceil(k / 2) * cfg.spacingBU * 0.5 * (k % 2 ? 1 : -1);
    return [base[0] - cfg.spacingBU * 0.3, base[1] + step, base[2]];
  });
}

/** Formation space → battle space: x along `facing`, y to its right, z up. */
export function toBattle(anchor: Vec3, facing: Vec3, slot: Vec3): Vec3 {
  const f = norm([facing[0], facing[1], 0]);
  const fx = Number.isFinite(f[0]) ? f[0] : 1;
  const fy = Number.isFinite(f[1]) ? f[1] : 0;
  const right: Vec3 = [fy, -fx, 0];
  return add(add(add(anchor, scale([fx, fy, 0], slot[0])), scale(right, slot[1])), [0, 0, slot[2]]);
}

/** Turn a heading in the battle plane: positive degrees turn right (clockwise seen from above). */
export function turn(heading: Vec3, degrees: number): Vec3 {
  const a = (-degrees * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  return [heading[0] * c - heading[1] * s, heading[0] * s + heading[1] * c, 0];
}

/** The waypoints of a drawn play, flown from `start` with the fleet facing `facing`. */
export function playPoints(start: Vec3, facing: Vec3, legs: PlayLeg[], kmPerBU: number): Vec3[] {
  let h = norm([facing[0], facing[1], 0]);
  if (!Number.isFinite(h[0])) h = [1, 0, 0];
  let p = start.slice() as Vec3;
  const out: Vec3[] = [];
  for (const leg of legs) {
    h = turn(h, leg.turn);
    p = add(p, scale(h, leg.km / kmPerBU));
    out.push(p);
  }
  return out;
}

/** Legs from points the player drew in formation space, starting at `from` heading straight at the enemy (+x). */
export function legsFromPoints(from: Vec3, points: Vec3[], kmPerBU: number): PlayLeg[] {
  let h: Vec3 = [1, 0, 0];
  let p = from;
  const out: PlayLeg[] = [];
  for (const q of points) {
    const d: Vec3 = [q[0] - p[0], q[1] - p[1], 0];
    const len = Math.hypot(d[0], d[1]);
    if (len < 1e-6) continue;
    const dir: Vec3 = [d[0] / len, d[1] / len, 0];
    // Formation y points right, so the signed angle from h to dir is already a right turn.
    const ang = Math.atan2(h[0] * dir[1] - h[1] * dir[0], h[0] * dir[0] + h[1] * dir[1]);
    out.push({ turn: Math.round((ang * 180) / Math.PI), km: Math.round((len * kmPerBU) / 1000) * 1000 });
    h = dir;
    p = q;
  }
  return out;
}

/** The same play drawn in formation space (the designer's view), starting at a slot. */
export function formationPoints(start: Vec3, legs: PlayLeg[], kmPerBU: number): Vec3[] {
  // Formation space is battle space facing +x with y mirrored (y points right).
  const pts = playPoints([start[0], -start[1], start[2]], [1, 0, 0], legs, kmPerBU);
  return pts.map((p) => [p[0], -p[1], p[2]] as Vec3);
}
