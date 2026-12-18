import { DoubleSide, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from 'three';

/**
 * The faint reference plane at the Void Rift's height. Rings every 1,000 ly around the Rift and
 * a fine 500 ly grid let height and distance read at a glance; it fades out with distance.
 */
export function createReferencePlane(center: Vector3, extent: number) {
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    uniforms: { uCenter: { value: center.clone() }, uExtent: { value: extent }, uOpacity: { value: 1 } },
    extensions: {} as never,
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uCenter;
      uniform float uExtent, uOpacity;
      varying vec3 vWorld;
      float gridLine(float v, float step, float width) {
        float d = abs(fract(v / step - 0.5) - 0.5) * step;
        float w = fwidth(v) * width;
        return 1.0 - smoothstep(0.0, w, d);
      }
      void main() {
        vec2 p = vWorld.xz - uCenter.xz;
        float r = length(p);
        float fade = smoothstep(uExtent, uExtent * 0.35, r);
        float rings = gridLine(r, 1000.0, 1.4);
        float major = gridLine(r, 5000.0, 2.2);
        float fine = max(gridLine(p.x, 500.0, 1.0), gridLine(p.y, 500.0, 1.0));
        float ang = atan(p.y, p.x);
        float spokes = gridLine(ang * r, 3.14159265 * 2.0 * r / 12.0, 1.0) * smoothstep(600.0, 1400.0, r);
        // Fade the grid near the camera's horizon so it never turns to moire.
        vec3 v = normalize(cameraPosition - vWorld);
        float graze = smoothstep(0.02, 0.25, abs(v.y));
        vec3 col = vec3(0.24, 0.36, 0.56);
        float a = (rings * 0.22 + major * 0.25 + fine * 0.05 + spokes * 0.07) * fade * graze;
        a += smoothstep(1100.0, 0.0, r) * 0.04;
        gl_FragColor = vec4(col, a * uOpacity);
      }`,
  });
  const mesh = new Mesh(new PlaneGeometry(extent * 2, extent * 2, 1, 1), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(center.x, center.y, center.z);
  mesh.renderOrder = -10;
  return { mesh, material: mat };
}
