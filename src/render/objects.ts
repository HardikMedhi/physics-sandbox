import * as THREE from 'three';
import { type BodySpec, type Part, type Quat, type RopeSpec, type Vec3, bodyParts } from '../core';

const DEG = Math.PI / 180;

const KIND_COLORS: Record<BodySpec['kind'], number> = {
  ball: 0x2f8fff,
  table: 0xb07a4a,
  box: 0x7f9cc4,
  cylinder: 0x5fb59a,
  cone: 0xe0a04f,
  incline: 0xb48ad6,
  stand: 0x8a939e,
};
const BALL_COLORS = [0x2f8fff, 0xff5c5c, 0x34c38f, 0xf7b733, 0xa46cff, 0xff7ab8, 0x3dd6d0, 0xc0c8d2];
const TABLE_LEGS = 0x6d4a2c;
const STAND_BASE = 0x3a3f46;

/** Colour for a ball from the number in its id ("ball-3" → third colour). */
export function ballColor(id: string): number {
  const n = Number(id.split('-').pop()) || 1;
  return BALL_COLORS[(n - 1) % BALL_COLORS.length];
}

/** Beach-ball style stripes so that rolling and spinning are visible. */
function stripeTexture(color: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = `#${color.toString(16).padStart(6, '0')}`;
  g.fillRect(0, 0, 128, 64);
  g.fillStyle = '#f4f6f8';
  for (const x of [0, 32, 64, 96]) g.fillRect(x, 0, 8, 64); // meridians
  g.fillRect(0, 29, 128, 6); // equator
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function partGeometry(p: Part): THREE.BufferGeometry {
  const c = p.center;
  let g: THREE.BufferGeometry;
  switch (p.type) {
    case 'sphere': g = new THREE.SphereGeometry(p.radius, 32, 16); break;
    case 'box': g = new THREE.BoxGeometry(2 * p.half.x, 2 * p.half.y, 2 * p.half.z); break;
    case 'cylinder':
      g = new THREE.CylinderGeometry(p.radius, p.radius, 2 * p.halfHeight, 32);
      if (p.axis === 'x') g.rotateZ(Math.PI / 2);
      break;
    case 'cone': g = new THREE.ConeGeometry(p.radius, 2 * p.halfHeight, 48); break;
    case 'wedge': {
      const tri = new THREE.Shape();
      tri.moveTo(-p.length / 2, 0);
      tri.lineTo(p.length / 2, 0);
      tri.lineTo(-p.length / 2, p.height);
      tri.closePath();
      g = new THREE.ExtrudeGeometry(tri, { depth: p.width, bevelEnabled: false });
      g.translate(0, 0, -p.width / 2);
      break;
    }
  }
  g.translate(c.x, c.y, c.z);
  return g;
}

/** Key that changes whenever the body's geometry (not its pose) changes. */
const geometryKey = (s: BodySpec): string => JSON.stringify(bodyParts(s));

/** A body in the scene, built from its parts. The group stays the same object so a gizmo can stay attached. */
export class BodyObject {
  readonly group = new THREE.Group();
  private readonly materials: THREE.MeshStandardMaterial[] = [];
  private key = '';

  constructor(spec: BodySpec) {
    this.group.userData.selectId = spec.id;
    this.set(spec);
  }

  private materialFor(s: BodySpec, partIndex: number): THREE.MeshStandardMaterial {
    let color = KIND_COLORS[s.kind];
    let metal = 0.05;
    if (s.kind === 'table' && partIndex > 0) color = TABLE_LEGS;
    if (s.kind === 'stand') {
      color = partIndex === 0 ? STAND_BASE : 0xb9c1ca;
      metal = 0.6;
    }
    const m = new THREE.MeshStandardMaterial({ color, roughness: s.kind === 'stand' ? 0.35 : 0.55, metalness: metal });
    if (s.kind === 'ball') {
      m.color.set(0xffffff);
      m.map = stripeTexture(ballColor(s.id));
      m.roughness = 0.35;
    }
    this.materials.push(m);
    return m;
  }

  /** Apply the t = 0 pose and rebuild meshes if the geometry changed (skipped entirely while being scaled). */
  set(spec: BodySpec, keepTransform = false): void {
    if (keepTransform) return;
    this.group.position.set(spec.position.x, spec.position.y, spec.position.z);
    this.group.rotation.set(spec.rotation.x * DEG, spec.rotation.y * DEG, spec.rotation.z * DEG, 'XYZ');
    this.group.scale.set(1, 1, 1);
    const key = geometryKey(spec);
    if (key === this.key) return;
    this.key = key;
    this.disposeMeshes();
    bodyParts(spec).forEach((p, i) => {
      const m = new THREE.Mesh(partGeometry(p), this.materialFor(spec, i));
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);
    });
  }

  /** Pose from the simulation (origin + orientation). */
  setPose(origin: Vec3, q: Quat): void {
    this.group.position.set(origin.x, origin.y, origin.z);
    this.group.quaternion.set(q.x, q.y, q.z, q.w);
  }

  /** World position of a point given in the body's local frame. */
  toWorld(local: Vec3, out = new THREE.Vector3()): THREE.Vector3 {
    this.group.updateMatrixWorld();
    return this.group.localToWorld(out.set(local.x, local.y, local.z));
  }

  private disposeMeshes(): void {
    for (const c of [...this.group.children]) {
      this.group.remove(c);
      (c as THREE.Mesh).geometry.dispose();
    }
    for (const m of this.materials.splice(0)) {
      m.map?.dispose();
      m.dispose();
    }
  }

  dispose(): void {
    this.disposeMeshes();
  }
}

const ROPE_RADIUS = 0.006;
const ROPE_SEGMENTS = 24;

/**
 * A rope drawn as a thin tube. When taut it is straight; when slack it sags
 * like a parabola whose arc length matches the rope length (a good
 * approximation of a catenary for small sag).
 */
export class RopeObject {
  readonly mesh: THREE.Mesh;
  private readonly a = new THREE.Vector3(NaN);
  private readonly b = new THREE.Vector3(NaN);
  private length = -1;

  constructor(public spec: RopeSpec) {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color: 0xd9c08c, roughness: 0.9 }));
    this.mesh.castShadow = true;
    this.mesh.userData.selectId = spec.id;
  }

  update(a: THREE.Vector3, b: THREE.Vector3): void {
    const L = this.spec.length;
    if (a.distanceToSquared(this.a) < 1e-12 && b.distanceToSquared(this.b) < 1e-12 && L === this.length) return;
    this.a.copy(a);
    this.b.copy(b);
    this.length = L;
    const d = a.distanceTo(b);
    // parabola arc length ≈ d + 8 s² / (3 d)  ⇒  sag s = √(3 d (L − d) / 8)
    const sag = L > d && d > 1e-6 ? Math.min(L / 2, Math.sqrt((3 * d * (L - d)) / 8)) : 0;
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const control = mid.clone().add(new THREE.Vector3(0, -2 * sag, 0));
    const curve = new THREE.QuadraticBezierCurve3(a.clone(), control, b.clone());
    this.mesh.geometry.dispose();
    this.mesh.geometry = new THREE.TubeGeometry(curve, ROPE_SEGMENTS, ROPE_RADIUS, 6, false);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
