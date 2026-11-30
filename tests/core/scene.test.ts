import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCENE, MAX_COUNT, World, addObject, buildWorldParams, countOf, removeObject, updateBall, updateShape, vec3,
} from '../../src/core';

const ball = (s: typeof DEFAULT_SCENE, id = 'ball-1') => s.balls.find((b) => b.id === id)!;

describe('scene editing', () => {
  it('moving the table does NOT carry the ball (it is a separate object)', () => {
    const before = ball(DEFAULT_SCENE).position;
    const s = updateShape(DEFAULT_SCENE, 'table-1', { position: vec3(5, 0, 0) });
    expect(ball(s).position).toEqual(before);
  });

  it('moving a shape into a ball pushes the ball out of it', () => {
    const s = addObject({ ...DEFAULT_SCENE, shapes: [] }, 'box', vec3(3, 0, 0))!.scene; // 0.5 m cube at x = 3
    const moved = updateBall(s, 'ball-1', { position: vec3(3, 0.2, 0) }); // inside the cube
    const p = ball(moved).position;
    const params = buildWorldParams(moved);
    expect(params.colliders[0].sdf(p)).toBeGreaterThanOrEqual(0.05 - 1e-9);
  });

  it('never places a ball below the floor', () => {
    const s = updateBall({ ...DEFAULT_SCENE, shapes: [] }, 'ball-1', { position: vec3(0, -1, 0) });
    expect(ball(s).position.y).toBeCloseTo(0.05, 12);
  });

  it('changing the radius keeps a resting ball on its surface', () => {
    const s = updateBall(DEFAULT_SCENE, 'ball-1', { radius: 0.2 });
    expect(ball(s).position.y).toBeCloseTo(0.8 + 0.2, 9);
  });

  it('passes the initial velocity to the world', () => {
    const s = updateBall(DEFAULT_SCENE, 'ball-1', { velocity: vec3(1, 0, 0) });
    expect(new World(buildWorldParams(s), [], 0.01).samples()[0].vel.x).toBe(1);
  });
});

describe('adding and removing objects', () => {
  it('adds objects with unique ids and names, up to the per-kind limit', () => {
    let s = DEFAULT_SCENE;
    const ids: string[] = [];
    for (let i = 0; i < MAX_COUNT.cone + 2; i++) {
      const r = addObject(s, 'cone', vec3(i, 0, 3));
      if (!r) break;
      s = r.scene;
      ids.push(r.id);
    }
    expect(countOf(s, 'cone')).toBe(MAX_COUNT.cone);
    expect(new Set(ids).size).toBe(ids.length);
    expect(addObject(s, 'cone', vec3())).toBeNull();
  });

  it('reuses freed numbers and refuses to remove the last ball', () => {
    let s = addObject(DEFAULT_SCENE, 'ball', vec3(2, 0, 2))!.scene;
    s = removeObject(s, 'ball-1');
    expect(s.balls.map((b) => b.id)).toEqual(['ball-2']);
    expect(removeObject(s, 'ball-2').balls.length).toBe(1);
    expect(addObject(s, 'ball', vec3(4, 0, 4))!.id).toBe('ball-1');
  });

  it('clamps dimensions to the limits', () => {
    const s = updateShape(DEFAULT_SCENE, 'table-1', { length: 1000, height: 0 });
    const t = s.shapes[0];
    expect(t.kind === 'table' && t.length).toBe(20);
    expect(t.kind === 'table' && t.height).toBe(0.05);
  });
});

describe('placement', () => {
  it('finds a spot for a new shape that does not overlap existing ones', async () => {
    const { findFreeSpot, halfExtents } = await import('../../src/core');
    let s = DEFAULT_SCENE;
    for (let i = 0; i < 4; i++) {
      const at = findFreeSpot(s, 'box', vec3(0, 0, 0));
      s = addObject(s, 'box', at)!.scene;
    }
    const fp = s.shapes.map((sh) => ({ p: sh.position, r: Math.hypot(halfExtents(sh).x, halfExtents(sh).z) }));
    for (let i = 0; i < fp.length; i++)
      for (let j = i + 1; j < fp.length; j++)
        expect(Math.hypot(fp[i].p.x - fp[j].p.x, fp[i].p.z - fp[j].p.z)).toBeGreaterThanOrEqual(fp[i].r + fp[j].r);
  });
});
