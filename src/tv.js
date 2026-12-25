// The TV page: a slide show on a flat board, with a party always open for phones.
import { lightFrame } from './effects.js';
import { FlatBoard } from './flat-board.js';
import { connectOnline, drawQr } from './party.js';
import { PRESETS, presetScene } from './presets.js';
import { DEFAULT_PALETTE, sameGrid } from './scene-model.js';
import * as store from './store.js';
import { fontReady } from './text.js';

const $ = id => document.getElementById(id);
const GRID = { layout: 'square', cols: 48, rows: 36 };
const LOOK = { palette: DEFAULT_PALETTE, effect: { mode: 'steady', speed: 1 } };
const SLIDE_MS = 10000, ARRIVAL_MS = 6000, FRAME_MS = 120;

let library = store.readLibrary();
let slide = 'preset:santa', since = performance.now(), playing = true;
const arrivals = [];
const board = new FlatBoard($('canvas'));

const slides = () => PRESETS.map(p => `preset:${p.id}`).concat(library.map(s => `scene:${s.id}`));
const sceneOf = key => library.find(s => `scene:${s.id}` === key);

let noteTimer;
function note(text) {
  clearTimeout(noteTimer);
  $('note').textContent = text;
  noteTimer = setTimeout(() => { $('note').textContent = trouble || ''; }, 6000);
}
let trouble = null;

// ---------------------------------------------------------------- board
let grid = null, light = null, painted = false;
function fit() { grid = null; painted = false; }
addEventListener('resize', fit);

const LEVELS = 15; // few enough shades that peg pictures can be reused
const level = v => Math.round(Math.pow(Math.min(1, v * 1.6), 1 / 2.2) * LEVELS).toString(16);
function paint(ms) {
  const scene = sceneOf(slide) || presetScene(slide.slice(7), GRID, LOOK, ms / 1000);
  if (!grid || !sameGrid(grid, scene)) {
    grid = { layout: scene.layout, cols: scene.cols, rows: scene.rows };
    light = new Float32Array(grid.cols * grid.rows * 4);
    board.resize(grid, Math.min(1200, Math.round($('canvas').clientWidth * (window.devicePixelRatio || 1))));
  }
  lightFrame(scene, ms / 1000, light);
  board.paint(grid, i => {
    if (!scene.cells[i]) return '';
    const r = level(light[i * 4]), g = level(light[i * 4 + 1]), b = level(light[i * 4 + 2]);
    return `#${r}${r}${g}${g}${b}${b}`;
  });
  painted = scene.effect.mode === 'steady' && !scene.glow;
}

// ---------------------------------------------------------------- slide show
function show(key) {
  slide = key; since = performance.now(); painted = false;
  disarm();
  const scene = sceneOf(key);
  $('credit').textContent = scene && scene.by ? `Drawn by ${scene.by}` : '';
  $('remove').disabled = !(scene && scene.by);
}
function step(by) {
  const all = slides(), at = all.indexOf(slide);
  show(all[(at + by + all.length) % all.length]);
}
function setPlaying(on) { playing = on; since = performance.now(); $('play').textContent = on ? 'Pause' : 'Play'; }

let next = 0;
function loop(ms) {
  requestAnimationFrame(loop);
  if (ms < next) return;
  next = ms + FRAME_MS;
  const age = ms - since;
  if (arrivals.length && age > ARRIVAL_MS) {
    const key = arrivals.shift();
    if (sceneOf(key)) show(key);
  } else if (playing && age > SLIDE_MS) step(1);
  if (!painted) paint(ms);
}

// ---------------------------------------------------------------- party
function onDrawing(scene) {
  let added = false;
  try {
    library = store.changeLibrary(l => { added = !l.some(s => s.id === scene.id); return added ? l.concat(scene) : l; });
  } catch (e) { note('This TV has no room for more drawings. Remove some first.'); return false; }
  if (!added) return true;
  // The first one replaces a built-in picture at once; others wait their turn.
  if (!arrivals.length && !(sceneOf(slide) && performance.now() - since < ARRIVAL_MS)) show(`scene:${scene.id}`);
  else arrivals.push(`scene:${scene.id}`);
  return true;
}
let party;
function openParty() {
  $('join').hidden = true;
  party = connectOnline({
    onDrawing,
    onTrouble(text) { trouble = text; $('note').textContent = text || ''; },
    onJoin(info) {
      drawQr($('join-qr'), info.url);
      $('join-detail').textContent = info.detail;
      $('join-name').textContent = info.name;
      $('join').hidden = false;
    },
  });
}

// ---------------------------------------------------------------- remote control
const LABEL = { remove: $('remove').textContent, renew: $('renew').textContent };
let armed = null, armTimer;
function disarm() {
  clearTimeout(armTimer);
  if (armed) $(armed).textContent = LABEL[armed];
  armed = null;
}
/** Runs the action on the second press, so a stray press does no harm. */
function twice(id, action) {
  if (armed === id) { disarm(); action(); return; }
  disarm();
  armed = id;
  $(id).textContent = 'Press again';
  armTimer = setTimeout(disarm, 5000);
}
const ACTIONS = {
  back: () => step(-1),
  next: () => step(1),
  play: () => setPlaying(!playing),
  remove() {
    const gone = sceneOf(slide);
    if (!gone || !gone.by) return;
    twice('remove', () => {
      try { library = store.changeLibrary(l => l.filter(s => s.id !== gone.id)); } catch (e) { note(e.message); return; }
      show('preset:santa');
      note('Drawing removed.');
    });
  },
  renew: () => twice('renew', () => { party.end(); openParty(); }),
};
for (const id of Object.keys(ACTIONS)) $(id).onclick = ACTIONS[id];
addEventListener('keydown', e => {
  const id = { ArrowLeft: 'back', ArrowRight: 'next', ArrowDown: 'remove', ArrowUp: 'renew', Enter: 'play', ' ': 'play', MediaPlayPause: 'play' }[e.key];
  if (!id || ((e.key === 'Enter' || e.key === ' ') && e.target.tagName === 'BUTTON')) return;
  e.preventDefault();
  ACTIONS[id]();
});

function stayAwake() {
  if (navigator.wakeLock && document.visibilityState === 'visible') navigator.wakeLock.request('screen').catch(() => { /* the TV decides */ });
}
document.addEventListener('visibilitychange', stayAwake);

function begin() {
  show(slide);
  stayAwake();
  openParty();
  requestAnimationFrame(loop);
}
fontReady.then(begin, begin);
