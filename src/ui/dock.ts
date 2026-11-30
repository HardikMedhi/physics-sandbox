import { h } from './dom';
import { type IconName, icon } from './icons';

export interface DockTab {
  id: string;
  label: string;
  icon: IconName;
  content: HTMLElement;
}

/** Right-hand dock: scene outliner on top, tabbed Properties editor below (Blender layout). */
export function createDock(container: HTMLElement, outliner: HTMLElement, tabs: DockTab[]): { show: (id: string) => void } {
  const buttons = tabs.map((t) =>
    h('button', { type: 'button', role: 'tab', class: 'tab', id: `tab-${t.id}`, 'aria-controls': `pane-${t.id}`, title: t.label, onclick: () => show(t.id) }, icon(t.icon, 15), h('span', { text: t.label })),
  );
  const panes = tabs.map((t) => h('div', { role: 'tabpanel', class: 'tab-pane', id: `pane-${t.id}`, 'aria-labelledby': `tab-${t.id}` }, t.content));

  function show(id: string): void {
    tabs.forEach((t, i) => {
      const on = t.id === id;
      buttons[i].setAttribute('aria-selected', String(on));
      panes[i].hidden = !on;
    });
  }

  container.append(
    outliner,
    h('section', { class: 'dock-section properties' },
      h('header', { class: 'dock-header' }, h('h2', { text: 'Properties' })),
      h('div', { class: 'tabs', role: 'tablist' }, ...buttons),
      h('div', { class: 'tab-panes' }, ...panes),
    ),
  );
  show(tabs[0].id);
  return { show };
}
