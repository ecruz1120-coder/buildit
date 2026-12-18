/**
 * The 50-marker display (spec: Military, What the player sees).
 *
 * - Up to 50 units: one marker per ship.
 * - Above 50: units of one type merge into stacks. Warships share up to 30 markers and spacecraft
 *   up to 20, split among types by their numbers, with at least one marker per type present.
 * - A hand-made group keeps its own marker. Groups take markers from their category's budget after
 *   one marker is kept for each loose type; groups beyond that merge into the type stacks.
 * - A stack shows its count and is drawn larger as it grows.
 */
import type { BalanceData, UnitCategory } from '../data/types';

export interface MarkerInput {
  /** Loose units (not in a hand-made group) by type index. */
  loose: Map<number, number>;
  /** Hand-made groups: id and units by type. */
  groups: { id: number; units: Map<number, number> }[];
}

export interface Marker {
  type: number;
  count: number;
  /** Hand-made group id, or 0. */
  group: number;
  category: UnitCategory;
}

type CategoryOf = (type: number) => UnitCategory;

const sum = (m: Map<number, number>) => [...m.values()].reduce((a, b) => a + b, 0);

export function stackScale(count: number, cfg: BalanceData['markers']): number {
  return 1 + cfg.stackGrowth * Math.log10(Math.max(1, count));
}

export function fleetMarkers(input: MarkerInput, categoryOf: CategoryOf, cfg: BalanceData['markers']): Marker[] {
  const total = sum(input.loose) + input.groups.reduce((s, g) => s + sum(g.units), 0);
  const out: Marker[] = [];

  if (total <= cfg.oneToOneMax) {
    // 1 to 1: thirty ships show as thirty ships.
    const push = (units: Map<number, number>, group: number) => {
      for (const [type, n] of [...units].sort((a, b) => a[0] - b[0]))
        for (let i = 0; i < n; i++) out.push({ type, count: 1, group, category: categoryOf(type) });
    };
    for (const g of input.groups) push(g.units, g.id);
    push(input.loose, 0);
    return out;
  }

  for (const category of ['warship', 'spacecraft'] as UnitCategory[]) {
    const budget = category === 'warship' ? cfg.warshipMarkers : cfg.spacecraftMarkers;
    const loose = new Map([...input.loose].filter(([t, n]) => n > 0 && categoryOf(t) === category));
    const groups = input.groups.filter((g) => groupCategory(g.units, categoryOf) === category && sum(g.units) > 0);

    // Keep one marker for every loose type; the rest can go to groups, in order. Groups that do
    // not fit merge into the stacks, which may add a loose type, so settle in a loop.
    let kept = groups.slice();
    for (;;) {
      const merged = new Map(loose);
      for (const g of groups.slice(kept.length)) for (const [t, n] of g.units) merged.set(t, (merged.get(t) ?? 0) + n);
      const allowed = Math.max(0, budget - merged.size);
      if (kept.length <= allowed) {
        for (const g of kept) {
          const [type] = [...g.units].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
          out.push({ type, count: sum(g.units), group: g.id, category });
        }
        const stackBudget = budget - kept.length;
        for (const [type, k] of apportion(merged, stackBudget)) {
          const n = merged.get(type)!;
          for (let i = 0; i < k; i++) {
            const size = Math.floor(n / k) + (i < n % k ? 1 : 0);
            out.push({ type, count: size, group: 0, category });
          }
        }
        break;
      }
      kept = kept.slice(0, allowed);
    }
  }
  return out;
}

function groupCategory(units: Map<number, number>, categoryOf: CategoryOf): UnitCategory {
  for (const [t, n] of units) if (n > 0 && categoryOf(t) === 'warship') return 'warship';
  return 'spacecraft';
}

/**
 * Split `budget` markers among types by their numbers (largest remainder), at least one per type
 * present and never more markers than ships of a type.
 */
export function apportion(counts: Map<number, number>, budget: number): Map<number, number> {
  const types = [...counts].filter(([, n]) => n > 0).sort((a, b) => a[0] - b[0]);
  const total = types.reduce((s, [, n]) => s + n, 0);
  const out = new Map<number, number>();
  if (types.length === 0) return out;
  const markers = Math.max(types.length, Math.min(budget, total));
  const quota = new Map(types.map(([t, n]) => [t, (markers * n) / total]));
  for (const [t, n] of types) out.set(t, Math.min(n, Math.max(1, Math.floor(quota.get(t)!))));
  let used = [...out.values()].reduce((a, b) => a + b, 0);
  while (used < markers) {
    let best = -1, bestR = -Infinity;
    for (const [t, n] of types) {
      const r = quota.get(t)! - out.get(t)!;
      if (out.get(t)! < n && r > bestR) {
        bestR = r;
        best = t;
      }
    }
    if (best < 0) break;
    out.set(best, out.get(best)! + 1);
    used++;
  }
  while (used > markers) {
    let best = -1, bestR = Infinity;
    for (const [t] of types) {
      const r = quota.get(t)! - out.get(t)!;
      if (out.get(t)! > 1 && r < bestR) {
        bestR = r;
        best = t;
      }
    }
    if (best < 0) break;
    out.set(best, out.get(best)! - 1);
    used--;
  }
  return out;
}
