import { Board } from './board.js';
import { lightFrame } from './effects.js';
import { PRESETS, presetScene } from './presets.js';
import { fontReady, MIN_READABLE, textPegs } from './text.js';
import {
  cleanName, COLOR_NAMES, DEFAULT_PALETTE, EFFECTS, History, LAYOUTS, SIZES, boardSize, cellToPos, moveCells,
  newId, newScene, posToCell, resizeScene, sameGrid, swapCells,
} from './scene-model.js';
import { connectLocal, connectOnline, drawQr, hasRoom, isLocal, isOnline } from './party.js';
import { PEG_STYLES } from './peg-styles.js';
import { canLink, LONG_LINK, makeLink, readLink } from './share.js';
import * as store from './store.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const calm = matchMedia('(prefers-reduced-motion: reduce)');

let toastTimer;
function toast(msg) {
  $('toast').textContent = msg;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 4500);
}
/** Runs fn and shows any error to the user. Returns whether it worked. */
function attempt(fn) { try { fn(); return true; } catch (e) { toast(e.message); return false; } }

// ---------------------------------------------------------------- state
const saved = store.readSettings();
const num = (v, lo, hi, d) => (Number.isFinite(v) ? clamp(v, lo, hi) : d);
const settings = {
  seconds: num(saved.seconds, 3, 60, 10),
  idle: [0, 1, 3, 10].includes(saved.idle) ? saved.idle : 0,
  glow: num(saved.glow, 0.2, 2, 1),
  room: num(saved.room, 0, 1, 0.35),
  join: saved.join !== false,
  by: cleanName(saved.by),
  pegStyle: Object.hasOwn(PEG_STYLES, saved.pegStyle) ? saved.pegStyle : 'glow',
  slides: Array.isArray(saved.slides) ? saved.slides.filter(s => typeof s?.key === 'string').map(s => ({ key: s.key, on: s.on !== false })) : [],
  grid: SIZES.some(([c, r]) => c === saved.grid?.cols && r === saved.grid?.rows) && LAYOUTS.includes(saved.grid.layout)
    ? saved.grid : { layout: 'square', cols: 48, rows: 36 },
  look: {
    palette: Array.isArray(saved.look?.palette) && saved.look.palette.length === DEFAULT_PALETTE.length
      && saved.look.palette.every(c => /^#[0-9a-f]{6}$/i.test(c)) ? saved.look.palette : [...DEFAULT_PALETTE],
    effect: {
      mode: EFFECTS.includes(saved.look?.effect?.mode) ? saved.look.effect.mode : 'steady',
      speed: num(saved.look?.effect?.speed, 0.25, 3, 1),
    },
  },
};
let settingsTimer;
function saveSettings() {
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(() => attempt(() => store.writeSettings(settings)), 250);
}

let library = store.readLibrary();
const history = new History(store.readDraft() ?? newScene(settings.grid));
const doc = () => history.now;

let tab = 'watch';
let viewKey = 'preset:santa'; // slide on the board, 'shared' for an opened link, or null for the working scene
let shared = null;            // { scene, pegStyle } from a share link; never saved
let playing = true;
let slideStart = 0;
let saver = false;
let now = 0;                  // animation clock in seconds

let tool = 'paint', color = 1, stitch = 3;
let preview = null;           // cells shown instead of doc().cells during a gesture
let selection = null;         // { cells: [index], rect }
const words = { x: 0, y: 0, size: 17 };

const board = new Board($('stage'));

// ---------------------------------------------------------------- what is on the board
const sceneById = id => library.find(s => s.id === id);
const viewScene = () => (viewKey === 'shared' ? shared.scene : viewKey?.startsWith('scene:') ? sceneById(viewKey.slice(6)) : null);

function currentScene() {
  if (viewKey?.startsWith('preset:')) return presetScene(viewKey.slice(7), settings.grid, settings.look, now);
  return viewScene() ?? (preview ? { ...doc(), cells: preview } : doc());
}
/** The colours and cycle that the Lights tab edits. */
const currentLook = () => (viewKey?.startsWith('preset:') ? settings.look : viewScene() ?? doc());

function setLook(change, group) {
  if (viewKey?.startsWith('preset:')) { Object.assign(settings.look, change); saveSettings(); }
  else if (viewKey === 'shared') shared.scene = { ...shared.scene, ...change };
  else if (viewScene()) {
    const id = viewScene().id;
    attempt(() => { library = store.changeLibrary(l => l.map(s => (s.id === id ? { ...s, ...change } : s))); });
  } else commit({ ...doc(), ...change }, group);
  sceneDirty = true;
}

let sceneDirty = true, lastArt = -1, shown = null, instantGrid = true;
function refresh(instant = false) { sceneDirty = true; instantGrid ||= instant; }

let draftTimer;
function saveDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => attempt(() => store.writeDraft(doc())), 300);
}
function commit(scene, group) { history.commit(scene, group); afterDoc(); }
function afterDoc() { saveDraft(); refresh(true); syncUi(); }

// ---------------------------------------------------------------- slide show
const slideName = key => (key.startsWith('preset:') ? PRESETS.find(p => p.id === key.slice(7))?.name : sceneById(key.slice(6))?.name);

function reconcileSlides() {
  const keys = [...PRESETS.map(p => `preset:${p.id}`), ...library.map(s => `scene:${s.id}`)];
  const seen = new Set();
  settings.slides = settings.slides.filter(s => keys.includes(s.key) && !seen.has(s.key) && seen.add(s.key));
  for (const key of keys) if (!seen.has(key)) settings.slides.push({ key, on: true });
  if (viewKey && viewKey !== 'shared' && !keys.includes(viewKey)) viewKey = keys[0];
}

function showSlide(key) { viewKey = key; slideStart = now; lastArt = -1; preview = null; refresh(); syncUi(); }

function nextSlide() {
  const at = settings.slides.findIndex(s => s.key === viewKey);
  const order = [...settings.slides.slice(at + 1), ...settings.slides.slice(0, at + 1)].filter(s => s.on);
  slideStart = now;
  if (order.length && order[0].key !== viewKey) showSlide(order[0].key);
}

function setPlaying(on) {
  playing = on;
  slideStart = now;
  if (on && !settings.slides.find(s => s.key === viewKey)?.on) nextSlide();
  syncUi();
}

function moveSlide(from, to) {
  if (to < 0 || to >= settings.slides.length || from === to) return;
  settings.slides.splice(to, 0, ...settings.slides.splice(from, 1));
  saveSettings();
}

// ---------------------------------------------------------------- screen saver
let saverSince = 0, travelled = 0, beforeSaver = null, lastInput = performance.now();

function startSaver() {
  if (saver) return;
  beforeSaver = { tab, viewKey, playing };
  saver = true;
  saverSince = performance.now(); travelled = 0;
  document.body.classList.add('saver');
  document.documentElement.requestFullscreen?.().catch(() => { /* idle start has no user gesture; stay windowed */ });
  board.userView = false;
  board.resetView();
  board.drift = !calm.matches;
  board.setCursor(-1); board.setMarquee(null);
  if (!viewKey) viewKey = settings.slides.find(s => s.on)?.key ?? null;
  setPlaying(true);
  refresh();
}
function stopSaver() {
  if (!saver) return;
  saver = false;
  document.body.classList.remove('saver');
  board.drift = false;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  ({ viewKey, playing } = beforeSaver);
  slideStart = now; lastInput = performance.now(); lastArt = -1;
  board.resetView();
  refresh();
  syncUi();
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) stopSaver(); });
for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel']) {
  addEventListener(type, e => {
    lastInput = performance.now();
    if (!saver) return;
    if (type === 'pointermove') {
      // Ignore jitter and the events caused by going full screen.
      if (performance.now() - saverSince < 1000) return;
      travelled += Math.abs(e.movementX) + Math.abs(e.movementY);
      if (travelled < 24) return;
    }
    e.preventDefault(); e.stopPropagation();
    stopSaver();
  }, { capture: true, passive: false });
}

// ---------------------------------------------------------------- creative tools
const touch = matchMedia('(pointer: coarse)').matches;
const TOOLS = [
  ['paint', 'Add', 'P', touch ? 'Tap or drag to add pegs. Use two fingers to zoom or turn the board.' : 'Click or drag to add pegs. Right-drag turns the board.'],
  ['erase', 'Erase', 'E', 'Click or drag to pull pegs out.'],
  ['move', 'Move', 'M', 'Drag a peg to another hole. Dropping on a peg swaps them.'],
  ['select', 'Select', 'S', 'Drag a box around pegs, then drag inside it to move them.'],
  ['text', 'Text', 'T', 'Type words, drag them into place on the board, then place them.'],
];
const editing = () => tab === 'create' && !viewKey && !saver;

function setTool(t) {
  tool = t; gesture = null; preview = null;
  clearSelection();
  updateText();
  refresh(); syncUi();
}
function clearSelection() { selection = null; board.setMarquee(null); }

function boxOf(cells) {
  const pts = cells.map(i => cellToPos(doc(), i)), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  return { x0: Math.min(...xs) - 0.5, x1: Math.max(...xs) + 0.5, y0: Math.min(...ys) - 0.5, y1: Math.max(...ys) + 0.5 };
}
const inBox = (b, [x, y]) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;

function updateText() {
  if (tool !== 'text' || !editing()) return;
  const { pegs, size } = textPegs(doc(), $('text').value, { ...words, color, stitch });
  preview = null;
  if (pegs.length) { preview = doc().cells.slice(); for (const [i, v] of pegs) preview[i] = v; }
  $('text-note').textContent = !$('text').value.trim() ? ''
    : size < MIN_READABLE ? `These words shrink to size ${size.toFixed(0)}, which is hard to read. Use more pegs, fewer letters or a second line.`
      : size < words.size - 0.5 ? `Shrunk to size ${size.toFixed(0)} to fit the board.` : '';
  $('text-place').disabled = !pegs.length;
  refresh();
}

let gesture = null, cursorCell = -1;
const canvas = board.canvas;
canvas.addEventListener('contextmenu', e => e.preventDefault());

function strokeTo(p) {
  const g = gesture, steps = Math.max(1, Math.ceil(Math.hypot(p[0] - g.last[0], p[1] - g.last[1]) * 2.5));
  for (let s = 0; s <= steps; s++) {
    const i = posToCell(doc(), g.last[0] + (p[0] - g.last[0]) * s / steps, g.last[1] + (p[1] - g.last[1]) * s / steps);
    if (i >= 0 && preview[i] !== g.ink) { preview[i] = g.ink; g.changed = true; }
  }
  g.last = p;
  refresh();
}

canvas.addEventListener('pointerdown', e => {
  $('stage').focus({ preventScroll: true });
  if (!editing()) return;
  if (gesture) { cancelGesture(); return; } // a second finger means "turn the board"
  if (e.button !== 0 || !e.isPrimary || (board.pending)) return;
  const p = board.pointAt(e.clientX, e.clientY);
  if (!p) return;
  const cell = posToCell(doc(), ...p);
  if (tool === 'paint' || tool === 'erase') {
    if (cell < 0) return;
    gesture = { type: 'stroke', last: p, ink: tool === 'paint' ? color : 0 };
    preview = doc().cells.slice();
    strokeTo(p);
  } else if (tool === 'move') {
    if (cell < 0 || !doc().cells[cell]) return;
    gesture = { type: 'move', from: cell, to: cell };
  } else if (tool === 'select') {
    if (selection && inBox(selection.rect, p) && cell >= 0) gesture = { type: 'shift', from: cell, result: null };
    else { clearSelection(); gesture = { type: 'box', start: p, rect: null }; }
  } else if (tool === 'text') gesture = { type: 'text', start: p, x: words.x, y: words.y };
  if (gesture) { gesture.id = e.pointerId; canvas.setPointerCapture(e.pointerId); }
});

canvas.addEventListener('pointermove', e => {
  if (!editing()) return;
  const p = board.pointAt(e.clientX, e.clientY);
  if (!p) return;
  const cell = posToCell(doc(), ...p), g = gesture;
  if (e.pointerType === 'mouse' || g) { cursorCell = cell; board.setCursor(tool === 'text' ? -1 : cell); }
  if (!g || g.id !== e.pointerId) return;
  if (g.type === 'stroke') strokeTo(p);
  else if (g.type === 'move' && cell >= 0 && cell !== g.to) {
    g.to = cell;
    preview = swapCells(doc().cells, g.from, g.to);
    refresh();
  } else if (g.type === 'box') {
    const { w, h } = boardSize(doc());
    const cx = clamp(p[0], -w / 2, w / 2), cy = clamp(p[1], -h / 2, h / 2);
    g.rect = { x0: Math.min(g.start[0], cx), x1: Math.max(g.start[0], cx), y0: Math.min(g.start[1], cy), y1: Math.max(g.start[1], cy) };
    board.setMarquee(g.rect);
  } else if (g.type === 'shift' && cell >= 0) {
    const moved = moveCells(doc(), selection.cells, g.from, cell);
    if (moved) { g.result = moved; preview = moved.cells; board.setMarquee(boxOf(moved.dest)); refresh(); }
  } else if (g.type === 'text') {
    const { w, h } = boardSize(doc());
    words.x = clamp(g.x + p[0] - g.start[0], -w / 2, w / 2);
    words.y = clamp(g.y + p[1] - g.start[1], -h / 2, h / 2);
    updateText();
  }
});

function cancelGesture() {
  const g = gesture;
  gesture = null;
  if (!g) return;
  if (g.type === 'text') { words.x = g.x; words.y = g.y; updateText(); return; }
  preview = null;
  board.setMarquee(selection?.rect ?? null);
  refresh();
}

canvas.addEventListener('pointerup', e => {
  const g = gesture;
  if (!g || g.id !== e.pointerId) return;
  gesture = null;
  if (g.type === 'text') return;
  if (g.type === 'box') {
    const cells = g.rect ? [...doc().cells.keys()].filter(i => doc().cells[i] && inBox(g.rect, cellToPos(doc(), i))) : [];
    selection = cells.length ? { cells, rect: boxOf(cells) } : null;
    board.setMarquee(selection?.rect ?? null);
    return;
  }
  const next = preview;
  preview = null;
  if (g.type === 'shift' && g.result) selection = { cells: g.result.dest, rect: boxOf(g.result.dest) };
  if (next && (g.changed || g.result || (g.type === 'move' && g.to !== g.from))) commit({ ...doc(), cells: next });
  else refresh();
});
canvas.addEventListener('pointercancel', cancelGesture);
canvas.addEventListener('pointerleave', () => { if (!gesture) board.setCursor(-1); });

function placeText() {
  updateText();
  if (!preview) return;
  const cells = preview;
  preview = null;
  $('text').value = '';
  commit({ ...doc(), cells });
  updateText();
}

function step(kind) {
  if (gesture) cancelGesture();
  clearSelection();
  if (!history[kind]()) return;
  settings.grid = { layout: doc().layout, cols: doc().cols, rows: doc().rows };
  saveSettings();
  afterDoc();
  updateText();
}

addEventListener('keydown', e => {
  if (e.defaultPrevented) return;
  const typing = e.target.matches?.('input:not([type=range],[type=radio],[type=checkbox]), textarea, select');
  if (typing || !editing()) return;
  const key = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && (key === 'z' || key === 'y')) { e.preventDefault(); step(key === 'y' || e.shiftKey ? 'redo' : 'undo'); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t = TOOLS.find(x => x[2].toLowerCase() === key);
  if (t) { setTool(t[0]); if (t[0] === 'text') { e.preventDefault(); $('text').focus(); } return; }
  if (key === 'escape') { cancelGesture(); clearSelection(); return; }
  if ((key === 'delete' || key === 'backspace') && selection) {
    const cells = doc().cells.slice();
    for (const i of selection.cells) cells[i] = 0;
    clearSelection(); commit({ ...doc(), cells });
    return;
  }
  if (e.target !== $('stage')) return;
  const { cols, rows } = doc(), move = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
  if (move) {
    e.preventDefault();
    if (cursorCell < 0) cursorCell = (rows >> 1) * cols + (cols >> 1);
    else cursorCell = clamp(((cursorCell / cols) | 0) + move[1], 0, rows - 1) * cols + clamp(cursorCell % cols + move[0], 0, cols - 1);
    board.setCursor(cursorCell);
  } else if ((key === ' ' || key === 'enter') && cursorCell >= 0) {
    e.preventDefault();
    const cells = doc().cells.slice(), ink = tool === 'erase' || cells[cursorCell] === color ? 0 : color;
    if (cells[cursorCell] !== ink) { cells[cursorCell] = ink; commit({ ...doc(), cells }); }
  }
});

// ---------------------------------------------------------------- library
function saveScene(asNew) {
  const name = $('scene-name').value.trim() || 'My scene';
  const oldId = doc().id, scene = { ...doc(), name, id: asNew ? newId() : oldId };
  if (!attempt(() => { library = store.changeLibrary(l => (l.some(s => s.id === scene.id) ? l.map(s => (s.id === scene.id ? scene : s)) : [...l, scene])); })) return;
  // Naming is not an undoable edit. Older steps follow the new id too, so undoing
  // after "Save as new" can never lead to overwriting the original.
  history.now = scene;
  for (const steps of [history.past, history.future])
    steps.forEach((s, i) => { if (s.id === oldId) steps[i] = { ...s, id: scene.id, name }; });
  saveDraft();
  libraryChanged();
  toast(`Saved "${name}".`);
}
function openScene(scene) {
  clearSelection(); preview = null;
  settings.grid = { layout: scene.layout, cols: scene.cols, rows: scene.rows };
  commit(scene);
  saveSettings();
  updateText();
}
function removeScene(s) {
  if (!confirm(`Delete "${s.name}"? This cannot be undone.`)) return;
  if (!attempt(() => { library = store.changeLibrary(l => l.filter(x => x.id !== s.id)); })) return;
  if (viewKey === `scene:${s.id}`) nextSlide();
  libraryChanged();
}
function libraryChanged() { reconcileSlides(); saveSettings(); renderLibrary(); renderSlides(); refresh(); syncUi(); }

function thumb(scene) {
  const c = el('canvas', { width: scene.cols, height: scene.rows });
  const g = c.getContext('2d');
  scene.cells.forEach((v, i) => { if (v) { g.fillStyle = scene.palette[v - 1]; g.fillRect(i % scene.cols, (i / scene.cols) | 0, 1, 1); } });
  c.setAttribute('aria-hidden', 'true');
  return c;
}

function renderLibrary() {
  $('library').replaceChildren(...library.map(s => {
    const name = el('input', { value: s.name, maxLength: 60 });
    name.setAttribute('aria-label', 'Scene name');
    name.onchange = () => {
      const next = name.value.trim() || s.name;
      attempt(() => { library = store.changeLibrary(l => l.map(x => (x.id === s.id ? { ...x, name: next } : x))); });
      if (doc().id === s.id) { history.now = { ...doc(), name: next }; saveDraft(); }
      libraryChanged();
    };
    const button = (label, onclick) => { const b = el('button', { textContent: label, onclick }); b.setAttribute('aria-label', `${label} ${s.name}`); return b; };
    return el('li', {}, thumb(s), el('div', {}, name, el('div', { className: 'row' },
      button('Load', () => { openScene(s); toast(`Loaded "${s.name}". Undo brings back what was here.`); }),
      button('Copy', () => {
        attempt(() => { library = store.changeLibrary(l => l.flatMap(x => (x.id === s.id ? [x, { ...x, id: newId(), name: `${x.name} copy`.slice(0, 60) }] : [x]))); });
        libraryChanged();
      }),
      button('Export', () => store.exportScenes([s], `${s.name.replace(/[^\w-]+/g, '-') || 'scene'}.json`)),
      button('Delete', () => removeScene(s)))));
  }));
  if (!library.length) $('library').append(el('li', { className: 'empty', style: 'display:block', textContent: 'No saved scenes yet.' }));
  $('export-all').disabled = !library.length;
}

function renderSlides() {
  $('slides').replaceChildren(...settings.slides.map((s, i) => {
    const name = slideName(s.key);
    const scene = s.key.startsWith('preset:') ? presetScene(s.key.slice(7), { layout: 'square', cols: 48, rows: 36 }, settings.look, 1) : sceneById(s.key.slice(6));
    const grip = el('span', { className: 'grip', textContent: '⠿', title: 'Drag to reorder' });
    const check = el('input', { type: 'checkbox', checked: s.on });
    check.setAttribute('aria-label', `Include ${name}`);
    check.onchange = () => { s.on = check.checked; saveSettings(); };
    const pick = el('button', { className: 'pick', textContent: name, onclick: () => { playing = false; showSlide(s.key); } });
    const nudge = (label, d) => {
      const b = el('button', { textContent: d < 0 ? '↑' : '↓', disabled: i + d < 0 || i + d >= settings.slides.length });
      b.setAttribute('aria-label', `Move ${name} ${label}`);
      b.onclick = () => {
        moveSlide(i, i + d); renderSlides();
        const again = $('slides').children[i + d].querySelectorAll('div button');
        (again[d < 0 ? 0 : 1].disabled ? again[d < 0 ? 1 : 0] : again[d < 0 ? 0 : 1]).focus();
      };
      return b;
    };
    const li = el('li', {}, grip, check, thumb(scene), pick, el('div', {}, nudge('up', -1), nudge('down', 1)));
    li.dataset.key = s.key;
    grip.onpointerdown = e => {
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      li.classList.add('drag');
      grip.onpointermove = m => {
        const others = [...$('slides').children].filter(x => x !== li);
        const after = others.find(x => { const b = x.getBoundingClientRect(); return m.clientY < b.top + b.height / 2; }) ?? null;
        if (after !== li.nextElementSibling) {
          // Move the neighbours, not the dragged row: re-inserting it would drop the pointer capture.
          while (li.nextElementSibling !== after && after && li.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_PRECEDING) li.after(li.previousElementSibling);
          while (li.nextElementSibling !== after && li.nextElementSibling) li.before(li.nextElementSibling);
        }
      };
      grip.onpointerup = grip.onpointercancel = () => {
        const order = [...$('slides').children].map(x => x.dataset.key);
        // A drawing that arrived during the drag is not in the list yet; it goes last.
        const at = s => (order.includes(s.key) ? order.indexOf(s.key) : order.length);
        settings.slides.sort((a, b) => at(a) - at(b));
        saveSettings(); renderSlides(); syncUi();
      };
    };
    return li;
  }));
}

// ---------------------------------------------------------------- party
const ARRIVAL_MS = 6000;
const arrivals = [];  // slide keys of drawings not shown yet
let holdUntil = 0;    // the drawing on screen stays at least until then
let joinInfo = null;
const showing = () => (tab === 'watch' || saver) && !!viewKey;

/** Returns whether the drawing is saved. Never touches the host's own work. */
function receiveDrawing(scene) {
  let added = false;
  if (!attempt(() => {
    library = store.changeLibrary(l => { added = !l.some(s => s.id === scene.id); return added ? [...l, scene] : l; });
  })) return false;
  if (!added) return true;
  arrivals.push(`scene:${scene.id}`);
  reconcileSlides(); saveSettings();
  // Rebuilding a list drops a drag or a half-typed name, so wait until the host is done with it.
  if (!$('slides').querySelector('.drag')) renderSlides();
  if (!$('library').contains(document.activeElement)) renderLibrary();
  else $('library').addEventListener('focusout', () => setTimeout(() => {
    if (!$('library').contains(document.activeElement)) renderLibrary();
  }, 300), { once: true });
  syncUi();
  if (!showing()) toast(`New drawing from ${scene.by}. It plays when you go back to Show.`);
  return true;
}
/** Shows the next waiting drawing. Returns whether the slide show must wait. */
function playArrivals(ms) {
  if (!showing()) return false;
  if (ms < holdUntil) return true;
  while (arrivals.length) {
    const key = arrivals.shift();
    if (!sceneById(key.slice(6))) continue; // removed before its turn
    holdUntil = ms + ARRIVAL_MS;
    showSlide(key);
    return true;
  }
  return false;
}
function showJoin(info) {
  joinInfo = info;
  if (info) {
    drawQr($('join-qr'), info.url);
    $('join-name').textContent = info.name;
    $('join-address').textContent = info.detail;
    $('join-address').classList.toggle('code', isOnline);
    $('join-note').textContent = info.note;
  }
  syncUi();
}
let party = null; // the online party, once started
function startParty() {
  party = connectOnline({ onJoin: showJoin, onDrawing: receiveDrawing, onTrouble: text => { if (text) toast(text); } });
  syncUi();
}
$('party').onclick = () => {
  if (!party) { settings.join = true; saveSettings(); startParty(); return; }
  if (!confirm('End the party? The code stops working. Drawings already here stay.')) return;
  party.end();
  party = null;
  showJoin(null);
};
$('join-toggle').onclick = () => { settings.join = !settings.join; saveSettings(); syncUi(); };
$('remove-drawing').onclick = () => removeScene(viewScene());

// ---------------------------------------------------------------- sharing
/** What is on the board, as a plain scene. Built-in pictures are caught as they are now. */
function sceneToShare() { const { glow, ...scene } = currentScene(); return scene; }

function openLink() {
  try { shared = readLink(location.hash) ?? shared; } catch (e) { toast(e.message); return; }
  if (!location.hash || !shared) return;
  tab = 'watch'; playing = false;
  refresh(true);
  showSlide('shared');
}
/** After leaving a shared picture, a reload should not bring it back. */
function dropLink() { if (location.hash) window.history.replaceState(null, '', location.pathname + location.search); }
addEventListener('hashchange', openLink);

$('make').onclick = () => { dropLink(); openTab('create'); };
let artist = ''; // the name that goes with the shared picture
$('share').onclick = () => {
  if (gesture) cancelGesture();
  // Passing on someone else's drawing keeps their name on it.
  artist = sceneToShare().by ?? settings.by;
  $('share-name').value = artist;
  $('share-link').hidden = true;
  $('share-send').hidden = !canLink || !navigator.share;
  $('share-copy').hidden = !canLink;
  $('share-copy').classList.toggle('primary', $('share-send').hidden);
  noteLink();
  $('share-box').showModal();
};
const shareLink = () => makeLink(sceneToShare(), artist, board.style);
function noteLink() {
  $('share-note').textContent = !canLink ? 'Links work on the published site.'
    : shareLink().length > LONG_LINK ? 'This picture has a lot of detail, so its link is long. Some apps may cut it off. Saving an image always works.' : '';
}
$('share-name').oninput = () => {
  artist = cleanName($('share-name').value);
  if (!sceneToShare().by) { settings.by = artist; saveSettings(); }
  $('share-link').hidden = true;
};
$('share-send').onclick = () => navigator.share({ title: 'Light Pegs', text: artist ? `${artist} made this with light pegs` : 'Made with light pegs', url: shareLink() })
  .catch(e => { if (e.name !== 'AbortError') $('share-note').textContent = 'Sending did not work. Try Copy link.'; });
$('share-copy').onclick = async () => {
  const link = shareLink();
  try { await navigator.clipboard.writeText(link); $('share-note').textContent = 'Link copied.'; } catch {
    $('share-link').value = link;
    $('share-link').hidden = false;
    $('share-link').select();
    $('share-note').textContent = 'Copy the link above.';
  }
};
$('share-image').onclick = () => {
  const picture = board.snapshot(1080), g = picture.getContext('2d');
  g.textAlign = 'center'; g.fillStyle = '#f5efe2'; g.shadowColor = '#000'; g.shadowBlur = 12;
  g.font = '54px Pacifico, cursive';
  g.fillText(artist ? `Drawn by ${artist}` : 'Light Pegs', 540, 990);
  g.font = '26px system-ui, sans-serif';
  g.fillText(SITE.replace(/^https?:\/\/|\/$/g, ''), 540, 1040);
  picture.toBlob(async blob => {
    if (!blob) { $('share-note').textContent = 'The image could not be made.'; return; }
    const file = new File([blob], 'light-pegs.png', { type: 'image/png' });
    // On phones the share menu can save to Photos or post directly.
    if (touch && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = el('a', { href: URL.createObjectURL(blob), download: file.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    $('share-note').textContent = 'Image saved.';
  }, 'image/png');
};

// ---------------------------------------------------------------- panel
const title = s => s[0].toUpperCase() + s.slice(1);
SIZES.forEach(([c, r]) => $('size').append(el('option', { value: c, textContent: `${(c * r).toLocaleString('en')} (${c}×${r})` })));
const EFFECT_NAMES = { steady: 'Steady', rainbow: 'Rainbow', rotate: 'Swap colors', chase: 'Chase', twinkle: 'Twinkle', breathe: 'Breathe' };
EFFECTS.forEach(m => $('effect').append(el('option', { value: m, textContent: EFFECT_NAMES[m] })));

Object.entries(PEG_STYLES).forEach(([id, s]) => $('peg-style').append(el('option', { value: id, textContent: s.name })));

function radio(parent, label, onclick) {
  const b = el('button', { onclick });
  b.setAttribute('role', 'radio');
  if (label) b.setAttribute('aria-label', label);
  parent.append(b);
  return b;
}
const toolButtons = TOOLS.map(([id, label, key]) => Object.assign(radio($('tools'), '', () => setTool(id)), { textContent: label, title: `${label} (${key})` }));
const colorButtons = COLOR_NAMES.map((n, i) => radio($('colors'), n, () => { color = i + 1; if (tool === 'erase') setTool('paint'); updateText(); syncUi(); }));
const stitchButtons = COLOR_NAMES.map((n, i) => radio($('stitches'), n, () => { stitch = i + 1; updateText(); syncUi(); }));
const pickers = COLOR_NAMES.map((n, i) => {
  const input = el('input', { type: 'color', title: n });
  input.setAttribute('aria-label', `Change ${n.toLowerCase()}`);
  input.oninput = () => { const palette = [...currentLook().palette]; palette[i] = input.value; setLook({ palette }, 'palette'); syncUi(); };
  input.onchange = () => { history.endGroup(); renderSlides(); renderLibrary(); syncUi(); };
  $('pickers').append(input);
  return input;
});

function slider(id, get, set, show) {
  const input = $(id);
  input.oninput = () => { set(+input.value); syncUi(); };
  return () => { input.value = get(); input.parentElement.querySelector('output').textContent = show(get()); };
}
const percent = v => `${Math.round(v * 100)}%`;
const sliders = [
  slider('seconds', () => settings.seconds, v => { settings.seconds = v; saveSettings(); }, String),
  slider('text-size', () => words.size, v => { words.size = v; updateText(); }, String),
  slider('speed', () => currentLook().effect.speed, v => setLook({ effect: { ...currentLook().effect, speed: v } }, 'speed'), v => `${v}×`),
  slider('glow', () => settings.glow, v => { settings.glow = v; board.setGlow(v); saveSettings(); }, percent),
  slider('room', () => settings.room, v => { settings.room = v; board.setRoom(v); saveSettings(); }, percent),
];
$('speed').onchange = () => history.endGroup();

const TABS = ['watch', 'create', 'scenes', 'lights'];
function openTab(t) {
  tab = t;
  if (gesture) cancelGesture();
  if (t === 'watch') { if (!viewKey) showSlide(settings.slides[0].key); renderSlides(); }
  if (t === 'create' || t === 'scenes') {
    dropLink();
    viewKey = null; playing = false;
    settings.grid = { layout: doc().layout, cols: doc().cols, rows: doc().rows };
  }
  preview = null;
  clearSelection(); board.setCursor(-1);
  updateText();
  refresh(); syncUi();
}
TABS.forEach((t, i) => {
  $(`tab-${t}`).onclick = () => openTab(t);
  $(`tab-${t}`).onkeydown = e => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (d) { const n = TABS[(i + d + 4) % 4]; openTab(n); $(`tab-${n}`).focus(); }
  };
});

function changeGrid(next) {
  settings.grid = { ...settings.grid, ...next };
  saveSettings();
  if (viewKey) { lastArt = -1; refresh(true); syncUi(); return; }
  clearSelection(); preview = null;
  let s = doc();
  if (s.cols !== settings.grid.cols) s = resizeScene(s, settings.grid.cols, settings.grid.rows);
  commit({ ...s, layout: settings.grid.layout });
  updateText();
}
$('size').onchange = e => { const [cols, rows] = SIZES.find(([c]) => c === +e.target.value); changeGrid({ cols, rows }); };
$('layout').onchange = e => changeGrid({ layout: e.target.value });

function syncUi() {
  const scene = viewScene() ?? (viewKey ? settings.grid : doc()), look = currentLook();
  for (const t of TABS) {
    $(t).hidden = t !== tab;
    $(`tab-${t}`).setAttribute('aria-selected', t === tab);
    $(`tab-${t}`).tabIndex = t === tab ? 0 : -1;
  }
  $('size').value = scene.cols;
  $('size').disabled = $('layout').disabled = !!viewScene();
  document.querySelectorAll('[name=layout]').forEach(r => { r.checked = r.value === scene.layout; });
  toolButtons.forEach((b, i) => b.setAttribute('aria-checked', TOOLS[i][0] === tool));
  $('tool-hint').textContent = TOOLS.find(t => t[0] === tool)[3];
  $('text-panel').hidden = tool !== 'text';
  [[colorButtons, color], [stitchButtons, stitch]].forEach(([set, on]) => set.forEach((b, i) => {
    b.setAttribute('aria-checked', i + 1 === on);
    b.style.setProperty('--c', doc().palette[i]);
  }));
  pickers.forEach((p, i) => { p.value = look.palette[i]; p.style.setProperty('--c', look.palette[i]); });
  $('effect').value = look.effect.mode;
  $('speed').disabled = look.effect.mode === 'steady';
  $('look-target').textContent = viewKey?.startsWith('preset:') ? 'Changing the built-in Christmas scenes.' : `Changing "${(viewScene() ?? doc()).name}".`;
  sliders.forEach(f => f());
  $('idle').value = settings.idle;
  $('peg-style').value = viewKey === 'shared' ? shared.pegStyle : settings.pegStyle;
  $('undo').disabled = !history.past.length;
  $('redo').disabled = !history.future.length;
  if (document.activeElement !== $('scene-name')) $('scene-name').value = doc().name;
  $('play').textContent = playing ? 'Pause slide show' : 'Play slide show';
  for (const li of $('slides').children) li.classList.toggle('on', li.dataset.key === viewKey);
  const by = showing() && viewScene()?.by;
  $('credit').hidden = !by;
  $('credit').textContent = by ? `Drawn by ${by}` : '';
  $('remove-drawing').hidden = !by || viewKey === 'shared';
  $('make').hidden = !canLink || !showing();
  board.setPegStyle(viewKey === 'shared' ? shared.pegStyle : settings.pegStyle);
  $('join').hidden = !joinInfo || !settings.join;
  $('join-toggle').hidden = !joinInfo;
  $('party').hidden = !isOnline;
  $('party').textContent = party ? 'End party' : 'Start a party';
  $('join-toggle').textContent = settings.join ? 'Hide phone code' : 'Show phone code';
  board.setNavigation(!editing());
}

$('saver').onclick = startSaver;
$('play').onclick = () => setPlaying(!playing);
$('reset-view').onclick = () => board.resetView();
$('peg-style').onchange = e => { settings.pegStyle = e.target.value; if (shared) shared.pegStyle = settings.pegStyle; saveSettings(); syncUi(); };
$('idle').onchange = e => { settings.idle = +e.target.value; saveSettings(); };
$('edit-copy').onclick = () => {
  const { glow, ...art } = currentScene();
  const copy = { ...art, id: newId(), name: `${art.name} copy`, palette: [...art.palette], effect: { ...art.effect } };
  openScene(copy);
  tool = 'paint';
  openTab('create');
};
$('undo').onclick = () => step('undo');
$('redo').onclick = () => step('redo');
$('clear').onclick = () => { clearSelection(); commit({ ...doc(), cells: new Uint8Array(doc().cells.length) }); updateText(); };
$('text').oninput = updateText;
$('text-place').onclick = placeText;
$('text-center').onclick = () => { words.x = words.y = 0; updateText(); };
$('save').onclick = () => saveScene(false);
$('save-new').onclick = () => saveScene(true);
$('new').onclick = () => openScene(newScene(settings.grid));
$('export-all').onclick = () => store.exportScenes(library, 'light-pegs-scenes.json');
$('import').onclick = () => $('file').click();
$('file').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const added = await store.importScenes(file);
    library = store.readLibrary();
    libraryChanged();
    toast(`Imported ${added.length} scene${added.length === 1 ? '' : 's'}.`);
  } catch (err) { toast(err.message); }
};
$('effect').onchange = e => { setLook({ effect: { ...currentLook().effect, mode: e.target.value } }); syncUi(); };
$('reset-colors').onclick = () => { setLook({ palette: [...DEFAULT_PALETTE] }); renderSlides(); renderLibrary(); syncUi(); };
if (isLocal) connectLocal({ onJoin: showJoin, onDrawing: receiveDrawing });
if (isOnline && hasRoom()) startParty(); // a party that was open before a reload
store.onExternalChange(() => { library = store.readLibrary(); libraryChanged(); });

// ---------------------------------------------------------------- main loop
const ART_FPS = 10;
let last = performance.now();
function loop(ms) {
  requestAnimationFrame(loop);
  const dt = clamp((ms - last) / 1000, 0, 0.3);
  last = ms;
  now += dt * (calm.matches ? 0.35 : 1);
  if (!playArrivals(ms) && playing && viewKey && now - slideStart > settings.seconds * (calm.matches ? 0.35 : 1)) nextSlide();
  if (settings.idle && !saver && ms - lastInput > settings.idle * 60000) startSaver();

  const art = Math.floor(now * ART_FPS);
  if (sceneDirty || (viewKey?.startsWith('preset:') && art !== lastArt)) {
    shown = currentScene();
    lastArt = art;
    board.setGrid(shown, instantGrid);
    sceneDirty = instantGrid = false;
    lightFrame(shown, now, sameGrid(board.grid, shown) ? board.target : new Float32Array(0));
    stale = !sameGrid(board.grid, shown);
  } else if (sameGrid(board.grid, shown) && (stale || shown.effect.mode !== 'steady')) {
    lightFrame(shown, now, board.target);
    stale = false;
  }
  board.frameTick(dt, now);
}
let stale = false;

reconcileSlides();
board.setGlow(settings.glow);
board.setRoom(settings.room);
board.setPegStyle(settings.pegStyle);
await fontReady.catch(() => toast('The script font did not load, so lettering uses a plain font.'));
renderLibrary();
renderSlides();
syncUi();
openLink();
if (TEST_HOOK) window.__test = { shared: () => shared, toShare: sceneToShare, link: makeLink, board, history, settings, words, doc, get library() { return library; }, get state() { return { tab, viewKey, playing, saver, preview, selection }; }, freeze(key) { playing = false; showSlide(key); } };
requestAnimationFrame(loop);
