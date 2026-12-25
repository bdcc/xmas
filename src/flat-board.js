// A flat, glowing 2D peg board for phones and TVs, which are too slow for the 3D one.
import { boardSize, cellToPos } from './scene-model.js';

function makeSprite(scale, hex) {
  const size = Math.ceil(scale * 2), c = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const g = c.getContext('2d'), mid = size / 2;
  const disc = (r, fill) => { g.fillStyle = fill; g.beginPath(); g.arc(mid, mid, r, 0, 7); g.fill(); };
  if (!hex) { disc(scale * 0.2, '#1d2523'); return c; }
  const glow = g.createRadialGradient(mid, mid, scale * 0.3, mid, mid, scale);
  glow.addColorStop(0, `${hex}77`); glow.addColorStop(1, `${hex}00`);
  disc(scale, glow);
  disc(scale * 0.42, hex);
  disc(scale * 0.16, '#ffffff66');
  return c;
}

export class FlatBoard {
  constructor(canvas) { this.canvas = canvas; this.ctx = canvas.getContext('2d'); this.sprites = new Map(); this.scale = 0; }

  /** Sets the drawing resolution for a grid shown `width` canvas pixels wide. */
  resize(grid, width) {
    const { w, h } = boardSize(grid);
    this.canvas.width = width;
    this.canvas.height = Math.round(width * h / w);
    this.scale = width / w;
    this.sprites.clear();
  }

  #sprite(hex) {
    let s = this.sprites.get(hex);
    if (!s) {
      if (this.sprites.size > 600) this.sprites.clear(); // colour cycles make many shades
      this.sprites.set(hex, s = makeSprite(this.scale, hex));
    }
    return s;
  }

  /** colorOf(cell index) returns '#rrggbb', or '' for an empty hole. */
  paint(grid, colorOf) {
    const { w, h } = boardSize(grid), k = this.scale;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (let i = 0; i < grid.cols * grid.rows; i++) {
      const [x, y] = cellToPos(grid, i);
      this.ctx.drawImage(this.#sprite(colorOf(i)), (x + w / 2 - 1) * k, (h / 2 - y - 1) * k);
    }
  }
}
