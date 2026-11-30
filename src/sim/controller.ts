import {
  type AppliedForce,
  type AppliedForceSpec,
  type ForceBreakdown,
  type FrictionKind,
  type Sample,
  type WorldParams,
  History,
  totalAppliedForce,
  vec3,
} from '../core';
import { PhysicsWorld, type WorldSnapshot } from '../physics/engine';
import { Emitter } from './emitter';

export const MIN_DT = 0.001;
export const MAX_DT = 0.1;
export const MIN_DURATION = 1;
export const MAX_DURATION = 120;

export interface SimEvents extends Record<string, unknown> {
  /** playhead moved; payload = current time, s */
  time: number;
  /** recorded history changed (grew, truncated or rebuilt) */
  history: void;
  schedule: readonly AppliedForce[];
  playing: boolean;
  /** dt, duration or physical parameters changed */
  config: void;
}

let nextForceId = 1;

/** Aim for about this many world snapshots over the whole duration (fast rewinds, bounded memory). */
const SNAPSHOTS = 50;
const FRICTION_KINDS: FrictionKind[] = ['none', 'static', 'kinetic'];

/**
 * Owns the simulation state and the timeline. UI and rendering talk to it
 * only through these commands and the events above, so this is the seam
 * where native shells plug in later. Each body has its own recorded History.
 */
export class SimulationController {
  readonly events = new Emitter<SimEvents>();

  private world!: PhysicsWorld;
  private histories = new Map<string, History>();
  private ids: string[] = [];
  private snapshots: WorldSnapshot[] = [];
  private _schedule: AppliedForce[] = [];
  private _params: WorldParams;
  private _dt: number;
  private _duration: number;
  private index = 0;
  private _playing = false;
  private _rate = 1;
  /** sim-time clock while playing (fractional steps accumulate here) */
  private clock = 0;

  constructor(params: WorldParams, dt = 0.01, duration = 20) {
    this._params = params;
    this._dt = clampDt(dt);
    this._duration = clampDuration(duration);
    this.rebuild();
  }

  // ---- queries --------------------------------------------------------------
  get params(): WorldParams { return this._params; }
  get dt(): number { return this._dt; }
  get duration(): number { return this._duration; }
  get schedule(): readonly AppliedForce[] { return this._schedule; }
  get playing(): boolean { return this._playing; }
  get rate(): number { return this._rate; }
  get time(): number { return this.index * this._dt; }
  get maxIndex(): number { return Math.round(this._duration / this._dt); }
  get bodyIds(): readonly string[] { return this.ids; }
  get recordedTime(): number { return (this.recordedSteps - 1) * this._dt; }
  private get recordedSteps(): number { return this.histories.get(this.ids[0])?.length ?? 1; }
  private get snapshotEvery(): number { return Math.max(100, Math.ceil(this.maxIndex / SNAPSHOTS)); }

  historyOf(id: string): History | null {
    return this.histories.get(id) ?? null;
  }

  /** Sample of one body at the playhead (null if no such body). */
  currentSample(id: string): Sample | null {
    return this.histories.get(id)?.sample(this.index) ?? null;
  }

  /** Forces on one body over the step ending at the playhead (for force arrows and readouts). */
  currentForces(id: string): ForceBreakdown | null {
    const s = this.currentSample(id);
    const b = this._params.bodies.find((x) => x.id === id);
    if (!s || !b) return null;
    if (b.fixed) return null;
    const m = b.mass;
    const contact = Number.isNaN(s.contact.x) ? null : s.contact;
    return {
      gravity: vec3(0, -m * this._params.gravity, 0),
      applied: totalAppliedForce(this._schedule, s.t, id),
      normal: s.normal,
      friction: s.friction,
      tension: s.tension,
      net: vec3(m * s.acc.x, m * s.acc.y, m * s.acc.z),
      contactPoint: contact,
      supportId: s.support === -2 ? 'floor' : s.support >= 0 ? (this._params.bodies[s.support]?.id ?? null) : null,
      frictionKind: FRICTION_KINDS[s.frictionCode] ?? 'none',
    };
  }

  // ---- playback -------------------------------------------------------------
  play(): void {
    if (this._playing) return;
    if (this.index >= this.maxIndex) this.seekIndex(0);
    this._playing = true;
    this.clock = this.time;
    this.events.emit('playing', true);
  }

  pause(): void {
    if (!this._playing) return;
    this._playing = false;
    this.events.emit('playing', false);
  }

  togglePlay(): void {
    if (this._playing) this.pause();
    else this.play();
  }

  setRate(rate: number): void {
    this._rate = Math.max(0.01, rate);
  }

  /** Advance the playhead by real elapsed seconds (call once per frame). */
  tick(realSeconds: number): void {
    if (!this._playing) return;
    this.clock += realSeconds * this._rate;
    let idx = Math.floor(this.clock / this._dt + 1e-9);
    if (idx >= this.maxIndex) {
      idx = this.maxIndex;
      this.pause();
    }
    if (idx !== this.index) this.seekIndex(idx);
  }

  seek(t: number): void {
    this.seekIndex(Math.round(t / this._dt));
  }

  stepForward(): void { this.pause(); this.seekIndex(this.index + 1); }
  stepBack(): void { this.pause(); this.seekIndex(this.index - 1); }

  // ---- editing ----------------------------------------------------------------
  /** Apply a force (to spec.bodyId) starting at the current playhead time. Discards any future history. */
  applyForce(spec: AppliedForceSpec): AppliedForce | null {
    const body = this._params.bodies.find((b) => b.id === spec.bodyId);
    if (!body || body.fixed) return null;
    const t = this.time;
    const force: AppliedForce = { ...spec, id: `F${nextForceId++}`, start: t };
    // Forces that started after the playhead belong to a discarded future.
    this._schedule = [...this._schedule.filter((f) => f.start <= t + 1e-9), force];
    this.resumeFrom(this.index);
    this.events.emit('schedule', this._schedule);
    this.events.emit('history', undefined);
    return force;
  }

  /** Remove a force; the timeline is recomputed from t = 0. */
  removeForce(id: string): void {
    this._schedule = this._schedule.filter((f) => f.id !== id);
    this.recompute();
    this.events.emit('schedule', this._schedule);
  }

  /** New scene parameters (bodies may have been added or removed). Re-simulates from t = 0. */
  setParams(params: WorldParams): void {
    this._params = params;
    const ids = new Set(params.bodies.filter((b) => !b.fixed).map((b) => b.id));
    const before = this._schedule.length;
    this._schedule = this._schedule.filter((f) => ids.has(f.bodyId));
    this.recompute();
    if (this._schedule.length !== before) this.events.emit('schedule', this._schedule);
    this.events.emit('config', undefined);
  }

  /** Restore a scene and force schedule together (undo/redo). Re-simulates from t = 0. */
  restore(params: WorldParams, schedule: readonly AppliedForce[]): void {
    this._params = params;
    const ids = new Set(params.bodies.filter((b) => !b.fixed).map((b) => b.id));
    this._schedule = schedule.filter((f) => ids.has(f.bodyId));
    this.recompute();
    this.events.emit('schedule', this._schedule);
    this.events.emit('config', undefined);
  }

  setDt(dt: number): void {
    const t = this.time;
    this._dt = clampDt(dt);
    this.rebuild();
    this.seekIndex(Math.round(t / this._dt));
    this.events.emit('config', undefined);
  }

  setDuration(duration: number): void {
    this._duration = clampDuration(duration);
    this.recompute();
    this.events.emit('config', undefined);
  }

  /** Clear all forces and return to t = 0. */
  reset(): void {
    this.pause();
    this._schedule = [];
    this.rebuild();
    this.index = 0;
    this.events.emit('schedule', this._schedule);
    this.events.emit('time', 0);
  }

  // ---- internals ----------------------------------------------------------------
  private seekIndex(idx: number): void {
    const target = Math.max(0, Math.min(this.maxIndex, idx));
    this.ensureComputed(target);
    this.index = target;
    this.events.emit('time', this.time);
  }

  /** Re-run from t = 0 with the current schedule, keeping the playhead time. */
  private recompute(): void {
    const idx = Math.min(this.index, this.maxIndex);
    this.rebuild();
    this.ensureComputed(idx);
    this.index = idx;
    this.events.emit('time', this.time);
  }

  /**
   * The schedule changed at step `idx`: everything up to idx is still valid.
   * Restart the world from the latest snapshot at or before idx, re-run to idx
   * (deterministic, so it reproduces the recorded past) and drop the future.
   */
  private resumeFrom(idx: number): void {
    this.snapshots = this.snapshots.filter((s) => s.step <= idx);
    const snap = this.snapshots[this.snapshots.length - 1];
    this.world.dispose();
    this.world = new PhysicsWorld(this._params, this._schedule, this._dt);
    if (snap) this.world.loadSnapshot(snap);
    while (this.world.stepIndex < idx) this.world.advance();
    for (const h of this.histories.values()) h.truncate(idx + 1);
  }

  private rebuild(): void {
    this.world?.dispose();
    this.world = new PhysicsWorld(this._params, this._schedule, this._dt);
    this.snapshots = [this.world.snapshot()];
    this.ids = this._params.bodies.map((b) => b.id);
    const old = this.histories;
    this.histories = new Map(this.ids.map((id) => [id, old.get(id) ?? new History()]));
    for (const h of this.histories.values()) h.clear();
    this.push(this.world.samples());
    this.index = Math.min(this.index, this.maxIndex);
    this.events.emit('history', undefined);
  }

  private push(samples: readonly Sample[]): void {
    this.ids.forEach((id, i) => {
      const h = this.histories.get(id)!;
      h.push(samples[i]);
      // Forces and acceleration at t = 0 are only known after the first step: copy them back.
      if (h.length === 2) {
        const s0 = h.sample(0), s1 = samples[i];
        h.replace(0, { ...s0, acc: s1.acc, normal: s1.normal, friction: s1.friction, tension: s1.tension, contact: s1.contact, frictionCode: s1.frictionCode, support: s1.support });
      }
    });
  }

  private ensureComputed(idx: number): void {
    if (this.recordedSteps - 1 >= idx) return;
    while (this.recordedSteps - 1 < idx) {
      this.push(this.world.advance());
      const step = this.world.stepIndex;
      if (step % this.snapshotEvery === 0 && step > (this.snapshots[this.snapshots.length - 1]?.step ?? -1)) {
        this.snapshots.push(this.world.snapshot());
      }
    }
    this.events.emit('history', undefined);
  }
}

function clampDt(dt: number): number {
  if (!Number.isFinite(dt)) return 0.01;
  return Math.min(MAX_DT, Math.max(MIN_DT, dt));
}

function clampDuration(d: number): number {
  if (!Number.isFinite(d)) return 20;
  return Math.min(MAX_DURATION, Math.max(MIN_DURATION, d));
}
