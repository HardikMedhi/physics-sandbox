import { FLOOR_ID, type SceneEditor, WORLD_ID } from '../sim/sceneEditor';
import { h } from './dom';
import { KIND_ICON, icon } from './icons';

/** Scene outliner (like Blender's): every object in the scene; click to select. */
export function createOutliner(editor: SceneEditor, onAdd: () => void): HTMLElement {
  const list = h('ul', { class: 'outliner', role: 'tree', 'aria-label': 'Scene objects' });

  function row(id: string, name: string, kind: string, opts: { focus?: boolean; removable?: boolean } = {}): HTMLElement {
    const selected = editor.selection === id;
    return h(
      'li',
      { role: 'treeitem', 'aria-selected': String(selected), class: selected ? 'selected' : '' },
      h('button', { type: 'button', class: 'outliner-item', onclick: () => editor.select(selected ? null : id) },
        h('span', { class: `kind-icon kind-${kind}` }, icon(KIND_ICON[kind] ?? 'object', 14)),
        h('span', { class: 'outliner-name', text: name }),
        opts.focus ? h('span', { class: 'focus-dot', title: 'Forces, plots and readouts follow this ball' }) : null,
      ),
      opts.removable
        ? h('button', { type: 'button', class: 'icon-btn ghost', title: `Delete ${name}`, 'aria-label': `Delete ${name}`, onclick: () => editor.remove(id) }, icon('trash', 13))
        : null,
    );
  }

  function render(): void {
    const s = editor.scene;
    list.replaceChildren(
      row(WORLD_ID, 'World', 'world'),
      row(FLOOR_ID, 'Floor', 'floor'),
      ...s.balls.map((b) => row(b.id, b.name, 'ball', { focus: b.id === editor.focusBall, removable: editor.canRemove(b.id) })),
      ...s.shapes.map((sh) => row(sh.id, sh.name, sh.kind, { removable: true })),
    );
  }
  editor.events.on('selection', render);
  editor.events.on('scene', render);
  editor.events.on('focus', render);
  render();

  return h(
    'section',
    { class: 'dock-section outliner-section' },
    h('header', { class: 'dock-header' }, h('h2', { text: 'Scene' }),
      h('button', { type: 'button', class: 'icon-btn', title: 'Add object (Shift+A)', 'aria-label': 'Add object', onclick: onAdd }, icon('plus', 15))),
    list,
  );
}
