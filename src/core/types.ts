import type { Vec3 } from './vec3';

/** Contact properties of an object's surface. */
export interface Material {
  /** coefficient of static friction */
  readonly muS: number;
  /** coefficient of kinetic friction */
  readonly muK: number;
  /** coefficient of restitution ("bounciness"), 0 = no bounce, 1 = perfectly elastic */
  readonly restitution: number;
}

export type BodyKind = 'ball' | 'box' | 'cylinder' | 'cone' | 'incline' | 'table' | 'stand';

interface BodyCommon {
  readonly id: string;
  readonly name: string;
  /** kg */
  readonly mass: number;
  /** fixed in place (does not move or react), e.g. a table bolted to the floor */
  readonly fixed: boolean;
  /**
   * Body origin at t = 0, m: the centre for a ball, the centre of the base for
   * every other shape.
   */
  readonly position: Vec3;
  /** Euler angles in degrees, order XYZ (as in three.js) */
  readonly rotation: Vec3;
  /** initial velocity of the origin, m/s */
  readonly velocity: Vec3;
  /** initial angular velocity, rad/s (world axes) */
  readonly angularVelocity: Vec3;
  readonly material: Material;
}

export interface BallSpec extends BodyCommon { readonly kind: 'ball'; readonly radius: number }
/** length along local x, width along local z, height along local y. */
export interface BoxShape extends BodyCommon { readonly kind: 'box'; readonly length: number; readonly width: number; readonly height: number }
export interface TableShape extends BodyCommon { readonly kind: 'table'; readonly length: number; readonly width: number; readonly height: number }
export interface CylinderShape extends BodyCommon { readonly kind: 'cylinder'; readonly radius: number; readonly height: number }
export interface ConeShape extends BodyCommon { readonly kind: 'cone'; readonly radius: number; readonly height: number }
/** Wedge: rises from 0 at local x = +length/2 to `height` at x = −length/2. */
export interface InclineShape extends BodyCommon { readonly kind: 'incline'; readonly length: number; readonly width: number; readonly height: number }
/** Lab retort stand: base plate, vertical rod (height) and a horizontal arm (armLength) with a hook at its end. */
export interface StandShape extends BodyCommon { readonly kind: 'stand'; readonly height: number; readonly armLength: number }

export type ShapeSpec = BoxShape | TableShape | CylinderShape | ConeShape | InclineShape | StandShape;
export type BodySpec = BallSpec | ShapeSpec;
export type ShapeKind = ShapeSpec['kind'];

/** One end of a rope: a body and a point fixed to it (in the body's local frame). */
export interface RopeEnd {
  readonly body: string;
  /** local anchor point, m (relative to the body origin, before rotation) */
  readonly anchor: Vec3;
}

/** A massless, inextensible rope: it can go slack, but its ends never get further apart than `length`. */
export interface RopeSpec {
  readonly id: string;
  readonly name: string;
  readonly kind: 'rope';
  readonly a: RopeEnd;
  readonly b: RopeEnd;
  /** m */
  readonly length: number;
}

/** A static shape compiled for distance queries (used for placing objects, not for the dynamics). */
export interface Collider {
  readonly id: string;
  readonly material: Material;
  readonly center: Vec3;
  readonly boundRadius: number;
  sdf(p: Vec3): number;
}

/** Everything the physics engine needs. Built from the editable scene by buildWorldParams(). */
export interface WorldParams {
  /** magnitude of gravitational acceleration, m/s² (acts along −y) */
  readonly gravity: number;
  readonly bodies: readonly BodySpec[];
  readonly ropes: readonly RopeSpec[];
  /** the floor is the plane y = 0 */
  readonly floor: Material;
}

/**
 * A user-applied force on one body (at its centre of mass), constant on
 * [start, start + duration). Direction: azimuth in the x–z plane from +x
 * toward −z, elevation from the horizontal toward +y.
 */
export interface AppliedForce {
  readonly id: string;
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

export type FrictionKind = 'none' | 'static' | 'kinetic';

/** Forces acting on one body, averaged over the step that ended at a sample. */
export interface ForceBreakdown {
  readonly gravity: Vec3;
  readonly applied: Vec3;
  /** total normal (contact) force */
  readonly normal: Vec3;
  /** total friction force */
  readonly friction: Vec3;
  /** total rope tension */
  readonly tension: Vec3;
  readonly net: Vec3;
  /** average contact point (for drawing contact forces), null when not touching */
  readonly contactPoint: Vec3 | null;
  /** id of the object (or 'floor') pushing hardest on the body, or null */
  readonly supportId: string | null;
  readonly frictionKind: FrictionKind;
}

export interface Quat {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}

/** One recorded instant of one body. */
export interface Sample {
  readonly t: number;
  /** centre of mass, m */
  readonly pos: Vec3;
  /** body origin (for drawing), m */
  readonly origin: Vec3;
  readonly quat: Quat;
  /** velocity of the centre of mass, m/s */
  readonly vel: Vec3;
  /** angular velocity, rad/s */
  readonly angVel: Vec3;
  /** acceleration of the centre of mass (average over the last step), m/s² */
  readonly acc: Vec3;
  readonly pathAxes: Vec3;
  readonly path: number;
  /** translational kinetic energy ½ m v², J */
  readonly ke: number;
  /** rotational kinetic energy ½ ωᵀ I ω, J */
  readonly kr: number;
  /** gravitational potential energy m g y_com (zero at floor level), J */
  readonly pe: number;
  readonly normal: Vec3;
  readonly friction: Vec3;
  readonly tension: Vec3;
  /** average contact point; NaN components when not touching */
  readonly contact: Vec3;
  /** 0 none, 1 static, 2 kinetic */
  readonly frictionCode: number;
  /** index of the supporting body in WorldParams.bodies, −2 for the floor, −1 for none */
  readonly support: number;
}
