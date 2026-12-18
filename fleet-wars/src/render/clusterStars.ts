import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, Points, ShaderMaterial } from 'three';
import type { MapData } from '../data/types';
import type { GameMap, StarSystem } from '../sim/mapTypes';
import { toThree } from './coords';

/** Light-years of glow per star class, so blue giants read larger than red dwarfs. */
const CLASS_SIZE: Record<string, number> = { O: 16, B: 13, A: 11, F: 10, G: 9, K: 8, M: 7, D: 5 };

/**
 * Every star system of every front, drawn as one point cloud. Each star keeps a world size (so a
 * cluster tightens into a glowing knot from afar and opens into separate stars up close) with a
 * pixel floor so it never vanishes. Per-star alpha carries the viewing side's fog and whether the
 * system has been explored.
 */
export class ClusterStars {
  readonly points: Points;
  readonly material: ShaderMaterial;
  private alpha: BufferAttribute;
  private index = new Map<string, number>();
  private systems: { node: string; sys: StarSystem }[] = [];

  constructor(map: GameMap, data: MapData) {
    for (const f of map.fronts) for (const s of f.systems) this.systems.push({ node: f.id, sys: s });
    const n = this.systems.length;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), alpha = new Float32Array(n);
    this.systems.forEach(({ sys }, i) => {
      const p = toThree(sys.pos);
      pos.set([p.x, p.y, p.z], i * 3);
      const c = new Color(data.clusters.starClasses[sys.star].color);
      col.set([c.r, c.g, c.b], i * 3);
      size[i] = (CLASS_SIZE[sys.star] ?? 8) * (sys.primary ? 1.5 : 1);
      this.index.set(sys.id, i);
    });
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('color', new BufferAttribute(col, 3));
    geo.setAttribute('size', new BufferAttribute(size, 1));
    this.alpha = new BufferAttribute(alpha, 1);
    geo.setAttribute('alpha', this.alpha);
    this.material = new ShaderMaterial({
      uniforms: { uScale: { value: 600 }, uMinPx: { value: 1.6 }, uBoost: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec3 color;
        attribute float size;
        attribute float alpha;
        uniform float uScale, uMinPx, uBoost;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float px = size * uBoost * uScale / max(1.0, -mv.z);
          gl_PointSize = max(uMinPx, px);
          // Stars smaller than their pixel floor fade a little instead of growing.
          vAlpha = alpha * clamp(px / uMinPx, 0.35, 1.0);
          vColor = color;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float r = length(d) * 2.0;
          if (r > 1.0) discard;
          float core = smoothstep(0.35, 0.0, r);
          float halo = pow(1.0 - r, 2.2) * 0.55;
          gl_FragColor = vec4(vColor * (core * 1.6 + halo), (core + halo) * vAlpha);
        }`,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    this.points = new Points(geo, this.material);
    this.points.renderOrder = 28;
    this.points.frustumCulled = false;
  }

  /** Fog factor per front (0 hides its stars) and explored flags per system. */
  setVisibility(frontFactor: (node: string) => number, explored: (id: string) => boolean): void {
    this.systems.forEach(({ node, sys }, i) => {
      const k = frontFactor(node);
      this.alpha.setX(i, k === 0 ? 0 : k * (explored(sys.id) ? 1 : 0.62));
    });
    this.alpha.needsUpdate = true;
  }

  setScale(pixelsPerWorldAtUnitDistance: number, regionView: boolean): void {
    this.material.uniforms.uScale.value = pixelsPerWorldAtUnitDistance;
    this.material.uniforms.uBoost.value = regionView ? 0.55 : 1;
  }
}
