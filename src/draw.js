// The phone page: a flat peg board to draw on with a finger and send to the big screen.
import {
  COLOR_NAMES, DEFAULT_PALETTE, History, boardSize, cleanName, deserialize, newId, newScene, posToCell, serialize,
} from './scene-model.js';
import { FlatBoard } from './flat-board.js';
import { isCode, tidyCode } from './room-code.js';
import { fontReady } from './text.js';

const $ = id => document.getElementById(id);
const GRID = { layout: 'square', cols: 48, rows: 36 };
const KEY = { phone: 'lightpegs.phone.id', name: 'lightpegs.phone.name', draft: 'lightpegs.phone.draft' };
const load = key => { try { return localStorage.getItem(key); } catch { return null; } };
const keep = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode: nothing is remembered */ } };

function savedDraft() {
  try {
    const s = deserialize(JSON.parse(load(KEY.draft)));
    return s.cols === GRID.cols && s.layout === GRID.layout ? s : null;
  } catch { return null; }
}
const draft = savedDraft();
const history = new History(draft ?? newScene(GRID));
// Each version that is sent has its own id. Sending the same version again reuses
// the id, so a retry after a lost reply cannot put the drawing up twice.
let sendId = history.now.id;
const packed = () => ({ ...serialize(history.now), id: sendId, by: cleanName($('name').value) });

let color = 1, brush = 'big', stroke = null, sending = false;

// ---------------------------------------------------------------- board
const canvas = $('canvas');
const { w: W, h: H } = boardSize(GRID);
const flat = new FlatBoard(canvas);

function paint() {
  const cells = stroke?.cells ?? history.now.cells;
  flat.paint(GRID, i => (cells[i] ? DEFAULT_PALETTE[cells[i] - 1] : ''));
}
function fit() {
  const width = Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 3));
  if (!width) return;
  flat.resize(GRID, width);
  paint();
}
new ResizeObserver(fit).observe(canvas);

// ---------------------------------------------------------------- drawing
function pointAt(e) {
  const b = canvas.getBoundingClientRect();
  return [(e.clientX - b.left) / b.width * W - W / 2, H / 2 - (e.clientY - b.top) / b.height * H];
}
function strokeTo(p) {
  const [lx, ly] = stroke.last, steps = Math.max(1, Math.ceil(Math.hypot(p[0] - lx, p[1] - ly) * 2.5));
  const reach = brush === 'small' ? 0 : 1, ink = brush === 'erase' ? 0 : color;
  for (let s = 0; s <= steps; s++) {
    const x = lx + (p[0] - lx) * s / steps, y = ly + (p[1] - ly) * s / steps;
    for (let dx = -reach; dx <= reach; dx++) for (let dy = -reach; dy <= reach; dy++) {
      const i = posToCell(GRID, x + dx, y + dy);
      if (i >= 0 && stroke.cells[i] !== ink) { stroke.cells[i] = ink; stroke.changed = true; }
    }
  }
  stroke.last = p;
  paint();
}
canvas.addEventListener('pointerdown', e => {
  if (!e.isPrimary || e.button !== 0 || sending) return;
  $('name').blur();
  canvas.setPointerCapture(e.pointerId);
  stroke = { id: e.pointerId, last: pointAt(e), cells: history.now.cells.slice(), changed: false };
  strokeTo(stroke.last);
});
canvas.addEventListener('pointermove', e => {
  if (e.pointerId !== stroke?.id) return;
  for (const m of e.getCoalescedEvents?.() ?? []) strokeTo(pointAt(m));
  strokeTo(pointAt(e));
});
// A cancelled touch (a phone call, a system swipe) keeps what was drawn; Undo removes it.
for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, e => {
  if (e.pointerId !== stroke?.id) return;
  const { cells, changed } = stroke;
  stroke = null;
  if (changed) commit({ ...history.now, cells });
});
canvas.addEventListener('contextmenu', e => e.preventDefault());

function commit(scene) { history.commit(scene); changed(); }
function changed() {
  sendId = newId();
  $('note').textContent = '';
  keep(KEY.draft, JSON.stringify(packed()));
  paint();
  sync();
}

// ---------------------------------------------------------------- controls
const colorButtons = COLOR_NAMES.map((label, i) => {
  const b = document.createElement('button');
  b.setAttribute('role', 'radio');
  b.setAttribute('aria-label', label);
  b.style.setProperty('--c', DEFAULT_PALETTE[i]);
  b.onclick = () => { color = i + 1; if (brush === 'erase') brush = 'big'; sync(); };
  $('colors').append(b);
  return b;
});
const BRUSHES = ['small', 'big', 'erase'];
for (const id of BRUSHES) $(id).onclick = () => { brush = id; sync(); };
$('undo').onclick = () => { if (history.undo()) changed(); };
$('clear').onclick = () => commit({ ...history.now, cells: new Uint8Array(GRID.cols * GRID.rows) });

$('name').value = cleanName(load(KEY.name));
$('name').oninput = () => { keep(KEY.name, cleanName($('name').value)); changed(); };
$('name').onkeydown = e => { if (e.key === 'Enter') $('name').blur(); };
$('name').maxLength = 24;

function sync() {
  const empty = !history.now.cells.some(v => v);
  colorButtons.forEach((b, i) => b.setAttribute('aria-checked', brush !== 'erase' && i + 1 === color));
  for (const id of BRUSHES) $(id).setAttribute('aria-checked', id === brush);
  $('undo').disabled = sending || !history.past.length;
  $('clear').disabled = sending || empty;
  $('name').disabled = sending;
  $('submit').disabled = sending || empty;
  $('submit').textContent = sending ? 'Sending…' : 'Send to the big screen';
}

// ---------------------------------------------------------------- sending
// Online, the party code comes from the QR link (after the #) or is typed in.
const online = RELAY !== '';
const phoneId = load(KEY.phone) || newId();
keep(KEY.phone, phoneId);
function readLink() {
  const code = tidyCode(location.hash.slice(1));
  $('code').value = code;
  $('code-row').hidden = !online || isCode(code);
}
readLink();
addEventListener('hashchange', readLink);
$('code').oninput = () => { $('note').textContent = ''; };
$('code').onkeydown = e => { if (e.key === 'Enter') $('code').blur(); };

$('submit').onclick = async () => {
  if (!cleanName($('name').value)) {
    $('note').textContent = 'Enter your name first, so people know who drew it.';
    $('name').focus();
    return;
  }
  const code = tidyCode($('code').value);
  if (online && !isCode(code)) {
    $('note').textContent = 'Enter the 5-letter code from the big screen.';
    $('code-row').hidden = false;
    $('code').focus();
    return;
  }
  sending = true;
  $('note').textContent = '';
  sync();
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 8000);
  let problem = null;
  try {
    const res = await fetch(online ? `${RELAY}/rooms/${code}/drawings` : '/submit', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(online && { 'X-Phone': phoneId }) }, body: JSON.stringify(packed()), signal: stop.signal,
    });
    if (!res.ok) problem = await res.text();
    if (online && res.status === 404) $('code-row').hidden = false;
    if (online && res.ok) window.history.replaceState(null, '', `#${code}`); // a reload keeps the code
  } catch { problem = online
    ? 'Could not send. Check your internet connection, then send again.'
    : 'Could not reach the big screen. Check that you are on the same Wi-Fi, then send again.'; }
  clearTimeout(timer);
  sending = false;
  sync();
  if (problem) { $('note').textContent = problem; return; }
  $('done').hidden = false;
  $('another').focus();
};
$('another').onclick = () => { $('done').hidden = true; commit(newScene(GRID)); };
$('keep').onclick = () => { $('done').hidden = true; };

sync();
fontReady.catch(() => { /* the heading falls back to a system font */ });
