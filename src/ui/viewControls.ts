import type { ViewPreset } from '../render/camera';
import type { Viewport } from '../render/viewport';
import { h } from './dom';
import { icon } from './icons';

/** View buttons (top-right overlay) and the force-arrow colour legend (bottom-left). */
export function createViewControls(container: HTMLElement, viewport: Viewport): { sync: () => void } {
  const rig = viewport.rig;
  const view = (label: string, preset: ViewPreset, key: string) =>
    h('button', { type: 'button', text: label, title: `${label} view (${key})`, onclick: () => rig.setView(preset) });
  const ortho = h('button', { type: 'button', class: 'icon-btn', title: 'Toggle perspective / orthographic (5)', 'aria-label': 'Orthographic', onclick: () => rig.toggleProjection() }, icon('ortho', 15));
  const home = h('button', { type: 'button', text: 'Home', title: 'Reset view (Home)', onclick: () => viewport.frameAll() });

  const sync = () => ortho.setAttribute('aria-pressed', String(rig.isOrthographic));
  sync();

  const legend = h(
    'div',
    { class: 'arrow-legend overlay' },
    ...[
      ['applied', 'Applied'],
      ['gravity', 'Gravity'],
      ['normal', 'Normal'],
      ['friction', 'Friction'],
      ['tension', 'Tension'],
    ].map(([k, label]) => h('span', {}, h('i', { class: `swatch ${k}` }), label)),
  );

  container.append(
    h('div', { class: 'view-nav overlay', role: 'toolbar', 'aria-label': 'Views' }, view('Persp', 'perspective', '0'), view('Front', 'front', '1'), view('Side', 'side', '3'), view('Top', 'top', '7'), ortho, home),
    legend,
  );
  return { sync };
}
