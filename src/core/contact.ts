import type { Collider, ContactForce, FrictionKind, Material, WorldParams } from './types';
import { type Vec3, ZERO, add, dot, length, scale, sub, vec3 } from './vec3';

/** Distance tolerance for "touching a surface", m. */
export const CONTACT_EPS = 1e-6;
/** Speed below which motion relative to a surface counts as zero, m/s. */
export const REST_SPEED = 1e-6;
const GRAD_H = 1e-6;
const UP = vec3(0, 1, 0);

/** A surface within reach of a ball. */
export interface Contact {
  readonly id: string;
  readonly material: Material;
  /** outward unit normal at the closest point */
  readonly normal: Vec3;
  /** gap between the ball's surface and the shape: sdf(centre) − r (negative = overlapping), m */
  readonly gap: number;
}

/** Outward normal = normalised gradient of the distance field (central differences). */
export function surfaceNormal(c: Collider, p: Vec3): Vec3 {
  const h = GRAD_H;
  const gx = c.sdf(vec3(p.x + h, p.y, p.z)) - c.sdf(vec3(p.x - h, p.y, p.z));
  const gy = c.sdf(vec3(p.x, p.y + h, p.z)) - c.sdf(vec3(p.x, p.y - h, p.z));
  const gz = c.sdf(vec3(p.x, p.y, p.z + h)) - c.sdf(vec3(p.x, p.y, p.z - h));
  const l = Math.hypot(gx, gy, gz);
  return l > 0 ? vec3(gx / l, gy / l, gz / l) : UP;
}

/** All surfaces (floor first, then colliders in order) whose gap to the ball is below `slack`. */
export function findContacts(centre: Vec3, radius: number, params: WorldParams, slack = CONTACT_EPS): Contact[] {
  const out: Contact[] = [];
  const floorGap = centre.y - radius;
  if (floorGap < slack) out.push({ id: 'floor', material: params.floor, normal: UP, gap: floorGap });
  for (const c of params.colliders) {
    if (length(sub(centre, c.center)) > c.boundRadius + radius + slack) continue;
    const gap = c.sdf(centre) - radius;
    if (gap < slack) out.push({ id: c.id, material: c.material, normal: surfaceNormal(c, centre), gap });
  }
  return out;
}

export interface ContactResult {
  readonly contacts: ContactForce[];
  readonly normal: Vec3;
  readonly friction: Vec3;
  readonly kind: FrictionKind;
}

/**
 * Normal forces and Coulomb friction from every touching surface.
 * A surface pushes only if the ball is touching it and not moving away. With
 * several contacts the normal forces are found one after another, each
 * cancelling what is left of the push into its surface (a simple sequential
 * approximation of the exact contact problem).
 * @param external all non-contact forces (gravity + applied), N
 */
export function contactForces(touching: readonly Contact[], external: Vec3, vel: Vec3): ContactResult {
  const active = touching.filter((c) => c.gap < CONTACT_EPS && dot(vel, c.normal) <= REST_SPEED);
  let total = external;
  const normals: number[] = [];
  for (const c of active) {
    const N = Math.max(0, -dot(total, c.normal));
    normals.push(N);
    if (N > 0) total = add(total, scale(c.normal, N));
  }
  const out: ContactForce[] = [];
  let frictionSum = ZERO;
  let normalSum = ZERO;
  let kind: FrictionKind = 'none';
  active.forEach((c, i) => {
    const N = normals[i];
    if (N <= 0) return;
    const n = c.normal;
    const vt = sub(vel, scale(n, dot(vel, n)));
    const vtLen = length(vt);
    let f: Vec3;
    let k: FrictionKind;
    if (vtLen > REST_SPEED) {
      // Sliding: kinetic friction opposes the sliding velocity.
      f = scale(vt, (-c.material.muK * N) / vtLen);
      k = 'kinetic';
    } else {
      // At rest on this surface: static friction cancels the tangential push up to μs·N.
      const ft = sub(total, scale(n, dot(total, n)));
      const ftLen = length(ft);
      if (ftLen === 0) {
        f = ZERO;
        k = 'static';
      } else if (ftLen <= c.material.muS * N) {
        f = scale(ft, -1);
        k = 'static';
      } else {
        f = scale(ft, (-c.material.muK * N) / ftLen);
        k = 'kinetic';
      }
    }
    total = add(total, f);
    const nf = scale(n, N);
    normalSum = add(normalSum, nf);
    frictionSum = add(frictionSum, f);
    if (k === 'kinetic' || kind === 'none') kind = k;
    out.push({ surfaceId: c.id, normal: n, normalForce: nf, friction: f, frictionKind: k });
  });
  return { contacts: out, normal: normalSum, friction: frictionSum, kind };
}
