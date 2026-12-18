import { BackSide, BoxGeometry, Matrix4, Mesh, NormalBlending, ShaderMaterial, Vector3 } from 'three';
import { NOISE_GLSL } from './noise.glsl';

/**
 * The edge of the play volume: walls of dark gas that thicken toward the boundary. Seen from
 * inside, the far walls read as a cloud bank; nothing beyond can be entered or selected.
 * `basis` maps the volume's local axes into the scene (the layout rotation, already z-up → y-up).
 */
export function createBoundary(center: Vector3, size: Vector3, basis: Matrix4, seed: number) {
  const mat = new ShaderMaterial({
    side: BackSide,
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uHalf: { value: size.clone().multiplyScalar(0.5) },
      uSeed: { value: (seed % 503) * 0.29 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocal;
      varying vec3 vWorld;
      void main() {
        vLocal = position;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uSeed;
      uniform vec3 uHalf;
      varying vec3 vLocal;
      varying vec3 vWorld;
      ${NOISE_GLSL}
      void main() {
        vec3 q = vWorld / 5200.0 + uSeed;
        float warp = fbm(q * 0.7 + uTime * 0.004, 2);
        float n = fbm(q * 1.3 + warp, 4);
        float clump = smoothstep(-0.35, 0.65, n);
        // Thicker where the view grazes a wall: the cloud bank reads as a volume.
        vec3 rd = normalize(vWorld - cameraPosition);
        vec3 a = abs(vLocal) / uHalf;
        vec3 nrm = step(max(a.yzx, a.zxy), a) * sign(vLocal);
        float graze = 1.0 - abs(dot(rd, normalize(nrm)));
        float alpha = clamp(0.38 + 0.42 * clump + 0.25 * graze, 0.0, 0.92);
        vec3 col = mix(vec3(0.006, 0.008, 0.016), vec3(0.032, 0.022, 0.034), clump);
        col += vec3(0.10, 0.045, 0.04) * pow(max(n, 0.0), 3.0) * 0.35;
        // A faint seam where two walls meet, so the volume's edges are legible.
        float edge = smoothstep(0.985, 1.0, a.x + a.y + a.z - min(a.x, min(a.y, a.z)) - 1.0 + 0.0);
        col += vec3(0.08, 0.10, 0.16) * edge * 0.2;
        gl_FragColor = vec4(col, alpha);
      }`,
  });
  const mesh = new Mesh(new BoxGeometry(size.x, size.y, size.z, 1, 1, 1), mat);
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(basis).setPosition(center);
  mesh.renderOrder = -50;
  return { mesh, material: mat };
}
