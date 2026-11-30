import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCENE, MAX_COUNT, addObject, bodyById, compileShape, countOf, findFreeSpot, halfExtents, removeObject, ropeSpan, standHook, updateBody, updateRope, vec3,
} from '../../src/core';

const ballPos = (s: typeof DEFAULT_SCENE) => bodyById(s, 'ball-1')!.position;

describe('scene editing', () => {
  it('moving the table does NOT carry the ball', () => {
    const s = updateBody(DEFAULT_SCENE, 'table-1', { position: vec3(5, 0, 0) });
    expect(ballPos(s)).toEqual(ballPos(DEFAULT_SCENE));
  });

  it('a ball placed inside another body is lifted out of it', () => {
    const s0 = addObject(DEFAULT_SCENE, 'box', vec3(3, 0, 0))!.scene; // 0.4 m cube at x = 3
    const s = updateBody(s0, 'ball-1', { position: vec3(3, 0.2, 0) });
    const c = compileShape(bodyById(s, 'box-1')!);
    expect(c.sdf(ballPos(s))).toBeGreaterThanOrEqual(0.05 - 1e-9);
  });

  it('never places a body below the floor', () => {
    const s = updateBody(DEFAULT_SCENE, 'ball-1', { position: vec3(4, -1, 0) });
    expect(ballPos(s).y).toBeCloseTo(0.05, 12);
  });

  it('can make any body free or fixed', () => {
    const s = updateBody(DEFAULT_SCENE, 'table-1', { fixed: false });
    expect(bodyById(s, 'table-1')!.fixed).toBe(false);
  });
});

describe('adding and removing objects', () => {
  it('adds objects with unique ids up to the per-kind limit', () => {
    let s = DEFAULT_SCENE;
    for (let i = 0; i < MAX_COUNT.cone + 2; i++) {
      const r = addObject(s, 'cone', findFreeSpot(s, 'cone', vec3()));
      if (r) s = r.scene;
    }
    expect(countOf(s, 'cone')).toBe(MAX_COUNT.cone);
    expect(new Set(s.bodies.map((b) => b.id)).size).toBe(s.bodies.length);
  });

  it('new shapes are placed where they do not overlap', () => {
    let s = DEFAULT_SCENE;
    for (let i = 0; i < 4; i++) s = addObject(s, 'box', findFreeSpot(s, 'box', vec3()))!.scene;
    const fp = s.bodies.filter((b) => b.kind !== 'ball').map((b) => ({ p: b.position, r: Math.hypot(halfExtents(b).x, halfExtents(b).z) }));
    for (let i = 0; i < fp.length; i++)
      for (let j = i + 1; j < fp.length; j++) expect(Math.hypot(fp[i].p.x - fp[j].p.x, fp[i].p.z - fp[j].p.z)).toBeGreaterThanOrEqual(fp[i].r + fp[j].r);
  });

  it('keeps at least one body', () => {
    const s = removeObject(DEFAULT_SCENE, 'table-1');
    expect(removeObject(s, 'ball-1').bodies.length).toBe(1);
  });
});

describe('ropes', () => {
  it('a new rope runs from a stand hook to the ball, as long as their current distance', () => {
    let s = addObject(DEFAULT_SCENE, 'stand', vec3(2, 0, 0))!.scene;
    const r = addObject(s, 'rope', vec3(), 'ball-1')!;
    s = r.scene;
    const rope = s.ropes[0];
    expect(rope.a.body).toBe('stand-1');
    expect(rope.a.anchor).toEqual(standHook(1.2, 0.45));
    expect(rope.b.body).toBe('ball-1');
    expect(rope.length).toBeCloseTo(ropeSpan(s, rope), 3);
  });

  it('changing an end resets its anchor; removing a body removes its ropes', () => {
    let s = addObject(DEFAULT_SCENE, 'stand', vec3(2, 0, 0))!.scene;
    s = addObject(s, 'rope', vec3(), 'ball-1')!.scene;
    s = updateRope(s, 'rope-1', { b: { body: 'table-1', anchor: vec3(9, 9, 9) } });
    expect(s.ropes[0].b).toEqual({ body: 'table-1', anchor: vec3(0, 0.8, 0) });
    expect(removeObject(s, 'table-1').ropes).toEqual([]);
  });

  it('needs at least two bodies', () => {
    const s = removeObject(DEFAULT_SCENE, 'table-1');
    expect(addObject(s, 'rope', vec3())).toBeNull();
  });
});
