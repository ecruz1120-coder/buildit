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
    /** Every front and both homeworlds must be linked by folds of at most this length. */
    foldConnectedRange: number;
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
  clusters: ClusterConfig;
  control: { claimShare: number };
}

export type StarClass = 'O' | 'B' | 'A' | 'F' | 'G' | 'K' | 'M' | 'D';

export interface ClusterConfig {
  systemsPerFront: [number, number];
  diameterLy: [number, number];
  clearanceLy: number;
  flattening: [number, number];
  minSpacingFactor: number;
  linkFactor: number;
  coreBias: number;
  starClasses: Record<StarClass, { weight: number; color: string; label: string }>;
  names: { first: string[]; middle: string[]; last: string[] };
  localLanes: { nearestNeighbours: number };
  entries: { count: [number, number]; spacingShare: number };
  roles: {
    primaryIsWorld: boolean;
    listeningSites: number;
    listeningPostFrontBonus: number;
    habitableStarWeights: Record<StarClass, number>;
    labels: Record<SystemRole, string>;
    effects: Record<SystemRole, string>;
  };
}

/** What a star system is for: a habitable world, or a site for a station, a listening post or extraction. */
export type SystemRole = 'world' | 'station' | 'listening' | 'resource';

export type UnitCategory = 'spacecraft' | 'warship';
export type StatKey = 'health' | 'attack' | 'resistance' | 'range' | 'speed';

export interface UnitDef {
  id: string;
  name: string;
  category: UnitCategory;
  /** null: both empires build it. */
  faction: FactionId | null;
  /** null: available from the pre-war start. */
  firstYear: number | null;
  approx: boolean;
  /** Place on the shared hull ladder (0 = start). */
  order: number;
  stats: Record<StatKey, number | null>;
  upgradable: string[];
  costUC: [number, number];
  crew: [number, number];
  troops: [number, number] | null;
  carries: string[];
  craftV1: number;
  craftV5: number;
  /** Strike craft that need a carrier to travel beyond a neighbouring front. */
  carriable: boolean;
  sensorLy: number;
  /** Rajian warp-core jump range at V1 (warships only; spacecraft use the balance value). */
  jumpLy?: number;
  givesComms?: boolean;
  surveys?: boolean;
}

export interface UnitsData {
  versions: number;
  versionStep: number;
  units: UnitDef[];
}

export interface BalanceData {
  movement: {
    phaseSpeedFactor: number[];
    helian: {
      driveLyPerYear: { spacecraft: number; warship: number };
      laneDistanceCut: number;
      clusterLaneDistanceCut: number;
      laneHopEnergy: number;
      clusterMoveEnergy: number;
    };
    rajian: {
      spacecraftJumpLy: number;
      warshipJumpV5Multiplier: number;
      rechargeAtShare: number;
      recalibrationCycles: { spacecraftFold: number; spacecraftInFront: number; warshipV1: number; warshipV5: number };
      foldEnergy: number;
      clusterJumpEnergy: number;
    };
  };
  comms: { rangeLy: number; homeworldIsSource: boolean };
  startForces: { fleets: { name: string; units: Record<string, number> }[] };
  markers: { maxPerFleet: number; oneToOneMax: number; warshipMarkers: number; spacecraftMarkers: number; stackGrowth: number };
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

export type Stance = 'aggressive' | 'defensive' | 'holdFire' | 'evade';

export interface CombatData {
  space: { rangeBU: number; speedBUPerHour: number; deployBU: number; detectBU: number; spreadBU: number };
  cadence: { volleyHours: number; stepHours: number; lockHours: number; idleEndHours: number; maxHours: number };
  damage: { minShare: number };
  versions: { systemStat: Record<string, StatKey> };
  craft: { droneSplit: number; stealthDetectShare: number; stealthLockHours: number; bomberBoost: number; bomberBoostSeconds: number };
  counters: {
    list: {
      attacker: string;
      target: string[];
      mult: number;
      /** Share of the target's resistance the hit ignores (0–1). */
      pierce?: number;
      /** Damage beyond a kill carries on to the next ship of the same squad. */
      blast?: boolean;
      /** The attacker sees these targets at full detection range, stealth or not. */
      reveals?: boolean;
    }[];
  };
  pointDefense: { shots: Record<string, number>; attackShare: number };
  carriers: { launchHours: number };
  stances: { default: Stance; reconDefault: Stance; defensiveLeashBU: number; evadeLeaveHours: number };
  hiddenBonus: { start: number; max: number; fullKills: number; minHoldHours: number; escortBU: number; carrierLineShare: number };
}
