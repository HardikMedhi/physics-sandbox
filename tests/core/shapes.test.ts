import { describe, expect, it } from 'vitest';
import { type ShapeSpec, World, compileShape, inclineAngleDeg, vec3 } from '../../src/core';
import { BALL, G, R, force, makeParams } from './helpers';

const mat = (muS: number, muK: number, restitution = 1) => ({ muS, muK, restitution });

function run(w: World, seconds: number) {
  let s = w.samples()[0];
  const n = Math.round(seconds / w.dt);
  for (let i = 0; i < n; i++) s = w.advance()[0];
  return s;
}

describe('signed distance functions', () => {
  it('box, cylinder, cone and incline give the right distance at simple points', () => {
    const box = compileShape({ id: 'b', name: 'b', kind: 'box', position: vec3(), rotation: vec3(), length: 2, width: 2, height: 2, material: mat(0, 0) });
    expect(box.sdf(vec3(0, 3, 0))).toBeCloseTo(1, 12); // 1 m above the top face
    expect(box.sdf(vec3(0, 1, 0))).toBeCloseTo(-1, 12); // centre, 1 m inside
    const cyl = compileShape({ id: 'c', name: 'c', kind: 'cylinder', position: vec3(), rotation: vec3(), radius: 1, height: 2, material: mat(0, 0) });
    expect(cyl.sdf(vec3(3, 1, 0))).toBeCloseTo(2, 12);
    const cone = compileShape({ id: 'k', name: 'k', kind: 'cone', position: vec3(), rotation: vec3(), radius: 1, height: 1, material: mat(0, 0) });
    expect(cone.sdf(vec3(0, 2, 0))).toBeCloseTo(1, 12); // 1 m above the apex
    const inc = compileShape({ id: 'i', name: 'i', kind: 'incline', position: vec3(), rotation: vec3(), length: 1, width: 1, height: 1, material: mat(0, 0) });
    // 45° slope through (−0.5, 1) and (0.5, 0): distance from (0.5, 1) is √2/2
    expect(inc.sdf(vec3(0.5, 1, 0))).toBeCloseTo(Math.SQRT1_2, 12);
  });

  it('a rotated box rotates its distance field', () => {
    const box = compileShape({ id: 'b', name: 'b', kind: 'box', position: vec3(), rotation: vec3(0, 0, 90), length: 4, width: 1, height: 1, material: mat(0, 0) });
    // Rotated 90° about z (x → y, y → −x): the box now spans x ∈ [−1, 0], y ∈ [−2, 2]
    expect(box.sdf(vec3(-0.5, 1.5, 0))).toBeLessThan(0);
    expect(box.sdf(vec3(0.5, 1.5, 0))).toBeCloseTo(0.5, 12);
  });
});

describe('inclined plane', () => {
  // Ramp 2 m long, rising to 1 m at x = −1 (angle atan(1/2) ≈ 26.6°), slope descends toward +x.
  const ramp = (muS: number, muK: number): ShapeSpec => ({
    id: 'ramp', name: 'ramp', kind: 'incline', position: vec3(), rotation: vec3(), length: 2, width: 2, height: 1, material: mat(muS, muK),
  });
  const theta = Math.atan2(1, 2);
  // A point on the slope, with the ball resting on it.
  const n = vec3(Math.sin(theta), Math.cos(theta), 0);
  const onSlope = vec3(-0.4 + n.x * R, 0.7 + n.y * R, 0);

  it('reports the slope angle', () => {
    expect(inclineAngleDeg(2, 1)).toBeCloseTo((theta * 180) / Math.PI, 12);
  });

  it('a ball slides down with a = g (sin θ − μk cos θ)', () => {
    const muK = 0.2;
    const w = new World(makeParams({ shapes: [ramp(muK, muK)], position: onSlope }), [], 0.0005);
    const s = run(w, 0.3);
    const expected = G * (Math.sin(theta) - muK * Math.cos(theta));
    expect(Math.hypot(s.acc.x, s.acc.y, s.acc.z)).toBeCloseTo(expected, 3);
    expect(s.vel.x).toBeGreaterThan(0); // downhill is +x
  });

  it('static friction holds the ball when tan θ ≤ μs', () => {
    const w = new World(makeParams({ shapes: [ramp(0.6, 0.5)], position: onSlope }), [], 0.001);
    const s = run(w, 1);
    // at rest (up to floating-point rounding)
    expect(Math.hypot(s.vel.x, s.vel.y, s.vel.z)).toBeLessThan(1e-12);
    expect(s.pos.x).toBeCloseTo(onSlope.x, 9);
  });
});

describe('other shapes', () => {
  it('a ball rests on top of a cylinder', () => {
    const cyl: ShapeSpec = { id: 'c', name: 'c', kind: 'cylinder', position: vec3(5, 0, 0), rotation: vec3(), radius: 0.3, height: 0.5, material: mat(0.5, 0.4) };
    const w = new World(makeParams({ shapes: [cyl], position: vec3(5, 0.9, 0) }), [], 0.001);
    const s = run(w, 2);
    expect(s.pos.y).toBeCloseTo(0.5 + R, 9);
    expect(s.vel.y).toBe(0);
  });

  it('a ball dropped on the side of a cone is deflected outward', () => {
    const cone: ShapeSpec = { id: 'k', name: 'k', kind: 'cone', position: vec3(0, 0, 0), rotation: vec3(), radius: 0.5, height: 0.5, material: mat(0, 0, 1) };
    const w = new World(makeParams({ shapes: [cone], position: vec3(0.2, 1.5, 0), restitution: 0.8 }), [], 0.0005);
    const s = run(w, 0.6);
    expect(s.vel.x).toBeGreaterThan(0.3);
  });

  it('a ball rests on a tilted box face only if friction allows', () => {
    // 20° tilt about z; μs = 0.5 > tan 20° ≈ 0.36 → holds
    const tilt = 20;
    const box: ShapeSpec = { id: 'b', name: 'b', kind: 'box', position: vec3(0, 0.5, 0), rotation: vec3(0, 0, tilt), length: 3, width: 1, height: 0.2, material: mat(0.5, 0.4) };
    const c = compileShape(box);
    // Find the start point on the top face above the box origin.
    let y = 2;
    while (c.sdf(vec3(0, y, 0)) > R) y -= 1e-5;
    const w = new World(makeParams({ shapes: [box], position: vec3(0, y, 0) }), [], 0.001);
    const s = run(w, 1);
    expect(Math.hypot(s.vel.x, s.vel.y)).toBeLessThan(1e-12);
  });
});

describe('ball–ball collisions', () => {
  it('equal masses, head-on, elastic: velocities are exchanged', () => {
    const p = makeParams({ noTable: true, position: vec3(0, R, 0), restitution: 1 });
    const params = {
      ...p,
      balls: [
        { ...p.balls[0], velocity: vec3(1, 0, 0) },
        { ...p.balls[0], id: 'ball-2', name: 'Ball 2', position: vec3(0.5, R, 0) },
      ],
    };
    const w = new World(params, [], 0.001);
    let s = w.samples();
    for (let i = 0; i < 1000; i++) s = w.advance();
    expect(s[0].vel.x).toBeCloseTo(0, 9);
    expect(s[1].vel.x).toBeCloseTo(1, 9);
  });

  it('a force on one ball does not move the other', () => {
    const p = makeParams({ noTable: true, position: vec3(0, R, 0) });
    const params = { ...p, balls: [p.balls[0], { ...p.balls[0], id: 'ball-2', name: 'Ball 2', position: vec3(5, R, 0) }] };
    const w = new World(params, [force(2, 0, 1, 0, 0, BALL)], 0.01);
    let s = w.samples();
    for (let i = 0; i < 100; i++) s = w.advance();
    expect(s[0].vel.x).toBeCloseTo(2, 9);
    expect(s[1].vel.x).toBe(0);
  });
});
