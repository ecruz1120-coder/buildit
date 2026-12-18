import { AdditiveBlending, BackSide, BoxGeometry, Data3DTexture, Mesh, ShaderMaterial, Vector3 } from 'three';

/**
 * The Void Rift: a ray-marched nebula about 1,000 ly in radius with a dark, hollow heart.
 * Fleets hide in it and debris damages them; it should look dense, turbulent and dangerous.
 * Density comes from a pre-computed noise volume, so the march is a few texture reads per step.
 */
export function createRift(center: Vector3, radius: number, noise: Data3DTexture) {
  const extent = radius * 1.45;
  const mat = new ShaderMaterial({
    side: BackSide,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uCenter: { value: center.clone() },
      uRadius: { value: radius },
      uExtent: { value: extent },
      uNoise: { value: noise },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      precision highp sampler3D;
      uniform float uTime, uRadius, uExtent;
      uniform vec3 uCenter;
      uniform sampler3D uNoise;
      varying vec3 vWorld;
      float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      vec2 boxHit(vec3 ro, vec3 rd, float e) {
        vec3 inv = 1.0 / rd;
        vec3 t0 = (vec3(-e) - ro) * inv, t1 = (vec3(e) - ro) * inv;
        vec3 tmin = min(t0, t1), tmax = max(t0, t1);
        return vec2(max(max(tmin.x, tmin.y), tmin.z), min(min(tmax.x, tmax.y), tmax.z));
      }
      vec4 density(vec3 p) {
        float r = length(p) / uRadius;
        vec3 q = p / (uExtent * 2.0);
        // Differential swirl: the core turns faster than the rim.
        float ang = uTime * 0.03 * (1.5 - min(r, 1.4));
        float c = cos(ang), s = sin(ang);
        q.xz = mat2(c, -s, s, c) * q.xz;
        vec4 n = texture(uNoise, q + 0.5);
        vec4 d2 = texture(uNoise, q * 2.7 + vec3(0.31, uTime * 0.002, 0.17));
        float cloud = smoothstep(0.5, 0.88, n.r + (d2.a - 0.5) * 0.3);
        float fil = pow(max(n.g * 0.6 + d2.g * 0.55 - 0.66, 0.0), 1.4) * 3.6;
        float shell = smoothstep(1.3, 0.72, r) * smoothstep(0.16, 0.6, r);
        float heat = smoothstep(0.6, 0.2, r);
        return vec4(shell * (cloud * 0.75 + fil), heat, r, n.b);
      }
      void main() {
        vec3 ro = cameraPosition - uCenter;
        vec3 rd = normalize(vWorld - cameraPosition);
        vec2 t = boxHit(ro, rd, uExtent);
        t.x = max(t.x, 0.0);
        if (t.y <= t.x) discard;
        const int STEPS = 48;
        float dt = (t.y - t.x) / float(STEPS);
        float jitter = hash12(gl_FragCoord.xy + fract(uTime));
        vec3 col = vec3(0.0);
        float trans = 1.0;
        for (int i = 0; i < STEPS; i++) {
          vec3 p = ro + rd * (t.x + (float(i) + jitter) * dt);
          if (dot(p, p) > uRadius * uRadius * 1.8) continue;
          vec4 d = density(p);
          if (d.x < 0.003) continue;
          float a = 1.0 - exp(-d.x * dt / uRadius * 2.2);
          vec3 c = mix(vec3(0.20, 0.04, 0.36), vec3(0.85, 0.20, 0.52), smoothstep(0.35, 1.2, d.x));
          c = mix(c, vec3(0.22, 0.82, 1.0), smoothstep(0.85, 1.2, d.z) * 0.6 * d.w);
          c += vec3(0.9, 0.5, 1.0) * d.y * d.x * 0.35;
          col += trans * a * c;
          trans *= 1.0 - a;
          if (trans < 0.03) break;
        }
        // The dark heart: a faint event-horizon rim around the hollow core.
        vec3 pc = ro + rd * max(0.0, -dot(ro, rd));
        float rc = length(pc) / uRadius;
        col += vec3(0.6, 0.35, 1.0) * smoothstep(0.03, 0.0, abs(rc - 0.12)) * 0.35;
        gl_FragColor = vec4(col * 0.62, 1.0);
      }`,
  });
  const mesh = new Mesh(new BoxGeometry(extent * 2, extent * 2, extent * 2), mat);
  mesh.position.copy(center);
  mesh.renderOrder = 5;
  return { mesh, material: mat };
}
