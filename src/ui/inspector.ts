import { type BallSpec, LIMITS, type ShapeSpec, inclineAngleDeg } from '../core';
import { FLOOR_ID, type SceneEditor, WORLD_ID } from '../sim/sceneEditor';
import { type NumberField, type VectorField, h, numberField, vectorField } from './dom';
import { KIND_ICON, icon } from './icons';

const GRAVITY_PRESETS: [string, number][] = [['Earth', 9.81], ['Moon', 1.62], ['Mars', 3.71], ['Jupiter', 24.79], ['Zero-g', 0]];

/** Collapsible sub-panel, like Blender's properties sections. */
const section = (title: string, ...children: (HTMLElement | null)[]) =>
  h('details', { class: 'subpanel', open: true }, h('summary', { text: title }), ...children.filter((c): c is HTMLElement => !!c));

/**
 * Properties of the selected object (Blender's properties editor, Object tab).
 * Fields write straight into the scene; the simulation re-runs from t = 0.
 */
export function createInspector(editor: SceneEditor): HTMLElement {
  const body = h('div', { class: 'inspector' });
  let syncers: (() => void)[] = [];
  let shownId: string | null | undefined;
  let shownKind: string | null = null;

  const keep = (f: NumberField, get: () => number) => () => {
    if (document.activeElement !== f.input) f.value = +get().toFixed(6);
  };
  function num(label: string, unit: string, get: () => number, set: (v: number) => void, o: { min?: number; max?: number; step?: number; title?: string } = {}) {
    const f = numberField({ label, unit, value: +get().toFixed(6), min: o.min, max: o.max, step: o.step ?? 0.01, title: o.title, onChange: set });
    syncers.push(keep(f, get));
    return f.row;
  }
  function vec(label: string, unit: string, get: () => { x: number; y: number; z: number }, set: (v: { x: number; y: number; z: number }) => void, title?: string) {
    const f: VectorField = vectorField({ label, unit, value: get(), title, onChange: set });
    syncers.push(() => f.set(get()));
    return f.row;
  }
  function note(get: () => string): HTMLElement {
    const p = h('p', { class: 'muted small' });
    const sync = () => (p.textContent = get());
    syncers.push(sync);
    sync();
    return p;
  }

  function header(id: string, kind: string): HTMLElement {
    const name = h('input', { type: 'text', class: 'name-input', value: editor.nameOf(id), 'aria-label': 'Name', spellcheck: false });
    name.addEventListener('change', () => editor.rename(id, name.value));
    syncers.push(() => {
      if (document.activeElement !== name) name.value = editor.nameOf(id);
    });
    return h('div', { class: 'inspector-head' }, h('span', { class: `kind-icon kind-${kind}` }, icon(KIND_ICON[kind] ?? 'object', 16)), name,
      editor.canRemove(id) ? h('button', { type: 'button', class: 'icon-btn ghost', title: 'Delete (Delete)', 'aria-label': 'Delete', onclick: () => editor.remove(id) }, icon('trash', 14)) : null);
  }

  function ballUi(id: string): HTMLElement[] {
    const b = () => editor.scene.balls.find((x) => x.id === id) as BallSpec;
    return [
      header(id, 'ball'),
      section('Initial state (t = 0)',
        vec('Position', 'm', () => b().position, (p) => editor.updateBall(id, { position: p }), 'Centre of the ball at t = 0'),
        vec('Velocity', 'm/s', () => b().velocity, (v) => editor.updateBall(id, { velocity: v })),
      ),
      section('Physical',
        num('Mass', 'kg', () => b().mass, (v) => editor.updateBall(id, { mass: v }), { min: LIMITS.ballMass.min, max: LIMITS.ballMass.max, step: 0.1 }),
        num('Radius', 'm', () => b().radius, (v) => editor.updateBall(id, { radius: v }), { min: LIMITS.ballRadius.min, max: LIMITS.ballRadius.max, step: 0.01 }),
        num('Bounciness e', '', () => b().restitution, (v) => editor.updateBall(id, { restitution: v }), {
          min: 0, max: 1, step: 0.05, title: 'Coefficient of restitution: 0 = no bounce, 1 = perfectly elastic. Against a surface: e_ball × e_surface.',
        }),
      ),
    ];
  }

  function shapeUi(id: string): HTMLElement[] {
    const s = () => editor.scene.shapes.find((x) => x.id === id) as ShapeSpec;
    const kind = s().kind;
    const S = LIMITS.size;
    const dims: HTMLElement[] = [];
    if (kind === 'cylinder' || kind === 'cone') {
      const r = () => (s() as { radius: number }).radius;
      dims.push(
        num('Radius', 'm', r, (v) => editor.updateShape(id, { radius: v }), { min: LIMITS.shapeRadius.min, max: LIMITS.shapeRadius.max, step: 0.05 }),
        num('Height', 'm', () => s().height, (v) => editor.updateShape(id, { height: v }), { min: S.min, max: S.max, step: 0.05 }),
      );
    } else {
      const L = () => (s() as { length: number }).length;
      const W = () => (s() as { width: number }).width;
      dims.push(
        num('Length (x)', 'm', L, (v) => editor.updateShape(id, { length: v }), { min: S.min, max: S.max, step: 0.1 }),
        num('Width (z)', 'm', W, (v) => editor.updateShape(id, { width: v }), { min: S.min, max: S.max, step: 0.1 }),
        num('Height (y)', 'm', () => s().height, (v) => editor.updateShape(id, { height: v }), { min: S.min, max: S.max, step: 0.05 }),
      );
      if (kind === 'incline') {
        dims.push(num('Angle θ', '°', () => inclineAngleDeg(L(), s().height), (deg) => {
          const t = Math.tan((Math.min(80, Math.max(1, deg)) * Math.PI) / 180);
          editor.updateShape(id, { height: L() * t });
        }, { min: 1, max: 80, step: 1, title: 'Slope angle; changing it changes the height (length fixed)' }));
      }
    }
    const m = () => s().material;
    return [
      header(id, kind),
      section('Transform',
        vec('Position', 'm', () => s().position, (p) => editor.updateShape(id, { position: p }), 'Centre of the base'),
        vec('Rotation', '°', () => s().rotation, (r) => editor.updateShape(id, { rotation: r }), 'Euler angles about x, y, z (degrees)'),
      ),
      section('Dimensions', ...dims),
      section('Surface',
        num('Static μₛ', '', () => m().muS, (v) => editor.updateShape(id, { material: { muS: v } }), { min: 0 }),
        num('Kinetic μₖ', '', () => m().muK, (v) => editor.updateShape(id, { material: { muK: v } }), { min: 0 }),
        num('Bounciness e', '', () => m().restitution, (v) => editor.updateShape(id, { material: { restitution: v } }), { min: 0, max: 1, step: 0.05 }),
        note(() => 'A ball bounces off this surface with e = e_ball × e_surface.'),
      ),
      h('p', { class: 'muted small', text: 'Shapes are fixed in place for now; balls interact with them.' }),
    ];
  }

  function floorUi(): HTMLElement[] {
    const m = () => editor.scene.floor;
    return [
      h('div', { class: 'inspector-head' }, h('span', { class: 'kind-icon kind-floor' }, icon('floor', 16)), h('span', { class: 'name-static', text: 'Floor' })),
      section('Surface',
        num('Static μₛ', '', () => m().muS, (v) => editor.updateFloor({ muS: v }), { min: 0 }),
        num('Kinetic μₖ', '', () => m().muK, (v) => editor.updateFloor({ muK: v }), { min: 0 }),
        num('Bounciness e', '', () => m().restitution, (v) => editor.updateFloor({ restitution: v }), { min: 0, max: 1, step: 0.05 }),
      ),
      h('p', { class: 'muted small', text: 'The floor is the plane y = 0 and extends forever.' }),
    ];
  }

  function worldUi(): HTMLElement[] {
    return [
      h('div', { class: 'inspector-head' }, h('span', { class: 'kind-icon kind-world' }, icon('world', 16)), h('span', { class: 'name-static', text: 'World' })),
      section('Gravity',
        num('g', 'm/s²', () => editor.scene.gravity, (v) => editor.setGravity(v), { min: 0, step: 0.01, title: 'Acceleration due to gravity, pointing along −y' }),
        h('div', { class: 'chip-row' }, ...GRAVITY_PRESETS.map(([label, g]) => h('button', { type: 'button', class: 'chip', text: label, title: `${g} m/s²`, onclick: () => editor.setGravity(g) }))),
      ),
    ];
  }

  function render(): void {
    syncers = [];
    const id = editor.selection;
    shownId = id;
    shownKind = editor.kindOf(id);
    if (!id) {
      body.replaceChildren(h('div', { class: 'empty' }, icon('object', 28), h('p', { text: 'Nothing selected' }), h('p', { class: 'muted small', text: 'Click an object in the 3D view or in the Scene list. Shift+A adds a new one.' })));
      return;
    }
    const content = id === WORLD_ID ? worldUi() : id === FLOOR_ID ? floorUi() : shownKind === 'ball' ? ballUi(id) : shapeUi(id);
    body.replaceChildren(...content);
  }

  editor.events.on('selection', render);
  editor.events.on('scene', () => {
    // Re-render if the selected object disappeared; otherwise just refresh values.
    if (editor.kindOf(shownId ?? null) !== shownKind) render();
    else syncers.forEach((f) => f());
  });
  render();
  return body;
}
