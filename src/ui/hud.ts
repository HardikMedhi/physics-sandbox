import type { SimulationController } from '../sim/controller';
import { fmt, h } from './dom';

/** Small live readout for the focused ball in the corner of the 3D view. */
export function createHud(container: HTMLElement, sim: SimulationController, focus: () => string, nameOf: (id: string) => string): () => void {
  const el = h('div', { class: 'hud overlay', 'aria-live': 'off' });
  container.append(el);
  return () => {
    const id = focus();
    const s = sim.currentSample(id);
    const f = sim.currentForces(id);
    if (!s || !f) return;
    const where = f.supportId ? `on ${nameOf(f.supportId)} · ${f.frictionKind} friction` : 'in the air';
    el.textContent =
      `${nameOf(id)}\n` +
      `t   ${fmt(s.t, 3)} s\n` +
      `|v| ${fmt(Math.hypot(s.vel.x, s.vel.y, s.vel.z))} m/s\n` +
      `|a| ${fmt(Math.hypot(s.acc.x, s.acc.y, s.acc.z))} m/s²\n` +
      `KE  ${fmt(s.ke)} J  PE ${fmt(s.pe)} J\n` +
      where;
  };
}
