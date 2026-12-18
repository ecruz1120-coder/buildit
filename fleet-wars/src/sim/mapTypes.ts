import type { FactionId, FrontTypeId, LaneId, StarClass, SystemRole, Yields } from '../data/types';
import type { Vec3 } from './vec';

export type HomeworldId = 'rajia' | 'helio' | 'kundal';
export type FrontOwner = FactionId | 'astrovalent' | 'none';

/** One star system inside a front's cluster (or a homeworld's home system). */
export interface StarSystem {
  /** `${nodeId}.${index}` */
  id: string;
  name: string;
  star: StarClass;
  /** World position (ly). */
  pos: Vec3;
  /** The cluster's primary system, which carries the front's own name. */
  primary: boolean;
  role: SystemRole;
}

export interface MapFront {
  id: string;
  name: string;
  type: FrontTypeId;
  lane: LaneId | null;
  /** 1..9 position along the lane counted from the Rajian end; null for deep space. */
  laneSlot: number | null;
  key: boolean;
  named: boolean;
  /** World position (ly), z up, Void Rift at the origin. */
  pos: Vec3;
  owner: FrontOwner;
  /** 0..100 */
  control: number;
  /** Habitable worlds: the systems with role 'world'. */
  worlds: number;
  /** Orbital station slots: one station-site system each. */
  stationSlots: number;
  /** Projected yield per in-world year at Standard length. */
  yields: Yields;
  /** Deep-space fronts only: the lane front the Helian spur leaves from. */
  spurFrom: string | null;
  /** The cluster of star systems that makes up the front, centred on `pos`. */
  systems: StarSystem[];
  /** Farthest system from the cluster centre (ly). */
  clusterRadius: number;
  /** Local hyperlanes inside the cluster: pairs of system indices (Helian travel inside a front). */
  localLanes: [number, number][];
  /** Entry systems: where the cluster connects to the main lane (2 to 6). */
  entries: number[];
}

export interface MapHomeworld {
  id: HomeworldId;
  name: string;
  system: string;
  faction: FactionId | 'kundalian';
  pos: Vec3;
  /** Settled colony worlds inside home territory (Kundal: 0). */
  colonies: number;
  hiddenUntilPhase: number | null;
  /** The home system: a homeworld is a single node with one system. */
  systems: StarSystem[];
}

export interface MapLane {
  id: LaneId;
  name: string;
  character: string;
  /** Front ids by slot, Rajian end first. */
  order: string[];
  midKeySlot: number;
  /** Homeworld → fronts → homeworld polyline length (ly). */
  length: number;
  /** Path length from each homeworld to the lane's midpoint key front. */
  toMidpoint: { rajia: number; helio: number };
}

export type LinkKind = 'home' | 'lane' | 'spur';

export interface MapLink {
  a: string;
  b: string;
  kind: LinkKind;
  lane: LaneId | null;
  /** Helian travel-time multiplier on this link (spurs are slow). */
  travelFactor: number;
  length: number;
  /** The hyperlane's course from a to b (sim space): the line that is drawn and that Helian fleets fly. */
  path: Vec3[];
}

export interface Layout {
  headingDeg: number;
  tiltDeg: number;
  tiltAxis: Vec3;
  mirrored: boolean;
  /** Row-major 3x3 orthonormal matrix: world = M · local (about the Void Rift centre). */
  matrix: number[];
}

export type TriangleShape = 'acute' | 'obtuse' | 'right';

export interface GameMap {
  seed: string;
  /** Which attempt passed (0-based). Rerolls are deterministic for a seed. */
  attempt: number;
  homeRadius: number;
  rift: { pos: Vec3; radius: number };
  homeworlds: MapHomeworld[];
  fronts: MapFront[];
  lanes: MapLane[];
  links: MapLink[];
  layout: Layout;
  volume: { center: Vec3; size: Vec3 };
  triangle: { shape: TriangleShape; isosceles: boolean; anglesDeg: [number, number, number]; sides: [number, number, number] };
  homeYield: { rajia: number; helio: number };
}
