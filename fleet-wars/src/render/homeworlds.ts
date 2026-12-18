import {
  AdditiveBlending,
  BackSide,
  Color,
  FrontSide,
  Group,
  Mesh,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import { NOISE_GLSL } from './noise.glsl';

export type PlanetStyle = 'rajia' | 'helio' | 'kundal';

/**
 * A homeworld drawn at strategic scale: a procedural planet, its atmosphere, and (for the two
 * empires) the faint bubble of home territory around it.
 */
export function createHomeworld(style: PlanetStyle, pos: Vector3, factionColor: Color, territoryRadius: number, sunDir: Vector3) {
  const group = new Group();
  group.position.copy(pos);
  const R = 150;

  const surface = new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uSun: { value: sunDir.clone().normalize() }, uStyle: { value: style === 'rajia' ? 0 : style === 'helio' ? 1 : 2 } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vObj;
      void main() {
        vObj = normalize(position);
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uSun; uniform int uStyle;
      varying vec3 vN; varying vec3 vObj;
      ${NOISE_GLSL}
      void main() {
        float rot = uTime * 0.02;
        vec3 p = vObj;
        p.xz = mat2(cos(rot), -sin(rot), sin(rot), cos(rot)) * p.xz;
        float light = clamp(dot(normalize(vN), uSun) * 1.1 + 0.08, 0.0, 1.0);
        float n = fbm(p * 2.6, 6);
        vec3 day, night;
        if (uStyle == 0) {
          // Rajia Prime: oceans, crystal-white ice caps, gold-lit cities on the night side.
          float land = smoothstep(0.02, 0.08, n);
          day = mix(vec3(0.03, 0.12, 0.30), mix(vec3(0.18, 0.32, 0.22), vec3(0.55, 0.50, 0.40), smoothstep(0.2, 0.5, n)), land);
          day = mix(day, vec3(0.9, 0.95, 1.0), smoothstep(0.78, 0.92, abs(p.y)));
          float cities = land * smoothstep(0.55, 0.85, fbm(p * 18.0, 3) + 0.4);
          night = vec3(1.0, 0.70, 0.30) * cities * 1.4;
        } else if (uStyle == 1) {
          // Helio Prime: ochre crust laced with glowing blue energy conduits.
          day = mix(vec3(0.36, 0.20, 0.10), vec3(0.70, 0.52, 0.30), smoothstep(-0.3, 0.5, n));
          float veins = pow(ridged(p * 3.2, 5), 6.0);
          day += vec3(0.25, 0.75, 1.0) * veins * 0.35;
          night = vec3(0.25, 0.80, 1.0) * veins * 1.6;
        } else {
          day = mix(vec3(0.35, 0.45, 0.42), vec3(0.85, 0.90, 0.80), smoothstep(-0.2, 0.6, n));
          night = vec3(0.6, 1.0, 0.8) * smoothstep(0.6, 0.9, n);
        }
        vec3 col = day * light + night * (1.0 - smoothstep(0.0, 0.25, light));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const planet = new Mesh(new SphereGeometry(R, 64, 32), surface);
  group.add(planet);

  const atmo = new ShaderMaterial({
    side: BackSide,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uColor: { value: style === 'rajia' ? new Color('#7fb6ff') : style === 'helio' ? new Color('#5fd8ff') : new Color('#d8ffd0') }, uSun: { value: sunDir.clone().normalize() } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vView;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vView = normalize(cameraPosition - w.xyz);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform vec3 uSun;
      varying vec3 vN; varying vec3 vView;
      void main() {
        float rim = pow(1.0 - abs(dot(normalize(vN), vView)), 2.0);
        float lit = 0.35 + 0.65 * clamp(dot(-normalize(vN), uSun) + 0.3, 0.0, 1.0);
        gl_FragColor = vec4(uColor * rim * 1.6 * lit, 1.0);
      }`,
  });
  const atmosphere = new Mesh(new SphereGeometry(R * 1.22, 48, 24), atmo);
  group.add(atmosphere);

  let territory: Mesh | null = null;
  if (territoryRadius > 0) {
    const shell = new ShaderMaterial({
      side: FrontSide,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      uniforms: { uColor: { value: factionColor.clone() }, uTime: { value: 0 }, uOpacity: { value: 1 } },
      vertexShader: /* glsl */ `
        varying vec3 vN; varying vec3 vView; varying vec3 vObj;
        void main() {
          vObj = position;
          vec4 w = modelMatrix * vec4(position, 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
          vView = normalize(cameraPosition - w.xyz);
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uTime, uOpacity;
        varying vec3 vN; varying vec3 vView; varying vec3 vObj;
        void main() {
          float rim = pow(1.0 - abs(dot(normalize(vN), vView)), 3.0);
          vec3 d = normalize(vObj);
          float lat = abs(fract(asin(d.y) / 3.14159 * 12.0) - 0.5);
          float lines = smoothstep(0.03, 0.0, lat) * 0.25;
          float scan = smoothstep(0.02, 0.0, abs(fract(d.y * 0.5 + 0.5 - uTime * 0.04) - 0.5) - 0.48) * 0.3;
          float a = rim * 0.5 + lines * rim + scan * rim;
          gl_FragColor = vec4(uColor * a * 0.55 * uOpacity, 1.0);
        }`,
    });
    territory = new Mesh(new SphereGeometry(territoryRadius, 64, 32), shell);
    group.add(territory);
  }

  return { group, surface, territory };
}
