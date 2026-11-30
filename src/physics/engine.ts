/**
 * Rigid-body physics on top of Rapier (deterministic WebAssembly build).
 *
 * This adapter turns the sandbox's scene description into a Rapier world,
 * steps it with fixed sub-steps, and records one Sample per body per step,
 * including the forces (normal, friction, rope tension) that the solver
 * applied, so the UI can plot and draw them while scrubbing.
 *
 * Everything that Rapier does not provide is done here and documented in the
 * Math/Physics notes: applied forces, μs/μk switching, force decomposition,
 * energies and path lengths.
 */
import RAPIER from '@dimforge/rapier3d-deterministic-compat';
import {
  type AppliedForce, type BodySpec, type Material, type Part, type Sample, type Vec3, type WorldParams,
  ZERO, add, bodyDensity, bodyParts, dot, length, localToWorldQ, quatFromEulerDeg, scale, sub, totalAppliedForce, vec3,
} from '../core';

let ready: Promise<void> | null = null;
/** Load the WebAssembly module (once). Must complete before creating a PhysicsWorld. */
export function initPhysics(): Promise<void> {
  return (ready ??= RAPIER.init());
}

/** Largest physics sub-step, s (240 Hz). Each recorded step dt is split into equal sub-steps no longer than this. */
export const MAX_SUBSTEP = 1 / 240;
/**
 * A contact counts as sliding (kinetic friction) when the relative tangential
 * speed there exceeds SLIDE_SPEED + SLIDE_FRACTION × the speed of the contact
 * point. The relative part absorbs the solver's tolerance: contacts are
 * allowed to overlap slightly, so a ball that is genuinely rolling shows a
 * small apparent slip (≈ 0.6 % of its speed) at the reported contact point.
 */
export const SLIDE_SPEED = 0.02;
export const SLIDE_FRACTION = 0.02;
const FLOOR_HALF = 500;
const SUPPORT_FLOOR = -2;
const SUPPORT_NONE = -1;

interface Entry {
  spec: BodySpec;
  index: number;
  handle: number;
  colliderHandles: number[];
  dynamic: boolean;
  /** ropes attached: other end (body index, local anchor) and own local anchor */
  ropes: { ownAnchor: Vec3; otherIndex: number; otherAnchor: Vec3; length: number }[];
}

export interface WorldSnapshot {
  readonly step: number;
  readonly data: Uint8Array;
  readonly paths: readonly { axes: Vec3; total: number }[];
}

const v3 = (v: { x: number; y: number; z: number }): Vec3 => vec3(v.x, v.y, v.z);

function partCollider(p: Part): RAPIER.ColliderDesc {
  const c = p.center;
  switch (p.type) {
    case 'sphere':
      return RAPIER.ColliderDesc.ball(p.radius).setTranslation(c.x, c.y, c.z);
    case 'box':
      return RAPIER.ColliderDesc.cuboid(p.half.x, p.half.y, p.half.z).setTranslation(c.x, c.y, c.z);
    case 'cylinder': {
      const d = RAPIER.ColliderDesc.cylinder(p.halfHeight, p.radius).setTranslation(c.x, c.y, c.z);
      // Rapier cylinders run along y; rotate 90° about z for an x-axis cylinder.
      return p.axis === 'x' ? d.setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 }) : d;
    }
    case 'cone':
      return RAPIER.ColliderDesc.cone(p.halfHeight, p.radius).setTranslation(c.x, c.y, c.z);
    case 'wedge': {
      const hl = p.length / 2, hz = p.width / 2;
      const pts = new Float32Array([
        -hl, 0, -hz, hl, 0, -hz, -hl, p.height, -hz,
        -hl, 0, hz, hl, 0, hz, -hl, p.height, hz,
      ]);
      for (let i = 0; i < pts.length; i += 3) {
        pts[i] += c.x;
        pts[i + 1] += c.y;
        pts[i + 2] += c.z;
      }
      return RAPIER.ColliderDesc.convexHull(pts)!;
    }
  }
}

function withMaterial(d: RAPIER.ColliderDesc, m: Material): RAPIER.ColliderDesc {
  return d
    .setFriction(m.muS)
    .setRestitution(m.restitution)
    // Pair coefficients: friction = average of the two objects, restitution = product (e_a · e_b).
    .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Average)
    .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Multiply);
}

/** Per-body accumulators over one recorded step. */
interface StepAcc {
  appliedImpulse: Vec3;
  normalImpulse: Vec3;
  pointSum: Vec3;
  points: number;
  supportImpulse: number;
  support: number;
  sliding: boolean;
  touching: boolean;
}

export class PhysicsWorld {
  private world: RAPIER.World;
  private readonly entries: Entry[] = [];
  /** collider handle → material and owning entry index (−1 = floor) */
  private readonly colliderInfo = new Map<number, { material: Material; owner: number }>();
  private n = 0;
  private paths: { axes: Vec3; total: number }[];
  /** forces of the last step (per body), for the next samples() call */
  private lastForces: (Pick<Sample, 'acc' | 'normal' | 'friction' | 'tension' | 'contact' | 'frictionCode' | 'support'>)[];

  constructor(
    readonly params: WorldParams,
    readonly schedule: readonly AppliedForce[],
    readonly dt: number,
  ) {
    this.world = this.build();
    this.paths = params.bodies.map(() => ({ axes: ZERO, total: 0 }));
    this.lastForces = params.bodies.map(() => ({
      acc: ZERO, normal: ZERO, friction: ZERO, tension: ZERO, contact: vec3(NaN, NaN, NaN), frictionCode: 0, support: SUPPORT_NONE,
    }));
  }

  get stepIndex(): number {
    return this.n;
  }

  get time(): number {
    return this.n * this.dt;
  }

  /** Release the WebAssembly memory. The object must not be used afterwards. */
  dispose(): void {
    this.world.free();
  }

  private build(): RAPIER.World {
    const p = this.params;
    const world = new RAPIER.World({ x: 0, y: -p.gravity, z: 0 });
    world.integrationParameters.numSolverIterations = 8;

    const floor = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0));
    const fc = world.createCollider(withMaterial(RAPIER.ColliderDesc.cuboid(FLOOR_HALF, 0.5, FLOOR_HALF), p.floor), floor);
    this.colliderInfo.set(fc.handle, { material: p.floor, owner: -1 });

    p.bodies.forEach((spec, index) => {
      const q = quatFromEulerDeg(spec.rotation);
      const desc = (spec.fixed ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic())
        .setTranslation(spec.position.x, spec.position.y, spec.position.z)
        .setRotation(q)
        .setCanSleep(false);
      if (!spec.fixed) {
        desc.setLinvel(spec.velocity.x, spec.velocity.y, spec.velocity.z);
        desc.setAngvel(spec.angularVelocity);
        if (spec.kind === 'ball') desc.setCcdEnabled(true);
      }
      const body = world.createRigidBody(desc);
      const density = bodyDensity(spec);
      const colliderHandles = bodyParts(spec).map((part) => {
        const c = world.createCollider(withMaterial(partCollider(part), spec.material).setDensity(density), body);
        this.colliderInfo.set(c.handle, { material: spec.material, owner: index });
        return c.handle;
      });
      this.entries.push({ spec, index, handle: body.handle, colliderHandles, dynamic: !spec.fixed, ropes: [] });
    });

    const indexOf = new Map(p.bodies.map((b, i) => [b.id, i]));
    for (const r of p.ropes) {
      const ia = indexOf.get(r.a.body), ib = indexOf.get(r.b.body);
      if (ia === undefined || ib === undefined || ia === ib) continue;
      const a = this.entries[ia], b = this.entries[ib];
      world.createImpulseJoint(RAPIER.JointData.rope(r.length, r.a.anchor, r.b.anchor), world.getRigidBody(a.handle), world.getRigidBody(b.handle), true);
      a.ropes.push({ ownAnchor: r.a.anchor, otherIndex: ib, otherAnchor: r.b.anchor, length: r.length });
      b.ropes.push({ ownAnchor: r.b.anchor, otherIndex: ia, otherAnchor: r.a.anchor, length: r.length });
    }
    return world;
  }

  snapshot(): WorldSnapshot {
    return { step: this.n, data: this.world.takeSnapshot(), paths: this.paths.map((p) => ({ ...p })) };
  }

  /** Continue from a snapshot taken from a world built from the same params (handles match). */
  loadSnapshot(s: WorldSnapshot): void {
    this.world.free();
    this.world = RAPIER.World.restoreSnapshot(s.data);
    this.n = s.step;
    this.paths = s.paths.map((p) => ({ ...p }));
  }

  private body(e: Entry): RAPIER.RigidBody {
    return this.world.getRigidBody(e.handle);
  }

  /** Current sample of every body (same order as params.bodies). */
  samples(): Sample[] {
    const g = this.params.gravity;
    return this.entries.map((e, i) => {
      const b = this.body(e);
      const m = e.spec.mass;
      const com = v3(b.worldCom());
      const v = e.dynamic ? v3(b.linvel()) : ZERO;
      const w = e.dynamic ? v3(b.angvel()) : ZERO;
      let kr = 0;
      if (e.dynamic) {
        const I = b.effectiveAngularInertia();
        // ½ ωᵀ I ω with the symmetric world-space inertia tensor
        kr = 0.5 * (I.m11 * w.x * w.x + I.m22 * w.y * w.y + I.m33 * w.z * w.z + 2 * (I.m12 * w.x * w.y + I.m13 * w.x * w.z + I.m23 * w.y * w.z));
      }
      const r = b.rotation();
      return {
        t: this.time,
        pos: com,
        origin: v3(b.translation()),
        quat: { x: r.x, y: r.y, z: r.z, w: r.w },
        vel: v,
        angVel: w,
        pathAxes: this.paths[i].axes,
        path: this.paths[i].total,
        ke: 0.5 * m * dot(v, v),
        kr,
        pe: m * g * com.y,
        ...this.lastForces[i],
      };
    });
  }

  /** Advance one recorded step dt (split into sub-steps) and return the new samples. */
  advance(): Sample[] {
    const k = Math.max(1, Math.ceil(this.dt / MAX_SUBSTEP - 1e-9));
    const h = this.dt / k;
    this.world.timestep = h;
    const t0 = this.time;
    const v0 = this.entries.map((e) => (e.dynamic ? v3(this.body(e).linvel()) : ZERO));
    const acc: StepAcc[] = this.entries.map(() => ({
      appliedImpulse: ZERO, normalImpulse: ZERO, pointSum: ZERO, points: 0, supportImpulse: 0, support: SUPPORT_NONE, sliding: false, touching: false,
    }));

    for (let j = 0; j < k; j++) {
      const t = t0 + j * h;
      for (const e of this.entries) {
        if (!e.dynamic) continue;
        const b = this.body(e);
        b.resetForces(true);
        const F = totalAppliedForce(this.schedule, t, e.spec.id);
        if (F.x || F.y || F.z) {
          b.addForce(F, true);
          acc[e.index].appliedImpulse = add(acc[e.index].appliedImpulse, scale(F, h));
        }
      }
      this.world.step();
      this.collectContacts(acc);
      // Path length of each centre of mass over this sub-step.
      this.entries.forEach((e, i) => {
        if (!e.dynamic) return;
        const v = v3(this.body(e).linvel());
        const p = this.paths[i];
        p.axes = vec3(p.axes.x + Math.abs(v.x) * h, p.axes.y + Math.abs(v.y) * h, p.axes.z + Math.abs(v.z) * h);
        p.total += length(v) * h;
      });
    }
    this.n++;

    // Forces averaged over the step, from impulses and Newton's second law.
    this.lastForces = this.entries.map((e, i) => {
      const a = acc[i];
      if (!e.dynamic) {
        return { acc: ZERO, normal: ZERO, friction: ZERO, tension: ZERO, contact: vec3(NaN, NaN, NaN), frictionCode: 0, support: SUPPORT_NONE };
      }
      const b = this.body(e);
      const m = e.spec.mass;
      const accel = scale(sub(v3(b.linvel()), v0[i]), 1 / this.dt);
      const Fg = vec3(0, -m * this.params.gravity, 0);
      const Fapp = scale(a.appliedImpulse, 1 / this.dt);
      const N = scale(a.normalImpulse, 1 / this.dt);
      // Whatever m·a is not explained by gravity, applied and normal forces is friction and rope tension.
      const residual = sub(sub(sub(scale(accel, m), Fg), Fapp), N);
      let tension = ZERO;
      let friction = ZERO;
      if (e.ropes.length > 0) {
        const pose = { origin: v3(b.translation()), q: b.rotation() };
        let dirSum = ZERO;
        for (const r of e.ropes) {
          const own = localToWorldQ(pose.origin, pose.q, r.ownAnchor);
          const ob = this.body(this.entries[r.otherIndex]);
          const other = localToWorldQ(v3(ob.translation()), ob.rotation(), r.otherAnchor);
          const d = sub(other, own);
          const l = length(d);
          // Only a taut rope can pull (allow 0.1 % numerical stretch/slack).
          if (l > 1e-9 && l >= r.length * (1 - 1e-3)) dirSum = add(dirSum, scale(d, 1 / l));
        }
        const dl = length(dirSum);
        if (dl > 1e-9) {
          const u = scale(dirSum, 1 / dl);
          const T = dot(residual, u);
          if (T > 0) tension = scale(u, T); // a rope can only pull
        }
      }
      if (a.touching) {
        const nHat = length(N) > 1e-9 ? scale(N, 1 / length(N)) : vec3(0, 1, 0);
        const rest = sub(residual, tension);
        friction = sub(rest, scale(nHat, dot(rest, nHat))); // keep only the part in the contact plane
      }
      return {
        acc: accel,
        normal: N,
        friction,
        tension,
        contact: a.points > 0 ? scale(a.pointSum, 1 / a.points) : vec3(NaN, NaN, NaN),
        frictionCode: !a.touching ? 0 : a.sliding ? 2 : 1,
        support: a.support,
      };
    });
    return this.samples();
  }

  /**
   * After a sub-step: add up contact impulses per body and decide, for every
   * collider, whether any of its contacts is sliding. Sliding colliders get
   * their kinetic friction coefficient for the next sub-step, others their
   * static one (Rapier itself has a single coefficient per collider).
   */
  private collectContacts(acc: StepAcc[]): void {
    const world = this.world;
    const sliding = new Map<number, boolean>();
    for (const e of this.entries) {
      if (!e.dynamic) continue;
      const body = this.body(e);
      for (const ch of e.colliderHandles) {
        const collider = world.getCollider(ch);
        world.contactPairsWith(collider, (other) => {
          world.contactPair(collider, other, (manifold, flipped) => {
            const n = v3(manifold.normal());
            // The manifold normal points from its first shape to its second; the force on our collider points away from the other.
            const nOnUs = flipped ? n : scale(n, -1);
            let imp = 0;
            for (let i = 0; i < manifold.numContacts(); i++) imp += manifold.contactImpulse(i);
            const a = acc[e.index];
            const ns = manifold.numSolverContacts();
            if (ns > 0) a.touching = true;
            a.normalImpulse = add(a.normalImpulse, scale(nOnUs, imp));
            const otherBody = other.parent();
            const owner = this.colliderInfo.get(other.handle)?.owner ?? SUPPORT_NONE;
            if (imp > a.supportImpulse) {
              a.supportImpulse = imp;
              a.support = owner === -1 ? SUPPORT_FLOOR : owner;
            }
            for (let i = 0; i < ns; i++) {
              const p = manifold.solverContactPoint(i);
              if (!p) continue;
              a.pointSum = add(a.pointSum, v3(p));
              a.points++;
              const va = v3(body.velocityAtPoint(p));
              const vb = otherBody && otherBody.isDynamic() ? v3(otherBody.velocityAtPoint(p)) : ZERO;
              const vrel = sub(va, vb);
              const vt = sub(vrel, scale(n, dot(vrel, n)));
              if (length(vt) > SLIDE_SPEED + SLIDE_FRACTION * Math.max(length(va), length(vb))) {
                a.sliding = true;
                sliding.set(ch, true);
                sliding.set(other.handle, true);
              }
            }
            if (!sliding.has(ch)) sliding.set(ch, false);
            if (!sliding.has(other.handle)) sliding.set(other.handle, false);
          });
        });
      }
    }
    for (const [handle, slide] of sliding) {
      const info = this.colliderInfo.get(handle);
      if (info) world.getCollider(handle).setFriction(slide ? info.material.muK : info.material.muS);
    }
  }
}
