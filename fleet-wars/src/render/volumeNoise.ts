import { Data3DTexture, LinearFilter, RGBAFormat, UnsignedByteType, RepeatWrapping } from 'three';
import { createRng } from '../sim/rng';

/**
 * A seeded 3D noise volume computed once on the CPU, so ray-marched nebulae sample a texture
 * instead of evaluating noise dozens of times per pixel. Channels: R soft cloud, G ridged
 * filaments, B large-scale warp, A fine grain. Wraps seamlessly (periodic lattice).
 */
export function createNoiseVolume(seed: string, size = 72): Data3DTexture {
  const rng = createRng(`${seed}|volume`);
  const P = 16; // lattice period of the base octave
  const lattice = new Float32Array(P * P * P);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rng.next() * 2 - 1;

  const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const valueNoise = (x: number, y: number, z: number, period: number): number => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const fx = smooth(x - xi), fy = smooth(y - yi), fz = smooth(z - zi);
    const at = (a: number, b: number, c: number) => {
      const ia = (((a % period) + period) % period) % P;
      const ib = (((b % period) + period) % period) % P;
      const ic = (((c % period) + period) % period) % P;
      // Fold larger periods into the 16-lattice with an offset so octaves decorrelate.
      return lattice[(ia + ((ib * 7 + ic * 13) % P)) % P + ib * P + ic * P * P];
    };
    const l = (a: number, b: number, t: number) => a + (b - a) * t;
    return l(
      l(l(at(xi, yi, zi), at(xi + 1, yi, zi), fx), l(at(xi, yi + 1, zi), at(xi + 1, yi + 1, zi), fx), fy),
      l(l(at(xi, yi, zi + 1), at(xi + 1, yi, zi + 1), fx), l(at(xi, yi + 1, zi + 1), at(xi + 1, yi + 1, zi + 1), fx), fy),
      fz,
    );
  };

  const data = new Uint8Array(size * size * size * 4);
  const base = 4; // cells across the volume for the lowest octave
  let o = 0;
  for (let z = 0; z < size; z++)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const u = (x / size) * base, v = (y / size) * base, w = (z / size) * base;
        const warp = valueNoise(u * 0.5 + 3.1, v * 0.5 + 1.7, w * 0.5 + 5.3, base / 2);
        let cloud = 0, ridge = 0, amp = 0.5, freq = 1, period = base;
        for (let k = 0; k < 4; k++) {
          const n = valueNoise(u * freq + warp * 1.4, v * freq + warp, w * freq - warp * 1.2, period);
          cloud += n * amp;
          ridge += (1 - Math.abs(valueNoise(u * freq * 1.3 + 11, v * freq * 1.3 + 7, w * freq * 1.3 + 3, Math.round(period * 1.3) || 1))) * amp;
          amp *= 0.5;
          freq *= 2;
          period *= 2;
        }
        const grain = valueNoise(u * 8, v * 8, w * 8, base * 8);
        data[o++] = Math.max(0, Math.min(255, (cloud * 0.5 + 0.5) * 255));
        data[o++] = Math.max(0, Math.min(255, ridge * 255));
        data[o++] = Math.max(0, Math.min(255, (warp * 0.5 + 0.5) * 255));
        data[o++] = Math.max(0, Math.min(255, (grain * 0.5 + 0.5) * 255));
      }
  const tex = new Data3DTexture(data, size, size, size);
  tex.format = RGBAFormat;
  tex.type = UnsignedByteType;
  tex.minFilter = tex.magFilter = LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}
