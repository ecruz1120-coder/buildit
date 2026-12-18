import {
  AdditiveBlending,
  BufferGeometry,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Material,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  OctahedronGeometry,
  PerspectiveCamera,
  Quaternion,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { FactionId } from '../data/types';
import type { Fleet, Forces } from '../sim/forces';
import { stackScale, type Marker } from '../sim/markers';
import type { Vec3 } from '../sim/vec';
import { toThree } from './coords';
import { glow, reticle } from './icons';
import { PALETTE } from './palette';

type Kind = 'craft' | 'recon' | 'warship';
const KINDS: Kind[] = ['craft', 'recon', 'warship'];
const KIND_SCALE: Record<Kind, number> = { craft: 1, recon: 1.35, warship: 1.7 };
/** Marker size on screen, in CSS pixels, before stack growth. */
const MARKER_PX = 6.5;
const SPACING = 2.7;

/** Placeholder hulls until art exists (spec: Rajian angular, Helian smooth with blue energy lines). */
function hull(side: FactionId, kind: Kind): BufferGeometry {
  let g: BufferGeometry;
  if (side === 'rajian') {
    if (kind === 'craft') g = new ConeGeometry(0.42, 1.5, 3);
    else if (kind === 'recon') g = new OctahedronGeometry(0.62);
    else g = new ConeGeometry(0.55, 2.2, 4);
    if (kind !== 'recon') g.rotateZ(-Math.PI / 2); // nose along +X
    else g.scale(1.7, 0.55, 0.8);
  } else {
    if (kind === 'craft') g = new SphereGeometry(0.5, 14, 10);
    else if (kind === 'recon') g = new SphereGeometry(0.62, 18, 10);
    else g = new CapsuleGeometry(0.42, 1.3, 6, 14).rotateZ(-Math.PI / 2);
    if (kind === 'craft') g.scale(1.5, 0.55, 0.85);
    if (kind === 'recon') g.scale(1.25, 0.32, 1.25);
  }
  return g;
}

interface Anchor {
  world: Vector3;
  radiusPx: number;
}

interface Flash {
  sprite: Sprite;
  age: number;
}

export interface FleetViewContext {
  forces: Forces;
  visible: Set<number>;
  selected: Set<number>;
  hover: number | null;
  viewSide: FactionId;
  camera: PerspectiveCamera;
  pxToWorld: (pos: Vector3, px: number) => number;
  project: (pos: Vector3) => { x: number; y: number } | null;
  resolution: Vector2;
  dt: number;
  time: number;
  closeView: boolean;
  /** Roaming Astrovalent swarms the viewing side can see (milestone 5). */
  roamers?: { id: number; name: string; pos: Vec3; moving: boolean }[];
}

/**
 * Draws every visible fleet: at most 50 markers each (instanced, so thousands of fleets stay
 * cheap), stacks with their counts, fleet labels, selection rings, the planned route of selected
 * fleets and a flash where a Rajian fold leaves and arrives.
 */
export class FleetView {
  readonly group = new Group();
  readonly anchors = new Map<number, Anchor>();
  private meshes = new Map<string, InstancedMesh>();
  private rings: InstancedMesh;
  private labels = new Map<number, { obj: CSS2DObject; el: HTMLDivElement }>();
  private stackPool: { obj: CSS2DObject; el: HTMLDivElement }[] = [];
  private selRings: Sprite[] = [];
  private routes = new Map<number, { line: Line2; key: string }>();
  private routeMats: Record<FactionId, LineMaterial>;
  private flashes: Flash[] = [];
  private battleMarks = new Map<number, { glow: Sprite; obj: CSS2DObject; el: HTMLDivElement }>();
  /** Screen anchors of battle markers, for clicks. */
  readonly battleAnchors = new Map<number, Vector3>();
  private lastNode = new Map<number, { node: string; pos: Vec3; moving: boolean }>();
  private markerCache = new Map<number, { key: string; markers: Marker[] }>();
  private q = new Quaternion();
  private s = new Vector3();
  private tmp = new Vector3();

  constructor(resolution: Vector2) {
    for (const side of ['rajian', 'helian'] as FactionId[])
      for (const kind of KINDS) {
        const mat = new MeshLambertMaterial({ color: '#ffffff', flatShading: side === 'rajian', emissive: new Color(side === 'rajian' ? '#1c1204' : '#05141c') });
        this.meshes.set(`${side}:${kind}`, this.makeMesh(hull(side, kind), mat, 256));
      }
    const ringGeo = new TorusGeometry(0.62, 0.045, 6, 28).rotateY(Math.PI / 2);
    this.rings = this.makeMesh(ringGeo, new MeshBasicMaterial({ color: '#4fb8e6', transparent: true, opacity: 0.75, blending: AdditiveBlending, depthWrite: false }), 256);
    const routeMat = (c: Color) =>
      new LineMaterial({ color: c.getHex(), linewidth: 1.6, transparent: true, opacity: 0.85, dashed: true, dashSize: 40, gapSize: 30, depthWrite: false, resolution });
    this.routeMats = { rajian: routeMat(PALETTE.rajian), helian: routeMat(PALETTE.helian) };
  }

  private makeMesh(geo: BufferGeometry, mat: Material, capacity: number): InstancedMesh {
    const mesh = new InstancedMesh(geo, mat, capacity);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.renderOrder = 45;
    this.group.add(mesh);
    return mesh;
  }

  private ensure(key: 'rings' | string, need: number): InstancedMesh {
    const mesh = key === 'rings' ? this.rings : this.meshes.get(key)!;
    if (need <= mesh.instanceMatrix.count) return mesh;
    let cap = mesh.instanceMatrix.count;
    while (cap < need) cap *= 2;
    this.group.remove(mesh);
    mesh.dispose();
    const grown = this.makeMesh(mesh.geometry, mesh.material as Material, cap);
    if (key === 'rings') this.rings = grown;
    else this.meshes.set(key, grown);
    return grown;
  }

  setResolution(w: number, h: number): void {
    for (const m of Object.values(this.routeMats)) m.resolution.set(w, h);
  }

  private kindOf(forces: Forces, type: number): Kind {
    const d = forces.types.def(type);
    if (d.surveys) return 'recon';
    return d.category === 'warship' ? 'warship' : 'craft';
  }

  private markersOf(forces: Forces, fleet: Fleet): Marker[] {
    const key = `${fleet.counts.join(',')}|${[...fleet.groups.keys()].join(',')}`;
    const c = this.markerCache.get(fleet.id);
    if (c && c.key === key) return c.markers;
    const markers = forces.markers(fleet);
    this.markerCache.set(fleet.id, { key, markers });
    return markers;
  }

  update(ctx: FleetViewContext): void {
    const { forces } = ctx;
    const counts = new Map<string, number>();
    const writes: { key: string; matrix: Matrix4; color: Color }[] = [];
    const ringWrites: Matrix4[] = [];
    this.anchors.clear();
    let stackUsed = 0;

    // Fleets sharing a place spread around it so each stays visible and clickable.
    const sharing = new Map<string, number>();
    for (const fleet of forces.fleets) {
      if (!ctx.visible.has(fleet.id) || forces.size(fleet) === 0) continue;
      const pos = forces.positionOf(fleet);
      this.trackFold(fleet, pos);
      const placeKey = fleet.transit ? `t${fleet.id}` : `${fleet.at.node}.${fleet.at.sys}`;
      const k = sharing.get(placeKey) ?? 0;
      sharing.set(placeKey, k + 1);

      const anchor = toThree(pos);
      const unit = ctx.pxToWorld(anchor, MARKER_PX);
      if (k > 0) {
        const a = k * 2.399; // golden-angle spiral
        anchor.add(this.tmp.set(Math.cos(a), 0.35, Math.sin(a)).multiplyScalar(unit * 9 * Math.sqrt(k)));
      }
      const markers = this.markersOf(forces, fleet);
      const forward = toThree(fleet.heading).normalize();
      if (forward.lengthSq() < 0.5) forward.set(1, 0, 0);
      const up = Math.abs(forward.y) > 0.95 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
      const lateral = new Vector3().crossVectors(forward, up).normalize();
      const lift = new Vector3().crossVectors(lateral, forward).normalize();
      this.q.setFromUnitVectors(new Vector3(1, 0, 0), forward);
      const sel = ctx.selected.has(fleet.id), hover = ctx.hover === fleet.id;
      const base = PALETTE[fleet.side].clone();
      base.multiplyScalar(0.7);
      if (sel) base.lerp(new Color('#ffffff'), 0.2);
      else if (hover) base.lerp(new Color('#ffffff'), 0.12);

      // Wedge formation: row r holds r + 1 markers, nose first. Big stacks open the spacing.
      let rows = 0;
      const biggest = markers.reduce((m, mk) => Math.max(m, KIND_SCALE[this.kindOf(forces, mk.type)] * stackScale(mk.count, forces.balance.markers)), 1);
      const gap = unit * SPACING * Math.max(1, biggest * 0.55);
      markers.forEach((mk, i) => {
        const r = Math.floor((Math.sqrt(8 * i + 1) - 1) / 2);
        const j = i - (r * (r + 1)) / 2;
        rows = Math.max(rows, r + 1);
        const kind = this.kindOf(forces, mk.type);
        const sc = unit * KIND_SCALE[kind] * stackScale(mk.count, forces.balance.markers);
        const p = anchor
          .clone()
          .addScaledVector(forward, -r * gap + gap * 1.2)
          .addScaledVector(lateral, (j - r / 2) * gap)
          .addScaledVector(lift, (i % 2 ? 0.25 : -0.25) * unit);
        this.s.setScalar(sc);
        const matrix = new Matrix4().compose(p, this.q, this.s);
        const key = `${fleet.side}:${kind}`;
        writes.push({ key, matrix, color: base });
        counts.set(key, (counts.get(key) ?? 0) + 1);
        if (fleet.side === 'helian') ringWrites.push(matrix);
        // Stack counts show on the fleet in hand (selected or under the cursor) when close enough to read.
        if (mk.count > 1 && (sel || hover) && ctx.closeView && stackUsed < 400) this.stackLabel(stackUsed++, p, mk.count, sc);
      });
      this.anchors.set(fleet.id, { world: anchor, radiusPx: Math.max(14, (rows * gap * MARKER_PX * 0.7) / unit) });
      this.fleetLabel(ctx, fleet, anchor, unit, rows);
    }

    // Write instances.
    for (const [key] of this.meshes) this.ensure(key, counts.get(key) ?? 0).count = 0;
    this.ensure('rings', ringWrites.length).count = 0;
    for (const w of writes) {
      const mesh = this.meshes.get(w.key)!;
      mesh.setMatrixAt(mesh.count, w.matrix);
      mesh.setColorAt(mesh.count, w.color);
      mesh.count++;
    }
    for (const m of this.meshes.values()) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    ringWrites.forEach((mx, i) => {
      // Energy lines pulse slowly around each Helian hull.
      const pulse = 1.02 + Math.sin(ctx.time * 3 + i) * 0.06;
      this.rings.setMatrixAt(i, mx.clone().multiply(new Matrix4().makeScale(pulse, pulse, pulse)));
    });
    this.rings.count = ringWrites.length;
    this.rings.instanceMatrix.needsUpdate = true;

    for (let i = stackUsed; i < this.stackPool.length; i++) this.stackPool[i].el.style.display = 'none';
    for (const [id, l] of this.labels) if (!this.anchors.has(id)) l.el.style.display = 'none';
    this.updateSelection(ctx);
    this.updateRoutes(ctx);
    this.updateFlashes(ctx);
    this.updateBattles(ctx);
    this.updateRoamers(ctx);
  }

  private roamerMarks = new Map<number, { glow: Sprite; obj: CSS2DObject; el: HTMLDivElement }>();

  /** A shimmering marker for each roaming swarm in sight. */
  private updateRoamers(ctx: FleetViewContext): void {
    const seen = new Set<number>();
    for (const r of ctx.roamers ?? []) {
      seen.add(r.id);
      let m = this.roamerMarks.get(r.id);
      if (!m) {
        const glowS = new Sprite(new SpriteMaterial({ map: glow(), color: '#c9f2ff', transparent: true, depthWrite: false, depthTest: false, blending: AdditiveBlending }));
        glowS.renderOrder = 58;
        const el = document.createElement('div');
        el.className = 'label roamer-mark';
        const obj = new CSS2DObject(el);
        obj.center.set(0.5, 1.9);
        this.group.add(glowS, obj);
        m = { glow: glowS, obj, el };
        this.roamerMarks.set(r.id, m);
      }
      const at = toThree(r.pos);
      const pulse = 0.5 + 0.5 * Math.sin(ctx.time * 9 + r.id * 1.7);
      m.glow.position.copy(at);
      m.glow.scale.setScalar(ctx.pxToWorld(at, 30 + pulse * 18));
      (m.glow.material as SpriteMaterial).opacity = 0.35 + pulse * 0.5;
      m.obj.position.copy(at);
      const html = `<span class="name">✶ ${r.name}</span><span class="sub">${r.moving ? 'roaming' : 'feeding'}</span>`;
      if (m.el.innerHTML !== html) m.el.innerHTML = html;
    }
    for (const [id, m] of this.roamerMarks)
      if (!seen.has(id)) {
        this.group.remove(m.glow, m.obj);
        m.obj.element.remove();
        m.glow.material.dispose();
        this.roamerMarks.delete(id);
      }
  }

  /** A pulsing marker where each battle the viewing side knows of is being fought. */
  private updateBattles(ctx: FleetViewContext): void {
    const { forces } = ctx;
    this.battleAnchors.clear();
    for (const b of forces.battles) {
      if (b.outcome) continue;
      const known = [...b.fleets.values()].some((f) => !f.left && (ctx.visible.has(f.id) || f.side === ctx.viewSide));
      if (!known) continue;
      let m = this.battleMarks.get(b.id);
      if (!m) {
        const glowS = new Sprite(new SpriteMaterial({ map: glow(), color: '#ff6a3d', transparent: true, depthWrite: false, depthTest: false, blending: AdditiveBlending }));
        glowS.renderOrder = 60;
        const el = document.createElement('div');
        el.className = 'label battle-mark';
        const obj = new CSS2DObject(el);
        obj.center.set(0.5, 1.9);
        this.group.add(glowS, obj);
        m = { glow: glowS, obj, el };
        this.battleMarks.set(b.id, m);
      }
      const at = toThree(forces.placePos({ node: b.node, sys: b.sys }));
      this.battleAnchors.set(b.id, at);
      const pulse = 0.5 + 0.5 * Math.sin(ctx.time * 5 + b.id);
      m.glow.position.copy(at);
      m.glow.scale.setScalar(ctx.pxToWorld(at, 46 + pulse * 26));
      (m.glow.material as SpriteMaterial).opacity = 0.45 + pulse * 0.4;
      m.obj.position.copy(at);
      const own = [...b.fleets.values()].some((f) => !f.left && f.side === ctx.viewSide);
      const html = `<span class="name">⚔ Battle${b.manual ? ' · in command' : ''}</span><span class="sub">${own ? 'your forces engaged' : 'enemy contact'}</span>`;
      if (m.el.innerHTML !== html) m.el.innerHTML = html;
      m.el.dataset.battle = String(b.id);
    }
    for (const [id, m] of this.battleMarks)
      if (!this.battleAnchors.has(id)) {
        this.group.remove(m.glow, m.obj);
        m.obj.element.remove();
        m.glow.material.dispose();
        this.battleMarks.delete(id);
      }
  }

  /** The battle marker nearest a screen point. */
  pickBattle(x: number, y: number, project: (v: Vector3) => { x: number; y: number } | null): number | null {
    let best: number | null = null, bestD = 28;
    for (const [id, at] of this.battleAnchors) {
      const s = project(at);
      if (!s) continue;
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < bestD) (bestD = d), (best = id);
    }
    return best;
  }

  /** The fleet name labels on screen, for the theater's label declutter. */
  shownLabels(): { id: number; el: HTMLDivElement; pos: Vector3; selected: boolean }[] {
    const out: { id: number; el: HTMLDivElement; pos: Vector3; selected: boolean }[] = [];
    for (const [id, l] of this.labels) {
      if (l.el.style.display === 'none' || !l.obj.visible) continue;
      out.push({ id, el: l.el, pos: l.obj.getWorldPosition(new Vector3()), selected: l.el.classList.contains('selected') });
    }
    return out;
  }

  private fleetLabel(ctx: FleetViewContext, fleet: Fleet, anchor: Vector3, unit: number, rows: number): void {
    let l = this.labels.get(fleet.id);
    if (!l) {
      const el = document.createElement('div');
      el.className = 'label fleet';
      const obj = new CSS2DObject(el);
      obj.center.set(0.5, 1.6);
      this.group.add(obj);
      l = { obj, el };
      this.labels.set(fleet.id, l);
    }
    const own = fleet.side === ctx.viewSide;
    const sel = ctx.selected.has(fleet.id);
    const show = sel || ctx.hover === fleet.id || ctx.closeView;
    l.el.style.display = show ? '' : 'none';
    if (!show) return;
    l.obj.position.copy(anchor).addScaledVector(new Vector3(0, 1, 0), unit * (2 + rows * 0.6));
    const n = ctx.forces.size(fleet);
    const status = ctx.forces.recalibrating(fleet) ? ' · recal.' : fleet.transit ? ' · underway' : fleet.holding ? ' · hold' : '';
    const html = own
      ? `<span class="name">${fleet.name}</span><span class="sub">${n} ship${n === 1 ? '' : 's'}${status}</span>`
      : `<span class="name">Contact</span><span class="sub">${fleet.side === 'rajian' ? 'Rajian' : 'Helian'} · ${n} ship${n === 1 ? '' : 's'}</span>`;
    if (l.el.innerHTML !== html) l.el.innerHTML = html;
    l.el.className = `label fleet ${fleet.side}${sel ? ' selected' : ''}${own ? '' : ' enemy'}`;
  }

  private stackLabel(i: number, p: Vector3, count: number, size: number): void {
    let l = this.stackPool[i];
    if (!l) {
      const el = document.createElement('div');
      el.className = 'label stack mono';
      const obj = new CSS2DObject(el);
      obj.center.set(0.5, 0.5);
      this.group.add(obj);
      l = { obj, el };
      this.stackPool.push(l);
    }
    l.el.style.display = '';
    l.obj.position.copy(p).y += size * 1.1;
    const text = count >= 1000 ? `${(count / 1000).toFixed(count >= 10000 ? 0 : 1)}k` : String(count);
    if (l.el.textContent !== text) l.el.textContent = text;
  }

  private updateSelection(ctx: FleetViewContext): void {
    let i = 0;
    for (const id of ctx.selected) {
      const a = this.anchors.get(id);
      if (!a) continue;
      let s = this.selRings[i];
      if (!s) {
        s = new Sprite(new SpriteMaterial({ map: reticle(), color: '#9fb4d8', opacity: 0.55, transparent: true, depthTest: false, depthWrite: false }));
        s.renderOrder = 61;
        this.group.add(s);
        this.selRings.push(s);
      }
      s.visible = true;
      s.position.copy(a.world);
      s.scale.setScalar(ctx.pxToWorld(a.world, a.radiusPx * 2 + 22));
      (s.material as SpriteMaterial).rotation = -ctx.time * 0.5;
      i++;
    }
    for (; i < this.selRings.length; i++) this.selRings[i].visible = false;
  }

  /** Planned route of each selected own fleet: where it is, then every leg's end. */
  private updateRoutes(ctx: FleetViewContext): void {
    const { forces } = ctx;
    const keep = new Set<number>();
    for (const id of ctx.selected) {
      const fleet = forces.fleet(id);
      if (!fleet || fleet.side !== ctx.viewSide) continue;
      const pts: Vec3[] = forces.routeAhead(fleet);
      const patrol = fleet.orders[0]?.kind === 'patrol' ? fleet.orders[0].origin : undefined;
      if (patrol) pts.push(forces.placePos(patrol));
      if (pts.length < 2) continue;
      keep.add(id);
      const flat = pts.flatMap((p) => {
        const v = toThree(p);
        return [v.x, v.y, v.z];
      });
      const key = flat.map((x) => x.toFixed(0)).join(',');
      let r = this.routes.get(id);
      if (r && r.key === key) continue;
      if (r) {
        this.group.remove(r.line);
        r.line.geometry.dispose();
      }
      const geo = new LineGeometry();
      geo.setPositions(flat);
      const line = new Line2(geo, this.routeMats[fleet.side]);
      line.computeLineDistances();
      line.renderOrder = 44;
      this.group.add(line);
      r = { line, key };
      this.routes.set(id, r);
    }
    for (const [id, r] of this.routes)
      if (!keep.has(id)) {
        this.group.remove(r.line);
        r.line.geometry.dispose();
        this.routes.delete(id);
      }
    for (const m of Object.values(this.routeMats)) m.dashOffset -= ctx.dt * 60;
  }

  /** A Rajian fold is instant: flash where it left and where it arrived. */
  private trackFold(fleet: Fleet, pos: Vec3): void {
    const prev = this.lastNode.get(fleet.id);
    const moving = !!fleet.transit;
    if (prev && !moving && !prev.moving && prev.node !== fleet.at.node) {
      this.flash(prev.pos, PALETTE[fleet.side]);
      this.flash(pos, PALETTE[fleet.side]);
    }
    this.lastNode.set(fleet.id, { node: fleet.at.node, pos, moving });
  }

  private flash(at: Vec3, color: Color): void {
    const sprite = new Sprite(new SpriteMaterial({ map: glow(), color: color.clone().lerp(new Color('#ffffff'), 0.4), transparent: true, depthWrite: false, blending: AdditiveBlending }));
    sprite.position.copy(toThree(at));
    sprite.renderOrder = 62;
    this.group.add(sprite);
    this.flashes.push({ sprite, age: 0 });
  }

  private updateFlashes(ctx: FleetViewContext): void {
    for (const f of this.flashes) {
      f.age += ctx.dt;
      const u = f.age / 1.4;
      f.sprite.scale.setScalar(ctx.pxToWorld(f.sprite.position, 30 + 220 * Math.sqrt(u)));
      (f.sprite.material as SpriteMaterial).opacity = Math.max(0, 1 - u);
    }
    for (const f of this.flashes.filter((x) => x.age > 1.4)) {
      this.group.remove(f.sprite);
      f.sprite.material.dispose();
    }
    this.flashes = this.flashes.filter((x) => x.age <= 1.4);
  }

  /** Nearest fleet to a screen point, within its formation's reach. */
  pick(x: number, y: number, project: (v: Vector3) => { x: number; y: number } | null): number | null {
    let best: number | null = null, bestD = Infinity;
    for (const [id, a] of this.anchors) {
      const s = project(a.world);
      if (!s) continue;
      const d = Math.hypot(s.x - x, s.y - y);
      if (d <= a.radiusPx + 6 && d < bestD) {
        bestD = d;
        best = id;
      }
    }
    return best;
  }

  clear(): void {
    for (const c of [...this.group.children]) {
      if (c instanceof CSS2DObject) c.element.remove();
    }
    this.group.clear();
    this.labels.clear();
    this.stackPool = [];
    this.selRings = [];
    this.routes.clear();
    this.flashes = [];
    this.battleMarks.clear();
    this.battleAnchors.clear();
    this.lastNode.clear();
    this.markerCache.clear();
    this.anchors.clear();
    for (const [key, m] of this.meshes) {
      const fresh = new InstancedMesh(m.geometry, m.material, m.instanceMatrix.count);
      fresh.instanceMatrix.setUsage(DynamicDrawUsage);
      fresh.count = 0;
      fresh.frustumCulled = false;
      fresh.renderOrder = 45;
      this.meshes.set(key, fresh);
      this.group.add(fresh);
    }
    const r = new InstancedMesh(this.rings.geometry, this.rings.material, this.rings.instanceMatrix.count);
    r.count = 0;
    r.frustumCulled = false;
    r.renderOrder = 45;
    this.rings = r;
    this.group.add(r);
  }
}
