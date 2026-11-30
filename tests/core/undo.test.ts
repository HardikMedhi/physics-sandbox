import { describe, expect, it } from 'vitest';
import { DEFAULT_SCENE, buildWorldParams, vec3 } from '../../src/core';
import { SimulationController } from '../../src/sim/controller';
import { SceneEditor, UNDO_LIMIT } from '../../src/sim/sceneEditor';

function setup() {
  const sim = new SimulationController(buildWorldParams(DEFAULT_SCENE), 0.01, 10);
  return { sim, editor: new SceneEditor(sim, DEFAULT_SCENE) };
}

describe('undo / redo', () => {
  it('undoes and redoes adding an object', () => {
    const { editor } = setup();
    editor.add('box', vec3(3, 0, 0));
    expect(editor.scene.bodies.length).toBe(3);
    editor.undo();
    expect(editor.scene.bodies.length).toBe(2);
    expect(editor.canRedo).toBe(true);
    editor.redo();
    expect(editor.scene.bodies.length).toBe(3);
  });

  it('a gizmo drag with many updates is one undo step', () => {
    const { editor } = setup();
    editor.beginDirectEdit();
    for (let i = 1; i <= 20; i++) editor.updateBody('table-1', { position: vec3(i * 0.1, 0, 0) });
    editor.endDirectEdit();
    expect(editor.scene.bodies[0].position.x).toBeCloseTo(2, 12);
    editor.undo();
    expect(editor.scene.bodies[0].position.x).toBe(0);
    expect(editor.canUndo).toBe(false);
  });

  it('undoes applying a force, and a new edit clears the redo list', () => {
    const { sim, editor } = setup();
    editor.applyForce({ bodyId: 'ball-1', magnitude: 3, azimuthDeg: 0, elevationDeg: 0, duration: 1 });
    expect(sim.schedule.length).toBe(1);
    editor.undo();
    expect(sim.schedule.length).toBe(0);
    editor.setGravity(1.62);
    expect(editor.canRedo).toBe(false);
  });

  it(`keeps at most ${UNDO_LIMIT} steps`, () => {
    const { editor } = setup();
    for (let i = 0; i < UNDO_LIMIT + 10; i++) editor.setGravity(1 + i);
    let n = 0;
    while (editor.canUndo) {
      editor.undo();
      n++;
    }
    expect(n).toBe(UNDO_LIMIT);
  });

  it('undoing a deletion brings the object back and keeps the selection valid', () => {
    const { editor } = setup();
    editor.select('table-1');
    editor.deleteSelected();
    expect(editor.selection).toBeNull();
    editor.undo();
    expect(editor.scene.bodies.map((s) => s.id)).toEqual(['table-1', 'ball-1']);
  });
});
