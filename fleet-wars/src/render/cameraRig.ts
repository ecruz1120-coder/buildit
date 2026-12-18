import { MathUtils, PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from 'three';

export interface CameraLimits {
  minDistance: number;
  maxDistance: number;
  minPitch: number;
  maxPitch: number;
  /** Keep the look-at point inside this box (scene space). */
  boundsMin: Vector3;
  boundsMax: Vector3;
}

/**
 * Strategy-game camera (spec: Controls → Camera). arrow keys, right-drag or screen-edge scroll pan, the mouse wheel
 * zooms toward the cursor, middle-drag orbits and tilts. Motion is damped so it glides.
 */
export class CameraRig {
  readonly target = new Vector3();
  yaw = 0.6;
  pitch = 0.7;
  distance = 9000;
  private goal = { target: new Vector3(), yaw: 0.6, pitch: 0.7, distance: 9000 };
  private keys = new Set<string>();
  private dragging = false;
  /** Right button held: a drag pans; a click without movement is left for orders. */
  private rightDown = false;
  private rightStart = new Vector2();
  /** True while the current right-button press has turned into a pan. */
  panning = false;
  /** Set when a right-button press ended as a pan, so a later right-click order can ignore it. */
  lastRightWasPan = false;
  private lastPointer = new Vector2();
  private pointer = new Vector2(-1, -1);
  private pointerInside = false;
  autoOrbit = 0;
  edgeScroll = true;
  enabled = true;

  constructor(readonly camera: PerspectiveCamera, readonly dom: HTMLElement, readonly limits: CameraLimits) {
    dom.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointermove', this.onMove);
    dom.addEventListener('wheel', this.onWheel, { passive: false });
    dom.addEventListener('pointerleave', () => (this.pointerInside = false));
    dom.addEventListener('pointerenter', () => (this.pointerInside = true));
    dom.addEventListener('auxclick', (e) => e.preventDefault());
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => this.keys.clear());
  }

  dispose(): void {
    this.dom.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointermove', this.onMove);
    this.dom.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
  }

  /** Jump the camera instantly. */
  set(target: Vector3, distance: number, yaw = this.goal.yaw, pitch = this.goal.pitch): void {
    this.goal.target.copy(target);
    this.goal.distance = distance;
    this.goal.yaw = yaw;
    this.goal.pitch = pitch;
    this.target.copy(target);
    this.distance = distance;
    this.yaw = yaw;
    this.pitch = pitch;
    this.apply();
  }

  /** Glide to look at a point. */
  focus(target: Vector3, distance?: number): void {
    this.goal.target.copy(target);
    if (distance !== undefined) this.goal.distance = MathUtils.clamp(distance, this.limits.minDistance, this.limits.maxDistance);
  }

  private onDown = (e: PointerEvent) => {
    if (!this.enabled) return;
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      this.dragging = true;
      this.lastPointer.set(e.clientX, e.clientY);
      e.preventDefault();
    } else if (e.button === 2) {
      this.rightDown = true;
      this.panning = false;
      this.rightStart.set(e.clientX, e.clientY);
      this.lastPointer.set(e.clientX, e.clientY);
      e.preventDefault();
    }
  };
  private onUp = (e: PointerEvent) => {
    this.dragging = false;
    if (e.button === 2 && this.rightDown) {
      this.lastRightWasPan = this.panning;
      this.rightDown = false;
      this.panning = false;
    }
  };
  private onMove = (e: PointerEvent) => {
    this.pointer.set(e.clientX, e.clientY);
    if (this.rightDown) {
      // A few pixels of slack so a plain right-click is never mistaken for a pan.
      if (!this.panning && this.rightStart.distanceTo(this.pointer) > 5) this.panning = true;
      if (this.panning) this.grabPan(this.lastPointer.x, this.lastPointer.y, e.clientX, e.clientY);
      this.lastPointer.set(e.clientX, e.clientY);
      return;
    }
    if (!this.dragging) return;
    const dx = e.clientX - this.lastPointer.x;
    const dy = e.clientY - this.lastPointer.y;
    this.lastPointer.set(e.clientX, e.clientY);
    this.goal.yaw -= dx * 0.0055;
    this.goal.pitch = MathUtils.clamp(this.goal.pitch + dy * 0.0045, this.limits.minPitch, this.limits.maxPitch);
  };
  private onWheel = (e: WheelEvent) => {
    if (!this.enabled) return;
    e.preventDefault();
    const factor = Math.exp(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * 0.0018);
    const before = this.goal.distance;
    this.goal.distance = MathUtils.clamp(before * factor, this.limits.minDistance, this.limits.maxDistance);
    // Zooming in drifts toward the point under the cursor.
    if (factor < 1) {
      const hit = this.groundUnderCursor(e.clientX, e.clientY);
      if (hit) this.goal.target.lerp(hit, (1 - this.goal.distance / before) * 0.9);
    }
  };
  private onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement)?.closest?.('input,select,textarea')) return;
    if (e.code.startsWith('Arrow')) e.preventDefault();
    this.keys.add(e.code);
  };
  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  /**
   * Right-drag pan: the point of the map under the cursor stays under the cursor, measured on the
   * horizontal plane at the look-at height. Grazing views fall back to a screen-scaled pan.
   */
  private grabPan(x0: number, y0: number, x1: number, y1: number): void {
    const a = this.groundUnderCursor(x0, y0);
    const b = this.groundUnderCursor(x1, y1);
    const limit = this.goal.distance * 0.5;
    if (a && b && a.distanceTo(b) < limit) {
      this.goal.target.add(a.sub(b).setY(0));
      return;
    }
    const h = this.dom.clientHeight || 1;
    const perPx = (2 * this.goal.distance * Math.tan((this.camera.fov * Math.PI) / 360)) / h;
    const fwd = new Vector3(-Math.sin(this.goal.yaw), 0, -Math.cos(this.goal.yaw));
    const right = new Vector3(Math.cos(this.goal.yaw), 0, -Math.sin(this.goal.yaw));
    this.goal.target.addScaledVector(right, -(x1 - x0) * perPx).addScaledVector(fwd, (y1 - y0) * perPx);
  }

  private groundUnderCursor(x: number, y: number): Vector3 | null {
    const rect = this.dom.getBoundingClientRect();
    const ndc = new Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
    const ray = new Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const plane = new Plane(new Vector3(0, 1, 0), -this.goal.target.y);
    const out = new Vector3();
    return ray.ray.intersectPlane(plane, out) ? out : null;
  }

  update(dt: number): void {
    const g = this.goal;
    if (this.enabled) {
      // Pan in the horizontal plane relative to the camera's heading.
      const speed = g.distance * 0.9 * dt;
      const fwd = new Vector3(-Math.sin(g.yaw), 0, -Math.cos(g.yaw));
      const right = new Vector3(Math.cos(g.yaw), 0, -Math.sin(g.yaw));
      const move = new Vector3();
      // Arrow keys pan (designer's decision: WASD is left free for unit orders such as A and S).
      if (this.keys.has('ArrowUp')) move.add(fwd);
      if (this.keys.has('ArrowDown')) move.sub(fwd);
      if (this.keys.has('ArrowRight')) move.add(right);
      if (this.keys.has('ArrowLeft')) move.sub(right);
      if (this.edgeScroll && this.pointerInside && !this.dragging && !this.rightDown) {
        const rect = this.dom.getBoundingClientRect();
        const m = 10;
        if (this.pointer.x <= rect.left + m) move.sub(right);
        if (this.pointer.x >= rect.right - m) move.add(right);
        if (this.pointer.y <= rect.top + m) move.add(fwd);
        if (this.pointer.y >= rect.bottom - m) move.sub(fwd);
      }
      if (move.lengthSq() > 0) g.target.addScaledVector(move.normalize(), speed);
      if (this.keys.has('KeyQ')) g.yaw += dt * 1.2;
      if (this.keys.has('KeyE')) g.yaw -= dt * 1.2;
    }
    g.yaw += this.autoOrbit * dt;
    g.target.clamp(this.limits.boundsMin, this.limits.boundsMax);

    const k = 1 - Math.exp(-dt * 7);
    this.target.lerp(g.target, k);
    this.yaw += (g.yaw - this.yaw) * k;
    this.pitch += (g.pitch - this.pitch) * k;
    this.distance += (g.distance - this.distance) * k;
    this.apply();
  }

  private apply(): void {
    const cp = Math.cos(this.pitch);
    this.camera.position.set(
      this.target.x + Math.sin(this.yaw) * cp * this.distance,
      this.target.y + Math.sin(this.pitch) * this.distance,
      this.target.z + Math.cos(this.yaw) * cp * this.distance,
    );
    this.camera.lookAt(this.target);
  }
}
