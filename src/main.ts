import './ui/styles.css';
import './sandboxHost';
import {
  type BodySpec, DEFAULT_SCENE, KIND_LABEL, MAX_COUNT, type ObjectKind, type Vec3,
  bodyById, buildWorldParams, canAdd, countOf, findFreeSpot, vec3,
} from './core';
import { initPhysics } from './physics/engine';
import type { TransformOptions } from './render/selection';
import { Viewport } from './render/viewport';
import { SimulationController } from './sim/controller';
import { SceneEditor } from './sim/sceneEditor';
import { DRAG_SPEEDS, type DragSpeed, type Modifiers, snapIncrement, snapTo } from './sim/snapping';
import type * as THREE from 'three';
import { createDock } from './ui/dock';
import { h } from './ui/dom';
import { createForcePanel } from './ui/forcePanel';
import { createHud } from './ui/hud';
import { KIND_ICON, icon } from './ui/icons';
import { createInspector } from './ui/inspector';
import { type MenuEntry, createHelpDialog, createMenuBar } from './ui/menuBar';
import { createOutliner } from './ui/outliner';
import { createPlotPanel } from './ui/plotPanel';
import { createTimeline } from './ui/timeline';
import { createToolbar } from './ui/toolbar';
import { createViewControls } from './ui/viewControls';

const $ = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from index.html`);
  return el;
};

// ---- model -------------------------------------------------------------------
await initPhysics(); // load the physics engine (WebAssembly) before anything simulates
document.getElementById('loading')?.remove();
const sim = new SimulationController(buildWorldParams(DEFAULT_SCENE), 0.01, 20);
const editor = new SceneEditor(sim, DEFAULT_SCENE);
window.physicsSandbox = { sim, editor }; // read by pop-out plot windows

// ---- 3D view -----------------------------------------------------------------
const viewportEl = $('viewport');
const viewport = new Viewport(viewportEl);
viewport.syncScene(editor.scene);
viewport.setFocus(editor.focusBody);
const toolbar = createToolbar(viewportEl, viewport);
const viewControls = createViewControls(viewportEl, viewport);
viewport.rig.onStateChange = () => {
  viewControls.sync();
  toolbar.sync();
};
const updateHud = createHud(viewportEl, sim, () => editor.focusBody, (id) => editor.nameOf(id));

// ---- selection & direct manipulation -------------------------------------------
/** The sizes of a body that a scale drag along local x / y / z changes. */
function scaledSizes(b: BodySpec, k: { x: number; y: number; z: number }): Parameters<SceneEditor['updateBody']>[1] {
  switch (b.kind) {
    case 'ball': return { radius: b.radius * k.x };
    case 'cylinder':
    case 'cone': return { radius: (b.radius * (k.x + k.z)) / 2, height: b.height * k.y };
    case 'stand': return { armLength: b.armLength * k.x, height: b.height * k.y };
    default: return { length: b.length * k.x, width: b.width * k.z, height: b.height * k.y };
  }
}

/** Ctrl while scaling: snap the resulting real sizes to increments. */
function snapScaleFor(id: string) {
  return (k: THREE.Vector3, m: Modifiers) => {
    const b = bodyById(editor.scene, id);
    if (!b) return;
    const inc = snapIncrement(b.kind === 'ball' ? 'radius' : 'size', m);
    const fit = (size: number, f: number) => Math.max(inc, snapTo(size * f, inc)) / size;
    switch (b.kind) {
      case 'ball': k.setScalar(fit(b.radius, k.x)); break;
      case 'cylinder':
      case 'cone': { const kr = fit(b.radius, (k.x + k.z) / 2); k.set(kr, fit(b.height, k.y), kr); break; }
      case 'stand': k.set(fit(b.armLength, k.x), fit(b.height, k.y), 1); break;
      default: k.set(fit(b.length, k.x), fit(b.height, k.y), fit(b.width, k.z));
    }
  };
}
const BALL_TRANSFORM = (id: string): TransformOptions => ({ modes: ['translate', 'scale'], translateY: true, uniformScale: true, snapScale: snapScaleFor(id) });
const SHAPE_TRANSFORM = (id: string): TransformOptions => ({ modes: ['translate', 'rotate', 'scale'], translateY: true, uniformScale: false, snapScale: snapScaleFor(id) });
const RAD = 180 / Math.PI;

const sel = viewport.selection;
sel.onPick = (id) => editor.select(id);
sel.onTransformStart = () => editor.beginDirectEdit();
sel.onTransformChange = (id, obj, mode) => {
  if (!bodyById(editor.scene, id)) return;
  if (mode === 'translate') {
    editor.updateBody(id, { position: vec3(obj.position.x, obj.position.y, obj.position.z) });
  } else if (mode === 'rotate') {
    const r = obj.rotation;
    editor.updateBody(id, { rotation: vec3(r.x * RAD, r.y * RAD, r.z * RAD) });
  }
  // scaling previews in 3D and is committed on release
};
sel.onTransformEnd = (id, obj, mode) => {
  const b = bodyById(editor.scene, id);
  if (mode === 'scale' && b) editor.updateBody(id, scaledSizes(b, obj.scale));
  editor.endDirectEdit(); // the whole drag is one undo step
};

editor.events.on('scene', (s) => viewport.syncScene(s));
editor.events.on('selection', (id) => {
  const kind = editor.kindOf(id);
  viewport.select(id, !id ? null : kind === 'ball' ? BALL_TRANSFORM(id) : kind && kind !== 'floor' && kind !== 'world' && kind !== 'rope' ? SHAPE_TRANSFORM(id) : null);
  toolbar.sync();
});

// ---- adding objects -----------------------------------------------------------
function addObject(kind: ObjectKind): void {
  if (kind === 'rope') {
    editor.add('rope', vec3());
    return;
  }
  // Near the centre of the view, at the nearest spot not overlapping other objects.
  let at: Vec3 = findFreeSpot(editor.scene, kind, viewport.viewTargetOnFloor());
  if (kind === 'ball') at = viewport.surfacePointBelow(at.x, at.z); // rest on whatever is below
  editor.add(kind, at);
}

const ADD_ORDER: (ObjectKind | 'separator')[] = ['ball', 'separator', 'box', 'cylinder', 'cone', 'separator', 'incline', 'table', 'stand', 'separator', 'rope'];
const addMenuItems = (): MenuEntry[] =>
  ADD_ORDER.map((k) =>
    k === 'separator'
      ? 'separator'
      : {
          label: KIND_LABEL[k],
          icon: KIND_ICON[k],
          hint: k === 'rope' && editor.scene.bodies.length < 2 ? 'needs 2 objects' : `${countOf(editor.scene, k)} / ${MAX_COUNT[k]}`,
          disabled: !canAdd(editor.scene, k),
          action: () => addObject(k),
        },
  );

// ---- panels -------------------------------------------------------------------
let preview: Vec3 | null = null;
let showForces = true;
const focus = { id: () => editor.focusBody, name: () => (editor.focusBody ? editor.nameOf(editor.focusBody) : '') };
const forcePanel = createForcePanel(sim, {
  target: () => (focus.id() ? { id: focus.id()!, name: focus.name() } : null),
  nameOf: (id) => editor.nameOf(id),
  apply: (spec) => editor.applyForce(spec),
  remove: (id) => editor.removeForce(id),
}, (f) => (preview = f));
viewport.onPreviewDrag = (f) => forcePanel.setVector(f);
const plots = createPlotPanel(sim, $('plots'), focus);
editor.events.on('focus', (id) => {
  viewport.setFocus(id ?? null);
  forcePanel.refreshTarget();
  plots.refocus();
});
editor.events.on('scene', () => {
  forcePanel.refreshTarget(); // names may have changed
  plots.refocus();
});

const dock = createDock($('dock'), createOutliner(editor, () => menu.open('Add')), [
  { id: 'object', label: 'Object', icon: 'object', content: createInspector(editor) },
  { id: 'force', label: 'Force', icon: 'force', content: forcePanel.element },
  { id: 'plots', label: 'Plots', icon: 'chart', content: plots.element },
]);
createTimeline($('timeline'), sim, () => editor.resetSimulation());

// ---- menu bar ------------------------------------------------------------------
const help = createHelpDialog();
const docs = (file: string) => () => window.open(`docs/${file}`, '_blank', 'noopener');
const DRAG_SPEED_KEY = 'physics-sandbox:drag-speed';
let dragSpeed: DragSpeed = 'Normal';
try {
  const saved = localStorage.getItem(DRAG_SPEED_KEY);
  if (saved && saved in DRAG_SPEEDS) dragSpeed = saved as DragSpeed;
} catch { /* storage unavailable */ }
const setDragSpeed = (s: DragSpeed) => {
  dragSpeed = s;
  sel.speed = DRAG_SPEEDS[s];
  try { localStorage.setItem(DRAG_SPEED_KEY, s); } catch { /* ignore */ }
};
setDragSpeed(dragSpeed);

const undoBtn = h('button', { type: 'button', class: 'icon-btn ghost', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', onclick: () => editor.undo() }, icon('undo', 16));
const redoBtn = h('button', { type: 'button', class: 'icon-btn ghost', title: 'Redo (Ctrl+Shift+Z)', 'aria-label': 'Redo', onclick: () => editor.redo() }, icon('redo', 16));
const syncUndo = () => {
  undoBtn.disabled = !editor.canUndo;
  redoBtn.disabled = !editor.canRedo;
};
editor.events.on('history', syncUndo);
syncUndo();

const toggleDock = h('button', {
  type: 'button', class: 'icon-btn dock-toggle', title: 'Show / hide panels', 'aria-label': 'Panels',
  onclick: () => document.body.classList.toggle('dock-open'),
}, icon('panel', 16));
const menu = createMenuBar(
  h('div', { class: 'brand' }, icon('ball', 16), h('span', { text: 'Physics Sandbox' })),
  [
    {
      label: 'File',
      items: () => [
        { label: 'New scene', icon: 'plus', action: () => editor.newScene() },
        { label: 'Reset simulation', icon: 'reset', hint: 'clears forces', action: () => editor.resetSimulation() },
      ],
    },
    {
      label: 'Edit',
      items: () => [
        { label: 'Undo', icon: 'undo', shortcut: 'Ctrl+Z', disabled: !editor.canUndo, action: () => editor.undo() },
        { label: 'Redo', icon: 'redo', shortcut: 'Ctrl+Shift+Z', disabled: !editor.canRedo, action: () => editor.redo() },
        'separator',
        { label: 'Delete selected', icon: 'trash', shortcut: 'Del', disabled: !editor.selection || !editor.canRemove(editor.selection), action: () => editor.deleteSelected() },
        { label: 'Deselect', shortcut: 'Esc', disabled: !editor.selection, action: () => editor.select(null) },
      ],
    },
    { label: 'Add', items: addMenuItems },
    {
      label: 'View',
      items: () => [
        { label: 'Perspective', shortcut: '0', action: () => viewport.rig.setView('perspective') },
        { label: 'Front', shortcut: '1', action: () => viewport.rig.setView('front') },
        { label: 'Side', shortcut: '3', action: () => viewport.rig.setView('side') },
        { label: 'Top', shortcut: '7', action: () => viewport.rig.setView('top') },
        { label: 'Orthographic', shortcut: '5', checked: viewport.rig.isOrthographic, action: () => viewport.rig.toggleProjection() },
        'separator',
        { label: 'Frame selection', icon: 'frame', shortcut: '.', action: () => viewport.frameSelected() },
        { label: 'Follow focused object', icon: 'follow', shortcut: 'F', checked: viewport.rig.follow, action: () => viewport.rig.setFollow(!viewport.rig.follow) },
        { label: 'Reset view', shortcut: 'Home', action: () => viewport.frameAll() },
        'separator',
        { label: 'Show force arrows', checked: showForces, action: () => (showForces = !showForces) },
        'separator',
        { heading: 'Gizmo drag speed' },
        ...(Object.keys(DRAG_SPEEDS) as DragSpeed[]).map((s) => ({ label: s, checked: dragSpeed === s, action: () => setDragSpeed(s) })),
      ],
    },
    {
      label: 'Help',
      items: () => [
        { label: 'Controls & shortcuts', icon: 'help', action: () => help.showModal() },
        'separator',
        { heading: 'Documentation (PDF)' },
        { label: 'Physics notes', icon: 'doc', action: docs('physics.pdf') },
        { label: 'Math notes', icon: 'doc', action: docs('math.pdf') },
        { label: 'Code notes', icon: 'doc', action: docs('code.pdf') },
      ],
    },
  ],
  [undoBtn, redoBtn, toggleDock],
);
$('menubar').append(menu.element);

// ---- editing shortcuts ------------------------------------------------------------
window.addEventListener('keydown', (e) => {
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.closest('dialog'))) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    // Undo / redo (text fields keep their own undo, handled above).
    if (e.code === 'KeyZ' && !e.shiftKey) editor.undo();
    else if ((e.code === 'KeyZ' && e.shiftKey) || e.code === 'KeyY') editor.redo();
    else return;
    e.preventDefault();
    return;
  }
  if (e.altKey) return;
  if (e.code === 'KeyA' && e.shiftKey) menu.open('Add');
  else if (e.shiftKey) return;
  else if (e.code === 'KeyG') sel.setMode('translate');
  else if (e.code === 'KeyR') sel.setMode('rotate');
  else if (e.code === 'KeyT') sel.setMode('scale');
  else if (e.code === 'Delete' || e.code === 'Backspace') editor.deleteSelected();
  else if (e.code === 'Escape') editor.select(null);
  else return;
  toolbar.sync();
  e.preventDefault();
});
// On phones, touching the 3D view closes the panel sheet; selecting opens it on the Object tab.
viewportEl.addEventListener('pointerdown', () => document.body.classList.remove('dock-open'));
editor.events.on('selection', (id) => {
  if (id && matchMedia('(max-width: 760px)').matches) {
    dock.show('object');
    document.body.classList.add('dock-open');
  }
});

// ---- frame loop --------------------------------------------------------------
let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000); // clamp after tab switches
  last = now;
  sim.tick(dt);
  for (const id of sim.bodyIds) {
    const s = sim.currentSample(id);
    if (s) viewport.setBodyPose(id, s.origin, s.quat);
  }
  const fid = editor.focusBody;
  const fs = fid ? sim.currentSample(fid) : null;
  viewport.setFocus(fid, fs?.pos);
  viewport.setForces(showForces && fid ? sim.currentForces(fid) : null);
  viewport.setPreview(preview);
  plots.update();
  updateHud();
  viewport.render(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
