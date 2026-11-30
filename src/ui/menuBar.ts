import { h } from './dom';
import { type IconName, icon } from './icons';

export interface MenuItem {
  label: string;
  icon?: IconName;
  shortcut?: string;
  /** extra text on the right, e.g. "2 / 6" */
  hint?: string;
  disabled?: boolean;
  checked?: boolean;
  action?: () => void;
}
export type MenuEntry = MenuItem | 'separator' | { heading: string };

export interface MenuDef {
  label: string;
  /** Built each time the menu opens, so items can reflect current state. */
  items: () => MenuEntry[];
}

export interface MenuBar {
  readonly element: HTMLElement;
  /** Open a menu by label (e.g. for the Shift+A shortcut). */
  open(label: string): void;
  close(): void;
}

/** Desktop-style menu bar: click a title to open; while open, hovering switches menus. */
export function createMenuBar(brand: HTMLElement, menus: MenuDef[], right: HTMLElement[]): MenuBar {
  let openIndex = -1;
  const titles: HTMLButtonElement[] = [];
  const dropdown = h('div', { class: 'menu-dropdown', role: 'menu', hidden: true });

  function renderItems(def: MenuDef): void {
    dropdown.replaceChildren(
      ...def.items().map((e) => {
        if (e === 'separator') return h('div', { class: 'menu-sep', role: 'separator' });
        if ('heading' in e) return h('div', { class: 'menu-heading', text: e.heading });
        const btn = h(
          'button',
          {
            type: 'button',
            class: 'menu-item',
            role: e.checked === undefined ? 'menuitem' : 'menuitemcheckbox',
            'aria-checked': e.checked === undefined ? undefined : String(e.checked),
            disabled: e.disabled,
            onclick: () => {
              close();
              e.action?.();
            },
          },
          h('span', { class: 'menu-check' }, e.checked ? '✓' : ''),
          e.icon ? icon(e.icon, 15) : h('span', { class: 'icon' }),
          h('span', { class: 'menu-label', text: e.label }),
          h('span', { class: 'menu-hint', text: e.hint ?? '' }),
          h('kbd', { text: e.shortcut ?? '' }),
        );
        return btn;
      }),
    );
  }

  function openAt(i: number): void {
    openIndex = i;
    titles.forEach((t, k) => t.setAttribute('aria-expanded', String(k === i)));
    renderItems(menus[i]);
    const r = titles[i].getBoundingClientRect();
    const barR = element.getBoundingClientRect();
    dropdown.style.left = `${Math.max(4, Math.min(r.left - barR.left, window.innerWidth - 260))}px`;
    dropdown.hidden = false;
    (dropdown.querySelector('button:not([disabled])') as HTMLButtonElement | null)?.focus({ preventScroll: true });
  }

  function close(): void {
    openIndex = -1;
    dropdown.hidden = true;
    titles.forEach((t) => t.setAttribute('aria-expanded', 'false'));
  }

  menus.forEach((m, i) => {
    const t = h('button', {
      type: 'button',
      class: 'menu-title',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      text: m.label,
      onclick: () => (openIndex === i ? close() : openAt(i)),
      onmouseenter: () => {
        if (openIndex !== -1 && openIndex !== i) openAt(i);
      },
    });
    titles.push(t);
  });

  const element = h('nav', { class: 'menubar', 'aria-label': 'Main menu' }, brand, h('div', { class: 'menu-titles' }, ...titles), h('div', { class: 'menubar-right' }, ...right), dropdown);

  document.addEventListener('pointerdown', (e) => {
    if (openIndex !== -1 && !element.contains(e.target as Node)) close();
  });
  document.addEventListener('keydown', (e) => {
    if (openIndex === -1) return;
    if (e.key === 'Escape') {
      close();
      e.stopPropagation();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const items = [...dropdown.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
      const k = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(k + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      e.preventDefault();
    }
  }, true);

  return {
    element,
    open: (label) => {
      const i = menus.findIndex((m) => m.label === label);
      if (i >= 0) openAt(i);
    },
    close,
  };
}

const SHORTCUTS: [string, string][] = [
  ['Orbit / pan / zoom', 'Left-drag · right-drag or Shift+drag · wheel (touch: 1 finger · 2 fingers · pinch)'],
  ['Select', 'Click an object · Esc deselects'],
  ['Add object', 'Shift+A'],
  ['Move / rotate / scale', 'G / R / T, then drag the gizmo handles'],
  ['Snap while dragging', 'Hold Ctrl (⌘): 0.1 m grid · 15° · 0.05 m sizes · force to nearest axis, 0.5 N'],
  ['Precision while dragging', 'Hold Shift: 10× slower (with Ctrl: finer snapping 0.01 m · 5° · 0.1 N)'],
  ['Undo / redo', 'Ctrl+Z · Ctrl+Shift+Z or Ctrl+Y (last 50 steps)'],
  ['Delete selected', 'Delete'],
  ['Views', '1 front · 3 side · 7 top · 0 perspective (Ctrl = opposite) · 5 ortho'],
  ['Frame selection · follow ball · home', '. (period) · F · Home'],
  ['Fly the camera', 'W A S D, Q / E down / up'],
  ['Force arrow', 'Drag the orange tip; hover any arrow for its values'],
  ['Time', 'Space play/pause · ← → step'],
];

/** Modal dialog listing mouse, touch and keyboard controls. */
export function createHelpDialog(): HTMLDialogElement {
  const dlg = h(
    'dialog',
    { class: 'dialog' },
    h('header', {}, h('h2', { text: 'Controls' }), h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', onclick: () => dlg.close() }, icon('close'))),
    h('table', { class: 'shortcuts' }, ...SHORTCUTS.map(([k, v]) => h('tr', {}, h('th', { text: k }), h('td', { text: v })))),
  );
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close(); // click on the backdrop
  });
  document.body.append(dlg);
  return dlg;
}
