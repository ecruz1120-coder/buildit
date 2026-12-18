/**
 * The system view (spec: Worlds and colonization; designer: every system can be entered). The
 * star and everything in orbit around it: planets, moons, belts, station sites, colonies and
 * stations, with expeditions flying out to them. Orbits are drawn on a log scale so a system's
 * inner worlds and far giants share the screen. Click a body to see its world panel: class,
 * population, habitability, ratings, buildings and queues, and the orders to settle or build.
 */
import {
  AdditiveBlending,
  AmbientLight,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  OctahedronGeometry,
  PerspectiveCamera,
  PointLight,
  Points,
  PointsMaterial,
  Raycaster,
  RingGeometry,
  Scene,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
  DoubleSide,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { FactionId, MapData, StockKey } from '../data/types';
import type { Body, SystemBodies } from '../sim/bodies';
import type { Economy, Settlement } from '../sim/economy';
import type { Fleet, Forces } from '../sim/forces';
import type { Frontier, GroundBattle, GroundForce } from '../sim/frontier';
import { glow } from '../render/icons';
import type { Research } from '../sim/research';
import { el, escapeHtml, fmt } from './dom';

const SURFACE: Record<string, string> = {
  volcanic: '#c2562e', rocky: '#9c8f84', desert: '#d1a86a', terran: '#4f9a6a', ocean: '#3a78c9', ice: '#cfe3f0', gas: '#d9b98a', ice_giant: '#7fb4d9', belt: '#8c8478', station: '#e8eef8',
};
const SIDE_COLOR: Record<FactionId, string> = { rajian: '#ffb648', helian: '#46c8ff' };
const UNIT_LABEL: Record<string, string> = { scout: 'scouts', infiltrator: 'infiltrators', defender: 'defenders', militia: 'militia', creature: 'creatures' };
const DONE: Record<string, string> = { land: 'Troops landing.', scout: 'Scouts sent down.', lure: 'Energy surge vented.', embark: 'Troops aboard.', disembark: 'Troops ashore.', train: 'Training queued.' };

export const big = (n: number): string => {
  const a = Math.abs(n);
  if (a >= 1e12) return `${fmt(n / 1e12, 1)}T`;
  if (a >= 1e9) return `${fmt(n / 1e9, 1)}B`;
  if (a >= 1e6) return `${fmt(n / 1e6, 1)}M`;
  if (a >= 1e4) return `${fmt(n / 1e3, 0)}k`;
  return fmt(n, a < 10 ? 1 : 0);
};

interface Drawn {
  body: Body;
  mesh: Mesh | Points | Sprite;
  radius: number;
  size: number;
  label: CSS2DObject;
}

export class SystemView {
  readonly root: HTMLElement;
  private renderer: WebGLRenderer;
  private labels: CSS2DRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(45, 1, 0.1, 5000);
  private controls: OrbitControls;
  private group = new Group();
  private drawn: Drawn[] = [];
  private shipMarks = new Group();
  private sb: SystemBodies | null = null;
  private node = '';
  private sys = -1;
  private selected = -1;
  private lastPanel = '';
  private ray = new Raycaster();
  private toastTimer = 0;
  /** Ground war and Astrovalents (milestone 5). */
  frontier: Frontier | null = null;
  /** Science-ship studies (milestone 6). */
  research: Research | null = null;
  onClose: () => void = () => {};

  constructor(
    private eco: Economy,
    private forces: Forces,
    private side: FactionId,
    private data: MapData,
  ) {
    this.root = el(`
      <div class="system-view hidden">
        <div class="sv-canvas"></div>
        <div class="sv-head panel"><div class="t"></div><button class="btn" data-a="back" title="Back to the region map (Esc)">Region map <kbd>Esc</kbd></button></div>
        <div class="sv-list panel"></div>
        <div class="sv-panel panel"></div>
        <div class="sv-toast panel" style="opacity:0"></div>
      </div>`);
    this.renderer = new WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setClearColor('#02030a');
    const host = this.root.querySelector('.sv-canvas')!;
    host.appendChild(this.renderer.domElement);
    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'sv-labels';
    host.appendChild(this.labels.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 600;
    this.scene.add(new AmbientLight('#6a7a9a', 0.55));
    this.scene.add(this.group, this.shipMarks);
    this.renderer.domElement.addEventListener('click', (e) => this.pick(e));
    this.root.addEventListener('click', (e) => this.onClick(e));
  }

  get open(): boolean {
    return this.sys >= 0;
  }

  dispose(): void {
    this.renderer.dispose();
    this.root.remove();
  }

  show(node: string, sys: number): void {
    this.node = node;
    this.sys = sys;
    this.sb = this.eco.bodies(node, sys);
    this.build();
    const s = this.eco.settlementAt(node, sys);
    const target = s?.body ?? this.sb.bodies.find((b) => b.world || b.site)?.index ?? -1;
    this.selected = target;
    this.camera.position.set(0, 90, 150);
    this.controls.target.set(0, 0, 0);
    this.root.classList.remove('hidden');
    this.lastPanel = '';
    this.resize();
  }

  close(): void {
    this.sys = -1;
    this.root.classList.add('hidden');
    for (const d of this.drawn) d.label.element.remove();
    this.onClose();
  }

  key(e: KeyboardEvent): boolean {
    if (!this.open) return false;
    if (e.code === 'Escape' || e.code === 'Backspace') {
      this.close();
      return true;
    }
    return false;
  }

  // ───────────────────────────── scene ─────────────────────────────

  /** Log scale from AU to scene units, so near and far bodies share the screen. */
  private scale(au: number): number {
    const sb = this.sb!;
    const planets = sb.bodies.filter((b) => b.parent < 0);
    const a0 = Math.max(0.05, Math.min(...planets.map((b) => b.orbitAU), 1) * 0.6);
    const amax = Math.max(...planets.map((b) => b.orbitAU), a0 * 4);
    return 14 + (86 * Math.log10(1 + au / a0)) / Math.log10(1 + amax / a0);
  }

  private build(): void {
    for (const d of this.drawn) d.label.element.remove();
    this.group.clear();
    this.drawn = [];
    const sb = this.sb!;
    const sys = this.eco.systemsOf(this.node)[this.sys];
    const starColor = new Color(this.data.clusters.starClasses[sb.star]?.color ?? '#ffffff');
    const star = new Mesh(new SphereGeometry(4 + Math.min(4, Math.log10(1 + sb.luminosity) * 1.5), 32, 18), new MeshBasicMaterial({ color: starColor }));
    this.group.add(star);
    const halo = new Sprite(new SpriteMaterial({ map: glow(), color: starColor, transparent: true, blending: AdditiveBlending, depthWrite: false }));
    halo.scale.setScalar(40);
    this.group.add(halo);
    const light = new PointLight(starColor.clone().lerp(new Color('#ffffff'), 0.5), 2.2, 0, 0);
    this.group.add(light);
    // The habitable zone, faintly.
    const [hz0, hz1] = sb.habitableZone;
    const zone = new Mesh(new RingGeometry(this.scale(hz0), this.scale(hz1), 96), new MeshBasicMaterial({ color: '#3f8f6a', transparent: true, opacity: 0.07, side: DoubleSide, depthWrite: false }));
    zone.rotation.x = -Math.PI / 2;
    this.group.add(zone);
    for (const b of sb.bodies) {
      const parent = b.parent >= 0 ? this.drawn.find((d) => d.body.index === b.parent) : undefined;
      let size: number, radius: number, mesh: Mesh | Points | Sprite;
      if (b.kind === 'belt') {
        radius = this.scale(b.orbitAU);
        size = 0;
        const pts: number[] = [];
        for (let i = 0; i < 900; i++) {
          const a = (i / 900) * Math.PI * 2 + Math.sin(i * 12.9898) * 0.02;
          const r = radius + Math.sin(i * 78.233) * 2.2;
          pts.push(Math.cos(a) * r, Math.sin(i * 3.7) * 0.6, Math.sin(a) * r);
        }
        const g = new BufferGeometry();
        g.setAttribute('position', new Float32BufferAttribute(pts, 3));
        mesh = new Points(g, new PointsMaterial({ color: SURFACE.belt, size: 0.5, sizeAttenuation: true }));
      } else if (b.kind === 'site') {
        size = 1.1;
        radius = parent ? parent.size * 2.2 + 2 : this.scale(b.orbitAU);
        mesh = new Mesh(new OctahedronGeometry(size), new MeshLambertMaterial({ color: SURFACE.station, emissive: new Color('#223044') }));
      } else {
        size = b.kind === 'moon' ? 0.35 + b.radius * 0.6 : 0.8 + Math.log2(1 + b.radius) * 0.95;
        radius = b.kind === 'moon' && parent ? parent.size * 1.7 + 1.2 + (b.index % 6) * 0.9 : this.scale(b.orbitAU);
        mesh = new Mesh(new SphereGeometry(size, 24, 14), new MeshLambertMaterial({ color: SURFACE[b.type] ?? '#888888' }));
      }
      // Orbit line.
      if (b.kind !== 'belt' && (b.parent < 0 || b.kind === 'site')) {
        const pts: number[] = [];
        for (let i = 0; i <= 128; i++) pts.push(Math.cos((i / 128) * Math.PI * 2) * radius, 0, Math.sin((i / 128) * Math.PI * 2) * radius);
        const g = new BufferGeometry();
        g.setAttribute('position', new Float32BufferAttribute(pts, 3));
        const line = new Line(g, new LineBasicMaterial({ color: b.world || b.site ? '#6d8fc2' : '#34425e', transparent: true, opacity: b.world || b.site ? 0.55 : 0.35 }));
        if (parent) parent.mesh.add(line);
        else this.group.add(line);
      }
      mesh.userData.body = b.index;
      this.group.add(mesh);
      const lab = document.createElement('div');
      lab.className = `label sv-label${b.world ? ' world' : b.site ? ' site' : b.kind === 'moon' ? ' moon' : ''}`;
      const label = new CSS2DObject(lab);
      label.center.set(0.5, -0.6);
      mesh.add(label);
      this.drawn.push({ body: b, mesh, radius, size, label });
    }
    this.root.querySelector('.sv-head .t')!.innerHTML = `<div class="k">${escapeHtml(this.eco.front(this.node)?.name ?? this.eco.systemsOf(this.node)[this.sys].name)}</div><div class="v">${escapeHtml(sys.name)} system</div><div class="sub mono">Class ${sb.star} star · ${sb.bodies.filter((b) => b.kind === 'planet').length} planets · ${sb.bodies.filter((b) => b.kind === 'moon').length} moons</div>`;
  }

  private place(d: Drawn, years: number): void {
    const b = d.body;
    if (b.kind === 'belt') {
      d.mesh.rotation.y = years * 0.05;
      return;
    }
    const period = b.kind === 'moon' || (b.kind === 'site' && b.parent >= 0) ? 0.08 + (b.index % 5) * 0.03 : Math.max(0.25, Math.pow(Math.max(0.05, b.orbitAU) / Math.sqrt(this.sb!.luminosity), 1.5));
    const a = b.phase + (years / period) * Math.PI * 2 * 0.15;
    const parent = b.parent >= 0 ? this.drawn.find((x) => x.body.index === b.parent) : undefined;
    const c = parent ? parent.mesh.position : new Vector3();
    d.mesh.position.set(c.x + Math.cos(a) * d.radius, c.y + (b.kind === 'moon' ? Math.sin(a * 2) * 0.3 : 0), c.z + Math.sin(a) * d.radius);
  }

  private resize(): void {
    const host = this.root.querySelector('.sv-canvas') as HTMLElement;
    const w = host.clientWidth || window.innerWidth, h = host.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  frame(): void {
    if (!this.open) return;
    const host = this.root.querySelector('.sv-canvas') as HTMLElement;
    const c = this.renderer.domElement;
    if (c.width !== Math.round(host.clientWidth * this.renderer.getPixelRatio())) this.resize();
    const years = this.forces.now / this.eco.hoursPerYear;
    for (const d of this.drawn) this.place(d, years);
    this.updateLabels();
    this.updateShips();
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
    this.panel();
  }

  private updateLabels(): void {
    for (const d of this.drawn) {
      const b = d.body;
      const s = this.eco.settlementAt(this.node, this.sys, b.index);
      const show = b.kind !== 'moon' || this.selected === b.index;
      d.label.visible = show;
      const tag = s ? `<span class="own ${s.side}">${escapeHtml(this.eco.classOf(s).id)}</span>` : b.world ? `<span class="hab">${b.habitability}</span>` : b.site ? '<span class="hab">site</span>' : '';
      const html = `<span class="name">${escapeHtml(b.kind === 'belt' ? 'Belt' : b.name)}</span>${tag}`;
      if (d.label.element.innerHTML !== html) d.label.element.innerHTML = html;
      d.label.element.classList.toggle('sel', this.selected === b.index);
      if (d.mesh instanceof Mesh) {
        const m = d.mesh.material as MeshLambertMaterial;
        if (m.emissive) m.emissive.set(this.selected === b.index ? '#33465f' : s ? new Color(SIDE_COLOR[s.side]).multiplyScalar(0.18) : b.site ? '#223044' : '#000000');
      }
    }
  }

  /** Expeditions in flight: a marker from the system's edge to the body. */
  private updateShips(): void {
    this.shipMarks.clear();
    const now = this.forces.now;
    for (const e of this.eco.expeditions) {
      if (e.node !== this.node || e.sys !== this.sys) continue;
      const d = this.drawn.find((x) => x.body.index === e.body);
      if (!d) continue;
      const start = new Vector3(110, 6, -40);
      const u = Math.max(0, Math.min(1, (now - e.depart) / Math.max(1, e.land - e.depart)));
      const p = start.clone().lerp(d.mesh.position, u);
      const m = new Mesh(new OctahedronGeometry(0.9), new MeshBasicMaterial({ color: SIDE_COLOR[e.side] }));
      m.position.copy(p).add(new Vector3(0, u >= 1 ? d.size + 1.4 : 0, 0));
      this.shipMarks.add(m);
      if (u < 1) {
        const g = new BufferGeometry().setFromPoints([start, d.mesh.position.clone()]);
        this.shipMarks.add(new Line(g, new LineBasicMaterial({ color: SIDE_COLOR[e.side], transparent: true, opacity: 0.3 })));
      }
    }
    // Science ships flying out to a body, then holding over it while they study it.
    for (const st of this.research?.sides[this.side].studies ?? []) {
      if (st.node !== this.node || st.sys !== this.sys) continue;
      const d = this.drawn.find((x) => x.body.index === st.body);
      if (!d) continue;
      const start = new Vector3(-30, 4, 60);
      const fly = Math.max(1, st.arrive - st.start);
      const u = Math.max(0, Math.min(1, 1 - (st.arrive - now) / fly));
      const m = new Mesh(new OctahedronGeometry(0.7), new MeshBasicMaterial({ color: '#9effc9' }));
      if (u >= 1) {
        const a = now * 0.05;
        m.position.copy(d.mesh.position).add(new Vector3(Math.cos(a) * (d.size + 2), 1, Math.sin(a) * (d.size + 2)));
      } else m.position.copy(start.clone().lerp(d.mesh.position, u));
      this.shipMarks.add(m);
    }
  }

  private pick(e: MouseEvent): void {
    const r = this.renderer.domElement.getBoundingClientRect();
    const p = new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(p, this.camera);
    this.ray.params.Points = { threshold: 1.5 };
    const hits = this.ray.intersectObjects(this.drawn.map((d) => d.mesh), false);
    let best = hits[0]?.object.userData.body as number | undefined;
    if (best === undefined) {
      // Small bodies: nearest on screen within a few pixels.
      let bd = 18;
      for (const d of this.drawn) {
        if (d.body.kind === 'belt') continue;
        const v = d.mesh.getWorldPosition(new Vector3()).project(this.camera);
        const x = ((v.x + 1) / 2) * r.width, y = ((1 - v.y) / 2) * r.height;
        const dd = Math.hypot(x - (e.clientX - r.left), y - (e.clientY - r.top));
        if (dd < bd) (bd = dd), (best = d.body.index);
      }
    }
    if (best !== undefined) {
      this.selected = best;
      this.lastPanel = '';
    }
  }

  // ───────────────────────────── panels ─────────────────────────────

  private toast(text: string, good = false): void {
    const t = this.root.querySelector<HTMLElement>('.sv-toast')!;
    t.textContent = text;
    t.classList.toggle('good', good);
    t.style.opacity = '1';
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (t.style.opacity = '0'), 3000);
  }

  private onClick(e: MouseEvent): void {
    const t = e.target as HTMLElement;
    const a = t.closest<HTMLElement>('[data-a]');
    if (!a) {
      const row = t.closest<HTMLElement>('[data-body]');
      if (row) {
        this.selected = Number(row.dataset.body);
        this.lastPanel = '';
      }
      return;
    }
    const act = a.dataset.a!;
    const s = this.eco.settlementAt(this.node, this.sys);
    let res: { ok: boolean; reason?: string } | null = null;
    if (act === 'back') this.close();
    else if (act === 'outpost' || act === 'station') res = this.eco.launchExpedition(this.side, act, this.node, this.sys);
    else if (act === 'build' && s) res = this.eco.queueBuilding(s, a.dataset.id!);
    else if (act === 'ship' && s) res = this.eco.queueShips(s, a.dataset.id!, Number(a.dataset.n ?? 1));
    else if (act === 'cancel' && s) this.eco.cancel(s, a.dataset.q as 'construction' | 'production', Number(a.dataset.i));
    else if (act === 'demolish' && s) this.eco.demolish(s, Number(a.dataset.i));
    else if (act === 'study' && this.research) {
      const f = this.forces.fleet(Number(a.dataset.fleet));
      res = f ? this.research.study(this.side, f, this.selected) : { ok: false, reason: 'No fleet.' };
      if (res.ok) {
        this.toast('Science ship on its way.', true);
        this.lastPanel = '';
        return;
      }
    }
    else if (this.frontier) res = this.groundAction(act, a, s ?? null);
    if (res && !res.ok) this.toast(res.reason ?? 'Not possible.');
    else if (res?.ok) this.toast(act === 'outpost' ? 'Expedition launched.' : act === 'station' ? 'Station crew launched.' : (DONE[act] ?? 'Queued.'), true);
    this.lastPanel = '';
  }

  private costHtml(c: { materials: number; capital: number; energy: number }): string {
    const st = this.eco.stocks[this.side];
    const k = (key: 'materials' | 'capital' | 'energy', sym: string) => `<span class="${st[key] < c[key] ? 'short' : ''}">${sym} ${big(c[key])}</span>`;
    return `<span class="cost mono">${k('materials', 'M')} ${k('capital', 'UC')} ${k('energy', 'E')}</span>`;
  }

  private panel(): void {
    const sb = this.sb!;
    const eco = this.eco;
    const list = sb.bodies
      .filter((b) => b.kind !== 'moon' || b.world)
      .map((b) => {
        const s = eco.settlementAt(this.node, this.sys, b.index);
        const what = s ? `${eco.classOf(s).id} · ${s.side === this.side ? 'yours' : 'enemy'}` : b.world ? `${b.habitability} world` : b.site ? 'site' : b.type.replace('_', ' ');
        return `<div class="row ${this.selected === b.index ? 'sel' : ''} ${b.world || b.site ? 'key' : ''}" data-body="${b.index}"><span>${escapeHtml(b.kind === 'belt' ? `${b.name}` : b.name)}</span><span class="muted">${escapeHtml(what)}</span></div>`;
      })
      .join('');
    const b = sb.bodies[this.selected];
    const html = `${list}|${b ? this.bodyHtml(b) : ''}`;
    if (html === this.lastPanel) return;
    this.lastPanel = html;
    const listEl = this.root.querySelector('.sv-list')!;
    const scroll = listEl.querySelector('.rows')?.scrollTop ?? 0;
    listEl.innerHTML = `<h3>Bodies</h3><div class="rows">${list}</div>`;
    listEl.querySelector('.rows')!.scrollTop = scroll;
    const panel = this.root.querySelector<HTMLElement>('.sv-panel')!;
    // Keep the build menu open and the scroll where it was while numbers tick.
    const wasOpen = panel.querySelector('details')?.open ?? false;
    const optScroll = panel.querySelector('.opts')?.scrollTop ?? 0;
    const pScroll = panel.scrollTop;
    panel.innerHTML = b ? this.bodyHtml(b) : '';
    const d = panel.querySelector('details');
    if (d && wasOpen) {
      d.open = true;
      panel.querySelector('.opts')!.scrollTop = optScroll;
    }
    panel.scrollTop = pScroll;
  }

  private bodyHtml(b: Body): string {
    const eco = this.eco;
    const s = eco.settlementAt(this.node, this.sys, b.index);
    const ratings = (['RS', 'E', 'T', 'R', 'M'] as const)
      .map((k) => `<div class="rating"><span class="k">${k}</span>${'<i class="on"></i>'.repeat(b.ratings[k])}${'<i></i>'.repeat(5 - b.ratings[k])}</div>`)
      .join('');
    const head = `<div class="head"><div class="title">${escapeHtml(b.name)}<span class="id">${b.kind === 'site' ? eco.data.stations.siteKinds[b.site!].label : b.kind === 'belt' ? 'Asteroid belt' : `${b.type.replace('_', ' ')} ${b.kind}`}</span></div>
      <div class="tags">${s ? `<span class="tag ${s.side}">${escapeHtml(eco.classOf(s).name)}</span>` : ''}${b.world || b.kind === 'planet' || b.kind === 'moon' ? `<span class="tag ${eco.maxClass(b.habitability) < 0 ? 'warn' : ''}">${b.habitability} · ${escapeHtml(eco.habitabilityDef(b.habitability).label)}</span>` : ''}</div></div>`;
    if (!b.world && !b.site) {
      return `${head}${this.studyHtml(b)}<div class="effect">${b.kind === 'belt' ? 'Rock and ice. Its wealth is worked from the system\'s mining station.' : `Orbit ${fmt(b.orbitAU, 2)} AU. Not a site for settlement: the system's ${b.kind === 'planet' ? 'habitable world or station site' : 'settlement'} is listed in bold.`}</div><div class="ratings">${ratings}</div>`;
    }
    const ground = this.groundBattleHtml();
    const orbit = this.orbitHtml(s ?? null);
    const study = this.studyHtml(b);
    if (!s) return head + ground + (b.world ? this.astroHtml(b) : this.guardianHtml()) + study + this.unsettledHtml(b, ratings) + orbit;
    if (s.side !== this.side) return head + ground + this.enemyHtml(s) + (b.world ? this.astroHtml(b) : '') + study + orbit;
    return head + ground + this.occupiedHtml(s) + this.settledHtml(s, ratings) + this.garrisonHtml(s) + (b.world ? this.astroHtml(b) : this.guardianHtml()) + study + orbit;
  }

  /** Science and research ships in this system can fly to a body and study it for research points. */
  private studyHtml(b: Body): string {
    const r = this.research;
    if (!r || b.kind === 'site') return '';
    const sp = r.sides[this.side];
    const key = `${this.node}:${this.sys}:${b.index}`;
    if (sp.studied.has(key)) return `<div class="effect study">Studied by your science ships.</div>`;
    const busy = sp.studies.find((x) => x.node === this.node && x.sys === this.sys && x.body === b.index);
    if (busy) {
      const now = this.forces.now;
      return `<div class="effect study">${now < busy.arrive ? `Science ship en route · arrives in ${fmt(busy.arrive - now, 0)} h` : `Under study · ${fmt((busy.done - now) / this.eco.hoursPerCycle, 2)} cycles left`}</div>`;
    }
    const ships = this.forces.fleets.filter((f) => f.side === this.side && !f.transit && f.at.node === this.node && f.at.sys === this.sys && r.reconVersion(f) >= 2);
    if (!ships.length) return '';
    const value = r.studyValue(this.node, this.sys, b.index);
    const fly = this.eco.flightHours(this.node, this.sys, b.index);
    const btns = ships
      .map((f) => {
        const block = r.studyBlock(this.side, f, b.index);
        return `<button class="btn ${block ? '' : 'primary'}" data-a="study" data-fleet="${f.id}" ${block ? `disabled title="${escapeHtml(block)}"` : ''}>Study with ${escapeHtml(f.name)}</button>`;
      })
      .join('');
    return `<div class="study-box"><div class="k">Science survey</div><div class="small">${fly} h out, a cycle of study: about <b>${fmt(value, 0)} research points</b>.</div><div class="actions">${btns}</div></div>`;
  }

  private unsettledHtml(b: Body, ratings: string): string {
    const eco = this.eco;
    const kind = b.world ? 'outpost' : 'station';
    const proj = eco.projection(this.node, this.sys);
    const exp = eco.expeditions.find((e) => e.node === this.node && e.sys === this.sys);
    const block = eco.expeditionBlock(this.side, kind, this.node, this.sys);
    const now = this.forces.now;
    const expHtml = exp
      ? `<div class="stat wide"><div class="k">${exp.kind === 'outpost' ? 'Colony expedition' : 'Station crew'}</div><div class="v">${now < exp.land ? `In flight · lands in ${fmt((exp.land - now) / 24, 1)} sols` : `${exp.kind === 'outpost' ? 'Holding the world' : 'Building'} · ${fmt((exp.done - now) / eco.hoursPerCycle, 1)} cycles left${exp.paused ? ' · <b class="warn">halted by an enemy fleet</b>' : ''}`}</div><div class="bar"><i style="width:${Math.min(100, ((now - exp.depart) / (exp.done - exp.depart)) * 100)}%"></i></div></div>`
      : '';
    const net = (k: StockKey) => proj.yields[k] - proj.upkeep[k];
    const projHtml = `<div class="stat wide"><div class="k">Projected per year (developed, Standard)</div><div class="v mono small">M ${big(net('materials'))} · UC ${big(net('capital'))} · E ${big(net('energy'))}${net('capital') + net('energy') * 1e6 < 0 ? ' · <b class="warn">costs more than it gives</b>' : ''}</div></div>`;
    const label = kind === 'outpost' ? 'Found outpost' : 'Build station';
    const action = exp
      ? ''
      : `<div class="actions"><button class="btn primary" data-a="${kind}" ${block ? `disabled title="${escapeHtml(block)}"` : ''}>${label}</button>${this.costHtml(eco.expeditionCost(kind))}${block ? `<span class="why">${escapeHtml(block)}</span>` : ''}</div>`;
    return `<div class="grid">${b.world ? `<div class="stat"><div class="k">Highest class</div><div class="v">${eco.habitabilityDef(b.habitability).maxClass ?? '—'}</div></div><div class="stat"><div class="k">Orbit</div><div class="v">${fmt(b.orbitAU, 2)} <small>AU</small></div></div>` : ''}${projHtml}${expHtml}</div>
      <div class="ratings">${ratings}</div>
      <div class="effect">${kind === 'outpost' ? 'A fleet in the system sends settlers down. The world must be held 6 cycles before it becomes an O-1 outpost.' : `A crew builds an S-1 outpost on the ${escapeHtml(eco.data.stations.siteKinds[b.site!].label.toLowerCase())} in ${eco.data.stations.buildCycles} cycles.`}</div>${action}`;
  }

  private settledHtml(s: Settlement, ratings: string): string {
    const eco = this.eco;
    const supplied = eco.isSupplied(s);
    const y = eco.yieldOf(s), u = eco.upkeepOf(s);
    const slots = eco.slots(s);
    const used = s.buildings.length + s.construction.length;
    const bld = s.buildings
      .map((id, i) => `<div class="slot full" title="${escapeHtml(eco.building(id).does)}"><span>${escapeHtml(eco.building(id).name)}</span>${s.prime ? '' : `<button class="btn mini" data-a="demolish" data-i="${i}" title="Demolish">✕</button>`}</div>`)
      .join('');
    const con = s.construction
      .map((q, i) => {
        const total = eco.building(q.id).buildCycles * eco.hoursPerCycle;
        return `<div class="slot building"><span>${escapeHtml(eco.building(q.id).name)}</span><div class="bar"><i style="width:${i === 0 ? Math.min(100, (q.progress / total) * 100) : 0}%"></i></div><button class="btn mini" data-a="cancel" data-q="construction" data-i="${i}">✕</button></div>`;
      })
      .join('');
    const free = Array(Math.max(0, slots - used)).fill('<div class="slot empty">free slot</div>').join('');
    const options = eco.data.buildings
      .filter((b) => b.phase <= eco.phase() + 1)
      .map((b) => {
        const why = eco.buildingBlock(s, b.id);
        return `<button class="opt ${why ? 'blocked' : ''}" data-a="build" data-id="${b.id}" title="${escapeHtml(why ?? b.does)}" ${why ? 'disabled' : ''}><b>${escapeHtml(b.name)}</b><span class="muted">${escapeHtml(why ?? b.does)}</span>${why ? '' : this.costHtml(eco.buildingCost(s, b.id))}</button>`;
      })
      .join('');
    const hulls = eco.forces.types.defs
      .filter((d) => eco.lines(s, d.id) > 0)
      .map((d) => {
        const why = eco.shipBlock(s, d.id);
        const q = s.production.filter((x) => x.id === d.id).reduce((n, x) => n + x.count - x.built, 0);
        return `<div class="hull ${why ? 'blocked' : ''}"><b>${escapeHtml(d.name)}</b>${q ? `<span class="q mono">${q} queued</span>` : ''}${why ? `<span class="muted">${escapeHtml(why)}</span>` : `${this.costHtml(eco.shipCost(s, d.id))}<span class="muted mono">${fmt(eco.shipHours(s, d.id) / 24, 1)} sols</span><span class="n">${[1, 5, 20].map((n) => `<button class="btn mini" data-a="ship" data-id="${d.id}" data-n="${n}">+${n}</button>`).join('')}</span>`}</div>`;
      })
      .join('');
    const prod = s.production
      .map((q, i) => `<div class="pq"><span>${q.count - q.built}× ${escapeHtml(eco.forces.types.def(eco.forces.types.idx(q.id)).name)}</span>${i === 0 ? `<div class="bar"><i style="width:${Math.min(100, (q.progress / eco.shipHours(s, q.id)) * 100)}%"></i></div>` : ''}<button class="btn mini" data-a="cancel" data-q="production" data-i="${i}">✕</button></div>`)
      .join('');
    const next = s.kind === 'world' && !s.prime && s.level < eco.maxClass(s.habitability) ? eco.data.worldClasses.list[s.level + 1] : null;
    return `
      <div class="grid">
        <div class="stat"><div class="k">Population</div><div class="v">${big(s.population)}</div>${next ? `<div class="sub">${next.id} at ${big(next.population)}</div>` : ''}</div>
        <div class="stat"><div class="k">Supply</div><div class="v ${supplied ? '' : 'warn'}">${supplied ? 'Connected' : 'Cut off'}</div></div>
        <div class="stat"><div class="k">Morale</div><div class="v">${fmt(s.morale * 100)}%</div></div>
        <div class="stat"><div class="k">Slots</div><div class="v">${used} of ${slots}</div></div>
        <div class="stat wide"><div class="k">Per year</div><div class="v mono small">+M ${big(y.materials)} · +UC ${big(y.capital)} · +E ${big(y.energy)}${y.research ? ` · +R ${big(y.research)}` : ''} &nbsp; <span class="muted">upkeep UC ${big(u.capital)} · E ${big(u.energy)}</span></div></div>
      </div>
      <div class="ratings">${ratings}</div>
      <h4>Buildings</h4><div class="slots">${bld}${con}${free}</div>
      ${used < slots ? `<details class="build-menu"><summary>Build…</summary><div class="opts">${options}</div></details>` : ''}
      ${hulls ? `<h4>Shipyards</h4><div class="hulls">${hulls}</div>${prod ? `<div class="prod">${prod}</div>` : ''}` : ''}`;
  }

  // ───────────────────────────── ground war and Astrovalents (milestone 5) ─────────────────────────────

  private ownFleetsHere(): Fleet[] {
    return this.forces.fleets.filter((f) => f.side === this.side && !f.transit && f.at.node === this.node && f.at.sys === this.sys && this.forces.size(f) > 0);
  }

  /** The fleet that would land: the first here with infiltrators aboard. */
  private landingFleet(): Fleet | undefined {
    const fr = this.frontier!;
    return this.ownFleetsHere().find((f) => (fr.cargo.get(f.id) ?? []).some((x) => x.unit === 'infiltrator' && x.count >= 1));
  }

  private groundAction(act: string, a: HTMLElement, s: Settlement | null): { ok: boolean; reason?: string } | null {
    const fr = this.frontier!;
    const fleet = a.dataset.fleet ? this.forces.fleet(Number(a.dataset.fleet)) : undefined;
    switch (act) {
      case 'land': {
        if (!fleet) return { ok: false, reason: 'No fleet here carries infiltrators.' };
        const t = a.dataset.nest ? { kind: 'nest' as const, nest: Number(a.dataset.nest) } : a.dataset.occ ? { kind: 'occupation' as const, settlement: Number(a.dataset.occ) } : { kind: 'world' as const, settlement: Number(a.dataset.world) };
        return fr.land(fleet, t);
      }
      case 'scout':
        return fleet ? fr.scout(fleet) : null;
      case 'lure':
        return fleet ? fr.lure(fleet) : null;
      case 'embark':
        return fleet && s ? fr.embark(fleet, s, a.dataset.unit as 'scout', Number(a.dataset.n ?? 1e12)) : null;
      case 'disembark':
        return fleet && s ? fr.disembark(fleet, s, a.dataset.unit as 'scout', Number(a.dataset.n ?? 1e12)) : null;
      case 'train':
        return s ? this.eco.queueGround(s, a.dataset.id as 'scout', Number(a.dataset.n ?? 1)) : null;
      case 'canceltrain':
        if (s) this.eco.cancelTraining(s, Number(a.dataset.i));
        return null;
    }
    return null;
  }

  private troopsHtml(list: { unit: string; count: number; level: number }[]): string {
    if (!list.length) return '<span class="muted">none</span>';
    return list.map((t) => `${big(t.count)} ${UNIT_LABEL[t.unit] ?? t.unit}${t.level >= 1.05 ? ` <span class="muted">L${fmt(t.level, 1)}</span>` : ''}`).join(' · ');
  }

  private guardianHtml(): string {
    const g = this.frontier?.guardianAt(this.node, this.sys);
    if (!g) return '';
    const sp = this.frontier!.species(g.species);
    return `<div class="astro guard"><b>⚠ ${escapeHtml(sp.name)}</b> guard this system in open space <span class="muted">(threat ${sp.threat})</span>. ${escapeHtml(sp.inPlay)}.<div class="bar red"><i style="width:${Math.max(0, (g.health / g.max) * 100)}%"></i></div><span class="muted">Fleets here fight them every sol; nobody can land or settle until they are gone.</span></div>`;
  }

  /** Nests on this world: species, control and the landing buttons. */
  private astroHtml(_b: Body): string {
    const fr = this.frontier;
    if (!fr) return '';
    const guard = this.guardianHtml();
    const w = fr.nestWorld(this.node, this.sys);
    if (!fr.nestsVisible(this.side, this.node, this.sys)) return `${guard}<div class="astro"><b>Astrovalents:</b> <span class="muted">unknown until the system is explored.</span></div>`;
    if (!w || !w.nests.length) return `${guard}<div class="astro"><b>Astrovalents:</b> none. The world is clear.</div>`;
    const sp = fr.species(w.species);
    const control = fr.controlOf(this.node, this.sys);
    const details = fr.detailsVisible(this.side, this.node, this.sys);
    const lander = this.landingFleet();
    const nests = w.nests
      .map((n, i) => {
        if (n.cleared) return `<div class="nest cleared"><span>Nest ${i + 1}${n.hive ? ' (Hive)' : ''}</span><span class="muted">cleared</span></div>`;
        const block = lander ? fr.landBlock(lander, { kind: 'nest', nest: n.id }) : 'No fleet here carries infiltrators.';
        return `<div class="nest"><span>Nest ${i + 1}${n.hive && details ? ' <b>(Hive)</b>' : ''}</span><span class="mono">${details ? `${big(n.size)} creatures` : '<span class="muted">strength unknown · send scouts</span>'}</span><button class="btn mini" data-a="land" data-nest="${n.id}" ${lander ? `data-fleet="${lander.id}"` : ''} ${block ? `disabled title="${escapeHtml(block)}"` : 'title="Land every infiltrator and scout aboard"'}>Land</button></div>`;
      })
      .join('');
    const classes = this.eco.data.worldClasses.list.filter((c) => c.control !== undefined && !c.homeworldOnly);
    const next = classes.find((c) => c.control > control + 1e-9);
    return `${guard}<div class="astro"><div class="astro-head"><b>${escapeHtml(sp.name)}</b> <span class="tag warn">threat ${sp.threat}</span> <span class="muted">${escapeHtml(sp.inPlay)}.</span></div>
      <div class="ctl"><span>Astrovalent control <b>${fmt(control * 100)}%</b></span><div class="bar"><i style="width:${control * 100}%"></i></div>${next ? `<span class="muted">${next.id} needs ${fmt(next.control * 100)}%</span>` : ''}</div>
      <div class="nests">${nests}</div></div>`;
  }

  private enemyHtml(s: Settlement): string {
    const fr = this.frontier;
    const details = fr?.detailsVisible(this.side, this.node, this.sys);
    const occ = fr?.occupationOf(s);
    let html = `<div class="effect">Held by the enemy. Population ${big(s.population)}.</div>`;
    if (!fr) return html;
    if (occ && occ.side === this.side) {
      const left = (occ.done - this.forces.now) / this.eco.hoursPerCycle;
      return `${html}<div class="astro"><b>Occupied by your troops</b> · ${fmt(Math.max(0, left), 1)} cycles until it is yours<div class="bar"><i style="width:${Math.min(100, (1 - left / this.eco.data.colonize.holdCycles) * 100)}%"></i></div><div class="muted">${this.troopsHtml(occ.troops)}</div></div>`;
    }
    const g = details ? fr.garrison(s) : null;
    const lander = this.landingFleet();
    const block = lander ? fr.landBlock(lander, { kind: 'world', settlement: s.id }) : 'No fleet here carries infiltrators.';
    html += `<div class="astro"><b>Defence</b> ${g ? this.troopsHtml(g.stacks.map((x) => ({ unit: x.unit, count: x.count, level: x.level }))) : '<span class="muted">unknown · send scouts</span>'}
      <div class="actions"><button class="btn primary" data-a="land" data-world="${s.id}" ${lander ? `data-fleet="${lander.id}"` : ''} ${block ? `disabled title="${escapeHtml(block)}"` : ''}>Assault</button>${block ? `<span class="why">${escapeHtml(block)}</span>` : '<span class="muted">Lands every infiltrator and scout aboard. Hold the world 6 cycles to take it.</span>'}</div></div>`;
    return html;
  }

  private occupiedHtml(s: Settlement): string {
    const fr = this.frontier;
    const occ = fr?.occupationOf(s);
    if (!fr || !occ) return '';
    const left = (occ.done - this.forces.now) / this.eco.hoursPerCycle;
    const lander = this.landingFleet();
    const block = lander ? fr.landBlock(lander, { kind: 'occupation', settlement: s.id }) : 'No fleet here carries infiltrators.';
    return `<div class="astro guard"><b>⚠ Occupied by the enemy</b> · lost in ${fmt(Math.max(0, left), 1)} cycles unless retaken. ${this.troopsHtml(occ.troops)}
      <div class="actions"><button class="btn primary" data-a="land" data-occ="${s.id}" ${lander ? `data-fleet="${lander.id}"` : ''} ${block ? `disabled title="${escapeHtml(block)}"` : ''}>Counter-land</button>${block ? `<span class="why">${escapeHtml(block)}</span>` : ''}</div></div>`;
  }

  /** Garrison and barracks of one of the player's settlements. */
  private garrisonHtml(s: Settlement): string {
    const fr = this.frontier;
    if (!fr) return '';
    const g = fr.garrison(s);
    const levy = g.stacks.find((x) => x.levy)!;
    const units = this.eco.ground?.units ?? [];
    const train = units
      .map((u) => {
        const why = this.eco.groundBlock(s, u.id);
        const q = s.training.filter((x) => x.id === u.id).reduce((n, x) => n + x.count - x.built, 0);
        return `<div class="hull ${why ? 'blocked' : ''}"><b>${escapeHtml(u.name)}s</b>${q ? `<span class="q mono">${q} queued</span>` : ''}${why ? `<span class="muted">${escapeHtml(why)}</span>` : `${this.costHtml(this.eco.groundCost(s, u.id))}<span class="muted mono">${fmt(this.eco.groundHours(s, u.id) / 30, 1)} sols / ${big(this.eco.ground!.companySize)}</span><span class="n">${[1, 5].map((n) => `<button class="btn mini" data-a="train" data-id="${u.id}" data-n="${n}">+${n}</button>`).join('')}</span>`}</div>`;
      })
      .join('');
    const tq = s.training
      .map((q, i) => `<div class="pq"><span>${q.count - q.built}× ${escapeHtml(this.eco.groundDef(q.id as 'scout').name)} company</span>${i === 0 ? `<div class="bar"><i style="width:${Math.min(100, (q.progress / this.eco.groundHours(s, q.id as 'scout')) * 100)}%"></i></div>` : ''}<button class="btn mini" data-a="canceltrain" data-i="${i}">✕</button></div>`)
      .join('');
    return `<h4>Ground forces</h4>
      <div class="astro"><div><b>${levy.unit === 'militia' ? 'Militia' : 'Defender branch'}</b> ${big(levy.count)} <span class="muted">(${levy.unit === 'militia' ? '0.1' : '1'}% of the people)</span></div>
      <div><b>Based here</b> ${this.troopsHtml(s.troops)}</div></div>
      ${train ? `<div class="hulls">${train}</div>${tq ? `<div class="prod">${tq}</div>` : ''}` : '<div class="muted small">Barracks train scouts, infiltrators and defenders.</div>'}`;
  }

  /** The player's fleets in this system: troop space, troops aboard, and their ground orders. */
  private orbitHtml(s: Settlement | null): string {
    const fr = this.frontier;
    if (!fr) return '';
    const fleets = this.ownFleetsHere();
    if (!fleets.length) return '';
    const own = s && s.side === this.side && !fr.occupationOf(s) ? s : null;
    const rows = fleets
      .map((f) => {
        const cap = fr.capacity(f);
        const aboard = fr.cargo.get(f.id) ?? [];
        const strike = fr.strikes.get(f.id);
        const btn = (a: string, label: string, extra = '', title = '') => `<button class="btn mini" data-a="${a}" data-fleet="${f.id}" ${extra} ${title ? `title="${escapeHtml(title)}"` : ''}>${label}</button>`;
        const embark = own && cap > 0 ? own.troops.map((t) => btn('embark', `Embark ${UNIT_LABEL[t.unit]}`, `data-unit="${t.unit}"`)).join('') : '';
        const disembark = own ? aboard.map((t) => btn('disembark', `Unload ${UNIT_LABEL[t.unit]}`, `data-unit="${t.unit}"`)).join('') : '';
        const scout = aboard.some((t) => t.unit === 'scout') ? btn('scout', 'Scout world', '', 'Scouts reveal nests, defenders, levels and stores') : '';
        const lure = btn('lure', 'Energy surge', '', `Vent ${big(fr.data.roamers.lepidex.surge.lureEnergy)} TJ to lure Lepidex swarms toward this system`);
        return `<div class="orbit-fleet"><div><b>${escapeHtml(f.name)}</b> <span class="muted mono">troops ${big(fr.carried(f))} / ${big(cap)}</span>${strike ? ` <span class="tag warn">${['', 'shields down', 'weapons down', 'engines down'][strike.stage] || 'swarm contact'}</span>` : ''}</div>
          <div class="muted">${aboard.length ? this.troopsHtml(aboard) : cap ? 'No troops aboard.' : 'No troop space: dropships and warships carry troops.'}</div>
          <div class="n">${embark}${disembark}${scout}${lure}</div></div>`;
      })
      .join('');
    return `<h4>In orbit</h4><div class="orbit">${rows}</div>`;
  }

  private forceHtml(f: GroundForce, b: GroundBattle, label: string): string {
    const n = f.stacks.reduce((a, x) => a + Math.max(0, x.count), 0);
    const who = f.side === 'astrovalent' ? this.frontier!.species(b.species!).name : f.side === this.side ? 'Your troops' : 'Enemy';
    return `<div class="gside ${f.side}"><div><b>${label}</b> ${escapeHtml(who)}</div><div class="mono">${big(n)} <span class="muted">of ${big(f.start)}</span></div>
      <div class="bar"><i style="width:${Math.min(100, (n / Math.max(1, f.start)) * 100)}%"></i></div><div class="muted small">morale ${fmt(Math.max(0, f.morale) * 100)}%</div><div class="bar morale"><i style="width:${Math.max(0, Math.min(100, f.morale * 100))}%"></i></div></div>`;
  }

  /** The world panel simulation: the ground battle here, live or just ended. */
  private groundBattleHtml(): string {
    const fr = this.frontier;
    if (!fr) return '';
    const live = fr.battleAt(this.node, this.sys);
    const recent = [...fr.finished].reverse().find((b) => b.node === this.node && b.sys === this.sys && this.forces.now - (b.startedAt + b.rounds * 30) < this.eco.hoursPerCycle);
    const b = live ?? recent;
    if (!b) return '';
    const title = b.target.kind === 'nest' ? `Clearing a nest on ${b.name}` : b.target.kind === 'raid' ? `Cybat raid on ${b.name}` : b.target.kind === 'occupation' ? `Counter-landing on ${b.name}` : `Assault on ${b.name}`;
    const end = b.outcome ? `<div class="gend ${(b.outcome.winner === 'attacker') === (b.attacker.side === this.side) ? 'won' : 'lost'}">${b.outcome.winner === 'attacker' ? 'Attackers win' : 'Defenders hold'} · ${escapeHtml(b.outcome.reason)}</div>` : `<div class="muted small">Sol ${b.rounds}</div>`;
    return `<div class="ground-battle"><h4>⚔ ${escapeHtml(title)}</h4><div class="gsides">${this.forceHtml(b.attacker, b, 'Attack')}${this.forceHtml(b.defender, b, 'Defence')}</div>${end}<div class="glog">${b.log.slice(-4).map((l) => `<div>${escapeHtml(l)}</div>`).join('')}</div></div>`;
  }
}
