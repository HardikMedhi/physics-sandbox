import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { type Modifiers, dragFactor, snapIncrement, snapTo } from '../sim/snapping';
import type { CameraRig } from './camera';

export type TransformMode = 'translate' | 'rotate' | 'scale';

/** How the selected object may be transformed with the gizmo. */
export interface TransformOptions {
  modes: readonly TransformMode[];
  /** allow moving along y (the table only moves in the floor plane) */
  translateY: boolean;
  /** force equal scale on all axes (a sphere stays a sphere) */
  uniformScale: boolean;
  /** snap a scale (in place) so the object's real dimensions land on increments */
  snapScale?: (scale: THREE.Vector3, m: Modifiers) => void;
}

const DEG = Math.PI / 180;
/** A single drag step may move the object at most this many times the pointer's on-screen movement. */
const MAX_SCREEN_RATIO = 1.5;

/** Raw gizmo transform at the previous pointer event, and our processed (accumulated) transform. */
interface DragState {
  rawPos: THREE.Vector3;
  rawQuat: THREE.Quaternion;
  rawScale: THREE.Vector3;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  scale: THREE.Vector3;
  pointer: { x: number; y: number };
}

const CLICK_PX = 5;

/**
 * Click-to-select (raycast against objects tagged with userData.selectId),
 * a highlight box around the selection, and a move/scale gizmo
 * (three.js TransformControls) for objects that allow it.
 */
export class SelectionTool {
  readonly transform: TransformControls;
  /** User clicked an object (its selectId) or empty space (null). */
  onPick: (id: string | null) => void = () => {};
  onTransformStart: (id: string, mode: TransformMode) => void = () => {};
  /** Live during a drag. */
  onTransformChange: (id: string, object: THREE.Object3D, mode: TransformMode) => void = () => {};
  onTransformEnd: (id: string, object: THREE.Object3D, mode: TransformMode) => void = () => {};

  private readonly box: THREE.BoxHelper;
  private readonly raycaster = new THREE.Raycaster();
  private selected: THREE.Object3D | null = null;
  private selectedId: string | null = null;
  private options: TransformOptions | null = null;
  private _mode: TransformMode = 'translate';
  private downAt: { x: number; y: number } | null = null;
  private transformUsed = false;
  private pointer = { x: 0, y: 0 };
  private mods: Modifiers = { snap: false, precise: false };
  private drag: DragState | null = null;
  /** Fraction of the pointer movement applied to the object (drag-speed preference). */
  speed = 0.6;

  constructor(
    private readonly rig: CameraRig,
    private readonly dom: HTMLElement,
    scene: THREE.Scene,
    private readonly pickables: () => THREE.Object3D[],
  ) {
    this.box = new THREE.BoxHelper(new THREE.Object3D(), 0xff9f43); // Blender-like orange selection
    this.box.visible = false;
    (this.box.material as THREE.LineBasicMaterial).depthTest = false;
    this.box.renderOrder = 9;
    scene.add(this.box);

    const tc = new TransformControls(rig.camera, dom);
    tc.setSize(0.8);
    tc.addEventListener('dragging-changed', (e) => {
      const dragging = (e as unknown as { value: boolean }).value;
      rig.controls.enabled = !dragging;
      if (!this.selected || !this.selectedId) return;
      if (dragging) {
        this.transformUsed = true;
        const o = this.selected;
        this.drag = {
          rawPos: o.position.clone(), rawQuat: o.quaternion.clone(), rawScale: o.scale.clone(),
          pos: o.position.clone(), quat: o.quaternion.clone(), scale: o.scale.clone(),
          pointer: { ...this.pointer },
        };
        this.onTransformStart(this.selectedId, this._mode);
      } else {
        this.drag = null;
        this.onTransformEnd(this.selectedId, this.selected, this._mode);
      }
    });
    tc.addEventListener('objectChange', () => {
      if (!this.selected || !this.selectedId) return;
      if (this.drag) this.processDrag(this.selected, this.drag);
      this.onTransformChange(this.selectedId, this.selected, this._mode);
    });
    scene.add(tc.getHelper());
    this.transform = tc;

    // Track the pointer and modifier keys before the gizmo handles the event (capture phase).
    const track = (e: PointerEvent) => {
      this.pointer = { x: e.clientX, y: e.clientY };
      this.mods = { snap: e.ctrlKey || e.metaKey, precise: e.shiftKey };
    };
    dom.addEventListener('pointermove', track, { capture: true });
    dom.addEventListener('pointerdown', track, { capture: true });
    const keys = (e: KeyboardEvent) => (this.mods = { snap: e.ctrlKey || e.metaKey, precise: e.shiftKey });
    window.addEventListener('keydown', keys);
    window.addEventListener('keyup', keys);
    dom.addEventListener('pointerdown', (e) => {
      this.downAt = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    });
    dom.addEventListener('pointerup', (e) => {
      const down = this.downAt;
      const usedGizmo = this.transformUsed;
      this.downAt = null;
      this.transformUsed = false;
      if (!down || usedGizmo || Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_PX) return;
      this.onPick(this.pick(e));
    });
  }

  get mode(): TransformMode {
    return this._mode;
  }

  get isDragging(): boolean {
    return this.transform.dragging;
  }

  get selectedObject(): THREE.Object3D | null {
    return this.selected;
  }

  /** Transform modes available for the current selection. */
  get availableModes(): readonly TransformMode[] {
    return this.options?.modes ?? [];
  }

  /** Id of the object being dragged with the gizmo, if any. */
  get draggingId(): string | null {
    return this.transform.dragging ? this.selectedId : null;
  }

  /** Highlight an object and attach the gizmo if options allow transforming it. */
  setSelected(id: string | null, object: THREE.Object3D | null, options: TransformOptions | null): void {
    this.selectedId = id;
    this.selected = object;
    this.options = options;
    if (object && id !== 'floor') {
      this.box.setFromObject(object);
      this.box.visible = true;
    } else {
      this.box.visible = false;
    }
    if (object && options && options.modes.length > 0) {
      if (!options.modes.includes(this._mode)) this._mode = options.modes[0];
      this.transform.attach(object);
      this.applyMode();
    } else {
      this.transform.detach();
    }
  }

  setMode(mode: TransformMode): void {
    if (!this.options?.modes.includes(mode)) return;
    this._mode = mode;
    this.applyMode();
  }

  /** Call every frame: follows camera switches and moving objects. */
  update(): void {
    if (this.transform.camera !== this.rig.camera) this.transform.camera = this.rig.camera;
    if (this.box.visible && this.selected) this.box.setFromObject(this.selected);
  }

  /** World units per screen pixel at a point (for limiting how far one drag step may move). */
  private worldPerPixel(p: THREE.Vector3): number {
    const cam = this.rig.camera;
    const h = Math.max(1, this.dom.clientHeight);
    if ((cam as THREE.OrthographicCamera).isOrthographicCamera) {
      const o = cam as THREE.OrthographicCamera;
      return (o.top - o.bottom) / o.zoom / h;
    }
    const fov = ((cam as THREE.PerspectiveCamera).fov * Math.PI) / 180;
    return (2 * cam.position.distanceTo(p) * Math.tan(fov / 2)) / h;
  }

  /**
   * Turn the gizmo's raw transform into the applied one. Works incrementally
   * (per pointer event) so pressing or releasing Shift mid-drag never jumps:
   *  - each step is limited to MAX_SCREEN_RATIO × the pointer's on-screen
   *    movement (an axis pointing almost at the camera otherwise makes tiny
   *    mouse movements produce huge jumps), then scaled by the drag speed and,
   *    with Shift, by the precision factor;
   *  - with Ctrl the result is snapped (grid position, angle steps, sizes).
   */
  private processDrag(o: THREE.Object3D, d: DragState): void {
    const m = this.mods;
    const k = dragFactor(this.speed, m);
    const pixels = Math.hypot(this.pointer.x - d.pointer.x, this.pointer.y - d.pointer.y);
    d.pointer = { ...this.pointer };

    if (this._mode === 'translate') {
      const step = o.position.clone().sub(d.rawPos);
      d.rawPos.copy(o.position);
      const max = pixels * this.worldPerPixel(d.pos) * MAX_SCREEN_RATIO;
      if (step.length() > max) step.setLength(max);
      d.pos.addScaledVector(step, k);
      const out = d.pos.clone();
      if (m.snap) {
        const inc = snapIncrement('move', m);
        const axis = this.transform.axis ?? 'XYZ';
        if (axis.includes('X')) out.x = snapTo(out.x, inc);
        if (axis.includes('Y')) out.y = snapTo(out.y, inc);
        if (axis.includes('Z')) out.z = snapTo(out.z, inc);
      }
      o.position.copy(out);
    } else if (this._mode === 'rotate') {
      // The gizmo rotates in world space: q = Δq · q_prev.
      const dq = o.quaternion.clone().multiply(d.rawQuat.clone().invert()).normalize();
      d.rawQuat.copy(o.quaternion);
      if (dq.w < 0) dq.set(-dq.x, -dq.y, -dq.z, -dq.w);
      const angle = 2 * Math.acos(Math.min(1, dq.w));
      if (angle > 1e-9) {
        const axis = new THREE.Vector3(dq.x, dq.y, dq.z).normalize();
        d.quat.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, angle * k));
      }
      o.quaternion.copy(d.quat);
      if (m.snap) {
        const inc = snapIncrement('rotate', m);
        const e = new THREE.Euler().setFromQuaternion(d.quat, 'XYZ');
        o.rotation.set(snapTo(e.x / DEG, inc) * DEG, snapTo(e.y / DEG, inc) * DEG, snapTo(e.z / DEG, inc) * DEG, 'XYZ');
      }
    } else {
      const step = o.scale.clone().sub(d.rawScale);
      d.rawScale.copy(o.scale);
      d.scale.addScaledVector(step, k);
      d.scale.max(new THREE.Vector3(0.01, 0.01, 0.01));
      const out = d.scale.clone();
      if (this.options?.uniformScale) {
        // Use whichever axis the user changed most for all three.
        const s = [out.x, out.y, out.z].reduce((a, b) => (Math.abs(b - 1) > Math.abs(a - 1) ? b : a));
        out.setScalar(s);
        d.scale.setScalar(s);
      }
      if (m.snap) this.options?.snapScale?.(out, m);
      o.scale.copy(out);
    }
  }

  private applyMode(): void {
    const tc = this.transform;
    tc.setMode(this._mode);
    const allowY = this._mode === 'scale' || (this.options?.translateY ?? true);
    tc.showY = allowY;
  }

  private pick(e: PointerEvent): string | null {
    const r = this.dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.rig.camera);
    for (const hit of this.raycaster.intersectObjects(this.pickables(), true)) {
      let o: THREE.Object3D | null = hit.object;
      let visible = true;
      let id: string | null = null;
      while (o) {
        if (!o.visible) visible = false;
        if (!id && typeof o.userData.selectId === 'string') id = o.userData.selectId;
        o = o.parent;
      }
      if (visible && id) return id;
    }
    return null;
  }
}
