import {
  type BallPatch,
  DEFAULT_SCENE,
  type Material,
  type ObjectKind,
  type SceneSettings,
  type ShapePatch,
  type Vec3,
  addObject,
  buildWorldParams,
  kindOf,
  removeObject,
  renameObject,
  updateBall,
  updateFloor,
  updateShape,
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
  /** the ball that forces, plots and the readout refer to */
  focus: string;
}

/**
 * Owns the editable scene, the selection and the focused ball. Every edit is
 * applied to the scene, then the simulation is rebuilt from the new initial
 * conditions.
 */
export class SceneEditor {
  readonly events = new Emitter<EditorEvents>();
  private _scene: SceneSettings;
  private _selection: SelectionId | null = null;
  private _focus: string;

  constructor(
    private readonly sim: SimulationController,
    initial: SceneSettings,
  ) {
    this._scene = initial;
    this._focus = initial.balls[0].id;
  }

  get scene(): SceneSettings {
    return this._scene;
  }

  get selection(): SelectionId | null {
    return this._selection;
  }

  /** The ball forces are applied to and plots/readouts show. */
  get focusBall(): string {
    return this._focus;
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
    return [...this._scene.balls, ...this._scene.shapes].find((o) => o.id === id)?.name ?? id;
  }

  select(id: SelectionId | null): void {
    if (id && !this.kindOf(id)) id = null;
    if (id !== this._selection) {
      this._selection = id;
      this.events.emit('selection', id);
    }
    if (id && this.kindOf(id) === 'ball' && id !== this._focus) {
      this._focus = id;
      this.events.emit('focus', id);
    }
  }

  /**
   * Called when the user starts dragging an object in the 3D view: editing
   * moves the initial conditions, so show t = 0 where the edit is visible.
   */
  beginDirectEdit(): void {
    this.sim.pause();
    this.sim.seek(0);
  }

  /** Add an object near `at`; selects it. Returns false when the limit is reached. */
  add(kind: ObjectKind, at: Vec3): boolean {
    const r = addObject(this._scene, kind, at);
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
    if (!next.balls.some((b) => b.id === this._focus)) {
      this._focus = next.balls[0].id;
      this.events.emit('focus', this._focus);
    }
  }

  deleteSelected(): void {
    if (this._selection && this._selection !== FLOOR_ID && this._selection !== WORLD_ID) this.remove(this._selection);
  }

  canRemove(id: string): boolean {
    const k = this.kindOf(id);
    if (k === 'floor' || k === 'world' || !k) return false;
    return k !== 'ball' || this._scene.balls.length > 1;
  }

  updateBall(id: string, patch: BallPatch): void {
    this.commit(updateBall(this._scene, id, patch));
  }

  updateShape(id: string, patch: ShapePatch): void {
    this.commit(updateShape(this._scene, id, patch));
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
    this.select(null);
    this.sim.reset();
    this.commit(DEFAULT_SCENE);
    this._focus = DEFAULT_SCENE.balls[0].id;
    this.events.emit('focus', this._focus);
  }

  private commit(next: SceneSettings): void {
    this._scene = next;
    this.sim.setParams(buildWorldParams(next));
    this.events.emit('scene', next);
  }
}
