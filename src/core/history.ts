import type { Sample } from './types';
import { vec3 } from './vec3';

/**
 * Column names stored per sample. Derived magnitudes and displacement are
 * stored too, so plots can read zero-copy views without per-frame allocation.
 * Forces are stored because, with a full physics engine, they come out of
 * the solver and cannot be recomputed from the state alone.
 */
export const HISTORY_FIELDS = [
  't',
  'px', 'py', 'pz', // centre of mass
  'ox', 'oy', 'oz', // body origin (for drawing)
  'qx', 'qy', 'qz', 'qw', // orientation
  'rx', 'ry', 'rz', 'r', // displacement of the centre of mass and its magnitude
  'vx', 'vy', 'vz', 'v', // velocity and speed
  'wx', 'wy', 'wz', 'w', // angular velocity and its magnitude
  'ax', 'ay', 'az', 'a', // acceleration and its magnitude
  'sx', 'sy', 'sz', 's', // per-axis and total path length (distance)
  'ke', 'kr', 'pe', 'te', // translational KE, rotational KE, potential, total
  'nx', 'ny', 'nz', // normal force
  'fx', 'fy', 'fz', // friction force
  'tx', 'ty', 'tz', // rope tension
  'cx', 'cy', 'cz', // contact point (NaN when not touching)
  'fk', 'sup', // friction kind code, supporting body index
] as const;

export type HistoryField = (typeof HISTORY_FIELDS)[number];

/** Columnar, growable time series of samples (struct-of-arrays, Float64). */
export class History {
  private cols = {} as Record<HistoryField, Float64Array>;
  private n = 0;
  private capacity = 0;

  constructor(initialCapacity = 1024) {
    this.allocate(initialCapacity);
  }

  get length(): number {
    return this.n;
  }

  push(s: Sample): void {
    if (this.n === this.capacity) this.allocate(this.capacity * 2);
    this.write(this.n, s);
    this.n++;
  }

  /** Overwrite a recorded sample (used to fill in t = 0 values known only after the first step). */
  replace(i: number, s: Sample): void {
    if (i >= 0 && i < this.n) this.write(i, s);
  }

  private write(i: number, s: Sample): void {
    const c = this.cols;
    const x0 = i === 0 ? s.pos.x : c.px[0];
    const y0 = i === 0 ? s.pos.y : c.py[0];
    const z0 = i === 0 ? s.pos.z : c.pz[0];
    const rx = s.pos.x - x0, ry = s.pos.y - y0, rz = s.pos.z - z0;
    c.t[i] = s.t;
    c.px[i] = s.pos.x; c.py[i] = s.pos.y; c.pz[i] = s.pos.z;
    c.ox[i] = s.origin.x; c.oy[i] = s.origin.y; c.oz[i] = s.origin.z;
    c.qx[i] = s.quat.x; c.qy[i] = s.quat.y; c.qz[i] = s.quat.z; c.qw[i] = s.quat.w;
    c.rx[i] = rx; c.ry[i] = ry; c.rz[i] = rz; c.r[i] = Math.hypot(rx, ry, rz);
    c.vx[i] = s.vel.x; c.vy[i] = s.vel.y; c.vz[i] = s.vel.z; c.v[i] = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
    c.wx[i] = s.angVel.x; c.wy[i] = s.angVel.y; c.wz[i] = s.angVel.z; c.w[i] = Math.hypot(s.angVel.x, s.angVel.y, s.angVel.z);
    c.ax[i] = s.acc.x; c.ay[i] = s.acc.y; c.az[i] = s.acc.z; c.a[i] = Math.hypot(s.acc.x, s.acc.y, s.acc.z);
    c.sx[i] = s.pathAxes.x; c.sy[i] = s.pathAxes.y; c.sz[i] = s.pathAxes.z; c.s[i] = s.path;
    c.ke[i] = s.ke; c.kr[i] = s.kr; c.pe[i] = s.pe; c.te[i] = s.ke + s.kr + s.pe;
    c.nx[i] = s.normal.x; c.ny[i] = s.normal.y; c.nz[i] = s.normal.z;
    c.fx[i] = s.friction.x; c.fy[i] = s.friction.y; c.fz[i] = s.friction.z;
    c.tx[i] = s.tension.x; c.ty[i] = s.tension.y; c.tz[i] = s.tension.z;
    c.cx[i] = s.contact.x; c.cy[i] = s.contact.y; c.cz[i] = s.contact.z;
    c.fk[i] = s.frictionCode; c.sup[i] = s.support;
  }

  /** Zero-copy view of a column over the recorded range. */
  column(f: HistoryField): Float64Array {
    return this.cols[f].subarray(0, this.n);
  }

  sample(i: number): Sample {
    if (i < 0 || i >= this.n) throw new RangeError(`sample ${i} out of range [0, ${this.n})`);
    const c = this.cols;
    return {
      t: c.t[i],
      pos: vec3(c.px[i], c.py[i], c.pz[i]),
      origin: vec3(c.ox[i], c.oy[i], c.oz[i]),
      quat: { x: c.qx[i], y: c.qy[i], z: c.qz[i], w: c.qw[i] },
      vel: vec3(c.vx[i], c.vy[i], c.vz[i]),
      angVel: vec3(c.wx[i], c.wy[i], c.wz[i]),
      acc: vec3(c.ax[i], c.ay[i], c.az[i]),
      pathAxes: vec3(c.sx[i], c.sy[i], c.sz[i]),
      path: c.s[i],
      ke: c.ke[i],
      kr: c.kr[i],
      pe: c.pe[i],
      normal: vec3(c.nx[i], c.ny[i], c.nz[i]),
      friction: vec3(c.fx[i], c.fy[i], c.fz[i]),
      tension: vec3(c.tx[i], c.ty[i], c.tz[i]),
      contact: vec3(c.cx[i], c.cy[i], c.cz[i]),
      frictionCode: c.fk[i],
      support: c.sup[i],
    };
  }

  /** Keep only the first `n` samples. */
  truncate(n: number): void {
    this.n = Math.max(0, Math.min(this.n, n));
  }

  clear(): void {
    this.n = 0;
  }

  private allocate(capacity: number): void {
    const next = {} as Record<HistoryField, Float64Array>;
    for (const f of HISTORY_FIELDS) {
      const arr = new Float64Array(capacity);
      if (this.capacity > 0) arr.set(this.cols[f].subarray(0, this.n));
      next[f] = arr;
    }
    this.cols = next;
    this.capacity = capacity;
  }
}
