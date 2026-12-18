/**
 * What orbits each star (spec: Worlds and colonization; the system view). Every system's planets,
 * moons, belts and sites are rolled from the map seed and the system's id, so they are the same
 * every time the system is opened and never need storing.
 *
 * A front's habitable-world systems each hold one world that can be settled (3 to 5 per front);
 * station, listening and resource systems each hold one orbital site. Everything else is scenery
 * with a habitability too poor to settle.
 */
import type { EconomyData, RatingKey, SiteKind, StarClass } from '../data/types';
import type { StarSystem } from './mapTypes';
import { createRng, type Rng } from './rng';

export type BodyKind = 'planet' | 'moon' | 'belt' | 'site';
export type SurfaceType = 'volcanic' | 'rocky' | 'desert' | 'terran' | 'ocean' | 'ice' | 'gas' | 'ice_giant' | 'belt' | 'station';

export interface Body {
  /** Index within the system. */
  index: number;
  kind: BodyKind;
  type: SurfaceType;
  name: string;
  /** Orbit radius around the star (planets, belts) or around its parent (moons, sites) in AU. */
  orbitAU: number;
  /** Starting angle of the orbit (radians). */
  phase: number;
  /** Parent body index for moons and sites; -1 for bodies circling the star. */
  parent: number;
  /** Size for drawing, in Earth radii. */
  radius: number;
  habitability: string;
  ratings: Record<RatingKey, number>;
  /** The settleable world of a habitable-world system (or the homeworld). */
  world: boolean;
  /** The orbital site of a station, listening or resource system. */
  site: SiteKind | null;
}

export interface SystemBodies {
  systemId: string;
  star: StarClass;
  luminosity: number;
  /** Inner and outer edge of the habitable zone, AU. */
  habitableZone: [number, number];
  bodies: Body[];
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
const RATINGS: RatingKey[] = ['RS', 'E', 'T', 'R', 'M'];

function rollRatings(rng: Rng, weights: number[], bias: Partial<Record<RatingKey, number>> = {}): Record<RatingKey, number> {
  const out = {} as Record<RatingKey, number>;
  const w: Record<string, number> = {};
  weights.forEach((x, i) => (w[String(i + 1)] = x));
  for (const k of RATINGS) out[k] = Math.max(1, Math.min(5, Number(rng.weighted(w)) + (bias[k] ?? 0)));
  return out;
}

/** Roll the bodies of one system. `homeworld` makes its world the Prime world. */
export function systemBodies(seed: string, sys: StarSystem, data: EconomyData, homeworld = false): SystemBodies {
  const rng = createRng(`${seed}|bodies|${sys.id}`);
  const b = data.bodies;
  const L = b.luminosity[sys.star];
  const sq = Math.sqrt(L);
  const hz: [number, number] = [0.95 * sq, 1.55 * sq];
  const [lo, hi] = b.planets[sys.star];
  let n = rng.int(lo, hi);
  if ((sys.role === 'world' || homeworld) && n === 0) n = 1;
  const bodies: Body[] = [];
  const ratingsW = data.ratings.weights;
  const poor = (): string => (rng.chance(0.5) ? 'UH-2' : 'UH-3');
  let orbit = b.innerAU * sq * rng.range(0.8, 1.4);
  for (let i = 0; i < n; i++) {
    const t = orbit / sq; // 1 = Earth-like insolation
    let type: SurfaceType;
    if (t < 0.45) type = rng.chance(0.5) ? 'volcanic' : 'rocky';
    else if (t < 0.9) type = rng.chance(0.6) ? 'desert' : 'rocky';
    else if (t < 1.6) type = rng.pick(['terran', 'ocean', 'rocky', 'desert'] as SurfaceType[]);
    else if (t < 6) type = rng.chance(0.65) ? 'gas' : rng.chance(0.5) ? 'rocky' : 'ice';
    else type = rng.chance(0.55) ? 'ice_giant' : 'ice';
    const radius = type === 'gas' ? rng.range(6, 13) : type === 'ice_giant' ? rng.range(3.2, 5) : rng.range(0.4, 1.8);
    bodies.push({
      index: bodies.length, kind: 'planet', type, name: `${sys.name} ${ROMAN[i] ?? i + 1}`, orbitAU: orbit, phase: rng.range(0, Math.PI * 2),
      parent: -1, radius, habitability: poor(), ratings: rollRatings(rng, ratingsW), world: false, site: null,
    });
    orbit *= rng.range(b.spacing[0], b.spacing[1]);
  }
  // Belts: between the rocky and the giant worlds, or past the last planet.
  if (rng.chance(b.beltChance) || sys.role === 'resource') {
    const at = rng.range(2.2, 3.4) * sq;
    bodies.push({
      index: bodies.length, kind: 'belt', type: 'belt', name: `${sys.name} Belt`, orbitAU: at, phase: 0, parent: -1, radius: 0,
      habitability: 'UH-3', ratings: rollRatings(rng, ratingsW, { RS: 1 }), world: false, site: null,
    });
  }
  // Moons.
  const planets = bodies.filter((x) => x.kind === 'planet');
  for (const p of planets) {
    const count = p.type === 'gas' ? rng.int(1, 6) : p.type === 'ice_giant' ? rng.int(1, 4) : rng.chance(0.35) ? 1 : 0;
    for (let m = 0; m < count; m++)
      bodies.push({
        index: bodies.length, kind: 'moon', type: rng.pick(['rocky', 'ice', 'volcanic'] as SurfaceType[]), name: `${p.name}${String.fromCharCode(97 + m)}`,
        orbitAU: (p.radius / 23455) * (8 + m * 5 + rng.range(0, 3)) * 60, phase: rng.range(0, Math.PI * 2), parent: p.index,
        radius: rng.range(0.15, 0.6), habitability: poor(), ratings: rollRatings(rng, ratingsW), world: false, site: null,
      });
  }
  // The settleable world: the planet nearest Earth-like light becomes terran or ocean.
  if (sys.role === 'world' || homeworld) {
    let best = planets[0];
    for (const p of planets) if (Math.abs(Math.log(p.orbitAU / sq / 1.15)) < Math.abs(Math.log(best.orbitAU / sq / 1.15))) best = p;
    if (best.type === 'gas' || best.type === 'ice_giant' || Math.abs(Math.log(best.orbitAU / sq / 1.15)) > 0.6) {
      // No planet near the habitable zone: the habitable world is a moon of the nearest giant, or a new planet.
      best.orbitAU = 1.15 * sq * rng.range(0.9, 1.1);
    }
    best.type = rng.chance(0.55) ? 'terran' : 'ocean';
    best.radius = rng.range(0.8, 1.6);
    best.world = true;
    const weights: Record<string, number> = {};
    for (const h of data.habitability.list) weights[h.id] = h.weightOnWorldSystems;
    best.habitability = homeworld ? 'H-3' : rng.weighted(weights);
    best.ratings = homeworld ? { RS: 4, E: 4, T: 4, R: 4, M: 4 } : rollRatings(rng, ratingsW);
  }
  // The orbital site of a station, listening or resource system.
  if (sys.role !== 'world' && !homeworld) {
    const site = sys.role as SiteKind;
    const belt = bodies.find((x) => x.kind === 'belt');
    const giant = [...planets].sort((a, c) => c.radius - a.radius)[0];
    const outer = planets[planets.length - 1];
    const host = site === 'resource' ? (belt ?? giant) : site === 'listening' ? outer : giant;
    bodies.push({
      index: bodies.length, kind: 'site', type: 'station',
      name: `${sys.name} ${site === 'station' ? 'Station' : site === 'listening' ? 'Listening Post' : 'Mining Station'}`,
      orbitAU: host ? (host.kind === 'belt' ? host.orbitAU : (host.radius / 23455) * 4 * 60) : 1.2 * sq, phase: rng.range(0, Math.PI * 2),
      parent: host && host.kind !== 'belt' ? host.index : -1, radius: 0.2, habitability: 'UH-3',
      ratings: rollRatings(rng, ratingsW, site === 'resource' ? { RS: 1 } : site === 'listening' ? { R: 1 } : { T: 1 }), world: false, site,
    });
  }
  return { systemId: sys.id, star: sys.star, luminosity: L, habitableZone: hz, bodies };
}

/** The world (or site) that holds a system's settlement, if any. */
export function settlementBody(sb: SystemBodies): Body | null {
  return sb.bodies.find((x) => x.world) ?? sb.bodies.find((x) => x.site !== null) ?? null;
}
