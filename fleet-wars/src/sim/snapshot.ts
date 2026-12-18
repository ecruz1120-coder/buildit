/**
 * Saves (spec: Build plan → saves go to the browser's IndexedDB as a snapshot of the simulation;
 * milestone 11).
 *
 * A save is the state of the simulation's systems, taken as a graph:
 *  - The systems themselves (forces, economy, research…) are the roots. A load builds them afresh
 *    from the same seed, which installs every hook between them, then lays the saved fields over
 *    them, so every reference to a system (from the interface too) still holds.
 *  - The data files and the generated map are outside the save: a reference into them is written
 *    as a path and found again in the fresh copies. What play has changed on the map (front owners,
 *    control and the like) is saved as the plain fields that differ from a freshly generated map.
 *  - Everything else (fleets, battles, settlements, queues, Maps, Sets, typed arrays, random
 *    generators) is written out with its identity kept, so shared and circular references survive.
 * Functions are never saved: they are the hooks the fresh systems already carry.
 */
import type { Rng } from './rng';
import { createRng } from './rng';

export const SNAPSHOT_VERSION = 1;

type Enc = unknown;
export interface Snapshot {
  version: number;
  /** Each root's own fields, encoded. */
  roots: Record<string, Record<string, Enc>>;
  /** The plain fields of map objects that differ from the fresh map: path → field → value. */
  map: Record<string, Record<string, Enc>>;
}

/** Things outside the save: given a name, every object reachable from it gets a path. */
export type Externals = Record<string, unknown>;

/** Classes whose instances may sit inside the state, so a load gives them back their methods. */
export type ClassRegistry = Record<string, { prototype: object }>;

const isTyped = (o: unknown): o is ArrayBufferView & { constructor: { name: string }; slice(): unknown } => ArrayBuffer.isView(o) && !(o instanceof DataView);
const isRng = (o: object): o is Rng => typeof (o as Rng).setState === 'function' && typeof (o as Rng).next === 'function';

/** Every object reachable from the externals, by a stable path (data files and maps are built the same way each time). */
export function pathIndex(ext: Externals): { byObj: Map<object, string>; byPath: Map<string, object> } {
  const byObj = new Map<object, string>();
  const byPath = new Map<string, object>();
  const walk = (o: unknown, path: string) => {
    if (!o || typeof o !== 'object' || byObj.has(o)) return;
    byObj.set(o, path);
    byPath.set(path, o);
    if (isTyped(o)) return;
    if (o instanceof Map) {
      let i = 0;
      for (const v of o.values()) walk(v, `${path}~${i++}`);
      return;
    }
    if (o instanceof Set) return;
    for (const k of Object.keys(o)) walk((o as Record<string, unknown>)[k], `${path}.${k}`);
  };
  for (const [name, v] of Object.entries(ext)) walk(v, name);
  return { byObj, byPath };
}

const plain = (v: unknown) => v === null || ['string', 'number', 'boolean'].includes(typeof v);

/** Take a snapshot of the roots. `ext` must be built the same way at load; `freshMap` is the map as generated. */
export function takeSnapshot(roots: Record<string, object>, ext: Externals, mapName: string, freshMap: unknown, classes: ClassRegistry = {}): Snapshot {
  const { byObj } = pathIndex(ext);
  // Classes go by their registry key, not constructor.name: a minified build renames classes.
  const classKey = new Map<unknown, string>(Object.entries(classes).map(([k, C]) => [C, k]));
  const rootOf = new Map<object, string>();
  for (const [k, r] of Object.entries(roots)) rootOf.set(r, k);
  const memo = new Map<object, number>();
  let next = 1;

  const enc = (v: unknown): Enc => {
    if (v === undefined) return { $u: 1 };
    if (typeof v === 'number') return Number.isFinite(v) ? v : { $n: String(v) };
    if (typeof v === 'function') return { $f: 1 };
    if (typeof v === 'bigint' || typeof v === 'symbol') throw new Error(`cannot save a ${typeof v}`);
    if (v === null || typeof v !== 'object') return v;
    const ext = byObj.get(v);
    if (ext !== undefined) return { $x: ext };
    const root = rootOf.get(v);
    if (root !== undefined) return { $r: root };
    const seen = memo.get(v);
    if (seen !== undefined) return { $ref: seen };
    const id = next++;
    memo.set(v, id);
    if (Array.isArray(v)) return { $id: id, $a: v.map(enc) };
    if (v instanceof Map) return { $id: id, $m: [...v].map(([k, x]) => [enc(k), enc(x)]) };
    if (v instanceof Set) return { $id: id, $s: [...v].map(enc) };
    if (isTyped(v)) return { $id: id, $t: v.constructor.name, d: Array.from(v as unknown as ArrayLike<number>) };
    if (isRng(v)) return { $id: id, $rng: v.state() };
    const ctor = (v as object).constructor;
    const o: Record<string, Enc> = {};
    for (const k of Object.keys(v)) o[k] = enc((v as Record<string, unknown>)[k]);
    if (!ctor || ctor === Object) return { $id: id, $o: o };
    const key = classKey.get(ctor);
    if (!key) throw new Error(`cannot save a ${ctor.name}: its class is not registered`);
    return { $id: id, $c: key, $o: o };
  };

  const out: Snapshot = { version: SNAPSHOT_VERSION, roots: {}, map: {} };
  for (const [name, r] of Object.entries(roots)) {
    const fields: Record<string, Enc> = {};
    for (const k of Object.keys(r)) {
      const v = (r as Record<string, unknown>)[k];
      if (typeof v === 'function') continue;
      fields[k] = enc(v);
    }
    out.roots[name] = fields;
  }
  // The map: plain fields changed by play.
  const live = pathIndex({ [mapName]: ext[mapName] }).byPath;
  const fresh = pathIndex({ [mapName]: freshMap }).byPath;
  for (const [path, o] of live) {
    const f = fresh.get(path) as Record<string, unknown> | undefined;
    if (!f || Array.isArray(o) || o instanceof Map || o instanceof Set || isTyped(o)) continue;
    for (const k of Object.keys(o)) {
      const v = (o as Record<string, unknown>)[k];
      if (!plain(v) && v !== undefined) continue;
      if (Object.is(v, f[k])) continue;
      (out.map[path] ??= {})[k] = enc(v);
    }
  }
  return out;
}

/** Lay a snapshot over freshly built roots. */
export function restoreSnapshot(snap: Snapshot, roots: Record<string, object>, ext: Externals, mapName: string, classes: ClassRegistry): void {
  if (snap.version !== SNAPSHOT_VERSION) throw new Error(`This save is from another version of the game (${snap.version}).`);
  const { byPath } = pathIndex(ext);
  const memo = new Map<number, unknown>();
  const SKIP = Symbol('function');

  const dec = (e: Enc): unknown => {
    if (e === null || typeof e !== 'object') return e;
    const r = e as Record<string, unknown>;
    if ('$u' in r) return undefined;
    if ('$n' in r) return Number(r.$n);
    if ('$f' in r) return SKIP;
    if ('$x' in r) {
      const o = byPath.get(r.$x as string);
      if (!o) throw new Error(`save refers to ${r.$x}, which is not in this game's data`);
      return o;
    }
    if ('$r' in r) return roots[r.$r as string];
    if ('$ref' in r) {
      if (!memo.has(r.$ref as number)) throw new Error(`save refers ahead to object ${r.$ref}`);
      return memo.get(r.$ref as number);
    }
    const id = r.$id as number;
    if ('$a' in r) {
      const a: unknown[] = [];
      memo.set(id, a);
      for (const x of r.$a as Enc[]) a.push(dec(x));
      return a;
    }
    if ('$m' in r) {
      const m = new Map();
      memo.set(id, m);
      for (const [k, x] of r.$m as [Enc, Enc][]) m.set(dec(k), dec(x));
      return m;
    }
    if ('$s' in r) {
      const s = new Set();
      memo.set(id, s);
      for (const x of r.$s as Enc[]) s.add(dec(x));
      return s;
    }
    if ('$t' in r) {
      const C = (globalThis as unknown as Record<string, new (d: number[]) => unknown>)[r.$t as string];
      const t = new C(r.d as number[]);
      memo.set(id, t);
      return t;
    }
    if ('$rng' in r) {
      const g = createRng('restored');
      g.setState(r.$rng as number[]);
      memo.set(id, g);
      return g;
    }
    let o: Record<string, unknown>;
    if ('$c' in r) {
      const C = classes[r.$c as string];
      if (!C) throw new Error(`save holds a ${r.$c}, which this game does not know`);
      o = Object.create(C.prototype);
    } else o = {};
    memo.set(id, o);
    for (const [k, x] of Object.entries(r.$o as Record<string, Enc>)) {
      const v = dec(x);
      if (v !== SKIP) o[k] = v;
    }
    return o;
  };

  for (const [name, fields] of Object.entries(snap.roots)) {
    const root = roots[name] as Record<string, unknown> | undefined;
    if (!root) throw new Error(`save holds ${name}, which this game does not have`);
    for (const [k, e] of Object.entries(fields)) {
      const v = dec(e);
      if (v !== SKIP) root[k] = v;
    }
  }
  const live = pathIndex({ [mapName]: ext[mapName] }).byPath;
  for (const [path, fields] of Object.entries(snap.map)) {
    const o = live.get(path) as Record<string, unknown> | undefined;
    if (!o) continue;
    for (const [k, e] of Object.entries(fields)) o[k] = dec(e);
  }
}
