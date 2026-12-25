// Scene data and all grid geometry. One board unit is one peg spacing;
// the origin is the board centre and y points up.
export const SIZES = [[48, 36], [64, 48], [80, 60], [96, 72]];
export const LAYOUTS = ['square', 'hex'];
export const EFFECTS = ['steady', 'rainbow', 'rotate', 'chase', 'twinkle', 'breathe'];
export const COLOR_NAMES = ['Red', 'Green', 'White', 'Gold', 'Blue', 'Orange', 'Peach', 'Brown',
  'Pine', 'Purple', 'Cyan', 'Crimson', 'Midnight', 'Ice', 'Pink', 'Tan'];
export const DEFAULT_PALETTE = ['#ff1420', '#10d63c', '#fff4e2', '#ffb910', '#1f4bff', '#ff6a0a',
  '#ff9a68', '#9c4212', '#077a2a', '#9628ff', '#1fd0ff', '#99091c', '#101f7a', '#8fb4ff', '#ff3f9b', '#d08a45'];

const HEX_ROW = Math.sqrt(3) / 2;
const rowPitch = g => (g.layout === 'hex' ? HEX_ROW : 1);
const rowShift = (g, r) => (g.layout === 'hex' ? (r & 1 ? 0.25 : -0.25) : 0);

export function cellToPos(g, i) {
  const c = i % g.cols, r = (i / g.cols) | 0;
  return [c - (g.cols - 1) / 2 + rowShift(g, r), ((g.rows - 1) / 2 - r) * rowPitch(g)];
}

/** Nearest cell index to a board position, or -1 when off the board. */
export function posToCell(g, x, y) {
  const exact = (g.rows - 1) / 2 - y / rowPitch(g);
  let best = -1, bestD = 0.5; // squared distance; beyond this is off the board
  for (let r = Math.floor(exact); r <= Math.floor(exact) + 1; r++) {
    if (r < 0 || r >= g.rows) continue;
    const c = Math.round(x + (g.cols - 1) / 2 - rowShift(g, r));
    if (c < 0 || c >= g.cols) continue;
    const i = r * g.cols + c, [px, py] = cellToPos(g, i);
    const d = (px - x) ** 2 + (py - y) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

export const boardSize = g => ({
  w: g.cols + (g.layout === 'hex' ? 0.5 : 0),
  h: (g.rows - 1) * rowPitch(g) + 1,
});

export const sameGrid = (a, b) => a.cols === b.cols && a.rows === b.rows && a.layout === b.layout;

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function newScene(grid, name = 'My scene') {
  return {
    id: newId(), name, layout: grid.layout, cols: grid.cols, rows: grid.rows,
    cells: new Uint8Array(grid.cols * grid.rows),
    palette: [...DEFAULT_PALETTE], effect: { mode: 'steady', speed: 1 },
  };
}

/** Same artwork, centred on a new peg count. Every size step moves rows by an
 *  even number, so hex rows keep their stagger. */
export function resizeScene(s, cols, rows) {
  const cells = new Uint8Array(cols * rows);
  const dc = (cols - s.cols) / 2, dr = (rows - s.rows) / 2;
  for (let r = 0; r < s.rows; r++) for (let c = 0; c < s.cols; c++) {
    const nc = c + dc, nr = r + dr;
    if (nc >= 0 && nc < cols && nr >= 0 && nr < rows) cells[nr * cols + nc] = s.cells[r * s.cols + c];
  }
  return { ...s, cols, rows, cells };
}

/** Move the listed cells by the step from cell `from` to cell `to`.
 *  Returns null if any of them would leave the board. */
export function moveCells(s, list, from, to) {
  const [fx, fy] = cellToPos(s, from), [tx, ty] = cellToPos(s, to);
  const cells = s.cells.slice(), dest = [];
  for (const i of list) {
    const [x, y] = cellToPos(s, i), j = posToCell(s, x + tx - fx, y + ty - fy);
    if (j < 0) return null;
    dest.push(j);
    cells[i] = 0;
  }
  list.forEach((i, k) => { cells[dest[k]] = s.cells[i]; });
  return { cells, dest };
}

export function swapCells(cells, a, b) {
  const next = cells.slice();
  [next[a], next[b]] = [cells[b], cells[a]];
  return next;
}

export const serialize = s => ({
  id: s.id, name: s.name, layout: s.layout, cols: s.cols, rows: s.rows,
  cells: Array.from(s.cells, v => v.toString(36)).join(''),
  palette: s.palette, effect: s.effect, ...(s.by && { by: s.by }),
});

/** A guest's name: one line, at most 24 characters, no control or text-direction marks. */
export const cleanName = v => (typeof v === 'string'
  ? [...v.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, 24).join('').trim() : '');

/** Validates untrusted data. Throws with a readable reason. */
export function deserialize(d) {
  if (!d || typeof d !== 'object') throw new Error('not a scene');
  if (!LAYOUTS.includes(d.layout)) throw new Error('unknown grid layout');
  if (!SIZES.some(([c, r]) => c === d.cols && r === d.rows)) throw new Error('unsupported peg count');
  if (typeof d.cells !== 'string' || d.cells.length !== d.cols * d.rows || !/^[0-9a-g]*$/.test(d.cells))
    throw new Error('damaged peg data');
  if (!Array.isArray(d.palette) || d.palette.length !== DEFAULT_PALETTE.length
    || !d.palette.every(c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)))
    throw new Error('damaged colours');
  const speed = Number(d.effect?.speed), by = cleanName(d.by);
  return {
    id: typeof d.id === 'string' && /^[a-z0-9]{1,40}$/.test(d.id) ? d.id : newId(),
    name: (typeof d.name === 'string' && d.name.trim().slice(0, 60)) || 'Untitled',
    layout: d.layout, cols: d.cols, rows: d.rows,
    cells: Uint8Array.from(d.cells, ch => parseInt(ch, 36)),
    palette: [...d.palette],
    effect: {
      mode: EFFECTS.includes(d.effect?.mode) ? d.effect.mode : 'steady',
      speed: speed >= 0.25 && speed <= 3 ? speed : 1,
    },
    ...(by && { by }),
  };
}

/** Undo history over whole scenes. Scenes are treated as immutable. */
export class History {
  constructor(scene) { this.now = scene; this.past = []; this.future = []; this.group = null; }
  /** Commits sharing a `group` collapse into one undo step until endGroup(). */
  commit(scene, group = null) {
    if (!group || group !== this.group) {
      this.past.push(this.now);
      if (this.past.length > 100) this.past.shift();
    }
    this.group = group;
    this.future = [];
    this.now = scene;
  }
  endGroup() { this.group = null; }
  undo() { return this.#step(this.past, this.future); }
  redo() { return this.#step(this.future, this.past); }
  #step(from, to) {
    if (!from.length) return false;
    to.push(this.now);
    this.now = from.pop();
    this.group = null;
    return true;
  }
}
