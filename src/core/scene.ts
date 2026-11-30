/**
 * Editable scene description (what the user builds in the sandbox) and its
 * translation into physics parameters. Pure functions, no DOM.
 */
import { findContacts } from './contact';
import { compileShape, halfExtents } from './shapes';
import type { BallSpec, Material, ShapeKind, ShapeSpec, WorldParams } from './types';
import { type Vec3, add, scale, vec3 } from './vec3';

export interface SceneSettings {
  /** m/s² */
  readonly gravity: number;
  readonly floor: Material;
  readonly balls: readonly BallSpec[];
  readonly shapes: readonly ShapeSpec[];
}

export type ObjectKind = 'ball' | ShapeKind;

export const KIND_LABEL: Readonly<Record<ObjectKind, string>> = {
  ball: 'Ball',
  table: 'Table',
  box: 'Cuboid',
  cylinder: 'Cylinder',
  cone: 'Cone',
  incline: 'Inclined plane',
};

/** Maximum number of objects of each kind (kept small for now; also bounds the cost on phones). */
export const MAX_COUNT: Readonly<Record<ObjectKind, number>> = {
  ball: 8,
  table: 2,
  box: 6,
  cylinder: 6,
  cone: 6,
  incline: 4,
};

export const LIMITS = {
  size: { min: 0.05, max: 20 },
  shapeRadius: { min: 0.02, max: 10 },
  ballRadius: { min: 0.005, max: 1 },
  ballMass: { min: 0.001, max: 1000 },
  restitution: { min: 0, max: 1 },
} as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const ROT0 = vec3();

const DEFAULT_BALL_RADIUS = 0.05;
const DEFAULT_TABLE: ShapeSpec = {
  id: 'table-1', name: 'Table 1', kind: 'table',
  position: vec3(), rotation: ROT0, length: 2.4, width: 1.2, height: 0.8,
  material: { muS: 0.25, muK: 0.2, restitution: 1 },
};

export const DEFAULT_SCENE: SceneSettings = {
  gravity: 9.81,
  floor: { muS: 0.5, muK: 0.4, restitution: 1 },
  balls: [{
    id: 'ball-1', name: 'Ball 1', mass: 1, radius: DEFAULT_BALL_RADIUS, restitution: 0.6,
    position: vec3(-0.8, 0.8 + DEFAULT_BALL_RADIUS, 0), velocity: vec3(),
  }],
  shapes: [DEFAULT_TABLE],
};

export function kindOf(scene: SceneSettings, id: string): ObjectKind | null {
  if (scene.balls.some((b) => b.id === id)) return 'ball';
  return scene.shapes.find((s) => s.id === id)?.kind ?? null;
}

export function countOf(scene: SceneSettings, kind: ObjectKind): number {
  return kind === 'ball' ? scene.balls.length : scene.shapes.filter((s) => s.kind === kind).length;
}

export const canAdd = (scene: SceneSettings, kind: ObjectKind): boolean => countOf(scene, kind) < MAX_COUNT[kind];

/** Smallest free number n for ids like "box-n". */
function nextNumber(scene: SceneSettings, kind: ObjectKind): number {
  const used = new Set([...scene.balls, ...scene.shapes].map((o) => o.id).filter((id) => id.startsWith(`${kind}-`)).map((id) => Number(id.slice(kind.length + 1))));
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

function defaultShape(kind: ShapeKind, id: string, name: string, at: Vec3): ShapeSpec {
  const common = { id, name, position: vec3(at.x, 0, at.z), rotation: ROT0 };
  switch (kind) {
    case 'table': return { ...common, kind, length: 2.4, width: 1.2, height: 0.8, material: { muS: 0.25, muK: 0.2, restitution: 1 } };
    case 'box': return { ...common, kind, length: 0.5, width: 0.5, height: 0.5, material: { muS: 0.4, muK: 0.3, restitution: 1 } };
    case 'cylinder': return { ...common, kind, radius: 0.25, height: 0.6, material: { muS: 0.4, muK: 0.3, restitution: 1 } };
    case 'cone': return { ...common, kind, radius: 0.3, height: 0.6, material: { muS: 0.4, muK: 0.3, restitution: 1 } };
    case 'incline': return { ...common, kind, length: 2, width: 0.8, height: 0.6, material: { muS: 0.2, muK: 0.15, restitution: 1 } };
  }
}

/**
 * Add an object of the given kind near floor point `at`. Returns the new scene
 * and the new object's id, or null when the limit for that kind is reached.
 */
export function addObject(scene: SceneSettings, kind: ObjectKind, at: Vec3): { scene: SceneSettings; id: string } | null {
  if (!canAdd(scene, kind)) return null;
  const n = nextNumber(scene, kind);
  const id = `${kind}-${n}`;
  const name = `${KIND_LABEL[kind]} ${n}`;
  if (kind === 'ball') {
    const r = DEFAULT_BALL_RADIUS;
    // Drop it from a little above whatever is at `at`, so it lands on top.
    const ball: BallSpec = { id, name, mass: 1, radius: r, restitution: 0.6, position: vec3(at.x, at.y + r, at.z), velocity: vec3() };
    return { scene: constrainBalls({ ...scene, balls: [...scene.balls, ball] }), id };
  }
  const shape = defaultShape(kind, id, name, at);
  return { scene: constrainBalls({ ...scene, shapes: [...scene.shapes, shape] }), id };
}

/**
 * A spot near `near` (on the floor plane) where a new object of this kind
 * does not overlap existing ones, searching outward on a golden-angle spiral.
 * Footprints are approximated by circles around each object's base.
 * Balls only avoid other balls (they may be dropped onto shapes).
 */
export function findFreeSpot(scene: SceneSettings, kind: ObjectKind, near: Vec3): Vec3 {
  const footprint = (s: ShapeSpec) => {
    const he = halfExtents(s);
    return Math.hypot(he.x, he.z);
  };
  const r0 = kind === 'ball' ? DEFAULT_BALL_RADIUS : footprint(defaultShape(kind, '', '', near));
  const obstacles = [
    ...scene.balls.map((b) => ({ x: b.position.x, z: b.position.z, r: b.radius })),
    ...(kind === 'ball' ? [] : scene.shapes.map((s) => ({ x: s.position.x, z: s.position.z, r: footprint(s) }))),
  ];
  const gap = 0.1;
  const step = Math.max(0.25, r0);
  for (let k = 0; k < 400; k++) {
    const radius = step * Math.sqrt(k);
    const a = k * 2.399963; // golden angle
    const x = near.x + radius * Math.cos(a);
    const z = near.z + radius * Math.sin(a);
    if (obstacles.every((o) => Math.hypot(x - o.x, z - o.z) >= r0 + o.r + gap)) return vec3(x, near.y, z);
  }
  return near;
}

/** Remove an object. The last remaining ball cannot be removed. */
export function removeObject(scene: SceneSettings, id: string): SceneSettings {
  if (scene.balls.some((b) => b.id === id)) {
    if (scene.balls.length <= 1) return scene;
    return { ...scene, balls: scene.balls.filter((b) => b.id !== id) };
  }
  return { ...scene, shapes: scene.shapes.filter((s) => s.id !== id) };
}

export type BallPatch = Partial<Omit<BallSpec, 'id'>>;
/** Any shape's editable fields (fields that don't apply to its kind are ignored). */
export type ShapePatch = Partial<{
  name: string; position: Vec3; rotation: Vec3; material: Partial<Material>;
  length: number; width: number; height: number; radius: number;
}>;

export function updateBall(scene: SceneSettings, id: string, patch: BallPatch): SceneSettings {
  const old = scene.balls.find((b) => b.id === id);
  if (!old) return scene;
  const b: BallSpec = {
    ...old,
    ...patch,
    radius: clamp(patch.radius ?? old.radius, LIMITS.ballRadius.min, LIMITS.ballRadius.max),
    mass: clamp(patch.mass ?? old.mass, LIMITS.ballMass.min, LIMITS.ballMass.max),
    restitution: clamp(patch.restitution ?? old.restitution, LIMITS.restitution.min, LIMITS.restitution.max),
  };
  let ball = b;
  // A resting ball keeps touching its surface when only its radius changes.
  if (patch.radius !== undefined && patch.position === undefined && b.radius !== old.radius) {
    const touching = findContacts(old.position, old.radius, buildWorldParams(scene), 1e-6)[0];
    if (touching) ball = { ...b, position: add(old.position, scale(touching.normal, b.radius - old.radius)) };
  }
  return constrainBalls({ ...scene, balls: scene.balls.map((x) => (x.id === id ? ball : x)) });
}

export function updateShape(scene: SceneSettings, id: string, patch: ShapePatch): SceneSettings {
  const shapes = scene.shapes.map((s): ShapeSpec => {
    if (s.id !== id) return s;
    const material = { ...s.material, ...patch.material };
    material.restitution = clamp(material.restitution, LIMITS.restitution.min, LIMITS.restitution.max);
    material.muS = Math.max(0, material.muS);
    material.muK = Math.max(0, material.muK);
    const common = {
      name: patch.name ?? s.name,
      position: patch.position ?? s.position,
      rotation: patch.rotation ?? s.rotation,
      material,
    };
    const size = (v: number | undefined, old: number) => clamp(v ?? old, LIMITS.size.min, LIMITS.size.max);
    if (s.kind === 'cylinder' || s.kind === 'cone') {
      return { ...s, ...common, radius: clamp(patch.radius ?? s.radius, LIMITS.shapeRadius.min, LIMITS.shapeRadius.max), height: size(patch.height, s.height) };
    }
    return { ...s, ...common, length: size(patch.length, s.length), width: size(patch.width, s.width), height: size(patch.height, s.height) };
  });
  return constrainBalls({ ...scene, shapes });
}

export function renameObject(scene: SceneSettings, id: string, name: string): SceneSettings {
  const n = name.trim() || id;
  if (scene.balls.some((b) => b.id === id)) return { ...scene, balls: scene.balls.map((b) => (b.id === id ? { ...b, name: n } : b)) };
  return updateShape(scene, id, { name: n });
}

export function updateFloor(scene: SceneSettings, patch: Partial<Material>): SceneSettings {
  const floor = { ...scene.floor, ...patch };
  return { ...scene, floor: { ...floor, restitution: clamp(floor.restitution, 0, 1) } };
}

/**
 * Keep every ball's start position out of solid objects: pushed out of any
 * shape it overlaps (along the surface normal) and never below the floor.
 */
export function constrainBalls(scene: SceneSettings): SceneSettings {
  const params = buildWorldParams(scene);
  let changed = false;
  const balls = scene.balls.map((b) => {
    let p = b.position;
    for (let iter = 0; iter < 32; iter++) {
      const hits = findContacts(p, b.radius, params, 0);
      if (hits.length === 0) break;
      for (const c of hits) {
        if (c.gap + b.radius < 0) {
          // Centre is inside the shape: lift the ball straight up (it ends up on top),
          // rather than pushing it out through the nearest face, which may be the bottom.
          p = vec3(p.x, p.y - c.gap, p.z);
        } else {
          p = add(p, scale(c.normal, -c.gap));
        }
      }
    }
    if (p === b.position) return b;
    changed = true;
    return { ...b, position: p };
  });
  return changed ? { ...scene, balls } : scene;
}

/** Compile the scene for the integrator. */
export function buildWorldParams(scene: SceneSettings): WorldParams {
  return {
    gravity: scene.gravity,
    balls: scene.balls,
    colliders: scene.shapes.map(compileShape),
    floor: scene.floor,
  };
}
