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
import type { Forces } from '../sim/forces';
import { glow } from '../render/icons';
import { el, escapeHtml, fmt } from './dom';

const SURFACE: Record<string, string> = {
  volcanic: '#c2562e', rocky: '#9c8f84', desert: '#d1a86a', terran: '#4f9a6a', ocean: '#3a78c9', ice: '#cfe3f0', gas: '#d9b98a', ice_giant: '#7fb4d9', belt: '#8c8478', station: '#e8eef8',
};
const SIDE_COLOR: Record<FactionId, string> = { rajian: '#ffb648', helian: '#46c8ff' };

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
    if (res && !res.ok) this.toast(res.reason ?? 'Not possible.');
    else if (res?.ok) this.toast(act === 'outpost' ? 'Expedition launched.' : act === 'station' ? 'Station crew launched.' : 'Queued.', true);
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
      return `${head}<div class="effect">${b.kind === 'belt' ? 'Rock and ice. Its wealth is worked from the system\'s mining station.' : `Orbit ${fmt(b.orbitAU, 2)} AU. Not a site for settlement: the system's ${b.kind === 'planet' ? 'habitable world or station site' : 'settlement'} is listed in bold.`}</div><div class="ratings">${ratings}</div>`;
    }
    if (!s) return head + this.unsettledHtml(b, ratings);
    if (s.side !== this.side) return `${head}<div class="effect">Held by the enemy. Population ${big(s.population)}. Taking it needs the ground war (milestone 5).</div>`;
    return head + this.settledHtml(s, ratings);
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
}
