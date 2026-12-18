import { BackSide, CubeCamera, HalfFloatType, Mesh, Scene, ShaderMaterial, SphereGeometry, SRGBColorSpace, WebGLCubeRenderTarget, type WebGLRenderer } from 'three';
import { NOISE_GLSL } from './noise.glsl';

/**
 * The world outside the play volume: a dark gas-cloud nebula with distant stars behind it.
 * Drawn on a huge sphere that follows the camera, so it sits at infinity.
 */
export function createSky(seed: number): Mesh {
  const mat = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    uniforms: { uSeed: { value: seed % 1000 } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uSeed;
      varying vec3 vDir;
      ${NOISE_GLSL}
      vec3 starLayer(vec3 d, float scale, float density, float size) {
        vec3 p = d * scale;
        vec3 cell = floor(p);
        vec3 f = fract(p) - 0.5;
        float h = hash13(cell + uSeed);
        if (h > density) return vec3(0.0);
        vec3 off = vec3(hash13(cell + 1.7), hash13(cell + 5.3), hash13(cell + 9.1)) - 0.5;
        float dd = length(f - off * 0.7);
        float b = smoothstep(size, 0.0, dd);
        float t = hash13(cell + 3.9);
        vec3 tint = mix(vec3(1.0, 0.78, 0.6), vec3(0.65, 0.8, 1.0), t);
        return tint * b * (0.4 + 0.6 * hash13(cell + 7.7));
      }
      void main() {
        vec3 d = normalize(vDir);
        vec3 q = d * 2.2 + uSeed * 0.013;
        // Large dark dust lanes with faint emission behind them.
        float warp = fbm(q * 0.9, 3);
        float dust = fbm(q * 1.6 + warp * 1.2, 5);
        float emission = fbm(q * 2.4 - warp, 5);
        float band = exp(-pow(d.y * 2.6 + 0.35 * snoise(d * 1.4), 2.0));
        vec3 deep = vec3(0.006, 0.008, 0.018);
        vec3 col = deep;
        col += vec3(0.20, 0.07, 0.10) * smoothstep(0.05, 0.75, emission) * 0.35 * (0.4 + band);
        col += vec3(0.04, 0.10, 0.20) * smoothstep(-0.1, 0.6, -emission) * 0.25;
        col += vec3(0.34, 0.24, 0.18) * band * 0.06;
        // Stars, dimmed where the gas is thick.
        float veil = smoothstep(-0.25, 0.55, dust);
        vec3 stars = starLayer(d, 340.0, 0.10, 0.10) + starLayer(d, 160.0, 0.05, 0.08) * 1.4 + starLayer(d, 70.0, 0.025, 0.06) * 2.2;
        stars += starLayer(d, 520.0, 0.25 * band, 0.12) * 0.9;
        col += stars * (1.0 - veil * 0.92);
        col *= 1.0 - veil * 0.65;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new Mesh(new SphereGeometry(1, 64, 32), mat);
  mesh.scale.setScalar(1000);
  mesh.frustumCulled = false;
  return mesh;
}

/** Render the sky once into a cubemap; the scene shows it as its background at no per-frame cost. */
export function bakeSky(renderer: WebGLRenderer, seed: number, faceSize = 2048): WebGLCubeRenderTarget {
  const target = new WebGLCubeRenderTarget(faceSize, { type: HalfFloatType, generateMipmaps: false });
  target.texture.colorSpace = SRGBColorSpace;
  const scene = new Scene();
  const sky = createSky(seed);
  scene.add(sky);
  const cam = new CubeCamera(1, 5000, target);
  cam.update(renderer, scene);
  sky.geometry.dispose();
  (sky.material as ShaderMaterial).dispose();
  return target;
}
