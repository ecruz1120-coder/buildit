import {
  AdditiveBlending,
  CatmullRomCurve3,
  Color,
  DoubleSide,
  Group,
  Line,
  LineDashedMaterial,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLCubeRenderTarget,
  BufferGeometry,
  ACESFilmicToneMapping,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { FactionId, MapData } from '../data/types';
import type { GameMap, MapFront, MapHomeworld } from '../sim/mapTypes';
import { HOME_OF, sensorSources, type FogOfWar, type FogState } from '../sim/fog';
import { add, sub } from '../sim/vec';
import { applyMatrix } from '../sim/geometry';
import { CameraRig } from './cameraRig';
import { toThree } from './coords';
import { bakeSky } from './sky';
import { createNoiseVolume } from './volumeNoise';
import { createRift } from './rift';
import { createBoundary } from './boundary';
import { createReferencePlane } from './plane';
import { createHomeworld } from './homeworlds';
import { createFogHaze, MAX_FOG_SOURCES } from './fogHaze';
import { footRing, glow, keyBrackets, reticle, typeIcon } from './icons';
import { LANE_COLORS, PALETTE, ownerColor } from './palette';

export type Pickable = { kind: 'front'; id: string } | { kind: 'homeworld'; id: string };

interface FrontVisual {
  front: MapFront;
  pos: Vector3;
  group: Group;
  star: Sprite;
  icon: Sprite;
  brackets: Sprite | null;
  drop: Line;
  foot: Mesh;
  label: CSS2DObject;
  labelEl: HTMLDivElement;
  starColor: Color;
}

interface HomeVisual {
  home: MapHomeworld;
  pos: Vector3;
  group: Group;
  label: CSS2DObject;
  labelEl: HTMLDivElement;
  drop: Line;
  surface: ShaderMaterial;
  territory: Mesh | null;
}

interface LaneSegment {
  a: string;
  b: string;
  geometry: LineGeometry;
  flowGeometry: LineGeometry;
  samples: number;
  color: Color;
  kind: 'lane' | 'spur';
}

const ICON_PX = 30;
const BRACKET_PX = 46;
const RETICLE_PX = 62;
const STAR_WORLD = 300;
const FOG_FACTOR: Record<FogState, number> = { visible: 1, surveyed: 0.42, unknown: 0 };

/** sim (x, y, z) z-up → scene (x, z, -y) y-up, as a matrix. */
const SIM_TO_SCENE = new Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
const SCENE_TO_SIM = SIM_TO_SCENE.clone().invert();

function seedNumber(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return h;
}

export class Theater {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly rig: CameraRig;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private labels: CSS2DRenderer;
  private world = new Group();
  private sky: WebGLCubeRenderTarget | null = null;
  private fronts = new Map<string, FrontVisual>();
  private homes = new Map<string, HomeVisual>();
  private segments: LaneSegment[] = [];
  private laneMaterials: LineMaterial[] = [];
  private flowMaterials: LineMaterial[] = [];
  private shaderClocks: ShaderMaterial[] = [];
  private haze: ReturnType<typeof createFogHaze> | null = null;
  private plane: ReturnType<typeof createReferencePlane> | null = null;
  private reticleSprite: Sprite;
  private hoverId: string | null = null;
  private time = 0;
  private declutterTimer = 0;

  map: GameMap | null = null;
  fog: FogOfWar | null = null;
  data: MapData | null = null;
  viewSide: FactionId = 'rajian';
  reveal = false;
  selected: Pickable | null = null;
  onSelect: (p: Pickable | null) => void = () => {};

  constructor(readonly host: HTMLElement) {
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.className = 'theater-canvas';
    host.appendChild(this.renderer.domElement);

    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'theater-labels';
    host.appendChild(this.labels.domElement);

    this.camera = new PerspectiveCamera(50, 1, 20, 400000);
    this.scene.add(this.world);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new Vector2(256, 256), 0.8, 0.55, 0.32);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.rig = new CameraRig(this.camera, this.renderer.domElement, {
      minDistance: 400,
      maxDistance: 26000,
      minPitch: -1.2,
      maxPitch: 1.5,
      boundsMin: new Vector3(-1e9, -1e9, -1e9),
      boundsMax: new Vector3(1e9, 1e9, 1e9),
    });

    this.reticleSprite = new Sprite(
      new SpriteMaterial({ map: reticle(), color: '#ffffff', transparent: true, depthTest: false, depthWrite: false, blending: AdditiveBlending }),
    );
    this.reticleSprite.renderOrder = 60;
    this.reticleSprite.visible = false;
    this.scene.add(this.reticleSprite);

    this.renderer.domElement.addEventListener('click', this.onClick);
    this.renderer.domElement.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('resize', this.resize);
    this.resize();
  }

  // ───────────────────────────── building the scene ─────────────────────────────

  /** Scene-space basis for the volume's local axes (layout rotation + z-up → y-up). */
  private basisFor(map: GameMap): Matrix4 {
    const m = map.layout.matrix;
    const layout = new Matrix4().set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
    return SIM_TO_SCENE.clone().multiply(layout).multiply(SCENE_TO_SIM);
  }

  load(map: GameMap, fog: FogOfWar, data: MapData, side: FactionId): void {
    this.clear();
    this.map = map;
    this.fog = fog;
    this.data = data;
    this.viewSide = side;
    const seed = seedNumber(map.seed);

    this.sky = bakeSky(this.renderer, seed);
    this.scene.background = this.sky.texture;

    const riftCenter = toThree(map.rift.pos);
    const rift = createRift(riftCenter, map.rift.radius, createNoiseVolume(map.seed));
    this.world.add(rift.mesh);
    this.shaderClocks.push(rift.material);

    // Play volume (local frame → world).
    const c = map.volume.center;
    const volumeCenterSim = add(map.rift.pos, applyMatrix(map.layout.matrix, sub(c, map.rift.pos)));
    const volumeCenter = toThree(volumeCenterSim);
    const size = new Vector3(map.volume.size[0], map.volume.size[2], map.volume.size[1]);
    const basis = this.basisFor(map);
    const boundary = createBoundary(volumeCenter, size, basis, seed);
    this.world.add(boundary.mesh);
    this.shaderClocks.push(boundary.material);

    // Keep the camera's look-at point inside the volume's bounding box.
    const half = size.clone().multiplyScalar(0.5);
    const corners: Vector3[] = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1])
      corners.push(new Vector3(sx * half.x, sy * half.y, sz * half.z).applyMatrix4(basis).add(volumeCenter));
    this.rig.limits.boundsMin.set(Math.min(...corners.map((v) => v.x)), Math.min(...corners.map((v) => v.y)), Math.min(...corners.map((v) => v.z)));
    this.rig.limits.boundsMax.set(Math.max(...corners.map((v) => v.x)), Math.max(...corners.map((v) => v.y)), Math.max(...corners.map((v) => v.z)));

    this.plane = createReferencePlane(new Vector3(riftCenter.x, riftCenter.y, riftCenter.z), 12000);
    this.world.add(this.plane.mesh);

    this.haze = createFogHaze(volumeCenter, size, basis, map.seed);
    this.world.add(this.haze.points);
    this.shaderClocks.push(this.haze.material);

    // The homeworld suns sit off toward the Rift so each planet shows a lit and a night side.
    for (const h of map.homeworlds) this.buildHomeworld(h, riftCenter);
    for (const f of map.fronts) this.buildFront(f);
    this.buildLanes(map);
    this.refreshFog();

    const own = this.homes.get(HOME_OF[side])!;
    const toward = riftCenter.clone().sub(own.pos).setY(0).normalize();
    const yaw = Math.atan2(-toward.x, -toward.z);
    this.rig.set(own.pos.clone().lerp(riftCenter, 0.28), 9500, yaw, 0.62);
  }

  private buildHomeworld(h: MapHomeworld, riftCenter: Vector3): void {
    const pos = toThree(h.pos);
    const style = h.id;
    const color = h.faction === 'rajian' ? PALETTE.rajian : h.faction === 'helian' ? PALETTE.helian : PALETTE.kundal;
    const sunDir = riftCenter.clone().sub(pos).normalize().add(new Vector3(0.3, 0.45, 0.2)).normalize();
    const radius = h.id === 'kundal' ? 0 : this.map!.homeRadius;
    const built = createHomeworld(style, pos, color, radius, sunDir);
    this.world.add(built.group);
    this.shaderClocks.push(built.surface);
    if (built.territory) this.shaderClocks.push(built.territory.material as ShaderMaterial);

    const drop = this.dropLine(pos, color);
    this.world.add(drop);

    const el = document.createElement('div');
    el.className = `label home ${h.faction}`;
    el.innerHTML = `<span class="name">${h.name}</span><span class="sub">${h.system} system${h.id === 'kundal' ? ' · hidden until the final phase' : ''}</span>`;
    const label = new CSS2DObject(el);
    label.position.copy(pos);
    label.center.set(0.5, -0.9);
    this.world.add(label);
    this.homes.set(h.id, { home: h, pos, group: built.group, label, labelEl: el, drop, surface: built.surface, territory: built.territory });
  }

  private dropLine(pos: Vector3, color: Color): Line {
    const planeY = toThree(this.map!.rift.pos).y;
    const geo = new BufferGeometry().setFromPoints([pos, new Vector3(pos.x, planeY, pos.z)]);
    const below = pos.y < planeY;
    const mat = new LineDashedMaterial({
      color: color.clone().lerp(PALETTE.dropLine, 0.55),
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      dashSize: below ? 60 : 1e6,
      gapSize: below ? 70 : 0,
    });
    const line = new Line(geo, mat);
    line.computeLineDistances();
    return line;
  }

  private buildFront(f: MapFront): void {
    const pos = toThree(f.pos);
    const group = new Group();
    group.position.copy(pos);

    // Each front is a star system: a star of its own colour at the heart of the icon.
    const starColor = new Color().setHSL(0.08 + ((seedNumber(f.id + this.map!.seed) % 100) / 100) * 0.55, 0.55, 0.78);
    const star = new Sprite(new SpriteMaterial({ map: glow(), color: starColor, transparent: true, depthWrite: false, blending: AdditiveBlending }));
    star.scale.setScalar(STAR_WORLD);
    star.renderOrder = 30;
    group.add(star);

    const icon = new Sprite(new SpriteMaterial({ map: typeIcon(f.type), color: ownerColor(f.owner), transparent: true, depthWrite: false, depthTest: false }));
    icon.renderOrder = 40;
    group.add(icon);

    let brackets: Sprite | null = null;
    if (f.key) {
      brackets = new Sprite(new SpriteMaterial({ map: keyBrackets(), color: '#ffffff', transparent: true, depthWrite: false, depthTest: false, opacity: 0.85 }));
      brackets.renderOrder = 41;
      group.add(brackets);
    }
    this.world.add(group);

    const drop = this.dropLine(pos, ownerColor(f.owner));
    this.world.add(drop);
    const planeY = toThree(this.map!.rift.pos).y;
    const foot = new Mesh(
      new PlaneGeometry(170, 170),
      new MeshBasicMaterial({ map: footRing(), color: PALETTE.dropLine, transparent: true, opacity: 0.45, depthWrite: false, side: DoubleSide }),
    );
    foot.rotation.x = -Math.PI / 2;
    foot.position.set(pos.x, planeY, pos.z);
    this.world.add(foot);

    const el = document.createElement('div');
    el.className = `label front${f.key ? ' key' : ''}`;
    const label = new CSS2DObject(el);
    label.position.copy(pos);
    label.center.set(0.5, -0.55);
    this.world.add(label);

    this.fronts.set(f.id, { front: f, pos, group, star, icon, brackets, drop, foot, label, labelEl: el, starColor });
  }

  private posOf(id: string): Vector3 {
    return (this.fronts.get(id)?.pos ?? this.homes.get(id)!.pos).clone();
  }

  private buildLanes(map: GameMap): void {
    const resolution = new Vector2(this.host.clientWidth, this.host.clientHeight);
    for (const lane of map.lanes) {
      const chain = ['rajia', ...lane.order, 'helio'];
      const curve = new CatmullRomCurve3(chain.map((id) => this.posOf(id)), false, 'centripetal', 0.5);
      const color = LANE_COLORS[lane.id];
      const base = new LineMaterial({ linewidth: 2.4, vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending, resolution });
      const flow = new LineMaterial({
        linewidth: 3.2,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        dashed: true,
        dashSize: 140,
        gapSize: 520,
        resolution,
      });
      this.laneMaterials.push(base);
      this.flowMaterials.push(flow);
      const n = chain.length - 1;
      for (let i = 0; i < n; i++) {
        const samples = 28;
        const pts: number[] = [];
        for (let s = 0; s <= samples; s++) {
          const p = curve.getPoint((i + s / samples) / n);
          pts.push(p.x, p.y, p.z);
        }
        const geometry = new LineGeometry();
        geometry.setPositions(pts);
        const flowGeometry = new LineGeometry();
        flowGeometry.setPositions(pts);
        const l = new Line2(geometry, base);
        const lf = new Line2(flowGeometry, flow);
        lf.computeLineDistances();
        l.renderOrder = 10;
        lf.renderOrder = 11;
        this.world.add(l, lf);
        this.segments.push({ a: chain[i], b: chain[i + 1], geometry, flowGeometry, samples, color, kind: 'lane' });
      }
    }
    // Helian spurs out to the deep-space fronts: slow, so drawn thin and dashed.
    const spurMat = new LineMaterial({ linewidth: 1.4, vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending, dashed: true, dashSize: 90, gapSize: 110, resolution });
    this.laneMaterials.push(spurMat);
    for (const link of map.links.filter((l) => l.kind === 'spur')) {
      const a = this.posOf(link.a), b = this.posOf(link.b);
      const samples = 12;
      const pts: number[] = [];
      for (let s = 0; s <= samples; s++) {
        const p = a.clone().lerp(b, s / samples);
        pts.push(p.x, p.y, p.z);
      }
      const geometry = new LineGeometry();
      geometry.setPositions(pts);
      const l = new Line2(geometry, spurMat);
      l.computeLineDistances();
      l.renderOrder = 10;
      this.world.add(l);
      this.segments.push({ a: link.a, b: link.b, geometry, flowGeometry: geometry, samples, color: PALETTE.spur, kind: 'spur' });
    }
  }

  // ───────────────────────────── fog of war ─────────────────────────────

  stateOf(id: string): FogState {
    if (this.reveal) return 'visible';
    return this.fog?.[this.viewSide].get(id) ?? 'unknown';
  }

  /** Re-apply the viewing side's fog to every visual. Call after fog, side or reveal changes. */
  refreshFog(): void {
    for (const v of this.fronts.values()) {
      const s = this.stateOf(v.front.id);
      const k = FOG_FACTOR[s];
      const shown = s !== 'unknown';
      v.group.visible = v.drop.visible = v.foot.visible = v.label.visible = shown;
      v.labelEl.style.display = shown ? '' : 'none';
      // Surveyed fronts show as last seen: dimmed and desaturated.
      const owner = ownerColor(v.front.owner).clone();
      if (s === 'surveyed') owner.lerp(new Color('#6d7890'), 0.55);
      (v.icon.material as SpriteMaterial).color.copy(owner);
      (v.icon.material as SpriteMaterial).opacity = s === 'surveyed' ? 0.6 : 1;
      (v.star.material as SpriteMaterial).color.copy(v.starColor).multiplyScalar(0.15 + 0.45 * k);
      if (v.brackets) (v.brackets.material as SpriteMaterial).opacity = 0.35 + 0.5 * k;
      (v.drop.material as LineDashedMaterial).opacity = 0.15 + 0.3 * k;
      v.labelEl.classList.toggle('surveyed', s === 'surveyed');
      v.labelEl.innerHTML = this.labelHtml(v.front, s);
    }
    for (const v of this.homes.values()) {
      const s = this.stateOf(v.home.id);
      const hiddenKundal = v.home.id === 'kundal' && !this.reveal;
      const shown = s !== 'unknown' && !hiddenKundal;
      v.group.visible = v.label.visible = v.drop.visible = shown;
      v.labelEl.style.display = shown ? '' : 'none';
    }
    for (const seg of this.segments) this.colourSegment(seg);
    this.updateHaze();
    if (this.selected && this.stateOf(this.selected.id) === 'unknown') this.select(null);
  }

  private labelHtml(f: MapFront, s: FogState): string {
    const type = this.data!.frontTypes[f.type].label;
    const lane = f.lane ? `${this.map!.lanes.find((l) => l.id === f.lane)!.name.split(' ')[0]} ${f.laneSlot}` : 'Deep space';
    return `<span class="name">${f.name}</span><span class="sub">${f.id} · ${type} · ${lane}${s === 'surveyed' ? ' · last seen' : ''}</span>`;
  }

  private colourSegment(seg: LaneSegment): void {
    const fa = FOG_FACTOR[this.stateOf(seg.a)];
    const fb = FOG_FACTOR[this.stateOf(seg.b)];
    const cols: number[] = [];
    const flowCols: number[] = [];
    const strength = seg.kind === 'spur' ? 0.55 : 0.75;
    for (let s = 0; s <= seg.samples; s++) {
      const u = s / seg.samples;
      let k: number;
      if (fa > 0 && fb > 0) k = fa + (fb - fa) * u;
      else if (fa > 0) k = fa * Math.max(0, 1 - u / 0.4); // a known route fades into the unknown
      else if (fb > 0) k = fb * Math.max(0, 1 - (1 - u) / 0.4);
      else k = 0;
      const c = seg.color.clone().multiplyScalar(k * strength);
      cols.push(c.r, c.g, c.b);
      const cf = seg.color.clone().lerp(new Color('#ffffff'), 0.35).multiplyScalar(k * 0.9);
      flowCols.push(cf.r, cf.g, cf.b);
    }
    seg.geometry.setColors(cols);
    if (seg.flowGeometry !== seg.geometry) seg.flowGeometry.setColors(flowCols);
  }

  private updateHaze(): void {
    if (!this.haze || !this.map || !this.data) return;
    const u = this.haze.material.uniforms;
    u.uStrength.value = this.reveal ? 0 : 1;
    this.haze.points.visible = !this.reveal;
    const vis = u.uVisible.value as { set: (x: number, y: number, z: number, w: number) => void }[];
    const sur = u.uSurveyed.value as { set: (x: number, y: number, z: number, w: number) => void }[];
    const sources = sensorSources(this.map, this.data, this.viewSide);
    let n = 0;
    for (const s of sources.slice(0, MAX_FOG_SOURCES)) {
      const p = toThree(s.pos);
      vis[n++].set(p.x, p.y, p.z, s.radius);
    }
    u.uVisibleCount.value = n;
    let m = 0;
    for (const f of this.map.fronts) {
      if (m >= MAX_FOG_SOURCES) break;
      if (this.fog?.[this.viewSide].get(f.id) === 'surveyed') {
        const p = toThree(f.pos);
        sur[m++].set(p.x, p.y, p.z, 1100);
      }
    }
    u.uSurveyedCount.value = m;
  }

  setViewSide(side: FactionId): void {
    this.viewSide = side;
    this.refreshFog();
  }

  setReveal(on: boolean): void {
    this.reveal = on;
    this.refreshFog();
  }

  // ───────────────────────────── selection ─────────────────────────────

  /** Screen position of a pickable, in CSS pixels relative to the canvas, or null if hidden. */
  screenPosition(id: string): { x: number; y: number } | null {
    const p = this.fronts.get(id)?.pos ?? this.homes.get(id)?.pos;
    if (!p) return null;
    const v = p.clone().project(this.camera);
    if (v.z > 1) return null;
    const w = this.renderer.domElement.clientWidth, h = this.renderer.domElement.clientHeight;
    return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
  }

  pickables(): Pickable[] {
    const out: Pickable[] = [];
    for (const [id] of this.fronts) if (this.stateOf(id) !== 'unknown') out.push({ kind: 'front', id });
    for (const [id, v] of this.homes) {
      if (this.stateOf(id) === 'unknown') continue;
      if (v.home.id === 'kundal' && !this.reveal) continue;
      out.push({ kind: 'homeworld', id });
    }
    return out;
  }

  /** Nearest selectable thing within reach of a screen point. Unknown fronts cannot be targeted. */
  pickAt(x: number, y: number): Pickable | null {
    let best: Pickable | null = null;
    let bestD = 26;
    for (const p of this.pickables()) {
      const s = this.screenPosition(p.id);
      if (!s) continue;
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  select(p: Pickable | null): void {
    this.selected = p;
    for (const v of this.fronts.values()) v.labelEl.classList.toggle('selected', p?.id === v.front.id);
    for (const v of this.homes.values()) v.labelEl.classList.toggle('selected', p?.id === v.home.id);
    this.onSelect(p);
  }

  focusOn(id: string): void {
    const p = this.fronts.get(id)?.pos ?? this.homes.get(id)?.pos;
    if (p) this.rig.focus(p, Math.min(this.rig.distance, 5200));
  }

  private onClick = (e: MouseEvent) => {
    if (e.button !== 0 || e.altKey) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    this.select(this.pickAt(e.clientX - r.left, e.clientY - r.top));
  };

  private onPointerMove = (e: PointerEvent) => {
    const r = this.renderer.domElement.getBoundingClientRect();
    const hit = this.pickAt(e.clientX - r.left, e.clientY - r.top);
    this.hoverId = hit?.id ?? null;
    this.renderer.domElement.style.cursor = hit ? 'pointer' : '';
  };

  // ───────────────────────────── frame loop ─────────────────────────────

  private pxToWorld(pos: Vector3, px: number): number {
    const d = this.camera.position.distanceTo(pos);
    const h = this.renderer.domElement.clientHeight || 1;
    return (px * 2 * d * Math.tan((this.camera.fov * Math.PI) / 360)) / h;
  }

  frame(dt: number): void {
    this.time += dt;
    this.rig.update(dt);
    for (const m of this.shaderClocks) if (m.uniforms?.uTime) m.uniforms.uTime.value = this.time;
    for (const m of this.flowMaterials) m.dashOffset -= dt * 380;

    const camDist = this.rig.distance;
    for (const v of this.fronts.values()) {
      if (!v.group.visible) continue;
      const hover = this.hoverId === v.front.id;
      const pulse = v.front.key ? 1 + Math.sin(this.time * 2.2 + v.pos.x) * 0.05 : 1;
      v.icon.scale.setScalar(this.pxToWorld(v.pos, ICON_PX * (hover ? 1.3 : 1) * pulse));
      if (v.brackets) v.brackets.scale.setScalar(this.pxToWorld(v.pos, BRACKET_PX * (hover ? 1.3 : 1)));
      // Labels thin out as the view pulls back; key fronts and the selection always show.
      const d = this.camera.position.distanceTo(v.pos);
      const sel = this.selected?.id === v.front.id;
      const fade = v.front.key || sel || hover ? 1 : Math.min(1, Math.max(0, (17000 - d) / 5000));
      v.labelEl.style.opacity = String(fade * (v.labelEl.classList.contains('surveyed') ? 0.7 : 1));
      v.labelEl.classList.toggle('near', d < 7500 || sel || hover);
    }
    this.declutterTimer -= dt;
    if (this.declutterTimer <= 0) {
      this.declutterTimer = 0.12;
      this.declutter();
    }
    if (this.selected) {
      const p = this.fronts.get(this.selected.id)?.pos ?? this.homes.get(this.selected.id)?.pos;
      if (p) {
        this.reticleSprite.visible = true;
        this.reticleSprite.position.copy(p);
        const px = this.selected.kind === 'homeworld' ? RETICLE_PX * 1.6 : RETICLE_PX;
        this.reticleSprite.scale.setScalar(Math.max(this.pxToWorld(p, px), this.selected.kind === 'homeworld' ? 420 : 0));
        (this.reticleSprite.material as SpriteMaterial).rotation = this.time * 0.6;
      }
    } else this.reticleSprite.visible = false;
    if (this.haze) this.haze.material.uniforms.uScale.value = this.renderer.domElement.clientHeight / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    if (this.plane) this.plane.material.uniforms.uOpacity.value = Math.min(1, 0.55 + camDist / 20000);

    this.composer.render();
    this.labels.render(this.scene, this.camera);
  }

  /** Hide labels that would overlap a more important one: selection, hover, homeworlds, key fronts, the rest. */
  private declutter(): void {
    type Entry = { el: HTMLDivElement; x: number; y: number; w: number; h: number; prio: number; depth: number };
    const entries: Entry[] = [];
    const add = (id: string, el: HTMLDivElement, pos: Vector3, base: number) => {
      if (el.style.display === 'none') return;
      const s = this.screenPosition(id);
      if (!s) return;
      const sel = this.selected?.id === id, hover = this.hoverId === id;
      const prio = sel ? 100 : hover ? 90 : base;
      entries.push({ el, x: s.x, y: s.y + 26, w: el.offsetWidth || 80, h: el.offsetHeight || 16, prio, depth: this.camera.position.distanceTo(pos) });
    };
    for (const [id, v] of this.homes) add(id, v.labelEl, v.pos, id === HOME_OF[this.viewSide] ? 60 : id === 'kundal' ? 35 : 50);
    for (const [id, v] of this.fronts) add(id, v.labelEl, v.pos, v.front.key ? 40 : 10);
    entries.sort((a, b) => b.prio - a.prio || a.depth - b.depth);
    const placed: Entry[] = [];
    for (const e of entries) {
      const clash = placed.some((p) => Math.abs(p.x - e.x) * 2 < p.w + e.w && Math.abs(p.y - e.y) * 2 < p.h + e.h);
      e.el.classList.toggle('culled', clash);
      if (!clash) placed.push(e);
    }
  }

  private resize = () => {
    const w = this.host.clientWidth || window.innerWidth;
    const h = this.host.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w, h);
    this.labels.setSize(w, h);
    for (const m of [...this.laneMaterials, ...this.flowMaterials]) m.resolution.set(w, h);
  };

  private clear(): void {
    this.select(null);
    for (const child of [...this.world.children]) this.world.remove(child);
    this.sky?.dispose();
    this.sky = null;
    this.scene.background = null;
    for (const el of this.labels.domElement.querySelectorAll('.label')) el.remove();
    this.fronts.clear();
    this.homes.clear();
    this.segments = [];
    this.laneMaterials = [];
    this.flowMaterials = [];
    this.shaderClocks = [];
    this.haze = null;
    this.plane = null;
  }
}
