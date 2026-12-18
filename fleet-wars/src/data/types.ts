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
  ground: GroundData;
}

// ───────────────────────────── ground forces and Astrovalents (milestone 5) ─────────────────────────────

export type GroundUnitId = 'scout' | 'infiltrator' | 'defender';
export interface GroundStats {
  attack: number;
  resistance: number;
  health: number;
}
export interface GroundUnitDef {
  id: GroundUnitId;
  name: string;
  role: string;
  stats: GroundStats;
  /** Per company. */
  cost: Cost;
  /** Per company at one barracks. */
  buildHours: number;
}
export interface GroundData {
  companySize: number;
  units: GroundUnitDef[];
  militia: { stats: GroundStats; share: number };
  branch: { building: string; share: number; unit: GroundUnitId };
  builtBy: string;
  levels: { max: number; step: number; winXp: number; lossXp: number };
  garrisonBuilding: { id: string; resistanceBoost: number; max: number };
  orbit: { maxBonus: number; refAttackPerTroop: number; contestedShare: number };
  scouts: { attackBonus: number; fullAtRatio: number };
  round: { hours: number; fireShare: number; minShare: number };
  morale: { lossPerShare: number; breakAt: number; nestMorale: number; attackerMorale: number };
  supply: {
    per1000PerRound: Cost;
    localStores: { perMillionPeople: Cost; rationsStoreMultiplier: number };
  };
  hold: { cycles: number };
  captured: { yieldShare: number; recoverAt: number; startMorale: number; moraleRecoveryPerYear: number };
  aftermath: { worldMoraleLossPerShare: number };
}

export interface SpeciesDef {
  id: string;
  name: string;
  habitat: string[];
  threat: number;
  weight: number;
  inPlay: string;
  creature?: GroundStats;
  nestSize?: [number, number];
  raids?: { chancePerYear: number; partyShare: number; targets: string[]; populationLoss: number; moraleLoss: number };
  guardian?: { health: number; resistance: number; hitsPerSol?: number; hit?: number; zoneHit?: number; chance: number };
  moraleLossPerYear?: number;
  orderDelayHours?: number;
  orbitalBonusShare?: number;
  revealsCloaked?: boolean;
  landingLoss?: number;
  hive?: { sizeMultiplier: number };
  roamer?: 'lepidex' | 'acolyte';
}
export interface LepidexDef {
  name: string;
  health: number;
  resistance: number;
  energyWeaponShare: number;
  speedLyPerHour: number;
  stageHours: number;
  frenzyPerVolley: number;
  recoverHours: number;
  stripHours: number;
  lifeYears: number;
  maxActive: number;
  formation: { basePerYear: number; perSurge: number; maxPerYear: number; rangeLy: number; decayPerYear: number };
  surge: { reactorShare: number; battlePerHour: number; luredRangeLy: number; lureEnergy: number; lureWeight: number };
  avCores: number;
}
export interface AcolyteDef {
  name: string;
  health: number;
  resistance: number;
  hitsPerSol: number;
  hit: number;
  speedLyPerHour: number;
  stripHours: number;
  beatableFromPhase: number;
  chancePerYear: number;
  fromPhase: number;
  maxActive: number;
  lifeYears: number;
  avCores: number;
}
export interface AstrovalentData {
  nests: { worldChance: number; perWorld: [number, number]; growthPerYear: number; growthCap: number; startFrontMaxThreat: number; deepThreatBias: number };
  phaseThreat: number[];
  species: SpeciesDef[];
  space: { shotsPerSol: number; debrisTypes: string[]; nebulaTypes: string[] };
  roamers: { lepidex: LepidexDef; acolyte: AcolyteDef };
  rewards: { nestMaterialsPerThreat: number; nestAvCoresPerThreatAbove1: number; guardianAvCores: number; avCoreSellUC: number };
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

// ───────────────────────────── economy (milestone 4) ─────────────────────────────

export type StockKey = 'materials' | 'capital' | 'energy' | 'research';
export type Stocks = Record<StockKey, number>;
export type Cost = { materials: number; capital: number; energy: number };
export type RatingKey = 'RS' | 'E' | 'T' | 'R' | 'M';
export type BuildingPath = 'development' | 'military' | 'expansion';

export interface WorldClassDef {
  id: string;
  name: string;
  population: number;
  control: number;
  slots: number;
  needs?: string[];
  homeworldOnly?: boolean;
}

export interface HabitabilityDef {
  id: string;
  label: string;
  maxClass: string | null;
  weightOnWorldSystems: number;
  growthPerYear: number;
  cap: number;
}

export interface BuildingDef {
  id: string;
  name: string;
  path: BuildingPath;
  phase: number;
  /** Smallest world class, or 'station' for station-only buildings. */
  minClass: string;
  station: boolean;
  does: string;
  output: { energy?: number; materials?: number; research?: number; capitalPerPerson?: number; capitalPerWorld?: number; rating?: RatingKey };
  cost: Cost;
  buildCycles: number;
  upkeep: { capital: number; energy: number };
  builds?: string[];
  /** Ground units this building trains (milestone 5). */
  buildsGround?: GroundUnitId[];
  enables?: string[];
  buildCostCut?: number;
  buildTimeCut?: number;
  yieldBoost?: number;
  growthBoost?: number;
  frontGrowthBoost?: number;
  volcanicMultiplier?: number;
  commsLy?: number;
  sensorLy?: number;
  helianPhase?: number;
}

export type SiteKind = 'station' | 'listening' | 'resource';

export interface EconomyData {
  units: Record<StockKey, string>;
  phases: { list: { phase: number; label: string; from: number }[] };
  start: Stocks;
  worldClasses: { list: WorldClassDef[] };
  habitability: { list: HabitabilityDef[] };
  population: {
    moraleNeeded: number;
    cutSupplyShrinkPerYear: number;
    outpostStart: number;
    homeworld: number;
    worldMoraleStart: number;
    startColonyPopulation: [number, number];
    primeGrowthPerYear: number;
    primeCapShare: number;
  };
  settlementUpkeep: Record<'world' | 'station', { capital: number; energy: number }>;
  shields: { resistanceShare: number };
  hullMaterials: Record<string, string[]>;
  ratings: { base: number; perPoint: number; weights: number[] };
  taxes: { perPerson: number };
  stations: {
    levels: { id: string; name: string; population: number; slots: number }[];
    growthPerYear: number;
    startPopulation: number;
    cost: Cost;
    buildCycles: number;
    siteKinds: Record<SiteKind, { label: string; allows: 'any' | string[]; sensorBonus?: boolean; materialsMultiplier?: number }>;
  };
  colonize: { cost: Cost; holdCycles: number };
  inSystem: { auPerHour: number; rajianRecalibrationCycles: number };
  upkeep: { shipCapitalShare: number; shipEnergy: Record<'spacecraft' | 'warship', number> };
  shipCosts: { materialsPerUC: number; energyPerUC: number };
  buildHours: Record<string, number>;
  supply: { rajianLinkLy: number };
  buildings: BuildingDef[];
  starts: { homeworld: Record<string, number>; colony: Record<string, number>; homeworldTroops?: Partial<Record<GroundUnitId, number>> };
  bodies: {
    planets: Record<StarClass, [number, number]>;
    luminosity: Record<StarClass, number>;
    beltChance: number;
    innerAU: number;
    spacing: [number, number];
  };
}

// ───────────────────────────── research (milestone 6) ─────────────────────────────

export type TechRow = 'development' | 'military' | 'expansion';
export type StoryGateId = 'first_cloak' | 'gravitic_break' | 'rajian_qlc' | 'helian_parity';
export type ReconStage = 'science_ship' | 'research_ship';

export interface TechEffects {
  repairRate?: number;
  sensorShare?: number;
  energyShare?: number;
  supplyLinkLy?: number;
  groundLevel?: number;
  commsLy?: number;
}

export interface TechNode {
  id: string;
  name: string;
  faction: FactionId;
  phase: number;
  row: TechRow;
  prereqs: string[];
  source: 'source' | 'codex' | 'new';
  start?: boolean;
  gate?: StoryGateId;
  shields?: boolean;
  does?: string;
  unlocks?: {
    buildings?: string[];
    units?: string[];
    versionCap?: Partial<Record<'warship' | 'spacecraft', number>>;
    reconLine?: ReconStage;
    effects?: TechEffects;
  };
}

export interface TechData {
  firstCost: number[];
  stepShare: number;
  storyGates: Record<StoryGateId, { name: string; year: number }>;
  stagnation: { phase: number; fromYear: number; years: number; multiplier: number; breakthrough: string[] };
  rajian: TechNode[];
  helian: TechNode[];
  progression: {
    startReputation: number;
    startInfluence: number;
    pathReputation: number[];
    pathInfluence: number[];
    influencePerYear: { base: number; perReputation: number; perLaneKey: number };
    reputation: { victory: number; victoryPerEnemyLoss: number; victoryMax: number; defeat: number; frontClaimed: number; frontLost: number; laneKeyPerYear: number; nestPerThreat: number; guardian: number; roamer: number; min: number; max: number };
    experience: { victory: number; victoryPerEnemyLoss: number; victoryMax: number; defeat: number; nestPerThreat: number; guardian: number; roamer: number; frontClaimed: number };
    ranks: string[];
    rankXp: number[];
    rankCeiling: number[];
    fleetCeiling: { fleets: number; warships: number; spacecraft: number; anyKind?: boolean }[];
    victoryCapitalShare: number;
    defeatCapitalShare: number;
    salvage: { researchSpacecraft: number; researchWarship: number; materialsShare: number };
    emergencyFunds: { influence: number; capitalPerYearOfIncome: number };
    capturedMap: { influence: number };
    reinforcements: { influence: number };
  };
  research: {
    homeworldPerYear: number;
    scienceShipPerYear: number;
    scienceShipEnergyPerYear: number;
    researchShipPerYear: number;
    avCoreShareOfPhaseCost: number;
    studyCycles: number;
    studyByPhase: number[];
    studyTypes: Record<string, number>;
  };
  versions: {
    researchBase: number;
    hullCostMultiple: number;
    minYears: number;
    maxYears: number;
    spreadRefLy: number;
    yardYears: number;
    reconLine: Record<ReconStage, { name: string; sensorShare: number; researchCost: number; capitalUC: number }>;
  };
  repair: {
    repairShare: number;
    replaceShare: number;
    rebuildShare: number;
    healPerCycle: number;
    overhaulMultiplier: number;
    replaceTimeShare: number;
    yards: Record<string, string[]>;
    lostFleetMemory: number;
  };
}

// ───────────────────────────── morale and commanders (milestone 7) ─────────────────────────────

export interface MoraleData {
  empire: { start: number; worldsWeight: number; fleetsWeight: number; battlesWeight: number; battleMemory: number; noBattles: number; driftPerYear: number; brokeCapitalPerYear: number; liftAbove: number; liftTo: number; pullPerYear: number };
  shocks: { strongholdLost: number; strongholdTaken: number; majorLost: number; majorTaken: number; expansion: number; majorMinClass: string };
  world: { base: number; builtShare: number; supplied: number; growing: number; risePerYear: number; battleInSystemPerSol: number; groundOnWorldPerSol: number; battleInFrontPerSol: number; floor: number };
  fleet: {
    start: number; baseBuildings: string[]; homeRangeLy: number; recoverPerYear: number; atBasePerYear: number; awayPerYear: number; awayPerYearPer1000Ly: number; awayYearsFactor: number;
    cutOffPerYear: number; restCap: number; lossShare: number; victory: number; defeat: number; combatBase: number; combatPerMorale: number; leaderlessPerYear: number;
  };
  crews: { grades: string[]; startGrade: number; academyGrade: number; newGrade: number; gradePerBattle: number; gradeEdge: number };
  commanders: {
    ranks: string[]; winsToPromote: number; lossesToDemote: number; deathLossShare: number; rankEdge: number; lossSlowPerRank: number; replaceCapitalUC: number; replaceInfluence: number; academyDiscount: number; leaderlessEdge: number;
    names: Record<FactionId, { given: string[]; family: string[] }>;
  };
  signature: { outOfCommsAttack: number; outOfCommsDefense: number; relayBuilding: string; quantumNode: string; quantumNodeLy: number; unlimitedTech: string[]; linkAttack: number; linkSpeed: number };
}

// ───────────────────────────── milestone 8: doctrines and automation ─────────────────────────────

export type FormationKind = 'line' | 'wedge' | 'screen' | 'sphere';
export type DoctrineId = 'aggressive' | 'defensive' | 'raiding' | 'siege' | 'screening';
export type RoleId = 'advance' | 'defend' | 'flank' | 'hold';
export type StandingOrder = 'screen' | 'advance' | 'defend' | 'suppress' | 'jam' | 'flank' | 'escort' | 'hold' | 'regroup';
export type PlayCondition = 'outnumbered' | 'outnumbering' | 'attacking' | 'defending' | 'station' | 'choke' | 'always';
export type GoalKind = 'take' | 'hold' | 'patrol' | 'raid';

export interface DoctrineDef {
  label: string;
  stance: Stance;
  retreatLoss: number;
  retreatOdds: number;
  targets: Record<string, number>;
  moveOrder: 'move' | 'attackMove';
  raidReturnHours?: number;
  tip: string;
}

export interface FitDef {
  id: string;
  label: string;
  attack: number;
  defense: number;
  speed: number;
  range: number;
}

export interface DoctrineData {
  space: { kmPerBU: number; legMinKm: number; legMaxKm: number; maxLegs: number; maxPlays: number; maxGroups: number };
  formations: { list: FormationKind[]; default: FormationKind; spacingBU: number; rankGapBU: number; screenAheadBU: number; sphereRadiusBU: number };
  doctrines: { list: DoctrineId[]; default: DoctrineId } & Record<DoctrineId, DoctrineDef>;
  roles: { list: RoleId[]; default: RoleId };
  standing: {
    list: StandingOrder[];
    screenBU: number;
    escortBU: number;
    flankBU: number;
    jamBU: number;
    jamLockMult: number;
    screenCraftWeight: number;
    suppressWeight: number;
  };
  playbook: { conditions: PlayCondition[]; outnumberedRatio: number };
  fits: { list: FitDef[]; default: string };
  auto: { reviewHours: number; reinforceBelow: number; reinforceEveryHours: number; requestEveryHours: number; goalKinds: GoalKind[]; maxGoals: number };
}

// ───────────────────────────── milestone 9: enemy AI ─────────────────────────────

export type DifficultyId = 'easy' | 'medium' | 'hard';

export interface DifficultyDef {
  label: string;
  short: string;
  tip: string;
  aggression: number | 'mirror';
  aggressionMin?: number;
  aggressionMax?: number;
  attackOdds: number;
  attackDoctrine: DoctrineId;
  defendDoctrine: DoctrineId;
  retreatLoss: number;
  retreatOdds: number;
  chokeRetreatLoss?: number;
  homeGuard: number;
  planDepth: number;
  targetEnemyHome: boolean;
  shipShare: number;
  riskMult: number;
  expanders: number;
  useProfile: boolean;
}

export interface PersonalityDef {
  raidShare: number;
  massOnOne: boolean;
  interdictKeys: boolean;
  fortifyWeight: number;
  deepSpaceBonus: number;
  mix: Record<string, Record<string, number>>;
}

export interface AiData {
  cadence: { strategicHours: number; economicHours: number; tacticalHours: number };
  difficulty: { list: DifficultyId[]; default: DifficultyId } & Record<DifficultyId, DifficultyDef>;
  mirror: { aggressiveAt: number; windowYears: number; follow: number };
  scoring: { worldWeight: number; siteWeight: number; keyWeight: number; laneWeight: number; playerWeight: number; distancePerKly: number; threatRangeLy: number; riskWeight: number; astrovalentPenalty: number };
  personalities: Record<FactionId, PersonalityDef>;
  economy: {
    buildOrder: Record<string, string[]>;
    upkeepMargin: number;
    reserveYears: number;
    batch: number;
    fleetShips: number;
    musterShips: number;
    reinforceLy: number;
    rowOrder: Record<DifficultyId, TechRow[]>;
    upgradeShare: number;
    outpostsPerDecision: number;
    groundCompanies: number;
    dropshipsPerExpander: number;
    emergencyBelowYears: number;
  };
  tactics: { focusFire: number; escortHulls: string[]; screenCraft: string[]; suppressHulls: string[]; lureRangeLy: number };
  covert: { cloakTech: string; cloakDetectLy: number; interdictionTech: string; fieldEnergy: number; fieldYears: number };
  profile: { reactionSols: number; laneWeight: number; earlyGuard: number; pursueAfter: 'retreat' | 'reinforce' | 'counterattack' | 'hold'; counterWeight: number; counters: Record<string, string>; formationCounter: Record<FormationKind, FormationKind> };
}

// ───────────────────────────── campaign (milestone 10) ─────────────────────────────

export type ObjectiveKind = 'explore' | 'settle' | 'fronts' | 'research' | 'ships' | 'victories' | 'keys' | 'anchor' | 'intel' | 'rank' | 'morale';

export interface ObjectiveDef {
  kind: ObjectiveKind;
  n?: number;
  anchor?: string;
  text: string;
}

export interface ActDef {
  id: string;
  phase: number;
  tag: string;
  name: string;
  start: number;
  end: number;
  /** The pre-war act ends at first contact. */
  untilContact?: boolean;
  /** Story gates this act opens. */
  opens?: StoryGateId[];
  objectives: ObjectiveDef[];
}

export interface AnchorDef {
  id: string;
  name: string;
  /** A year, or 'contact': it fires at first contact. */
  year: number | 'contact';
  /** A front id, 'rajia', 'helio', 'contact' or 'rift'. */
  front: string;
  attacker: FactionId;
  kundal?: boolean;
  forces: Record<FactionId, { name: string; units: Record<string, number> }[]>;
}

export interface AnchorReward {
  experience: number;
  reputation: number;
  intel: number;
  morale: number;
}

export interface ActsData {
  startYear: number;
  firstContact: { earliestYearsIn: number; forcedYear: number };
  acts: ActDef[];
  objectiveReward: { experience: number; reputation: number };
  anchors: { list: AnchorDef[]; reward: { winner: AnchorReward; loser: AnchorReward } };
  intel: { perVictory: number; perEnemyShip: number; perBattleMax: number; full: number };
  noKnockout: { untilPhase: number; moraleFloor: number };
  victory: { fromPhase: number; holdHomeYears: number; keyFronts: number; frontsHeld: number };
  ending: { year: number; frontsWeight: number; lanesWeight: number; moraleWeight: number; termsAt: number; forcedAt: number };
}

/** Milestone 11: saves, the tutorial, the Fleet Academy and sound (data/game.json). */
export interface TutorialCondition {
  /** A measure (orders, explored, nestsCleared…; see src/sim/tutorial.ts and the interface's own). */
  metric: string;
  /** How far it must rise during the step (default 1). */
  gain?: number;
  /** Or the value it must reach. */
  atLeast?: number;
}

export interface TutorialStepDef {
  id: string;
  /** Which of the spec's eight parts it teaches. */
  part: number;
  title: string;
  text: string;
  /** The conditions, all of which finish the step. */
  done: TutorialCondition[];
  /** Scene-setting when the step begins: 'dropship', 'exercise'. */
  setup?: string[];
  /** Labels for the conditions, shown with their progress. */
  labels?: string[];
}

export interface TutorialData {
  steps: TutorialStepDef[];
  setup: { dropshipFleet: string; dropshipUnits: Record<string, number>; exerciseFleet: string; exerciseUnits: Record<string, number> };
}

export type AcademyKind = 'counters' | 'choke' | 'skip' | 'backing' | 'distance' | 'lepidex' | 'auto' | 'retreat';

export interface AcademyLessonDef {
  id: string;
  kind: AcademyKind;
  /** The uniform the cadet wears for this lesson. */
  side: FactionId;
  title: string;
  /** The situation. */
  brief: string;
  /** The wrong approach, then the right one, as the instructor puts them. */
  wrong: string;
  right: string;
  /** What the cadet must do in the try. */
  tryText: string;
  params: Record<string, unknown>;
}

export interface GameData {
  saves: { autosaveYears: number; maxManual: number };
  tutorial: TutorialData;
  academy: { seed: string; lessons: AcademyLessonDef[] };
  sound: SoundData;
}

export type SoundCueId = 'click' | 'select' | 'order' | 'battle' | 'ground' | 'success' | 'fail' | 'save';

/** One oscillator voice of a sound cue (milestone 11). */
export interface SoundVoice {
  wave: 'sine' | 'square' | 'sawtooth' | 'triangle';
  from: number;
  to: number;
  dur: number;
  gain: number;
  delay?: number;
}

export interface SoundData {
  volume: number;
  attack: number;
  cues: Record<SoundCueId, SoundVoice[]>;
  ambient: { freqs: number[]; detune: number; gain: number; filterFrom: number; filterTo: number; sweepSeconds: number };
}
