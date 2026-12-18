import { BufferAttribute, BufferGeometry, Matrix4, NormalBlending, Points, ShaderMaterial, Vector3, Vector4 } from 'three';
import { createRng } from '../sim/rng';

export const MAX_FOG_SOURCES = 64;

/**
 * Fog of war drawn as a volume of soft dark cloud filling the play space. It clears inside sensor
 * range, thins over surveyed fronts and stays thick over unexplored space.
 */
export function createFogHaze(center: Vector3, size: Vector3, basis: Matrix4, seed: string, count = 3600) {
  const rng = createRng(`${seed}|fog`);
  const pos = new Float32Array(count * 3);
  const rnd = new Float32Array(count);
  const v = new Vector3();
  for (let i = 0; i < count; i++) {
    v.set(rng.range(-0.5, 0.5) * size.x, rng.range(-0.5, 0.5) * size.y, rng.range(-0.5, 0.5) * size.z);
    v.applyMatrix4(basis).add(center);
    pos.set([v.x, v.y, v.z], i * 3);
    rnd[i] = rng.next();
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('aRnd', new BufferAttribute(rnd, 1));

  const blank = () => Array.from({ length: MAX_FOG_SOURCES }, () => new Vector4(0, 0, 0, 0));
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    uniforms: {
      uVisible: { value: blank() },
      uSurveyed: { value: blank() },
      uVisibleCount: { value: 0 },
      uSurveyedCount: { value: 0 },
      uTime: { value: 0 },
      uScale: { value: 1 },
      uStrength: { value: 1 },
    },
    vertexShader: /* glsl */ `
      #define MAXS ${MAX_FOG_SOURCES}
      uniform vec4 uVisible[MAXS];
      uniform vec4 uSurveyed[MAXS];
      uniform int uVisibleCount, uSurveyedCount;
      uniform float uTime, uScale;
      attribute float aRnd;
      varying float vAlpha;
      varying float vRnd;
      void main() {
        vec3 p = position + vec3(sin(uTime * 0.05 + aRnd * 40.0), 0.0, cos(uTime * 0.04 + aRnd * 30.0)) * 120.0;
        float clear = 0.0;
        for (int i = 0; i < MAXS; i++) {
          if (i >= uVisibleCount) break;
          float d = length(p - uVisible[i].xyz);
          clear = max(clear, smoothstep(uVisible[i].w * 1.15, uVisible[i].w * 0.7, d));
        }
        float dim = 0.0;
        for (int i = 0; i < MAXS; i++) {
          if (i >= uSurveyedCount) break;
          float d = length(p - uSurveyed[i].xyz);
          dim = max(dim, smoothstep(uSurveyed[i].w * 1.2, uSurveyed[i].w * 0.5, d));
        }
        vAlpha = (1.0 - clear) * (1.0 - 0.55 * dim);
        vRnd = aRnd;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float worldSize = 1300.0 + aRnd * 1400.0;
        // Puffs the camera is inside or about to pass through are dropped: they would fill the
        // screen for no information.
        float depth = -mv.z;
        float near = smoothstep(worldSize * 0.6, worldSize * 1.4, depth);
        vAlpha *= near;
        gl_PointSize = depth < worldSize * 0.6 ? 0.0 : clamp(worldSize * uScale / depth, 1.0, 420.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uStrength;
      varying float vAlpha;
      varying float vRnd;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float r = length(c) * 2.0;
        float soft = pow(max(1.0 - r, 0.0), 2.2);
        if (soft <= 0.0 || vAlpha <= 0.01) discard;
        vec3 col = mix(vec3(0.016, 0.020, 0.038), vec3(0.040, 0.042, 0.070), vRnd);
        gl_FragColor = vec4(col, soft * vAlpha * 0.27 * uStrength);
      }`,
  });
  const points = new Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 20;
  return { points, material: mat };
}
