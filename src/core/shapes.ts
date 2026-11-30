/**
 * Geometry of every body kind as a list of primitive parts in the body's
 * local frame (origin at the ball centre / base centre, y up). The same parts
 * build the physics colliders, the rendered meshes and the distance fields
 * used for placement, so all three always agree.
 */
import { mulTVec, mulVec, rotationFromEulerDeg } from './mat3';
import { sdBox, sdCappedCone, sdCylinder, sdExtrudeZ, sdTriangle2 } from './sdf';
import type { BodySpec, Collider } from './types';
import { type Vec3, add, sub, vec3 } from './vec3';

export const TABLE_THICKNESS = 0.04;
export const TABLE_LEG = 0.06;

export type Part =
  | { readonly type: 'sphere'; readonly center: Vec3; readonly radius: number }
  | { readonly type: 'box'; readonly center: Vec3; readonly half: Vec3 }
  /** cylinder along local y, or along x (axis 'x') */
  | { readonly type: 'cylinder'; readonly center: Vec3; readonly radius: number; readonly halfHeight: number; readonly axis: 'y' | 'x' }
  /** cone along +y, apex at center.y + halfHeight */
  | { readonly type: 'cone'; readonly center: Vec3; readonly radius: number; readonly halfHeight: number }
  /** wedge with its base centre at `center`, rising from 0 at +length/2 to height at −length/2 */
  | { readonly type: 'wedge'; readonly center: Vec3; readonly length: number; readonly height: number; readonly width: number };

/** Table leg centres (local x, z). */
export function tableLegs(length: number, width: number): { x: number; z: number }[] {
  const inset = Math.min(0.1, 0.3 * Math.min(length / 2, width / 2));
  const lx = length / 2 - inset;
  const lz = width / 2 - inset;
  return [{ x: -lx, z: -lz }, { x: lx, z: -lz }, { x: -lx, z: lz }, { x: lx, z: lz }];
}

const STAND = { baseHalf: vec3(0.15, 0.01, 0.1), rodX: -0.1, rodR: 0.012, armR: 0.01 } as const;

/** The stand's hook (end of the arm), local coordinates. */
export function standHook(height: number, armLength: number): Vec3 {
  return vec3(STAND.rodX + armLength - 0.01, height - 0.03 - STAND.armR - 0.005, 0);
}

export function bodyParts(s: BodySpec): Part[] {
  switch (s.kind) {
    case 'ball':
      return [{ type: 'sphere', center: vec3(), radius: s.radius }];
    case 'box':
      return [{ type: 'box', center: vec3(0, s.height / 2, 0), half: vec3(s.length / 2, s.height / 2, s.width / 2) }];
    case 'cylinder':
      return [{ type: 'cylinder', center: vec3(0, s.height / 2, 0), radius: s.radius, halfHeight: s.height / 2, axis: 'y' }];
    case 'cone':
      return [{ type: 'cone', center: vec3(0, s.height / 2, 0), radius: s.radius, halfHeight: s.height / 2 }];
    case 'incline':
      return [{ type: 'wedge', center: vec3(), length: s.length, height: s.height, width: s.width }];
    case 'table': {
      const t = TABLE_THICKNESS;
      const legHH = (s.height - t) / 2;
      return [
        { type: 'box', center: vec3(0, s.height - t / 2, 0), half: vec3(s.length / 2, t / 2, s.width / 2) },
        ...tableLegs(s.length, s.width).map((l): Part => ({ type: 'box', center: vec3(l.x, legHH, l.z), half: vec3(TABLE_LEG / 2, legHH, TABLE_LEG / 2) })),
      ];
    }
    case 'stand': {
      const rodHH = (s.height - 2 * STAND.baseHalf.y) / 2;
      const armY = s.height - 0.03;
      return [
        { type: 'box', center: vec3(0, STAND.baseHalf.y, 0), half: STAND.baseHalf },
        { type: 'cylinder', center: vec3(STAND.rodX, 2 * STAND.baseHalf.y + rodHH, 0), radius: STAND.rodR, halfHeight: rodHH, axis: 'y' },
        { type: 'cylinder', center: vec3(STAND.rodX + s.armLength / 2, armY, 0), radius: STAND.armR, halfHeight: s.armLength / 2, axis: 'x' },
      ];
    }
  }
}

export function partVolume(p: Part): number {
  switch (p.type) {
    case 'sphere': return (4 / 3) * Math.PI * p.radius ** 3;
    case 'box': return 8 * p.half.x * p.half.y * p.half.z;
    case 'cylinder': return Math.PI * p.radius ** 2 * 2 * p.halfHeight;
    case 'cone': return (Math.PI * p.radius ** 2 * 2 * p.halfHeight) / 3;
    case 'wedge': return (p.length * p.height * p.width) / 2;
  }
}

export const bodyVolume = (s: BodySpec): number => bodyParts(s).reduce((v, p) => v + partVolume(p), 0);

function partBounds(p: Part): { min: Vec3; max: Vec3 } {
  const c = p.center;
  let h: Vec3;
  switch (p.type) {
    case 'sphere': h = vec3(p.radius, p.radius, p.radius); break;
    case 'box': h = p.half; break;
    case 'cylinder': h = p.axis === 'y' ? vec3(p.radius, p.halfHeight, p.radius) : vec3(p.halfHeight, p.radius, p.radius); break;
    case 'cone': h = vec3(p.radius, p.halfHeight, p.radius); break;
    case 'wedge': return { min: vec3(c.x - p.length / 2, c.y, c.z - p.width / 2), max: vec3(c.x + p.length / 2, c.y + p.height, c.z + p.width / 2) };
  }
  return { min: sub(c, h), max: add(c, h) };
}

/** Local axis-aligned bounding box of a body. */
export function localBounds(s: BodySpec): { min: Vec3; max: Vec3 } {
  const bs = bodyParts(s).map(partBounds);
  return {
    min: vec3(Math.min(...bs.map((b) => b.min.x)), Math.min(...bs.map((b) => b.min.y)), Math.min(...bs.map((b) => b.min.z))),
    max: vec3(Math.max(...bs.map((b) => b.max.x)), Math.max(...bs.map((b) => b.max.y)), Math.max(...bs.map((b) => b.max.z))),
  };
}

/** Half-extents of the local bounding box (footprint and height). */
export function halfExtents(s: BodySpec): Vec3 {
  const b = localBounds(s);
  return vec3((b.max.x - b.min.x) / 2, (b.max.y - b.min.y) / 2, (b.max.z - b.min.z) / 2);
}

function partSdf(p: Part): (x: number, y: number, z: number) => number {
  const c = p.center;
  switch (p.type) {
    case 'sphere': return (x, y, z) => Math.hypot(x - c.x, y - c.y, z - c.z) - p.radius;
    case 'box': return (x, y, z) => sdBox(x - c.x, y - c.y, z - c.z, p.half.x, p.half.y, p.half.z);
    case 'cylinder':
      return p.axis === 'y'
        ? (x, y, z) => sdCylinder(x - c.x, y - c.y, z - c.z, p.radius, p.halfHeight)
        : (x, y, z) => sdCylinder(y - c.y, x - c.x, z - c.z, p.radius, p.halfHeight);
    case 'cone': return (x, y, z) => sdCappedCone(x - c.x, y - c.y, z - c.z, p.halfHeight, p.radius, 0);
    case 'wedge': {
      const hl = p.length / 2;
      return (x, y, z) => sdExtrudeZ(sdTriangle2(x - c.x, y - c.y, -hl, 0, hl, 0, -hl, p.height), z - c.z, p.width / 2);
    }
  }
}

/** Signed distance in the body's local frame (union of its parts). */
export function localSdf(s: BodySpec): (x: number, y: number, z: number) => number {
  const fs = bodyParts(s).map(partSdf);
  return fs.length === 1 ? fs[0] : (x, y, z) => fs.reduce((d, f) => Math.min(d, f(x, y, z)), Infinity);
}

/** Compile a body (at its t = 0 pose) into a world-space distance field, for placement checks. */
export function compileShape(s: BodySpec): Collider {
  const R = rotationFromEulerDeg(s.rotation);
  const f = localSdf(s);
  const b = localBounds(s);
  const mid = vec3((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2);
  const he = halfExtents(s);
  const origin = s.position;
  return {
    id: s.id,
    material: s.material,
    center: add(origin, mulVec(R, mid)),
    boundRadius: Math.hypot(he.x, he.y, he.z),
    sdf(p: Vec3): number {
      const q = mulTVec(R, sub(p, origin));
      return f(q.x, q.y, q.z);
    },
  };
}

/** Default rope attachment point on a body (local): ball centre, stand hook, top of anything else. */
export function defaultRopeAnchor(s: BodySpec): Vec3 {
  switch (s.kind) {
    case 'ball': return vec3();
    case 'stand': return standHook(s.height, s.armLength);
    case 'incline': return vec3(-s.length / 2, s.height, 0);
    default: return vec3(0, localBounds(s).max.y, 0);
  }
}

/** Slope angle of an incline, degrees. */
export const inclineAngleDeg = (length: number, height: number): number => (Math.atan2(height, length) * 180) / Math.PI;
