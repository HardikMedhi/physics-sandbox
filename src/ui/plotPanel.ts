import { QUANTITIES, type Quantity } from '../core';
import type { SimulationController } from '../sim/controller';
import { h, panel } from './dom';
import { type IconName, icon } from './icons';
import { PlotChart } from './plotChart';

const INLINE_HEIGHT = 170;
const QUANTITY_ICON: Record<Quantity, IconName> = {
  distance: 'chart', displacement: 'move', velocity: 'force', acceleration: 'force', angularVelocity: 'rotate', energy: 'chart',
};

/** URL of the pop-out plot page (works for the dev server and relative builds). */
const plotWindowUrl = (q: Quantity, ball: string) => new URL(`plot.html?q=${q}&ball=${encodeURIComponent(ball)}`, location.href).toString();

export interface PlotFocus {
  id: () => string | null;
  name: () => string;
}

/**
 * Plot toggles (Plots tab) and chart cards (plot dock under the 3D view).
 * Charts show the focused ball; each card can pop out into its own window.
 */
export function createPlotPanel(sim: SimulationController, plotArea: HTMLElement, focus: PlotFocus) {
  const charts = new Map<Quantity, { card: HTMLElement; chart: PlotChart; title: HTMLElement }>();
  const buttons = new Map<Quantity, HTMLButtonElement>();
  const title = (q: Quantity) => `${QUANTITIES[q].label} · ${focus.id() ? focus.name() : 'no movable object'}`;

  function open(q: Quantity): void {
    const body = h('div', { class: 'plot-body' });
    const heading = h('h3', { text: title(q) });
    const card = h(
      'article',
      { class: 'plot-card' },
      h('header', {}, heading,
        h('span', { class: 'plot-actions' },
          h('button', { type: 'button', class: 'icon-btn ghost', title: 'Open in a separate window', 'aria-label': 'Pop out', onclick: () => popOut(q) }, icon('popout', 13)),
          h('button', { type: 'button', class: 'icon-btn ghost', title: 'Close plot', 'aria-label': 'Close', onclick: () => close(q) }, icon('close', 13)),
        ),
      ),
      body,
    );
    plotArea.append(card);
    const chart = new PlotChart(sim, q, body, () => INLINE_HEIGHT, () => {
      const id = focus.id();
      return id ? sim.historyOf(id) : null;
    });
    charts.set(q, { card, chart, title: heading });
    buttons.get(q)?.setAttribute('aria-pressed', 'true');
  }

  function close(q: Quantity): void {
    const c = charts.get(q);
    if (!c) return;
    c.chart.destroy();
    c.card.remove();
    charts.delete(q);
    buttons.get(q)?.setAttribute('aria-pressed', 'false');
  }

  function popOut(q: Quantity): void {
    const id = focus.id();
    if (!id) return;
    const w = window.open(plotWindowUrl(q, id), `physics-plot-${q}-${id}`, 'popup,width=760,height=480');
    if (w) close(q); // keep the inline plot if the pop-up was blocked
  }

  function update(): void {
    for (const c of charts.values()) c.chart.update();
  }

  /** The focused ball changed (or was renamed): replot and retitle. */
  function refocus(): void {
    for (const [q, c] of charts) {
      c.title.textContent = title(q);
      c.chart.invalidate();
    }
  }

  const toggles = h(
    'div',
    { class: 'toggle-list' },
    ...(Object.keys(QUANTITIES) as Quantity[]).map((q) => {
      const b = h('button', {
        type: 'button',
        class: 'toggle-row',
        'aria-pressed': 'false',
        onclick: () => (charts.has(q) ? close(q) : open(q)),
      }, icon(QUANTITY_ICON[q], 14), h('span', { text: `${QUANTITIES[q].label} vs time` }), h('span', { class: 'muted small', text: QUANTITIES[q].unit }));
      buttons.set(q, b);
      return b;
    }),
  );

  return {
    element: panel(
      'Plots',
      h('p', { class: 'muted small', text: 'Plots show the focused object (the movable object selected last, marked with a dot in the Scene list). Vector plots show x, y, z and the overall value; drag on a plot to zoom, double-click to reset, and pop it out into its own window.' }),
      toggles,
    ),
    update,
    refocus,
  };
}
