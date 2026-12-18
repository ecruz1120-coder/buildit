import { Vector3 } from 'three';
import type { Vec3 } from '../sim/vec';

/** Simulation space is z-up (x width, y depth, z height). Three.js is y-up. */
export const toThree = (p: Vec3): Vector3 => new Vector3(p[0], p[2], -p[1]);
export const fromThree = (v: Vector3): Vec3 => [v.x, -v.z, v.y];
