import { type BodySpec, LIMITS, type RopeSpec, bodyById, inclineAngleDeg, ropeSpan } from '../core';
import { FLOOR_ID, type SceneEditor, WORLD_ID } from '../sim/sceneEditor';
import { type NumberField, type VectorField, h, numberField, selectField, vectorField } from './dom';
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
  let shownId: string | null = null;
  let shownKind: string | null = null;
  let shownFixed: boolean | undefined;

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
  function check(label: string, get: () => boolean, set: (v: boolean) => void, title?: string): HTMLElement {
    const input = h('input', { type: 'checkbox', checked: get(), onchange: () => set(input.checked) });
    syncers.push(() => (input.checked = get()));
    return h('label', { class: 'check', title }, input, h('span', { text: label }));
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

  function bodyUi(id: string): HTMLElement[] {
    const b = () => bodyById(editor.scene, id) as BodySpec;
    const kind = b().kind;
    const S = LIMITS.size;
    const up = (patch: Parameters<SceneEditor['updateBody']>[1]) => editor.updateBody(id, patch);
    const dims: HTMLElement[] = [];
    const get = <K extends string>(k: K) => () => (b() as unknown as Record<K, number>)[k];
    if (kind === 'ball') {
      dims.push(num('Radius', 'm', get('radius'), (v) => up({ radius: v }), { min: LIMITS.ballRadius.min, max: LIMITS.ballRadius.max }));
    } else if (kind === 'cylinder' || kind === 'cone') {
      dims.push(
        num('Radius', 'm', get('radius'), (v) => up({ radius: v }), { min: LIMITS.shapeRadius.min, max: LIMITS.shapeRadius.max, step: 0.05 }),
        num('Height', 'm', get('height'), (v) => up({ height: v }), { min: S.min, max: S.max, step: 0.05 }),
      );
    } else if (kind === 'stand') {
      dims.push(
        num('Height', 'm', get('height'), (v) => up({ height: v }), { min: S.min, max: S.max, step: 0.05 }),
        num('Arm length', 'm', get('armLength'), (v) => up({ armLength: v }), { min: S.min, max: S.max, step: 0.05 }),
      );
    } else {
      dims.push(
        num('Length (x)', 'm', get('length'), (v) => up({ length: v }), { min: S.min, max: S.max, step: 0.1 }),
        num('Width (z)', 'm', get('width'), (v) => up({ width: v }), { min: S.min, max: S.max, step: 0.1 }),
        num('Height (y)', 'm', get('height'), (v) => up({ height: v }), { min: S.min, max: S.max, step: 0.05 }),
      );
      if (kind === 'incline') {
        dims.push(num('Angle θ', '°', () => inclineAngleDeg(get('length')(), get('height')()), (deg) => {
          const t = Math.tan((Math.min(80, Math.max(1, deg)) * Math.PI) / 180);
          up({ height: get('length')() * t });
        }, { min: 1, max: 80, step: 1, title: 'Slope angle; changing it changes the height (length fixed)' }));
      }
    }
    const m = () => b().material;
    return [
      header(id, kind),
      section('Physics',
        check('Fixed in place', () => b().fixed, (v) => up({ fixed: v }), 'A fixed object never moves (like a table bolted to the floor); forces cannot be applied to it.'),
        num('Mass', 'kg', () => b().mass, (v) => up({ mass: v }), { min: LIMITS.mass.min, max: LIMITS.mass.max, step: 0.1 }),
        note(() => (b().fixed ? 'Fixed: it holds other objects but does not move.' : 'Free: gravity, contacts, ropes and applied forces move and spin it.')),
      ),
      section(kind === 'ball' ? 'Initial state (t = 0)' : 'Transform & initial state (t = 0)',
        vec('Position', 'm', () => b().position, (p) => up({ position: p }), kind === 'ball' ? 'Centre of the ball' : 'Centre of the base'),
        kind === 'ball' ? null : vec('Rotation', '°', () => b().rotation, (r) => up({ rotation: r }), 'Euler angles about x, y, z (degrees)'),
        b().fixed ? null : vec('Velocity', 'm/s', () => b().velocity, (v) => up({ velocity: v })),
        b().fixed ? null : vec('Angular velocity', 'rad/s', () => b().angularVelocity, (w) => up({ angularVelocity: w }), 'Spin about the x, y, z axes'),
      ),
      section('Dimensions', ...dims),
      section('Surface',
        num('Static μₛ', '', () => m().muS, (v) => up({ material: { muS: v } }), { min: 0 }),
        num('Kinetic μₖ', '', () => m().muK, (v) => up({ material: { muK: v } }), { min: 0 }),
        num('Bounciness e', '', () => m().restitution, (v) => up({ material: { restitution: v } }), { min: 0, max: 1, step: 0.05 }),
        h('p', { class: 'muted small', text: 'Where two objects touch, their friction coefficients are averaged and their bounciness values multiplied.' }),
      ),
    ];
  }

  function ropeUi(id: string): HTMLElement[] {
    const r = () => editor.scene.ropes.find((x) => x.id === id) as RopeSpec;
    const bodies = editor.scene.bodies.map((b) => ({ value: b.id, label: b.name }));
    const end = (key: 'a' | 'b', title: string) => {
      const other = key === 'a' ? 'b' : 'a';
      const sel = selectField({
        label: 'Object', value: r()[key].body, title: `Object the ${title.toLowerCase()} is tied to`,
        options: bodies,
        onChange: (v) => {
          if (v === r()[other].body) {
            sel.select.value = r()[key].body; // both ends on one object is meaningless
            return;
          }
          editor.updateRope(id, { [key]: { body: v, anchor: r()[key].anchor } });
        },
      });
      syncers.push(() => (sel.select.value = r()[key].body));
      return section(title, sel.row,
        vec('Attachment point', 'm', () => r()[key].anchor, (p) => editor.updateRope(id, { [key]: { body: r()[key].body, anchor: p } }), 'Point on the object, in its own frame (relative to its origin, before rotation)'));
    };
    return [
      header(id, 'rope'),
      end('a', 'End A'),
      end('b', 'End B'),
      section('Rope',
        num('Length', 'm', () => r().length, (v) => editor.updateRope(id, { length: v }), { min: LIMITS.ropeLength.min, max: LIMITS.ropeLength.max, step: 0.05 }),
        note(() => `Distance between the ends at t = 0: ${ropeSpan(editor.scene, r()).toFixed(3)} m${ropeSpan(editor.scene, r()) < r().length - 1e-3 ? ' (slack)' : ''}`),
        h('button', { type: 'button', class: 'wide', text: 'Make taut (length = current distance)', onclick: () => editor.updateRope(id, { length: +ropeSpan(editor.scene, r()).toFixed(4) }) }),
        h('p', { class: 'muted small', text: 'Massless and inextensible: it can go slack, but the ends never get further apart than its length. It can only pull.' }),
      ),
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

  const fixedOf = (id: string | null) => (id ? bodyById(editor.scene, id)?.fixed : undefined);

  function render(): void {
    syncers = [];
    const id = editor.selection;
    shownId = id;
    shownKind = editor.kindOf(id);
    shownFixed = fixedOf(id);
    if (!id) {
      body.replaceChildren(h('div', { class: 'empty' }, icon('object', 28), h('p', { text: 'Nothing selected' }), h('p', { class: 'muted small', text: 'Click an object in the 3D view or in the Scene list. Shift+A adds a new one.' })));
      return;
    }
    const content = id === WORLD_ID ? worldUi() : id === FLOOR_ID ? floorUi() : shownKind === 'rope' ? ropeUi(id) : bodyUi(id);
    body.replaceChildren(...content);
  }

  editor.events.on('selection', render);
  editor.events.on('scene', () => {
    // Re-render if the selected object disappeared or changed what applies to it; otherwise refresh values.
    if (editor.kindOf(shownId) !== shownKind || fixedOf(shownId) !== shownFixed || shownKind === 'rope') render();
    else syncers.forEach((f) => f());
  });
  render();
  return body;
}
