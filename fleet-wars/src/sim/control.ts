/**
 * Front claims. Designer: a side that owns 65% or more of a front claims it. Ownership is measured
 * over the front's holdings: its habitable worlds and station sites, the things the spec's
 * front-control rule counts. The share comes from data (map.json control.claimShare).
 */
import type { FrontOwner } from './mapTypes';

export type Holder = Exclude<FrontOwner, 'none'>;

/** Each holder's share of the front's holdings, 0..1. */
export function holdingShares(held: Partial<Record<Holder, number>>, total: number): Partial<Record<Holder, number>> {
  const out: Partial<Record<Holder, number>> = {};
  if (total <= 0) return out;
  for (const [k, n] of Object.entries(held) as [Holder, number][]) out[k] = Math.max(0, n) / total;
  return out;
}

/** The holder that claims the front, or null when nobody owns the claim share. */
export function claimant(held: Partial<Record<Holder, number>>, total: number, claimShare: number): Holder | null {
  const shares = holdingShares(held, total);
  for (const [k, s] of Object.entries(shares) as [Holder, number][]) if (s >= claimShare - 1e-9) return k;
  return null;
}

/** The front's holdings: habitable worlds plus station sites. */
export function holdingsOf(front: { worlds: number; stationSlots: number }): number {
  return front.worlds + front.stationSlots;
}
