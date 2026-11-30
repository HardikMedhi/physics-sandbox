import './ui/styles.css';
import './sandboxHost';
import {
  DEFAULT_SCENE, KIND_LABEL, MAX_COUNT, type ObjectKind, type ShapeSpec, type Vec3,
  buildWorldParams, canAdd, countOf, findFreeSpot, vec3,
} from './core';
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
const sim = new SimulationController(buildWorldParams(DEFAULT_SCENE), 0.01, 20);
const editor = new SceneEditor(sim, DEFAULT_SCENE);
window.physicsSandbox = { sim, editor }; // read by pop-out plot windows

// ---- 3D view -----------------------------------------------------------------
const viewportEl = $('viewport');
const viewport = new Viewport(viewportEl);
viewport.syncScene(editor.scene);
viewport.setFocus(editor.focusBall);
const toolbar = createToolbar(viewportEl, viewport);
const viewControls = createViewControls(viewportEl, viewport);
viewport.rig.onStateChange = () => {
  viewControls.sync();
  toolbar.sync();
};
const updateHud = createHud(viewportEl, sim, () => editor.focusBall, (id) => editor.nameOf(id));

// ---- selection & direct manipulation -------------------------------------------
/** Ctrl while scaling: snap the resulting real size (radius / length / width / height) to increments. */
function snapScaleFor(id: string) {
  return (k: THREE.Vector3, m: Modifiers) => {
    const kind = editor.kindOf(id);
    if (kind === 'ball') {
      k.setScalar(Math.max(0.005, snapTo(k.x, snapIncrement('radius', m)))); // unit sphere: scale = radius
      return;
    }
    const s = editor.scene.shapes.find((x) => x.id === id) as ShapeSpec;
    const inc = snapIncrement('size', m);
    const fit = (dim: number, f: number) => Math.max(inc, snapTo(dim * f, inc)) / dim;
    if (s.kind === 'cylinder' || s.kind === 'cone') {
      const kr = fit(s.radius, (k.x + k.z) / 2);
      k.set(kr, fit(s.height, k.y), kr);
    } else {
      k.set(fit(s.length, k.x), fit(s.height, k.y), fit(s.width, k.z));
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
  const kind = editor.kindOf(id);
  if (mode === 'translate') {
    const p = vec3(obj.position.x, obj.position.y, obj.position.z);
    if (kind === 'ball') editor.updateBall(id, { position: p });
    else editor.updateShape(id, { position: p });
  } else if (mode === 'rotate' && kind !== 'ball') {
    const r = obj.rotation;
    editor.updateShape(id, { rotation: vec3(r.x * RAD, r.y * RAD, r.z * RAD) });
  }
  // scaling previews in 3D and is committed on release
};
sel.onTransformEnd = (id, obj, mode) => {
  if (mode === 'scale') {
    const k = obj.scale;
    if (editor.kindOf(id) === 'ball') {
      editor.updateBall(id, { radius: k.x }); // unit sphere: scale = radius
    } else {
      const s = editor.scene.shapes.find((x) => x.id === id) as ShapeSpec;
      if (s.kind === 'cylinder' || s.kind === 'cone') editor.updateShape(id, { radius: s.radius * (k.x + k.z) / 2, height: s.height * k.y });
      else editor.updateShape(id, { length: s.length * k.x, width: s.width * k.z, height: s.height * k.y });
    }
  }
  editor.endDirectEdit(); // the whole drag is one undo step
};

editor.events.on('scene', (s) => viewport.syncScene(s));
editor.events.on('selection', (id) => {
  const kind = editor.kindOf(id);
  viewport.select(id, !id ? null : kind === 'ball' ? BALL_TRANSFORM(id) : kind && kind !== 'floor' && kind !== 'world' ? SHAPE_TRANSFORM(id) : null);
  toolbar.sync();
});

// ---- adding objects -----------------------------------------------------------
function addObject(kind: ObjectKind): void {
  // Near the centre of the view, at the nearest spot not overlapping other objects.
  let at: Vec3 = findFreeSpot(editor.scene, kind, viewport.viewTargetOnFloor());
  if (kind === 'ball') at = viewport.surfacePointBelow(at.x, at.z); // rest on whatever is below
  editor.add(kind, at);
}

const ADD_ORDER: (ObjectKind | 'separator')[] = ['ball', 'separator', 'box', 'cylinder', 'cone', 'separator', 'incline', 'table'];
const addMenuItems = (): MenuEntry[] =>
  ADD_ORDER.map((k) =>
    k === 'separator'
      ? 'separator'
      : {
          label: KIND_LABEL[k],
          icon: KIND_ICON[k],
          hint: `${countOf(editor.scene, k)} / ${MAX_COUNT[k]}`,
          disabled: !canAdd(editor.scene, k),
          action: () => addObject(k),
        },
  );

// ---- panels -------------------------------------------------------------------
let preview: Vec3 | null = null;
let showForces = true;
const focus = { id: () => editor.focusBall, name: () => editor.nameOf(editor.focusBall) };
const forcePanel = createForcePanel(sim, {
  target: () => ({ id: focus.id(), name: focus.name() }),
  nameOf: (id) => editor.nameOf(id),
  apply: (spec) => editor.applyForce(spec),
  remove: (id) => editor.removeForce(id),
}, (f) => (preview = f));
viewport.onPreviewDrag = (f) => forcePanel.setVector(f);
const plots = createPlotPanel(sim, $('plots'), focus);
editor.events.on('focus', (id) => {
  viewport.setFocus(id);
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
        { label: 'Follow focused ball', icon: 'follow', shortcut: 'F', checked: viewport.rig.follow, action: () => viewport.rig.setFollow(!viewport.rig.follow) },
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
  for (const id of sim.ballIds) {
    const s = sim.currentSample(id);
    if (s) viewport.setBallPosition(id, s.pos);
  }
  viewport.setForces(showForces ? sim.currentForces(editor.focusBall) : null);
  viewport.setPreview(preview);
  plots.update();
  updateHud();
  viewport.render(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
