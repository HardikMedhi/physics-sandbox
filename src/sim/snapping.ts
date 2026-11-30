/**
 * Modifier-key behaviour for direct manipulation, following Blender:
 *   Ctrl (⌘ on macOS) = snap to increments,  Shift = precision (10× slower).
 * Pure functions (no DOM / three.js) so they can be unit-tested.
 */

export interface Modifiers {
  /** Ctrl or ⌘ held: snap */
  snap: boolean;
  /** Shift held: precision */
  precise: boolean;
}

export const PRECISION_FACTOR = 0.1;

/** Snap increments: [normal, with Shift (finer)]. */
export const SNAP = {
  /** position, m */
  move: [0.1, 0.01],
  /** rotation, degrees */
  rotate: [15, 5],
  /** object sizes, m */
  size: [0.05, 0.01],
  /** ball radius, m */
  radius: [0.01, 0.005],
  /** force magnitude, N */
  force: [0.5, 0.1],
} as const;

export const snapIncrement = (kind: keyof typeof SNAP, m: Modifiers): number => SNAP[kind][m.precise ? 1 : 0];

/** Round to the nearest multiple of `inc` (avoiding −0 and float noise like 0.30000000000000004). */
export function snapTo(v: number, inc: number): number {
  const r = Math.round(v / inc) * inc;
  const digits = Math.max(0, -Math.floor(Math.log10(inc)) + 2);
  return Number(r.toFixed(digits)) + 0;
}

/** How much of a pointer movement to apply: overall drag speed × precision. */
export const dragFactor = (speed: number, m: Modifiers): number => speed * (m.precise ? PRECISION_FACTOR : 1);

/**
 * Snap a force vector to the nearest coordinate axis (±x, ±y, ±z) and its
 * magnitude to the snap increment.
 */
export function snapForceToAxis(f: { x: number; y: number; z: number }, inc: number): { x: number; y: number; z: number } {
  const mag = snapTo(Math.hypot(f.x, f.y, f.z), inc);
  const ax = Math.abs(f.x), ay = Math.abs(f.y), az = Math.abs(f.z);
  if (ax >= ay && ax >= az) return { x: Math.sign(f.x || 1) * mag, y: 0, z: 0 };
  if (ay >= az) return { x: 0, y: Math.sign(f.y) * mag, z: 0 };
  return { x: 0, y: 0, z: Math.sign(f.z) * mag };
}

/** Drag-speed presets for the gizmo (fraction of the pointer movement applied). */
export const DRAG_SPEEDS = { Slow: 0.35, Normal: 0.6, Fast: 1 } as const;
export type DragSpeed = keyof typeof DRAG_SPEEDS;
