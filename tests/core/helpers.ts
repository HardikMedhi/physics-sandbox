import { type AppliedForce, type BodySpec, type Material, type RopeSpec, type Vec3, type WorldParams, vec3 } from '../../src/core';

export const G = 9.81;
export const R = 0.05;
export const BALL = 'ball-1';

const still = { rotation: vec3(), velocity: vec3(), angularVelocity: vec3() };
export const mat = (muS: number, muK: number, restitution = 0): Material => ({ muS, muK, restitution });

export function ball(opts: { id?: string; position?: Vec3; velocity?: Vec3; mass?: number; radius?: number; material?: Material } = {}): BodySpec {
  return {
    id: opts.id ?? BALL, name: opts.id ?? 'Ball 1', kind: 'ball', fixed: false, ...still,
    mass: opts.mass ?? 1, radius: opts.radius ?? R,
    position: opts.position ?? vec3(0, R, 0), velocity: opts.velocity ?? vec3(), material: opts.material ?? mat(0, 0),
  };
}

export function box(opts: { id?: string; position?: Vec3; size?: number; mass?: number; material?: Material; fixed?: boolean } = {}): BodySpec {
  const s = opts.size ?? 0.4;
  return {
    id: opts.id ?? 'box-1', name: 'Box', kind: 'box', fixed: opts.fixed ?? false, ...still,
    mass: opts.mass ?? 2, length: s, width: s, height: s,
    position: opts.position ?? vec3(), material: opts.material ?? mat(0, 0),
  };
}

export function world(bodies: BodySpec[], opts: { floor?: Material; ropes?: RopeSpec[]; gravity?: number } = {}): WorldParams {
  return { gravity: opts.gravity ?? G, bodies, ropes: opts.ropes ?? [], floor: opts.floor ?? mat(0, 0, 1) };
}

export const force = (magnitude: number, start: number, duration: number, azimuthDeg = 0, elevationDeg = 0, bodyId = BALL): AppliedForce => ({
  id: 'F', bodyId, magnitude, start, duration, azimuthDeg, elevationDeg,
});
