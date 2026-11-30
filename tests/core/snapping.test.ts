import { describe, expect, it } from 'vitest';
import { dragFactor, snapForceToAxis, snapIncrement, snapTo } from '../../src/sim/snapping';

describe('snapping helpers', () => {
  it('rounds to increments without float noise', () => {
    expect(snapTo(0.34, 0.1)).toBe(0.3);
    expect(snapTo(0.36, 0.1)).toBe(0.4);
    expect(snapTo(-0.04, 0.1)).toBe(0); // not −0
    expect(snapTo(52, 15)).toBe(45);
    expect(snapTo(1.237, 0.05)).toBe(1.25);
  });

  it('Shift gives finer increments and slower drags', () => {
    expect(snapIncrement('move', { snap: true, precise: false })).toBe(0.1);
    expect(snapIncrement('move', { snap: true, precise: true })).toBe(0.01);
    expect(snapIncrement('rotate', { snap: true, precise: true })).toBe(5);
    expect(dragFactor(0.6, { snap: false, precise: true })).toBeCloseTo(0.06, 12);
  });

  it('snaps a force to its nearest axis and rounds the magnitude', () => {
    expect(snapForceToAxis({ x: 2.9, y: 0.4, z: -0.3 }, 0.5)).toEqual({ x: 3, y: 0, z: 0 });
    expect(snapForceToAxis({ x: 0.2, y: -1.3, z: 0.5 }, 0.5)).toEqual({ x: 0, y: -1.5, z: 0 });
    expect(snapForceToAxis({ x: 0.1, y: 0.2, z: -4.04 }, 0.1)).toEqual({ x: 0, y: 0, z: -4 });
  });
});
