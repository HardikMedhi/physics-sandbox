import * as THREE from 'three';
import type { ForceBreakdown, SceneSettings, Vec3 } from '../core';
import { FORCE_COLORS, cssVar } from '../theme';
import { ArrowTooltip } from './arrowTooltip';
import { AxisGizmo } from './axisGizmo';
import { CameraRig } from './camera';
import { FORCE_SCALE, ForceArrow, type VectorLike } from './forceArrow';
import { ForceHandle } from './forceHandle';
import { followCamera } from './infiniteGrid';
import { BallObject, ShapeObject } from './objects';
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
  private readonly balls = new Map<string, BallObject>();
  private readonly shapes = new Map<string, ShapeObject>();
  private radii = new Map<string, number>();
  private focusId: string | null = null;
  private forces: ForceBreakdown | null = null;
  private readonly arrows = {
    applied: new ForceArrow(FORCE_COLORS.applied),
    gravity: new ForceArrow(FORCE_COLORS.gravity),
    normal: new ForceArrow(FORCE_COLORS.normal),
    friction: new ForceArrow(FORCE_COLORS.friction),
  };
  /** Preview arrow is exactly linear (no clamping) so its tip can be dragged. */
  private readonly preview = new ForceArrow(FORCE_COLORS.preview, FORCE_SCALE, Infinity, 0);
  private readonly handle: ForceHandle;
  private readonly gizmo: AxisGizmo;
  private readonly tooltip: ArrowTooltip;
  private readonly raycaster = new THREE.Raycaster();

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
      ...[...this.balls.values()].map((b) => b.mesh),
      ...[...this.shapes.values()].map((s) => s.group),
      this.floor,
    ]);

    this.gizmo = new AxisGizmo(this.rig);
    container.append(this.gizmo.element);
    this.tooltip = new ArrowTooltip(this.rig, this.renderer.domElement, [
      { arrow: this.arrows.applied, label: () => 'Applied force (sum of active forces)', color: FORCE_COLORS.applied },
      { arrow: this.arrows.gravity, label: () => 'Gravity', color: FORCE_COLORS.gravity },
      { arrow: this.arrows.normal, label: () => 'Normal force', color: FORCE_COLORS.normal },
      { arrow: this.arrows.friction, label: () => `Friction (${this.forces?.frictionKind ?? 'none'})`, color: FORCE_COLORS.friction },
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
    const dragging = this.selection.isDragging && this.selection.mode === 'scale' ? this.selection.draggingId : null;
    const ballIds = new Set(scene.balls.map((b) => b.id));
    for (const [id, b] of this.balls) {
      if (!ballIds.has(id)) {
        this.scene.remove(b.mesh);
        b.dispose();
        this.balls.delete(id);
      }
    }
    this.radii = new Map(scene.balls.map((b) => [b.id, b.radius]));
    for (const spec of scene.balls) {
      let b = this.balls.get(spec.id);
      if (!b) {
        b = new BallObject(spec);
        b.mesh.position.set(spec.position.x, spec.position.y, spec.position.z);
        this.balls.set(spec.id, b);
        this.scene.add(b.mesh);
      }
      if (dragging !== spec.id) b.setRadius(spec.radius);
    }
    const shapeIds = new Set(scene.shapes.map((s) => s.id));
    for (const [id, s] of this.shapes) {
      if (!shapeIds.has(id)) {
        this.scene.remove(s.group);
        s.dispose();
        this.shapes.delete(id);
      }
    }
    for (const spec of scene.shapes) {
      const s = this.shapes.get(spec.id);
      if (!s) {
        const created = new ShapeObject(spec);
        this.shapes.set(spec.id, created);
        this.scene.add(created.group);
      } else {
        s.set(spec, dragging === spec.id);
      }
    }
  }

  setBallPosition(id: string, p: Vec3): void {
    this.balls.get(id)?.mesh.position.set(p.x, p.y, p.z);
  }

  /** The ball that force arrows, the preview and "frame" refer to. */
  setFocus(id: string): void {
    this.focusId = id;
  }

  /** The 3D object for a selectable id (null if none). */
  objectFor(id: string | null): THREE.Object3D | null {
    if (!id) return null;
    if (id === 'floor') return this.floor;
    return this.balls.get(id)?.mesh ?? this.shapes.get(id)?.group ?? null;
  }

  /** Select an object in the 3D view (highlight + gizmo). */
  select(id: string | null, options: TransformOptions | null): void {
    this.selection.setSelected(id, this.objectFor(id), options);
  }

  /** Show the focused ball's force arrows (null hides them). Contact forces start at the contact point. */
  setForces(f: ForceBreakdown | null): void {
    this.forces = f;
    const ball = this.focusId ? this.balls.get(this.focusId)?.mesh : undefined;
    if (!ball) f = null;
    const c = ball?.position ?? new THREE.Vector3();
    const r = (this.focusId && this.radii.get(this.focusId)) || 0;
    const n = f?.contacts[0]?.normal ?? { x: 0, y: 1, z: 0 };
    const contact = { x: c.x - n.x * r, y: c.y - n.y * r, z: c.z - n.z * r };
    this.arrows.applied.set(c, f?.applied ?? null);
    this.arrows.gravity.set(c, f?.gravity ?? null);
    this.arrows.normal.set(contact, f?.normal ?? null);
    this.arrows.friction.set(contact, f?.friction ?? null);
  }

  /** Preview of a force about to be applied to the focused ball, with a draggable tip. */
  setPreview(force: Vec3 | null): void {
    const ball = this.focusId ? this.balls.get(this.focusId)?.mesh : undefined;
    const origin = ball?.position ?? new THREE.Vector3();
    this.preview.set(origin, ball ? force : null);
    this.handle.set(origin, ball ? force : null);
  }

  /** Frame the selected object (or the focused ball). */
  frameSelected(): void {
    const obj = this.selection.selectedObject ?? (this.focusId ? this.balls.get(this.focusId)?.mesh : null);
    if (!obj || obj === this.floor) return;
    const box = new THREE.Box3().setFromObject(obj);
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    this.rig.frame(sphere.center, Math.max(0.3, sphere.radius * 1.6));
  }

  frameAll(): void {
    this.rig.resetView();
  }

  /** A point on top of whatever is under (x, z) — the floor or the highest shape. */
  surfacePointBelow(x: number, z: number): Vec3 {
    this.raycaster.set(new THREE.Vector3(x, 100, z), new THREE.Vector3(0, -1, 0));
    const hits = this.raycaster.intersectObjects([...this.shapes.values()].map((s) => s.group), true);
    return { x, y: hits[0]?.point.y ?? 0, z };
  }

  /** Floor point under the centre of the view (where new objects are placed). */
  viewTargetOnFloor(): Vec3 {
    const t = this.rig.controls.target;
    return { x: t.x, y: 0, z: t.z };
  }

  render(dt: number): void {
    if (this.focusId && this.rig.follow) {
      const b = this.balls.get(this.focusId);
      if (b) this.rig.track(b.mesh.position);
    } else {
      this.rig.track(new THREE.Vector3());
    }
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
