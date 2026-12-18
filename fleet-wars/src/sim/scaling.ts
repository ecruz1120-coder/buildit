/**
 * Campaign-length scaling, applied in exactly one place (spec: Time and clocks → For the build).
 * Data files hold Standard values; these turn them into the values for the chosen length.
 * Ceilings (phase gates, story gates, fleet caps, world class thresholds) never pass through here.
 */
import type { CampaignLength } from '../data/types';

/** Materials, capital, energy and research costs for ships, buildings, upgrades, repairs and tech. */
export const scaleCost = (standard: number, length: CampaignLength): number => standard * length.costMultiplier;

/** Every yield and battle reward, per in-world year. */
export const scaleOutput = (standard: number, length: CampaignLength): number => standard * length.outputMultiplier;

/** A figure given in real seconds at Standard (e.g. a 2–3 s speed boost) follows the battle clock. */
export const scaleBattleSeconds = (standardSeconds: number, length: CampaignLength, standard: CampaignLength): number =>
  standardSeconds * (standard.battleSolsPerMinute / length.battleSolsPerMinute);
