import { type AppliedForce, type ShapeSpec, type Vec3, type WorldParams, compileShape, vec3 } from '../../src/core';

export const G = 9.81;
export const R = 0.05;
export const TOP = 0.8;
export const BALL = 'ball-1';

/** A thin box whose top face is at y = TOP (a table top without legs). */
export function tableTop(halfX: number, muS: number, muK: number, restitution = 1): ShapeSpec {
  return {
    id: 'top', name: 'top', kind: 'box',
    position: vec3(0, TOP - 0.04, 0), rotation: vec3(), length: 2 * halfX, width: 2, height: 0.04,
    material: { muS, muK, restitution },
  };
}

export function makeParams(
  opts: {
    muS?: number; muK?: number; mass?: number; tableHalfX?: number; restitution?: number;
    position?: Vec3; velocity?: Vec3; shapes?: ShapeSpec[]; noTable?: boolean;
  } = {},
): WorldParams {
  const shapes = opts.shapes ?? (opts.noTable ? [] : [tableTop(opts.tableHalfX ?? 100, opts.muS ?? 0, opts.muK ?? 0)]);
  return {
    gravity: G,
    balls: [{
      id: BALL, name: 'Ball 1', mass: opts.mass ?? 1, radius: R, restitution: opts.restitution ?? 0,
      position: opts.position ?? vec3(0, TOP + R, 0), velocity: opts.velocity ?? vec3(),
    }],
    colliders: shapes.map(compileShape),
    floor: { muS: 0, muK: 0, restitution: 1 },
  };
}

export const force = (magnitude: number, start: number, duration: number, azimuthDeg = 0, elevationDeg = 0, bodyId = BALL): AppliedForce => ({
  id: 'F', bodyId, magnitude, start, duration, azimuthDeg, elevationDeg,
});
