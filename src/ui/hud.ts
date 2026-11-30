import type { SimulationController } from '../sim/controller';
import { fmt, h } from './dom';

/** Small live readout for the focused body in the corner of the 3D view. */
export function createHud(container: HTMLElement, sim: SimulationController, focus: () => string | null, nameOf: (id: string) => string): () => void {
  const el = h('div', { class: 'hud overlay', 'aria-live': 'off' });
  container.append(el);
  return () => {
    const id = focus();
    const s = id ? sim.currentSample(id) : null;
    const f = id ? sim.currentForces(id) : null;
    if (!id || !s || !f) {
      el.textContent = `t   ${fmt(sim.time, 3)} s\nNo movable object`;
      return;
    }
    const where = f.supportId ? `on ${nameOf(f.supportId)} · ${f.frictionKind} friction` : 'not touching anything';
    const T = Math.hypot(f.tension.x, f.tension.y, f.tension.z);
    el.textContent =
      `${nameOf(id)}\n` +
      `t   ${fmt(s.t, 3)} s\n` +
      `|v| ${fmt(Math.hypot(s.vel.x, s.vel.y, s.vel.z))} m/s   |ω| ${fmt(Math.hypot(s.angVel.x, s.angVel.y, s.angVel.z), 2)} rad/s\n` +
      `|a| ${fmt(Math.hypot(s.acc.x, s.acc.y, s.acc.z))} m/s²\n` +
      `KE  ${fmt(s.ke + s.kr)} J  PE ${fmt(s.pe)} J\n` +
      (T > 1e-6 ? `rope tension ${fmt(T)} N\n` : '') +
      where;
  };
}
