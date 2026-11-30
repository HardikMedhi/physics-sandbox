/**
 * Editable scene description (what the user builds in the sandbox) and its
 * translation into physics parameters. Pure functions, no DOM, no engine.
 */
import { localToWorld } from './pose';
import { bodyVolume, compileShape, defaultRopeAnchor, halfExtents } from './shapes';
import type { BodyKind, BodySpec, Material, RopeEnd, RopeSpec, ShapeSpec, WorldParams } from './types';
import { type Vec3, add, length, scale, sub, vec3 } from './vec3';

export interface SceneSettings {
  /** m/s² */
  readonly gravity: number;
  readonly floor: Material;
  readonly bodies: readonly BodySpec[];
  readonly ropes: readonly RopeSpec[];
}

export type ObjectKind = BodyKind | 'rope';

export const KIND_LABEL: Readonly<Record<ObjectKind, string>> = {
  ball: 'Ball',
  box: 'Cuboid',
  cylinder: 'Cylinder',
  cone: 'Cone',
  incline: 'Inclined plane',
  table: 'Table',
  stand: 'Stand',
  rope: 'Rope',
};

/** Maximum number of objects of each kind (kept small for now; also bounds the cost on phones). */
export const MAX_COUNT: Readonly<Record<ObjectKind, number>> = {
  ball: 8, box: 6, cylinder: 6, cone: 6, incline: 4, table: 2, stand: 3, rope: 6,
};

export const LIMITS = {
  size: { min: 0.05, max: 20 },
  shapeRadius: { min: 0.02, max: 10 },
  ballRadius: { min: 0.005, max: 1 },
  mass: { min: 0.001, max: 10000 },
  restitution: { min: 0, max: 1 },
  ropeLength: { min: 0.01, max: 50 },
} as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const ZERO3 = vec3();
const BALL_R = 0.05;

const motion = { rotation: ZERO3, velocity: ZERO3, angularVelocity: ZERO3 };

export const DEFAULT_SCENE: SceneSettings = {
  gravity: 9.81,
  floor: { muS: 0.5, muK: 0.4, restitution: 1 },
  bodies: [
    {
      id: 'table-1', name: 'Table 1', kind: 'table', mass: 20, fixed: true, ...motion,
      position: vec3(), length: 2.4, width: 1.2, height: 0.8, material: { muS: 0.25, muK: 0.2, restitution: 1 },
    },
    {
      id: 'ball-1', name: 'Ball 1', kind: 'ball', mass: 1, fixed: false, ...motion,
      position: vec3(-0.8, 0.8 + BALL_R, 0), radius: BALL_R, material: { muS: 0.25, muK: 0.2, restitution: 0.6 },
    },
  ],
  ropes: [],
};

export const isBody = (scene: SceneSettings, id: string) => scene.bodies.some((b) => b.id === id);
export const bodyById = (scene: SceneSettings, id: string) => scene.bodies.find((b) => b.id === id);

export function kindOf(scene: SceneSettings, id: string): ObjectKind | null {
  return bodyById(scene, id)?.kind ?? (scene.ropes.some((r) => r.id === id) ? 'rope' : null);
}

export function countOf(scene: SceneSettings, kind: ObjectKind): number {
  return kind === 'rope' ? scene.ropes.length : scene.bodies.filter((b) => b.kind === kind).length;
}

export const canAdd = (scene: SceneSettings, kind: ObjectKind): boolean =>
  countOf(scene, kind) < MAX_COUNT[kind] && (kind !== 'rope' || scene.bodies.length >= 2);

function nextNumber(scene: SceneSettings, kind: ObjectKind): number {
  const ids = [...scene.bodies, ...scene.ropes].map((o) => o.id);
  const used = new Set(ids.filter((id) => id.startsWith(`${kind}-`)).map((id) => Number(id.slice(kind.length + 1))));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

function defaultBody(kind: BodyKind, id: string, name: string, at: Vec3): BodySpec {
  const base = { id, name, ...motion, position: vec3(at.x, 0, at.z) };
  const wood = { muS: 0.4, muK: 0.3, restitution: 0.5 };
  switch (kind) {
    case 'ball': return { ...base, kind, position: vec3(at.x, at.y + BALL_R, at.z), radius: BALL_R, mass: 1, fixed: false, material: { muS: 0.25, muK: 0.2, restitution: 0.6 } };
    case 'box': return { ...base, kind, length: 0.4, width: 0.4, height: 0.4, mass: 2, fixed: false, material: wood };
    case 'cylinder': return { ...base, kind, radius: 0.2, height: 0.5, mass: 2, fixed: false, material: wood };
    case 'cone': return { ...base, kind, radius: 0.25, height: 0.5, mass: 1.5, fixed: false, material: wood };
    case 'incline': return { ...base, kind, length: 2, width: 0.8, height: 0.6, mass: 10, fixed: true, material: { muS: 0.2, muK: 0.15, restitution: 0.5 } };
    case 'table': return { ...base, kind, length: 2.4, width: 1.2, height: 0.8, mass: 20, fixed: true, material: { muS: 0.25, muK: 0.2, restitution: 1 } };
    case 'stand': return { ...base, kind, height: 1.2, armLength: 0.45, mass: 3, fixed: true, material: { muS: 0.5, muK: 0.4, restitution: 0.3 } };
  }
}

/** World position of a rope end at t = 0. */
export function ropeEndWorld(scene: SceneSettings, end: RopeEnd): Vec3 | null {
  const b = bodyById(scene, end.body);
  return b ? localToWorld(b.position, b.rotation, end.anchor) : null;
}

/** Distance between a rope's two ends at t = 0. */
export function ropeSpan(scene: SceneSettings, r: RopeSpec): number {
  const a = ropeEndWorld(scene, r.a), b = ropeEndWorld(scene, r.b);
  return a && b ? length(sub(a, b)) : 0;
}

/**
 * Default ends for a new rope: from a stand's hook (or another fixed body)
 * to the preferred body (usually the selected/focused one), else between the
 * first two bodies.
 */
function defaultRopeEnds(scene: SceneSettings, preferred: string | null): [BodySpec, BodySpec] | null {
  const bodies = scene.bodies;
  const target = bodies.find((b) => b.id === preferred && !b.fixed) ?? bodies.find((b) => b.kind === 'ball') ?? bodies.find((b) => !b.fixed);
  const holder = bodies.find((b) => b.kind === 'stand' && b.id !== target?.id) ?? bodies.find((b) => b.fixed && b.id !== target?.id);
  if (target && holder) return [holder, target];
  return bodies.length >= 2 ? [bodies[0], bodies[1]] : null;
}

/**
 * Add an object of the given kind near floor point `at` (for a rope: between
 * sensible default ends). Returns the new scene and id, or null when the
 * limit for that kind is reached.
 */
export function addObject(scene: SceneSettings, kind: ObjectKind, at: Vec3, preferred: string | null = null): { scene: SceneSettings; id: string } | null {
  if (!canAdd(scene, kind)) return null;
  const n = nextNumber(scene, kind);
  const id = `${kind}-${n}`;
  const name = `${KIND_LABEL[kind]} ${n}`;
  if (kind === 'rope') {
    const ends = defaultRopeEnds(scene, preferred);
    if (!ends) return null;
    const a: RopeEnd = { body: ends[0].id, anchor: defaultRopeAnchor(ends[0]) };
    const b: RopeEnd = { body: ends[1].id, anchor: defaultRopeAnchor(ends[1]) };
    const rope: RopeSpec = { id, name, kind: 'rope', a, b, length: 1 };
    const span = ropeSpan(scene, rope);
    return { scene: { ...scene, ropes: [...scene.ropes, { ...rope, length: Math.max(LIMITS.ropeLength.min, +span.toFixed(3)) }] }, id };
  }
  const body = defaultBody(kind, id, name, at);
  return { scene: constrainBodies({ ...scene, bodies: [...scene.bodies, body] }, id), id };
}

/** Remove an object (ropes attached to a removed body go too). At least one body always remains. */
export function removeObject(scene: SceneSettings, id: string): SceneSettings {
  if (scene.ropes.some((r) => r.id === id)) return { ...scene, ropes: scene.ropes.filter((r) => r.id !== id) };
  if (!isBody(scene, id) || scene.bodies.length <= 1) return scene;
  return {
    ...scene,
    bodies: scene.bodies.filter((b) => b.id !== id),
    ropes: scene.ropes.filter((r) => r.a.body !== id && r.b.body !== id),
  };
}

/** Editable fields of any body (fields that don't apply to its kind are ignored). */
export type BodyPatch = Partial<{
  name: string; mass: number; fixed: boolean;
  position: Vec3; rotation: Vec3; velocity: Vec3; angularVelocity: Vec3;
  material: Partial<Material>;
  radius: number; length: number; width: number; height: number; armLength: number;
}>;

export function updateBody(scene: SceneSettings, id: string, patch: BodyPatch): SceneSettings {
  const old = bodyById(scene, id);
  if (!old) return scene;
  const m = { ...old.material, ...patch.material };
  const material: Material = { muS: Math.max(0, m.muS), muK: Math.max(0, m.muK), restitution: clamp(m.restitution, 0, 1) };
  const common = {
    name: patch.name?.trim() || old.name,
    mass: clamp(patch.mass ?? old.mass, LIMITS.mass.min, LIMITS.mass.max),
    fixed: patch.fixed ?? old.fixed,
    position: patch.position ?? old.position,
    rotation: patch.rotation ?? old.rotation,
    velocity: patch.velocity ?? old.velocity,
    angularVelocity: patch.angularVelocity ?? old.angularVelocity,
    material,
  };
  const size = (v: number | undefined, o: number) => clamp(v ?? o, LIMITS.size.min, LIMITS.size.max);
  let next: BodySpec;
  switch (old.kind) {
    case 'ball': {
      const radius = clamp(patch.radius ?? old.radius, LIMITS.ballRadius.min, LIMITS.ballRadius.max);
      let position = common.position;
      // A ball resting on the floor stays on it when only its radius changes.
      if (patch.radius !== undefined && !patch.position && Math.abs(old.position.y - old.radius) < 1e-6) position = vec3(position.x, radius, position.z);
      next = { ...old, ...common, position, radius };
      break;
    }
    case 'cylinder':
    case 'cone':
      next = { ...old, ...common, radius: clamp(patch.radius ?? old.radius, LIMITS.shapeRadius.min, LIMITS.shapeRadius.max), height: size(patch.height, old.height) };
      break;
    case 'stand':
      next = { ...old, ...common, height: size(patch.height, old.height), armLength: size(patch.armLength, old.armLength) };
      break;
    default:
      next = { ...old, ...common, length: size(patch.length, old.length), width: size(patch.width, old.width), height: size(patch.height, old.height) } as ShapeSpec;
  }
  return constrainBodies({ ...scene, bodies: scene.bodies.map((b) => (b.id === id ? next : b)) }, id);
}

export type RopePatch = Partial<{ name: string; a: RopeEnd; b: RopeEnd; length: number }>;

export function updateRope(scene: SceneSettings, id: string, patch: RopePatch): SceneSettings {
  return {
    ...scene,
    ropes: scene.ropes.map((r) => {
      if (r.id !== id) return r;
      const next = { ...r, ...patch, name: patch.name?.trim() || r.name, length: clamp(patch.length ?? r.length, LIMITS.ropeLength.min, LIMITS.ropeLength.max) };
      // Changing an end's body resets its anchor to that body's default attachment point.
      const fix = (end: RopeEnd, old: RopeEnd) => {
        if (end.body === old.body) return end;
        const b = bodyById(scene, end.body);
        return b ? { body: b.id, anchor: defaultRopeAnchor(b) } : old;
      };
      return { ...next, a: fix(next.a, r.a), b: fix(next.b, r.b) };
    }),
  };
}

export function renameObject(scene: SceneSettings, id: string, name: string): SceneSettings {
  return isBody(scene, id) ? updateBody(scene, id, { name }) : updateRope(scene, id, { name });
}

export function updateFloor(scene: SceneSettings, patch: Partial<Material>): SceneSettings {
  const floor = { ...scene.floor, ...patch };
  return { ...scene, floor: { ...floor, restitution: clamp(floor.restitution, 0, 1) } };
}

/**
 * Keep balls' start positions out of other solids: a ball overlapping another
 * body is pushed out along the surface normal (or lifted on top if its centre
 * is inside); every body is kept above the floor. `onlyId` limits the check.
 */
export function constrainBodies(scene: SceneSettings, onlyId?: string): SceneSettings {
  let changed = false;
  const bodies = scene.bodies.map((b) => {
    if (onlyId && b.id !== onlyId && b.kind !== 'ball') return b;
    let p = b.position;
    const minY = b.kind === 'ball' ? b.radius : 0;
    if (b.kind === 'ball') {
      const others = scene.bodies.filter((o) => o.id !== b.id && o.kind !== 'ball').map(compileShape);
      for (let iter = 0; iter < 32; iter++) {
        let moved = false;
        for (const c of others) {
          if (length(sub(p, c.center)) > c.boundRadius + b.radius) continue;
          const d = c.sdf(p);
          if (d >= b.radius) continue;
          moved = true;
          if (d < 0) p = vec3(p.x, p.y + (b.radius - d), p.z); // centre inside: lift on top
          else p = add(p, scale(gradient(c.sdf, p), b.radius - d));
        }
        if (!moved) break;
      }
    }
    if (p.y < minY) p = vec3(p.x, minY, p.z);
    if (p === b.position) return b;
    changed = true;
    return { ...b, position: p };
  });
  return changed ? { ...scene, bodies } : scene;
}

function gradient(f: (p: Vec3) => number, p: Vec3): Vec3 {
  const h = 1e-6;
  const g = vec3(
    f(vec3(p.x + h, p.y, p.z)) - f(vec3(p.x - h, p.y, p.z)),
    f(vec3(p.x, p.y + h, p.z)) - f(vec3(p.x, p.y - h, p.z)),
    f(vec3(p.x, p.y, p.z + h)) - f(vec3(p.x, p.y, p.z - h)),
  );
  const l = length(g);
  return l > 0 ? scale(g, 1 / l) : vec3(0, 1, 0);
}

/**
 * A spot near `near` (floor plane) where a new body does not overlap
 * existing ones, searching outward on a golden-angle spiral. Footprints are
 * circles around each body's base. Balls only avoid other balls (they may be
 * dropped onto other objects).
 */
export function findFreeSpot(scene: SceneSettings, kind: BodyKind, near: Vec3): Vec3 {
  const footprint = (s: BodySpec) => {
    const he = halfExtents(s);
    return Math.hypot(he.x, he.z);
  };
  const r0 = footprint(defaultBody(kind, '', '', near));
  const obstacles = scene.bodies
    .filter((b) => (kind === 'ball' ? b.kind === 'ball' : true))
    .map((b) => ({ x: b.position.x, z: b.position.z, r: footprint(b) }));
  const step = Math.max(0.25, r0);
  for (let k = 0; k < 400; k++) {
    const radius = step * Math.sqrt(k);
    const a = k * 2.399963; // golden angle
    const x = near.x + radius * Math.cos(a);
    const z = near.z + radius * Math.sin(a);
    if (obstacles.every((o) => Math.hypot(x - o.x, z - o.z) >= r0 + o.r + 0.1)) return vec3(x, near.y, z);
  }
  return near;
}

/** Density that gives a body its mass, kg/m³. */
export const bodyDensity = (b: BodySpec): number => b.mass / Math.max(1e-9, bodyVolume(b));

/** Compile the scene for the physics engine. */
export function buildWorldParams(scene: SceneSettings): WorldParams {
  return { gravity: scene.gravity, bodies: scene.bodies, ropes: scene.ropes, floor: scene.floor };
}
