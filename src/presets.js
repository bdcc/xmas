// Low-res Christmas pixel art. Each preset draws on a small canvas of palette
// letters, which is then scaled by a whole number to fill the peg grid.
import { textPegs } from './text.js';

const INK = { R: 1, G: 2, W: 3, Y: 4, B: 5, O: 6, P: 7, N: 8, D: 9, V: 10, C: 11, K: 12, S: 13, I: 14, H: 15, T: 16 };
const hash = n => { const s = Math.sin(n * 91.7 + 3.1) * 47453.5453; return s - Math.floor(s); };
const rows = s => s.trim().split('\n').map(l => l.trim());
const mirror = s => rows(s).map(l => l + [...l].reverse().join(''));

// '.' leaves what is behind; '#' removes the peg, which reads as black.
const SANTA = mirror(`
..........W
.........RR
.......RRRR
......RRRRR
.....RRRRRR
....WWWWWWW
....WWWWWWW
.....PPPPPP
.....PP##PP
.....PP##PP
....WPPPPPR
....WWWWWWR
...WWWWWWWW
...WWWWWW##
...WWWWWWWW
....WWWWWWW
...RRWWWWWW
...RRRWWWWW
...RRRRRWWW
...RRRRRRRW
...RRRRRRRW
...######YY
...######Y#
...RRRRRRRW
...RRRRRRRW
...WWWWWWWW
....RRRRR..
....RRRRR..
....NNNNN..
...NNNNNN..`);
const ARM_DOWN = rows(`
..RR
.RRR
RRRR
RRR.
RRR.
WWW.
GG..
GG..`);
const ARM_UP = [rows(`
.....GG.
....GGGG
.....WWW
....WWW.
....RRR.
...RRR..
.RRRR...
RRRR....
RRR.....`), rows(`
..GG....
.GGGG...
..WWW...
..WWW...
..RRR...
..RRR...
.RRRR...
RRRR....
RRR.....`)];

const RUDOLPH = mirror(`
..T..T......
..T..T..T...
..TT.T..T...
...TTT.TT...
....TTTT....
.....TTT....
......TT....
......NNNNNN
.NNN.NNNNNNN
.NTTNNNNNNNN
..NNNNN##NNN
.....NN#WNNN
.....NN##NNN
.....NNNNNNN
.....NNTTTTT
.....NTTTTRR
.....NTTTRRR
.....NTTTRRR
.....NTTTTRR
......TTTTTT
......TT####
.......TTTTT
.....GGGGGGG
....GGGGGGGG
....NNNNNNYY
....NNNNTTYY
....NNNNTTTT
....NNNNTTTT
....NNNNNTTT
....NNNN.NNN
....NNN.....
....KKK.....`);

const DEER = [rows(`
........T..T.
........TT.T.
.........TTT.
.........NNN.
T.......NN#NX
.NNNNNNNNNNN.
.NNNNNNNNN...
.NNNNNNNNN...
.NN.....NN...
N..N...N..N..
N...N.N....N.`), rows(`
........T..T.
........TT.T.
.........TTT.
.........NNN.
T.......NN#NX
.NNNNNNNNNNN.
.NNNNNNNNN...
.NNNNNNNNN...
..NN...NN....
..N.N..N.N...
.N..N.N..N...`)];
const SLEIGH = rows(`
....WRR..........
.....RRRR........
.....RRRRR.......
.....WWWWWW......
.GGG..PP#P.......
GGGGG.WPPPH......
GGYGG.WWWWW...YY.
GGYGGRRWWWRR...YY
KKKKKRRRWRRGG..RR
KRRRRRRRRRRRRRRRR
KRRYRRYRRYRRYRRR.
.RRRRRRRRRRRRRR..
..KKKKKKKKKKKK...
...Y...Y...Y...Y.
YYYYYYYYYYYYYYYY.`);
const PRESENT = rows(`
.Y.Y.
..Y..
AAYAA
AAYAA
YYYYY
AAYAA`);

class Art {
  constructor(w, h) {
    this.w = w; this.h = h;
    this.px = new Uint8Array(w * h);
    this.glow = new Float32Array(w * h).fill(1);
  }
  set(x, y, ink, glow = 1) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    this.px[y * this.w + x] = INK[ink] ?? 0;
    this.glow[y * this.w + x] = glow;
  }
  sprite(map, x, y, swap = {}, glow = {}) {
    map.forEach((line, r) => [...line].forEach((ch, c) => {
      if (ch !== '.') this.set(x + c, y + r, swap[ch] ?? ch, glow[ch]);
    }));
  }
  disc(cx, cy, r, ink, shade, side = 1, glow = 1) {
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++)
      if (x * x + y * y <= r * r + r * 0.6)
        this.set(cx + x, cy + y, shade && (x * side + y * 0.5) > r * 0.62 ? shade : ink, glow);
  }
  rect(x, y, w, h, ink) { for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) this.set(x + c, y + r, ink); }
  stars(t, until) {
    const n = Math.round(this.w * until / 48);
    for (let i = 0; i < n; i++)
      this.set(hash(i) * this.w, hash(i + 500) * until, i % 4 ? 'I' : 'Y', 0.35 + 0.6 * (0.5 + 0.5 * Math.sin(t * (0.8 + hash(i + 90)) + i)));
  }
  snow(t, count) {
    for (let i = 0; i < count; i++) {
      const y = (hash(i + 40) * this.h + t * (2.5 + 2.5 * hash(i + 7))) % this.h;
      const x = hash(i + 200) * this.w + Math.sin(t * 0.7 + i) * 1.5;
      if (this.px[Math.floor(y) * this.w + Math.floor(x)] === 0) this.set(Math.floor(x), Math.floor(y), i % 3 ? 'I' : 'W', 0.75);
    }
  }
  ground(depth) {
    for (let x = 0; x < this.w; x++) {
      const d = depth + Math.round(Math.sin(x * 0.16 + 1) * 0.9);
      for (let y = this.h - d; y < this.h; y++) this.set(x, y, y === this.h - d ? 'W' : 'I', y === this.h - d ? 0.9 : 0.5);
    }
  }
  pine(cx, base, height) {
    for (let y = 0; y < height; y++) {
      const half = Math.floor((y % 5) * 0.7 + y * 0.26);
      for (let x = -half; x <= half; x++) this.set(cx + x, base - height + y, y % 5 === 0 && y ? 'W' : 'D', 0.8);
    }
    this.rect(cx, base, 1, 2, 'N');
  }
}

const flakes = a => Math.round(a.w * a.h / 48);

const DRAW = {
  santa(a, t) {
    const x = (a.w >> 1) - 12, top = a.h - 33;
    a.stars(t, a.h - 8);
    a.ground(4);
    a.pine(x - 7, a.h - 5, 14);
    if (a.w > 56) { a.pine(x - 15, a.h - 4, 20); a.pine(x + 38, a.h - 4, 17); }
    a.sprite(PRESENT, x + 26, a.h - 9, { A: 'B' });
    a.snow(t, flakes(a) / 2);
    a.sprite(SANTA, x, top);
    a.sprite(ARM_DOWN, x, top + 16);
    a.sprite(ARM_UP[Math.floor(t * 2) % 2], x + 18, top + 9);
  },
  sleigh(a, t) {
    a.stars(t, a.h - 8);
    const mx = Math.round(a.w * 0.72), my = Math.round(a.h * 0.32);
    a.disc(mx, my, 8, 'I', null, 1, 0.45);
    [[-4, -3], [-3, -3], [-4, -2], [3, 2], [4, 2], [4, 3], [-1, 5], [2, -6]].forEach(([x, y]) => a.set(mx + x, my + y, 'I', 0.2));
    a.ground(4);
    for (let i = 0; i * 9 < a.w; i++) a.pine(4 + i * 9, a.h - 4, 7 + Math.floor(hash(i + 3) * 6));
    const span = 47, travel = a.w + span + 10;
    const x = Math.round((t * 7 + span + a.w / 2 - 23) % travel) - span, bob = Math.round(Math.sin(t * 1.6));
    const y = Math.round(a.h * 0.2) + bob;
    for (let i = 15; i < 38; i++) a.set(x + i, y + 7, 'Y', 0.7);
    a.sprite(SLEIGH, x, y);
    for (let d = 0; d < 2; d++) {
      const dy = Math.round(Math.sin(t * 1.6 + 0.8 + d));
      a.sprite(DEER[Math.floor(t * 4 + d) % 2], x + 19 + d * 14, y + 1 + dy, { X: d ? 'R' : 'N' }, { X: d ? 2.2 : 1 });
    }
    for (let i = 0; i < 9; i++) a.set(x - 2 - i * 1.7, y + 13 + Math.sin(t * 3 + i) * 1.6, i % 2 ? 'Y' : 'W', Math.max(0.2, 1 - i * 0.1) * (0.6 + 0.4 * Math.sin(t * 5 + i * 2)));
  },
  rudolph(a, t) {
    const x = (a.w >> 1) - 12, top = a.h - 35;
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.6);
    a.stars(t, a.h - 8);
    a.ground(4);
    a.pine(x - 6, a.h - 5, 17); a.pine(x + 29, a.h - 5, 13);
    a.snow(t, flakes(a) / 2);
    a.sprite(RUDOLPH, x, top, {}, { R: 0.8 + 2.2 * pulse });
    if (Math.floor(t * 4) % 16 === 0) [7, 15].forEach(c => [10, 11, 12].forEach(r => { a.set(x + c, top + r, r === 11 ? '#' : 'N'); a.set(x + c + 1, top + r, r === 11 ? '#' : 'N'); }));
  },
  snowman(a, t) {
    const x = a.w >> 1, g = a.h - 3;
    a.ground(5);
    a.pine(x - 18, a.h - 5, 16); a.pine(x + 18, a.h - 5, 12);
    a.snow(t, flakes(a));
    const wave = Math.floor(t * 1.5) % 2;
    for (let i = 0; i < 7; i++) { a.set(x - 6 - i, g - 13 - i * 0.6, 'N'); a.set(x + 6 + i, g - 13 - i * (wave ? 1 : 0.5), 'N'); }
    for (const [y, r, glow] of [[5, 6, 0.7], [14, 5, 0.85], [21, 4, 1]]) {
      a.disc(x, g - y, r + 1, 'S', null, 1, 0.5); // dark outline keeps the snowballs apart
      a.disc(x, g - y, r, 'W', 'I', 1, glow);
    }
    a.rect(x - 5, g - 25, 11, 1, 'V'); a.rect(x - 3, g - 30, 7, 5, 'V'); a.rect(x - 3, g - 26, 7, 1, 'R');
    [[-2, -22], [2, -22], [-2, -19], [-1, -18], [0, -18], [1, -18], [2, -19], [0, -14], [0, -11], [0, -6]].forEach(([dx, dy]) => a.set(x + dx, g + dy, '#'));
    a.rect(x, g - 20, 4, 1, 'O'); a.set(x, g - 21, 'O');
    a.rect(x - 4, g - 17, 9, 2, 'R'); a.rect(x + 2, g - 15, 2, 5, 'R'); a.rect(x + 2, g - 12, 2, 1, 'G'); a.rect(x - 2, g - 17, 2, 2, 'G');
  },
  tree(a, t) {
    const x = a.w >> 1, base = a.h - 6;
    a.stars(t, a.h - 8);
    a.ground(4);
    a.rect(x - 1, base, 3, 3, 'N');
    const lights = ['R', 'Y', 'B', 'H', 'C', 'O'];
    for (let y = 0; y < 25; y++) {
      const tier = y < 7 ? y : y < 15 ? y - 4 : y - 8;
      const half = Math.floor(tier * 0.82) + (y > 14 ? 1 : 0);
      for (let c = -half; c <= half; c++) a.set(x + c, base - 25 + y, (c + y * 2) % 5 === 0 || Math.abs(c) === half ? 'G' : 'D', 0.8);
      for (let c = -half; c <= half; c++) if ((c * 2 + y * 3 + 60) % 11 === 0 && y > 2) {
        const k = Math.abs(c * 7 + y * 13);
        a.set(x + c, base - 25 + y, lights[(k + Math.floor(t * 0.8)) % 6], 0.55 + 1.1 * (0.5 + 0.5 * Math.sin(t * 2.2 + k)));
      }
    }
    const star = 1.2 + 0.5 * Math.sin(t * 2);
    [[0, -29], [0, -28], [-2, -27], [-1, -27], [0, -27], [1, -27], [2, -27], [-1, -26], [0, -26], [1, -26], [-1, -25], [1, -25]].forEach(([dx, dy]) => a.set(x + dx, base + dy, 'Y', star));
    a.sprite(PRESENT, x - 14, a.h - 8, { A: 'R' }); a.sprite(PRESENT, x - 8, a.h - 7, { A: 'B' });
    a.sprite(PRESENT, x + 5, a.h - 7, { A: 'V' }); a.sprite(PRESENT, x + 11, a.h - 8, { A: 'G' });
    if (a.w > 56) { a.pine(x - 24, a.h - 5, 15); a.pine(x + 24, a.h - 5, 18); }
  },
  merry(a, t, layout) {
    const bulbs = ['R', 'G', 'Y', 'B'], step = Math.floor(t * 1.5);
    const ring = [];
    for (let x = 0; x < a.w; x += 2) ring.push([x, 0]);
    for (let y = 1; y < a.h; y += 2) ring.push([a.w - 1, y]);
    for (let x = a.w - 2; x >= 0; x -= 2) ring.push([x, a.h - 1]);
    for (let y = a.h - 2; y > 0; y -= 2) ring.push([0, y]);
    ring.forEach(([x, y], i) => a.set(x, y, bulbs[i % 4], (i + step) % 4 ? 0.45 : 1.5));
    const grid = { layout, cols: a.w, rows: a.h };
    const size = Math.min(a.w * 0.31, a.h * 0.42);
    const y = a.h * (layout === 'hex' ? 0.165 : 0.19);
    for (const [word, at, color, stitch] of [['Merry', y, INK.R, INK.K], ['Xmas', -y, INK.G, INK.D]])
      for (const [i, ink] of textPegs(grid, word, { size, y: at, color, stitch }).pegs) {
        const sweep = Math.cos((i % a.w) / a.w * 5 - t * 1.4);
        a.px[i] = ink; a.glow[i] = 0.85 + 0.6 * Math.max(0, sweep) ** 6;
      }
  },
};

export const PRESETS = [
  { id: 'santa', name: 'Santa' }, { id: 'sleigh', name: 'Sleigh ride' }, { id: 'rudolph', name: 'Rudolph' },
  { id: 'snowman', name: 'Snowman' }, { id: 'tree', name: 'Christmas tree' }, { id: 'merry', name: 'Merry Xmas' },
];

/** A preset as a scene (plus per-peg glow) at time t. */
export function presetScene(id, grid, look, t) {
  const k = Math.max(1, Math.floor(grid.cols / 48));
  const art = new Art(Math.ceil(grid.cols / k), Math.ceil(grid.rows / k));
  DRAW[id](art, t, grid.layout);
  const n = grid.cols * grid.rows, cells = new Uint8Array(n), glow = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const at = Math.floor(((i / grid.cols) | 0) / k) * art.w + Math.floor((i % grid.cols) / k);
    cells[i] = art.px[at]; glow[i] = art.glow[at];
  }
  return {
    id: `preset-${id}`, name: PRESETS.find(p => p.id === id).name,
    layout: grid.layout, cols: grid.cols, rows: grid.rows, cells, glow, palette: look.palette, effect: look.effect,
  };
}
