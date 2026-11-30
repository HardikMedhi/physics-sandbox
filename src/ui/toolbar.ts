import type { TransformMode } from '../render/selection';
import type { Viewport } from '../render/viewport';
import { h } from './dom';
import { type IconName, icon } from './icons';

const TOOLS: { mode: TransformMode; icon: IconName; label: string; key: string }[] = [
  { mode: 'translate', icon: 'move', label: 'Move', key: 'G' },
  { mode: 'rotate', icon: 'rotate', label: 'Rotate', key: 'R' },
  { mode: 'scale', icon: 'scale', label: 'Scale', key: 'T' },
];

/** Vertical tool strip on the left of the 3D view (Blender's T-panel). */
export function createToolbar(container: HTMLElement, viewport: Viewport): { sync: () => void } {
  const sel = viewport.selection;
  const rig = viewport.rig;
  const toolButtons = TOOLS.map((t) =>
    h('button', {
      type: 'button',
      class: 'tool',
      title: `${t.label} (${t.key})`,
      'aria-label': t.label,
      onclick: () => {
        sel.setMode(t.mode);
        sync();
      },
    }, icon(t.icon, 18)),
  );
  const frame = h('button', { type: 'button', class: 'tool', title: 'Frame selection (.)', 'aria-label': 'Frame selection', onclick: () => viewport.frameSelected() }, icon('frame', 18));
  const follow = h('button', { type: 'button', class: 'tool', title: 'Follow ball (F)', 'aria-label': 'Follow ball', onclick: () => rig.setFollow(!rig.follow) }, icon('follow', 18));

  function sync(): void {
    const modes = sel.availableModes;
    toolButtons.forEach((b, i) => {
      const m = TOOLS[i].mode;
      b.disabled = !modes.includes(m);
      b.setAttribute('aria-pressed', String(modes.includes(m) && sel.mode === m));
    });
    follow.setAttribute('aria-pressed', String(rig.follow));
  }

  container.append(h('div', { class: 'toolbar overlay', role: 'toolbar', 'aria-label': 'Tools' }, ...toolButtons, h('div', { class: 'tool-sep' }), frame, follow));
  sync();
  return { sync };
}
