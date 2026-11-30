import { contactForces, findContacts, REST_SPEED } from './contact';
import { gravityForce, totalAppliedForce } from './forces';
import type { AppliedForce, BallSpec, BodyState, ForceBreakdown, WorldParams } from './types';
import { add, dot, length, scale, sub, sum } from './vec3';

/**
 * A bounce slower than this (m/s) is treated as coming to rest, which stops
 * an endless series of ever-smaller bounces. Equal to the speed gravity adds
 * in two steps.
 */
export const bounceRestSpeed = (g: number, dt: number): number => 2 * g * dt;

/** All forces on one ball in the given state at time t. */
export function evaluateForces(
  state: BodyState,
  ball: BallSpec,
  t: number,
  params: WorldParams,
  schedule: readonly AppliedForce[],
): ForceBreakdown {
  const gravity = gravityForce(ball.mass, params.gravity);
  const applied = totalAppliedForce(schedule, t, ball.id);
  const external = add(gravity, applied);
  const c = contactForces(findContacts(state.pos, ball.radius, params), external, state.vel);
  return {
    gravity,
    applied,
    normal: c.normal,
    friction: c.friction,
    net: sum(external, c.normal, c.friction),
    contacts: c.contacts,
    supportId: c.contacts[0]?.surfaceId ?? null,
    frictionKind: c.kind,
  };
}

/**
 * One semi-implicit (symplectic) Euler step for one ball, ignoring the other balls:
 *   v_{n+1} = v_n + a(x_n, v_n, t_n) Δt,   x_{n+1} = x_n + v_{n+1} Δt.
 * Kinetic friction may not reverse the sliding direction within a step.
 */
export function integrateBall(
  state: BodyState,
  ball: BallSpec,
  t: number,
  dt: number,
  params: WorldParams,
  schedule: readonly AppliedForce[],
): BodyState {
  const f = evaluateForces(state, ball, t, params, schedule);
  let vel = add(state.vel, scale(f.net, dt / ball.mass));
  for (const c of f.contacts) {
    if (c.frictionKind !== 'kinetic') continue;
    const n = c.normal;
    const vt0 = sub(state.vel, scale(n, dot(state.vel, n)));
    if (length(vt0) <= REST_SPEED) continue;
    const vt1 = sub(vel, scale(n, dot(vel, n)));
    // Friction would have reversed the sliding within the step: it stops it instead.
    if (dot(vt1, vt0) <= 0) vel = sub(vel, vt1);
  }
  return { pos: add(state.pos, scale(vel, dt)), vel };
}

/**
 * Push a ball out of any surface it overlaps. If it was moving into the
 * surface this is an impact: the normal velocity reverses, scaled by
 * e = e_ball × e_surface, and the overshoot is mirrored (scaled by e);
 * a slow bounce instead comes to rest on the surface.
 */
export function resolveSurfaces(state: BodyState, ball: BallSpec, params: WorldParams, dt: number): BodyState {
  let { pos, vel } = state;
  const restSpeed = bounceRestSpeed(params.gravity, dt);
  for (let iter = 0; iter < 4; iter++) {
    const hits = findContacts(pos, ball.radius, params, 0);
    if (hits.length === 0) break;
    for (const c of hits) {
      const n = c.normal;
      const depth = -c.gap;
      const vn = dot(vel, n);
      if (vn < 0) {
        const e = ball.restitution * c.material.restitution;
        if (-e * vn > restSpeed) {
          vel = add(vel, scale(n, -(1 + e) * vn));
          pos = add(pos, scale(n, depth * (1 + e)));
        } else {
          vel = sub(vel, scale(n, vn));
          pos = add(pos, scale(n, depth));
        }
      } else {
        pos = add(pos, scale(n, depth));
      }
    }
  }
  return { pos, vel };
}

/**
 * Ball–ball collisions: separate overlapping balls (in proportion to their
 * inverse masses) and exchange a normal impulse with restitution e_i × e_j.
 * Friction between balls is ignored.
 */
export function resolveBallPairs(states: BodyState[], balls: readonly BallSpec[]): void {
  for (let i = 0; i < balls.length; i++) {
    for (let j = i + 1; j < balls.length; j++) {
      const a = states[i], b = states[j];
      const d = sub(b.pos, a.pos);
      const dist = length(d);
      const minDist = balls[i].radius + balls[j].radius;
      if (dist >= minDist || dist === 0) continue;
      const n = scale(d, 1 / dist);
      const wa = 1 / balls[i].mass, wb = 1 / balls[j].mass;
      const corr = (minDist - dist) / (wa + wb);
      let va = a.vel, vb = b.vel;
      const vrel = dot(sub(vb, va), n);
      if (vrel < 0) {
        const J = (-(1 + balls[i].restitution * balls[j].restitution) * vrel) / (wa + wb);
        va = sub(va, scale(n, J * wa));
        vb = add(vb, scale(n, J * wb));
      }
      states[i] = { pos: sub(a.pos, scale(n, corr * wa)), vel: va };
      states[j] = { pos: add(b.pos, scale(n, corr * wb)), vel: vb };
    }
  }
}

/** Advance all balls by dt (one sub-step). */
export function stepWorld(
  states: readonly BodyState[],
  t: number,
  dt: number,
  params: WorldParams,
  schedule: readonly AppliedForce[],
): BodyState[] {
  const balls = params.balls;
  const next = states.map((s, i) => resolveSurfaces(integrateBall(s, balls[i], t, dt, params, schedule), balls[i], params, dt));
  if (balls.length > 1) {
    resolveBallPairs(next, balls);
    for (let i = 0; i < next.length; i++) next[i] = resolveSurfaces(next[i], balls[i], params, dt);
  }
  return next;
}

/**
 * Number of sub-steps so that no ball moves more than ~40 % of its radius
 * per sub-step (prevents tunnelling through thin objects). Deterministic.
 */
export function substepCount(states: readonly BodyState[], dt: number, params: WorldParams, schedule: readonly AppliedForce[], t: number): number {
  let k = 1;
  params.balls.forEach((b, i) => {
    const aBound = params.gravity + length(totalAppliedForce(schedule, t, b.id)) / b.mass;
    const travel = (length(states[i].vel) + aBound * dt) * dt;
    k = Math.max(k, Math.ceil(travel / (0.4 * b.radius)));
  });
  return Math.min(k, 64);
}

