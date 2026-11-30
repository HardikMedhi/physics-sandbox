import { quatFromEulerDeg, rotateByQuat } from './mat3';
import type { Quat } from './types';
import { type Vec3, add } from './vec3';

/** World position of a local point on a body with origin `position` and Euler rotation (degrees). */
export function localToWorld(position: Vec3, rotationDeg: Vec3, local: Vec3): Vec3 {
  return add(position, rotateByQuat(quatFromEulerDeg(rotationDeg), local));
}

/** World position of a local point for an origin + quaternion pose. */
export function localToWorldQ(origin: Vec3, q: Quat, local: Vec3): Vec3 {
  return add(origin, rotateByQuat(q, local));
}
