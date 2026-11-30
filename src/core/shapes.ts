import { mulTVec, mulVec, rotationFromEulerDeg } from './mat3';
import { sdBox, sdCappedCone, sdCylinder, sdExtrudeZ, sdTriangle2 } from './sdf';
import type { Collider, ShapeSpec } from './types';
import { type Vec3, add, sub, vec3 } from './vec3';

export const TABLE_THICKNESS = 0.04;
export const TABLE_LEG = 0.06;

/** Leg centres (local x, z) and inset for a table of the given size; shared by physics and rendering. */
export function tableLegs(length: number, width: number): { x: number; z: number }[] {
  const inset = Math.min(0.1, 0.3 * Math.min(length / 2, width / 2));
  const lx = length / 2 - inset;
  const lz = width / 2 - inset;
  return [{ x: -lx, z: -lz }, { x: lx, z: -lz }, { x: -lx, z: lz }, { x: lx, z: lz }];
}

/** Local half-extents of the shape's bounding box (its origin is the base centre). */
export function halfExtents(s: ShapeSpec): Vec3 {
  switch (s.kind) {
    case 'cylinder':
    case 'cone':
      return vec3(s.radius, s.height / 2, s.radius);
    default:
      return vec3(s.length / 2, s.height / 2, s.width / 2);
  }
}

/** Signed distance in the shape's local frame (origin at the base centre, y up). */
export function localSdf(s: ShapeSpec): (x: number, y: number, z: number) => number {
  switch (s.kind) {
    case 'box': {
      const hx = s.length / 2, hy = s.height / 2, hz = s.width / 2;
      return (x, y, z) => sdBox(x, y - hy, z, hx, hy, hz);
    }
    case 'cylinder': {
      const hh = s.height / 2;
      return (x, y, z) => sdCylinder(x, y - hh, z, s.radius, hh);
    }
    case 'cone': {
      const hh = s.height / 2;
      return (x, y, z) => sdCappedCone(x, y - hh, z, hh, s.radius, 0);
    }
    case 'incline': {
      const hl = s.length / 2, hz = s.width / 2, h = s.height;
      return (x, y, z) => sdExtrudeZ(sdTriangle2(x, y, -hl, 0, hl, 0, -hl, h), z, hz);
    }
    case 'table': {
      const t = TABLE_THICKNESS;
      const topY = s.height - t / 2;
      const hx = s.length / 2, hz = s.width / 2;
      const legHH = (s.height - t) / 2;
      const legs = tableLegs(s.length, s.width);
      const l = TABLE_LEG / 2;
      return (x, y, z) => {
        let d = sdBox(x, y - topY, z, hx, t / 2, hz);
        for (const leg of legs) d = Math.min(d, sdBox(x - leg.x, y - legHH, z - leg.z, l, legHH, l));
        return d;
      };
    }
  }
}

/** Compile a shape into a world-space collider. */
export function compileShape(s: ShapeSpec): Collider {
  const R = rotationFromEulerDeg(s.rotation);
  const f = localSdf(s);
  const he = halfExtents(s);
  const origin = s.position;
  return {
    id: s.id,
    material: s.material,
    center: add(origin, mulVec(R, vec3(0, he.y, 0))),
    boundRadius: Math.hypot(he.x, he.y, he.z),
    sdf(p: Vec3): number {
      const q = mulTVec(R, sub(p, origin));
      return f(q.x, q.y, q.z);
    },
  };
}

/** Slope angle of an incline, degrees. */
export const inclineAngleDeg = (length: number, height: number): number => (Math.atan2(height, length) * 180) / Math.PI;
