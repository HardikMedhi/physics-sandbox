import { evaluateForces, stepWorld, substepCount } from './dynamics';
import type { AppliedForce, BodyState, Sample, WorldParams } from './types';
import { type Vec3, ZERO, length, scale, vec3 } from './vec3';

interface PathState {
  axes: Vec3;
  total: number;
}

/**
 * Stateful wrapper around the pure step functions for all balls. Time is
 * always computed as t = n·dt (never accumulated) so it stays exact and
 * reproducible. Each step may be split into sub-steps for fast balls.
 */
export class World {
  private n = 0;
  private states: BodyState[];
  private paths: PathState[];

  constructor(
    readonly params: WorldParams,
    readonly schedule: readonly AppliedForce[],
    readonly dt: number,
  ) {
    this.states = params.balls.map((b) => ({ pos: b.position, vel: b.velocity ?? ZERO }));
    this.paths = params.balls.map(() => ({ axes: ZERO, total: 0 }));
  }

  get stepIndex(): number {
    return this.n;
  }

  get time(): number {
    return this.n * this.dt;
  }

  /** Current sample of every ball (same order as params.balls). */
  samples(): Sample[] {
    return this.params.balls.map((ball, i) => {
      const s = this.states[i];
      const f = evaluateForces(s, ball, this.time, this.params, this.schedule);
      const v = s.vel;
      return {
        t: this.time,
        pos: s.pos,
        vel: v,
        acc: scale(f.net, 1 / ball.mass),
        pathAxes: this.paths[i].axes,
        path: this.paths[i].total,
        ke: 0.5 * ball.mass * (v.x * v.x + v.y * v.y + v.z * v.z),
        pe: ball.mass * this.params.gravity * (s.pos.y - ball.radius),
      };
    });
  }

  /** Advance one step and return the new samples. */
  advance(): Sample[] {
    const t0 = this.time;
    const k = substepCount(this.states, this.dt, this.params, this.schedule, t0);
    const h = this.dt / k;
    for (let j = 0; j < k; j++) {
      this.states = stepWorld(this.states, t0 + j * h, h, this.params, this.schedule);
      this.states.forEach((s, i) => {
        // x_{n+1} − x_n = v_{n+1}·h, so this is the length of the computed polyline.
        const p = this.paths[i];
        const v = s.vel;
        p.axes = vec3(p.axes.x + Math.abs(v.x) * h, p.axes.y + Math.abs(v.y) * h, p.axes.z + Math.abs(v.z) * h);
        p.total += length(v) * h;
      });
    }
    this.n++;
    return this.samples();
  }

  /** Resume from previously recorded samples (used when the timeline is rewound). */
  restore(stepIndex: number, samples: readonly Sample[]): void {
    this.n = stepIndex;
    this.states = samples.map((s) => ({ pos: s.pos, vel: s.vel }));
    this.paths = samples.map((s) => ({ axes: s.pathAxes, total: s.path }));
  }
}
