import { describe, expect, it } from 'vitest';
import { type BodySpec, type RopeSpec, standHook, vec3 } from '../../src/core';
import { PhysicsWorld } from '../../src/physics/engine';
import { G, ball, mat, world } from '../core/helpers';

const stand: BodySpec = {
  id: 'stand-1', name: 'Stand', kind: 'stand', fixed: true, mass: 3, height: 1.5, armLength: 0.5,
  position: vec3(), rotation: vec3(), velocity: vec3(), angularVelocity: vec3(), material: mat(0.5, 0.4),
};
const hook = standHook(1.5, 0.5);

function pendulum(L: number, angleDeg: number) {
  const a = (angleDeg * Math.PI) / 180;
  const start = vec3(hook.x + L * Math.sin(a), hook.y - L * Math.cos(a), 0);
  const rope: RopeSpec = { id: 'rope-1', name: 'Rope', kind: 'rope', a: { body: 'stand-1', anchor: hook }, b: { body: 'ball-1', anchor: vec3() }, length: L };
  return new PhysicsWorld(world([stand, ball({ position: start })], { ropes: [rope] }), [], 0.002);
}

describe('rope', () => {
  it('a simple pendulum has period 2π √(L/g) for small swings', () => {
    const L = 1;
    const w = pendulum(L, 5);
    const xs: { t: number; x: number }[] = [];
    for (let i = 0; i < 2000; i++) {
      const s = w.advance()[1];
      xs.push({ t: s.t, x: s.pos.x - hook.x });
    }
    w.dispose();
    // times the ball crosses x = 0 going right (one per period)
    const crossings: number[] = [];
    for (let i = 1; i < xs.length; i++) if (xs[i - 1].x < 0 && xs[i].x >= 0) crossings.push(xs[i].t);
    const period = (crossings[crossings.length - 1] - crossings[0]) / (crossings.length - 1);
    expect(Math.abs(period - 2 * Math.PI * Math.sqrt(L / G)) / (2 * Math.PI * Math.sqrt(L / G))).toBeLessThan(0.02);
  });

  it('a ball hanging at rest has tension m g, pointing up the rope', () => {
    const w = pendulum(0.8, 0);
    let s = w.samples()[1];
    for (let i = 0; i < 500; i++) s = w.advance()[1];
    w.dispose();
    expect(s.tension.y).toBeCloseTo(G, 1);
    expect(Math.abs(s.pos.y - (hook.y - 0.8))).toBeLessThan(0.01); // rope does not stretch
  });

  it('a slack rope exerts no force', () => {
    const rope: RopeSpec = { id: 'rope-1', name: 'Rope', kind: 'rope', a: { body: 'stand-1', anchor: hook }, b: { body: 'ball-1', anchor: vec3() }, length: 5 };
    const w = new PhysicsWorld(world([stand, ball({ position: vec3(0.3, 0.5, 0) })], { ropes: [rope] }), [], 0.005);
    let s = w.samples()[1];
    for (let i = 0; i < 40; i++) s = w.advance()[1];
    w.dispose();
    expect(s.tension).toEqual(vec3(0, 0, 0));
  });
});

describe('timeline with the engine', () => {
  it('applying a force mid-timeline (resume from snapshot) matches a full recompute', async () => {
    const { SimulationController } = await import('../../src/sim/controller');
    const p = world([ball({ position: vec3(0, 0.5, 0), material: mat(0.3, 0.2, 0.5) })], { floor: mat(0.3, 0.2, 0.5) });
    const spec = { bodyId: 'ball-1', magnitude: 3, azimuthDeg: 20, elevationDeg: 10, duration: 0.5 };
    const a = new SimulationController(p, 0.01, 10);
    a.seek(5);
    a.seek(3.2); // well past the first snapshot
    a.applyForce(spec);
    a.seek(6);
    const b = new SimulationController(p, 0.01, 10);
    b.seek(3.2);
    b.applyForce(spec);
    b.removeForce('nonexistent'); // forces a recompute from t = 0
    b.seek(6);
    expect(a.currentSample('ball-1')).toEqual(b.currentSample('ball-1'));
  });
});
