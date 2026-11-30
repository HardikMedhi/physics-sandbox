import * as THREE from 'three';
import { type BallSpec, type ShapeSpec, TABLE_LEG, TABLE_THICKNESS, tableLegs } from '../core';

const DEG = Math.PI / 180;

const SHAPE_COLORS: Record<ShapeSpec['kind'], number> = {
  table: 0xb07a4a,
  box: 0x7f9cc4,
  cylinder: 0x5fb59a,
  cone: 0xe0a04f,
  incline: 0xb48ad6,
};

const BALL_COLORS = [0x2f8fff, 0xff5c5c, 0x34c38f, 0xf7b733, 0xa46cff, 0xff7ab8, 0x3dd6d0, 0xc0c8d2];

/** Colour for a ball from the number in its id ("ball-3" → third colour). */
export function ballColor(id: string): number {
  const n = Number(id.split('-').pop()) || 1;
  return BALL_COLORS[(n - 1) % BALL_COLORS.length];
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** Build meshes in the shape's local frame (origin at the base centre, y up). */
function buildMeshes(s: ShapeSpec, material: THREE.Material, legMaterial: THREE.Material): THREE.Mesh[] {
  switch (s.kind) {
    case 'box': {
      const g = new THREE.BoxGeometry(s.length, s.height, s.width);
      g.translate(0, s.height / 2, 0);
      return [mesh(g, material)];
    }
    case 'cylinder': {
      const g = new THREE.CylinderGeometry(s.radius, s.radius, s.height, 48);
      g.translate(0, s.height / 2, 0);
      return [mesh(g, material)];
    }
    case 'cone': {
      const g = new THREE.ConeGeometry(s.radius, s.height, 48);
      g.translate(0, s.height / 2, 0);
      return [mesh(g, material)];
    }
    case 'incline': {
      // Right-triangle cross-section in x–y, high end at x = −length/2, extruded along z.
      const tri = new THREE.Shape();
      tri.moveTo(-s.length / 2, 0);
      tri.lineTo(s.length / 2, 0);
      tri.lineTo(-s.length / 2, s.height);
      tri.closePath();
      const g = new THREE.ExtrudeGeometry(tri, { depth: s.width, bevelEnabled: false });
      g.translate(0, 0, -s.width / 2);
      return [mesh(g, material)];
    }
    case 'table': {
      const t = TABLE_THICKNESS;
      const top = new THREE.BoxGeometry(s.length, t, s.width);
      top.translate(0, s.height - t / 2, 0);
      const out = [mesh(top, material)];
      const legH = s.height - t;
      for (const leg of tableLegs(s.length, s.width)) {
        const g = new THREE.BoxGeometry(TABLE_LEG, legH, TABLE_LEG);
        g.translate(leg.x, legH / 2, leg.z);
        out.push(mesh(g, legMaterial));
      }
      return out;
    }
  }
}

const geometryKey = (s: ShapeSpec): string =>
  s.kind === 'cylinder' || s.kind === 'cone' ? `${s.kind}|${s.radius}|${s.height}` : `${s.kind}|${s.length}|${s.width}|${s.height}`;

/** A static shape in the scene. The group stays the same object so a gizmo can stay attached. */
export class ShapeObject {
  readonly group = new THREE.Group();
  private readonly material: THREE.MeshStandardMaterial;
  private readonly legMaterial = new THREE.MeshStandardMaterial({ color: 0x6d4a2c, roughness: 0.8 });
  private key = '';

  constructor(spec: ShapeSpec) {
    this.material = new THREE.MeshStandardMaterial({ color: SHAPE_COLORS[spec.kind], roughness: 0.6, metalness: 0.05 });
    this.group.userData.selectId = spec.id;
    this.set(spec);
  }

  /** Apply position/rotation, and rebuild the meshes if the size changed. */
  set(spec: ShapeSpec, keepTransform = false): void {
    if (!keepTransform) {
      this.group.position.set(spec.position.x, spec.position.y, spec.position.z);
      this.group.rotation.set(spec.rotation.x * DEG, spec.rotation.y * DEG, spec.rotation.z * DEG, 'XYZ');
      this.group.scale.set(1, 1, 1);
    }
    const key = geometryKey(spec);
    if (key === this.key) return;
    this.key = key;
    for (const c of [...this.group.children]) {
      this.group.remove(c);
      (c as THREE.Mesh).geometry.dispose();
    }
    for (const m of buildMeshes(spec, this.material, this.legMaterial)) this.group.add(m);
  }

  dispose(): void {
    for (const c of this.group.children) (c as THREE.Mesh).geometry.dispose();
    this.material.dispose();
    this.legMaterial.dispose();
  }
}

/** A ball: a shared unit sphere scaled to the radius. */
export class BallObject {
  private static geometry = new THREE.SphereGeometry(1, 32, 16);
  readonly mesh: THREE.Mesh;

  constructor(spec: BallSpec) {
    this.mesh = new THREE.Mesh(
      BallObject.geometry,
      new THREE.MeshStandardMaterial({ color: ballColor(spec.id), roughness: 0.35, metalness: 0.1 }),
    );
    this.mesh.castShadow = true;
    this.mesh.userData.selectId = spec.id;
    this.setRadius(spec.radius);
  }

  setRadius(r: number): void {
    this.mesh.scale.setScalar(r);
  }

  dispose(): void {
    (this.mesh.material as THREE.Material).dispose();
  }
}
