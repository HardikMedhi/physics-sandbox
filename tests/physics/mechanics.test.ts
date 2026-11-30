import { describe, expect, it } from 'vitest';
import { type BodySpec, type Sample, vec3 } from '../../src/core';
import { PhysicsWorld } from '../../src/physics/engine';
import { BALL, G, R, ball, box, force, mat, world } from '../core/helpers';

/** Run a world for `seconds` and return every sample of body `i`. */
function run(w: PhysicsWorld, seconds: number, i = 0): Sample[] {
  const out = [w.samples()[i]];
  const n = Math.round(seconds / w.dt);
  for (let k = 0; k < n; k++) out.push(w.advance()[i]);
  w.dispose();
  return out;
}
const last = <T>(a: T[]) => a[a.length - 1];

describe('free fall and constant forces', () => {
  it('a dropped ball follows y = y0 − ½ g t² and conserves energy', () => {
    const s = run(new PhysicsWorld(world([ball({ position: vec3(0, 3, 0) })]), [], 0.01), 0.5);
    const t = 0.5;
    expect(last(s).pos.y).toBeCloseTo(3 - 0.5 * G * t * t, 2);
    expect(last(s).vel.y).toBeCloseTo(-G * t, 2);
    const te0 = s[0].ke + s[0].pe;
    for (const x of s) expect(Math.abs(x.ke + x.kr + x.pe - te0) / te0).toBeLessThan(0.01);
  });

  it('a force on a box on a frictionless floor gives a = F/m (forces work on any body, not just balls)', () => {
    const F = 4, m = 2;
    const s = run(new PhysicsWorld(world([box({ mass: m })]), [force(F, 0, 10, 0, 0, 'box-1')], 0.01), 1);
    expect(last(s).acc.x).toBeCloseTo(F / m, 1);
    expect(last(s).vel.x).toBeCloseTo((F / m) * 1, 1);
  });
});

describe('friction (μs / μk)', () => {
  const rough = mat(0.5, 0.3);
  it('static friction holds a box pushed with F < μs m g', () => {
    const s = run(new PhysicsWorld(world([box({ material: rough })], { floor: rough }), [force(0.8 * 0.5 * 2 * G, 0, 5, 0, 0, 'box-1')], 0.01), 1);
    expect(Math.hypot(last(s).vel.x, last(s).vel.z)).toBeLessThan(2e-3);
    expect(last(s).frictionCode).toBe(1); // static
  });

  it('once sliding, kinetic friction gives a = (F − μk m g)/m', () => {
    const m = 2, F = 2 * 0.5 * m * G;
    const s = run(new PhysicsWorld(world([box({ material: rough, mass: m })], { floor: rough }), [force(F, 0, 5, 0, 0, 'box-1')], 0.01), 1);
    expect(last(s).acc.x).toBeCloseTo((F - 0.3 * m * G) / m, 0);
    expect(Math.abs(last(s).acc.x - (F - 0.3 * m * G) / m) / ((F - 0.3 * m * G) / m)).toBeLessThan(0.03);
    expect(last(s).frictionCode).toBe(2); // kinetic
  });
});

describe('rolling', () => {
  it('a ball rolls (not slides) down a rough incline with a = (5/7) g sin θ', () => {
    const L = 3, H = 1;
    const theta = Math.atan2(H, L);
    const incline: BodySpec = {
      id: 'ramp', name: 'ramp', kind: 'incline', fixed: true, mass: 10, rotation: vec3(), velocity: vec3(), angularVelocity: vec3(),
      position: vec3(), length: L, width: 1, height: H, material: mat(0.9, 0.8),
    };
    // Start on the slope near its top.
    const n = vec3(Math.sin(theta), Math.cos(theta), 0);
    const x0 = -1;
    const surfaceY = H * (L / 2 - x0) / L;
    const start = vec3(x0 + n.x * R, surfaceY + n.y * R, 0);
    const s = run(new PhysicsWorld(world([ball({ position: start, material: mat(0.9, 0.8) }), incline]), [], 0.005), 0.6);
    const a = Math.hypot(last(s).acc.x, last(s).acc.y);
    expect(Math.abs(a - (5 / 7) * G * Math.sin(theta)) / ((5 / 7) * G * Math.sin(theta))).toBeLessThan(0.04);
    expect(last(s).kr).toBeGreaterThan(0); // it spins
    expect(last(s).frictionCode).toBe(1); // rolling without slipping = static friction
  });
});

describe('bouncing', () => {
  it('rebounds to about e² of the drop height', () => {
    const e = 0.8, h = 1;
    const s = run(new PhysicsWorld(world([ball({ position: vec3(0, R + h, 0), material: mat(0, 0, e) })]), [], 0.005), 1.6);
    let bounced = false, peak = 0;
    for (let i = 1; i < s.length; i++) {
      if (!bounced && s[i - 1].vel.y < 0 && s[i].vel.y > 0) bounced = true;
      else if (bounced) peak = Math.max(peak, s[i].pos.y - R);
    }
    expect(Math.abs(peak - e * e * h)).toBeLessThan(0.03);
  });
});

describe('contact forces', () => {
  it('a ball at rest on the floor feels a normal force of m g, upward', () => {
    const s = run(new PhysicsWorld(world([ball({ mass: 2 })]), [], 0.01), 0.5);
    expect(last(s).normal.y).toBeCloseTo(2 * G, 1);
    expect(last(s).support).toBe(-2); // the floor
  });

  it('equal balls in a head-on elastic collision exchange velocities', () => {
    const e = mat(0, 0, 1);
    const p = world([ball({ velocity: vec3(1, 0, 0), material: e }), ball({ id: 'ball-2', position: vec3(0.5, R, 0), material: e })]);
    const w = new PhysicsWorld(p, [], 0.005);
    let s = w.samples();
    for (let i = 0; i < 200; i++) s = w.advance();
    w.dispose();
    expect(s[0].vel.x).toBeCloseTo(0, 1);
    expect(s[1].vel.x).toBeCloseTo(1, 1);
  });
});

describe('determinism', () => {
  it('the same inputs give identical results', () => {
    const mk = () => new PhysicsWorld(world([ball({ velocity: vec3(1, 2, 0.5) }), box({ position: vec3(0.6, 0, 0) })], { floor: mat(0.4, 0.3, 0.5) }), [force(3, 0, 0.5, 30, 10, BALL)], 0.01);
    expect(run(mk(), 1)).toEqual(run(mk(), 1));
  });
});

describe('rolling on the flat', () => {
  it('a ball rolling without slipping reports static friction', () => {
    const r = 0.05, v = 2;
    const b = { ...ball({ velocity: vec3(v, 0, 0), material: mat(0.5, 0.4) }), angularVelocity: vec3(0, 0, -v / r) };
    const s = run(new PhysicsWorld(world([b], { floor: mat(0.5, 0.4) }), [], 0.01), 0.5);
    expect(last(s).frictionCode).toBe(1);
    expect(Math.abs(last(s).vel.x - v) / v).toBeLessThan(0.02);
  });

  it('a ball launched without spin slides first, then rolls at 5/7 of its initial speed', () => {
    const v0 = 2;
    const s = run(new PhysicsWorld(world([ball({ velocity: vec3(v0, 0, 0), material: mat(0.3, 0.3) })], { floor: mat(0.3, 0.3) }), [], 0.005), 1.5);
    expect(s[3].frictionCode).toBe(2); // kinetic while skidding
    expect(last(s).frictionCode).toBe(1); // static once rolling
    expect(Math.abs(last(s).vel.x - (5 / 7) * v0) / ((5 / 7) * v0)).toBeLessThan(0.03);
  });
});
