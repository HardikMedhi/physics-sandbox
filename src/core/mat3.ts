import { type Vec3, vec3 } from './vec3';

/** Row-major 3×3 matrix [m00, m01, m02, m10, …]. */
export type Mat3 = readonly [number, number, number, number, number, number, number, number, number];

const DEG = Math.PI / 180;

/**
 * Rotation matrix for Euler angles in degrees, order XYZ — the same
 * convention as three.js (R = Rx·Ry·Rz), so the physics and the rendered
 * objects agree.
 */
export function rotationFromEulerDeg(r: Vec3): Mat3 {
  const a = Math.cos(r.x * DEG), b = Math.sin(r.x * DEG);
  const c = Math.cos(r.y * DEG), d = Math.sin(r.y * DEG);
  const e = Math.cos(r.z * DEG), f = Math.sin(r.z * DEG);
  const ae = a * e, af = a * f, be = b * e, bf = b * f;
  return [
    c * e, -c * f, d,
    af + be * d, ae - bf * d, -b * c,
    bf - ae * d, be + af * d, a * c,
  ];
}

/** m · v */
export const mulVec = (m: Mat3, v: Vec3): Vec3 =>
  vec3(m[0] * v.x + m[1] * v.y + m[2] * v.z, m[3] * v.x + m[4] * v.y + m[5] * v.z, m[6] * v.x + m[7] * v.y + m[8] * v.z);

/** mᵀ · v (the inverse rotation, since rotation matrices are orthogonal) */
export const mulTVec = (m: Mat3, v: Vec3): Vec3 =>
  vec3(m[0] * v.x + m[3] * v.y + m[6] * v.z, m[1] * v.x + m[4] * v.y + m[7] * v.z, m[2] * v.x + m[5] * v.y + m[8] * v.z);

/** Quaternion for Euler angles in degrees, order XYZ (same as three.js). */
export function quatFromEulerDeg(r: Vec3): { x: number; y: number; z: number; w: number } {
  const c1 = Math.cos((r.x * DEG) / 2), c2 = Math.cos((r.y * DEG) / 2), c3 = Math.cos((r.z * DEG) / 2);
  const s1 = Math.sin((r.x * DEG) / 2), s2 = Math.sin((r.y * DEG) / 2), s3 = Math.sin((r.z * DEG) / 2);
  return {
    x: s1 * c2 * c3 + c1 * s2 * s3,
    y: c1 * s2 * c3 - s1 * c2 * s3,
    z: c1 * c2 * s3 + s1 * s2 * c3,
    w: c1 * c2 * c3 - s1 * s2 * s3,
  };
}

/** Rotate v by unit quaternion q. */
export function rotateByQuat(q: { x: number; y: number; z: number; w: number }, v: Vec3): Vec3 {
  // v' = v + 2 w (u × v) + 2 u × (u × v), u = (x, y, z)
  const ux = q.x, uy = q.y, uz = q.z;
  const cx = uy * v.z - uz * v.y, cy = uz * v.x - ux * v.z, cz = ux * v.y - uy * v.x;
  const ccx = uy * cz - uz * cy, ccy = uz * cx - ux * cz, ccz = ux * cy - uy * cx;
  return vec3(v.x + 2 * (q.w * cx + ccx), v.y + 2 * (q.w * cy + ccy), v.z + 2 * (q.w * cz + ccz));
}
