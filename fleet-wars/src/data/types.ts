import type { Vec3 } from '../sim/vec';

export type FactionId = 'rajian' | 'helian';
export type LaneId = 'vetra' | 'rift' | 'hollow';
export type FrontTypeId =
  | 'fortress'
  | 'listening_post'
  | 'shipyard_site'
  | 'resource_field'
  | 'nebula'
  | 'debris_field'
  | 'nebula_debris';
export type YieldKey = 'materials' | 'energy' | 'capital' | 'research';
export type Yields = Record<YieldKey, number>;

export interface SkeletonFront {
  id: string;
  name: string;
  type: FrontTypeId;
  lane: LaneId | null;
  key: boolean;
  /** Named places keep their type; numbered working names draw a new one each playthrough. */
  named: boolean;
  pos: Vec3;
}

export interface SkeletonHomeworld {
  id: 'rajia' | 'helio' | 'kundal';
  name: string;
  system: string;
  faction: FactionId | 'kundalian';
  pos: Vec3;
  hiddenUntilPhase?: number;
}

export interface SkeletonLane {
  id: LaneId;
  name: string;
  character: string;
  homeA: 'rajia';
  homeB: 'helio';
  skeletonLength: number;
  fronts: string[];
  gateA: string;
  midKey: string;
  gateB: string;
  apexShiftMax: number;
  apexConstraint: 'aboveRiftBelowKundal' | 'insideRift' | 'none';
}

export interface GenerationConfig {
  maxAttempts: number;
  rules: {
    minFrontSpacing: number;
    maxLaneNeighbourSpacing: number;
    laneLengthMin: number;
    laneLengthMax: number;
    midpointTravelTolerance: number;
    homeYieldRadius: number;
    homeYieldTolerance: number;
    minHomeworldSeparation: number;
  };
  playVolume: { center: Vec3; size: Vec3 };
  layout: { maxTiltDeg: number; mirrorChance: number };
  homeworldShiftMax: number;
  homeRadiusMin: number;
  homeRadiusMax: number;
  homeColoniesMin: number;
  homeColoniesMax: number;
  gateDistanceOfHomeRadius: [number, number];
  gateMaxOfHomeRadius: number;
  frontShiftMax: number;
  midKeySlots: number[];
  midKeyArcTolerance: number;
  apexMinAboveRift: number;
  apexMinBelowKundal: number;
  riftApexShiftMax: number;
  laneTangentJitter: number;
  shortestLaneMargin: number;
  shortestLaneLowShare: number;
  laneSlotJitter: number;
  riftBarycentricMin: number;
  riftCentroidRatioMax: number;
  riftMaxOffPlane: number;
  triangleRightAngleToleranceDeg: number;
  triangleIsoscelesTolerance: number;
  deep: { minDistanceFromHomeTerritory: number; maxSpurLength: number; spurTravelFactor: number; candidateTries: number };
  unnamedTypeWeights: Partial<Record<FrontTypeId, number>>;
  worldsPerFront: [number, number];
  stationSlotsBase: [number, number];
  stationSlotsShipyardBonus: number;
  astrovalentHeldShare: number;
  yields: {
    perWorld: Yields;
    typeMultipliers: Partial<Record<FrontTypeId, Partial<Yields>>>;
    rollRange: [number, number];
    deepMultiplier: number;
    anchorRadius: number;
    anchorMultiplier: number;
    rerollsBeforeFail: number;
  };
}

export interface MapData {
  units: string;
  voidRift: { name: string; pos: Vec3; radius: number };
  homeworlds: SkeletonHomeworld[];
  frontTypes: Record<FrontTypeId, { label: string; effect: string }>;
  lanes: SkeletonLane[];
  fronts: SkeletonFront[];
  anchorFronts: string[];
  generation: GenerationConfig;
  fog: { homeworldSensor: number; heldFrontSensor: number; listeningPostSensor: number };
}

export interface SpeedStep {
  id: string;
  label: string;
  factor: number;
}

export interface CampaignLength {
  id: string;
  label: string;
  fullCampaignHours: number;
  secondsPerYear: number;
  battleSolsPerMinute: number;
  costMultiplier: number;
  outputMultiplier: number;
}

export interface CalendarData {
  hoursPerSol: number;
  solsPerWeek: number;
  weeksPerCycle: number;
  cyclesPerYear: number;
  transitionWeeksPerYear: number;
  transitionPosition: 'start' | 'end';
  tickHours: number;
  campaignStartYear: number;
  campaignEndYear: number;
  speeds: SpeedStep[];
  lengths: CampaignLength[];
  defaultLength: string;
}
