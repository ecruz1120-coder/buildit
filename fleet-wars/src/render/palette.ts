import { Color } from 'three';
import type { LaneId } from '../data/types';
import type { FrontOwner } from '../sim/mapTypes';

/** Faction and map colours. Rajian: disciplined gold. Helian: blue energy. */
export const PALETTE = {
  rajian: new Color('#ffb648'),
  helian: new Color('#46c8ff'),
  astrovalent: new Color('#ff5470'),
  none: new Color('#c9d3e6'),
  unknownOwner: new Color('#9aa6bd'),
  kundal: new Color('#e9f5d0'),
  plane: new Color('#3d5a86'),
  dropLine: new Color('#6f88b8'),
  spur: new Color('#93a3c4'),
};

export const LANE_COLORS: Record<LaneId, Color> = {
  vetra: new Color('#b08cff'),
  rift: new Color('#ff6fae'),
  hollow: new Color('#6fe3cf'),
};

export const ownerColor = (o: FrontOwner): Color => PALETTE[o];

export const CSS = {
  rajian: '#ffb648',
  helian: '#46c8ff',
  astrovalent: '#ff5470',
  none: '#c9d3e6',
};
