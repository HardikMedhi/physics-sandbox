import type { Vec3 } from './vec3';

/** Contact properties of a surface (or the ball's own restitution). */
export interface Material {
  /** coefficient of static friction */
  readonly muS: number;
  /** coefficient of kinetic friction */
  readonly muK: number;
  /** restitution; the effective value for an impact is ball.restitution × this */
  readonly restitution: number;
}

/** A dynamic ball (point mass with a radius for contact; no rotation yet). */
export interface BallSpec {
  readonly id: string;
  readonly name: string;
  /** kg */
  readonly mass: number;
  /** m */
  readonly radius: number;
  /** coefficient of restitution ("bounciness"), 0 = no bounce, 1 = perfectly elastic */
  readonly restitution: number;
  /** initial position of the centre (t = 0), m */
  readonly position: Vec3;
  /** initial velocity (t = 0), m/s */
  readonly velocity: Vec3;
}

export type ShapeKind = 'table' | 'box' | 'cylinder' | 'cone' | 'incline';

interface ShapeCommon {
  readonly id: string;
  readonly name: string;
  /** centre of the shape's base (its local origin), m */
  readonly position: Vec3;
  /** Euler angles in degrees, order XYZ (as in three.js) */
  readonly rotation: Vec3;
  readonly material: Material;
}

/** length along local x, width along local z, height along local y — for every sized shape. */
export interface TableShape extends ShapeCommon { readonly kind: 'table'; readonly length: number; readonly width: number; readonly height: number }
export interface BoxShape extends ShapeCommon { readonly kind: 'box'; readonly length: number; readonly width: number; readonly height: number }
export interface CylinderShape extends ShapeCommon { readonly kind: 'cylinder'; readonly radius: number; readonly height: number }
export interface ConeShape extends ShapeCommon { readonly kind: 'cone'; readonly radius: number; readonly height: number }
/** Wedge: rises from 0 at local x = +length/2 to `height` at x = −length/2. */
export interface InclineShape extends ShapeCommon { readonly kind: 'incline'; readonly length: number; readonly width: number; readonly height: number }

/** A static (immovable) object. Structured so a later milestone can make shapes dynamic. */
export type ShapeSpec = TableShape | BoxShape | CylinderShape | ConeShape | InclineShape;

/** A static shape compiled for collision queries. */
export interface Collider {
  readonly id: string;
  readonly material: Material;
  /** bounding sphere for quick rejection */
  readonly center: Vec3;
  readonly boundRadius: number;
  /** signed distance from a world point to the surface (negative inside), m */
  sdf(p: Vec3): number;
}

/** Everything the integrator needs. Built from the editable scene by buildWorldParams(). */
export interface WorldParams {
  /** magnitude of gravitational acceleration, m/s² (acts along −y) */
  readonly gravity: number;
  readonly balls: readonly BallSpec[];
  readonly colliders: readonly Collider[];
  /** the floor is the plane y = 0 */
  readonly floor: Material;
}

/**
 * A user-applied force on one ball, constant on [start, start + duration).
 * Direction: azimuth in the x–z plane measured from +x toward −z (counter-
 * clockwise seen from above), elevation measured from the horizontal toward +y.
 */
export interface AppliedForce {
  readonly id: string;
  /** id of the ball it acts on */
  readonly bodyId: string;
  /** N */
  readonly magnitude: number;
  readonly azimuthDeg: number;
  readonly elevationDeg: number;
  /** s */
  readonly start: number;
  /** s */
  readonly duration: number;
}

export type AppliedForceSpec = Omit<AppliedForce, 'id' | 'start'>;

export interface BodyState {
  /** position of the centre, m */
  readonly pos: Vec3;
  /** velocity, m/s */
  readonly vel: Vec3;
}

export type FrictionKind = 'none' | 'static' | 'kinetic';

/** Normal force and friction from one touching surface. */
export interface ContactForce {
  readonly surfaceId: string;
  /** outward surface normal, unit */
  readonly normal: Vec3;
  readonly normalForce: Vec3;
  readonly friction: Vec3;
  readonly frictionKind: FrictionKind;
}

/** Every force acting on a ball at one instant, for display and integration. */
export interface ForceBreakdown {
  readonly gravity: Vec3;
  readonly applied: Vec3;
  /** sum over contacts */
  readonly normal: Vec3;
  /** sum over contacts */
  readonly friction: Vec3;
  readonly net: Vec3;
  readonly contacts: readonly ContactForce[];
  /** id of the first surface actually pushing on the ball, or null if airborne */
  readonly supportId: string | null;
  readonly frictionKind: FrictionKind;
}

/** One recorded instant of one ball. */
export interface Sample {
  /** s */
  readonly t: number;
  readonly pos: Vec3;
  readonly vel: Vec3;
  /** instantaneous acceleration F_net / m at this state, m/s² */
  readonly acc: Vec3;
  /** per-axis path length ∫|v_i| dt, m */
  readonly pathAxes: Vec3;
  /** total path length ∫|v| dt, m */
  readonly path: number;
  /** kinetic energy ½ m |v|², J */
  readonly ke: number;
  /** gravitational potential energy m g (y − r), zero when resting on the floor, J */
  readonly pe: number;
}
