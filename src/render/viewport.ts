import * as THREE from 'three';
import type { ForceBreakdown, Quat, SceneSettings, Vec3 } from '../core';
import { FORCE_COLORS, cssVar } from '../theme';
import { ArrowTooltip } from './arrowTooltip';
import { AxisGizmo } from './axisGizmo';
import { CameraRig } from './camera';
import { FORCE_SCALE, ForceArrow, type VectorLike } from './forceArrow';
import { ForceHandle } from './forceHandle';
import { followCamera } from './infiniteGrid';
import { BodyObject, RopeObject } from './objects';
import { type Quality, detectQuality } from './quality';
import { createRenderer } from './renderer';
import { createScene } from './scene';
import { SelectionTool, type TransformOptions } from './selection';

/** Owns the three.js renderer, scene objects and camera rig. Knows nothing about the UI. */
export class Viewport {
  readonly rig: CameraRig;
  readonly quality: Quality;
  readonly selection: SelectionTool;
  /** Called while the user drags the force-preview handle (force in N). */
  onPreviewDrag: (force: VectorLike) => void = () => {};

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly floor: THREE.Mesh;
  private readonly bodies = new Map<string, BodyObject>();
  private readonly ropes = new Map<string, RopeObject>();
  private focusId: string | null = null;
  private readonly focusPoint = new THREE.Vector3();
  private forces: ForceBreakdown | null = null;
  private readonly arrows = {
    applied: new ForceArrow(FORCE_COLORS.applied),
    gravity: new ForceArrow(FORCE_COLORS.gravity),
    normal: new ForceArrow(FORCE_COLORS.normal),
    friction: new ForceArrow(FORCE_COLORS.friction),
    tension: new ForceArrow(FORCE_COLORS.tension),
  };
  /** Preview arrow is exactly linear (no clamping) so its tip can be dragged. */
  private readonly preview = new ForceArrow(FORCE_COLORS.preview, FORCE_SCALE, Infinity, 0);
  private readonly handle: ForceHandle;
  private readonly gizmo: AxisGizmo;
  private readonly tooltip: ArrowTooltip;
  private readonly raycaster = new THREE.Raycaster();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();

  constructor(container: HTMLElement) {
    this.quality = detectQuality();
    this.renderer = createRenderer(this.quality);
    container.appendChild(this.renderer.domElement);
    const built = createScene(this.quality);
    this.scene = built.scene;
    this.floor = built.floor;
    this.applyBackground();

    for (const a of Object.values(this.arrows)) this.scene.add(a.object);
    this.preview.object.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) Object.assign(m, { transparent: true, opacity: 0.55 });
    });
    this.scene.add(this.preview.object);

    this.rig = new CameraRig(this.renderer.domElement);
    this.rig.home.target.set(0, 0.6, 0);
    this.rig.resetView(false);
    this.rig.onFrameBall = () => this.frameSelected();

    this.handle = new ForceHandle(this.rig, this.renderer.domElement);
    this.handle.onDrag = (f) => this.onPreviewDrag(f);
    this.scene.add(this.handle.object);

    this.selection = new SelectionTool(this.rig, this.renderer.domElement, this.scene, () => [
      ...[...this.bodies.values()].map((b) => b.group),
      ...[...this.ropes.values()].map((r) => r.mesh),
      this.floor,
    ]);

    this.gizmo = new AxisGizmo(this.rig);
    container.append(this.gizmo.element);
    this.tooltip = new ArrowTooltip(this.rig, this.renderer.domElement, [
      { arrow: this.arrows.applied, label: () => 'Applied force (sum of active forces)', color: FORCE_COLORS.applied },
      { arrow: this.arrows.gravity, label: () => 'Gravity', color: FORCE_COLORS.gravity },
      { arrow: this.arrows.normal, label: () => 'Normal force', color: FORCE_COLORS.normal },
      { arrow: this.arrows.friction, label: () => `Friction (${this.forces?.frictionKind ?? 'none'})`, color: FORCE_COLORS.friction },
      { arrow: this.arrows.tension, label: () => 'Rope tension', color: FORCE_COLORS.tension },
      { arrow: this.preview, label: () => 'Preview: force to apply (drag the tip)', color: FORCE_COLORS.preview },
    ]);
    container.append(this.tooltip.element);

    let first = true;
    const resize = () => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      this.renderer.setSize(w, h, false);
      this.rig.setAspect(w / h);
      // Narrow (portrait) screens need the camera further back to fit the scene.
      this.rig.home.distance = 4 / Math.min(1, Math.max(0.45, (w / h) * 1.2));
      if (first) {
        first = false;
        this.rig.resetView(false);
      }
    };
    new ResizeObserver(resize).observe(container);
    resize();
  }

  /** Create, update and remove 3D objects to match the scene. */
  syncScene(scene: SceneSettings): void {
    const scaling = this.selection.isDragging && this.selection.mode === 'scale' ? this.selection.draggingId : null;
    const bodyIds = new Set(scene.bodies.map((b) => b.id));
    for (const [id, b] of this.bodies) {
      if (!bodyIds.has(id)) {
        this.scene.remove(b.group);
        b.dispose();
        this.bodies.delete(id);
      }
    }
    for (const spec of scene.bodies) {
      const b = this.bodies.get(spec.id);
      if (!b) {
        const created = new BodyObject(spec);
        this.bodies.set(spec.id, created);
        this.scene.add(created.group);
      } else {
        b.set(spec, scaling === spec.id);
      }
    }
    const ropeIds = new Set(scene.ropes.map((r) => r.id));
    for (const [id, r] of this.ropes) {
      if (!ropeIds.has(id)) {
        this.scene.remove(r.mesh);
        r.dispose();
        this.ropes.delete(id);
      }
    }
    for (const spec of scene.ropes) {
      const r = this.ropes.get(spec.id);
      if (r) r.spec = spec;
      else {
        const created = new RopeObject(spec);
        this.ropes.set(spec.id, created);
        this.scene.add(created.mesh);
      }
    }
  }

  /** Pose of a body from the simulation (skipped while the user drags it with the gizmo). */
  setBodyPose(id: string, origin: Vec3, q: Quat): void {
    if (this.selection.draggingId === id && this.selection.mode !== 'translate') return;
    this.bodies.get(id)?.setPose(origin, q);
  }

  /** The body that force arrows, the preview and "frame" refer to, and its centre of mass. */
  setFocus(id: string | null, com?: Vec3): void {
    this.focusId = id;
    if (com) this.focusPoint.set(com.x, com.y, com.z);
  }

  /** The 3D object for a selectable id (null if none). */
  objectFor(id: string | null): THREE.Object3D | null {
    if (!id) return null;
    if (id === 'floor') return this.floor;
    return this.bodies.get(id)?.group ?? this.ropes.get(id)?.mesh ?? null;
  }

  /** Select an object in the 3D view (highlight + gizmo). */
  select(id: string | null, options: TransformOptions | null): void {
    this.selection.setSelected(id, this.objectFor(id), options);
  }

  /** Show the focused body's force arrows (null hides them). Contact forces start at the contact point. */
  setForces(f: ForceBreakdown | null): void {
    if (!this.focusId) f = null;
    this.forces = f;
    const c = this.focusPoint;
    const contact = f?.contactPoint ?? c;
    this.arrows.applied.set(c, f?.applied ?? null);
    this.arrows.gravity.set(c, f?.gravity ?? null);
    this.arrows.normal.set(contact, f && f.contactPoint ? f.normal : null);
    this.arrows.friction.set(contact, f && f.contactPoint ? f.friction : null);
    this.arrows.tension.set(c, f?.tension ?? null);
  }

  /** Preview of a force about to be applied to the focused body, with a draggable tip. */
  setPreview(force: Vec3 | null): void {
    const f = this.focusId ? force : null;
    this.preview.set(this.focusPoint, f);
    this.handle.set(this.focusPoint, f);
  }

  /** Frame the selected object (or the focused body). */
  frameSelected(): void {
    const obj = this.selection.selectedObject ?? (this.focusId ? this.bodies.get(this.focusId)?.group : null);
    if (!obj || obj === this.floor) return;
    const box = new THREE.Box3().setFromObject(obj);
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    this.rig.frame(sphere.center, Math.max(0.3, sphere.radius * 1.6));
  }

  frameAll(): void {
    this.rig.resetView();
  }

  /** A point on top of whatever is under (x, z) — the floor or the highest object. */
  surfacePointBelow(x: number, z: number): Vec3 {
    this.raycaster.set(new THREE.Vector3(x, 100, z), new THREE.Vector3(0, -1, 0));
    const hits = this.raycaster.intersectObjects([...this.bodies.values()].map((s) => s.group), true);
    return { x, y: hits[0]?.point.y ?? 0, z };
  }

  /** Floor point under the centre of the view (where new objects are placed). */
  viewTargetOnFloor(): Vec3 {
    const t = this.rig.controls.target;
    return { x: t.x, y: 0, z: t.z };
  }

  render(dt: number): void {
    // Ropes follow the current poses of the bodies they connect.
    for (const r of this.ropes.values()) {
      const a = this.bodies.get(r.spec.a.body), b = this.bodies.get(r.spec.b.body);
      if (a && b) r.update(a.toWorld(r.spec.a.anchor, this.tmpA), b.toWorld(r.spec.b.anchor, this.tmpB));
    }
    if (this.focusId && this.rig.follow) this.rig.track(this.focusPoint.clone());
    else this.rig.track(new THREE.Vector3());
    this.rig.update(dt);
    followCamera(this.floor, this.rig.camera);
    this.selection.update();
    this.gizmo.update();
    this.tooltip.update();
    this.renderer.render(this.scene, this.rig.camera);
  }

  private applyBackground(): void {
    const bg = new THREE.Color(cssVar('--scene-bg', '#2b2f36'));
    this.scene.background = bg;
    if (this.scene.fog) this.scene.fog.color.copy(bg);
  }
}
