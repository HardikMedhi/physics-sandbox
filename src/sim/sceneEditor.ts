import {
  type AppliedForce,
  type AppliedForceSpec,
  type BodyPatch,
  DEFAULT_SCENE,
  type Material,
  type ObjectKind,
  type RopePatch,
  type SceneSettings,
  type Vec3,
  addObject,
  bodyById,
  buildWorldParams,
  kindOf,
  removeObject,
  renameObject,
  updateBody,
  updateFloor,
  updateRope,
} from '../core';
import type { SimulationController } from './controller';
import { Emitter } from './emitter';

/** An object id, or one of the two scene-level items. */
export type SelectionId = string;
export const FLOOR_ID = 'floor';
export const WORLD_ID = 'world';

export interface EditorEvents extends Record<string, unknown> {
  scene: SceneSettings;
  selection: SelectionId | null;
  /** the free-moving body that forces, plots and the readout refer to (null if there is none) */
  focus: string | null;
  /** undo/redo availability changed */
  history: void;
}

/** Everything undo/redo restores: the scene and the applied forces. Both are immutable values. */
interface Snapshot {
  readonly scene: SceneSettings;
  readonly schedule: readonly AppliedForce[];
}

/** Maximum number of undo steps kept. */
export const UNDO_LIMIT = 50;

/**
 * Owns the editable scene, the selection and the focused ball. Every edit is
 * applied to the scene, then the simulation is rebuilt from the new initial
 * conditions.
 */
export class SceneEditor {
  readonly events = new Emitter<EditorEvents>();
  private _scene: SceneSettings;
  private _selection: SelectionId | null = null;
  private _focus: string | null;
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  /** state before an ongoing gizmo drag (the whole drag becomes one undo step) */
  private batch: Snapshot | null = null;

  constructor(
    private readonly sim: SimulationController,
    initial: SceneSettings,
  ) {
    this._scene = initial;
    this._focus = SceneEditor.firstDynamic(initial);
  }

  get scene(): SceneSettings {
    return this._scene;
  }

  get selection(): SelectionId | null {
    return this._selection;
  }

  /** The free-moving body that forces are applied to and plots/readouts show. */
  get focusBody(): string | null {
    return this._focus;
  }

  private static firstDynamic(s: SceneSettings): string | null {
    return (s.bodies.find((b) => b.kind === 'ball' && !b.fixed) ?? s.bodies.find((b) => !b.fixed))?.id ?? null;
  }

  /** Keep the focus on an existing free-moving body. */
  private fixFocus(): void {
    const f = this._focus ? bodyById(this._scene, this._focus) : undefined;
    if (f && !f.fixed) return;
    const next = SceneEditor.firstDynamic(this._scene);
    if (next !== this._focus) {
      this._focus = next;
      this.events.emit('focus', next);
    }
  }

  kindOf(id: string | null): ObjectKind | 'floor' | 'world' | null {
    if (!id) return null;
    if (id === FLOOR_ID) return 'floor';
    if (id === WORLD_ID) return 'world';
    return kindOf(this._scene, id);
  }

  nameOf(id: string): string {
    if (id === FLOOR_ID) return 'Floor';
    if (id === WORLD_ID) return 'World';
    return [...this._scene.bodies, ...this._scene.ropes].find((o) => o.id === id)?.name ?? id;
  }

  select(id: SelectionId | null): void {
    if (id && !this.kindOf(id)) id = null;
    if (id !== this._selection) {
      this._selection = id;
      this.events.emit('selection', id);
    }
    const body = id ? bodyById(this._scene, id) : undefined;
    if (body && !body.fixed && id !== this._focus) {
      this._focus = body.id;
      this.events.emit('focus', body.id);
    }
  }

  /**
   * Called when the user starts dragging an object in the 3D view: editing
   * moves the initial conditions, so show t = 0 where the edit is visible.
   */
  beginDirectEdit(): void {
    this.sim.pause();
    this.sim.seek(0);
    this.batch = this.snapshot();
  }

  /** The drag ended: record it as a single undo step. */
  endDirectEdit(): void {
    const before = this.batch;
    this.batch = null;
    if (before && (before.scene !== this._scene || before.schedule !== this.sim.schedule)) this.record(before);
  }

  // ---- undo / redo -------------------------------------------------------------
  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  undo(): void {
    const s = this.past.pop();
    if (!s) return;
    this.future.push(this.snapshot());
    this.restore(s);
  }

  redo(): void {
    const s = this.future.pop();
    if (!s) return;
    this.past.push(this.snapshot());
    this.restore(s);
  }

  // ---- forces (undoable) ----------------------------------------------------------
  applyForce(spec: AppliedForceSpec): void {
    const before = this.snapshot();
    if (this.sim.applyForce(spec)) this.record(before);
  }

  removeForce(id: string): void {
    const before = this.snapshot();
    this.sim.removeForce(id);
    this.record(before);
  }

  /** Remove all forces and return to t = 0 (undoable). */
  resetSimulation(): void {
    const before = this.snapshot();
    this.sim.reset();
    if (before.schedule.length > 0) this.record(before);
  }

  /** Add an object near `at`; selects it. Returns false when the limit is reached. */
  add(kind: ObjectKind, at: Vec3): boolean {
    const r = addObject(this._scene, kind, at, this._selection ?? this._focus);
    if (!r) return false;
    this.commit(r.scene);
    this.select(r.id);
    return true;
  }

  remove(id: string): void {
    const next = removeObject(this._scene, id);
    if (next === this._scene) return;
    if (this._selection === id) this.select(null);
    this.commit(next);
  }

  deleteSelected(): void {
    if (this._selection && this._selection !== FLOOR_ID && this._selection !== WORLD_ID) this.remove(this._selection);
  }

  canRemove(id: string): boolean {
    const k = this.kindOf(id);
    if (k === 'floor' || k === 'world' || !k) return false;
    return k === 'rope' || this._scene.bodies.length > 1;
  }

  updateBody(id: string, patch: BodyPatch): void {
    this.commit(updateBody(this._scene, id, patch));
  }

  updateRope(id: string, patch: RopePatch): void {
    this.commit(updateRope(this._scene, id, patch));
  }

  rename(id: string, name: string): void {
    this.commit(renameObject(this._scene, id, name));
  }

  updateFloor(patch: Partial<Material>): void {
    this.commit(updateFloor(this._scene, patch));
  }

  setGravity(g: number): void {
    this.commit({ ...this._scene, gravity: Math.max(0, g) });
  }

  /** Back to the starting scene (one table, one ball), no forces, t = 0. */
  newScene(): void {
    const before = this.snapshot();
    this.select(null);
    this.sim.reset();
    this.commit(DEFAULT_SCENE, false);
    this.record(before);
    this._focus = SceneEditor.firstDynamic(DEFAULT_SCENE);
    this.events.emit('focus', this._focus);
  }

  private snapshot(): Snapshot {
    return { scene: this._scene, schedule: this.sim.schedule };
  }

  private record(before: Snapshot): void {
    if (this.batch) return; // inside a drag: recorded once at the end
    this.past.push(before);
    if (this.past.length > UNDO_LIMIT) this.past.shift();
    this.future = [];
    this.events.emit('history', undefined);
  }

  private restore(s: Snapshot): void {
    this._scene = s.scene;
    this.sim.restore(buildWorldParams(s.scene), s.schedule);
    this.events.emit('scene', s.scene);
    if (this._selection && !this.kindOf(this._selection)) this.select(null);
    this.fixFocus();
    this.events.emit('history', undefined);
  }

  private commit(next: SceneSettings, record = true): void {
    if (next === this._scene) return;
    const before = this.snapshot();
    this._scene = next;
    this.sim.setParams(buildWorldParams(next));
    this.events.emit('scene', next);
    if (this._selection && !this.kindOf(this._selection)) this.select(null);
    this.fixFocus();
    if (record) this.record(before);
  }
}
